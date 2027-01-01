#include "AzrPrewarm.h"

#include "AzrPsoPlan.h"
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
		// 換天空那一格雲還沒畫好，畫面格式和平常不同（R11G11B10），傍晚的光暈前置步驟就要另一份著色器。讀取時白天、傍晚各輪 8 格，所以連開 5 次（20 格）才兩種都畫得到
		TEXT("azr.CloudPass.NoAA=0"), TEXT("azr.CloudPass.NoAA=0"), TEXT("azr.CloudPass.NoAA=0"), TEXT("azr.CloudPass.NoAA=0"), TEXT("azr.CloudPass.NoAA=0"),
	};
	constexpr int32 kSwitchFrames = 4, kDrawFrames = 30, kQuiet = 20;      // 開關各用幾格、至少畫幾格、最後連續幾格沒有新著色器才算好【提案】
	constexpr double kStuck = 120;      // 連續幾秒沒有進展就算卡住：畫面寫原因，繼續等【提案】
	constexpr int32 kEngine = 40, kQuietItems = 2;      // 進度條上，引擎自己的預先編譯算 40 項、最後確認算 2 項【提案】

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

namespace { int32 JobsLeft() { return (GShaderCompilingManager ? GShaderCompilingManager->GetNumRemainingJobs() : 0) + int32(PipelineStateCache::NumActivePrecacheRequests()) + AzrPsoPlanLeft(); } }

FIntPoint FAzrPrewarm::Count() const
{
	static const int32 Switches_ = SwitchList().Num();
	const int32 N = AzrWarmComputeNum(), All = kEngine + N + Switches_ + kQuietItems;
	if (Stage == EStage::Done) return FIntPoint(All, All);
	int32 X = 0;
	if (Stage == EStage::Engine) X = Peak > 0 ? int32(kEngine * (1 - double(JobsLeft()) / FMath::Max(Peak, 1))) : 0;
	else if (Stage == EStage::Compute) X = kEngine + AzrWarmComputeDone();
	else X = kEngine + N + Index + (Quiet * 2 >= kQuiet ? 1 : 0);
	Most = FMath::Max(Most, FMath::Clamp(X, 0, All - 1)); return FIntPoint(Most, All);
}

FString FAzrPrewarm::Doing() const
{
	if (Stage == EStage::Done) return TEXT("好了");
	if (const int32 J = JobsLeft(); J > 0) return FString::Printf(TEXT("編譯著色器（還剩 %d 個）"), J);
	if (Stage == EStage::Engine) return TEXT("載入場景");
	if (Stage == EStage::Compute) return FString::Printf(TEXT("準備雲和天空（%d／%d）"), AzrWarmComputeDone(), AzrWarmComputeNum());
	if (const int32 N = IStreamingManager::Get().GetNumWantingResources(); N > 0) return FString::Printf(TEXT("載入貼圖和模型（還剩 %d 個）"), N);
	return TEXT("準備爆炸、煙和噴火");
}

