// 「真的開過、編完、飛過、正常離開」的機器紀錄，上線關卡用（tools/ue/pc/first_run.py 讀、ue/docs/gate.md 說明）。
//   加 -AzrRunRecord=檔案：每秒重寫一次，中途當掉也看得出停在哪一步、還剩幾個著色器。正式版沒有記錄檔，所以自己寫。
//   平常玩：同樣的內容寫進遊戲的 Saved/azr_runs.txt，每開一次一行，最多留 50 行，只在本機、不外傳。開始、編完、飛 10 秒、之後每分鐘、離開時更新那一行，寫檔在別的執行緒。
//   飛行中哪一秒不到 45 張，或有一格超過 50 毫秒，就在 Saved/azr_slow.txt 記一行：那一秒幾張、最慢一張、顯示卡和處理器各花幾毫秒、新編幾個著色器、高度、顯存、顯示卡溫度和降速原因。
//   只從外面看（引擎的計數、azr.PrewarmDone、鏡頭有沒有真的在移動），不問遊戲「你好了嗎」，也不改別人的檔。
#include "AzrCpuParts.h"
#include "AzrWeatherDirector.h"
#include "Async/Async.h"
#include "Camera/PlayerCameraManager.h"
#include "Containers/StaticArray.h"
#include "Containers/Ticker.h"
#include "CoreGlobals.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMemory.h"
#include "HAL/FileManager.h"
#include "Misc/Paths.h"
#include "Containers/StringConv.h"
#include "Misc/App.h"
#include "Misc/CommandLine.h"
#include "Misc/CoreDelegates.h"
#include "Misc/DelayedAutoRegister.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "PipelineStateCache.h"
#include "DynamicRHI.h"
#include "HAL/PlatformProcess.h"
#include "RenderTimer.h"
#include "RHIGlobals.h"
#include "Stats/Stats.h"
#if STATS
#include "Stats/StatsData.h"
#endif
#include "UnrealClient.h"
#include "UnrealEngine.h"

#if PLATFORM_WINDOWS
#include "Windows/AllowWindowsPlatformTypes.h"
#include <dxgi1_4.h>
#include "Windows/HideWindowsPlatformTypes.h"
#endif

namespace
{
	/** 這個遊戲自己現在用多少顯示記憶體：專用、共用（位元組）。引擎的 RHIGetMemoryStats 在正式版不更新（只有 STATS 版會），所以直接問 Windows。問不到回 false */
	bool Vram(int64& Own, int64& Shared)
	{
#if PLATFORM_WINDOWS
		static IDXGIAdapter3* Card = []() -> IDXGIAdapter3*
		{
			IDXGIFactory1* Factory = nullptr; if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1), reinterpret_cast<void**>(&Factory)))) return nullptr;
			IDXGIAdapter3* Found = nullptr; IDXGIAdapter1* One = nullptr;
			for (::UINT I = 0; !Found && Factory->EnumAdapters1(I, &One) == S_OK; I++)      // 筆電有兩張顯示卡：找遊戲真的在用的那張
			{
				DXGI_ADAPTER_DESC1 D; if (SUCCEEDED(One->GetDesc1(&D)) && FString(D.Description).TrimStartAndEnd() == GRHIAdapterName.TrimStartAndEnd()) One->QueryInterface(__uuidof(IDXGIAdapter3), reinterpret_cast<void**>(&Found));
				One->Release(); One = nullptr;
			}
			Factory->Release(); return Found;      // 留到遊戲結束
		}();
		DXGI_QUERY_VIDEO_MEMORY_INFO A, B;
		if (Card && SUCCEEDED(Card->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &A)) && SUCCEEDED(Card->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL, &B))) { Own = int64(A.CurrentUsage); Shared = int64(B.CurrentUsage); return true; }
