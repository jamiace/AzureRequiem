#include "AzrJetPawn.h"
#include "Game/AzrFlightSound.h"
#include "UnrealClient.h"
#include "Game/SAzrJetOverlay.h"

#include "AzrBoom.h"
#include "AzrJetBridge.h"
#include "AzrWeatherDirector.h"
#include "AzrWeatherGameMode.h"
#include "Camera/PlayerCameraManager.h"
#include "CollisionQueryParams.h"
#include "CoreGlobals.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Flight/AzrFlightData.generated.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/PlayerInput.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformMisc.h"
#include "HAL/PlatformProcess.h"
#include "HAL/PlatformTime.h"
#include "Hud/SAzrFlightHud.h"
#include "InputCoreTypes.h"
#include "Misc/FileHelper.h"
#include "Misc/CommandLine.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"

namespace { constexpr double SimStep = 1.0 / azrw::plane::PlanePath::Hz; }

AAzrJetPawn::AAzrJetPawn()
{
	HelpLines = {TEXT("手把：左搖桿 飛行　R2 加速　L2 減速　L1／R1 偏航　L1＋R1 自動回正　L2＋R2 壓到底 高 G　右搖桿 看四周　R3 換視角　Options 暫停　Create 換地方重飛　方向鍵左右 改時刻"),
	             TEXT("鍵盤：W/S 俯仰　A/D 滾轉　Q/E 偏航　Shift 加速　X 減速　C 高 G　H 自動回正　方向鍵 看四周　V 換視角　P 或 Esc 暫停　退格鍵 換地方重飛"),
	             TEXT("[ ] 改時刻　B 設定飛行搖桿（油門座、腳舵）　F1 天氣面板　F2 說明　F3 隱藏抬頭顯示　F9 截圖　Alt+Enter 視窗／全螢幕　暫停時按 F10 離開")};
	BaseHelp = HelpLines;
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
	Jet = GetWorld()->SpawnActor<AAzrF14>();
	if (Jet && !Jet->Build()) { Jet->Destroy(); Jet = nullptr; StatusText = TEXT("找不到 F-14 的素材（要先跑 build_f14.py），只剩鏡頭在飛"); StatusUntil = FPlatformTime::Seconds() + 20; }
	Boom = GetWorld()->SpawnActor<AAzrBoom>();
	if (Boom && !Boom->Build(Jet ? Jet->Env() : nullptr)) { Boom->Destroy(); Boom = nullptr; UE_LOG(LogTemp, Warning, TEXT("找不到爆炸的材質（要重跑 build_f14.py），撞地不會有火和煙")); }
	if (Boom) Boom->Sim.ground = [this](double X, double Y) { return GroundAt(X, Y); };
	if (Dir && Jet) Dir->VolNearFadeM = 24.f;      // 和錄影一樣：有飛機時鏡頭前的雲早一點變濃，飛機進雲才會被遮住
	bUnfocusedOk = FParse::Param(FCommandLine::Get(), TEXT("AzrUnfocused"));      // 自動測試：視窗不在最前面也照飛
	if (FParse::Param(FCommandLine::Get(), TEXT("AzrStickTest"))) TestAt = 0;
	// -AzrAutoStick=航點檔：錄影時由程式推模擬手把（Game/AzrAutoStick.h），飛行、鏡頭、聲音和人飛的完全一樣
	if (FString File; FParse::Value(FCommandLine::Get(), TEXT("AzrAutoStick="), File))
	{
		TArray<FString> Rows; FFileHelper::LoadFileToStringArray(Rows, *File);
		for (const FString& Row : Rows) { TArray<FString> C; if (!Row.StartsWith(TEXT("#")) && Row.ParseIntoArray(C, TEXT(",")) >= 3) Auto.way.push_back({FCString::Atod(*C[0]), FCString::Atod(*C[1]), FCString::Atod(*C[2]), C.Num() > 3 ? FCString::Atod(*C[3]) : 0.0}); }
		UE_LOG(LogTemp, Display, TEXT("自動推桿：%d 個航點（%s）"), int32(Auto.way.size()), *File);
	}
	bHud = !FParse::Param(FCommandLine::Get(), TEXT("AzrNoHud"));      // 跟影片並排、錄風景時不疊字
	if (FParse::Param(FCommandLine::Get(), TEXT("AzrHoldTime"))) ClockRate = 0;
	bShowFps = bUnfocusedOk; LoadBinds(); LoadSettings(); Devices = MakeUnique<FAzrStickDevices>(); Sound = UAzrFlightSound::Attach(this);
	if (UGameViewportClient* View = GetWorld()->GetGameViewport()) { SAssignNew(Overlay, SAzrJetOverlay); View->AddViewportWidgetContent(Overlay.ToSharedRef(), 1); }
	Respawn(false);
	FParse::Value(FCommandLine::Get(), TEXT("AzrJetHull="), Hull);      // 測試用：從這個耐久開始（.2＝一撞就墜毀、一路冒濃煙）
}

