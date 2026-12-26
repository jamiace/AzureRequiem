#include "AzrJetPawn.h"

#include "AzrJetBridge.h"
#include "AzrWeatherDirector.h"
#include "AzrWeatherGameMode.h"
#include "Camera/PlayerCameraManager.h"
#include "CollisionQueryParams.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Flight/AzrFlightData.generated.h"
#include "GameFramework/PlayerController.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMisc.h"
#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "InputCoreTypes.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"

namespace { constexpr double Step = 1.0 / azrw::plane::PlanePath::Hz; }

AAzrJetPawn::AAzrJetPawn()
{
	HelpLines = {TEXT("手把：左搖桿 飛行　R2 油門　L2 減速　L1／R1 方向舵　L2＋R2 高 G　右搖桿 看四周"),
	             TEXT("鍵盤：W/S 俯仰　A/D 滾轉　Q/E 方向舵　左 Shift 油門　X 減速　C 高 G　Z 自動回正"),
	             TEXT("V 換鏡頭　R 換一個地方重飛　左右方向鍵 改時刻　P 暫停　F1 天氣面板　F9 截圖　H 隱藏說明　Alt+Enter 視窗／全螢幕　Esc 按兩下離開")};
}

void AAzrJetPawn::BeginPlay()
{
	Super::BeginPlay();
#if !WITH_EDITOR
	ScreenshotDir = FPaths::Combine(FPlatformProcess::UserDir(), TEXT("AzureRequiem"));      // 安裝版：截圖放「文件」裡，不用開發電腦的 D 槽
#endif
	Common = azr::MakeFlightCommon();
	for (int I = 0; I < azr::AircraftCount(); I++) if (azr::MakeAircraft(I).id == "F-14") Def = azr::MakeAircraft(I);
	CamDef.chase = azr::V3(0, 5.6, 33); CamDef.nose = azr::V3(0, 1.6, -6.8);      // 網頁版 src/data/aircraft.ts 的 F-14
	FString A; TArray<FString> P;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrJetStart="), A, false) && A.ParseIntoArray(P, TEXT(",")) == 4) Start = FVector4d(FCString::Atod(*P[0]), FCString::Atod(*P[1]), FCString::Atod(*P[2]), FCString::Atod(*P[3]));
	AAzrWeatherDirector* Dir = AAzrWeatherDirector::FindOrSpawn(GetWorld());
	double Hour = 0; if (Dir && FParse::Value(FCommandLine::Get(), TEXT("AzrJetHour="), Hour)) Dir->SetParam(azrw::P::TimeHour, Hour);
	Jet = GetWorld()->SpawnActor<AAzrF14>();
	if (Jet && !Jet->Build()) { Jet->Destroy(); Jet = nullptr; StatusText = TEXT("找不到 F-14 的素材（要先跑 build_f14.py），只剩鏡頭在飛"); StatusUntil = FPlatformTime::Seconds() + 20; }
	if (Dir && Jet) Dir->VolNearFadeM = 24.f;      // 和錄影一樣：有飛機時鏡頭前的雲早一點變濃，飛機進雲才會被遮住
	Respawn(false);
}

double AAzrJetPawn::GroundAt(double NorthM, double EastM) const
{
	FHitResult Hit; const FVector P(NorthM * 100, EastM * 100, 400000); FCollisionQueryParams Q(SCENE_QUERY_STAT(AzrJetGround), false, this); Q.AddIgnoredActor(Jet);
	return GetWorld()->LineTraceSingleByChannel(Hit, P, FVector(P.X, P.Y, -1000), ECC_WorldStatic, Q) ? FMath::Max(0.0, Hit.ImpactPoint.Z / 100) : 0.0;
}

void AAzrJetPawn::Respawn(bool bRandom)
{
	if (bRandom)      // 不挑地方：島四周 25 km 內隨機一點、隨機方向
	{
		const double Az = FMath::FRandRange(0.0, 2 * UE_DOUBLE_PI), R = 25000 * FMath::Sqrt(FMath::FRand());
		Start = FVector4d(3750 + R * FMath::Cos(Az), -7500 + R * FMath::Sin(Az), 0, FMath::FRandRange(0.0, 360.0)); Start.Z = FMath::Max(FMath::FRandRange(600.0, 3500.0), GroundAt(Start.X, Start.Y) + 500);
	}
	Air = azr::AircraftState(); Air.pos = azr::V3(Start.Y, Start.Z, -Start.X); Air.SetHeading(Start.W); Air.UpdateAxes();
	Air.speed = Def.cruiseSpeed; Air.vel = azr::V3(Air.fwd.x * Air.speed, Air.fwd.y * Air.speed, Air.fwd.z * Air.speed);
	Path.Clear(); Path.Push(azrjet::ToPlane(Air)); Path.Push(azrjet::ToPlane(Air)); Chase.Reset(); Acc = 0;
}

