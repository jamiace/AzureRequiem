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
	else OutDir = TEXT("D:/azr_store/ue_shots/auto");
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
		case EStage::Done:
		default:
			return;
	}
}

void AAzrShotRunner::Finish()
{
	Stage = EStage::Done;
	const FString Json = FString::Printf(TEXT("{\n  \"shots\": [\n%s\n  ],\n  \"failed\": %d\n}\n"), *FString::Join(Results, TEXT(",\n")), Failed);
	FFileHelper::SaveStringToFile(Json, *FPaths::Combine(OutDir, TEXT("shots_result.json")), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	UE_LOG(LogAzrShots, Log, TEXT("自動截圖完成：%d 張，失敗 %d"), Results.Num(), Failed);
	FPlatformMisc::RequestExit(false, TEXT("AzrShots"));
}
