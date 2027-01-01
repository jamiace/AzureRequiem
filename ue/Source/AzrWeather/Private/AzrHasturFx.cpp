// AAzrHasturFx 實作。什麼時候開電漿、開多久、畫面偏黃多久照網頁版的規則（Game/AzrHasturView 給），樣子是【我們訂的】
#include "AzrHasturFx.h"
#include "AzrPrewarm.h"
#include "Components/PostProcessComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Materials/MaterialInstanceDynamic.h"

namespace body
{
#include "AzrHasturBody.inc"
}
namespace { const TCHAR* const WarmHastur = TEXT("Hastur（亮件、紅光和電漿、畫面偏黃）"); }

AAzrHasturFx::AAzrHasturFx()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root")); RootComponent->SetMobility(EComponentMobility::Movable);
}

bool AAzrHasturFx::Build()
{
	const auto Mat = [this](const TCHAR* N) { UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Hastur/%s.%s"), N, N)); return M ? UMaterialInstanceDynamic::Create(M, this) : nullptr; };
	LampMat = Mat(TEXT("M_AzrHasturLamp")); BoxMat = Mat(TEXT("M_AzrHasturField")); PostMat = Mat(TEXT("M_AzrHasturGrade"));
	UStaticMesh *Lit = LoadObject<UStaticMesh>(nullptr, TEXT("/Game/AzrWeather/Hastur/SM_HasturLamp_00.SM_HasturLamp_00")), *Cube = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube")); if (!LampMat || !BoxMat || !PostMat || !Lit || !Cube) return false;
	const auto Piece = [this](UStaticMesh* M, UMaterialInterface* With)
	{
		UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetStaticMesh(M); for (int32 I = 0; I < C->GetNumMaterials(); I++) C->SetMaterial(I, With); C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(false);
		C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bAffectDistanceFieldLighting = false; C->bAffectDynamicIndirectLighting = false; C->TranslucencySortPriority = 1; C->SetVisibility(false); C->RegisterComponent(); return C;
	};
	Lamp = Piece(Lit, LampMat); Box = Piece(Cube, BoxMat);
	Post = NewObject<UPostProcessComponent>(this); Post->SetupAttachment(RootComponent); Post->bUnbound = true; Post->bEnabled = false; Post->Settings.AddBlendable(PostMat, 1); Post->RegisterComponent();
	FAzrPrewarm::Get().Add(WarmHastur); return true;
}

void AAzrHasturFx::Show(const FTransform& Body, double K, double T, const FVector& EyeM)
{
	Lamp->SetWorldTransform(FTransform(Body.GetRotation(), Body.GetLocation() * 100, Body.GetScale3D())); LampMat->SetScalarParameterValue(TEXT("K"), float(FMath::SmoothStep(.03, .25, K))); LampMat->SetScalarParameterValue(TEXT("T"), float(FMath::Fmod(T, 600.0)));
	// 方塊要裝得下光：平常只有刀翼四周，電漿開著時還有電弧（最長約 60 公尺）和 260 公尺的光帶。光的寬度有最少幾個像素，越遠方塊越大；這裡的像素大小抓寬一點（直向 45 度、900 列），真正的著色器自己算
	const double Px = FVector::Dist(EyeM, Body.GetLocation()) * .00095, Arc = K > .004 ? 58 * (1 + .45 * Px) + 8 + Px * 38 : 24 + Px * 20, Far = K > .004 ? 262 + Arc * .5 : Arc, SwY = K > .004 ? .5 * BendY * 260 * 260 : 0, SwZ = K > .004 ? .5 * BendZ * 260 * 260 : 0;
	const FVector Lo(-Far, FMath::Min(-Arc, SwY - Arc), FMath::Min(-Arc, SwZ - Arc)), Hi(Arc, FMath::Max(Arc, SwY + Arc), FMath::Max(Arc, SwZ + Arc)), Mid = (Lo + Hi) / 2, Size = Hi - Lo;
	Box->SetWorldTransform(FTransform(Body.GetRotation(), (Body.GetLocation() + Body.GetRotation().RotateVector(Mid)) * 100, Size));
	BoxMat->SetVectorParameterValue(TEXT("Mid"), FLinearColor(Mid.X, Mid.Y, Mid.Z, FVector::Dist(EyeM, Body.GetLocation()))); BoxMat->SetVectorParameterValue(TEXT("Size"), FLinearColor(Size.X, Size.Y, Size.Z, 0)); BoxMat->SetVectorParameterValue(TEXT("State"), FLinearColor(K, FMath::Fmod(T, 600.0), BendY, BendZ));
	if (!Box->IsVisible()) { Box->SetVisibility(true); Lamp->SetVisibility(true); }
}

void AAzrHasturFx::Draw(const FTransform* Body, double K, double T, double Dt, const FVector& EyeM, double Yellow)
{
	if (!Box) return; Post->bEnabled = Yellow > .001; if (Post->bEnabled) PostMat->SetScalarParameterValue(TEXT("K"), float(Yellow));
	if (!Body) { bWas = false; if (Box->IsVisible()) { Box->SetVisibility(false); Lamp->SetVisibility(false); } return; }
	if (Dt > 1e-4)      // 光帶跟著航跡彎：從位置算速度、加速度，換成每公尺平方偏幾公尺（和 AzrPlasmaFx 同一套）
	{
		const FVector V = (Body->GetLocation() - WasAt) / Dt; if (bWas && WasV.Size() > 60 && V.Size() > 60 && V.Size() < 1500) { const FVector A = Body->GetRotation().UnrotateVector((V - WasV) / Dt) / V.SizeSquared(); const double W = 1 - FMath::Exp(-Dt / .35); BendY += (FMath::Clamp(A.Y, -.001, .001) - BendY) * W; BendZ += (FMath::Clamp(A.Z, -.001, .001) - BendZ) * W; }
		WasV = bWas ? V : FVector(0); WasAt = Body->GetLocation(); bWas = true;
	}
	Show(*Body, K, T, EyeM);
}

void AAzrHasturFx::Warm(const FVector& EyeCm, const FVector& Ahead)
{
	if (!Box) return; if (!FAzrPrewarm::Get().Drawing()) { if (Box->IsVisible() && !bWas) Draw(nullptr, 0, 0, 0, FVector::ZeroVector, 0); return; }
	const bool bPost = GFrameCounter % 8 < 4;      // 有這一步和沒有這一步，前一步寫到的地方不同，兩種都要建
	const FTransform At(FRotationMatrix::MakeFromX(Ahead).ToQuat(), EyeCm / 100 + Ahead * 90 + FVector(0, 0, GFrameCounter % 4 < 2 ? .2 : 0), FVector(body::BodyScale)); Draw(&At, 1, 1, 0, EyeCm / 100, bPost ? .3 : 0); FAzrPrewarm::Get().Mark(WarmHastur);
}
