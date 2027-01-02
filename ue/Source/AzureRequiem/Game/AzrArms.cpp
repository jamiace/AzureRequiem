#include "Game/AzrArms.h"

#include "AzrPrewarm.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Materials/MaterialInterface.h"

static const TCHAR* const WarmArms = TEXT("飛彈和標靶的模型");

AAzrArms::AAzrArms()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

bool AAzrArms::Build()
{
	const auto M = [](const TCHAR* N) { return LoadObject<UStaticMesh>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Arms/%s.%s"), N, N)); }; const auto T = [](const TCHAR* N) { return LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Arms/%s.%s"), N, N)); };
	TargetMesh = M(TEXT("SM_Arms_00")); ShotMesh = M(TEXT("SM_Arms_01")); TargetMat = T(TEXT("M_AzrTarget")); ShotMat = T(TEXT("M_AzrMissile"));
	if (!TargetMesh || !ShotMesh || !TargetMat || !ShotMat) return false;
	FAzrPrewarm::Get().Add(WarmArms); return true;
}

void AAzrArms::Place(TArray<TObjectPtr<UStaticMeshComponent>>& Pool, UStaticMesh* Mesh, UMaterialInterface* Mat, const TArray<FTransform>& At)
{
	if (!Mesh || !Mat) return;
	while (Pool.Num() < At.Num())
	{
		UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetupAttachment(RootComponent); C->SetMobility(EComponentMobility::Movable); C->SetStaticMesh(Mesh); C->SetMaterial(0, Mat);
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInReflectionCaptures = false; C->bAffectDistanceFieldLighting = false; C->RegisterComponent(); Pool.Add(C);
	}
	for (int32 I = 0; I < Pool.Num(); I++) { const bool bOn = I < At.Num(); if (bOn) Pool[I]->SetWorldTransform(At[I]); if (Pool[I]->GetVisibleFlag() != bOn) Pool[I]->SetVisibility(bOn); }
}

void AAzrArms::Missiles(const TArray<FTransform>& At) { Place(Shots, ShotMesh, ShotMat, At); }
void AAzrArms::Boards(const TArray<FTransform>& At) { Place(Targets, TargetMesh, TargetMat, At); }

void AAzrArms::Warm(const FVector& EyeCm, const FVector& Ahead)
{
	if (!TargetMesh || !FAzrPrewarm::Get().Drawing()) return;
	const FVector Rt = (FVector::UpVector ^ Ahead).GetSafeNormal(); const double Nudge = GFrameCounter % 4 < 2 ? 20 : 0;      // 原來大小、每格挪一點，影子和移動那兩步才會畫到（同 AAzrPlanes::Warm）
	Missiles({FTransform(EyeCm + Ahead * 3000 + Rt * (400 + Nudge))}); Boards({FTransform(EyeCm + Ahead * 6000 - Rt * (800 + Nudge))}); FAzrPrewarm::Get().Mark(WarmArms);
}
