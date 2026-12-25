// 見 AzrMobileGameMode.h。未實測（雲端沒有 UE）。
#include "AzrMobileGameMode.h"

#include "AzrMobileLoader.h"
#include "SAzrMobileHud.h"
#include "Camera/CameraComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/GameViewportClient.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/VolumeTexture.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Ground/AzrIslandActor.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformApplicationMisc.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/CommandLine.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/CoreDelegates.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "PipelineStateCache.h"
#include "ShaderPipelineCache.h"
#include "TextureResource.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrMobile, Log, All);

namespace
{
	const TCHAR* SkyMaterial = TEXT("/Game/AzrMobile/M_AzrMobileSky.M_AzrMobileSky");
	const TCHAR* IslandMaterial = TEXT("/Game/AzrMobile/M_AzrMobileIsland.M_AzrMobileIsland");
	constexpr int32 MapN = 2048, NoiseN = 64;                     // 和 tools/ue/mobile/make_assets.py 相同
	constexpr double SkyRadiusCm = 4.0e7;                         // 天空球 400 公里：比看得到的島都遠
	constexpr double WindN_MS = 3.0, WindE_MS = 6.0;             // 風速約 7 m/s（同電腦版）【提案】
	constexpr double WeatherBlendSec = 4.0;                       // 換天氣花幾秒【提案】
	constexpr double TimeFlowHoursPerSec = 2.0 / 60.0;            // 時間流動：1 秒＝2 分鐘【提案】
	constexpr double LookRadPerUnit = 0.0030;                     // 拖一個介面單位轉多少【提案】
	constexpr int32 WarmFrames = 24;                              // 讀取畫面後面先畫幾格：朝天空、海面、島各看一輪

	TAutoConsoleVariable<float> CVarOut(TEXT("azr.MobileOutScale"), 1.0f, TEXT("手機版：輸出亮度倍率（抵銷引擎曝光的常數，正常＝1）"));

	template <class TTex> void FinishTexture(TTex* T, int32 Mips)
	{
		(void)Mips; T->SRGB = false; T->Filter = TF_Trilinear; T->NeverStream = true; T->LODGroup = TEXTUREGROUP_UI; T->CompressionSettings = TC_VectorDisplacementmap;
	}
	/** 從第 Offset 個位元組起把每一層縮小圖填進去；第 0 層已經配好空間 */
	bool FillMips(FTexturePlatformData* P, const TArray64<uint8>& Raw, int32 N, bool b3D)
	{
		int64 At = 0;
		for (int32 L = 0, S = N; S >= 1; L++, S >>= 1)
		{
			const int64 Bytes = int64(S) * S * (b3D ? S : 1) * 4;
			if (At + Bytes > Raw.Num()) return false;
			if (!P->Mips.IsValidIndex(L)) P->Mips.Add(b3D ? new FTexture2DMipMap(S, S, S) : new FTexture2DMipMap(S, S));
			FByteBulkData& B = P->Mips[L].BulkData;
			void* D = B.Lock(LOCK_READ_WRITE);
			if (B.GetBulkDataSize() != Bytes) D = B.Realloc(Bytes);
			FMemory::Memcpy(D, Raw.GetData() + At, Bytes);
			B.Unlock(); At += Bytes;
		}
		return At == Raw.Num();
	}
	/** 還有幾個著色器管線沒編完：打包時收錄的＋引擎看到材質自動排進去的 */
	int32 PsoLeft() { return int32(FShaderPipelineCache::NumPrecompilesRemaining()) + int32(PipelineStateCache::NumActivePrecacheRequests()); }
	void SetCVar(const TCHAR* Name, float V) { if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(Name)) C->Set(V, ECVF_SetByGameSetting); }
}