#endif
		return false;
	}

	/** 顯示卡現在的溫度（度）、功率（瓦）、時脈（MHz）、降速原因（NVML 的位元，0x80＝供電保護煞車、0x40＝過熱）；Brake＝開機以來供電保護煞車累計幾奈秒，問不到 -1（欄位編號 271 照 NVIDIA 的 nvml.h）。問 NVIDIA 驅動自己帶的 nvml.dll，問不到就空白。會等，只在別的執行緒叫 */
	struct FCard { FString Text = TEXT(",,,"); int64 Brake = -1; };
	FCard CardState()
	{
		FCard Out;
#if PLATFORM_WINDOWS
		struct FNvml
		{
			void* Card = nullptr; int (*Heat)(void*, int, unsigned*) = nullptr; int (*Power)(void*, unsigned*) = nullptr; int (*Clock)(void*, int, unsigned*) = nullptr; int (*Why)(void*, unsigned long long*) = nullptr; int (*Fields)(void*, int, void*) = nullptr;
			FNvml()
			{
				void* Dll = FPlatformProcess::GetDllHandle(TEXT("nvml.dll")); if (!Dll) return;
				int (*Init)() = reinterpret_cast<int (*)()>(FPlatformProcess::GetDllExport(Dll, TEXT("nvmlInit_v2"))); int (*Get)(unsigned, void**) = reinterpret_cast<int (*)(unsigned, void**)>(FPlatformProcess::GetDllExport(Dll, TEXT("nvmlDeviceGetHandleByIndex_v2")));
				Heat = reinterpret_cast<decltype(Heat)>(FPlatformProcess::GetDllExport(Dll, TEXT("nvmlDeviceGetTemperature"))); Power = reinterpret_cast<decltype(Power)>(FPlatformProcess::GetDllExport(Dll, TEXT("nvmlDeviceGetPowerUsage")));
				Clock = reinterpret_cast<decltype(Clock)>(FPlatformProcess::GetDllExport(Dll, TEXT("nvmlDeviceGetClockInfo"))); Why = reinterpret_cast<decltype(Why)>(FPlatformProcess::GetDllExport(Dll, TEXT("nvmlDeviceGetCurrentClocksThrottleReasons")));
				Fields = reinterpret_cast<decltype(Fields)>(FPlatformProcess::GetDllExport(Dll, TEXT("nvmlDeviceGetFieldValues")));
				if (!Init || !Get || !Heat || !Power || !Clock || !Why || Init() != 0 || Get(0, &Card) != 0) Card = nullptr;
			}
		};
		static FNvml N; unsigned T = 0, W = 0, M = 0; unsigned long long Y = 0;
		if (N.Card && N.Heat(N.Card, 0, &T) == 0 && N.Clock(N.Card, 0, &M) == 0 && N.Why(N.Card, &Y) == 0) { const bool bWatt = N.Power(N.Card, &W) == 0; Out.Text = FString::Printf(TEXT("%u,%d,%u,0x%llx"), T, bWatt ? int32(W / 1000) : -1, M, Y); }
		struct FField { uint32 Id = 271, Scope = 0; int64 Stamp = 0, Latency = 0; int32 Type = 0, Ret = -1; uint64 Value = 0; } F; static_assert(sizeof(FField) == 40);
		if (N.Card && N.Fields && N.Fields(N.Card, 1, &F) == 0 && F.Ret == 0) Out.Brake = int64(F.Value);
#endif
		return Out;
	}

	struct FRunRecord
	{
		// 慢的那幾秒。SlowRows＝這一趟記的，SlowOld＝檔案裡之前的。飛行中每秒在別的執行緒問一次顯示卡，煞車累計相減才知道這一秒煞多久
		TArray<FString> SlowOld, SlowRows; TFuture<FCard> Asking; FString Row, Parts; double TickAt = 0, SecMax = 0, SecGpu = 0, SecGpuMax = 0, SecDraw = 0, SecGame = 0, BrakeMs = 0; int32 TickFrames = 0, SlowSecs = 0; uint64 SecMade = 0; int64 BrakeWas = -1;
		static FString SlowFile() { return FPaths::ProjectSavedDir() / TEXT("azr_slow.txt"); }
		void Answer()
		{
			if (!Asking.IsValid() || !Asking.IsReady()) return;
			const FCard C = Asking.Get(); Asking = TFuture<FCard>(); const double Ms = C.Brake >= 0 && BrakeWas >= 0 ? (C.Brake - BrakeWas) / 1e6 : -1; BrakeWas = C.Brake; if (Ms > 0) BrakeMs += Ms;
			if (!Row.IsEmpty()) { SlowRows.Add(FString::Printf(TEXT("%s%s,%.1f%s"), *Row, *C.Text, Ms, *Parts)); Row.Reset(); }
		}
		void Second(double Now, double Dt)
		{
			Answer(); const double Gpu = FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles());
			TickFrames++; SecMax = FMath::Max(SecMax, Dt); SecGpu += Gpu; SecGpuMax = FMath::Max(SecGpuMax, Gpu); SecDraw += FPlatformTime::ToMilliseconds(GRenderThreadTime); SecGame += FPlatformTime::ToMilliseconds(GGameThreadTime);
			const double Span = Now - TickAt; if (Span < 1) return;
			if (Span >= 5) BrakeWas = -1;      // 剛起飛、暫停回來：中間煞的不算在飛
			const bool bLow = TickAt > 0 && Span < 5 && TickFrames / Span < 45, bSlow = bLow || (TickAt > 0 && Span < 5 && SecMax > .05); if (bLow) SlowSecs++;      // 整秒還有 54 張、單獨一格 117 毫秒的也要記（1/2 第一關空戰第 11 秒，當時查不到卡在哪）
			FString Cpu; azrcpu::FState& Part = azrcpu::Get(); for (double& M : Part.Ms) { Cpu += FString::Printf(TEXT(",%.2f"), M / TickFrames); M = 0; } Cpu += FString::Printf(TEXT(",%d,%d"), Part.Puffs, Part.Verts);
			if (!Asking.IsValid())
			{
				if (bSlow) Parts = Cpu;
				static IConsoleVariable* Cap = IConsoleManager::Get().FindConsoleVariable(TEXT("t.MaxFPS")); static IConsoleVariable* Pct = IConsoleManager::Get().FindConsoleVariable(TEXT("r.ScreenPercentage"));
				if (bSlow && SlowRows.Num() < 1500) Row = FString::Printf(TEXT("%s,%.0f,%.1f,%.0f,%.1f,%.1f,%.1f,%.1f,%llu,%.0f,%.0f,%.0f,%.1f,"), *FDateTime::Now().ToString(TEXT("%H:%M:%S")), FlySec, TickFrames / Span, SecMax * 1000, SecGpu / TickFrames, SecGpuMax, SecDraw / TickFrames, SecGame / TickFrames, Made - SecMade, Eye.Z / 100, VramNow / 1048576.0, Cap ? Cap->GetFloat() : -1.f, Pct ? Pct->GetFloat() : -1.f);
				Asking = Async(EAsyncExecution::ThreadPool, [] { return CardState(); });
			}
			TickAt = Now; SecMax = SecGpu = SecGpuMax = SecDraw = SecGame = 0; TickFrames = 0; SecMade = Made;
		}
		int64 VramNow = 0;
		FString File, LateFirst, Born = FDateTime::Now().ToString(); TStaticArray<int32, 2000> Hist{InPlace, 0}; double FrameMax = -1;      // 飛的時候每一張花幾毫秒（半毫秒一格）：平均張數看不出頓
		TArray<FString> Old; TFuture<void> Writing; FString Ver; double FlyAt = -1, NextPlay = 0; int32 Step = 0, Skies = 0; int64 VramPeak = -1, SharedPeak = -1;      // Old＝之前幾次開的那幾行
		FIntPoint View{0, 0}; TArray<float> Secs; double SecAt = 0, Warm = 0, WarmAt = 0; int32 SecFrames = 0;      // Secs＝起飛後每一秒的張數（只寫進 -AzrRunRecord 的檔）；Warm＝飛這麼多秒以後，最慢 1% 和最慢一張才開始算
		int64 LateAt = 0; int32 Late = 0; double Last = 0, Wrote = 0, Stall = 0, CompileSec = -1, FlySec = 0, CompilePeak = -1, FlyLow = -1; int32 Most = 0, Left = 0, Frames = 0; uint64 Made = 0, MadeWhenFlying = 0; bool bFlying = false, bClean = false; FVector Eye = FVector::ZeroVector, From = FVector::ZeroVector;

		// 修當機那組寫的：玩的時候真的漏編，一次一行（AzrPsoPlan.cpp）。檔案會一直接下去，只算這一趟多出來的
		static FString LateFile() { return FPaths::ProjectSavedDir() / TEXT("azr_late_shaders.txt"); }
		void ReadLate()
		{
			if (IFileManager::Get().FileSize(*LateFile()) <= LateAt) return;
			TArray<uint8> B; if (!FFileHelper::LoadFileToArray(B, *LateFile(), FILEREAD_AllowWrite) || B.Num() <= LateAt) return;
			const FUTF8ToTCHAR T(reinterpret_cast<const ANSICHAR*>(B.GetData() + LateAt), int32(B.Num() - LateAt)); TArray<FString> L; FString(T.Length(), T.Get()).ParseIntoArrayLines(L); Late = L.Num(); if (Late > 0) LateFirst = L[0].Left(300);
		}
		static uint64 Created() { return PipelineStateCache::GetPSORuntimeCreationStats().TotalPSOCreations; }
		static APlayerCameraManager* Camera()
		{
			if (GEngine) for (const FWorldContext& C : GEngine->GetWorldContexts()) if (C.WorldType == EWorldType::Game && C.World()) if (const APlayerController* P = C.World()->GetFirstPlayerController()) return P->PlayerCameraManager;
			return nullptr;
		}
		bool Tick(float)
		{
			const double Now = FPlatformTime::Seconds(), Dt = Now - Last; Last = Now;
			static const bool bSay = FParse::Param(FCommandLine::Get(), TEXT("AzrCpuParts"));      // 測試用：不管有沒有在飛，每 60 格印一次平均（雲端不畫圖快轉時用）
			if (bSay) { SecGame += FPlatformTime::ToMilliseconds(GGameThreadTime); if (++TickFrames >= 60) { FString Cpu; azrcpu::FState& Part = azrcpu::Get(); for (double& M : Part.Ms) { Cpu += FString::Printf(TEXT(",%.2f"), M / TickFrames); M = 0; } UE_LOG(LogTemp, Display, TEXT("主執行緒分項,%llu,%.2f%s,%d,%d"), GFrameCounter, SecGame / TickFrames, *Cpu, Part.Puffs, Part.Verts); SecGame = 0; TickFrames = 0; } return true; }
			Left = int32(PipelineStateCache::NumActivePrecacheRequests()); Most = FMath::Max(Most, Left); Made = Created();
			if (CompileSec < 0)
			{
				Stall = FMath::Max(Stall, Dt);      // 編譯時畫面最久停住幾秒
				static IConsoleVariable* Done = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.PrewarmDone")); if (Done && Done->GetInt() == 1) { CompileSec = Now - GStartTime; CompilePeak = FPlatformMemory::GetStats().PeakUsedVirtual / 1048576.0; }
			}
			else if (const APlayerCameraManager* C = Camera())
			{
				// 鏡頭每秒 20～3000 公尺才算在飛：停著、暫停、重飛時跳一大段都不算
				const FVector At = C->GetCameraLocation(); const double Speed = Dt > 0 ? FVector::Dist(At, Eye) / 100 / FMath::Max(FApp::GetDeltaTime(), 1e-4) : 0; Eye = At;      // 用遊戲自己的這一格幾秒：固定步長時也對
				if (Speed > 20 && Speed < 3000) { if (!bFlying) { bFlying = true; FlyAt = Now - GStartTime; MadeWhenFlying = Made; From = At; } Frames++; Hist[FMath::Clamp(int32(Dt * 2000), 0, 1999)]++; FrameMax = FMath::Max(FrameMax, Dt * 1000); FlySec += FMath::Min(Dt, 1.0); Second(Now, Dt); }
				if (bFlying && !File.IsEmpty())
				{
					if (SecAt <= 0) SecAt = Now; else SecFrames++;
					if (const double Gone = Now - SecAt; Gone >= 1) { for (int32 I = 0; I < FMath::RoundToInt(Gone) && Secs.Num() < 3600; I++) Secs.Add(float(SecFrames / Gone)); SecAt = Now; SecFrames = 0; }      // 一格停好幾秒，就算好幾秒都掉
					if (Warm > 0 && FlySec >= Warm) { Warm = 0; FrameMax = -1; Frames = 0; WarmAt = FlySec; for (int32& H : Hist) H = 0; }
				}
				if (bFlying && Now - Wrote >= 1) if (const AAzrWeatherDirector* Sky = AAzrWeatherDirector::Find(C->GetWorld())) Skies |= 1 << FMath::Clamp(Sky->CurrentSky(), 0, 9);      // 飛過哪幾份天空
				if (bFlying && Now - Wrote >= 1) { const double M = FPlatformMemory::GetStats().UsedVirtual / 1048576.0; FlyLow = FlyLow < 0 ? M : FMath::Min(FlyLow, M); }      // 飛行時最低用多少；編譯吃的＝編完前的最高減這個
			}
			if (Now - Wrote >= 1)
			{
				if (GEngine && GEngine->GameViewport && GEngine->GameViewport->Viewport) if (const FIntPoint V = GEngine->GameViewport->Viewport->GetSizeXY(); V.X > 0) View = V;      // 每秒記：離開時才問，視窗已經收掉，會寫成 0x0
				Wrote = Now; int64 Own = -1, Shared = -1; if (Vram(Own, Shared)) { VramNow = Own; VramPeak = FMath::Max(VramPeak, Own); SharedPeak = FMath::Max(SharedPeak, Shared); }
				if (!File.IsEmpty()) { ReadLate(); Save(); }
				if (const int32 S = FlySec >= 10 ? 2 : CompileSec >= 0 ? 1 : 0; S > Step || (S == 2 && Now >= NextPlay)) { Step = S; NextPlay = Now + 60; Play(false); }
			}
			return true;
		}
		static FString PlayFile() { return FPaths::ProjectSavedDir() / TEXT("azr_runs.txt"); }
		void Play(bool bWait)
		{
			ReadLate(); if (Writing.IsValid()) Writing.Wait();
			TArray<FString> L = Old, S; L.Add(Line()); if (SlowRows.Num() > 0) { S = SlowOld; S.Add(FString::Printf(TEXT("# %s %s %dx%d　時刻,飛了幾秒,張數,最慢一張ms,顯示卡平均ms,顯示卡最慢ms,繪圖緒ms,遊戲緒ms,新編著色器,高度m,顯存MB,張數上限,3D縮放%%,溫度,瓦,時脈MHz,降速原因,這一秒煞車ms,主執行緒每格ms（%s）,煙火片數,煙火點數"), *Born, *Ver, View.X, View.Y, azrcpu::Names())); S.Append(SlowRows); }
			Writing = Async(EAsyncExecution::ThreadPool, [L, S] { if (S.Num() > 0) FFileHelper::SaveStringToFile(FString::Join(S, TEXT("\n")) + TEXT("\n"), *SlowFile(), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM); FFileHelper::SaveStringToFile(FString::Join(L, TEXT("\n")) + TEXT("\n"), *PlayFile(), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM); });
			if (bWait) Writing.Wait();
		}
		// 檢查用的檔多寫：每秒幾張、暖機多久、引擎真的在用的設定
		FString Full() const
		{
			auto Var = [](const TCHAR* Name) { const IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(Name); return V ? V->GetFloat() : -1.f; };
			return Line().LeftChop(1) + FString::Printf(TEXT(",\"max_fps\":%.0f,\"history_pct\":%.1f,\"warm_sec\":%.1f,\"secs\":[%s]}"), Var(TEXT("t.MaxFPS")), Var(TEXT("r.TSR.History.ScreenPercentage")), WarmAt, *FString::JoinBy(Secs, TEXT(","), [](float V) { return FString::Printf(TEXT("%.1f"), V); }));
		}
		void Save() const { FFileHelper::SaveStringToFile(Full() + TEXT("\n"), *File, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM); }
		FString Line() const
		{
			static IConsoleVariable* Slow = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.PsoSlowSec")); static IConsoleVariable* SlowName = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.PsoSlowName"));      // 修當機那組記的；沒有就是沒量到
			static IConsoleVariable* Missing = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.PsoListMissing"));      // 編完才算數；沒有這個變數＝這一版不會記漏編，兩項都寫 -1
			static IConsoleVariable* Scale = IConsoleManager::Get().FindConsoleVariable(TEXT("r.ScreenPercentage"));      // 視窗大小不等於真的畫多少點：大螢幕遊戲會自己少畫再放大（AzrJetPawn FitResolution）
			double P99 = -1; if (Frames >= 100) { int32 N = 0, I = 0; while (I < 1999 && (N += Hist[I]) < Frames * 99 / 100) I++; P99 = (I + 1) * .5; }      // 第 99 百分位，算到半毫秒
			const FPlatformMemoryStats M = FPlatformMemory::GetStats(); const double Mb = 1048576.0;
			return FString::Printf(TEXT("{\"format\":\"AzrRun1\",\"version\":\"%s\",\"when\":\"%s\",\"to_fly_sec\":%.1f,\"vram_mb\":%.0f,\"vram_shared_mb\":%.0f,\"stage\":\"%s\",\"uptime_sec\":%.1f,\"shaders_most\":%d,\"shaders_left\":%d,\"psos_made\":%llu,\"compile_sec\":%.1f,\"stall_sec\":%.1f,\"fly_sec\":%.1f,\"made_while_flying\":%llu,\"peak_ram_mb\":%.0f,\"peak_commit_mb\":%.0f,\"compile_peak_mb\":%.0f,\"fly_low_mb\":%.0f,\"compile_mem_mb\":%.0f,\"slowest_sec\":%.2f,\"slowest_name\":\"%s\",\"skies\":%d,\"list_missing\":%d,\"late_shaders\":%d,\"late_first\":\"%s\",\"frame_p99_ms\":%.1f,\"frame_max_ms\":%.1f,\"fps\":%.1f,\"view\":\"%dx%d\",\"scale_pct\":%.1f,\"fly_from_m\":[%.0f,%.0f,%.0f],\"fly_now_m\":[%.0f,%.0f,%.0f],\"gpu\":\"%s\",\"driver\":\"%s\",\"slow_secs\":%d,\"brake_ms\":%.0f,\"clean_exit\":%s}"),
				*Ver.ReplaceCharWithEscapedChar(), *FDateTime::Now().ToString(), FlyAt, VramPeak < 0 ? -1.0 : VramPeak / Mb, SharedPeak < 0 ? -1.0 : SharedPeak / Mb,
				bFlying ? TEXT("fly") : CompileSec >= 0 ? TEXT("ready") : TEXT("compile"), FPlatformTime::Seconds() - GStartTime, Most, Left, Made, CompileSec, Stall, FlySec, bFlying ? Made - MadeWhenFlying : 0ull, M.PeakUsedPhysical / Mb, M.PeakUsedVirtual / Mb, CompilePeak, FlyLow, CompilePeak >= 0 && FlyLow >= 0 ? FMath::Max(0.0, CompilePeak - FlyLow) : -1.0, Slow ? Slow->GetFloat() : -1.f, SlowName ? *SlowName->GetString().ReplaceCharWithEscapedChar() : TEXT(""), Skies, Missing && CompileSec >= 0 ? Missing->GetInt() : -1, Missing ? Late : -1, *LateFirst.ReplaceCharWithEscapedChar(), P99, Frames >= 100 ? FrameMax : -1.0, FlySec - WarmAt > 1 ? Frames / (FlySec - WarmAt) : -1.0, View.X, View.Y, Scale ? Scale->GetFloat() : -1.f, From.X / 100, From.Y / 100, From.Z / 100, Eye.X / 100, Eye.Y / 100, Eye.Z / 100, *GRHIAdapterName.ReplaceCharWithEscapedChar(), *GRHIAdapterUserDriverVersion.ReplaceCharWithEscapedChar(), SlowSecs, BrakeMs, bClean ? TEXT("true") : TEXT("false"));
		}
	};

	FDelayedAutoRegisterHelper GAzrRunRecord(EDelayedRegisterRunPhase::EndOfEngineInit, []
	{
		if (GIsEditor || IsRunningCommandlet()) return;
		static FRunRecord R; FParse::Value(FCommandLine::Get(), TEXT("AzrRunRecord="), R.File); FParse::Value(FCommandLine::Get(), TEXT("AzrRunWarm="), R.Warm);
		FFileHelper::LoadFileToStringArray(R.Old, *FRunRecord::PlayFile()); R.Old.RemoveAll([](const FString& L) { return L.IsEmpty(); }); if (R.Old.Num() > 49) R.Old.RemoveAt(0, R.Old.Num() - 49);
		FFileHelper::LoadFileToStringArray(R.SlowOld, *FRunRecord::SlowFile()); R.SlowOld.RemoveAll([](const FString& L) { return L.IsEmpty(); }); if (R.SlowOld.Num() > 3000) R.SlowOld.RemoveAt(0, R.SlowOld.Num() - 3000);
		TArray<FString> V; if (FFileHelper::LoadFileToStringArray(V, *(FPaths::RootDir() / TEXT("版本.txt"))) && V.Num() > 0) R.Ver = V[0].Left(80);      // 打包時放在遊戲旁邊的（package_jet.ps1）
		R.Last = FPlatformTime::Seconds(); R.LateAt = FMath::Max<int64>(0, IFileManager::Get().FileSize(*FRunRecord::LateFile())); if (!R.File.IsEmpty()) R.Save(); R.Play(false);
		FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(&R, &FRunRecord::Tick));
		// 世界整格＝所有東西走一步；交給繪圖整格＝把變動的元件交給繪圖緒、建這一格的畫面（介面畫在它後面）。總數減掉這兩段和介面畫，剩下的是引擎自己的
		static double WorldAt = 0, ViewAt = 0; FWorldDelegates::OnWorldTickStart.AddLambda([](UWorld* W, ELevelTick, float) { if (W && W->IsGameWorld()) WorldAt = FPlatformTime::Seconds(); });
		FWorldDelegates::OnWorldTickEnd.AddLambda([](UWorld* W, ELevelTick, float) { if (W && W->IsGameWorld() && WorldAt > 0) azrcpu::Get().Ms[azrcpu::World] += (FPlatformTime::Seconds() - WorldAt) * 1000; });
		FCoreDelegates::OnBeginFrame.AddLambda([] { static TWeakObjectPtr<UGameViewportClient> Had; UGameViewportClient* V = GEngine ? GEngine->GameViewport.Get() : nullptr; if (!V || Had == V) return; Had = V; V->OnBeginDraw().AddLambda([] { ViewAt = FPlatformTime::Seconds(); }); V->OnEndDraw().AddLambda([] { azrcpu::Get().Ms[azrcpu::View] += (FPlatformTime::Seconds() - ViewAt) * 1000; }); });
		FCoreDelegates::OnEnginePreExit.AddLambda([] { R.bClean = true; R.Play(true); if (!R.File.IsEmpty()) R.Save(); });      // 按 X、選單離開都會走到這裡；當掉、被強制關掉不會
	});

