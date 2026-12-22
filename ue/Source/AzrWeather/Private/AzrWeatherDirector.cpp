// AAzrWeatherDirector 實作（UE 端；純邏輯都在 Core/，這裡只把值套到 UE 元件）
#include "AzrWeatherDirector.h"

#include "AzrWeatherParamNames.h"
#include "Components/DirectionalLightComponent.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/SkyLightComponent.h"
#include "Components/VolumetricCloudComponent.h"
#include "Camera/PlayerCameraManager.h"
#include "Kismet/GameplayStatics.h"
#include "Core/AzrJsonLite.h"
#include "Core/AzrWeatherMpc.h"
#include "Engine/DirectionalLight.h"
#include "Engine/ExponentialHeightFog.h"
#include "Engine/PostProcessVolume.h"
#include "Engine/SkyLight.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "HAL/FileManager.h"
#include "Materials/MaterialInterface.h"
#include "Materials/MaterialParameterCollection.h"
#include "Materials/MaterialParameterCollectionInstance.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrWeather, Log, All);

using azrw::P;

namespace
{
FString Utf8ToFString(const std::string& S) { return FString(UTF8_TO_TCHAR(S.c_str())); }
std::string FStringToUtf8(const FString& S)
{
	FTCHARToUTF8 Conv(*S);
	return std::string(Conv.Get(), Conv.Length());
}
float F(double V) { return static_cast<float>(V); }
const FName TagSun(TEXT("AzrSun"));
const FName TagMoon(TEXT("AzrMoon"));
// 向量 MPC 名稱（先建好 FName，不每格查名稱表）
const FName NameSunDirection(AzrMpcName::SunDirection);
const FName NameMoonDirection(AzrMpcName::MoonDirection);
const FName NameCloudWindDirection(AzrMpcName::CloudWindDirection);
const FName NameOceanDeepColor(AzrMpcName::OceanDeepColor);
/** 網頁 aerial → UE AerialPerspectiveViewDistanceScale：網頁 aerialGain＝aerial×0.85，radiance×mix(1, T, g)＋inscatter×g；
 *  UE 是把距離乘 s（T^s、inscatter 約 ×s），兩者在光學深度小時一階相同（1 − gτ ＝ 1 − sτ）→ s＝aerial×0.85【提案，要並排校正】 */
constexpr double kWebAerialToUE = 0.85;
/** 網頁 takram 的地面反照率 0.3（clouds.frag approximateRadianceFromGround）× groundBounceScale（CloudGroundBounce）＝雲底受地面反光的等效反照率 */
constexpr double kWebGroundAlbedo = 0.3;
}  // namespace

AAzrWeatherDirector::AAzrWeatherDirector()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PrePhysics;
	WeatherMPCPath = FSoftObjectPath(TEXT("/Game/AzrWeather/MPC_AzrWeather.MPC_AzrWeather"));
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

AAzrWeatherDirector* AAzrWeatherDirector::Find(const UWorld* World)
{
	if (!World) return nullptr;
	for (TActorIterator<AAzrWeatherDirector> It(const_cast<UWorld*>(World)); It; ++It) return *It;
	return nullptr;
}

AAzrWeatherDirector* AAzrWeatherDirector::FindOrSpawn(UWorld* World)
{
	if (AAzrWeatherDirector* D = Find(World)) return D;
	if (!World) return nullptr;
	FActorSpawnParameters SP;
	SP.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	return World->SpawnActor<AAzrWeatherDirector>(AAzrWeatherDirector::StaticClass(), FTransform::Identity, SP);
}

void AAzrWeatherDirector::BeginPlay()
{
	Super::BeginPlay();
	Slots[0] = azrw::Params();
	Slots[1] = azrw::Params();
	AppliedParams = Slots[0];

	ScalarNames.Reset();
	for (const azrw::MpcEntry& E : azrw::MpcScalars()) ScalarNames.Add(FName(*Utf8ToFString(E.name)));
	LastScalarValues.Init(TNumericLimits<float>::Max(), ScalarNames.Num());

	MPC = Cast<UMaterialParameterCollection>(WeatherMPCPath.TryLoad());
	if (!MPC) UE_LOG(LogAzrWeather, Warning, TEXT("找不到 MPC：%s（雲、海面材質讀不到參數；先跑 ue/Scripts 建資產）"), *WeatherMPCPath.ToString());

	FindOrCreateSceneActors();
	UpdateSunMoon();
	ApplyToScene(true);
	PushMPC();
}