AAzrMobilePawn::AAzrMobilePawn()
{
	Camera = CreateDefaultSubobject<UCameraComponent>(TEXT("Camera"));
	RootComponent = Camera;
	Camera->bConstrainAspectRatio = false;
	// 顏色在材質裡就調好了：關掉引擎的自動曝光、電影曲線、泛光，畫面照材質給的值
	FPostProcessSettings& P = Camera->PostProcessSettings;
	P.bOverride_AutoExposureMethod = true; P.AutoExposureMethod = AEM_Manual;
	P.bOverride_AutoExposureApplyPhysicalCameraExposure = true; P.AutoExposureApplyPhysicalCameraExposure = false;
	P.bOverride_AutoExposureBias = true; P.AutoExposureBias = 0.f;
	P.bOverride_ToneCurveAmount = true; P.ToneCurveAmount = 0.f;
	P.bOverride_ExpandGamut = true; P.ExpandGamut = 0.f;
	P.bOverride_BlueCorrection = true; P.BlueCorrection = 0.f;
	P.bOverride_BloomIntensity = true; P.BloomIntensity = 0.f;
	P.bOverride_VignetteIntensity = true; P.VignetteIntensity = 0.f;
	P.bOverride_MotionBlurAmount = true; P.MotionBlurAmount = 0.f;
}

AAzrMobileGameMode::AAzrMobileGameMode()
{
	DefaultPawnClass = AAzrMobilePawn::StaticClass();
	HUDClass = nullptr;
	PrimaryActorTick.bCanEverTick = true;
	// 起點：島（El Hierro，中心在北 4 公里、東 −6 公里，半徑 9.5 公里）的南邊外海約 28,000 ft（8.5 公里）、高度 1,500 ft、朝北看【提案】
	Drone.x = -14000; Drone.y = -6000; Drone.z = 1500 * 0.3048; Drone.step = 2;
}

void AAzrMobileGameMode::StartPlay()
{
	Super::StartPlay();
	FPlatformApplicationMisc::ControlScreensaver(FPlatformApplicationMisc::EScreenSaverAction::Disable);
	if (APlayerController* PC = GetWorld()->GetFirstPlayerController())
	{
		PC->ActivateTouchInterface(nullptr);      // 不要引擎內建的兩個虛擬搖桿
		PC->bShowMouseCursor = true;
		PC->SetInputMode(FInputModeUIOnly());
	}
	SAssignNew(Hud, SAzrMobileHud).Game(this);
	if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->AddViewportWidgetContent(Hud.ToSharedRef(), 10);
	LoadState();
	SetQuality(Quality);
	BackgroundHandle = FCoreDelegates::ApplicationWillEnterBackgroundDelegate.AddUObject(this, &AAzrMobileGameMode::SaveState);
	FParse::Value(FCommandLine::Get(), TEXT("AzrMobileUrl="), AssetBaseUrl);
	Loader = MakeShared<FAzrMobileLoader>();
	Retry();
}

void AAzrMobileGameMode::EndPlay(const EEndPlayReason::Type Reason)
{
	FCoreDelegates::ApplicationWillEnterBackgroundDelegate.Remove(BackgroundHandle);
	SaveState();
	if (Loader) Loader->Cancel();
	if (Hud) { Hud->Detach(); if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->RemoveViewportWidgetContent(Hud.ToSharedRef()); }
	Hud.Reset();
	Super::EndPlay(Reason);
}

void AAzrMobileGameMode::Retry()
{
	FString Local; FParse::Value(FCommandLine::Get(), TEXT("AzrMobileLocal="), Local);
	BuildError.Reset(); Phase = EAzrMobilePhase::Download; PhaseFrame = 0; PhaseSec = 0;
	Loader->Start(AssetBaseUrl, Local);
}

