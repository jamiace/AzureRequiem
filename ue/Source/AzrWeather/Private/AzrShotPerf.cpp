// 飛行量測 -AzrPerf=@設定檔（搭配 -AzrFly=@路線檔，不可同時錄影）。規則是導演 12-27 04:37 要的：預熱和編譯不可混進效能數字。
// 天空、雲、反鋸齒的設定自動和操控版一樣（AzrWeatherGameMode），只有張數不鎖。
//   1. 每一趟起飛前：著色器、繪圖狀態、貼圖串流的待辦都是 0，而且連續 kStable 格沒有新的編譯（夠天空圖、雲的陽光分格更新跑完兩輪）
//   2. 每一組開關先各飛一整趟暖機，不計時
//   3. 計時中只要出現編譯、新的繪圖狀態或還沒載完的貼圖，那一趟作廢重飛（最多重飛 kRetry 次，作廢的也列在報告）
//   4. 同一次啟動內輪流飛（A B B A A B…），報每一輪的差和同一組自己的重複誤差
// 設定檔每行一項：skip 秒（起飛後幾秒才計時，預設 4）／rounds 輪數（預設 4）／csv 0|1（引擎分項，預設 1）／set 名稱: 指令; 指令（至少一行，第一行當基準；每一組都要把切換的開關寫全）
// 輸出：perf_report.md、perf_frames.csv（每格毫秒）、csv/*.csv（引擎分項，只含計時的那一段）
#include "AzrShotRunner.h"
#include "AzrWeatherDirector.h"
#include "ContentStreaming.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "HAL/FileManager.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMisc.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "PipelineStateCache.h"
#include "ProfilingDebugging/CsvProfiler.h"
#include "RHI.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrPerf, Log, All);

namespace
{
	constexpr int32 kStable = 300, kRetry = 3;      // 300 格 ＞ 天空圖 128 格分攤的兩輪
	constexpr double kStableSec = 3.0, kWaitSec = 900.0;

	double Pick(TArray<double> V, double Q)
	{
		if (V.Num() == 0) return 0.0;
		V.Sort();
		if (Q == 0.5) return (V[(V.Num() - 1) / 2] + V[V.Num() / 2]) * 0.5;      // 中位數：雙數個取中間兩個的平均
		return V[FMath::Clamp(static_cast<int32>(Q * (V.Num() - 1) + 0.5), 0, V.Num() - 1)];
	}
	uint32 PsoMade() { return PipelineStateCache::GetPSORuntimeCreationStats().TotalPSOCreations; }
	FString CvarNow(const TCHAR* Name) { const IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(Name); return C ? C->GetString() : TEXT("沒有"); }
}

bool AAzrShotRunner::InitPerf(const FString& Arg)
{
	TArray<FString> Lines;
	if (!FFileHelper::LoadFileToStringArray(Lines, *Arg.TrimQuotes().Replace(TEXT("@"), TEXT("")))) { UE_LOG(LogAzrPerf, Error, TEXT("讀不到 -AzrPerf 的設定檔：%s"), *Arg); return false; }
	for (FString L : Lines)
	{
		L.TrimStartAndEndInline();
		FString Key, Rest;
		if (L.IsEmpty() || L.StartsWith(TEXT("#")) || !L.Split(TEXT(" "), &Key, &Rest)) continue;
		if (Key == TEXT("skip")) PerfSkip = FMath::Max(0.0, FCString::Atod(*Rest));
		else if (Key == TEXT("rounds")) PerfRounds = FMath::Clamp(FCString::Atoi(*Rest), 1, 50);
		else if (Key == TEXT("csv")) bPerfCsv = FCString::Atoi(*Rest) != 0;
		else if (Key == TEXT("set"))
		{
			FString Name, Cmds;
			if (!Rest.Split(TEXT(":"), &Name, &Cmds)) Name = Rest;
			FPerfSet S;
			S.Name = Name.TrimStartAndEnd();
			Cmds.ParseIntoArray(S.Cmds, TEXT(";"));
			for (FString& C : S.Cmds) C.TrimStartAndEndInline();
			PerfSets.Add(S);
		}
		else { UE_LOG(LogAzrPerf, Error, TEXT("-AzrPerf 看不懂這一行：%s"), *L); return false; }
	}
	if (bPerfCsv) if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(TEXT("r.GPUCsvStatsEnabled"))) C->Set(1);      // 分項要有顯示卡每個步驟
	if (PerfSets.Num() == 0) PerfSets.Add({TEXT("現在"), {}});
	for (int32 I = 0; I < PerfSets.Num(); I++) PerfQueue.Add({I, -1, 0});      // 每一組先暖一整趟
	for (int32 R = 0; R < PerfRounds; R++)
		for (int32 I = 0; I < PerfSets.Num(); I++) PerfQueue.Add({R % 2 ? PerfSets.Num() - 1 - I : I, R, 0});      // 單數輪倒過來飛，抵掉機器慢慢變熱的影響
	PerfFrames = TEXT("pass,set,round,frame,sim_s,frame_ms,gpu_ms\n");
	return true;
}