void AAzrJetPawn::ReadKeys(float Dt)
{
	APlayerController* PC = Cast<APlayerController>(GetController()); Raw = azr::RawFlightInput(); LookX = LookY = 0;
	if (!PC || bInputLocked) return;
	auto Down = [PC](const FKey& K) { return PC->IsInputKeyDown(K); }; auto Hit = [PC](const FKey& K) { return PC->WasInputKeyJustPressed(K); }; auto Axis = [PC](const FKey& K) { return double(PC->GetInputAnalogKeyState(K)); };
	Raw.hasPad = true; Raw.padPitch = -Axis(EKeys::Gamepad_LeftY); Raw.padRoll = Axis(EKeys::Gamepad_LeftX); Raw.padThrottle = Axis(EKeys::Gamepad_RightTriggerAxis); Raw.padBrake = Axis(EKeys::Gamepad_LeftTriggerAxis);
	Raw.padL1 = Down(EKeys::Gamepad_LeftShoulder); Raw.padR1 = Down(EKeys::Gamepad_RightShoulder);
	Raw.kPitchUp = Down(EKeys::S); Raw.kPitchDown = Down(EKeys::W); Raw.kRollL = Down(EKeys::A); Raw.kRollR = Down(EKeys::D); Raw.kThrottle = Down(EKeys::LeftShift); Raw.kBrake = Down(EKeys::X);
	Raw.kYawL = Down(EKeys::Q); Raw.kYawR = Down(EKeys::E); Raw.kHighG = Down(EKeys::C); Raw.kAutoLevel = Down(EKeys::Z);      // 自動回正網頁是 H；這裡 H 已經是「隱藏說明」
	LookX = Axis(EKeys::Gamepad_RightX); LookY = -Axis(EKeys::Gamepad_RightY);
	if (Hit(EKeys::V) || Hit(EKeys::Gamepad_RightThumbstick)) Chase.noseView = !Chase.noseView;
	if (Hit(EKeys::R) || Hit(EKeys::Gamepad_Special_Right)) Respawn(true);
	if (Hit(EKeys::P)) bPaused = !bPaused;
	if (Hit(EKeys::H)) bShowHelp = !bShowHelp;
	if (Hit(EKeys::Escape))
	{
		if (FPlatformTime::Seconds() < EscUntil) FPlatformMisc::RequestExit(false);
		EscUntil = FPlatformTime::Seconds() + 3; StatusText = TEXT("再按一次 Esc 離開遊戲"); StatusUntil = EscUntil;
	}
	if (Hit(EKeys::F1)) TogglePanel();
	if (Hit(EKeys::F9)) RequestShot(FString(), FString());
	const double Turn = (Down(EKeys::Right) || Down(EKeys::Gamepad_DPad_Right) ? 1 : 0) - (Down(EKeys::Left) || Down(EKeys::Gamepad_DPad_Left) ? 1 : 0);
	if (Turn != 0) if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->SetParam(azrw::P::TimeHour, FMath::Fmod(Dir->Applied()[azrw::P::TimeHour] + Turn * .5 * Dt + 24.0, 24.0));      // 按住每秒半小時【提案】
}

bool AAzrJetPawn::Waiting()
{
	if (bReady) return false;
	const double Now = FPlatformTime::Seconds(); if (WaitFrames++ == 0) WaitStart = Now;
	const int32 Left = AAzrWeatherGameMode::ShadersLeft();
	if ((Left == 0 && WaitFrames > 30) || Now - WaitStart > 300) { bReady = true; StatusUntil = 0; return false; }      // 最多等 5 分鐘【提案】
	StatusText = FString::Printf(TEXT("正在準備畫面，第一次開會比較久（還剩 %d 項），好了就起飛"), Left); StatusUntil = Now + 5;
	return true;
}

