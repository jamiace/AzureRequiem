// AAzrShotRunner 實作
#include "AzrShotRunner.h"

#include "AzrDronePawn.h"
#include "AzrWeatherDirector.h"
#include "Core/AzrJsonLite.h"
#include "Core/AzrWeatherParams.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "GameFramework/HUD.h"
#include "GameFramework/PlayerController.h"
#include "HAL/FileManager.h"
#include "HAL/PlatformMisc.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "UnrealClient.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrShots, Log, All);

namespace
{
std::string ToUtf8(const FString& S)
{
	FTCHARToUTF8 C(*S);
	return std::string(C.Get(), C.Length());
}
FString FromUtf8(const std::string& S) { return FString(UTF8_TO_TCHAR(S.c_str())); }
}  // namespace

AAzrShotRunner::AAzrShotRunner()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PostUpdateWork;
	PrimaryActorTick.bStartWithTickEnabled = false;
}

bool AAzrShotRunner::InitFromCommandLine()
{
	FString Arg;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrFly="), Arg, false)) return InitFly(Arg);
	if (!FParse::Value(FCommandLine::Get(), TEXT("AzrShots="), Arg, false)) return false;
	Arg.TrimStartAndEndInline();
	std::string Err;
	bool bOk = false;
	if (Arg.Equals(TEXT("bookmarks"), ESearchCase::IgnoreCase)) { List = azrw::BookmarkShotList(); bOk = true; }
	else if (Arg.StartsWith(TEXT("[")) || Arg.StartsWith(TEXT("{"))) bOk = azrw::ParseShotList(ToUtf8(Arg), List, Err);
	else
	{
		FString Path = Arg;
		if (FPaths::IsRelative(Path)) Path = FPaths::Combine(FPaths::ProjectDir(), Path);
		FString Text;
		if (!FFileHelper::LoadFileToString(Text, *Path)) Err = "讀不到清單檔：" + ToUtf8(Path);
		else bOk = azrw::ParseShotList(ToUtf8(Text), List, Err);
	}
	if (!bOk)
	{
		UE_LOG(LogAzrShots, Error, TEXT("-AzrShots 清單錯誤：%s"), *FromUtf8(Err));
		FPlatformMisc::RequestExit(false, TEXT("AzrShots"));
		return true;
	}
	for (const std::string& W : List.warnings) UE_LOG(LogAzrShots, Warning, TEXT("%s"), *FromUtf8(W));
	FString Dir;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrShotDir="), Dir)) OutDir = Dir;
	else if (!List.outDir.empty()) OutDir = FromUtf8(List.outDir);
	else OutDir = TEXT("D:/Azure_Unreal/ue_shots/auto");
	OutDir.ReplaceInline(TEXT("\\"), TEXT("/"));
	IFileManager::Get().MakeDirectory(*OutDir, true);
	if (List.resX > 0 && List.resY > 0 && GEngine)
		GEngine->Exec(GetWorld(), *FString::Printf(TEXT("r.SetRes %dx%dw"), List.resX, List.resY));
	UE_LOG(LogAzrShots, Log, TEXT("自動截圖：%d 張 → %s"), static_cast<int32>(List.shots.size()), *OutDir);
	SetActorTickEnabled(true);
	return true;
}

void AAzrShotRunner::BeginShot()
{
	const azrw::ShotSpec& S = List.shots[Index];
	AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	AAzrDronePawn* Pawn = PC ? Cast<AAzrDronePawn>(PC->GetPawn()) : nullptr;
	if (Dir)
	{
		if (!S.preset.empty())
		{
			FString Msg;
			if (!Dir->ApplyPresetByName(FromUtf8(S.preset), true, Msg)) UE_LOG(LogAzrShots, Warning, TEXT("%s"), *Msg);
		}
		Dir->SetParam(azrw::P::TimeRate, 0.0);      // 拍照時時間停住
		if (S.hour >= 0) Dir->SetParam(azrw::P::TimeHour, S.hour);
		if (S.date[0] > 0)
		{
			Dir->SetParam(azrw::P::TimeYear, S.date[0]);
			Dir->SetParam(azrw::P::TimeMonth, S.date[1]);
			Dir->SetParam(azrw::P::TimeDay, S.date[2]);
		}
		Dir->SetCloudClock(S.cloudTimeSec, true);
	}
	if (Pawn)
	{
		Pawn->bInputLocked = true;
		if (Pawn->IsPanelOpen()) Pawn->TogglePanel();
		Pawn->Teleport(S.posM[0], S.posM[1], S.posM[2], S.yawDeg, S.pitchDeg);
	}
	if (PC && PC->GetHUD()) PC->GetHUD()->bShowHUD = false;
	Frames = 0;
	StageStart = FPlatformTime::Seconds();
	Stage = EStage::Settle;
}