void AAzrJetPawn::EndPlay(const EEndPlayReason::Type Reason)
{
	if (HudView.IsValid()) if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->RemoveViewportWidgetContent(HudView.ToSharedRef());
	HudView.Reset(); Devices.Reset();      // 停掉震動、扳機回到原位
	if (UGameViewportClient* View = GetWorld()->GetGameViewport(); View && Overlay.IsValid()) View->RemoveViewportWidgetContent(Overlay.ToSharedRef()); Overlay.Reset();
	Super::EndPlay(Reason);
}

double AAzrJetPawn::GroundAt(double NorthM, double EastM) const
{
	FHitResult Hit; const FVector P(NorthM * 100, EastM * 100, 400000); FCollisionQueryParams Q(SCENE_QUERY_STAT(AzrJetGround), false, this); Q.AddIgnoredActor(Jet);
	return GetWorld()->LineTraceSingleByChannel(Hit, P, FVector(P.X, P.Y, -1000), ECC_WorldStatic, Q) ? FMath::Max(0.0, Hit.ImpactPoint.Z / 100) : 0.0;
}

/** 撞到海或地，照網頁版 src/game/Sim.ts:1045 的玩家撞地（普通難度）：扣三成耐久、朝原方向彈回、機頭抬 14 度；耐久用完才算墜毀。墜毀後網頁版是結算，這裡沒有戰鬥，回到這次的起點。傳回 true＝已重飛 */
bool AAzrJetPawn::HitGround(double Dt)
{
	BumpCd = FMath::Max(0.0, BumpCd - Dt);
	const double Ground = GroundAt(-Air.pos.z, Air.pos.x); if (Air.pos.y > Ground + 2) return false;
	if (BumpCd <= 0)
	{
		const azrw::fx::P3 At{-Air.pos.z, Air.pos.x, Air.pos.y};
		if (Sound) Sound->Bump(); Chase.AddShake(1.7); /* 網頁：近處爆炸 .5＋受擊 1.2 */ Shake.Pulse(1, 1, .55, true, FPlatformTime::Seconds()); StatusUntil = FPlatformTime::Seconds() + 4;
		Hull -= 0.3;      // src/data/aiProfiles.ts 普通難度的 crashDamage
		if (Hull <= 0.01)      // 墜毀：網頁 Sim.ts 的爆炸 2.2、GameView.ts 擊毀 2.4、殘骸觸地 2，都 × 3；飛機不見
		{
			if (Boom) for (double K : {2.2, 2.4, 2.0}) Boom->Sim.Explosion(At, K * 3);
			if (Sound) Sound->Crash();
			DeadFor = 0; StatusText = TEXT("墜毀，5 秒後從這次的起點重飛（Create 或退格鍵 換一個地方）"); return true;
		}
		if (Boom) Boom->Sim.Explosion(At, .9 * 3);
		const double Spd = FMath::Max(Def.minControllableSpeed * 1.5, Air.speed * 0.8);
		Air.SetHeading(FMath::Fmod(FMath::RadiansToDegrees(FMath::Atan2(Air.vel.x, -Air.vel.z)) + 360, 360.0), 14); Air.UpdateAxes();
		Air.vel = azr::V3(Air.fwd.x * Spd, Air.fwd.y * Spd, Air.fwd.z * Spd); Air.speed = Spd;
		Air.pitchRate = Air.rollRate = Air.yawRate = 0; Air.stalled = false; BumpCd = 1.5;
		StatusText = FString::Printf(TEXT("撞地，耐久剩 %.0f%%"), Hull * 100);
	}
	Air.pos.y = Ground + 12;
	return false;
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
	Path.Clear(); Path.Push(azrjet::ToPlane(Air)); Path.Push(azrjet::ToPlane(Air)); Chase.Reset(); Hud.Reset(); Acc = 0; Hull = 1; BumpCd = 0; DeadFor = -1; if (Boom) Boom->Sim.Clear();
}