bool AAzrMobileGameMode::BuildScene()
{
	UMaterialInterface* SkyM = LoadObject<UMaterialInterface>(nullptr, SkyMaterial);
	UMaterialInterface* IslM = LoadObject<UMaterialInterface>(nullptr, IslandMaterial);
	UStaticMesh* Ball = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Sphere.Sphere"));
	if (!SkyM || !IslM || !Ball) { BuildError = TEXT("程式裡少了天空材質，請重新安裝。"); return false; }

	TArray64<uint8> Raw;
	if (!MapTex)
	{
		if (!FFileHelper::LoadFileToArray(Raw, *Loader->PathOf("azrm_map.raw"))) { BuildError = TEXT("讀不到雲的素材。"); return false; }
		UTexture2D* T = UTexture2D::CreateTransient(MapN, MapN, PF_R8G8B8A8, TEXT("AzrMobileMap"));
		if (!T || !FillMips(T->GetPlatformData(), Raw, MapN, false)) { BuildError = TEXT("雲的素材大小不對。"); return false; }
		FinishTexture(T, 0); T->AddressX = T->AddressY = TA_Wrap; T->UpdateResource(); MapTex = T;
	}
	if (!NoiseTex)
	{
		if (!FFileHelper::LoadFileToArray(Raw, *Loader->PathOf("azrm_noise.raw"))) { BuildError = TEXT("讀不到雲的細節素材。"); return false; }
		UVolumeTexture* T = UVolumeTexture::CreateTransient(NoiseN, NoiseN, NoiseN, PF_R8G8B8A8, TEXT("AzrMobileNoise"));
		if (!T || !FillMips(T->GetPlatformData(), Raw, NoiseN, true)) { BuildError = TEXT("雲的細節素材大小不對。"); return false; }
		FinishTexture(T, 0); T->AddressMode = TA_Wrap; T->UpdateResource(); NoiseTex = T;
	}
	if (!SkyMid) SkyMid = UMaterialInstanceDynamic::Create(SkyM, this);
	if (!IslandMid) IslandMid = UMaterialInstanceDynamic::Create(IslM, this);
	for (UMaterialInstanceDynamic* M : {SkyMid.Get(), IslandMid.Get()}) { M->SetTextureParameterValue(TEXT("Map"), MapTex); M->SetTextureParameterValue(TEXT("Noise"), NoiseTex); }

	if (!Island)
	{
		FActorSpawnParameters SP; SP.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn; SP.bDeferConstruction = true;
		Island = GetWorld()->SpawnActor<AAzrIslandActor>(AAzrIslandActor::StaticClass(), FTransform::Identity, SP);
		// 手機：網格不細分、岸邊距離場 512 格【提案】；材質換成手機那張
		Island->IslandsBinPath = Loader->PathOf("islands.bin"); Island->TerrainMaterial = IslandMid; Island->Subdivide = 1; Island->ShoreFieldRes = 512; Island->MaxPixelError = 1.5f;
		Island->FinishSpawning(FTransform::Identity);
		if (UTexture2D* Sh = Island->GetShoreTexture()) { SkyMid->SetTextureParameterValue(TEXT("Shore"), Sh); IslandMid->SetTextureParameterValue(TEXT("Shore"), Sh); }
	}
	if (!SkyBall)
	{
		SkyBall = NewObject<UStaticMeshComponent>(this, TEXT("SkyBall"));
		SkyBall->SetMobility(EComponentMobility::Movable);
		SkyBall->SetStaticMesh(Ball); SkyBall->SetMaterial(0, SkyMid);
		SkyBall->SetCollisionEnabled(ECollisionEnabled::NoCollision); SkyBall->SetCastShadow(false);
		SkyBall->SetWorldScale3D(FVector(SkyRadiusCm / 50.0));      // 引擎的球半徑 50 公分
		SkyBall->RegisterComponent();
	}
	return true;
}

void AAzrMobileGameMode::ApplyCamera(const FVector& Loc, const FRotator& Rot)
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	APawn* P = PC ? PC->GetPawn() : nullptr;
	if (!P) return;
	P->SetActorLocationAndRotation(Loc, Rot);
	if (SkyBall) SkyBall->SetWorldLocation(Loc);
	if (UCameraComponent* C = CastChecked<AAzrMobilePawn>(P)->Camera)
	{
		const FVector2D S = ViewSize(); C->SetFieldOfView(float(azrm::CameraHFovDeg(S.X / S.Y)));      // 每格重算：展開、摺起、轉向都跟著變
	}
}

