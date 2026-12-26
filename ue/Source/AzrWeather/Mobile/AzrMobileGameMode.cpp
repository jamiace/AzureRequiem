// 見 AzrMobileGameMode.h。未實測（雲端沒有 UE）。
#include "AzrMobileGameMode.h"

#include "AzrMobileLoader.h"
#include "AzrMobileSelfTest.h"
#include "SAzrMobileHud.h"
#include "AzrWeatherDirector.h"
#include "Core/AzrSkyTable.h"
#include "Camera/CameraComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/VolumeTexture.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "GameFramework/GameUserSettings.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "Ground/AzrIslandActor.h"
#include "HAL/IConsoleManager.h"
#include "HAL/PlatformApplicationMisc.h"
#include "HAL/PlatformMisc.h"
#include "HAL/PlatformTime.h"
#include "InputCoreTypes.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/CommandLine.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/CoreDelegates.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "PipelineStateCache.h"
#include "RHI.h"
#include "RHIGlobals.h"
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
	constexpr double FullWeatherBlendSec = 8.0;                   // 電腦版畫面換天氣花幾秒（電腦上預設 120 秒，手機上等太久）【提案】
	constexpr double PadHoursPerSec = 1.5, HintSec = 4.0;          // 電腦版：十字鍵左右按住，一秒走幾小時；提示字留幾秒【提案】
	constexpr int32 PakOrder = 100;
	constexpr int32 WarmFrames = 24;                              // 讀取畫面後面先畫幾格：朝天空、海面、島各看一輪

	TAutoConsoleVariable<float> CVarOut(TEXT("azr.MobileOutScale"), 1.0f, TEXT("手機版：輸出亮度倍率（抵銷引擎曝光的常數，正常＝1）"));

	// 電腦版選單的「天空樣式」：編號、時刻、時間可以離開多久（小時）【提案】。時刻＝拍照單 tools/ue/r44_shots.json 那一張的；名稱用天空表的。
	//   只放整合組實拍審過的；沒過的 21、22、23、28、29、30、32 不放（2026-12-25）
	struct FSkyChoice { int32 Id; double Hour, Range; };
	constexpr FSkyChoice Skies[] = {{0, 0, 24}, {27, 16.5, 2.5}, {31, 18.323, 0.3}, {24, 17.85, 0.4}, {25, 17.9, 0.4}, {14, 17.96, 0.4}, {13, 17.84, 0.4}, {26, 17.96, 0.4}};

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
}