static const TCHAR* StickSec = TEXT("AzrSticks");
static FString BindKey(int A) { static const TCHAR* K[azr::SA_Count] = {TEXT("Roll"), TEXT("Pitch"), TEXT("Yaw"), TEXT("Throttle"), TEXT("View"), TEXT("Respawn")}; return K[A]; }
void AAzrJetPawn::LoadBinds() { for (int A = 0; A < azr::SA_Count; A++) { FString V; if (GConfig->GetString(StickSec, *BindKey(A), V, GGameUserSettingsIni)) Mapper.binds[A] = azr::BindFromText(TCHAR_TO_UTF8(*V)); } }
void AAzrJetPawn::SaveBinds() const { for (int A = 0; A < azr::SA_Count; A++) GConfig->SetString(StickSec, *BindKey(A), UTF8_TO_TCHAR(azr::BindToText(Mapper.binds[A]).c_str()), GGameUserSettingsIni); GConfig->Flush(false, GGameUserSettingsIni); }

void AAzrJetPawn::ReadSticks(float Dt, bool bActive)
{
	const double Now = FPlatformTime::Seconds(); Sticks = Devices ? Devices->Read() : std::vector<azr::StickState>(); HelpLines = BaseHelp;
	if (TestAt >= 0 && bReady)      // -AzrStickTest：餵一份 DualSense 的 USB 原始報告（R2 到底，第 4 秒右滾、第 7 秒拉桿、第 10 秒方向舵），沒接手把也能驗證從解讀到飛機動的整條路；真的打開裝置那一步驗不到
	{
		TestAt += Dt; uint8 B[64] = {0x01, 128, 128, 128, 128, 0, 255, 0, 0x08}; if (TestAt > 4 && TestAt < 6) B[1] = 255; if (TestAt > 7 && TestAt < 9) B[2] = 255; if (TestAt > 10 && TestAt < 13) B[9] = 2;
		azr::StickState T; bool bSimple = false; T.id = "TEST"; T.name = "模擬的 DualSense"; azr::ParseDualSense(B, 64, false, T, bSimple); Sticks = {T};
		// 加 -AzrTestShots=資料夾：每半秒存一張含抬頭顯示的畫面，沒有人在電腦前也看得到
		if (FString Dir; FParse::Value(FCommandLine::Get(), TEXT("AzrTestShots="), Dir) && int32(TestAt * 2) != int32((TestAt - Dt) * 2)) FScreenshotRequest::RequestScreenshot(FPaths::Combine(Dir, FString::Printf(TEXT("jet_%04.1f.png"), TestAt)), true, false);
		if (int32(TestAt) != int32(TestAt - Dt)) UE_LOG(LogTemp, Display, TEXT("搖桿測試 %.0f 秒：速度 %.0f m/s、傾斜 %.0f 度、俯仰 %.0f 度"), TestAt, Air.speed, FMath::RadiansToDegrees(Air.Bank()), FMath::RadiansToDegrees(Air.PitchAngle()));
	}
	// 導演要一眼看得出有沒有讀到：裝置名稱、每根軸的數值、按著的鍵
	if (Sticks.empty()) { const FString Bad = Devices ? Devices->Problem() : FString(); HelpLines.Add(Bad.IsEmpty() ? TEXT("搖桿：沒有讀到任何手把或搖桿（插上 USB 或連上藍牙後約 3 秒會出現）") : FString::Printf(TEXT("搖桿：%s"), *Bad)); }
	// 左上角的資料和說明：起飛後 10 秒、搖桿插拔後 6 秒自己收起，F2 叫回來，暫停時一直在。自動測試、錄影只留 FPS 和抬頭顯示【提案】
	if (bReady && int32(Sticks.size()) != StickCount && !bUnfocusedOk) HelpUntil = FMath::Max(HelpUntil, Now + 6);
	StickCount = int32(Sticks.size()); bShowHelp = bHelpPinned || bPaused || Now < HelpUntil || (!bReady && !bUnfocusedOk);
	for (const azr::StickState& S : Sticks) HelpLines.Add(TEXT("搖桿：") + FString(UTF8_TO_TCHAR(azr::Describe(S).c_str())));
	if (Wizard.Active())
	{
		if (Wizard.Update(Sticks, Dt)) { Mapper.binds = Wizard.result; SaveBinds(); StatusText = TEXT("搖桿設定好了，已經存起來"); StatusUntil = Now + 5; }
		else { StatusText = FString::Printf(TEXT("設定搖桿 %d／%d：%s　（空白鍵＝沒有這個，跳過　B＝取消）"), Wizard.Step() + 1, int32(azr::SA_Count), UTF8_TO_TCHAR(azr::StickWizard::Ask(Wizard.Step()))); StatusUntil = Now + 2; }
	}
	// 手把拔掉 1.5 秒自動暫停（同網頁版）
	if (!Sticks.empty()) { bHadPad = true; PadLost = 0; }
	else if (bHadPad) { if (PadLost == 0) PadLost = Now; else if (Now - PadLost > 1.5) { bHadPad = false; if (!bPaused) { bPaused = true; StatusText = TEXT("搖桿斷線，已暫停。接回來按 Options，或按 P 繼續"); StatusUntil = Now + 3600; } } }
	azr::StickOut O; if (bActive && !Wizard.Active()) O = Mapper.Map(Sticks);
	Raw.hasPad = true; Raw.padPitch = O.pitch; Raw.padRoll = O.roll; Raw.padYaw = O.yaw; Raw.padThrottle = O.throttle; Raw.padBrake = O.brake; Raw.padL1 = O.l1; Raw.padR1 = O.r1;
	LookX = Input.Stick(O.lookX); LookY = Input.Stick(O.lookY);
	if (O.pause && !Was.pause) SetPaused(!bPaused);
	if (O.respawn && !Was.respawn) Respawn(true);
	// R3 放 .16 秒再換視角，和 L3 同按時不換（網頁版那是熱焰彈，這裡還沒有）
	bool bL3 = false; for (const azr::StickState& S : Sticks) bL3 |= S.standard && S.btn[10];
	if (O.view && !Was.view) ViewAt = Now + 0.16; if (bL3) ViewAt = 0; if (ViewAt > 0 && Now >= ViewAt) { ViewAt = 0; Chase.noseView = !Chase.noseView; }
	if (bPaused)      // 按一下動一格
	{
		const int32 Pov = O.povY * 3 + O.povX; if (Pov != PovWas && Pov != 0) PauseMenu(O.povY, O.povX); PovWas = Pov;
	}
	else if (O.povX != 0) TurnClock(O.povX * .5 * Dt);
	Was = O;
}