void AAzrMobileGameMode::UpdateSky(double Dt)
{
	TimeSec += Dt; WindN += WindN_MS * Dt; WindE += WindE_MS * Dt; FrameNo++;
	if (WeatherT < 1) { WeatherT = FMath::Min(1.0, WeatherT + Dt / WeatherBlendSec); Now = azrm::BlendWeather(From, azrm::kWeathers[WeatherIndex], float(WeatherT)); }
	azrm::SkyInput In; azrm::SunMoonAt(HourNow, In.sun, In.moon);
	In.windNorthM = WindN; In.windEastM = WindE; In.timeSec = TimeSec; In.frame = FrameNo; In.camZ = Drone.z;
	In.steps = Quality == EAzrMobileQuality::Low ? 15 : Quality == EAzrMobileQuality::Mid ? 22 : 32;      // 【提案】
	static IConsoleVariable* Sp = IConsoleManager::Get().FindConsoleVariable(TEXT("r.ScreenPercentage"));
	const FVector2D S = ViewSize(); const double Px = S.X * (Sp && Sp->GetFloat() > 0 ? Sp->GetFloat() / 100.0 : 1.0);
	In.pixRad = 2 * FMath::Tan(FMath::DegreesToRadians(azrm::CameraHFovDeg(S.X / S.Y) / 2)) / Px;
	if (Island) { const FVector4 B = Island->GetShoreBoxCm(); In.shoreX = B.X / 100; In.shoreY = B.Y / 100; In.shoreSize = B.Z / 100; In.shoreOn = B.W > 0.5; }
	azrm::SkyFrame F = azrm::BuildSky(Now, In);
	F.p[11][3] = CVarOut.GetValueOnGameThread();
	const FLinearColor Cam(float(Drone.x), float(Drone.y), float(Drone.z), 0.f);
	static const FName Names[azrm::kSkyVecs] = {TEXT("P0"), TEXT("P1"), TEXT("P2"), TEXT("P3"), TEXT("P4"), TEXT("P5"), TEXT("P6"), TEXT("P7"), TEXT("P8"), TEXT("P9"), TEXT("P10"), TEXT("P11")};
	for (UMaterialInstanceDynamic* M : {SkyMid.Get(), IslandMid.Get()})
	{
		if (!M) continue;
		for (int32 I = 0; I < azrm::kSkyVecs; I++) M->SetVectorParameterValue(Names[I], FLinearColor(F.p[I][0], F.p[I][1], F.p[I][2], F.p[I][3]));
		M->SetVectorParameterValue(TEXT("Cam"), Cam);
	}
}

void AAzrMobileGameMode::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const double Dt = FMath::Min(double(DeltaSeconds), 0.1);
	PhaseSec += DeltaSeconds; PhaseFrame++;
	auto Go = [this](EAzrMobilePhase P) { Phase = P; PhaseFrame = 0; PhaseSec = 0; };
	switch (Phase)
	{
	case EAzrMobilePhase::Download:
		if (Loader->State == FAzrMobileLoader::EState::Done) Go(EAzrMobilePhase::Build);
		else if (Loader->State == FAzrMobileLoader::EState::Failed) Go(EAzrMobilePhase::Failed);
		return;
	case EAzrMobilePhase::Build:
		if (PhaseFrame < 3) return;      // 先讓「正在建立島嶼與天空」畫出來，下一步會停一下
		if (!BuildScene()) { Go(EAzrMobilePhase::Failed); return; }
		PsoTotal = PsoLeft();
		FShaderPipelineCache::SetBatchMode(FShaderPipelineCache::BatchMode::Fast);
		Go(EAzrMobilePhase::Shaders);
		return;
	case EAzrMobilePhase::Shaders:
	{
		// 讀取畫面蓋在上面，後面真的把每種材質先畫幾格（天空、海、島都進畫面），驅動程式的編譯在這裡做完
		PsoTotal = FMath::Max(PsoTotal, PsoLeft());
		UpdateSky(Dt);
		const double A = Drone.heading + (PhaseFrame % 4) * UE_DOUBLE_HALF_PI;
		ApplyCamera(FVector(Drone.x, Drone.y, Drone.z) * 100.0, FRotator(PhaseFrame % 3 == 0 ? 25.0 : PhaseFrame % 3 == 1 ? -5.0 : -35.0, FMath::RadiansToDegrees(A), 0));
		if (PsoLeft() == 0 && PhaseFrame >= WarmFrames) { FShaderPipelineCache::SetBatchMode(FShaderPipelineCache::BatchMode::Background); StartFlying(); }
		return;
	}
	case EAzrMobilePhase::Failed: return;
	case EAzrMobilePhase::Fly: break;
	}
	if (bTimeFlow) HourNow = FMath::Fmod(HourNow + Dt * TimeFlowHoursPerSec, 24.0);
	azrw::DroneInput In;
	In.padLX = Stick.x; In.padLY = Stick.y; In.kE = bUp ? 1 : 0; In.kQ = bDown ? 1 : 0;
	const double K = LookRadPerUnit / 0.0023;      // DroneStep 裡每單位 0.0023 弧度
	// 手指往哪拖，鏡頭就往哪轉（一般手機遊戲的習慣）【提案】
	In.mouseDX = LookDX * K; In.mouseDY = LookDY * K; LookDX = LookDY = 0;
	const double Floor = Island ? FMath::Max(0.0, double(Island->GroundHeightAt(FVector(Drone.x, Drone.y, 0) * 100.0)) / 100.0) : 0.0;
	azrw::DroneStep(Drone, In, Dt, Floor);
	ApplyCamera(FVector(Drone.x, Drone.y, Drone.z) * 100.0, FRotator(FMath::RadiansToDegrees(Drone.pitch), FMath::RadiansToDegrees(Drone.heading), 0));
	UpdateSky(Dt);
}