void AAzrMobilePawn::UseMaterialColours()
{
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

void AAzrMobileGameMode::InitGame(const FString& MapName, const FString& Options, FString& ErrorMessage)
{
	if (FParse::Param(FCommandLine::Get(), TEXT("AzrMobileSimple"))) bDesktopLook = false;
	bPc = PLATFORM_DESKTOP && !FParse::Param(FCommandLine::Get(), TEXT("AzrTouch"));
	bFull = bDesktopLook && UGameplayStatics::HasOption(Options, TEXT("AzrFull"));
	Super::InitGame(MapName, Options, ErrorMessage);
}

void AAzrMobileGameMode::StartPlay()
{
	if (bPc)
	{
		// 打包版：島的高度圖放在遊戲資料夾裡（tools/ue/pc/package.ps1 放的）；開發時沒有這個檔，照原本的 D 槽路徑
		const FString F = FPaths::ConvertRelativePathToFull(FPaths::ProjectContentDir() / TEXT("AzrWeather/Ground/islands.bin"));
		if (FPaths::FileExists(F)) if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(TEXT("azr.IslandFile"))) C->Set(*F, ECVF_SetByGameSetting);
	}
	// 和電腦版的遊戲模式同樣的順序：導演先在，其他東西開始時才找得到
	if (bFull) Director = AAzrWeatherDirector::FindOrSpawn(GetWorld());
	Super::StartPlay();
	if (bFull && Director)
	{
		Director->InitSkyVariation(false);
		if (!bPc) Director->SetParam(azrw::P::WeatherSkyAuto, 1);      // 照時刻換成導演看過的白天、日落天空【提案：電腦版預設還是關】
		Director->SetParam(azrw::P::WeatherTransitionSec, FullWeatherBlendSec);
		Director->SetParam(azrw::P::TimeRate, 0);      // 時間由介面的滑桿決定
	}
	FPlatformApplicationMisc::ControlScreensaver(FPlatformApplicationMisc::EScreenSaverAction::Disable);
	if (APlayerController* PC = GetWorld()->GetFirstPlayerController())
	{
		PC->ActivateTouchInterface(nullptr);      // 不要引擎內建的兩個虛擬搖桿
		PC->bShowMouseCursor = true;
		if (bPc) SetMenu(true); else PC->SetInputMode(FInputModeUIOnly());
	}
	if (!bDesktopLook) if (APlayerController* PC = GetWorld()->GetFirstPlayerController()) if (AAzrMobilePawn* P = Cast<AAzrMobilePawn>(PC->GetPawn())) P->UseMaterialColours();
	if (bDesktopLook)
	{
		WeatherIndex = int32(azrw::EWeather::Clear); Quality = EAzrMobileQuality::High;
		// 引擎的 Android 設定檔會把各項品質降到「高」以下；這裡調回和電腦版一樣的「最高」（3）
		for (const TCHAR* G : {TEXT("sg.ViewDistanceQuality"), TEXT("sg.AntiAliasingQuality"), TEXT("sg.ShadowQuality"), TEXT("sg.GlobalIlluminationQuality"), TEXT("sg.ReflectionQuality"), TEXT("sg.PostProcessQuality"), TEXT("sg.TextureQuality"), TEXT("sg.EffectsQuality"), TEXT("sg.FoliageQuality"), TEXT("sg.ShadingQuality")}) SetCVar(G, 3.f);
	}
	GAreScreenMessagesEnabled = false;      // 開發版會把引擎的除錯字疊在畫面上，和介面重疊；記錄檔照樣有
	SAssignNew(Hud, SAzrMobileHud).Game(this);
	if (UGameViewportClient* V = GetWorld()->GetGameViewport()) V->AddViewportWidgetContent(Hud.ToSharedRef(), 10);
	LoadState();
	SetQuality(Quality);
	BackgroundHandle = FCoreDelegates::ApplicationWillEnterBackgroundDelegate.AddUObject(this, &AAzrMobileGameMode::SaveState);
	FParse::Value(FCommandLine::Get(), TEXT("AzrMobileUrl="), AssetBaseUrl);
	if (bFull)
	{
		UpdateDirector(true);
		PsoTotal = PsoLeft(); FShaderPipelineCache::SetBatchMode(FShaderPipelineCache::BatchMode::Fast);
		Phase = EAzrMobilePhase::Shaders; PhaseFrame = 0; PhaseSec = 0;
		return;
	}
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
	if (!Loader) return;
	FString Local; FParse::Value(FCommandLine::Get(), TEXT("AzrMobileLocal="), Local);
	BuildError.Reset(); Phase = EAzrMobilePhase::Download; PhaseFrame = 0; PhaseSec = 0;
	Loader->Start(AssetBaseUrl, Local);
}

bool AAzrMobileGameMode::DesktopRendererOn(FString& Why) const
{
	if (GMaxRHIFeatureLevel >= ERHIFeatureLevel::SM5) return true;
	Why = FString::Printf(TEXT("電腦版的畫面系統沒有在這支手機上開起來，所以先停在這裡（沒有改用簡化的畫面）。\n請把這幾行截圖給我：\n%s\n%s\n%s"), *GRHIAdapterName, *GRHIAdapterUserDriverVersion, *LexToString(GMaxRHIShaderPlatform));
	return false;
}