void AAzrShotRunner::StartPerfHold()
{
	if (GEngine) for (const FString& C : PerfSets[PerfQueue[PerfPass].Set].Cmds) GEngine->Exec(GetWorld(), *C);
	Stage = EStage::PerfHold;
	Frames = 0;
	ReadyFrames = 0;
	StageStart = ReadyAt = FPlatformTime::Seconds();
	PerfPso = PsoMade();
}

void AAzrShotRunner::TickPerf(float DeltaSeconds)
{
	const double Now = FPlatformTime::Seconds();
	FPerfPass& P = PerfQueue[PerfPass];
	AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
	int32 NSh = 0, NPso = 0, NStr = 0;
	PendingWork(NSh, NPso, NStr);
	const uint32 Made = PsoMade();
	if (Stage == EStage::PerfHold)
	{
		PlaceFly(0.0);
		if (Dir) Dir->SetCloudClock(0.0, false);      // 每一趟的雲都在同一個位置
		if (NSh || NPso || NStr || Made != PerfPso) { ReadyFrames = 0; ReadyAt = Now; PerfPso = Made; }
		else ReadyFrames++;
		const bool bLate = Now - StageStart > kWaitSec;
		if (!bLate && (ReadyFrames < kStable || Now - ReadyAt < kStableSec)) return;
		P.Why = bLate ? FString::Printf(TEXT("等了 %.0f 秒還沒載完（著色器 %d、繪圖狀態 %d、貼圖 %d）"), kWaitSec, NSh, NPso, NStr) : FString();
		P.WaitSec = Now - StageStart;
		P.Ms.Reset(); P.Gpu.Reset();
		FlyTime = 0; FlyLastReal = Now; Frames = 0; bPerfTiming = false;
		Stage = EStage::PerfRun;
		return;
	}
	const double Ms = (Now - FlyLastReal) * 1000.0;
	FlyLastReal = Now;
	FlyTime += DeltaSeconds;
	PlaceFly(FlyTime);
	const bool bCount = P.Round >= 0;
	if (bPerfTiming)
	{
		// 這一格的毫秒＝上一格到這一格；編譯、載入也看這一格為止
		if (P.Why.IsEmpty() && (NSh || NPso || NStr || Made != PerfPso))
			P.Why = FString::Printf(TEXT("第 %.1f 秒：著色器 %d、繪圖狀態等待 %d、新建 %d、貼圖 %d"), FlyTime, NSh, NPso, Made - PerfPso, NStr);
		const double Gpu = FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles());
		P.Ms.Add(Ms); P.Gpu.Add(Gpu);
		PerfFrames += FString::Printf(TEXT("%d,%s,%d,%d,%.4f,%.3f,%.3f\n"), PerfPass, *PerfSets[P.Set].Name, P.Round, Frames, FlyTime, Ms, Gpu);
	}
	else if (bCount && FlyTime >= PerfSkip)
	{
		bPerfTiming = true;
		PerfPso = Made;
#if CSV_PROFILER
		if (bPerfCsv && !FCsvProfiler::Get()->IsCapturing()) FCsvProfiler::Get()->BeginCapture(-1, FPaths::Combine(OutDir, TEXT("csv")), FString::Printf(TEXT("p%02d_set%d_round%d.csv"), PerfPass, P.Set, P.Round));
#endif
	}
	Frames++;
	const bool bStop = Frames % 60 == 0 && IFileManager::Get().FileExists(*FPaths::Combine(OutDir, TEXT("stop.txt")));
	if (FlyTime < FlyArgs[2] && !bStop) return;