void AAzrJetPawn::SetPaused(bool b) { bPaused = b; StatusText = TEXT(""); StatusUntil = 0; if (b) PauseMenu(0, 0); }

static const TCHAR* SetSec = TEXT("AzrControls");
void AAzrJetPawn::LoadSettings()
{
	auto D = [](const TCHAR* K, double& V, double Lo, double Hi) { double R; if (GConfig->GetDouble(SetSec, K, R, GGameUserSettingsIni)) V = FMath::Clamp(R, Lo, Hi); };
	auto B = [](const TCHAR* K, bool& V) { GConfig->GetBool(SetSec, K, V, GGameUserSettingsIni); }; azr::InputSettings& S = Input.settings;
	B(TEXT("InvertPitch"), S.invertPitch); D(TEXT("Sensitivity"), S.sensitivity, .5, 1.5); D(TEXT("Deadzone"), S.deadzone, 0, .4); B(TEXT("Rumble"), bRumble); B(TEXT("TriggerWall"), bTrigWall);
}

void AAzrJetPawn::PauseMenu(int32 Up, int32 Side)
{
	constexpr int32 Rows = 5; MenuRow = (MenuRow - Up + Rows) % Rows; azr::InputSettings& S = Input.settings;
	if (Side != 0)
	{
		if (MenuRow == 0) S.invertPitch = !S.invertPitch; else if (MenuRow == 1) S.sensitivity = FMath::Clamp(S.sensitivity + Side * .05, .5, 1.5); else if (MenuRow == 2) S.deadzone = FMath::Clamp(S.deadzone + Side * .01, 0.0, .4); else if (MenuRow == 3) bRumble = !bRumble; else bTrigWall = !bTrigWall;
		GConfig->SetBool(SetSec, TEXT("InvertPitch"), S.invertPitch, GGameUserSettingsIni); GConfig->SetDouble(SetSec, TEXT("Sensitivity"), S.sensitivity, GGameUserSettingsIni); GConfig->SetDouble(SetSec, TEXT("Deadzone"), S.deadzone, GGameUserSettingsIni);
		GConfig->SetBool(SetSec, TEXT("Rumble"), bRumble, GGameUserSettingsIni); GConfig->SetBool(SetSec, TEXT("TriggerWall"), bTrigWall, GGameUserSettingsIni); GConfig->Flush(false, GGameUserSettingsIni);
	}
	const FString V[Rows] = {FString::Printf(TEXT("俯仰方向　%s"), S.invertPitch ? TEXT("往前推＝抬頭") : TEXT("往後拉＝抬頭")), FString::Printf(TEXT("靈敏度　%.2f"), S.sensitivity), FString::Printf(TEXT("死區　%.2f（放開搖桿飛機還會自己轉就調大）"), S.deadzone),
		FString::Printf(TEXT("手把震動　%s"), bRumble ? TEXT("開") : TEXT("關")), FString::Printf(TEXT("扳機阻力（DualSense）　%s"), bTrigWall ? TEXT("開") : TEXT("關"))};
	StatusText = TEXT("暫停　Options、P 或 Esc 繼續　F10 離開遊戲\n方向鍵或手把十字鍵：上下選、左右調"); for (int32 I = 0; I < Rows; I++) StatusText += FString(TEXT("\n")) + (I == MenuRow ? TEXT("▶ ") : TEXT("　 ")) + V[I];
	StatusUntil = FPlatformTime::Seconds() + 86400;
}

