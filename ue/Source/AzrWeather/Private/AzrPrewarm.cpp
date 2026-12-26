#include "AzrPrewarm.h"

#include "AzrWarmCompute.h"
#include "ContentStreaming.h"
#include "HAL/IConsoleManager.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "PipelineStateCache.h"
#include "ShaderCompiler.h"

namespace
{
	TAutoConsoleVariable<int32> CVarOn(TEXT("azr.Prewarm"), 1, TEXT("1＝讀取時把特效、運算著色器、開關的兩種樣子都先畫過一次；0＝只等引擎自己的預先編譯（比對卡頓用）"));
	TAutoConsoleVariable<int32> CVarDone(TEXT("azr.PrewarmDone"), 0, TEXT("唯讀：1＝預熱完成，可以開始量效能"));

	/** 會換一份著色器的開關：兩種值都用幾格，再換回原來的。只列遊戲裡會切、量測會切的；預設關著的實驗不列（用 -AzrWarm= 加） */
	const TCHAR* const Switches[] = {
		TEXT("azr.CloudPass.Stride=1;azr.CloudPass.Fast=0;azr.CloudPass.Core=0.1"),
		TEXT("azr.OceanSkip=0"),
		TEXT("azr.OceanSkip=1;azr.F14EnvSave=7"),
	};
	constexpr int32 kSwitchFrames = 4, kDrawFrames = 30, kQuiet = 20;      // 開關各用幾格、至少畫幾格、最後連續幾格沒有新著色器才算好【提案】
	constexpr double kStageMax = 300;      // 每一段最多等幾秒，到了就放行並寫進記錄【提案】

	TArray<FString> SwitchList()
	{
		TArray<FString> L; for (const TCHAR* S : Switches) L.Add(S);
		FString More; TArray<FString> M; if (FParse::Value(FCommandLine::Get(), TEXT("AzrWarm="), More, false)) { More.ParseIntoArray(M, TEXT("|")); L.Append(M); }
		return L;
	}
	uint64 Created() { return PipelineStateCache::GetPSORuntimeCreationStats().TotalPSOCreations; }
	void SetSame(IConsoleVariable* C, const TCHAR* V) { C->Set(V, EConsoleVariableFlags(C->GetFlags() & ECVF_SetByMask)); }      // 用原來的優先順序寫，才蓋得過、也還得回去
}

FAzrPrewarm& FAzrPrewarm::Get() { static FAzrPrewarm P; return P; }

void FAzrPrewarm::Next(EStage To)
{
	const double Now = FPlatformTime::Seconds(); Spent[int32(Stage)] = Now - StageStart; Stage = To; StageStart = Now; Index = 0; Frames = 0; Quiet = 0; LastCount = Created();
}

void FAzrPrewarm::Switch(int32 I, bool bOn)
{
	static const TArray<FString> L = SwitchList(); if (!L.IsValidIndex(I)) return;
	TArray<FString> P; L[I].ParseIntoArray(P, TEXT(";"));
	for (const FString& One : P)
	{
		FString N, V; IConsoleVariable* C = One.Split(TEXT("="), &N, &V) ? IConsoleManager::Get().FindConsoleVariable(*N) : nullptr;
		if (!C) { if (bOn) UE_LOG(LogTemp, Warning, TEXT("[AzrPrewarm] 開關名單上的 %s 找不到"), *One); continue; }
		if (bOn) { Old.Add(N, C->GetString()); SetSame(C, *V); }
		else if (const FString* O = Old.Find(N)) SetSame(C, **O);
	}
	if (!bOn) Old.Reset();
}

int32 FAzrPrewarm::Left() const
{
	if (Stage == EStage::Done) return 0;
	const int32 Compute = Stage == EStage::Engine ? AzrWarmComputeNum() : Stage == EStage::Compute ? AzrWarmComputeNum() - AzrWarmComputeDone() : 0;
	return FMath::Max(1, int32(PipelineStateCache::NumActivePrecacheRequests()) + Compute + (Stage == EStage::Draw ? FMath::Max(StageCount - Index, 0) : int32(UE_ARRAY_COUNT(Switches))));
}