void AAzrMobileGameMode::StartFlying()
{
	Phase = EAzrMobilePhase::Fly; PhaseFrame = 0; PhaseSec = 0;
	UE_LOG(LogAzrMobile, Log, TEXT("開始飛行；島：%s"), Island ? *Island->BuildReport : TEXT("無"));
}

FVector2D AAzrMobileGameMode::ViewSize() const
{
	FVector2D S(0, 0); if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->GetViewportSize(S);
	return S.X > 1 && S.Y > 1 ? S : FVector2D(1920, 1080);      // 換螢幕的瞬間可能是 0
}

void AAzrMobileGameMode::SaveState() const
{
	if (Phase != EAzrMobilePhase::Fly) return;
	const TCHAR* Sec = TEXT("AzrMobileState");
	auto Put = [Sec](const TCHAR* K, double V) { GConfig->SetString(Sec, K, *FString::Printf(TEXT("%.6f"), V), GGameUserSettingsIni); };
	Put(TEXT("When"), double(FDateTime::UtcNow().ToUnixTimestamp())); Put(TEXT("X"), Drone.x); Put(TEXT("Y"), Drone.y); Put(TEXT("Z"), Drone.z); Put(TEXT("Heading"), Drone.heading); Put(TEXT("Pitch"), Drone.pitch);
	Put(TEXT("Step"), Drone.step); Put(TEXT("Hour"), HourNow); Put(TEXT("Flow"), bTimeFlow ? 1 : 0); Put(TEXT("Weather"), WeatherIndex); Put(TEXT("Quality"), double(Quality));
	GConfig->Flush(false, GGameUserSettingsIni);
}

void AAzrMobileGameMode::LoadState()
{
	auto Get = [](const TCHAR* K, double Lo, double Hi, double& Out) { FString S; if (!GConfig->GetString(TEXT("AzrMobileState"), K, S, GGameUserSettingsIni)) return false; const double V = FCString::Atod(*S); if (!(V >= Lo && V <= Hi)) return false; Out = V; return true; };
	double When = 0, V = 0; const double T = double(FDateTime::UtcNow().ToUnixTimestamp());
	if (Get(TEXT("Quality"), 0, int32(EAzrMobileQuality::Count) - 1, V)) Quality = EAzrMobileQuality(int32(V));      // 畫質一直記住
	if (!Get(TEXT("When"), T - 600, T + 1, When)) return;
	double X, Y, Z, H, P;
	if (Get(TEXT("X"), -1e7, 1e7, X) && Get(TEXT("Y"), -1e7, 1e7, Y) && Get(TEXT("Z"), 0, azrw::kDroneMaxAltM, Z) && Get(TEXT("Heading"), -7, 7, H) && Get(TEXT("Pitch"), -1.6, 1.6, P)) { Drone.x = X; Drone.y = Y; Drone.z = Z; Drone.heading = H; Drone.pitch = P; }
	if (Get(TEXT("Step"), 0, azrw::kSpeedStepCount - 1, V)) Drone.step = int32(V);
	if (Get(TEXT("Hour"), 0, 24, V)) HourNow = V;
	if (Get(TEXT("Flow"), 0, 1, V)) bTimeFlow = V > 0.5;
	if (Get(TEXT("Weather"), 0, azrm::kWeatherCount - 1, V)) { WeatherIndex = int32(V); From = Now = azrm::kWeathers[WeatherIndex]; }
}

