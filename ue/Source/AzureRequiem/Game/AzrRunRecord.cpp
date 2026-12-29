// 「真的開過、編完、飛過、正常離開」的機器紀錄，上線關卡用（tools/ue/pc/first_run.py 讀、ue/docs/gate.md 說明）。
//   加 -AzrRunRecord=檔案 才動，平常完全不掛。正式版沒有記錄檔，所以自己寫。每秒重寫一次：中途當掉也看得出停在哪一步、還剩幾個著色器。
//   只從外面看（引擎的計數、azr.PrewarmDone、鏡頭有沒有真的在移動），不問遊戲「你好了嗎」，也不改別人的檔。
#include "Camera/PlayerCameraManager.h"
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
#include "RHIGlobals.h"
#include "UnrealClient.h"

namespace
{
	struct FRunRecord
	{
		FString File, LateFirst; int64 LateAt = 0; int32 Late = 0; double Last = 0, Wrote = 0, Stall = 0, CompileSec = -1, FlySec = 0, CompilePeak = -1, FlyLow = -1; int32 Most = 0, Left = 0, Frames = 0; uint64 Made = 0, MadeWhenFlying = 0; bool bFlying = false, bClean = false; FVector Eye = FVector::ZeroVector, From = FVector::ZeroVector;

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
				if (Speed > 20 && Speed < 3000) { if (!bFlying) { bFlying = true; MadeWhenFlying = Made; From = At; } Frames++; FlySec += FMath::Min(Dt, 1.0); }
				if (bFlying && Now - Wrote >= 1) { const double M = FPlatformMemory::GetStats().UsedVirtual / 1048576.0; FlyLow = FlyLow < 0 ? M : FMath::Min(FlyLow, M); }      // 飛行時最低用多少；編譯吃的＝編完前的最高減這個
			}
			if (Now - Wrote >= 1) { Wrote = Now; ReadLate(); Save(); }
			return true;
		}
		void Save() const
		{
			static IConsoleVariable* Slow = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.PsoSlowSec")); static IConsoleVariable* SlowName = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.PsoSlowName"));      // 修當機那組記的；沒有就是沒量到
			static IConsoleVariable* Missing = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.PsoListMissing"));      // 編完才算數；沒有這個變數＝這一版不會記漏編，兩項都寫 -1
			FIntPoint View(0, 0); if (GEngine && GEngine->GameViewport && GEngine->GameViewport->Viewport) View = GEngine->GameViewport->Viewport->GetSizeXY();
			const FPlatformMemoryStats M = FPlatformMemory::GetStats(); const double Mb = 1048576.0;
			FFileHelper::SaveStringToFile(FString::Printf(TEXT("{\"format\":\"AzrRun1\",\"stage\":\"%s\",\"uptime_sec\":%.1f,\"shaders_most\":%d,\"shaders_left\":%d,\"psos_made\":%llu,\"compile_sec\":%.1f,\"stall_sec\":%.1f,\"fly_sec\":%.1f,\"made_while_flying\":%llu,\"peak_ram_mb\":%.0f,\"peak_commit_mb\":%.0f,\"compile_peak_mb\":%.0f,\"fly_low_mb\":%.0f,\"compile_mem_mb\":%.0f,\"slowest_sec\":%.2f,\"slowest_name\":\"%s\",\"list_missing\":%d,\"late_shaders\":%d,\"late_first\":\"%s\",\"fps\":%.1f,\"view\":\"%dx%d\",\"fly_from_m\":[%.0f,%.0f,%.0f],\"fly_now_m\":[%.0f,%.0f,%.0f],\"gpu\":\"%s\",\"driver\":\"%s\",\"clean_exit\":%s}\n"),
				bFlying ? TEXT("fly") : CompileSec >= 0 ? TEXT("ready") : TEXT("compile"), FPlatformTime::Seconds() - GStartTime, Most, Left, Made, CompileSec, Stall, FlySec, bFlying ? Made - MadeWhenFlying : 0ull, M.PeakUsedPhysical / Mb, M.PeakUsedVirtual / Mb, CompilePeak, FlyLow, CompilePeak >= 0 && FlyLow >= 0 ? FMath::Max(0.0, CompilePeak - FlyLow) : -1.0, Slow ? Slow->GetFloat() : -1.f, SlowName ? *SlowName->GetString().ReplaceCharWithEscapedChar() : TEXT(""), Missing && CompileSec >= 0 ? Missing->GetInt() : -1, Missing ? Late : -1, *LateFirst.ReplaceCharWithEscapedChar(), FlySec > 1 ? Frames / FlySec : -1.0, View.X, View.Y, From.X / 100, From.Y / 100, From.Z / 100, Eye.X / 100, Eye.Y / 100, Eye.Z / 100, *GRHIAdapterName.ReplaceCharWithEscapedChar(), *GRHIAdapterUserDriverVersion.ReplaceCharWithEscapedChar(), bClean ? TEXT("true") : TEXT("false")), *File, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
		}
	};

	FDelayedAutoRegisterHelper GAzrRunRecord(EDelayedRegisterRunPhase::EndOfEngineInit, []
	{
		FString F; if (!FParse::Value(FCommandLine::Get(), TEXT("AzrRunRecord="), F)) return;
		static FRunRecord R; R.File = F; R.Last = FPlatformTime::Seconds(); R.LateAt = FMath::Max<int64>(0, IFileManager::Get().FileSize(*FRunRecord::LateFile())); R.Save();
		FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(&R, &FRunRecord::Tick));
		FCoreDelegates::OnEnginePreExit.AddLambda([] { R.bClean = true; R.ReadLate(); R.Save(); });      // 按 X、選單離開都會走到這裡；當掉、被強制關掉不會
	});
}
