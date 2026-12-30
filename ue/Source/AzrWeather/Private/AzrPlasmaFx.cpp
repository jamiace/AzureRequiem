// AAzrPlasmaFx 實作
#include "AzrPlasmaFx.h"
#include "AzrPrewarm.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "HAL/IConsoleManager.h"
#include "Materials/MaterialInstanceDynamic.h"

namespace
{
const TCHAR* const WarmPlasma = TEXT("暴君的電漿匿蹤");
TAutoConsoleVariable<int32> CVarPlasma(TEXT("azr.Plasma"), 1, TEXT("暴君電漿匿蹤的光：1 畫、0 不畫（改前改後對照、量毫秒用；規則不受影響）"));
TAutoConsoleVariable<float> CVarGain(TEXT("azr.Plasma.Gain"), 2.0f, TEXT("電漿匿蹤多亮【我們訂的】"));
TAutoConsoleVariable<float> CVarCover(TEXT("azr.Plasma.Cover"), .7f, TEXT("電漿匿蹤通電的地方機身變暗幾成【我們訂的】"));
// 三段的秒數【我們訂的】。網頁版是半秒開、.7 秒關的指數漸變（看起來約 1.2～1.6 秒走完），總長差不多
constexpr double SweepSec = 1.0, FadeSec = 1.6, Nose = 9.6, Tail = -27;
double Ease(double A, double B, double X) { X = FMath::Clamp((X - A) / (B - A), 0.0, 1.0); return X * X * (3 - 2 * X); }
}  // namespace

AAzrPlasmaFx::AAzrPlasmaFx()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root")); RootComponent->SetMobility(EComponentMobility::Movable);
}

bool AAzrPlasmaFx::Build()
{
	UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/Plasma/M_AzrPlasma.M_AzrPlasma")); UStaticMesh* Cube = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube")); if (!M || !Cube) return false;
	Mat = UMaterialInstanceDynamic::Create(M, this); UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetStaticMesh(Cube); C->SetMaterial(0, Mat);
	C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(false); C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bAffectDistanceFieldLighting = false; C->TranslucencySortPriority = 1; C->SetVisibility(false); C->RegisterComponent(); Box = C;
	FAzrPrewarm::Get().Add(WarmPlasma); return true;
}

void AAzrPlasmaFx::Show(const FTransform& Body, double Front, double Burn, double Gone, double Halo, const FVector& EyeM, double MPerPx)
{
	// 遠看：一個像素比殼還寬的時候加厚，柔光也跟著放大，才不會變成一格亮一格不亮的點
	const double Px = FVector::Dist(EyeM, Body.GetLocation()) * MPerPx, Wide = FMath::Clamp(Px * .7 - .1, 0.0, 12.0), R = 9 + Px * 5, W = Wide * 2.5;
	const FVector Lo(FMath::Min(-25.0, -.8 - R * 1.1), -FMath::Max(8.6 + W, R * 1.1), FMath::Min(-3.2 - W, .2 - R * 1.1)), Hi(FMath::Max(10.4 + W, -.8 + R * 1.1), -Lo.Y, FMath::Max(4 + W, .2 + R * 1.1)), Mid = (Lo + Hi) / 2, Size = Hi - Lo;
	Box->SetWorldTransform(FTransform(Body.GetRotation(), (Body.GetLocation() + Body.GetRotation().RotateVector(Mid)) * 100, Size)); if (!Box->IsVisible()) Box->SetVisibility(true);
	Mat->SetVectorParameterValue(TEXT("Mid"), FLinearColor(Mid.X, Mid.Y, Mid.Z, Px)); Mat->SetVectorParameterValue(TEXT("Size"), FLinearColor(Size.X, Size.Y, Size.Z, Wide));
	Mat->SetVectorParameterValue(TEXT("Stage"), FLinearColor(Front, Burn, Gone, FMath::Fmod(T, 600.0))); Mat->SetVectorParameterValue(TEXT("Glow"), FLinearColor(R, Halo * FMath::Lerp(1.0, 4.0, FMath::Clamp(Px, 0.0, 1.0)), CVarGain.GetValueOnGameThread(), CVarCover.GetValueOnGameThread()));
}

void AAzrPlasmaFx::Draw(const FTransform* Body, bool bOn, double Dt, const FVector& EyeM, double MPerPx)
{
	if (!Box) return; T += Dt;
	if (!Body) { Age = Off = -1; } else if (bOn) { if (Age < 0) { Age = 0; Off = -1; } else Age += Dt; } else if (Age >= 0) { Age = -1; Off = 0; } else if (Off >= 0 && (Off += Dt) > FadeSec) Off = -1;
	if ((Age < 0 && Off < 0) || CVarPlasma.GetValueOnGameThread() == 0) { if (Box->IsVisible()) Box->SetVisibility(false); return; }
	const double A = Age / SweepSec, Flick = 1 + .12 * FMath::Sin(T * 37) * FMath::Sin(T * 23);
	if (Age >= 0) Show(*Body, FMath::Lerp(Nose, Tail, A < 1 ? A * (.55 + .45 * A) : 1), 1 - Ease(.55, 1.05, A), 0, (.09 + .30 * Ease(0, .15, A) * (1 - Ease(.6, 1.7, A))) * Flick, EyeM, MPerPx);
	else { const double G = Off / FadeSec; Show(*Body, -60, 0, FMath::Pow(G, .8), (.09 + .16 * FMath::Exp(-Off / .12)) * (1 - Ease(.2, 1, G)), EyeM, MPerPx); }
}

void AAzrPlasmaFx::Warm(const FVector& EyeCm, const FVector& Ahead)
{
	if (!Box) return; if (!FAzrPrewarm::Get().Drawing()) { if (Box->IsVisible() && Age < 0 && Off < 0) Box->SetVisibility(false); return; }
	Show(FTransform(FRotationMatrix::MakeFromX(Ahead).ToQuat(), EyeCm / 100 + Ahead * 90 + FVector(0, 0, GFrameCounter % 2 ? .2 : 0)), 0, 1, 0, .1, EyeCm / 100, .0005); FAzrPrewarm::Get().Mark(WarmPlasma);
}