void AAzrWeatherDirector::FindOrCreateSceneActors()
{
	UWorld* W = GetWorld();
	FActorSpawnParameters SP;
	SP.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;

	// 大氣
	for (TActorIterator<ASkyAtmosphere> It(W); It && !SkyComp; ++It) SkyComp = It->FindComponentByClass<USkyAtmosphereComponent>();
	if (!SkyComp)
	{
		ASkyAtmosphere* A = W->SpawnActor<ASkyAtmosphere>(ASkyAtmosphere::StaticClass(), FTransform::Identity, SP);
		if (A) SkyComp = A->FindComponentByClass<USkyAtmosphereComponent>();
	}
	if (SkyComp)
	{
		// 星球中心放在元件位置；元件每格移到鏡頭正下方 R（UpdatePlanetUnderCamera）。預設模式「星球頂端在世界原點」會讓遠離原點時球殼偏掉
		if (SkyComp->GetMobility() != EComponentMobility::Movable) SkyComp->SetMobility(EComponentMobility::Movable);
		if (SkyComp->TransformMode != ESkyAtmosphereTransformMode::PlanetCenterAtComponentTransform)
		{
			SkyComp->TransformMode = ESkyAtmosphereTransformMode::PlanetCenterAtComponentTransform;      // 沒有設定函式（Cesium 也是直接改）；未實測
			SkyComp->MarkRenderStateDirty();
		}
	}

	// 太陽、月亮：先找標籤，再找沒標籤的
	TArray<ADirectionalLight*> Untagged;
	for (TActorIterator<ADirectionalLight> It(W); It; ++It)
	{
		UDirectionalLightComponent* C = Cast<UDirectionalLightComponent>(It->GetLightComponent());
		if (!C) continue;
		if (It->ActorHasTag(TagSun) && !SunLight) SunLight = C;
		else if (It->ActorHasTag(TagMoon) && !MoonLight) MoonLight = C;
		else Untagged.Add(*It);
	}
	auto TakeOrSpawn = [&](TObjectPtr<UDirectionalLightComponent>& Out, const FName& Tag)
	{
		if (Out) return;
		if (Untagged.Num() > 0)
		{
			Out = Cast<UDirectionalLightComponent>(Untagged[0]->GetLightComponent());
			Untagged.RemoveAt(0);
			return;
		}
		ADirectionalLight* L = W->SpawnActorDeferred<ADirectionalLight>(ADirectionalLight::StaticClass(), FTransform::Identity, nullptr, nullptr,
		                                                               ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
		if (!L) return;
		L->Tags.Add(Tag);
		if (ULightComponent* LC = L->GetLightComponent()) LC->SetMobility(EComponentMobility::Movable);
		L->FinishSpawning(FTransform::Identity);
		Out = Cast<UDirectionalLightComponent>(L->GetLightComponent());
	};
	TakeOrSpawn(SunLight, TagSun);
	TakeOrSpawn(MoonLight, TagMoon);
	if (Untagged.Num() > 0) UE_LOG(LogAzrWeather, Warning, TEXT("關卡裡另外還有 %d 盞平行光沒被天氣系統控制（會跟太陽一起照）"), Untagged.Num());
	for (UDirectionalLightComponent* C : {SunLight.Get(), MoonLight.Get()})
	{
		if (!C) continue;
		if (C->GetMobility() != EComponentMobility::Movable) C->SetMobility(EComponentMobility::Movable);
		C->SetAtmosphereSunLight(true);
		C->SetUseTemperature(true);
		C->SetCastShadows(true);
	}
	if (SunLight) SunLight->SetAtmosphereSunLightIndex(0);
	if (MoonLight) MoonLight->SetAtmosphereSunLightIndex(1);

	// 天光（即時擷取天空＋雲）
	for (TActorIterator<ASkyLight> It(W); It && !SkyLightComp; ++It) SkyLightComp = It->GetLightComponent();
	if (!SkyLightComp)
	{
		ASkyLight* S = W->SpawnActorDeferred<ASkyLight>(ASkyLight::StaticClass(), FTransform::Identity, nullptr, nullptr,
		                                               ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
		if (S)
		{
			if (USkyLightComponent* C = S->GetLightComponent()) C->SetMobility(EComponentMobility::Movable);
			S->FinishSpawning(FTransform::Identity);
			SkyLightComp = S->GetLightComponent();
		}
	}
	if (SkyLightComp)
	{
		if (SkyLightComp->GetMobility() != EComponentMobility::Movable) SkyLightComp->SetMobility(EComponentMobility::Movable);
		SkyLightComp->SetRealTimeCapture(true);
	}

	// 高度霧
	for (TActorIterator<AExponentialHeightFog> It(W); It && !FogComp; ++It) { FogActor = *It; FogComp = It->FindComponentByClass<UExponentialHeightFogComponent>(); }
	if (!FogComp)
	{
		FogActor = W->SpawnActor<AExponentialHeightFog>(AExponentialHeightFog::StaticClass(), FTransform::Identity, SP);
		if (FogActor) FogComp = FogActor->FindComponentByClass<UExponentialHeightFogComponent>();
	}
	if (FogActor && FogActor->GetRootComponent() && FogActor->GetRootComponent()->GetMobility() != EComponentMobility::Movable)
		FogActor->GetRootComponent()->SetMobility(EComponentMobility::Movable);

	// 體積雲
	for (TActorIterator<AVolumetricCloud> It(W); It && !CloudComp; ++It) CloudComp = It->FindComponentByClass<UVolumetricCloudComponent>();
	if (!CloudComp)
	{
		AVolumetricCloud* V = W->SpawnActor<AVolumetricCloud>(AVolumetricCloud::StaticClass(), FTransform::Identity, SP);
		if (V) CloudComp = V->FindComponentByClass<UVolumetricCloudComponent>();
	}
	if (CloudComp && CloudMaterialPath.IsValid())
	{
		if (UMaterialInterface* M = Cast<UMaterialInterface>(CloudMaterialPath.TryLoad())) CloudComp->SetMaterial(M);
		else UE_LOG(LogAzrWeather, Warning, TEXT("找不到雲材質：%s"), *CloudMaterialPath.ToString());
	}
	// 每個取樣點各自算大氣透射（日落時雲塔頂被照紅、雲底已經沒光：網頁每一步都依高度查日光，見 clouds.frag getCloudsSunSkyIrradiance）
	if (CloudComp) CloudComp->SetbUsePerSampleAtmosphericLightTransmittance(true);

	// 後製（無邊界）
	for (TActorIterator<APostProcessVolume> It(W); It && !PostVolume; ++It) if (It->bUnbound) PostVolume = *It;
	if (!PostVolume)
	{
		PostVolume = W->SpawnActor<APostProcessVolume>(APostProcessVolume::StaticClass(), FTransform::Identity, SP);
		if (PostVolume) { PostVolume->bUnbound = true; PostVolume->Priority = 10.f; }
	}
}

void AAzrWeatherDirector::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const double Dt = DeltaSeconds;
	azrw::AdvanceClock(Slots[ActiveSlot], Dt);
	Blender.Tick(Dt);
	AppliedParams = Blender.Applied(Slots[ActiveSlot]);

	if (!bCloudClockFrozen)
	{
		// 演變時鐘以 12,500 s 折回（演變位移 0.4 m/s × 12,500 s＝雜訊週期 5,000 m；折回前後完全相同，float 精度不隨時間變差）
		CloudTimeSec = azrw::WrapPeriod(CloudTimeSec + Dt * AppliedParams[P::CloudEvolution], azrw::kCloudEvolutionPeriodSec);
		// 風從 CloudWindDir 吹來 → 往 CloudWindDir＋180° 吹
		const double To = FMath::DegreesToRadians(AppliedParams[P::CloudWindDir] + 180.0);
		const double Spd = AppliedParams[P::CloudWindKt] * 0.514444;
		const double DX = FMath::Cos(To) * Spd * Dt, DY = FMath::Sin(To) * Spd * Dt;
		// 天氣圖的位移不折回：天氣圖裡有依格子編號算的亂數（雲屬、雲塔），沒有比約 2.8×10¹⁰ m 更短的真週期，任何折回都會跳。
		//   double 累加；寫進 MPC 時是 float（1,000 km 精度 0.06 m、10,000 km 精度 1 m，20 kt 要吹 6 天才到 10,000 km）
		WindOffsetXM += DX;
		WindOffsetYM += DY;
		// 3D 雜訊的位移以真週期 5,000 m 折回（tools/ue/cloud_parity_test 驗證折回前後相同）
		NoiseShiftXM = azrw::WrapPeriod(NoiseShiftXM + DX, azrw::kCloudNoisePeriodM);
		NoiseShiftYM = azrw::WrapPeriod(NoiseShiftYM + DY, azrw::kCloudNoisePeriodM);
	}

	UpdatePlanetUnderCamera();
	UpdateSunMoon();
	ApplyToScene(false);
	PushMPC();
}

double AAzrWeatherDirector::GetPlanetRadiusKm() const
{
	return SkyComp && SkyComp->BottomRadius > 1.f ? double(SkyComp->BottomRadius) : azrw::kDefaultPlanetRadiusKm;
}

void AAzrWeatherDirector::UpdatePlanetUnderCamera()
{
	if (!SkyComp) return;
	const APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	if (!Cam) return;
	// 讀到的是上一格的鏡頭位置：一格內飛 140 m（×1500 速度段）時星球頂端離鏡頭 140 m，高度差 140²/2R ≈ 1.5 mm，看不出來
	const FVector C = Cam->GetCameraLocation();
	const FVector Want(C.X, C.Y, -GetPlanetRadiusKm() * 100000.0);      // km → cm
	if (!SkyComp->GetComponentLocation().Equals(Want, 100.0)) SkyComp->SetWorldLocation(Want);      // 1 m 以內不動（d²/2R＜0.1 µm）
}

void AAzrWeatherDirector::UpdateSunMoon()
{
	const azrw::Params& A = AppliedParams;
	const double Jd = azrw::JulianDayUT(azrw::ToSkyTime(A));
	const azrw::GeoPos G = azrw::ToGeo(A);
	SunState = azrw::SunPosition(Jd, G);
	if (A.B(P::SunManual))
	{
		SunState.azimuthDeg = A[P::SunManualAzimuth];
		SunState.elevationDeg = SunState.elevationGeomDeg = A[P::SunManualElevation];
	}
	MoonState = azrw::MoonPosition(Jd, G);
}

bool AAzrWeatherDirector::Changed(std::initializer_list<P> List) const
{
	if (!bHaveLastApplied) return true;
	for (P Item : List) if (AppliedParams[Item] != LastApplied[Item]) return true;
	return false;
}

void AAzrWeatherDirector::ApplyToScene(bool bForce)
{
	const azrw::Params& A = AppliedParams;
	if (bForce) bHaveLastApplied = false;

	// ---- 太陽（每格：方向會跟時間走）
	if (SunLight)
	{
		double Pitch, Yaw;
		azrw::LightRotationFromAzEl(SunState.azimuthDeg, SunState.elevationDeg, Pitch, Yaw);
		// 方向一樣就不呼叫（時間流速 0 時不讓虛擬陰影貼圖的快取每格失效）
		const FRotator R(Pitch, Yaw, 0.0);
		if (bForce || R != LastSunRot) { SunLight->SetWorldRotation(R); LastSunRot = R; }
		// 太陽在地平線下 10° 以下關燈（大氣透射本來就是 0，只省掉陰影計算）【提案】
		const bool bVisible = SunState.elevationDeg > -10.0;
		if (SunLight->IsVisible() != bVisible) SunLight->SetVisibility(bVisible);
		if (Changed({P::SunIntensity, P::SunWeatherScale, P::SunTemperature, P::SunDiskAngle, P::SunIndirect, P::SunSpecular, P::SunVolumetricScatter}))
		{
			SunLight->SetIntensity(F(A[P::SunIntensity] * A[P::SunWeatherScale]));
			SunLight->SetTemperature(F(A[P::SunTemperature]));
			SunLight->SetLightSourceAngle(F(A[P::SunDiskAngle]));
			SunLight->SetIndirectLightingIntensity(F(A[P::SunIndirect]));
			SunLight->SetSpecularScale(F(A[P::SunSpecular]));
			SunLight->SetVolumetricScatteringIntensity(F(A[P::SunVolumetricScatter]));
		}
		if (Changed({P::SunCastCloudShadow, P::SunCloudLight}))
		{
			// 這兩個沒有設定函式（CloudScatteredLuminanceScale 是 BlueprintReadOnly，UE 論壇 Epic 人員證實；bCastCloudShadows 也查不到）：
			//   直接改屬性、讓渲染狀態重建（只在值有變時做；未實測）
			SunLight->bCastCloudShadows = A.B(P::SunCastCloudShadow);
			const float K = F(A[P::SunCloudLight]);
			SunLight->CloudScatteredLuminanceScale = FLinearColor(K, K, K, 1.f);
			SunLight->MarkRenderStateDirty();
		}
	}

	// ---- 月亮：照度 × 受光比例
	if (MoonLight)
	{
		double Pitch, Yaw;
		azrw::LightRotationFromAzEl(MoonState.azimuthDeg, MoonState.elevationDeg, Pitch, Yaw);
		const FRotator R(Pitch, Yaw, 0.0);
		if (bForce || R != LastMoonRot) { MoonLight->SetWorldRotation(R); LastMoonRot = R; }
		// 太陽在地平線上時月亮不投影（月光比日光弱 5 個數量級，影子看不到，只會多一份陰影貼圖的成本與快取失效）
		const bool bMoonShadow = SunState.elevationDeg < 0.0;
		if (bForce || static_cast<bool>(MoonLight->CastShadows) != bMoonShadow) MoonLight->SetCastShadows(bMoonShadow);
		const double Lux = A[P::MoonIntensity] * MoonState.illumination;
		const bool bVisible = MoonState.elevationDeg > -10.0 && Lux > 1e-5;
		if (MoonLight->IsVisible() != bVisible) MoonLight->SetVisibility(bVisible);
		MoonLight->SetIntensity(F(Lux));      // SetIntensity 內部值沒變就不做事
		if (Changed({P::MoonTemperature, P::MoonDiskAngle, P::MoonDiskBrightness}))
		{
			MoonLight->SetTemperature(F(A[P::MoonTemperature]));
			MoonLight->SetLightSourceAngle(F(A[P::MoonDiskAngle]));
			const float B = F(A[P::MoonDiskBrightness]);
			MoonLight->SetAtmosphereSunDiskColorScale(FLinearColor(B, B, B, 1.f));
		}
	}

	// ---- 天光
	if (SkyLightComp && Changed({P::SkyLightIntensity})) SkyLightComp->SetIntensity(F(A[P::SkyLightIntensity]));

	// ---- 大氣
	if (SkyComp && Changed({P::SkyRayleighScale, P::SkyRayleighHeight, P::SkyHaze, P::SkyMieAnisotropy, P::SkyMieHeight, P::SkyOzone,
	                        P::SkyAtmosphereHeight, P::SkyMultiScatter, P::SkyAerial, P::SkyHeightFogContribution}))
	{
		const double Haze = A[P::SkyHaze] / 0.4;      // 網頁 haze 0.4 ＝ UE 預設米氏
		SkyComp->SetRayleighScatteringScale(F(A[P::SkyRayleighScale]));
		SkyComp->SetRayleighExponentialDistribution(F(A[P::SkyRayleighHeight]));
		SkyComp->SetMieScatteringScale(F(0.003996 * Haze));
		SkyComp->SetMieAbsorptionScale(F(0.000444 * Haze));
		SkyComp->SetMieAnisotropy(F(A[P::SkyMieAnisotropy]));
		SkyComp->SetMieExponentialDistribution(F(A[P::SkyMieHeight]));
		SkyComp->SetOtherAbsorptionScale(F(A[P::SkyOzone]));
		SkyComp->SetAtmosphereHeight(F(A[P::SkyAtmosphereHeight]));
		SkyComp->SetMultiScatteringFactor(F(A[P::SkyMultiScatter]));
		SkyComp->SetAerialPespectiveViewDistanceScale(F(A[P::SkyAerial] * kWebAerialToUE));      // UE 的函式名就是拼成 Pespective
		SkyComp->SetHeightFogContribution(F(A[P::SkyHeightFogContribution]));
	}

	// ---- 霧
	if (FogComp && Changed({P::FogDensity, P::FogHeightFalloff, P::FogBaseFt, P::FogStartDistance, P::FogMaxOpacity, P::FogVolumetric,
	                        P::FogVolumetricAlbedo, P::FogVolumetricExtinction, P::FogVolumetricDistance, P::FogScatterDistribution}))
	{
		FogComp->SetFogDensity(F(A[P::FogDensity]));
		FogComp->SetFogHeightFalloff(F(A[P::FogHeightFalloff]));
		FogComp->SetStartDistance(F(A[P::FogStartDistance] * 100.0));
		FogComp->SetFogMaxOpacity(F(A[P::FogMaxOpacity]));
		FogComp->SetVolumetricFog(A.B(P::FogVolumetric));
		const float Al = F(A[P::FogVolumetricAlbedo]);
		FogComp->SetVolumetricFogAlbedo(FLinearColor(Al, Al, Al, 1.f).ToFColor(true));
		FogComp->SetVolumetricFogExtinctionScale(F(A[P::FogVolumetricExtinction]));
		FogComp->SetVolumetricFogDistance(F(A[P::FogVolumetricDistance] * 100.0));
		FogComp->SetVolumetricFogScatteringDistribution(F(A[P::FogScatterDistribution]));
		if (FogActor) FogActor->SetActorLocation(FVector(0.0, 0.0, A[P::FogBaseFt] * 30.48));
	}

	// ---- 體積雲：層的上下界（km）與取樣品質
	if (CloudComp)
	{
		if (Changed({P::CloudLowFt, P::CloudBaseFt, P::CloudTopFt, P::CloudTowerFt, P::CloudAltoAmount, P::CloudAltoBaseFt, P::CloudAltoThickFt,
		             P::CloudCirrusAmount, P::CloudCirrusBaseFt, P::CloudCirrusThickFt, P::CloudTracingMaxKm}))
		{
			const azrw::CloudLayerKm L = azrw::CloudLayerExtent(A, GetPlanetRadiusKm());
			CloudComp->SetLayerBottomAltitude(F(L.bottomKm));
			CloudComp->SetLayerHeight(F(L.heightKm));
		}
		if (Changed({P::CloudViewSamples, P::CloudShadowSamples, P::CloudReflectionSamples, P::CloudTracingMaxKm, P::CloudTracingStartKm, P::CloudShadowTracingKm}))
		{
			CloudComp->SetViewSampleCountScale(F(A[P::CloudViewSamples]));
			CloudComp->SetShadowViewSampleCountScale(F(A[P::CloudShadowSamples]));
			CloudComp->SetReflectionViewSampleCountScale(F(A[P::CloudReflectionSamples]));
			CloudComp->SetTracingMaxDistance(F(A[P::CloudTracingMaxKm]));
			CloudComp->SetTracingStartMaxDistance(F(A[P::CloudTracingStartKm]));
			CloudComp->SetShadowTracingDistance(F(A[P::CloudShadowTracingKm]));
		}
		if (Changed({P::CloudGroundBounce}))
		{
			// 雲底的地面反光：UE 用元件的 GroundAlbedo（FColor，sRGB；預設約 0.4）。網頁等效反照率＝0.3 × groundBounce（晴 0.45 → 0.135）【提案】
			const float G = F(kWebGroundAlbedo * A[P::CloudGroundBounce]);
			CloudComp->SetGroundAlbedo(FLinearColor(G, G, G, 1.f).ToFColor(true));
		}
	}

	// ---- 後製（直接改 Settings，沒有渲染狀態要重建）
	if (PostVolume)
	{
		FPostProcessSettings& S = PostVolume->Settings;
		S.bOverride_AutoExposureMethod = true;
		S.AutoExposureMethod = EAutoExposureMethod::AEM_Histogram;
		S.bOverride_AutoExposureBias = true;
		S.AutoExposureBias = F(A[P::PostExposureBias]);
		const bool bFixed = A.I(P::PostExposureMode) == 1;      // 固定：最低＝最高＝固定 EV100
		S.bOverride_AutoExposureMinBrightness = true;
		S.bOverride_AutoExposureMaxBrightness = true;
		S.AutoExposureMinBrightness = F(bFixed ? A[P::PostManualEV] : FMath::Min(A[P::PostEVMin], A[P::PostEVMax]));
		S.AutoExposureMaxBrightness = F(bFixed ? A[P::PostManualEV] : FMath::Max(A[P::PostEVMin], A[P::PostEVMax]));
		// 固定模式：直方圖的最低＝最高＝固定 EV100（DefaultEngine.ini 開了 ExtendDefaultLuminanceRange，單位是 EV100），
		//   適應速度用 UE 面板上限 20（不到 1 秒就到位）。沒有用 AEM_Manual：Manual 模式下 EV100 與曝光補償的關係文件寫法不清楚（未實測），
		//   min＝max 是 UE 文件寫的鎖定曝光做法。自動截圖、並排比較一律用固定模式（AzrShotRunner）。
		S.bOverride_AutoExposureSpeedUp = true;
		S.AutoExposureSpeedUp = F(bFixed ? 20.0 : A[P::PostAdaptUp]);
		S.bOverride_AutoExposureSpeedDown = true;
		S.AutoExposureSpeedDown = F(bFixed ? 20.0 : A[P::PostAdaptDown]);
		S.bOverride_WhiteTemp = true;
		S.WhiteTemp = F(A[P::PostWhiteTemp]);
		S.bOverride_WhiteTint = true;
		S.WhiteTint = F(A[P::PostWhiteTint]);
		S.bOverride_BloomIntensity = true;
		S.BloomIntensity = F(A[P::PostBloom]);
		S.bOverride_BloomThreshold = true;
		S.BloomThreshold = F(A[P::PostBloomThreshold]);
		S.bOverride_LensFlareIntensity = true;
		S.LensFlareIntensity = F(A[P::PostLensFlare]);
		S.bOverride_LensFlareThreshold = true;
		S.LensFlareThreshold = F(A[P::PostLensFlareThreshold]);
		S.bOverride_VignetteIntensity = true;
		S.VignetteIntensity = F(A[P::PostVignette]);
		const float Sat = F(A[P::PostSaturation]), Con = F(A[P::PostContrast]), Gam = F(A[P::PostGamma]), Gain = F(A[P::PostGain]);
		S.bOverride_ColorSaturation = true;
		S.ColorSaturation = FVector4(Sat, Sat, Sat, 1.f);
		S.bOverride_ColorContrast = true;
		S.ColorContrast = FVector4(Con, Con, Con, 1.f);
		S.bOverride_ColorGamma = true;
		S.ColorGamma = FVector4(Gam, Gam, Gam, 1.f);
		S.bOverride_ColorGain = true;
		S.ColorGain = FVector4(Gain, Gain, Gain, 1.f);
		S.bOverride_FilmGrainIntensity = true;
		S.FilmGrainIntensity = F(A[P::PostFilmGrain]);
	}

	LastApplied = AppliedParams;
	bHaveLastApplied = true;
}

void AAzrWeatherDirector::PushMPC()
{
	if (!MPC) return;
	UWorld* W = GetWorld();
	UMaterialParameterCollectionInstance* Inst = W ? W->GetParameterCollectionInstance(MPC) : nullptr;
	if (!Inst) { if (!bLoggedNoMpc) { UE_LOG(LogAzrWeather, Warning, TEXT("MPC 實例取不到")); bLoggedNoMpc = true; } return; }
	const azrw::Params& A = AppliedParams;
	const azrw::CloudLayerKm L = azrw::CloudLayerExtent(A, GetPlanetRadiusKm());
	const double Night = azrw::Ease(FMath::Clamp(-SunState.elevationDeg / 12.0, 0.0, 1.0));

	// 純量：先總表 FM 參數（順序同 MpcScalars），再算出來的（順序同 AZR_MPC_DERIVED_SCALARS）
	TArray<float>& Values = MpcValues;
	Values.Reset(ScalarNames.Num());      // 保留上一格的配置
	for (int32 I = 0; I < azrw::kParamCount; I++)
		if (azrw::DescAt(I).flags & azrw::FM) Values.Add(F(A.v[I]));
	const double Derived[] = {L.bottomKm, L.heightKm, CloudTimeSec, WindOffsetXM, WindOffsetYM, NoiseShiftXM, NoiseShiftYM, A[P::CloudWindKt] * 0.514444,
	                          SunState.elevationDeg, SunState.azimuthDeg, MoonState.elevationDeg, MoonState.azimuthDeg, MoonState.illumination,
	                          Night, Blender.Active() ? azrw::Ease(Blender.Progress()) : 1.0};
	static_assert(sizeof(Derived) / sizeof(Derived[0]) == 15, "AZR_MPC_DERIVED_SCALARS 改了要同步這裡（順序也要一樣）");
	for (double D : Derived) Values.Add(F(D));
	check(Values.Num() == ScalarNames.Num());
	for (int32 I = 0; I < ScalarNames.Num(); I++)
	{
		if (Values[I] == LastScalarValues[I]) continue;
		LastScalarValues[I] = Values[I];
		if (!Inst->SetScalarParameterValue(ScalarNames[I], Values[I]) && !MissingMpcNames.Contains(ScalarNames[I]))
		{
			MissingMpcNames.Add(ScalarNames[I]);
			UE_LOG(LogAzrWeather, Warning, TEXT("MPC 裡沒有純量 %s（見 ue/Config/AzrWeather_MPC.json）"), *ScalarNames[I].ToString());
		}
	}

	// 向量
	double Sx, Sy, Sz, Mx, My, Mz;
	azrw::DirectionFromAzEl(SunState.azimuthDeg, SunState.elevationDeg, Sx, Sy, Sz);
	azrw::DirectionFromAzEl(MoonState.azimuthDeg, MoonState.elevationDeg, Mx, My, Mz);
	const double To = FMath::DegreesToRadians(A[P::CloudWindDir] + 180.0);
	const TPair<FName, FLinearColor> Vecs[] = {
		{NameSunDirection, FLinearColor(F(Sx), F(Sy), F(Sz), F(SunState.elevationDeg))},
		{NameMoonDirection, FLinearColor(F(Mx), F(My), F(Mz), F(MoonState.illumination))},
		{NameCloudWindDirection, FLinearColor(F(FMath::Cos(To)), F(FMath::Sin(To)), F(A[P::CloudWindKt] * 0.514444), 0.f)},
		{NameOceanDeepColor, FLinearColor(F(A[P::OceanDeepR]), F(A[P::OceanDeepG]), F(A[P::OceanDeepB]), 1.f)},
	};
	for (const auto& V : Vecs)
	{
		if (!Inst->SetVectorParameterValue(V.Key, V.Value) && !MissingMpcNames.Contains(V.Key))
		{
			MissingMpcNames.Add(V.Key);
			UE_LOG(LogAzrWeather, Warning, TEXT("MPC 裡沒有向量 %s"), *V.Key.ToString());
		}
	}
}

// ---------------------------------------------------------------- 參數操作

void AAzrWeatherDirector::SetParam(P Param, double Value)
{
	if (Param == P::WeatherType)
	{
		SetWeatherType(static_cast<int32>(FMath::RoundToInt(Value)), false);
		return;
	}
	Slots[ActiveSlot].Set(Param, Value);
}

void AAzrWeatherDirector::SetWeatherType(int32 Type, bool bInstant)
{
	azrw::Params& T = Slots[ActiveSlot];
	azrw::ApplyWeatherType(T, Type);
	if (bInstant) Blender.Cancel();
	else Blender.Begin(AppliedParams, T[P::WeatherTransitionSec]);
}

void AAzrWeatherDirector::SetAllParams(const azrw::Params& NewParams, bool bInstant)
{
	azrw::Params N = NewParams;
	N.ClampAll();
	if (bInstant) Blender.Cancel();
	else Blender.Begin(AppliedParams, N[P::WeatherTransitionSec]);
	Slots[ActiveSlot] = N;
	if (bInstant) AppliedParams = N;
}

FString AAzrWeatherDirector::SavedPresetDir() { return FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("AzrWeatherPresets")); }