void AAzrMobileGameMode::EnterFlyMap()
{
	auto Stop = [this](const FString& Why) { BuildError = Why; Phase = EAzrMobilePhase::Failed; UE_LOG(LogAzrMobile, Error, TEXT("%s"), *Why); };
	FString Why; if (!DesktopRendererOn(Why)) { Stop(Why); return; }
	static TSet<FString> Mounted;      // 換地圖不會卸載；再試一次時不要重複掛
	for (const FString& P : Loader->Paks())
	{
		if (Mounted.Contains(P)) continue;
		if (!FCoreDelegates::MountPak.IsBound() || !FCoreDelegates::MountPak.Execute(P, PakOrder)) { Stop(TEXT("下載的內容打不開：") + FPaths::GetCleanFilename(P)); return; }
		Mounted.Add(P);
	}
	if (!FPackageName::DoesPackageExist(FlyMap)) { Stop(TEXT("下載的內容裡沒有飛行的地圖，請重新安裝最新版。")); return; }
	auto Set = [this](const TCHAR* Var, const char* File) { const FString P = Loader->PathOf(File); if (!P.IsEmpty()) if (IConsoleVariable* C = IConsoleManager::Get().FindConsoleVariable(Var)) C->Set(*P, ECVF_SetByGameSetting); };
	Set(TEXT("azr.IslandFile"), "islands.bin"); Set(TEXT("azr.RockHeightFile"), "rock_height.bin");
	UGameplayStatics::OpenLevel(this, FName(*FlyMap), true, FString::Printf(TEXT("game=%s?AzrFull"), *GetClass()->GetPathName()));
}

void AAzrMobileGameMode::UpdateDirector(bool bForce)
{
	if (!Director) return;
	if (bForce || SentHour != HourNow) { Director->SetParam(azrw::P::TimeHour, HourNow); SentHour = HourNow; }
	if (bForce || SentWeather != WeatherIndex) { Director->SetWeatherType(WeatherIndex, bForce); SentWeather = WeatherIndex;
		if (bPc) return;      // 電腦版：天空全照遊戲自己的天空表，這裡只給時間和天氣，不覆蓋任何雲的參數
		// 遠方的雲鋪到海平線：天空那邊拍圖用的值，不是總表預設。換天氣會把前兩項重設，所以每次換完都要再給一次
		Director->SetParam(azrw::P::CloudRealKitRound, 1); Director->SetParam(azrw::P::CloudRealKitFar, 1);
		// 190 km 是配晴天那套元件雲的；其他天氣用電腦版的原值
		Director->SetParam(azrw::P::CloudTracingMaxKm, WeatherIndex == int32(azrw::EWeather::Clear) ? 190.0 : azrw::GameDefaults()[azrw::P::CloudTracingMaxKm]);
	}
	if (bPc)
	{
		if (SkyIndex > 0 && (WeatherIndex != int32(azrw::EWeather::Clear) || FMath::Abs(HourNow - Skies[SkyIndex].Hour) > Skies[SkyIndex].Range)) { SkyIndex = 0; Director->SetParam(azrw::P::WeatherSkyPick, 0); }
		return;
	}
	// 太陽低的時候圓盤亮度降到 0.25，雲才遮得住；高過 12° 是原樣，中間漸變。中段遠雲只在白天加【提案：0.25 是天空那邊給的，角度是這裡訂的】
	const double K = FMath::SmoothStep(6.0, 12.0, Director->GetSun().elevationDeg);
	auto Follow = [this, bForce](azrw::P Param, double V) { if (bForce || FMath::Abs(V - Director->Target()[Param]) > 0.004) Director->SetParam(Param, V); };
	Follow(azrw::P::SunDiskBrightness, FMath::Lerp(0.25, 1.0, K)); Follow(azrw::P::CloudRealKitFarMid, K);
}

double AAzrMobileGameMode::FloorBelow() const
{
	if (Island) return FMath::Max(0.0, double(Island->GroundHeightAt(FVector(Drone.x, Drone.y, 0) * 100.0)) / 100.0);
	if (!bFull) return 0.0;
	// 和電腦版空拍機同樣的做法：往下打一條線，沒打到就是海面
	const FVector P(Drone.x * 100.0, Drone.y * 100.0, Drone.z * 100.0 + 100.0); FHitResult Hit;
	return GetWorld()->LineTraceSingleByChannel(Hit, P, P - FVector(0, 0, 500000.0), ECC_WorldStatic) ? FMath::Max(0.0, Hit.ImpactPoint.Z / 100.0) : 0.0;
}

