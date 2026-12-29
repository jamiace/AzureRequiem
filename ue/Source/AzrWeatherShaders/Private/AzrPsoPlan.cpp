#include "AzrPsoPlan.h"

#include "AzrCloudPass.h"
#include "GlobalShader.h"
#include "HAL/IConsoleManager.h"
#include "Materials/Material.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "PipelineStateCache.h"
#include "PSOPrecache.h"
#include "RenderingThread.h"
#include "SceneTexturesConfig.h"
#include "VertexFactory.h"
#include <atomic>

namespace
{
	TAutoConsoleVariable<int32> CVarFlight(TEXT("azr.PsoInFlight"), 0, TEXT("讀取時最多同時交幾個運算著色器給顯示卡驅動程式編；0＝和同時編的執行緒一樣多（AzrWeatherShadersModule.cpp 照剩下的記憶體定）"));

	TAutoConsoleVariable<float> CVarSlowSec(TEXT("azr.PsoSlowSec"), 0.f, TEXT("唯讀：讀取時最慢的一個運算著色器編了幾秒（上線檢查會讀）"));
	TAutoConsoleVariable<FString> CVarSlowName(TEXT("azr.PsoSlowName"), TEXT(""), TEXT("唯讀：最慢那個的名字和排列編號"));

	struct FUsed { const TCHAR* Name; int32 Perm; };
	const FUsed Used[] = {
#include "AzrUsedShaders.inl"
		{nullptr, 0}
	};
	/** 遊戲用到的網格種類：靜態模型和 ProceduralMesh（同一種）、成群的樹、Nanite */
	const TCHAR* const Factories[] = {TEXT("FLocalVertexFactory"), TEXT("FInstancedStaticMeshVertexFactory"), TEXT("FNaniteVertexFactory")};

	struct FJob { FShaderType* Type; int32 Perm; };
	TArray<FJob> Jobs;
	int32 Given = 0;
	bool bStarted = false, bRecord = false;
	struct FRun { FShaderType* Type; int32 Perm; double From; FPSOPrecacheRequestID Id; };
	TArray<FRun> Runs;      // 只給繪圖執行緒用：正在編的
	FCriticalSection Guard; FString Slow, SlowName; double SlowSec = 0;      // 每個從交出去到編好幾秒（名字、排列、當時還有幾個在編），最慢的那個
	std::atomic<int32> OnWay{0};      // 交給繪圖執行緒、還沒登記到引擎的

	template<typename F> void EachCompute(F&& Do)
	{
		const FGlobalShaderMap* Map = GetGlobalShaderMap(GMaxRHIFeatureLevel);
		for (TLinkedList<FShaderType*>::TIterator It(FShaderType::GetTypeList()); It; It.Next())
		{
			FShaderType* T = *It; if (!T->GetGlobalShaderType() || T->GetFrequency() != SF_Compute) continue;
			for (int32 P = 0; P < T->GetPermutationCount(); P++) if (Map->HasShader(T, P)) Do(T, P);
		}
	}

	void DefaultMaterial()
	{
		UMaterial* M = UMaterial::GetDefaultMaterial(MD_Surface); if (!M) return;
		FPSOPrecacheVertexFactoryDataList V;
		for (TLinkedList<FVertexFactoryType*>::TIterator It(FVertexFactoryType::GetTypeList()); It; It.Next())
			for (const TCHAR* N : Factories) if (FCString::Strcmp(It->GetName(), N) == 0) V.Add(FPSOPrecacheVertexFactoryData(*It));
		TArray<FMaterialPSOPrecacheRequestID> Ids; FPSOPrecacheParams P; P.bDefaultMaterial = true;
		for (int32 K = 0; K < 4; K++) { P.SetMobility(K & 1 ? EComponentMobility::Movable : EComponentMobility::Static); P.bReverseCulling = (K & 2) != 0; M->PrecachePSOs(V, P, EPSOPrecachePriority::High, Ids); }
	}
}

void AzrPsoPlanStart()
{
	if (bStarted) return;
	bStarted = true;
	static IConsoleVariable* Engine = IConsoleManager::Get().FindConsoleVariable(TEXT("r.PSOPrecache.GlobalShaders"));
	if (GIsEditor || !PipelineStateCache::IsPSOPrecachingEnabled() || (Engine && Engine->GetInt() != 0)) return;      // 引擎自己會全部編的時候（編輯器、比對用）不重複排
	FString Rec; bRecord = FParse::Value(FCommandLine::Get(), TEXT("AzrShaderList="), Rec);      // 記名單時不先編名單上的，不然舊名單會全部算成用到
	TSet<TPair<FName, int32>> Want; for (const FUsed& U : Used) if (U.Name && !bRecord) Want.Add({FName(U.Name), U.Perm});
	int32 All = 0, Found = 0;
	EachCompute([&](FShaderType* T, int32 P) { All++; const bool bOurs = FCString::Strncmp(T->GetName(), TEXT("FAzr"), 4) == 0 && !AzrCloudPassUnused(T, P), bWant = Want.Contains({FName(T->GetName()), P}); if (bWant) Found++; if (bOurs || bWant) Jobs.Add({T, P}); });
	UE_LOG(LogTemp, Display, TEXT("[AzrPsoPlan] 運算著色器全部 %d 個，要編 %d 個；名單 %d 個，這一包裡有 %d 個"), All, Jobs.Num(), Want.Num(), Found);
	DefaultMaterial();
	ENQUEUE_RENDER_COMMAND(AzrPsoGraphics)([](FRHICommandListImmediate&)      // 引擎自己列好的全螢幕步驟，數量不多，同引擎的做法
	{
		FSceneTexturesConfigInitSettings S; S.FeatureLevel = GMaxRHIFeatureLevel; FSceneTexturesConfig C; C.Init(S); FPSOPrecacheDataArray L;
		for (int32 I = 0; I < FGlobalPSOCollectorManager::GetPSOCollectorCount(); I++) if (GlobalPSOCollectorFunction F = FGlobalPSOCollectorManager::GetCollectFunction(I)) F(C, I, L);
		RequestPrecachePSOs(EPSOPrecacheType::Global, L);
	});
}