#if STATS
	// -AzrVramDump=MB（開發版）：自己的顯存第一次超過這麼多時，把引擎的資源清單和 D3D12 各池的數字寫進記錄；之後每再多 100 MB 寫一次，最多 6 次。查換關那一秒是誰
	FDelayedAutoRegisterHelper GAzrVramDump(EDelayedRegisterRunPhase::EndOfEngineInit, []
	{
		static double Want = 0; if (GIsEditor || !FParse::Value(FCommandLine::Get(), TEXT("AzrVramDump="), Want) || Want <= 0) return;
		static const auto Write = [](double Mb)
		{
			UE_LOG(LogTemp, Display, TEXT("[AzrVramDump] 第 %llu 格，自己的顯存 %.0f MB"), uint64(GFrameCounter), Mb);
			TArray<FStatMessage> All; GetPermanentStats(All);
			for (const FStatMessage& M : All) if (const FString G = M.NameAndInfo.GetGroupName().ToString(); M.NameAndInfo.GetFlag(EStatMetaFlags::IsMemory) && (G.Contains(TEXT("D3D12")) || G.Contains(TEXT("RHI")))) UE_LOG(LogTemp, Display, TEXT("[AzrVramDump] %s／%s = %.1f MB"), *G, *M.NameAndInfo.GetShortName().ToString(), M.GetValue_int64() / 1048576.0);
			if (GEngine) GEngine->Exec(nullptr, TEXT("rhi.DumpResourceMemory 40 Transient=all"));
		};
		FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateLambda([](float)
		{
			static int32 Left = 6; int64 Own = 0, Shared = 0; if (!Vram(Own, Shared) || Own / 1048576.0 < Want) return true;
			Want = Own / 1048576.0 + 100; Write(Own / 1048576.0); return --Left > 0;
		}));
		IConsoleManager::Get().RegisterConsoleCommand(TEXT("azr.VramDump"), TEXT("現在就把顯存清單寫進記錄（開發版）"), FConsoleCommandDelegate::CreateLambda([] { int64 Own = 0, Shared = 0; Vram(Own, Shared); Write(Own / 1048576.0); }));
	});