// 電腦版先不放「霧」（排在最後一種）：實拍沒過關，修好再改回 Count（2026-12-25）
static_assert(int32(azrw::EWeather::Fog) + 1 == int32(azrw::EWeather::Count));
int32 AAzrMobileGameMode::WeatherCount() const { return !bDesktopLook ? azrm::kWeatherCount : bPc ? int32(azrw::EWeather::Fog) : int32(azrw::EWeather::Count); }
FString AAzrMobileGameMode::WeatherLabel(int32 I) const { return UTF8_TO_TCHAR(bDesktopLook ? azrw::WeatherLabel(I) : azrm::kWeathers[I].label); }

FString AAzrMobileGameMode::QualityLabel() const
{
	if (!bDesktopLook) { static const TCHAR* N[] = {TEXT("畫質 低"), TEXT("畫質 中"), TEXT("畫質 高")}; return N[int32(Quality)]; }
	// 電腦版畫面：雲、光、海的算法不變，只有解析度給人自己選，預設就是 100%，不會自動往下調
	static const TCHAR* N[] = {TEXT("解析度 50%"), TEXT("解析度 75%"), TEXT("解析度 100%")}; return N[int32(Quality)];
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
		const FVector2D S = ViewSize(); C->SetFieldOfView(float(TestVFovDeg > 0 ? azrw::HorizontalFovDeg(TestVFovDeg, S.X / S.Y) : azrm::CameraHFovDeg(S.X / S.Y)));      // 每格重算：展開、摺起、轉向都跟著變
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
		if (PhaseFrame < 3) return;
		if (bDesktopLook) { EnterFlyMap(); return; }
		// 先讓「正在建立島嶼與天空」畫出來，下一步會停一下
		if (!BuildScene()) { Go(EAzrMobilePhase::Failed); return; }
		PsoTotal = PsoLeft();
		FShaderPipelineCache::SetBatchMode(FShaderPipelineCache::BatchMode::Fast);
		Go(EAzrMobilePhase::Shaders);
		return;
	case EAzrMobilePhase::Shaders:
	{
		// 讀取畫面蓋在上面，後面真的把每種材質先畫幾格（天空、海、島都進畫面），驅動程式的編譯在這裡做完
		PsoTotal = FMath::Max(PsoTotal, PsoLeft());
		if (bFull) UpdateDirector(false); else UpdateSky(Dt);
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
	if (bPc) ReadKeys(In, Dt);
	azrw::DroneStep(Drone, In, Dt, FloorBelow());
	ApplyCamera(FVector(Drone.x, Drone.y, Drone.z) * 100.0, FRotator(FMath::RadiansToDegrees(Drone.pitch), FMath::RadiansToDegrees(Drone.heading), 0));
	FrameMs += (double(DeltaSeconds) * 1000.0 - FrameMs) * FMath::Min(1.0, double(DeltaSeconds) * 2.0);
	if (bFull) UpdateDirector(false); else UpdateSky(Dt);
}

void AAzrMobileGameMode::StartFlying()
{
	Phase = EAzrMobilePhase::Fly; PhaseFrame = 0; PhaseSec = 0;
	UE_LOG(LogAzrMobile, Log, TEXT("開始飛行；島：%s"), Island ? *Island->BuildReport : TEXT("無"));
	if (bPc) SetMenu(true);
	AzrMobileSelfTestStart(this);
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
	if (bPc) return;      // 電腦版每次都從同一個起點開始；只有手機展開、摺起被系統關掉才需要接著飛
	if (!Get(TEXT("When"), T - 600, T + 1, When)) return;
	double X, Y, Z, H, P;
	if (Get(TEXT("X"), -1e7, 1e7, X) && Get(TEXT("Y"), -1e7, 1e7, Y) && Get(TEXT("Z"), 0, azrw::kDroneMaxAltM, Z) && Get(TEXT("Heading"), -7, 7, H) && Get(TEXT("Pitch"), -1.6, 1.6, P)) { Drone.x = X; Drone.y = Y; Drone.z = Z; Drone.heading = H; Drone.pitch = P; }
	if (Get(TEXT("Step"), 0, azrw::kSpeedStepCount - 1, V)) Drone.step = int32(V);
	if (Get(TEXT("Hour"), 0, 24, V)) HourNow = V;
	if (Get(TEXT("Flow"), 0, 1, V)) bTimeFlow = V > 0.5;
	if (Get(TEXT("Weather"), 0, WeatherCount() - 1, V)) { WeatherIndex = int32(V); if (!bDesktopLook) From = Now = azrm::kWeathers[WeatherIndex]; }
}

void AAzrMobileGameMode::SetMenu(bool bOn)
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController(); if (!PC) return;
	bMenu = bOn; PC->bShowMouseCursor = bOn; LookDX = LookDY = 0;
	if (bOn)
	{
		FInputModeGameAndUI M; M.SetHideCursorDuringCapture(false); M.SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock); PC->SetInputMode(M);
	}
	else { PC->SetInputMode(FInputModeGameOnly()); HintUntil = FPlatformTime::Seconds() + HintSec; }
	FSlateApplication::Get().SetAllUserFocusToGameViewport();      // 鍵盤一直歸飛行用，不會停在按鈕上
}

