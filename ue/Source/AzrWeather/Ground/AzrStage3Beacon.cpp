#include "AzrStage3Beacon.h"
#include "AzrPrewarm.h"
#include "AzrStage3Actor.h"
#include "Camera/PlayerCameraManager.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/PlayerController.h"
#include "Materials/MaterialInterface.h"
#include "Materials/MaterialParameterCollectionInstance.h"

DEFINE_LOG_CATEGORY_STATIC(LogAzrBeacon, Log, All);

namespace
{
	const TCHAR* BeaconMesh = TEXT("/Game/AzrWeather/Stage3/Detail/Mesh/SM_Lamp_Glow.SM_Lamp_Glow");
	const TCHAR* BeaconMat = TEXT("/Game/AzrWeather/Ground/M_S3Beacon.M_S3Beacon");
	const TCHAR* const WarmBeacon = TEXT("第三關警示燈");
	constexpr double MinHighM = 150, CellM = 4000, SizeM = 1.6, FarM = 16000, ApartM = 700;      // 牆高（遊戲裡，真實的 2 倍）、幾公尺一批、燈多大、多遠以外不畫、附近幾公尺內只留最高那棟（每棟都放有一萬座，遠看整片紅）【提案】
}

AAzrStage3Beacon::AAzrStage3Beacon()
{
	PrimaryActorTick.bCanEverTick = true; PrimaryActorTick.TickGroup = TG_PostUpdateWork;      // 和路燈一樣：等這一格的鏡頭定了才算大小
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

bool AAzrStage3Beacon::Build()
{
	const AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld()); UStaticMesh* Mesh = LoadObject<UStaticMesh>(nullptr, BeaconMesh); UMaterialInterface* Mat = LoadObject<UMaterialInterface>(nullptr, BeaconMat);
	if (!S || !Mesh || !Mat) { UE_LOG(LogAzrBeacon, Error, TEXT("警示燈缺素材：先跑 ue/Scripts/build_stage3_beacon.py")); return false; }
	TMap<FIntPoint, int32> Key; int32 N = 0; TArray<TPair<double, int32>> High; TArray<FVector2D> Kept;
	for (int32 B = 0; B < S->NumBuildings(); B++) { FAzrS3Building Q; if (S->GetBuilding(B, Q) && Q.TopM - Q.BaseM >= MinHighM && Q.Outline.Num() >= 3) High.Emplace(Q.TopM, B); }
	High.Sort([](const TPair<double, int32>& A, const TPair<double, int32>& B) { return A.Key != B.Key ? A.Key > B.Key : A.Value < B.Value; });
	for (const TPair<double, int32>& H : High)
	{
		const int32 B = H.Value; FAzrS3Building Q; S->GetBuilding(B, Q); const FVector2D O = Q.Outline[0];
		if (Kept.ContainsByPredicate([&](const FVector2D& K) { return FVector2D::DistSquared(K, O) < ApartM * ApartM; })) continue;
		Kept.Add(O);
		FVector2D Mid(0, 0); for (const FVector2D& P : Q.Outline) Mid += P / Q.Outline.Num();
		const FVector2D P = FMath::Lerp(Q.Outline[0], Mid, .12);      // 屋頂的一角，往裡一點
		const FVector At(P.X * 100, P.Y * 100, (Q.TopM + 3) * 100); const FIntPoint K(FMath::FloorToInt32(P.X / CellM), FMath::FloorToInt32(P.Y / CellM));
		const int32* I = Key.Find(K); FCell& C = Cells[I ? *I : Key.Add(K, Cells.AddDefaulted())]; C.At.Add(At); C.Building.Add(B); C.Box += At; N++;
	}
	for (const FCell& C : Cells)
	{
		UInstancedStaticMeshComponent* L = NewObject<UInstancedStaticMeshComponent>(this); L->SetMobility(EComponentMobility::Movable); L->SetupAttachment(RootComponent); L->SetStaticMesh(Mesh); L->SetMaterial(0, Mat);
		L->SetCollisionEnabled(ECollisionEnabled::NoCollision); L->SetGenerateOverlapEvents(false); L->SetCastShadow(false); L->bAffectDistanceFieldLighting = false; L->bVisibleInRealTimeSkyCaptures = false; L->bVisibleInRayTracing = false;
		TArray<FTransform> X; for (const FVector& P : C.At) X.Add(FTransform(FQuat::Identity, P, FVector(SizeM))); L->RegisterComponent(); L->AddInstances(X, false, true); L->SetVisibility(false); Lights.Add(L);
	}
	FAzrPrewarm::Get().Add(WarmBeacon); UE_LOG(LogAzrBeacon, Log, TEXT("警示燈 %d 座、%d 批"), N, Cells.Num());
	return true;
}

void AAzrStage3Beacon::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	const AAzrStage3Actor* S = AAzrStage3Actor::Find(GetWorld()); if (!S) { Destroy(); return; }
	const APlayerController* PC = GetWorld()->GetFirstPlayerController(); if (!PC || !PC->PlayerCameraManager || Cells.Num() == 0) return;
	const bool bWarm = FAzrPrewarm::Get().Drawing(); const FVector Eye = PC->PlayerCameraManager->GetCameraLocation(); FVector2D V(1920, 1080); if (GEngine && GEngine->GameViewport) GEngine->GameViewport->GetViewportSize(V);
	const double PerM = 2 * FMath::Tan(FMath::DegreesToRadians(PC->PlayerCameraManager->GetFOVAngle() / 2)) / FMath::Max(1.0, V.X); const bool bJump = FVector::DistSquared(Eye, LastEye) > FMath::Square(10000.0); LastEye = Eye; Turn++;
	const bool bOn = S->LampsOn();
	for (int32 I = 0; I < Cells.Num(); I++)
	{
		const FCell& C = Cells[I]; const double Near = FMath::Sqrt(C.Box.ComputeSquaredDistanceToPoint(Eye)) * .01; const bool bShow = (bOn && Near < FarM) || (bWarm && I == 0); Lights[I]->SetVisibility(bShow);
		if (!bShow || !(bJump || bWarm || (I + Turn) % (Near < 1500 ? 4 : 24) == 0)) continue;      // 近的 4 格算一次大小，遠的 24 格一次
		TArray<FTransform> X; X.SetNum(C.At.Num());
		for (int32 J = 0; J < C.At.Num(); J++)
		{
			const double D = FVector::Dist(C.At[J], Eye) * .01, Px = D * PerM; const bool bDown = S->RoofHeightM(C.At[J].X * .01, C.At[J].Y * .01) < C.At[J].Z * .01 - 12;      // 倒了：熄掉
			X[J] = FTransform(FQuat::Identity, C.At[J], FVector(bDown ? .001 : FMath::Max(SizeM, Px * .8) * (1 - FMath::SmoothStep(FarM * .35, FarM, D) * .999)));
		}
		Lights[I]->BatchUpdateInstancesTransforms(0, X, true, true, true);
	}
	if (bWarm) FAzrPrewarm::Get().Mark(WarmBeacon);
}

void UAzrStage3BeaconSubsystem::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	if (!AAzrStage3Actor::Find(GetWorld())) { bTried = false; return; }      // 離開第三關會整張收掉，再進來要重放
	if (bTried) return;
	bTried = true; if (AAzrStage3Beacon* A = GetWorld()->SpawnActor<AAzrStage3Beacon>()) if (!A->Build()) A->Destroy();
}