#endif
	// -AzrVramTrace=檔案：開遊戲起 120 秒，每 20 毫秒記一次自己的顯存（查讀取時衝高的那一下）。用另一個執行緒，主執行緒在載入、卡住時也照記。每秒寫一次檔
	FDelayedAutoRegisterHelper GAzrVramTrace(EDelayedRegisterRunPhase::ObjectSystemReady, []
	{
		FString File; if (GIsEditor || IsRunningCommandlet() || !FParse::Value(FCommandLine::Get(), TEXT("AzrVramTrace="), File)) return;
		Async(EAsyncExecution::Thread, [File]
		{
			FString S = TEXT("sec,frame,own_mb,shared_mb,view_w,view_h,screen_pct,history_pct\n"); double Saved = 0; const IConsoleVariable* Pct = IConsoleManager::Get().FindConsoleVariable(TEXT("r.ScreenPercentage")); const IConsoleVariable* Hist = IConsoleManager::Get().FindConsoleVariable(TEXT("r.TSR.History.ScreenPercentage"));
			for (double T = 0; T < 120 && !IsEngineExitRequested(); FPlatformProcess::Sleep(.02f))
			{
				T = FPlatformTime::Seconds() - GStartTime; int64 Own = 0, Shared = 0; if (!GDynamicRHI || GRHIAdapterName.IsEmpty() || !Vram(Own, Shared)) continue;
				S += FString::Printf(TEXT("%.2f,%llu,%.0f,%.0f,%d,%d,%.1f,%.1f\n"), T, uint64(GFrameCounter), Own / 1048576.0, Shared / 1048576.0, GSystemResolution.ResX, GSystemResolution.ResY, Pct ? Pct->GetFloat() : -1.f, Hist ? Hist->GetFloat() : -1.f);
				if (T - Saved > 1) { Saved = T; FFileHelper::SaveStringToFile(S, *File, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM); }
			}
			FFileHelper::SaveStringToFile(S, *File, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
		});
	});
}