void AAzrMobileGameMode::ReadKeys(azrw::DroneInput& In, double Dt)
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController(); if (!PC) return;
	auto Down = [PC](const FKey& K) { return PC->IsInputKeyDown(K); };
	auto Hit = [PC](const FKey& K) { return PC->WasInputKeyJustPressed(K); };
	auto Axis = [PC](const FKey& K) { return double(PC->GetInputAnalogKeyState(K)); };
	// 按鍵和天氣系統的空拍機（AzrDronePawn）相同
	In.kW = Down(EKeys::W); In.kS = Down(EKeys::S); In.kA = Down(EKeys::A); In.kD = Down(EKeys::D); In.kE = Down(EKeys::E); In.kQ = Down(EKeys::Q);
	In.kLeft = Down(EKeys::Left); In.kRight = Down(EKeys::Right); In.kUp = Down(EKeys::Up); In.kDown = Down(EKeys::Down);
	In.kShift = Down(EKeys::LeftShift) || Down(EKeys::RightShift); In.kV = Down(EKeys::V);
	In.padLX = Axis(EKeys::Gamepad_LeftX); In.padLY = Axis(EKeys::Gamepad_LeftY); In.padRX = Axis(EKeys::Gamepad_RightX); In.padRY = Axis(EKeys::Gamepad_RightY);
	In.padLT = Axis(EKeys::Gamepad_LeftTriggerAxis); In.padRT = Axis(EKeys::Gamepad_RightTriggerAxis);
	In.padLB = Down(EKeys::Gamepad_LeftShoulder); In.padRB = Down(EKeys::Gamepad_RightShoulder); In.padL3 = Down(EKeys::Gamepad_LeftThumbstick); In.padSpeed = Down(EKeys::Gamepad_Special_Left);
	if (!bMenu)
	{
		float X = 0, Y = 0; PC->GetInputMouseDelta(X, Y);
		In.mouseDX += X; In.mouseDY -= Y;      // UE 的滑鼠往上為正
	}
	const FKey Digits[azrw::kBookmarkCount] = {EKeys::One, EKeys::Two, EKeys::Three, EKeys::Four, EKeys::Five, EKeys::Six};
	for (int32 I = 0; I < azrw::kBookmarkCount; I++) if (Hit(Digits[I])) azrw::ApplyBookmark(Drone, I);
	// 手把的十字鍵：左右＝時間、上下＝天氣，不用打開選單
	if (const double T = double(Down(EKeys::Gamepad_DPad_Right)) - double(Down(EKeys::Gamepad_DPad_Left)); T != 0) { HourNow = FMath::Fmod(HourNow + T * Dt * PadHoursPerSec + 24.0, 24.0); HintUntil = FPlatformTime::Seconds() + HintSec; }
	if (const int32 W = int32(Hit(EKeys::Gamepad_DPad_Down)) - int32(Hit(EKeys::Gamepad_DPad_Up)); W != 0) { SetWeather((WeatherIndex + W + WeatherCount()) % WeatherCount()); HintUntil = FPlatformTime::Seconds() + HintSec; }
	if (Hit(EKeys::Tab) || Hit(EKeys::Gamepad_Special_Right)) SetMenu(!bMenu);
	else if (Hit(EKeys::Escape) && !bMenu) SetMenu(true);
	if (Hit(EKeys::F11)) ToggleFullscreen();
}