void AAzrJetPawn::TurnClock(double Hours)
{
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->SetParam(azrw::P::TimeHour, FMath::Fmod(Dir->Applied()[azrw::P::TimeHour] + Hours + 24.0, 24.0));      // 按住每秒半小時【提案】
}

void AAzrJetPawn::Rumble(bool bFlying)
{
	if (!Devices) return;
	const double Now = FPlatformTime::Seconds(); double W = 0, S = 0;
	Shake.contWeak = Shake.contStrong = 0;
	if (bFlying && Air.afterburner) { Shake.contWeak = .1; Shake.contStrong = .03; }      // src/data/common.ts 的 rumbleAB、rumbleHG
	if (bFlying && Air.highG) { Shake.contWeak = FMath::Max(Shake.contWeak, .2); Shake.contStrong = FMath::Max(Shake.contStrong, .15); }
	Shake.Mix(Now, W, S); if (!bWasActive || bPaused || !bRumble) W = S = 0;
	Devices->Feedback(W, S, bFlying && bTrigWall ? 6 : 0, bFlying && bTrigWall ? 6 : 0);      // 扳機 70% 起的阻力牆（trigWallL、trigWallR）
}

void AAzrJetPawn::SonicBoom(double Dt)
{
	if (!MachWatch.Step(Air.speed, Dt)) return;
	if (Sound) Sound->SonicBoom(); Shake.Pulse(.5, .35, .26, false, FPlatformTime::Seconds()); Chase.AddShake(.12);
}

void AAzrJetPawn::FadeIn(double Real)
{
	if (bUnfocusedOk || Intro >= 3) return;
	if (bReady && !bPaused) Intro = Intro < 0 ? 0 : Intro + FMath::Min(Real, 0.1);
	auto Ease = [](double X) { X = FMath::Clamp(X, 0.0, 1.0); return X * X * (3 - 2 * X); };
	if (bPaused && Intro >= 0) Intro = 3;      // 淡入中暫停：直接亮，選單才不會被黑幕蓋住（網頁版 main.ts:1234）
	if (APlayerController* PC = Cast<APlayerController>(GetController()); PC && PC->PlayerCameraManager)
	{
		if (Intro >= 2.2) PC->PlayerCameraManager->StopCameraFade(); else PC->PlayerCameraManager->SetManualCameraFade(float(1 - Ease(Intro / 2.2)), FLinearColor::Black, false);
	}
	if (Sound) Sound->Volume = Ease(Intro / 3);
	bShowFps = Intro >= 2.2;      // 讀取、淡入時不顯示 FPS（導演 46.70）
}

void AAzrJetPawn::WatchFrames(double Real)
{
	if (!bReady || bPaused) return;
	const float Ms = float(Real * 1000);
	if (Ms > 50) UE_LOG(LogTemp, Display, TEXT("卡頓：這一格 %.0f 毫秒（主執行緒 %.0f、繪圖執行緒 %.0f、顯示卡 %.0f）高 %.0f m 速度 %.0f m/s"), Ms, FPlatformTime::ToMilliseconds(GGameThreadTime), FPlatformTime::ToMilliseconds(GRenderThreadTime), FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles()), Air.pos.y, Air.speed);
	FrameMs.Add(Ms); double Sum = 0; for (const float V : FrameMs) Sum += V;
	if (Sum < 60000) return;
	FrameMs.Sort(); const int32 N = FrameMs.Num(); auto At = [this, N](double Q) { return FrameMs[FMath::Min(N - 1, int32(N * Q))]; };
	int32 Slow = 0; for (const float V : FrameMs) Slow += V > 33.4f;
	UE_LOG(LogTemp, Display, TEXT("畫面間隔（一分鐘 %d 張）：平均 %.1f、中間 %.1f、最慢 5%% %.1f、最慢 1%% %.1f、最長 %.1f 毫秒，超過 33 毫秒 %d 張"), N, Sum / N, At(.5), At(.95), At(.99), FrameMs.Last(), Slow);
	FrameMs.Reset();
}