#if CSV_PROFILER
	if (FCsvProfiler::Get()->IsCapturing()) FCsvProfiler::Get()->EndCapture();
#endif
	if (bCount && P.Ms.Num() < 30 && P.Why.IsEmpty()) P.Why = TEXT("計時不到 30 格");
	if (bStop) P.Why = TEXT("中途停止");
	UE_LOG(LogAzrPerf, Log, TEXT("第 %d 趟 %s %s：中位 %.2f 毫秒，%d 格 %s"), PerfPass, *PerfSets[P.Set].Name, bCount ? *FString::Printf(TEXT("第 %d 輪"), P.Round + 1) : TEXT("暖機"), Pick(P.Ms, 0.5), P.Ms.Num(), *P.Why);
	if (!bStop && bCount && !P.Why.IsEmpty() && P.Try < kRetry) { const FPerfPass Again{P.Set, P.Round, P.Try + 1}; PerfQueue.Insert(Again, PerfPass + 1); }      // P 在這之後不可再用
	PerfPass++;
	if (!bStop && PerfPass < PerfQueue.Num()) { StartPerfHold(); return; }
	SavePerf();
	StageStart = Now;
	Stage = EStage::FlyFlush;
}

void AAzrShotRunner::SavePerf()
{
	const int32 Done = FMath::Min(PerfPass, PerfQueue.Num());
	FString R = TEXT("# 飛行量測\n\n");
	R += FString::Printf(TEXT("路線 %.0f 秒，起飛 %.0f 秒後開始計時。每組先暖機一整趟；計時中有編譯或載入的那一趟作廢重飛。\nr.VSync %s、t.MaxFPS %s、r.ScreenPercentage %s、r.TSR.History.ScreenPercentage %s、azr.CloudVol %s、azr.CloudPass %s、azr.CloudHigh %s、azr.CloudPass.Fast %s\n\n"),
	                     FlyArgs[2], PerfSkip, *CvarNow(TEXT("r.VSync")), *CvarNow(TEXT("t.MaxFPS")), *CvarNow(TEXT("r.ScreenPercentage")),
	                     *CvarNow(TEXT("r.TSR.History.ScreenPercentage")), *CvarNow(TEXT("azr.CloudVol")), *CvarNow(TEXT("azr.CloudPass")), *CvarNow(TEXT("azr.CloudHigh")), *CvarNow(TEXT("azr.CloudPass.Fast")));
	// 真正的畫面大小：Windows 的顯示縮放會把視窗縮小（12-27 有兩批量到 1536×864 卻當成 1920×1080）
	FVector2D View(0, 0);
	if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->GetViewportSize(View);
	const FIntPoint Got(FMath::RoundToInt(View.X), FMath::RoundToInt(View.Y)); const bool bHd = Got == FIntPoint(2560, 1600) || Got == FIntPoint(1920, 1080);      // 12-30 起以導演自己玩的 2560×1600 為準，1920×1080 只當參考
	R += FString::Printf(TEXT("實際畫面 %.0f×%.0f%s\n\n"), View.X, View.Y, bHd ? TEXT("") : TEXT("　**不是 2560×1600 也不是 1920×1080，這份數字不能用**"));
	if (!bHd) UE_LOG(LogAzrPerf, Error, TEXT("實際畫面 %.0f×%.0f，不是 2560×1600 也不是 1920×1080"), View.X, View.Y);
	for (const FPerfSet& S : PerfSets) R += FString::Printf(TEXT("- %s：%s\n"), *S.Name, S.Cmds.Num() ? *FString::Join(S.Cmds, TEXT("；")) : TEXT("不改開關"));
	R += TEXT("\n| 趟 | 組 | 輪 | 中位 | 平均 | 最慢 1% | 最慢一格 | 顯示卡中位 | 格數 | 起飛前等（秒） | 算數嗎 |\n|---|---|---|---|---|---|---|---|---|---|---|\n");
	TArray<TArray<double>> Med;      // [組][輪]，沒有就是 0
	Med.SetNum(PerfSets.Num());
	for (TArray<double>& M : Med) M.SetNumZeroed(PerfRounds);
	for (int32 I = 0; I < Done; I++)
	{
		const FPerfPass& P = PerfQueue[I];
		if (P.Round < 0) { R += FString::Printf(TEXT("| %d | %s | 暖機 | | | | | | | %.0f | 不計 |\n"), I, *PerfSets[P.Set].Name, P.WaitSec); continue; }
		double Sum = 0;
		for (const double V : P.Ms) Sum += V;
		if (P.Why.IsEmpty()) Med[P.Set][P.Round] = Pick(P.Ms, 0.5);
		R += FString::Printf(TEXT("| %d | %s | %d | %.2f | %.2f | %.2f | %.2f | %.2f | %d | %.0f | %s |\n"), I, *PerfSets[P.Set].Name, P.Round + 1, Pick(P.Ms, 0.5), P.Ms.Num() ? Sum / P.Ms.Num() : 0.0,
		                     Pick(P.Ms, 0.99), Pick(P.Ms, 1.0), Pick(P.Gpu, 0.5), P.Ms.Num(), P.WaitSec, P.Why.IsEmpty() ? TEXT("算") : *(TEXT("作廢：") + P.Why));
	}
	R += TEXT("\n| 組 | 有效輪數 | 中位 | 自己的重複誤差（最大減最小） | 和第一組同輪的差（中位） | 差的範圍 |\n|---|---|---|---|---|---|\n");
	for (int32 I = 0; I < PerfSets.Num(); I++)
	{
		TArray<double> A, D;
		for (int32 K = 0; K < PerfRounds; K++)
		{
			if (Med[I][K] > 0) A.Add(Med[I][K]);
			if (I > 0 && Med[I][K] > 0 && Med[0][K] > 0) D.Add(Med[I][K] - Med[0][K]);
		}
		R += FString::Printf(TEXT("| %s | %d | %.2f | %.2f | %s | %s |\n"), *PerfSets[I].Name, A.Num(), Pick(A, 0.5), Pick(A, 1.0) - Pick(A, 0.0),
		                     D.Num() ? *FString::Printf(TEXT("%+.2f"), Pick(D, 0.5)) : TEXT("—"), D.Num() ? *FString::Printf(TEXT("%+.2f～%+.2f"), Pick(D, 0.0), Pick(D, 1.0)) : TEXT("—"));
	}
	R += TEXT("\n差的範圍跨過 0，就是分不出有沒有省。\n");
	FFileHelper::SaveStringToFile(R, *FPaths::Combine(OutDir, TEXT("perf_report.md")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	FFileHelper::SaveStringToFile(PerfFrames, *FPaths::Combine(OutDir, TEXT("perf_frames.csv")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	UE_LOG(LogAzrPerf, Log, TEXT("飛行量測完成 → %s"), *OutDir);
}