int32 AAzrMobileGameMode::SkyCount() const { return bPc ? int32(UE_ARRAY_COUNT(Skies)) : 0; }
FString AAzrMobileGameMode::SkyLabel(int32 I) const
{
	if (Skies[I].Id == 0) return TEXT("自動");
	for (const azrw::SkyEntry& E : azrw::SkyTable()) if (E.id == Skies[I].Id) return UTF8_TO_TCHAR(E.label);
	return FString();      // 天空表沒有這個編號：介面不放這顆
}
bool AAzrMobileGameMode::SkyIsOn(int32 I) const { return WeatherIndex == int32(azrw::EWeather::Clear) && SkyIndex == I; }

void AAzrMobileGameMode::PickSky(int32 I)
{
	if (!Director || I < 0 || I >= SkyCount() || SkyIsOn(I)) return;
	const bool bWasClear = WeatherIndex == int32(azrw::EWeather::Clear);
	SkyIndex = I; WeatherIndex = int32(azrw::EWeather::Clear); if (I > 0) HourNow = Skies[I].Hour;
	UpdateDirector(false);
	Director->SetParam(azrw::P::WeatherSkyPick, Skies[I].Id);
	if (bWasClear) Director->SetAllParams(Director->Target(), true);      // 晴天換晴天：直接到位（天空自己過渡至少要半分鐘，按了像沒反應）；從陰雨換回來走天氣的過渡
}

void AAzrMobileGameMode::ToggleFullscreen()
{
	UGameUserSettings* S = GEngine ? GEngine->GetGameUserSettings() : nullptr; if (!S) return;
	const bool bWindow = S->GetFullscreenMode() != EWindowMode::Windowed; const FIntPoint D = S->GetDesktopResolution();
	S->SetFullscreenMode(bWindow ? EWindowMode::Windowed : EWindowMode::WindowedFullscreen);
	S->SetScreenResolution(bWindow ? D * 2 / 3 : D);      // 視窗＝桌面的三分之二【提案】
	S->ApplyResolutionSettings(false); S->SaveSettings();
}

void AAzrMobileGameMode::ExitGame() { SaveState(); FPlatformMisc::RequestExit(false); }

FText AAzrMobileGameMode::HintText() const
{
	if (!bPc || bMenu || Phase != EAzrMobilePhase::Fly || FPlatformTime::Seconds() > HintUntil) return FText::GetEmpty();
	return FText::FromString(FString::Printf(TEXT("%s　%s　　Tab（手把 Start）開選單"), UTF8_TO_TCHAR(azrm::HourText(HourNow).c_str()), *WeatherLabel(WeatherIndex)));
}

void AAzrMobileGameMode::NextSpeed() { Drone.step = (Drone.step + 1) % azrw::kSpeedStepCount; }

void AAzrMobileGameMode::SetWeather(int32 I)
{
	if (I == WeatherIndex || I < 0 || I >= WeatherCount()) return;
	if (bDesktopLook) { WeatherIndex = I; return; }
	From = Now; WeatherIndex = I; WeatherT = 0;
}

void AAzrMobileGameMode::SetQuality(EAzrMobileQuality Q)
{
	Quality = Q;
	if (bDesktopLook) { SetCVar(TEXT("r.ScreenPercentage"), Q == EAzrMobileQuality::Low ? 50.f : Q == EAzrMobileQuality::Mid ? 75.f : 100.f); return; }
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
	const FString Fps = !bPc && bDesktopLook && FrameMs > 0 ? FString::Printf(TEXT("%.0f 張/秒"), 1000.0 / FrameMs) : FString();
	return FText::FromString(bStacked ? FString::Printf(TEXT("%s ft\n%s 公尺\n%.0f km/h\n%s"), *Ft, *M, V * 3.6, *Fps) : FString::Printf(TEXT("%s ft（%s 公尺）　%.0f km/h　%s"), *Ft, *M, V * 3.6, *Fps));
}
