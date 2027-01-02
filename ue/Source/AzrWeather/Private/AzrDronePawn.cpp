// AAzrDronePawn 實作
#include "AzrDronePawn.h"

#include "AzrWeatherDirector.h"
#include "Camera/CameraComponent.h"
#include "CollisionQueryParams.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/PlayerController.h"
#include "HAL/FileManager.h"
#include "InputCoreTypes.h"
#include "Misc/CommandLine.h"
#include "Misc/DateTime.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "SAzrWeatherPanel.h"
#include "UnrealClient.h"
#include "Widgets/SWeakWidget.h"

AAzrDronePawn::AAzrDronePawn()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PrePhysics;
	Root = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	RootComponent = Root;
	Camera = CreateDefaultSubobject<UCameraComponent>(TEXT("Camera"));
	Camera->SetupAttachment(Root);
	Camera->bUsePawnControlRotation = false;
	Camera->bConstrainAspectRatio = false;
	ScreenshotDir = TEXT("D:/Azure_Unreal/ue_shots/");
	AutoPossessPlayer = EAutoReceiveInput::Disabled;      // 由 GameMode 的 DefaultPawnClass 生成並附身
	SetCanBeDamaged(false);
}

void AAzrDronePawn::BeginPlay()
{
	Super::BeginPlay();
	FString Dir;
	if (FParse::Value(FCommandLine::Get(), TEXT("AzrShotDir="), Dir)) ScreenshotDir = Dir;
	Drone = azrw::DroneState();      // 預覽器起點：原點上空 10,000 ft、朝北、×100
	SyncTransform();
	if (APlayerController* PC = Cast<APlayerController>(GetController()))
	{
		PC->SetInputMode(FInputModeGameOnly());
		PC->bShowMouseCursor = false;
	}
}

void AAzrDronePawn::EndPlay(const EEndPlayReason::Type Reason)
{
	if (PanelHost.IsValid() && GEngine && GEngine->GameViewport) GEngine->GameViewport->RemoveViewportWidgetContent(PanelHost.ToSharedRef());
	PanelHost.Reset();
	Panel.Reset();
	Super::EndPlay(Reason);
}

void AAzrDronePawn::ReadInput(azrw::DroneInput& In, bool& bBookmark, int32& BookmarkIdx)
{
	bBookmark = false;
	BookmarkIdx = -1;
	APlayerController* PC = Cast<APlayerController>(GetController());
	if (!PC || bInputLocked) return;
	auto Down = [PC](const FKey& K) { return PC->IsInputKeyDown(K) ? 1.0 : 0.0; };
	auto Axis = [PC](const FKey& K) { return static_cast<double>(PC->GetInputAnalogKeyState(K)); };
	In.kW = Down(EKeys::W);
	In.kS = Down(EKeys::S);
	In.kA = Down(EKeys::A);
	In.kD = Down(EKeys::D);
	In.kE = Down(EKeys::E);
	In.kQ = Down(EKeys::Q);
	In.kLeft = Down(EKeys::Left);
	In.kRight = Down(EKeys::Right);
	In.kUp = Down(EKeys::Up);
	In.kDown = Down(EKeys::Down);
	In.kShift = PC->IsInputKeyDown(EKeys::LeftShift) || PC->IsInputKeyDown(EKeys::RightShift);
	In.kV = PC->IsInputKeyDown(EKeys::V);
	In.padLX = Axis(EKeys::Gamepad_LeftX);
	In.padLY = Axis(EKeys::Gamepad_LeftY);
	In.padRX = Axis(EKeys::Gamepad_RightX);
	In.padRY = Axis(EKeys::Gamepad_RightY);
	In.padLT = Axis(EKeys::Gamepad_LeftTriggerAxis);
	In.padRT = Axis(EKeys::Gamepad_RightTriggerAxis);
	In.padLB = PC->IsInputKeyDown(EKeys::Gamepad_LeftShoulder);
	In.padRB = PC->IsInputKeyDown(EKeys::Gamepad_RightShoulder);
	In.padL3 = PC->IsInputKeyDown(EKeys::Gamepad_LeftThumbstick);
	In.padSpeed = PC->IsInputKeyDown(EKeys::Gamepad_Special_Left);      // Xbox View／PS 觸控板（依手把驅動，未實測）
	if (!IsPanelOpen())
	{
		float Mx = 0.f, My = 0.f;
		PC->GetInputMouseDelta(Mx, My);
		// 網頁每像素 0.0023 弧度；AzrDroneCore 用的就是這個係數，這裡把設定值換算過去；UE 的 MouseY 往上為正 → 變號成「往下為正」
		const double K = MouseRadPerUnit / 0.0023;
		In.mouseDX = Mx * K;
		In.mouseDY = -My * K;
	}
	const FKey Digits[azrw::kBookmarkCount] = {EKeys::One, EKeys::Two, EKeys::Three, EKeys::Four, EKeys::Five, EKeys::Six};
	for (int32 I = 0; I < azrw::kBookmarkCount; I++)
		if (PC->WasInputKeyJustPressed(Digits[I])) { bBookmark = true; BookmarkIdx = I; }
	if (PC->WasInputKeyJustPressed(EKeys::F1)) TogglePanel();
	if (PC->WasInputKeyJustPressed(EKeys::F9)) RequestShot(FString(), FString());
	if (PC->WasInputKeyJustPressed(EKeys::H)) bShowHelp = !bShowHelp;
}