bool FAzrPrewarm::Tick()
{
	if (Stage == EStage::Done) return true;
	const double Now = FPlatformTime::Seconds();
	// 雲端用處理器算圖一格要好幾秒，量不出卡頓，預設不跑（要試就加 -AzrPrewarm）
	static const bool bSoft = FParse::Param(FCommandLine::Get(), TEXT("AllowSoftwareRendering")) && !FParse::Param(FCommandLine::Get(), TEXT("AzrPrewarm"));
	const bool bOn = CVarOn.GetValueOnGameThread() != 0 && !bSoft;
	if (Start == 0) { Start = StageStart = MovedAt = Now; StartCount = LastCount = Created(); }
	Frames++; AzrPsoPlanStart(); AzrPsoPlanTick();
	const int32 Jobs = JobsLeft(), Streaming = IStreamingManager::Get().GetNumWantingResources(); Peak = FMath::Max(Peak, Jobs);
	// 有沒有在動：待辦變少、做到下一項、又建了新的著色器都算
	FString Missing; if (Stage == EStage::Draw && Index >= StageCount) for (const FString& W : Want) if (!Drawn.Contains(W)) Missing += (Missing.IsEmpty() ? TEXT("") : TEXT("、")) + W;
	const uint64 Mark_ = (uint64(Stage) << 56) ^ (uint64(Jobs) << 40) ^ (uint64(Index) << 32) ^ (uint64(AzrWarmComputeDone()) << 24) ^ (uint64(Streaming) << 12) ^ Created();
	if (Mark_ != Moved) { Moved = Mark_; MovedAt = Now; Why.Reset(); }
	else if (Now - MovedAt > (Missing.IsEmpty() ? kStuck : 5.0) && Why.IsEmpty())
	{
		Why = !Missing.IsEmpty() ? FString::Printf(TEXT("這幾樣還沒預熱到：%s"), *Missing) : Streaming > 0 && Jobs == 0 && Stage == EStage::Draw ? FString::Printf(TEXT("還有 %d 個貼圖或模型沒載完，已經 %.0f 秒沒有進展"), Streaming, kStuck) : Jobs > 0 ? FString::Printf(TEXT("著色器還有 %d 個沒編完，已經 %.0f 秒沒有進展"), Jobs, kStuck) : Stage == EStage::Compute ? FString::Printf(TEXT("第 %d 個雲著色器編不出來，已經 %.0f 秒沒有進展"), AzrWarmComputeDone() + 1, kStuck) : FString::Printf(TEXT("「%s」這一步 %.0f 秒沒有進展"), *Doing(), kStuck);
		UE_LOG(LogTemp, Error, TEXT("[AzrPrewarm] 卡住：%s。不會自己起飛"), *Why);
	}
	if (Stage == EStage::Engine)
	{
		if (Jobs == 0 && Frames > (bSoft ? 12 : 30)) Next(bOn ? EStage::Compute : EStage::Done);
	}
	else if (Stage == EStage::Compute)
	{
		const int32 N = AzrWarmComputeNum();
		if (Index < N) { if (AzrWarmComputeDone() >= Index) AzrWarmComputeOne(Index++); }
		else if (AzrWarmComputeDone() >= N) { StageCount = SwitchList().Num(); Next(EStage::Draw); }
	}
	else if (Stage == EStage::Draw)
	{
		const uint64 C = Created(); Quiet = C == LastCount && Jobs == 0 && Streaming == 0 && Missing.IsEmpty() ? Quiet + 1 : 0; LastCount = C;
		if (Index < StageCount)
		{
			const int32 K = Frames - kDrawFrames; if (K >= 0) { if (K % kSwitchFrames == 0) { if (K > 0) Switch(Index++, false); if (Index < StageCount) Switch(Index, true); else Quiet = 0; } }
		}
		else if (Quiet >= kQuiet) Next(EStage::Done);
	}
	if (Stage != EStage::Done) return false;
	PlayCount = LastCount = Created(); CVarDone->Set(1, ECVF_SetByCode);
	UE_LOG(LogTemp, Display, TEXT("[AzrPrewarm] 預熱%s：共 %.1f 秒（引擎預先編譯 %.1f、運算著色器 %d 個 %.1f、特效和開關 %.1f），這段時間實際建了 %llu 個著色器組合"), bOn ? TEXT("完成") : TEXT("關著（只等了引擎自己的）"), Now - Start, Spent[0], AzrWarmComputeDone(), Spent[1], Spent[2], Created() - StartCount);
	return true;
}

void FAzrPrewarm::Loaded()
{
	if (Stage != EStage::Done) return;
	const uint64 C = Created(), N = C - LastCount; LastCount = C; PlayCount += N;
	if (N > 0) UE_LOG(LogTemp, Display, TEXT("[AzrPrewarm] 讀取畫面後面建了 %llu 個著色器，不算玩的時候"), N);
}

int32 FAzrPrewarm::Watch(double RealSeconds)
{
	AzrPsoPlanRecord(); if (Stage != EStage::Done) return 0;
	static double From = 0; AzrPsoPlanRest();
	if (From == 0)      // 第一格：預熱完到起飛之間（讀取畫面還蓋著）建的分開記，不算玩的時候
	{
		From = FPlatformTime::Seconds(); const uint64 Before = Created() - LastCount; PlayCount = LastCount = Created();
		if (Before > 0) UE_LOG(LogTemp, Display, TEXT("[AzrPrewarm] 預熱完到起飛之間又建了 %llu 個，讀取畫面還蓋著"), Before);
		return 0;
	}
	const uint64 C = Created(); const int32 N = int32(C - LastCount); LastCount = C;
	if (N > 0) UE_LOG(LogTemp, Warning, TEXT("[AzrPrewarm] 玩的時候才建著色器：這一格 %d 個（開始玩以後共 %llu 個），這一格 %.0f 毫秒；名字看 LogPSOHitching"), N, C - PlayCount, RealSeconds * 1000);
	if (N > 0) AzrPsoPlanLate(N, RealSeconds * 1000, FPlatformTime::Seconds() - From);
	return N;
}