void AAzrJetPawn::FitResolution()
{
	FVector2D S(0, 0); if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->GetViewportSize(S);
	const FIntPoint P(FMath::RoundToInt(S.X), FMath::RoundToInt(S.Y)); if (P.Y < 2 || P == LastView) return;
	LastView = P;
	const float Pct = FMath::Min(100.f, 108000.f / P.Y);      // 錄影是 1920 × 1080、歷史 200%；大螢幕照比例，運算量才不會超過錄影時驗過的範圍【提案】
	auto Set = [](const TCHAR* Name, float V) { if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(Name)) C->Set(V, ECVF_SetByCode); };
	Set(TEXT("r.ScreenPercentage"), Pct); Set(TEXT("r.TSR.History.ScreenPercentage"), FMath::Max(100.f, 2 * Pct));
}

void AAzrJetPawn::Tick(float DeltaSeconds)
{
	APawn::Tick(DeltaSeconds);      // 不走空拍機那一套移動
	ReadKeys(DeltaSeconds); FitResolution();
	const bool bHold = Waiting() || bPaused;
	const double Dt = FMath::Min(double(DeltaSeconds), 0.25);
	if (!bHold)
	{
		Acc += Dt;
		while (Acc >= Step)
		{
			Acc -= Step; azr::StepFlight(Air, Def, Common, azr::kHardCeilingFt, Input.Poll(Raw, Step), Step); Path.Push(azrjet::ToPlane(Air));
		}
		if (Air.pos.y < GroundAt(-Air.pos.z, Air.pos.x) + 3)      // 撞到海或地：回到這次的起點【提案】
		{
			Respawn(false); StatusText = TEXT("撞地了，從這次的起點重飛（R 換一個地方）"); StatusUntil = FPlatformTime::Seconds() + 4;
		}
	}
	const double T = Path.End() - Step + Acc; const azrw::plane::PlaneState S = Path.At(T); azr::AircraftState Now = Air; Now.pos = azrjet::W(S.pos); Now.fwd = azrjet::W(S.fwd); Now.up = azrjet::W(S.up);
	CamDef.scale = Chase.noseView ? 1.0 : 0.60086062 / 0.41421356;      // 視角從 62 收到 45 度，機身會變大頂到畫面邊；照比例退後，機身大小跟網頁版一樣
	const azr::CameraOut C = Chase.Update(bHold ? 0.0 : Dt, Now, Def, Common, CamDef, LookX, LookY, [this](double X, double Z) { return GroundAt(-Z, X); });
	const azr::Q4& Q = C.quat; auto Rot = [&Q](double X, double Y, double Z) {      // 四元數轉向量
		const double Tx = 2 * (Q.y * Z - Q.z * Y), Ty = 2 * (Q.z * X - Q.x * Z), Tz = 2 * (Q.x * Y - Q.y * X);
		return azrjet::N(azr::V3(X + Q.w * Tx + Q.y * Tz - Q.z * Ty, Y + Q.w * Ty + Q.z * Tx - Q.x * Tz, Z + Q.w * Tz + Q.x * Ty - Q.y * Tx)); };
	const azrw::plane::V3 F = Rot(0, 0, -1), U = Rot(0, 1, 0), P = azrjet::N(C.pos);
	const FRotator R = FRotationMatrix::MakeFromXZ(FVector(F.x, F.y, F.z), FVector(U.x, U.y, U.z)).Rotator();
	// 網頁的視角是 62 度，邊緣的雲會被拉扯；收到 45 度，加速時變寬的比例照網頁【提案】
	VerticalFovDeg = float(FMath::RadiansToDegrees(2 * FMath::Atan(FMath::Tan(FMath::DegreesToRadians(C.fovDeg / 2)) * 0.41421356 / 0.60086062)));
	RollDeg = R.Roll; Teleport(P.x, P.y, P.z, R.Yaw, R.Pitch);
	Drone.vx = -Air.vel.z; Drone.vy = Air.vel.x; Drone.vz = Air.vel.y;      // 左上角的速度顯示用
	if (Jet)
	{
		Jet->SetActorHiddenInGame(Chase.noseView); Jet->Apply(S);
		const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); Jet->UpdateFx(Path, T, FVector(P.x, P.y, P.z) * 100, 1.0 - azrw::plane::Smooth(-6, 4, Dir ? Dir->SunElevationDeg() : 30.0));
	}
}