void AAzrShotRunner::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const double Now = FPlatformTime::Seconds();
	switch (Stage)
	{
		case EStage::Start:
			if (Index >= static_cast<int32>(List.shots.size())) { Finish(); return; }
			{
				// 第一張之前等玩家的空拍機生成（最多 10 秒）
				APlayerController* PC = GetWorld()->GetFirstPlayerController();
				if (Index == 0 && !(PC && Cast<AAzrDronePawn>(PC->GetPawn())))
				{
					if (StageStart == 0) StageStart = Now;
					if (Now - StageStart < 10.0) return;
					UE_LOG(LogAzrShots, Error, TEXT("10 秒內沒有空拍機（GameMode 不是 AzrWeatherGameMode？），照樣拍"));
				}
			}
			BeginShot();
			return;
		case EStage::Settle:
		{
			const azrw::ShotSpec& S = List.shots[Index];
			const int32 Need = S.settleFrames >= 0 ? S.settleFrames : List.settleFrames;
			if (++Frames < Need || Now - StageStart < List.settleSeconds) return;
			CurrentPath = FPaths::Combine(OutDir, FromUtf8(S.name) + TEXT(".png"));
			IFileManager::Get().Delete(*CurrentPath, false, true, true);
			FScreenshotRequest::RequestScreenshot(CurrentPath, false, false);
			StageStart = Now;
			Stage = EStage::WaitFile;
			return;
		}
		case EStage::WaitFile:
		{
			const bool bDone = !FScreenshotRequest::IsScreenshotRequested() && IFileManager::Get().FileSize(*CurrentPath) > 0;
			const bool bTimeout = Now - StageStart > 30.0;
			if (!bDone && !bTimeout) return;
			const azrw::ShotSpec& S = List.shots[Index];
			if (!bDone) { Failed++; UE_LOG(LogAzrShots, Error, TEXT("截圖逾時（30 秒）：%s"), *CurrentPath); }
			else UE_LOG(LogAzrShots, Log, TEXT("已拍 %d/%d：%s"), Index + 1, static_cast<int32>(List.shots.size()), *CurrentPath);
			Results.Add(FString::Printf(TEXT("    { \"name\": \"%s\", \"file\": \"%s\", \"ok\": %s }"), *FromUtf8(azrw::json::Escape(S.name)),
			                            *FromUtf8(azrw::json::Escape(ToUtf8(CurrentPath))), bDone ? TEXT("true") : TEXT("false")));
			Index++;
			Stage = EStage::Start;
			return;
		}
		case EStage::FlySettle:
		case EStage::Fly:
		case EStage::FlyFlush:
			TickFly(DeltaSeconds);
			return;
		case EStage::Done:
		default:
			return;
	}
}

AAzrDronePawn* AAzrShotRunner::FindDrone() const
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	return PC ? Cast<AAzrDronePawn>(PC->GetPawn()) : nullptr;
}

bool AAzrShotRunner::InitFly(const FString& Arg)
{
	TArray<FString> Parts;
	Arg.TrimQuotes().ParseIntoArray(Parts, TEXT(","));
	for (const FString& S : Parts) FlyArgs.Add(FCString::Atod(*S));
	if (FlyArgs.Num() < 6 || FlyArgs[2] <= 0)
	{
		UE_LOG(LogAzrShots, Error, TEXT("-AzrFly 要 6 或 8 個數字：%s"), *Arg);
		FPlatformMisc::RequestExit(false, TEXT("AzrFly"));
		return true;
	}
	FlyArgs.SetNumZeroed(8);
	FlyPreset = TEXT("clear");
	FParse::Value(FCommandLine::Get(), TEXT("AzrPreset="), FlyPreset);
	bFlyDump = FParse::Param(FCommandLine::Get(), TEXT("AzrFlyDump"));
	OutDir = TEXT("D:/Azure_Unreal/ue_shots/auto");
	FParse::Value(FCommandLine::Get(), TEXT("AzrShotDir="), OutDir);
	OutDir.ReplaceInline(TEXT("\\"), TEXT("/"));
	IFileManager::Get().MakeDirectory(*OutDir, true);
	FlyCsv = TEXT("frame,sim_s,alt_ft,real_ms\n");
	Stage = EStage::FlySettle;
	SetActorTickEnabled(true);
	return true;
}