bool FAzrPrewarm::Tick()
{
	if (Stage == EStage::Done) return true;
	const double Now = FPlatformTime::Seconds();
	// 雲端用處理器算圖一格要好幾秒，量不出卡頓，預設不跑（要試就加 -AzrPrewarm）
	static const bool bSoft = FParse::Param(FCommandLine::Get(), TEXT("AllowSoftwareRendering")) && !FParse::Param(FCommandLine::Get(), TEXT("AzrPrewarm"));
	const bool bOn = CVarOn.GetValueOnGameThread() != 0 && !bSoft;
	if (Start == 0) { Start = StageStart = Now; StartCount = LastCount = Created(); }
	Frames++;
	const bool bLate = Now - StageStart > kStageMax; if (bLate) { bTimeout = true; UE_LOG(LogTemp, Warning, TEXT("[AzrPrewarm] 第 %d 段等了 %.0f 秒還沒好，先放行"), int32(Stage), kStageMax); }
	const int32 Jobs = (GShaderCompilingManager ? GShaderCompilingManager->GetNumRemainingJobs() : 0) + int32(PipelineStateCache::NumActivePrecacheRequests());
	if (Stage == EStage::Engine)
	{
		if ((Jobs == 0 && Frames > 30) || bLate) Next(bOn ? EStage::Compute : EStage::Done);
	}
	else if (Stage == EStage::Compute)
	{
		const int32 N = AzrWarmComputeNum();
		if (Index < N) { if (AzrWarmComputeDone() >= Index) AzrWarmComputeOne(Index++); }
		else if (AzrWarmComputeDone() >= N || bLate) { StageCount = SwitchList().Num(); Next(EStage::Draw); }
	}
	else if (Stage == EStage::Draw)
	{
		const uint64 C = Created(); Quiet = C == LastCount && Jobs == 0 ? Quiet + 1 : 0; LastCount = C;
		if (Index < StageCount)
		{
			const int32 K = Frames - kDrawFrames; if (K >= 0) { if (K % kSwitchFrames == 0) { if (K > 0) Switch(Index++, false); if (Index < StageCount) Switch(Index, true); else Quiet = 0; } }
		}
		else if (Quiet >= kQuiet || bLate) Next(EStage::Done);
		if (bLate && Index < StageCount) { Switch(Index, false); Next(EStage::Done); }
	}
	if (Stage != EStage::Done) return false;
	PlayCount = LastCount = Created(); CVarDone->Set(1, ECVF_SetByCode);
	if (bOn) for (const FString& W : Want) if (!Drawn.Contains(W)) UE_LOG(LogTemp, Warning, TEXT("[AzrPrewarm] 名單上沒畫到：%s"), *W);
	UE_LOG(LogTemp, Display, TEXT("[AzrPrewarm] 預熱%s：共 %.1f 秒（引擎預先編譯 %.1f、運算著色器 %d 個 %.1f、特效和開關 %.1f），這段時間實際建了 %llu 個著色器組合"), bTimeout ? TEXT("完成（有一段超時，不完整）") : bOn ? TEXT("完成") : TEXT("關著（只等了引擎自己的）"), Now - Start, Spent[0], AzrWarmComputeDone(), Spent[1], Spent[2], Created() - StartCount);
	return true;
}

int32 FAzrPrewarm::Watch(double RealSeconds)
{
	if (Stage != EStage::Done) return 0;
	const uint64 C = Created(); const int32 N = int32(C - LastCount); LastCount = C;
	if (N > 0) UE_LOG(LogTemp, Warning, TEXT("[AzrPrewarm] 玩的時候才建著色器：這一格 %d 個（開始玩以後共 %llu 個），這一格 %.0f 毫秒；名字看 LogPSOHitching"), N, C - PlayCount, RealSeconds * 1000);
	return N;
}
