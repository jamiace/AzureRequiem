// AAzrPlasmaFx 實作
#include "AzrPlasmaFx.h"
#include "AzrPrewarm.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/VolumeTexture.h"
#include "HAL/IConsoleManager.h"
#include "Materials/MaterialInstanceDynamic.h"

namespace
{
const TCHAR* const WarmPlasma = TEXT("暴君的電漿匿蹤");
TAutoConsoleVariable<int32> CVarPlasma(TEXT("azr.Plasma"), 1, TEXT("暴君電漿匿蹤的光：1 畫、0 不畫（改前改後對照、量毫秒用；規則不受影響）"));
TAutoConsoleVariable<float> CVarGain(TEXT("azr.Plasma.Gain"), 10.0f, TEXT("電漿匿蹤多亮【我們訂的】"));
// 導演 12-31 10:43：「A 50% + B 100% + C 50%」。幾成＝那一層的透明度和亮度，大小不變【我們的解讀】
TAutoConsoleVariable<float> CVarWake(TEXT("azr.Plasma.Wake"), .5f, TEXT("電漿匿蹤的長尾跡幾成（導演 12-31：一半）"));
TAutoConsoleVariable<float> CVarBolt(TEXT("azr.Plasma.Bolt"), 1.f, TEXT("電漿匿蹤的大電弧幾成（導演 12-31：全部）"));
TAutoConsoleVariable<float> CVarRing(TEXT("azr.Plasma.Ring"), .5f, TEXT("電漿匿蹤的電弧環幾成（導演 12-31：一半）"));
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
	if (!Stock(true)) return false; FAzrPrewarm::Get().Add(WarmPlasma); return true;      // 開遊戲時先載：預熱要畫過它
}

bool AAzrPlasmaFx::Stock(bool bWant)
{
	if (!Mat || bWant == bStocked) return false;
	if (!bWant) { Box->SetVisibility(false); Mat->ClearParameterValues(); Age = Off = -1; bStocked = false; return true; }
	UTexture* Map = LoadObject<UVolumeTexture>(nullptr, TEXT("/Game/AzrWeather/Plasma/VT_AzrPlasmaMap.VT_AzrPlasmaMap")); UTexture* Noise = LoadObject<UVolumeTexture>(nullptr, TEXT("/Game/AzrWeather/Plasma/VT_AzrPlasmaNoise.VT_AzrPlasmaNoise")); if (!Map || !Noise) return false;
	Mat->SetTextureParameterValue(TEXT("Map"), Map); Mat->SetTextureParameterValue(TEXT("Noise"), Noise); bStocked = true; return true;
}

void AAzrPlasmaFx::Show(const FTransform& Body, double Front, double Burn, double Gone, const FVector& EyeM, double MPerPx)
{
	// 方塊要裝得下尾跡（420 公尺、會彎）、電弧（最長約 60 公尺，越遠畫越長）和環；光的寬度跟著像素變，方塊也跟著放大
	const double Px = FVector::Dist(EyeM, Body.GetLocation()) * MPerPx, Far = 9 + Px * 38, SwY = .5 * BendY * 420 * 420, SwZ = .5 * BendZ * 420 * 420, Arc = 62 * (1 + .45 * Px) + Far;
	const FVector Lo(FMath::Min(-426.0, -Arc), FMath::Min(-Arc, SwY - 14 - Far), FMath::Min(-Arc, SwZ - 12 - Far)), Hi(Arc, FMath::Max(Arc, SwY + 14 + Far), FMath::Max(Arc, SwZ + 12 + Far)), Mid = (Lo + Hi) / 2, Size = Hi - Lo;
	Box->SetWorldTransform(FTransform(Body.GetRotation(), (Body.GetLocation() + Body.GetRotation().RotateVector(Mid)) * 100, Size)); if (!Box->IsVisible()) Box->SetVisibility(true);
	Mat->SetVectorParameterValue(TEXT("Mid"), FLinearColor(Mid.X, Mid.Y, Mid.Z, Px)); Mat->SetVectorParameterValue(TEXT("Size"), FLinearColor(Size.X, Size.Y, Size.Z, 0)); Mat->SetVectorParameterValue(TEXT("Path"), FLinearColor(BendY, BendZ, 0, 0));
	Mat->SetVectorParameterValue(TEXT("Stage"), FLinearColor(Front, Burn, Gone, FMath::Fmod(T, 600.0))); Mat->SetVectorParameterValue(TEXT("Mix"), FLinearColor(CVarWake.GetValueOnGameThread(), CVarBolt.GetValueOnGameThread(), CVarRing.GetValueOnGameThread(), CVarGain.GetValueOnGameThread()));
}

void AAzrPlasmaFx::Draw(const FTransform* Body, bool bOn, double Dt, const FVector& EyeM, double MPerPx)
{
	if (!Box || !bStocked) return; T += Dt;
	if (!Body) bWas = false;      // 尾跡跟著航跡彎：從位置算速度、加速度，換成每公尺平方偏幾公尺
	else if (Dt > 1e-4)
	{
		const FVector V = (Body->GetLocation() - WasAt) / Dt; if (bWas && WasV.Size() > 60 && V.Size() > 60 && V.Size() < 1500) { const FVector A = Body->GetRotation().UnrotateVector((V - WasV) / Dt) / V.SizeSquared(); const double K = 1 - FMath::Exp(-Dt / .35); BendY += (FMath::Clamp(A.Y, -.001, .001) - BendY) * K; BendZ += (FMath::Clamp(A.Z, -.001, .001) - BendZ) * K; }
		WasV = bWas ? V : FVector(0); WasAt = Body->GetLocation(); bWas = true;
	}
	if (!Body) { Age = Off = -1; } else if (bOn) { if (Age < 0) { Age = 0; Off = -1; } else Age += Dt; } else if (Age >= 0) { Age = -1; Off = 0; } else if (Off >= 0 && (Off += Dt) > FadeSec) Off = -1;
	if ((Age < 0 && Off < 0) || CVarPlasma.GetValueOnGameThread() == 0) { if (Box->IsVisible()) Box->SetVisibility(false); return; }
	const double A = Age / SweepSec;
	if (Age >= 0) Show(*Body, A < 1 ? FMath::Lerp(Nose, Tail, A * (.55 + .45 * A)) : FMath::Max(Tail - (Age - SweepSec) * 320, -500.0), 1 - Ease(.55, 1.05, A), 0, EyeM, MPerPx);
	else { const double G = Off / FadeSec; Show(*Body, -500, 0, FMath::Pow(G, .8), EyeM, MPerPx); }
}

void AAzrPlasmaFx::Warm(const FVector& EyeCm, const FVector& Ahead)
{
	if (!Box || !bStocked) return; if (!FAzrPrewarm::Get().Drawing()) { if (Box->IsVisible() && Age < 0 && Off < 0) Box->SetVisibility(false); return; }
	Show(FTransform(FRotationMatrix::MakeFromX(Ahead).ToQuat(), EyeCm / 100 + Ahead * 90 + FVector(0, 0, GFrameCounter % 4 < 2 ? .2 : 0)), 0, 1, 0, EyeCm / 100, .0005); FAzrPrewarm::Get().Mark(WarmPlasma);
}