void AAzrShotRunner::PlaceFly(double T)
{
	const double K = FMath::Clamp(T / FlyArgs[2], 0.0, 1.0);
	const double Yaw = FMath::DegreesToRadians(FlyArgs[4]), Dist = FlyArgs[5] * K * FlyArgs[2];
	if (AAzrDronePawn* Pawn = FindDrone())
		Pawn->Teleport(FlyArgs[6] * 0.3048 + FMath::Cos(Yaw) * Dist, FlyArgs[7] * 0.3048 + FMath::Sin(Yaw) * Dist,
		               FMath::Lerp(FlyArgs[0], FlyArgs[1], K) * 0.3048, FlyArgs[4], FlyArgs[3]);
}

void AAzrShotRunner::TickFly(float DeltaSeconds)
{
	const double Now = FPlatformTime::Seconds();
	if (Stage == EStage::FlySettle)
	{
		AAzrDronePawn* Pawn = FindDrone();
		AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
		if (!Pawn || !Dir) return;
		if (Frames++ == 0)
		{
			FString Msg;
			if (!Dir->ApplyPresetByName(FlyPreset, true, Msg)) UE_LOG(LogAzrShots, Warning, TEXT("%s"), *Msg);
			Dir->SetParam(azrw::P::TimeRate, 0.0);
			Dir->SetParam(azrw::P::TimeHour, 13.0);
			Dir->SetCloudClock(0.0, false);
			Pawn->bInputLocked = true;
			APlayerController* PC = GetWorld()->GetFirstPlayerController();
			if (PC && PC->GetHUD()) PC->GetHUD()->bShowHUD = false;
			StageStart = Now;
		}
		PlaceFly(0.0);
		if (Frames < 240 || Now - StageStart < 6.0) return;      // 起飛前讓曝光、雲的歷史穩定
		Frames = 0;
		FlyLastReal = Now;
		Stage = EStage::Fly;
		return;
	}
	if (Stage == EStage::Fly)
	{
		FlyTime += DeltaSeconds;
		PlaceFly(FlyTime);
		FlyCsv += FString::Printf(TEXT("%d,%.4f,%.0f,%.3f\n"), Frames, FlyTime,
		                          FMath::Lerp(FlyArgs[0], FlyArgs[1], FMath::Clamp(FlyTime / FlyArgs[2], 0.0, 1.0)), (Now - FlyLastReal) * 1000.0);
		FlyLastReal = Now;
		if (bFlyDump) FScreenshotRequest::RequestScreenshot(FPaths::Combine(OutDir, FString::Printf(TEXT("fly_%05d.png"), Frames)), false, false);
		Frames++;
		if (FlyTime < FlyArgs[2]) return;
		FFileHelper::SaveStringToFile(FlyCsv, *FPaths::Combine(OutDir, TEXT("fly_frames.csv")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
		UE_LOG(LogAzrShots, Log, TEXT("自動飛行完成：%d 格 → %s"), Frames, *OutDir);
		StageStart = Now;
		Stage = EStage::FlyFlush;
		return;
	}
	if (Now - StageStart < 3.0) return;      // 等最後幾張截圖寫完
	Stage = EStage::Done;
	FPlatformMisc::RequestExit(false, TEXT("AzrFly"));
}

void AAzrShotRunner::Finish()
{
	Stage = EStage::Done;
	const FString Json = FString::Printf(TEXT("{\n  \"shots\": [\n%s\n  ],\n  \"failed\": %d\n}\n"), *FString::Join(Results, TEXT(",\n")), Failed);
	FFileHelper::SaveStringToFile(Json, *FPaths::Combine(OutDir, TEXT("shots_result.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	UE_LOG(LogAzrShots, Log, TEXT("自動截圖完成：%d 張，失敗 %d"), Results.Num(), Failed);
	FPlatformMisc::RequestExit(false, TEXT("AzrShots"));
}
