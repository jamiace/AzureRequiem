// AAzrHasturFx 實作。數字照網頁 src/render/GameView.ts（stepPlasma）、src/main.ts（m3Emp）
#include "AzrHasturFx.h"
#include "AzrPrewarm.h"
#include "Components/PostProcessComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Materials/Material.h"
#include "Materials/MaterialInstanceDynamic.h"

static TAutoConsoleVariable<int32> CVarHasturShellWeb(TEXT("azr.HasturShellWeb"), 0, TEXT("Hastur 的電漿殼：0＝補平、沒有裂口（預設）；1＝網頁版原樣，翼尖和前緣會裂開（只供比對，隨時可換）"));
namespace body
{
#include "AzrHasturBody.inc"
}
namespace { const TCHAR* const WarmHastur = TEXT("Hastur（電漿殼、金光、畫面偏黃）"); }

AAzrHasturFx::AAzrHasturFx()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root")); RootComponent->SetMobility(EComponentMobility::Movable);
}

bool AAzrHasturFx::Build()
{
	const auto Mat = [this](const TCHAR* N) { UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Hastur/%s.%s"), N, N)); return M ? UMaterialInstanceDynamic::Create(M, this) : nullptr; };
	SkinMat = Mat(TEXT("M_AzrHasturShell")); HullMat = Mat(TEXT("M_AzrHasturGlow")); PostMat = Mat(TEXT("M_AzrHasturGrade"));
	UStaticMesh *Shell = LoadObject<UStaticMesh>(nullptr, TEXT("/Game/AzrWeather/Hastur/SM_HasturSkin_00.SM_HasturSkin_00")), *Uav = LoadObject<UStaticMesh>(nullptr, body::bOwnBody ? TEXT("/Game/AzrWeather/Hastur/SM_HasturHull_00.SM_HasturHull_00") : TEXT("/Game/AzrWeather/Planes/SM_uav_00.SM_uav_00")); if (!SkinMat || !HullMat || !PostMat || !Shell || !Uav) return false;
	const auto Piece = [this](UStaticMesh* M, UMaterialInterface* With, int32 Order)
	{
		UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetStaticMesh(M); for (int32 I = 0; I < C->GetNumMaterials(); I++) C->SetMaterial(I, With); C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(false);
		C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bAffectDistanceFieldLighting = false; C->TranslucencySortPriority = Order; C->SetVisibility(false); C->RegisterComponent(); return C;
	};
	Hull = Piece(Uav, HullMat, 0); Skin = Piece(Shell, SkinMat, 1);
	// 殼的最外層有多遠：同一個網格再放一份，不上畫面、只寫自訂深度（網頁也是先畫一次只寫深度的）。半透明材質自己不會寫自訂深度，只靠殼那一份的話每一層都會畫出來
	Front = Piece(Shell, UMaterial::GetDefaultMaterial(MD_Surface), 0); Front->SetRenderInMainPass(false); Front->SetRenderInDepthPass(false); Front->SetRenderCustomDepth(true);
	Post = NewObject<UPostProcessComponent>(this); Post->SetupAttachment(RootComponent); Post->bUnbound = true; Post->bEnabled = false; Post->Settings.AddBlendable(PostMat, 1); Post->RegisterComponent();
	FAzrPrewarm::Get().Add(WarmHastur); return true;
}

void AAzrHasturFx::Draw(const FTransform& Body, double Shell, double T, double Glow, double Yellow)
{
	if (!Skin) return; const bool bOn = Shell > .01;
#if !UE_BUILD_SHIPPING
	if (const bool bWeb = CVarHasturShellWeb.GetValueOnGameThread() != 0; bWeb != bWebShell)
		if (UStaticMesh* M = LoadObject<UStaticMesh>(nullptr, bWeb ? TEXT("/Game/AzrWeather/Hastur/SM_HasturShell_00.SM_HasturShell_00") : TEXT("/Game/AzrWeather/Hastur/SM_HasturSkin_00.SM_HasturSkin_00"))) { bWebShell = bWeb; Skin->SetStaticMesh(M); Front->SetStaticMesh(M); }
#endif
	if (bOn)
	{
		RootComponent->SetWorldTransform(FTransform(Body.GetRotation(), Body.GetLocation() * 100, Body.GetScale3D())); SkinMat->SetScalarParameterValue(TEXT("K"), float(Shell)); SkinMat->SetScalarParameterValue(TEXT("T"), float(FMath::Fmod(T, 600.0))); HullMat->SetScalarParameterValue(TEXT("K"), float(Glow));
	}
	if (Skin->IsVisible() != bOn) { Skin->SetVisibility(bOn); Hull->SetVisibility(bOn); Front->SetVisibility(bOn); }
	Post->bEnabled = Yellow > .001; if (Post->bEnabled) PostMat->SetScalarParameterValue(TEXT("K"), float(Yellow));
}

void AAzrHasturFx::Warm(const FVector& EyeCm, const FVector& Ahead)
{
	if (!Skin || !FAzrPrewarm::Get().Drawing()) { if (Skin && Skin->IsVisible()) Draw(FTransform::Identity, 0, 0, 0, 0); return; }
	const bool bPost = GFrameCounter % 8 < 4;      // 有這一步和沒有這一步，前一步寫到的地方不同，兩種都要建
	Draw(FTransform(FRotationMatrix::MakeFromX(Ahead).ToQuat(), EyeCm / 100 + Ahead * 90 + FVector(0, 0, GFrameCounter % 2 ? .2 : 0), FVector(2.1)), .5, 1, 1, bPost ? .3 : 0); FAzrPrewarm::Get().Mark(WarmHastur);
}