FString AAzrWeatherDirector::SanitizePresetName(const FString& Name)
{
	FString Out = Name.TrimStartAndEnd();
	for (TCHAR& C : Out)
		if (C == TEXT('\\') || C == TEXT('/') || C == TEXT(':') || C == TEXT('*') || C == TEXT('?') || C == TEXT('"') || C == TEXT('<') ||
		    C == TEXT('>') || C == TEXT('|') || C < 32)
			C = TEXT('_');
	if (Out.EndsWith(TEXT(".json"))) Out.LeftChopInline(5);
	return Out.IsEmpty() ? FString(TEXT("preset")) : Out;
}

bool AAzrWeatherDirector::SavePreset(const FString& Name, FString& OutMessage) const
{
	const FString Safe = SanitizePresetName(Name);
	const FString Dir = SavedPresetDir();
	IFileManager::Get().MakeDirectory(*Dir, true);
	const FString Path = FPaths::Combine(Dir, Safe + TEXT(".json"));
	const std::string Js = azrw::ToJson(Target(), FStringToUtf8(Safe));
	if (!FFileHelper::SaveStringToFile(Utf8ToFString(Js), *Path, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
	{
		OutMessage = FString::Printf(TEXT("存檔失敗：%s"), *Path);
		return false;
	}
	OutMessage = FString::Printf(TEXT("已存：%s"), *Path);
	return true;
}

bool AAzrWeatherDirector::LoadPreset(const FString& Name, FString& OutMessage) { return ApplyPresetByName(Name, true, OutMessage); }

bool AAzrWeatherDirector::ApplyPresetByName(const FString& Name, bool bInstant, FString& OutMessage)
{
	const std::string Key = FStringToUtf8(Name.TrimStartAndEnd());
	azrw::Params Builtin;
	if (azrw::BuiltinPreset(Key, Builtin))
	{
		// 內建預設只帶天氣欄位：時間、地點、品質、調色保留目前的值
		azrw::Params N = Target();
		azrw::CopyFlagged(N, Builtin, azrw::FW);
		N[P::WeatherType] = Builtin[P::WeatherType];
		SetAllParams(N, bInstant);
		OutMessage = FString::Printf(TEXT("內建預設：%s"), *Utf8ToFString(azrw::BuiltinPresetLabel(Key)));
		return true;
	}
	const FString Safe = SanitizePresetName(Name);
	const FString Candidates[] = {FPaths::Combine(SavedPresetDir(), Safe + TEXT(".json")),
	                              FPaths::Combine(FPaths::ProjectConfigDir(), TEXT("WeatherPresets"), Safe + TEXT(".json"))};
	for (const FString& Path : Candidates)
	{
		FString Text;
		if (!FFileHelper::LoadFileToString(Text, *Path)) continue;
		azrw::Params N = Target();
		const azrw::JsonLoadResult R = azrw::FromJson(FStringToUtf8(Text), N);
		if (!R.ok)
		{
			OutMessage = FString::Printf(TEXT("讀檔失敗（%s）：%s"), *Path, *Utf8ToFString(R.error));
			return false;
		}
		SetAllParams(N, bInstant);
		OutMessage = FString::Printf(TEXT("已讀：%s（%d 個參數%s）"), *Path, R.applied, R.warnings.empty() ? TEXT("") : TEXT("，有警告見記錄檔"));
		for (const std::string& Wn : R.warnings) UE_LOG(LogAzrWeather, Warning, TEXT("%s：%s"), *Path, *Utf8ToFString(Wn));
		return true;
	}
	OutMessage = FString::Printf(TEXT("找不到預設：%s"), *Name);
	return false;
}

TArray<FString> AAzrWeatherDirector::ListSavedPresets() const
{
	TArray<FString> Files;
	IFileManager::Get().FindFiles(Files, *FPaths::Combine(SavedPresetDir(), TEXT("*.json")), true, false);
	for (FString& F2 : Files) F2.LeftChopInline(5);
	Files.Sort();
	return Files;
}

void AAzrWeatherDirector::ResetToDefaults()
{
	Blender.Cancel();
	Slots[ActiveSlot] = azrw::Params();
	AppliedParams = Slots[ActiveSlot];
}

void AAzrWeatherDirector::ToggleAB()
{
	const int32 Other = 1 - ActiveSlot;
	azrw::CopyCategory(Slots[Other], Slots[ActiveSlot], azrw::ECat::Time);
	ActiveSlot = Other;
	Blender.Cancel();
	AppliedParams = Slots[ActiveSlot];
}

void AAzrWeatherDirector::CopyActiveToOther() { Slots[1 - ActiveSlot] = Slots[ActiveSlot]; }

void AAzrWeatherDirector::SetCloudPerSampleTransmittance(bool bOn)
{
	if (CloudComp) CloudComp->SetbUsePerSampleAtmosphericLightTransmittance(bOn);
}

void AAzrWeatherDirector::SetCloudClock(double TimeSec, bool bFreeze)
{
	CloudTimeSec = azrw::WrapPeriod(TimeSec, azrw::kCloudEvolutionPeriodSec);
	WindOffsetXM = WindOffsetYM = 0;
	NoiseShiftXM = NoiseShiftYM = 0;
	bCloudClockFrozen = bFreeze;
}
