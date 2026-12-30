// AAzrWeatherGameMode 實作
#include "AzrWeatherGameMode.h"

#include "AzrDronePawn.h"
#include "AzrShotRunner.h"
#include "AzrTakeoffFile.h"
#include "AzrWeatherDirector.h"
#include "AzrWeatherHUD.h"
#include "Engine/World.h"
#include "HAL/IConsoleManager.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"

namespace
{
	// 自由飛和錄影要是同一片天空：這一串就是錄影命令列 -AzrFlySet= 的內容，兩邊要一起改
	const TCHAR* FlightLook = TEXT("OceanGrid=0,PostBloom=0.3,CloudRealKit=1,CloudRealKitACov=0.84,CloudRealKitABaseM=1300,CloudRealKitAThickM=720,CloudRealKitAKm=87.1,CloudRealKitADir=294.9,CloudRealKitAOffE=30,CloudRealKitAOffN=14,CloudRealKitBCov=0.2,CloudRealKitBBaseM=3900,CloudRealKitBThickM=220,CloudRealKitCAmt=0,CloudRealKitShade=3.0,CloudRealKitDens=0.022,CloudRealKitBMix=1,CloudRealKitARag=1.4,SkyRealHorizon=3,CloudRealKitUpDet=0.0,CloudTracingMaxKm=190,CloudRealKitFar=1,CloudTracingHighKm=190,CloudRealKitFarMid=1,CloudRealKitTop=1,TimeMonth=3,TimeDay=20");
	void SetVar(const TCHAR* Name, const TCHAR* V) { if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(Name)) C->Set(V, ECVF_SetByCode); }
}

AAzrWeatherGameMode::AAzrWeatherGameMode()
{
	DefaultPawnClass = AAzrDronePawn::StaticClass();
	HUDClass = AAzrWeatherHUD::StaticClass();
}

UClass* AAzrWeatherGameMode::GetDefaultPawnClassForController_Implementation(AController* C)
{
	// 飛機在 AzureRequiem 模組（飛行模型在那裡），這個模組不能反過來依賴它，所以用路徑找
	if (JetMode())
		if (UClass* Jet = LoadClass<APawn>(nullptr, TEXT("/Script/AzureRequiem.AzrJetPawn"))) return Jet;
	return Super::GetDefaultPawnClassForController_Implementation(C);
}

bool AAzrWeatherGameMode::JetMode()
{
	const TCHAR* Cmd = FCommandLine::Get(); FString A;
	if (FParse::Param(Cmd, TEXT("AzrJet"))) return true;
#if WITH_EDITOR
	return false;
#else
	return !FParse::Param(Cmd, TEXT("AzrDrone")) && !FParse::Value(Cmd, TEXT("AzrFly="), A) && !FParse::Value(Cmd, TEXT("AzrShots="), A);
#endif
}

void AAzrWeatherGameMode::ApplyFlightLook(AAzrWeatherDirector& Director)
{
	FString Name, Value; TArray<FString> Sets; FString(FlightLook).ParseIntoArray(Sets, TEXT(","));
	for (const FString& One : Sets) if (const int I = One.Split(TEXT("="), &Name, &Value) ? azrw::FindParam(TCHAR_TO_UTF8(*Name)) : -1; I >= 0) Director.SetParam(static_cast<azrw::P>(I), FCString::Atod(*Value));
}