double AAzrDronePawn::FloorBelow() const
{
	// 腳下地面（島的地形網格要有碰撞）；沒打到就是海面 0
	const UWorld* W = GetWorld();
	if (!W) return 0.0;
	const FVector P(Drone.x * 100.0, Drone.y * 100.0, Drone.z * 100.0 + 100.0);
	FHitResult Hit;
	FCollisionQueryParams Q(SCENE_QUERY_STAT(AzrDroneFloor), false, this);
	if (W->LineTraceSingleByChannel(Hit, P, P - FVector(0, 0, 500000.0), ECC_WorldStatic, Q)) return FMath::Max(0.0, Hit.ImpactPoint.Z / 100.0);
	return 0.0;
}

void AAzrDronePawn::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	azrw::DroneInput In;
	bool bBookmark;
	int32 Idx;
	ReadInput(In, bBookmark, Idx);
	if (bBookmark)
	{
		azrw::ApplyBookmark(Drone, Idx);
		StatusText = FString(UTF8_TO_TCHAR(azrw::kBookmarks[Idx].label));
		StatusUntil = FPlatformTime::Seconds() + 3.0;
	}
	if (!bInputLocked) azrw::DroneStep(Drone, In, DeltaSeconds, FloorBelow());
	SyncTransform();
}

void AAzrDronePawn::SyncTransform()
{
	SetActorLocation(FVector(Drone.x * 100.0, Drone.y * 100.0, Drone.z * 100.0));
	// UE：Yaw 0＝+X（北）、90＝+Y（東）＝羅盤方位；Pitch 往上為正
	Camera->SetWorldRotation(FRotator(FMath::RadiansToDegrees(Drone.pitch), FMath::RadiansToDegrees(Drone.heading), RollDeg));
	FVector2D Size(16.0, 9.0);
	if (GEngine && GEngine->GameViewport) GEngine->GameViewport->GetViewportSize(Size);
	const double Aspect = Size.Y > 0 ? Size.X / Size.Y : 16.0 / 9.0;
	Camera->SetFieldOfView(static_cast<float>(azrw::HorizontalFovDeg(VerticalFovDeg, Aspect)));
	Camera->SetAspectRatio(static_cast<float>(Aspect));      // 引擎會用這個比例把橫向視角換回直向，預設 16:9；16:10 的螢幕上直向會變成 27 度，框和飛機差一成（ROG 2027-01-02 量到）
}

void AAzrDronePawn::Teleport(double XM, double YM, double ZM, double HeadingDeg, double PitchDeg)
{
	Drone.x = XM;
	Drone.y = YM;
	Drone.z = ZM;
	Drone.heading = FMath::DegreesToRadians(HeadingDeg);
	Drone.pitch = FMath::DegreesToRadians(FMath::Clamp(PitchDeg, -89.5, 89.5));
	Drone.vx = Drone.vy = Drone.vz = 0;
	Drone.headingV = Drone.pitchV = 0;
	SyncTransform();
}

FString AAzrDronePawn::RequestShot(const FString& Dir, const FString& BaseName)
{
	FString D = Dir.IsEmpty() ? ScreenshotDir : Dir;
	D.ReplaceInline(TEXT("\\"), TEXT("/"));
	IFileManager::Get().MakeDirectory(*D, true);
	const FString Name = BaseName.IsEmpty() ? FString::Printf(TEXT("AzrShot_%s"), *FDateTime::Now().ToString(TEXT("%Y%m%d_%H%M%S"))) : BaseName;
	const FString Path = FPaths::Combine(D, Name + TEXT(".png"));
	FScreenshotRequest::RequestScreenshot(Path, false, false);
	StatusText = FString::Printf(TEXT("截圖：%s"), *Path);
	StatusUntil = FPlatformTime::Seconds() + 4.0;
	return Path;
}

void AAzrDronePawn::TogglePanel()
{
	if (!GEngine || !GEngine->GameViewport) return;
	APlayerController* PC = Cast<APlayerController>(GetController());
	if (PanelHost.IsValid())
	{
		GEngine->GameViewport->RemoveViewportWidgetContent(PanelHost.ToSharedRef());
		PanelHost.Reset();
		Panel.Reset();
		if (PC)
		{
			PC->SetInputMode(FInputModeGameOnly());
			PC->bShowMouseCursor = false;
		}
		FSlateApplication::Get().SetAllUserFocusToGameViewport();
		return;
	}
	AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld());
	TWeakObjectPtr<AAzrDronePawn> WeakThis(this);
	Panel = SNew(SAzrWeatherPanel)
	            .Director(Dir)
	            .OnClose_Lambda([WeakThis]() { if (WeakThis.IsValid()) WeakThis->TogglePanel(); })
	            .OnScreenshot_Lambda([WeakThis]() { if (WeakThis.IsValid()) WeakThis->RequestShot(FString(), FString()); });
	PanelHost = SNew(SWeakWidget).PossiblyNullContent(Panel);
	GEngine->GameViewport->AddViewportWidgetContent(PanelHost.ToSharedRef(), 100);
	if (PC)
	{
		FInputModeGameAndUI Mode;
		Mode.SetHideCursorDuringCapture(false);
		Mode.SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock);
		PC->SetInputMode(Mode);
		PC->bShowMouseCursor = true;
	}
}