int32 AzrPsoPlanLeft() { return Jobs.Num() - Given + OnWay.load(); }

void AzrPsoPlanTick()
{
	ENQUEUE_RENDER_COMMAND(AzrPsoClock)([](FRHICommandListImmediate&)
	{
		for (int32 I = Runs.Num() - 1; I >= 0; I--)
		{
			const FRun R = Runs[I]; if (PipelineStateCache::IsPrecaching(R.Id)) continue;
			const double Sec = FPlatformTime::Seconds() - R.From; const FString Name = FString::Printf(TEXT("%s %d"), R.Type->GetName(), R.Perm); Runs.RemoveAtSwap(I);
			FScopeLock Lock(&Guard); Slow += FString::Printf(TEXT("%.2f\t%s\t%d\n"), Sec, *Name, Runs.Num()); if (Sec > SlowSec) { SlowSec = Sec; SlowName = Name; }
		}
	});
	{ FScopeLock Lock(&Guard); if (SlowSec > CVarSlowSec.GetValueOnGameThread()) { CVarSlowSec->Set(float(SlowSec), ECVF_SetByCode); CVarSlowName->Set(*SlowName, ECVF_SetByCode); } }
	static const int32 Threads = [] { const IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(TEXT("r.pso.PrecompileThreadPoolSizeMax")); return FMath::Clamp(C ? C->GetInt() : 4, 1, 24); }();
	int32 Free = (CVarFlight.GetValueOnGameThread() > 0 ? CVarFlight.GetValueOnGameThread() : Threads) - OnWay.load() - int32(PipelineStateCache::NumActivePrecacheRequests());
	for (; Free > 0 && Given < Jobs.Num(); Free--)
	{
		const FJob J = Jobs[Given++]; OnWay++;
		ENQUEUE_RENDER_COMMAND(AzrPsoCompute)([J](FRHICommandListImmediate&)
		{
			const TShaderRef<FShader> S = GetGlobalShaderMap(GMaxRHIFeatureLevel)->GetShader(J.Type, J.Perm);
			if (FRHIComputeShader* C = S.IsValid() ? static_cast<FRHIComputeShader*>(S.GetRHIShaderBase(SF_Compute, false)) : nullptr)
			{
				const FPSOPrecacheRequestResult Q = PipelineStateCache::PrecacheComputePipelineState(FComputePipelineStateInitializer(C, S.GetSpecializationConstants()), FPSOPrecacheRequestParams());
				if (Q.IsValid()) Runs.Add({J.Type, J.Perm, FPlatformTime::Seconds(), Q.RequestID});
			}
			OnWay--;
		});
	}
}

void AzrPsoPlanRecord()
{
	static const FString File = [] { FString F; FParse::Value(FCommandLine::Get(), TEXT("AzrShaderList="), F); return F; }(); if (File.IsEmpty()) return;
	static double Next = 0; const double Now = FPlatformTime::Seconds(); if (Now < Next) return; Next = Now + 5;
	{ FScopeLock Lock(&Guard); static int32 Len = 0; if (Slow.Len() != Len) { Len = Slow.Len(); FFileHelper::SaveStringToFile(Slow, *(File + TEXT(".sec.txt")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM); } }
	FString Out; int32 N = 0;      // 顯示卡那邊的著色器物件只有真的要用時才建，建了＝用到了（引擎的全部預先編譯關著才準）
	EachCompute([&](FShaderType* T, int32 P)
	{
		const TShaderRef<FShader> S = GetGlobalShaderMap(GMaxRHIFeatureLevel)->GetShader(T, P);
		if (S.IsValid() && S.GetResource() && S.GetResource()->HasShader(S->GetResourceIndex()) && FCString::Strncmp(T->GetName(), TEXT("FAzr"), 4) != 0) { Out += FString::Printf(TEXT("{TEXT(\"%s\"), %d},\n"), T->GetName(), P); N++; }
	});
	static int32 Was = 0; if (N != Was) { Was = N; FFileHelper::SaveStringToFile(Out, *File, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM); }
}