void AAzrJetPawn::ReadKeys(float Dt)
{
	APlayerController* PC = Cast<APlayerController>(GetController()); Raw = azr::RawFlightInput(); LookX = LookY = 0;
	if (!PC || bInputLocked) return;
	const bool bActive = bUnfocusedOk || (FSlateApplication::IsInitialized() && FSlateApplication::Get().IsActive());
	if (!bActive && !bPaused && bReady) SetPaused(true);      // 切到別的視窗就暫停（同網頁版）
	bWasActive = bActive; ReadSticks(Dt, bActive);
	auto Down = [PC](const FKey& K) { return PC->IsInputKeyDown(K); }; auto Hit = [PC](const FKey& K) { return PC->WasInputKeyJustPressed(K); };
	Raw.kPitchUp = Down(EKeys::S); Raw.kPitchDown = Down(EKeys::W); Raw.kRollL = Down(EKeys::A); Raw.kRollR = Down(EKeys::D); Raw.kThrottle = Down(EKeys::LeftShift) || Down(EKeys::RightShift); Raw.kBrake = Down(EKeys::X);
	Raw.kYawL = Down(EKeys::Q); Raw.kYawR = Down(EKeys::E); Raw.kHighG = Down(EKeys::C); Raw.kAutoLevel = Down(EKeys::H);
	auto Ease = [Dt](double& V, bool P, bool N) { V = FMath::FInterpConstantTo(V, double(P) - double(N), double(Dt), 4.0); }; Ease(KeyLookX, Down(EKeys::Right), Down(EKeys::Left)); Ease(KeyLookY, Down(EKeys::Down), Down(EKeys::Up));
	if (FMath::Abs(KeyLookX) > FMath::Abs(LookX)) LookX = KeyLookX; if (FMath::Abs(KeyLookY) > FMath::Abs(LookY)) LookY = KeyLookY;
	// 滑鼠左鍵拖曳看四周：約三分之一個畫面寬轉到底，放開回正（同網頁版）
	if (Down(EKeys::LeftMouseButton)) { float Mx = 0, My = 0; PC->GetInputMouseDelta(Mx, My); FInputAxisProperties Axis; const double Px = PC->PlayerInput && PC->PlayerInput->GetAxisProperties(EKeys::MouseX, Axis) && Axis.Sensitivity > 0 ? 1 / Axis.Sensitivity : 1; if (LastView.X > 0) { DragX = FMath::Clamp(DragX + Mx * Px / (LastView.X * .33), -1.0, 1.0); DragY = FMath::Clamp(DragY - My * Px / (LastView.Y * .4), -1.0, 1.0); } }      // 引擎給的值已經乘過設定檔的滑鼠倍率，除回來才是像素
	else { DragX = FMath::FInterpConstantTo(DragX, 0.0, double(Dt), 3.5); DragY = FMath::FInterpConstantTo(DragY, 0.0, double(Dt), 3.5); }
	if (FMath::Abs(DragX) > FMath::Abs(LookX)) LookX = DragX; if (FMath::Abs(DragY) > FMath::Abs(LookY)) LookY = DragY;
	if (bPaused) { const int32 Up = (Hit(EKeys::Up) ? 1 : 0) - (Hit(EKeys::Down) ? 1 : 0), Side = (Hit(EKeys::Right) ? 1 : 0) - (Hit(EKeys::Left) ? 1 : 0); if (Up || Side) PauseMenu(Up, Side); }
	if (Hit(EKeys::V)) Chase.noseView = !Chase.noseView;
	if (Hit(EKeys::BackSpace)) Respawn(true);
	if (Hit(EKeys::P) || Hit(EKeys::Escape)) SetPaused(!bPaused);
	if (bPaused && Hit(EKeys::F10)) FPlatformMisc::RequestExit(false);
	if (Hit(EKeys::B)) { if (Wizard.Active()) { Wizard.Cancel(); StatusUntil = 0; } else Wizard.Begin(Sticks, Mapper.binds); }
	if (Wizard.Active() && Hit(EKeys::SpaceBar) && Wizard.Skip(Sticks)) { Mapper.binds = Wizard.result; SaveBinds(); StatusText = TEXT("搖桿設定好了，已經存起來"); StatusUntil = FPlatformTime::Seconds() + 5; }
	if (Hit(EKeys::F2)) { bHelpPinned = !bShowHelp; HelpUntil = 0; }
	if (Hit(EKeys::F3)) bHud = !bHud;
	if (Hit(EKeys::F1)) TogglePanel();
	if (Hit(EKeys::F9)) RequestShot(FString(), FString());
	if (const int Turn = (Down(EKeys::RightBracket) ? 1 : 0) - (Down(EKeys::LeftBracket) ? 1 : 0)) TurnClock(Turn * .5 * Dt);
}

