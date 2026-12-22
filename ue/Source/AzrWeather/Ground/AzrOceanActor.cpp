// 見 AzrOceanActor.h。未實測（盲寫，ROG 整批編譯）。
#include "AzrOceanActor.h"
#include "AzrGroundCore.h"
#include "Camera/PlayerCameraManager.h"
#include "Engine/World.h"
#include "Kismet/GameplayStatics.h"
#include "Kismet/KismetMaterialLibrary.h"
#include "Materials/Material.h"
#include "Materials/MaterialInterface.h"
#include "Materials/MaterialParameterCollection.h"
#include "ProceduralMeshComponent.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrOcean, Log, All);

namespace
{
	const TCHAR* DefaultOceanMaterial = TEXT("/Game/AzrWeather/Materials/M_AzrOcean.M_AzrOcean");
	const TCHAR* DefaultMPC = TEXT("/Game/AzrWeather/MPC_AzrWeather.MPC_AzrWeather");
	// MPC 名稱（先建好 FName，不每格查名稱表）
	const FName NWaveHeight(TEXT("OceanWaveHeightM")), NWaveLength(TEXT("OceanWaveLengthM")), NWaveDir(TEXT("OceanWaveDir")),
		NWind(TEXT("CloudWindSpeedMS")), NChop(TEXT("OceanChoppiness")), NNormalK(TEXT("OceanNormalStrength")), NRough(TEXT("OceanRoughness")),
		NFoam(TEXT("OceanFoam")), NGrid(TEXT("OceanGrid")), NFine(TEXT("OceanGridFineKm")), NCoarse(TEXT("OceanGridCoarseKm")),
		NGridBright(TEXT("OceanGridBrightness")), NTimeScale(TEXT("OceanTimeScale")), NTimeSec(TEXT("OceanTimeSec")),
		NDisplace(TEXT("OceanDisplaceRangeM")), NPackWave(TEXT("OceanPackWave")), NPackShape(TEXT("OceanPackShape")),
		NPackGrid(TEXT("OceanPackGrid")), NGridOrigin(TEXT("OceanGridOrigin")), NSnapDelta(TEXT("OceanSnapDeltaCm"));
}

AAzrOceanActor::AAzrOceanActor()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.bStartWithTickEnabled = true;
	Mesh = CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("OceanMesh"));
	RootComponent = Mesh;
	Mesh->SetCastShadow(false);      // 平的海面投影子沒有意義
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
}

void AAzrOceanActor::BeginPlay()
{
	Super::BeginPlay();
	if (!WeatherMPC) WeatherMPC = LoadObject<UMaterialParameterCollection>(nullptr, DefaultMPC);
	if (!WeatherMPC) UE_LOG(LogAzrOcean, Warning, TEXT("找不到 %s（先跑 ue/Scripts/build_ground_content.py）；海面參數不會更新"), DefaultMPC);
	RebuildOcean();
	FollowCamera();
	PushParams(0.f);
}

void AAzrOceanActor::RebuildOcean()
{
	azr::ground::OceanGridParams P;
	P.innerHalfM = InnerHalfM; P.stepM = StepM; P.growth = Growth; P.outerHalfM = double(OuterHalfKm) * 1000.0;
	const azr::ground::OceanMesh M = azr::ground::BuildOcean(P);
	const int32 NV = int32(M.pos.size() / 3);
	TArray<FVector> V; V.SetNumUninitialized(NV);
	TArray<FVector> N; N.Init(FVector(0, 0, 1), NV);
	TArray<FProcMeshTangent> Tg; Tg.Init(FProcMeshTangent(FVector(1, 0, 0), false), NV);
	TArray<FColor> Col; Col.Init(FColor::White, NV);
	TArray<FVector2D> UV; UV.SetNumUninitialized(NV);
	for (int32 i = 0; i < NV; i++)
	{
		V[i] = FVector(M.pos[size_t(i) * 3], M.pos[size_t(i) * 3 + 1], 0.0);
		UV[i] = FVector2D(V[i].X / 100000.0, V[i].Y / 100000.0);
	}
	TArray<int32> Idx; Idx.SetNumUninitialized(int32(M.idx.size()));
	for (int32 i = 0; i < Idx.Num(); i += 3)
	{
		Idx[i] = int32(M.idx[size_t(i)]);
		Idx[i + 1] = int32(M.idx[size_t(i) + (bFlipWinding ? 2 : 1)]);
		Idx[i + 2] = int32(M.idx[size_t(i) + (bFlipWinding ? 1 : 2)]);
	}
	Mesh->ClearAllMeshSections();
	Mesh->CreateMeshSection(0, V, Idx, N, UV, Col, Tg, false);
	UMaterialInterface* Mat = OceanMaterial;
	if (!Mat) Mat = LoadObject<UMaterialInterface>(nullptr, DefaultOceanMaterial);
	if (!Mat)
	{
		UE_LOG(LogAzrOcean, Warning, TEXT("找不到海面材質 %s（先跑 ue/Scripts/build_ground_content.py）；改用引擎預設材質"), DefaultOceanMaterial);
		Mat = UMaterial::GetDefaultMaterial(MD_Surface);
	}
	Mesh->SetMaterial(0, Mat);
	UE_LOG(LogAzrOcean, Log, TEXT("海面網格：每軸 %d 條格線、%d 頂點、%d 三角形"), M.nx, NV, Idx.Num() / 3);
}