bool AAzrWeatherGameMode::ApplyTakeoff(AAzrWeatherDirector& Director, const azrw::Takeoff& T)
{
	const TCHAR* Cmd = FCommandLine::Get(); FString A; double Hour = T.hour; FParse::Value(Cmd, TEXT("AzrJetHour="), Hour); Director.SetParam(azrw::P::TimeHour, Hour);
	if (Director.Target().I(azrw::P::WeatherType) != 0) { Director.SetWeatherType(0, true); ApplyFlightLook(Director); }      // 上一趟在選單換成雨、霧的，重新開始時照檔案
	bool bNew = false; const int32 Vivid = T.sky == azrw::TakeoffSky::Super ? 1 : 0; if (IConsoleVariable* V = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.VividDay")); V && (V->GetInt() > 0) != (Vivid > 0)) { V->Set(Vivid, ECVF_SetByConsole); bNew = true; }      // SetByConsole 同 AAzrJetPawn::ChangeWeather
	const int32 Was = Director.CurrentSky(); PickSky(Director, Hour, T.sky); return bNew || Director.CurrentSky() != Was;
}

void AAzrWeatherGameMode::InitGame(const FString& MapName, const FString& Options, FString& ErrorMessage)
{
	Super::InitGame(MapName, Options, ErrorMessage);
	// 安裝版：島的高度檔跟著遊戲走（tools/ue/pc/package_jet.ps1 放的）；開發時沒有這個檔，照原本的 D 槽路徑
	FString Perf;
	const FString F = FPaths::ConvertRelativePathToFull(FPaths::ProjectContentDir() / TEXT("AzrWeather/Ground/islands.bin"));
	if (FPaths::FileExists(F)) SetVar(TEXT("azr.IslandFile"), *F);
	const bool bPerf = FParse::Value(FCommandLine::Get(), TEXT("AzrPerf="), Perf);      // 量測：設定和操控版一樣，只是不鎖張數
	if (!JetMode() && !bPerf) return;
	SetVar(TEXT("azr.CloudVol"), TEXT("1")); SetVar(TEXT("azr.CloudHigh"), TEXT("1"));
	if (!FParse::Param(FCommandLine::Get(), TEXT("AzrOldCloud"))) SetVar(TEXT("azr.CloudPass"), TEXT("1"));      // 快速雲；0.50.0 漏了這個，每格都把整個畫面的雲重算一次，FPS 只有 1。-AzrOldCloud＝比對用
	SetVar(TEXT("r.AntiAliasingMethod"), TEXT("4")); SetVar(TEXT("r.TSR.RejectionAntiAliasingQuality"), TEXT("2"));      // 和錄影一樣；解析度在 AzrJetPawn 照視窗大小設
	SetVar(TEXT("r.Water.SingleLayer.RefractionDownsampleFactor"), TEXT("2"));      // 5.9 的海水取水下的顏色和深度差一格，水面下的船邊會拿到背後天空的亮度，變成一排青色亮點。水下那張縮一半就沒有（12-30 雲端關開比過，第一關淺水邊看不出差別）【提案】
	if (bPerf) { SetVar(TEXT("r.TSR.History.ScreenPercentage"), TEXT("200")); SetVar(TEXT("r.VSync"), TEXT("0")); }
	SetVar(TEXT("t.MaxFPS"), bPerf ? TEXT("0") : TEXT("60"));      // 每秒最多 60 張，每張間隔才會一樣長（網頁版 src/main.ts:2084；導演的螢幕 240 Hz）。跟不上 60 時要不要再拉平，等 ROG 量過間隔
	GAreScreenMessagesEnabled = false;
}

void AAzrWeatherGameMode::PickSky(AAzrWeatherDirector& Director, double Hour, azrw::TakeoffSky Sky)
{
	// 自動測試、錄影固定用第 0 份，要別份就寫 -AzrSkySet=；指定了 -AzrTakeoff= 的測試照檔案選
	const TCHAR* Cmd = FCommandLine::Get(); FString A;
	if (FParse::Value(Cmd, TEXT("AzrSkySet="), A) || (!FParse::Value(Cmd, TEXT("AzrTakeoff="), A) && (FParse::Param(Cmd, TEXT("AzrUnfocused")) || FParse::Param(Cmd, TEXT("AzrStickTest")) || FParse::Value(Cmd, TEXT("AzrAutoStick="), A)))) return;
	// 自動：白天（8～17 時）起飛一律晴天：第 1 份「認可白天05」（低雲蓋 28%）；第 0 份雲海蓋 79%，在雲下面像陰天（導演 12-27 23:54「我不是叫你做晴天」）。清晨、日落、夜裡照舊第 0 份。飛行途中不換
	if (Sky == azrw::TakeoffSky::Storm) { Director.ChooseSky(AAzrWeatherDirector::HasSky(azrw::kStormSky) ? azrw::kStormSky : 0); return; }      // 沒裝陰雨那份就用雲海
	const bool bFair = Sky == azrw::TakeoffSky::Auto ? Hour >= 8.0 && Hour < 17.0 : Sky != azrw::TakeoffSky::Sea;
	Director.ChooseSky(bFair && AAzrWeatherDirector::HasSky(1) ? 1 : 0);
}

void AAzrWeatherGameMode::StartPlay()
{
	AAzrWeatherDirector* Director = AAzrWeatherDirector::FindOrSpawn(GetWorld());
	if (JetMode() && Director)
	{
		Super::StartPlay();      // 要先跑：導演的 BeginPlay 會把參數全部重設成預設值，先寫的會被洗掉
		FString Msg; TArray<FString> Notes; azrw::Takeoff T; if (FAzrTakeoffFile::Wanted()) T = FAzrTakeoffFile::Read(Notes);      // 沒有起飛設定檔就是預設值（15:48、自動）
		Director->ApplyPresetByName(TEXT("clear"), true, Msg);
		ApplyFlightLook(*Director);
		Director->SetParam(azrw::P::WeatherSkyAuto, 0); Director->SetParam(azrw::P::TimeRate, 0); ApplyTakeoff(*Director, T);
		return;      // 不輪換舊的元件天空、不跑自動拍照
	}
	Super::StartPlay();
	FActorSpawnParameters SP;
	SP.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	AAzrShotRunner* Runner = GetWorld()->SpawnActor<AAzrShotRunner>(AAzrShotRunner::StaticClass(), FTransform::Identity, SP);
	const bool bRunner = Runner && Runner->InitFromCommandLine();
	if (Runner && !bRunner) Runner->Destroy();
	FString FlyArg;
	const bool bFly = FParse::Value(FCommandLine::Get(), TEXT("AzrFly="), FlyArg);
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->InitSkyVariation(bRunner && !(bFly && FParse::Value(FCommandLine::Get(), TEXT("AzrSky="), FlyArg)));      // 自動飛行要明寫 -AzrSky= 才變
}