bool AAzrJetPawn::Waiting()
{
	if (bReady) return false;
	const double Now = FPlatformTime::Seconds(); if (WaitFrames++ == 0) WaitStart = Now;
	const int32 Left = AAzrWeatherGameMode::ShadersLeft();
	if ((Left == 0 && WaitFrames > 30) || Now - WaitStart > 300) { bReady = true; StatusUntil = 0; if (!bUnfocusedOk) HelpUntil = Now + 10; return false; }      // 最多等 5 分鐘【提案】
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

void AAzrJetPawn::DrawFlightHud(const azr::AircraftState& Now, const azr::CameraOut& C, double Dt)
{
	UGameViewportClient* V = GetWorld()->GetGameViewport(); if (!V) return;
	if (!HudView.IsValid()) V->AddViewportWidgetContent(SAssignNew(HudView, SAzrFlightHud), 4);      // 在左上角的 FPS 和裝置文字下面
	bPullUp = bReady && !bPaused && azr::GroundDanger(Now.pos, Now.vel, 30.48, [this](double X, double Z) { return GroundAt(-Z, X); });      // 100 ft，網頁版 src/data/common.ts 的 pullUpAlt
	HudView->bWarm = !bReady;
	if (!bHud || !bReady) { HudView->List.Clear(); return; }
	azr::HudView W; W.pos = C.pos; W.quat = C.quat; W.fovDeg = VerticalFovDeg; W.nose = Chase.noseView; W.look = Chase.LookAmount(); W.h = 1080; W.w = LastView.Y > 0 ? 1080.0 * LastView.X / LastView.Y : 1920;
	azr::HudPlane P; P.throttle = LastInput.throttle; P.brake = LastInput.brake; P.highG = LastInput.highG;
	Hud.Build(HudView->List, Now, W, P, bPullUp, Dt, FPlatformTime::Seconds());
}

void AAzrJetPawn::Tick(float DeltaSeconds)
{
	APawn::Tick(DeltaSeconds);      // 不走空拍機那一套移動
	ReadKeys(DeltaSeconds); FitResolution();
	const bool bWas = bReady, bHold = Waiting() || bPaused;
	if (double Size = 0; bReady && !bWas && Boom && FParse::Value(FCommandLine::Get(), TEXT("AzrBoomTest="), Size)) Boom->Sim.Explosion({-Air.pos.z + Air.fwd.z * -900, Air.pos.x + Air.fwd.x * 900, 1}, Size);      // 測試用：起飛時正前方 900 m 的地面炸一次，和網頁版並排
	const double Dt = FMath::Min(double(DeltaSeconds), 0.05);      // 卡頓後不往前跳（網頁版 main.ts:2226）
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->SetWorldPaused(bPaused);
	if (const double Rate = bHold ? 0.0 : ClockRate; Rate != ClockNow) if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) { Dir->SetParam(azrw::P::TimeRate, Rate); ClockNow = Rate; }      // 等開場、暫停時時間也停
	if (!bHold)
	{
		if (DeadFor >= 0) { DeadFor += Dt; if (DeadFor >= 5) Respawn(false); } else Acc += Dt;      // 停 5 秒看爆炸【提案】：網頁版分出勝負後先安靜 5 秒
		while (Acc >= SimStep)
		{
			if (!Auto.way.empty()) { Auto.Step(Air, SimStep); Raw.hasPad = true; Raw.padRoll = Auto.roll; Raw.padPitch = Auto.pitch; Raw.padThrottle = Auto.throttle; }
			Acc -= SimStep; LastInput = Input.Poll(Raw, SimStep); azr::StepFlight(Air, Def, Common, azr::kHardCeilingFt, LastInput, SimStep);
			SonicBoom(SimStep); if (HitGround(SimStep)) break;
			azrw::plane::PlaneState St = azrjet::ToPlane(Air); if (Air.pos.y < 70) St.land = GroundAt(-Air.pos.z, Air.pos.x) > .1; Path.Push(St);      // 貼海水花只在海上
		}
	}
	Rumble(!bHold); FadeIn(DeltaSeconds); WatchFrames(DeltaSeconds);
	const double T = Path.End() - SimStep + Acc; const azrw::plane::PlaneState S = Path.At(T); azr::AircraftState Now = Air; Now.pos = azrjet::W(S.pos); Now.fwd = azrjet::W(S.fwd); Now.up = azrjet::W(S.up);
	const azr::CameraOut C = Chase.Update(bHold ? 0.0 : Dt, Now, Def, Common, CamDef, LookX, LookY, [this](double X, double Z) { return GroundAt(-Z, X); });
	const azr::Q4& Q = C.quat; auto Rot = [&Q](double X, double Y, double Z) {      // 四元數轉向量
		const double Tx = 2 * (Q.y * Z - Q.z * Y), Ty = 2 * (Q.z * X - Q.x * Z), Tz = 2 * (Q.x * Y - Q.y * X);
		return azrjet::N(azr::V3(X + Q.w * Tx + Q.y * Tz - Q.z * Ty, Y + Q.w * Ty + Q.z * Tx - Q.x * Tz, Z + Q.w * Tz + Q.x * Ty - Q.y * Tx)); };
	const azrw::plane::V3 F = Rot(0, 0, -1), U = Rot(0, 1, 0), P = azrjet::N(C.pos);
	const FRotator R = FRotationMatrix::MakeFromXZ(FVector(F.x, F.y, F.z), FVector(U.x, U.y, U.z)).Rotator();
	VerticalFovDeg = float(C.fovDeg);      // 照網頁版：62 度起，加速、後燃器、High-G 時變寬。邊緣的雲被拉扯要從雲那邊改善，不要再縮視角
	Now.vel = Air.vel; Now.right = azr::V3(Now.fwd.y * Now.up.z - Now.fwd.z * Now.up.y, Now.fwd.z * Now.up.x - Now.fwd.x * Now.up.z, Now.fwd.x * Now.up.y - Now.fwd.y * Now.up.x); DrawFlightHud(Now, C, bHold ? 0.0 : Dt);
	if (Sound) Sound->Fly(Air, Def, !bHold, bPullUp);
	RollDeg = R.Roll; Teleport(P.x, P.y, P.z, R.Yaw, R.Pitch);
	if (Overlay.IsValid()) { const FVector Vel(-Air.vel.z, Air.vel.x, Air.vel.y), Fw(F.x, F.y, F.z), Up(U.x, U.y, U.z); Overlay->Fly(Air, Def, FVector(Vel | (Up ^ Fw), Vel | Up, Vel | Fw), FMath::Tan(FMath::DegreesToRadians(VerticalFovDeg / 2)), bHold ? 0.0 : Dt); }
	Drone.vx = -Air.vel.z; Drone.vy = Air.vel.x; Drone.vz = Air.vel.y;      // 左上角的速度顯示用
	if (Jet)
	{
		Jet->SetNose(Chase.noseView); Jet->SetActorHiddenInGame(DeadFor >= 0); const bool bBoom = Jet->TakeBoom();      // 白氣和震波；聲音、手把、鏡頭在 SonicBoom()
		Jet->Apply(S);
		AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
		// 導演認可的穿雲影片裡鏡頭離飛機約 27 m、鏡頭前 24 m 內的雲比較淡；這裡鏡頭遠很多，照同樣比例放長，飛機在雲裡才會和影片一樣清楚【提案】
		if (Dir) Dir->VolNearFadeM = Chase.noseView ? 24.f : 24.f * float(FMath::Clamp(FVector::Dist(FVector(P.x, P.y, P.z), FVector(S.pos.x, S.pos.y, S.pos.z)) / 27.0, 1.0, 2.5));
		Jet->UpdateFx(Path, T, FVector(P.x, P.y, P.z) * 100, azrw::plane::NightAt(Dir ? Dir->SunElevationDeg() : 30.0));
		if (Boom)
		{
			azrw::fx::Sim& X = Boom->Sim; const azrw::fx::P3 Me{S.pos.x, S.pos.y, S.pos.z}; X.followP = Me; if (bBoom) X.BoomWave(Me, 1.5);
			if (const double Hurt = 100 * (1 - Hull); !bHold && DeadFor < 0 && Hurt >= 45)      // 受損冒煙：GameView.ts，每秒 60 次各抽一次
				for (SmokeAcc += Dt * 60; SmokeAcc >= 1; SmokeAcc--) if (FMath::FRand() < (Hurt >= 75 ? .9 : .45)) { const azrw::plane::V3 Rg = azrw::plane::Cross(S.up, S.fwd); X.DamageSmoke({S.pos.x - S.fwd.x * 6.97 - Rg.x * 1.434 - S.up.x * .33, S.pos.y - S.fwd.y * 6.97 - Rg.y * 1.434 - S.up.y * .33, S.pos.z - S.fwd.z * 6.97 - Rg.z * 1.434 - S.up.z * .33}, Hurt >= 75); }
			Boom->bPrewarm = !bReady; Boom->Draw(bHold ? 0.0 : Dt, FVector(P.x, P.y, P.z), R, VerticalFovDeg, Dir ? Dir->DisplayWhite() : 1.0, Chase.noseView);
		}
	}
}