void AAzrOceanActor::FollowCamera()
{
	APlayerCameraManager* Cam = UGameplayStatics::GetPlayerCameraManager(this, 0);
	if (!Cam) return;
	const FVector C = Cam->GetCameraLocation();      // 這一格讀到的是上一格的鏡頭（鏡頭在所有 Tick 之後才更新）：中間方格比位移範圍大兩格，落後一格看不出來
	const double S = double(StepM) * azr::ground::kMToCm;
	const FVector Old = GetActorLocation();
	const FVector New(azr::ground::SnapToStep(C.X, S), azr::ground::SnapToStep(C.Y, S), SeaLevelCm);
	SnapDeltaCm = New - Old;
	if (!SnapDeltaCm.IsZero()) SetActorLocation(New);
}

void AAzrOceanActor::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	FollowCamera();
	PushParams(DeltaSeconds);
}

float AAzrOceanActor::GetScalar(FName Name, float Fallback) const
{
	if (!WeatherMPC || !WeatherMPC->GetScalarParameterByName(Name)) return Fallback;
	return UKismetMaterialLibrary::GetScalarParameterValue(const_cast<AAzrOceanActor*>(this), WeatherMPC, Name);
}
void AAzrOceanActor::SetScalar(FName Name, float Value) const
{
	if (WeatherMPC && WeatherMPC->GetScalarParameterByName(Name)) UKismetMaterialLibrary::SetScalarParameterValue(const_cast<AAzrOceanActor*>(this), WeatherMPC, Name, Value);
}
void AAzrOceanActor::SetVector(FName Name, const FLinearColor& Value) const
{
	if (WeatherMPC && WeatherMPC->GetVectorParameterByName(Name)) UKismetMaterialLibrary::SetVectorParameterValue(const_cast<AAzrOceanActor*>(this), WeatherMPC, Name, Value);
}

void AAzrOceanActor::PushParams(float DeltaSeconds)
{
	if (!WeatherMPC) return;
	// 面板的值（導演程式每格寫進 MPC；沒有導演程式時就是 MPC 的預設值）
	const float Hs = GetScalar(NWaveHeight, 1.f);
	const float Lmax = GetScalar(NWaveLength, 263.f);
	const float Dir = GetScalar(NWaveDir, 270.f);
	const float Wind = GetScalar(NWind, 7.f);
	const float Chop = GetScalar(NChop, 0.6f);
	const float NormalK = GetScalar(NNormalK, 1.f);
	const float MinRough = GetScalar(NRough, 0.05f);
	const float Foam = GetScalar(NFoam, 0.35f);
	const float GridOn = GetScalar(NGrid, 1.f);
	const float FineKm = GetScalar(NFine, 1.f);
	const float CoarseKm = GetScalar(NCoarse, 10.f);
	const float GridBright = GetScalar(NGridBright, 1.f);      // 網頁畫法的亮度 1（2026-12-22 第四輪；舊畫法是 0.5）
	const float TimeScale = GetScalar(NTimeScale, 1.f);

	// 以 4 小時折回（azr::ground::kOceanTimeWrapSec【提案】）：寫進 MPC 的 float 精度不隨時間變差；折回那一格浪的樣子會換一次（浪沒有真週期）
	if (!bTimeFrozen) OceanTime = azr::ground::WrapOceanTime(OceanTime + double(FMath::Max(DeltaSeconds, 0.f)) * double(TimeScale));
	SetScalar(NTimeSec, float(OceanTime));
	SetScalar(NDisplace, FMath::Max(InnerHalfM - 2.f * StepM, 0.f));
	SetVector(NPackWave, FLinearColor(Hs, Lmax, Dir, Wind));
	SetVector(NPackShape, FLinearColor(Chop, NormalK, MinRough, Foam));
	SetVector(NPackGrid, FLinearColor(GridOn, FineKm, CoarseKm, GridBright));
	// 這一格的跳格位移（材質 Previous Frame Switch 的「上一格」加上它，速度只剩浪的動作）；下一格沒跳就歸零
	SetVector(NSnapDelta, FLinearColor(float(SnapDeltaCm.X), float(SnapDeltaCm.Y), 0.f, 0.f));
	// 網格原點：鏡頭所在、邊長＝兩種間距公倍數的格子角（公分）。材質用 世界座標 − 原點（LWC 相減，精度夠）
	const double Q = azr::ground::GridQuantumCm(FineKm, CoarseKm);
	const FVector L = GetActorLocation();
	SetVector(NGridOrigin, FLinearColor(float(azr::ground::GridOrigin(L.X, Q)), float(azr::ground::GridOrigin(L.Y, Q)), 0.f, 0.f));
}