void AAzrMobileGameMode::NextSpeed() { Drone.step = (Drone.step + 1) % azrw::kSpeedStepCount; }

void AAzrMobileGameMode::SetWeather(int32 I)
{
	if (I == WeatherIndex || I < 0 || I >= azrm::kWeatherCount) return;
	From = Now; WeatherIndex = I; WeatherT = 0;
}

void AAzrMobileGameMode::SetQuality(EAzrMobileQuality Q)
{
	Quality = Q;
	SetCVar(TEXT("r.ScreenPercentage"), Q == EAzrMobileQuality::Low ? 40.f : Q == EAzrMobileQuality::Mid ? 55.f : 80.f);      // 介面不受影響【提案】
}

FText AAzrMobileGameMode::PhaseTitle() const
{
	switch (Phase)
	{
	case EAzrMobilePhase::Download: return FText::FromString(TEXT("下載素材"));
	case EAzrMobilePhase::Build: return FText::FromString(TEXT("建立島嶼與天空"));
	case EAzrMobilePhase::Shaders: return FText::FromString(TEXT("編譯著色器"));
	case EAzrMobilePhase::Failed: return FText::FromString(TEXT("還不能開始"));
	default: return FText::GetEmpty();
	}
}

FText AAzrMobileGameMode::PhaseDetail() const
{
	switch (Phase)
	{
	case EAzrMobilePhase::Download:
		if (!Loader || Loader->TotalBytes <= 0) return FText::FromString(TEXT("正在讀取清單"));
		return FText::FromString(FString::Printf(TEXT("%.1f / %.1f MB"), Loader->ProgressBytes() / 1e6, Loader->TotalBytes / 1e6));
	case EAzrMobilePhase::Build: return FText::FromString(TEXT("畫面會停一下，請稍候"));
	case EAzrMobilePhase::Shaders:
	{
		const int32 Left = PsoLeft();
		return FText::FromString(Left > 0 ? FString::Printf(TEXT("%d / %d"), PsoTotal - Left, PsoTotal) : FString::Printf(TEXT("試畫 %d / %d"), FMath::Min(PhaseFrame, WarmFrames), WarmFrames));
	}
	case EAzrMobilePhase::Failed: return FText::FromString(!BuildError.IsEmpty() ? BuildError : Loader ? Loader->Error : FString());
	default: return FText::GetEmpty();
	}
}

float AAzrMobileGameMode::PhaseProgress() const
{
	if (Phase == EAzrMobilePhase::Download) return Loader && Loader->TotalBytes > 0 ? float(double(Loader->ProgressBytes()) / double(Loader->TotalBytes)) : -1.f;
	if (Phase == EAzrMobilePhase::Shaders)
	{
		const int32 Left = PsoLeft();
		return Left > 0 ? float(PsoTotal - Left) / float(FMath::Max(PsoTotal, 1)) : FMath::Min(1.f, float(PhaseFrame) / float(WarmFrames));
	}
	return -1.f;
}

FText AAzrMobileGameMode::StatusText(bool bStacked) const
{
	const double V = FMath::Sqrt(Drone.vx * Drone.vx + Drone.vy * Drone.vy + Drone.vz * Drone.vz);
	const FString Ft = FText::AsNumber(int32(Drone.z / 0.3048)).ToString(), M = FText::AsNumber(int32(Drone.z)).ToString();
	return FText::FromString(bStacked ? FString::Printf(TEXT("%s ft\n%s 公尺\n%.0f km/h"), *Ft, *M, V * 3.6) : FString::Printf(TEXT("%s ft（%s 公尺）　%.0f km/h"), *Ft, *M, V * 3.6));
}
