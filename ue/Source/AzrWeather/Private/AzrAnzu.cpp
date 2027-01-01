// AAzrAnzu 實作。數字照網頁 src/render/StingrayView.ts
#include "AzrAnzu.h"
#include "AzrPrewarm.h"
#include "AzrWeatherDirector.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/PointLightComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/TextureRenderTargetCube.h"
#include "MaterialDomain.h"
#include "Materials/Material.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "ProceduralMeshComponent.h"

static TAutoConsoleVariable<float> CVarBounce(TEXT("azr.AnzuBounce"), .5f, TEXT("ANZU 飛在雲海上面時，腳下的雲把幾成陽光反射到機腹（0＝不反射，機腹全黑）。真的厚雲約反射五到七成【提案】"));
static TAutoConsoleVariable<int32> CVarVivid(TEXT("azr.AnzuVivid"), 1, TEXT("ANZU 機身上發光的顏色（六角格、修復、充能）不被天空的淡色調洗白：1＝補回來，0＝不補"));
static TAutoConsoleVariable<float> CVarPaint(TEXT("azr.AnzuPaint"), 1.f, TEXT("ANZU 的塗裝深淺（1＝模型原本的淺灰白；小於 1 比較深，白雲上面比較看得清楚）"));
static TAutoConsoleVariable<float> CVarVeilGlass(TEXT("azr.AnzuVeilGlass"), 1.f, TEXT("ANZU 隱身在空戰距離看起來像多深的玻璃（1＝預設，0＝只剩折射）"));
static TAutoConsoleVariable<int32> CVarShockRings(TEXT("azr.ShockRings"), 1, TEXT("震盪束的三圈震波和出口強光：1＝畫（預設），0＝不畫（只給比對用）"));
static TAutoConsoleVariable<float> CVarVeilLit(TEXT("azr.AnzuVeilLit"), 1.f, TEXT("ANZU 隱身在空戰距離的冷光輪廓、六角格多亮（1＝預設）"));

namespace
{
struct FAnzuSlot { const char* Name; float Metal; };
struct FAnzuPart { const char* Kind; int32 Mesh; float Pos[3], Rest[4]; };
#include "AzrAnzuRig.inc"
const TCHAR* const WarmAnzu = TEXT("ANZU（機身、迷彩、震盪束、尾流、碎片）");
constexpr int32 kSpotMax = 40, kLaser = 0, kFlame = 16, kShiny = 32;
constexpr double kEngineR = .7;      // 噴口在部件中心往後幾個半徑
FVector4 Dir4(const FVector& V, double W = 0) { return FVector4(V.X, V.Y, V.Z, W); }
}

const TArray<AAzrAnzu::FPartInfo>& AAzrAnzu::Parts()
{
	static const TArray<FPartInfo> R = [] { TArray<FPartInfo> A; for (const FAnzuPart& P : GAnzuParts) A.Add({FName(P.Kind), FVector(P.Pos[0], P.Pos[1], P.Pos[2]), FQuat(P.Rest[0], P.Rest[1], P.Rest[2], P.Rest[3]).GetNormalized()}); return A; }();
	return R;
}

AAzrAnzu::AAzrAnzu()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root")); RootComponent->SetMobility(EComponentMobility::Movable);
}

UStaticMeshComponent* AAzrAnzu::Piece(int32 Mesh, USceneComponent* To, bool bGlow)
{
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(To); C->SetStaticMesh(Meshes[Mesh]); C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(!bGlow);
	C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bAffectDistanceFieldLighting = false; C->SetVisibility(false); if (bGlow) C->SetBoundsScale(1.5f); C->RegisterComponent(); return C;
}

UMaterialInstanceDynamic* AAzrAnzu::Glow(int32 Kind) { UMaterialInstanceDynamic* M = UMaterialInstanceDynamic::Create(FxMat, this); M->SetScalarParameterValue(TEXT("Kind"), float(Kind)); ShinyMat.Add(M); return M; }

bool AAzrAnzu::Build(UTextureRenderTargetCube* Env)
{
	const auto Load = [](const TCHAR* N) { return LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Anzu/%s.%s"), N, N)); };
	const auto Pic = [](const TCHAR* K, int32 I) { const FString N = FString::Printf(TEXT("T_Anzu_%s%d"), K, I); return LoadObject<UTexture2D>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Anzu/%s.%s"), *N, *N)); };
	UMaterialInterface *Skin = Load(TEXT("M_AzrAnzu")), *Cloak = Load(TEXT("M_AzrAnzuCloak")), *Trail = Load(TEXT("M_AzrAnzuWake")), *Bit = Load(TEXT("M_AzrAnzuDebris")); FxMat = Load(TEXT("M_AzrAnzuFx")); if (!Skin || !Cloak || !Trail || !Bit || !FxMat) return false;
	UMaterialInterface* ShockBase = Load(TEXT("M_AzrShock")); UStaticMesh* Box = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube")); if (!ShockBase || !Box) return false;
	for (int32 I = 0; I < kAnzuMeshes; I++) { const FString N = FString::Printf(TEXT("SM_Anzu_%02d"), I); UStaticMesh* M = LoadObject<UStaticMesh>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Anzu/%s.%s"), *N, *N)); if (!M) return false; Meshes.Add(M); }
	{ const FBox3d B = Meshes[0]->GetBoundingBox(); Span = FVector4(-B.Max.X / 100, B.GetSize().X / 100, 0, 0); }
	Spots = UTexture2D::CreateTransient(kSpotMax, 2, PF_A32B32G32R32F, TEXT("AnzuSpots")); Spots->SRGB = false; Spots->Filter = TF_Nearest; Spots->NeverStream = true;
	if (void* Raw = Spots->GetPlatformData()->Mips[0].BulkData.Lock(LOCK_READ_WRITE)) FMemory::Memzero(Raw, kSpotMax * 2 * sizeof(FVector4f)); Spots->GetPlatformData()->Mips[0].BulkData.Unlock(); Spots->UpdateResource();
	TMap<FName, UMaterialInstanceDynamic*> BySlot;
	for (const FAnzuSlot& S : GAnzuSlots)
	{
		const FString N = S.Name; UMaterialInstanceDynamic* M = UMaterialInstanceDynamic::Create(Skin, this); const bool bTex = N.StartsWith(TEXT("set")); M->SetScalarParameterValue(TEXT("Metal"), S.Metal); M->SetScalarParameterValue(TEXT("HasTex"), bTex ? 1.f : 0.f); M->SetScalarParameterValue(TEXT("GlowUv"), N.EndsWith(TEXT("glow")) ? 1.f : 0.f);
		if (bTex)      // set<第幾組>_n<法線強度 ×100>
		{
			const int32 (&T)[3] = GAnzuSets[FCString::Atoi(*N.Mid(3, 1))]; UTexture2D *A = Pic(TEXT("Base"), T[0]), *B = Pic(TEXT("Surf"), T[1]), *C = Pic(TEXT("Norm"), T[2]); if (!A || !B || !C) return false;
			M->SetTextureParameterValue(TEXT("Base"), A); M->SetTextureParameterValue(TEXT("Surface"), B); M->SetTextureParameterValue(TEXT("Normal"), C); M->SetScalarParameterValue(TEXT("NormK"), FCString::Atof(*N.Mid(6)) / 100);
		}
		M->SetTextureParameterValue(TEXT("Spots"), Spots); Skins.Add(M); BySlot.Add(FName(S.Name), M);
	}
	VeilMat = UMaterialInstanceDynamic::Create(Cloak, this); if (Env) VeilMat->SetTextureParameterValue(TEXT("Env"), Env);
	const auto Add = [&](int32 Mesh, const FVector& Pos, const FQuat& Rest)
	{
		UStaticMeshComponent* C = Piece(Mesh, RootComponent, false); C->SetRelativeLocationAndRotation(Pos * 100, Rest); for (int32 K = 0; K < C->GetNumMaterials(); K++) if (UMaterialInstanceDynamic** M = BySlot.Find(Meshes[Mesh]->GetStaticMaterials()[K].MaterialSlotName)) C->SetMaterial(K, *M); Solid.Add(C);
		UStaticMeshComponent* G = Piece(Mesh, C, false); G->SetCastShadow(false); for (int32 K = 0; K < G->GetNumMaterials(); K++) G->SetMaterial(K, VeilMat); Veil.Add(G);
		// 迷彩要知道「最前面那層」有多遠。引擎不讓半透明材質寫自訂深度（也不報錯），所以另放一份不透明的，只寫自訂深度，不畫、也不擋後面的東西
		UStaticMeshComponent* D = Piece(Mesh, C, false); D->SetCastShadow(false); for (int32 K = 0; K < D->GetNumMaterials(); K++) D->SetMaterial(K, UMaterial::GetDefaultMaterial(MD_Surface)); D->SetRenderInMainPass(false); D->SetRenderInDepthPass(false); D->SetRenderCustomDepth(true); D->SetVisibility(false); Front.Add(D);
	};
	// 模型的產生器沒有搬位置（網頁也只搬防空武器），網格自己就在機體座標裡
	Add(0, FVector::ZeroVector, FQuat::Identity); int32 N = 0; for (const FPartInfo& P : Parts()) { const int32 M = GAnzuParts[N++].Mesh; PartMesh.Add(M < 0 ? -1 : Solid.Num()); if (P.Kind == TEXT("engine") || P.Kind == TEXT("mainEngine")) Engines.Add(N - 1); if (M >= 0) Add(M, P.Kind == TEXT("core") ? FVector::ZeroVector : P.Pos, P.Rest); }
	const auto Lit = [&](int32 Mesh, int32 Kind) { UStaticMeshComponent* C = Piece(Mesh, RootComponent, true); C->SetUsingAbsoluteLocation(true); C->SetUsingAbsoluteRotation(true); C->SetUsingAbsoluteScale(true); C->SetMaterial(0, Glow(Kind)); C->TranslucencySortPriority = Kind; Shiny.Add(C); };
	for (int32 I = kLaser; I < kFlame; I++) Lit(kAnzuBeam, 7); for (int32 I = 0; I < 8; I++) { Lit(kAnzuFlame, 5); Lit(kAnzuFlame, 6); }
	for (int32 I = 0; I < 2; I++)      // 光束（連三圈）、充能的光球
	{
		UStaticMeshComponent* C = Piece(kAnzuBeam, RootComponent, true); C->SetStaticMesh(Box); C->SetUsingAbsoluteLocation(true); C->SetUsingAbsoluteRotation(true); C->SetUsingAbsoluteScale(true); UMaterialInstanceDynamic* M = UMaterialInstanceDynamic::Create(ShockBase, this); M->SetScalarParameterValue(TEXT("Kind"), float(I)); C->SetMaterial(0, M); C->SetBoundsScale(1); C->TranslucencySortPriority = I - 9; Shock.Add(C);      // 負的：玩家的尾焰、白霧在它前面，後畫；ANZU 的雲頂尾流（-10）在它後面，先畫
	 ShockMat.Add(M);
	}
	check(Shiny.Num() == kShiny && Engines.Num() == 8);
	for (int32 I = 0; I < 8; I++)
	{
		UInstancedStaticMeshComponent* C = NewObject<UInstancedStaticMeshComponent>(this); C->SetMobility(EComponentMobility::Movable); C->SetupAttachment(RootComponent); C->SetUsingAbsoluteLocation(true); C->SetUsingAbsoluteRotation(true); C->SetStaticMesh(Meshes[kAnzuDebris + I]); C->SetMaterial(0, Bit);
		C->NumCustomDataFloats = 3; C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->SetCastShadow(false); C->bVisibleInReflectionCaptures = false; C->bVisibleInRealTimeSkyCaptures = false; C->bAffectDistanceFieldLighting = false; C->RegisterComponent(); Bits.Add(C);
	}
	for (int32 I = 0; I < 4; I++)
	{
		UPointLightComponent* L = NewObject<UPointLightComponent>(this); L->SetupAttachment(RootComponent); L->SetUsingAbsoluteLocation(true); L->SetUsingAbsoluteRotation(true); L->SetMobility(EComponentMobility::Movable); L->IntensityUnits = ELightUnits::Candelas; L->bUseInverseSquaredFalloff = true;
		L->SetCastShadows(false); L->LightColor = FColor(0xf0, 0xf7, 0xff); L->SetVisibility(false); L->RegisterComponent(); Lamps.Add(L);
	}
	Wake = NewObject<UProceduralMeshComponent>(this); Wake->SetupAttachment(RootComponent); Wake->SetUsingAbsoluteLocation(true); Wake->SetUsingAbsoluteRotation(true); Wake->SetMobility(EComponentMobility::Movable); Wake->SetCollisionEnabled(ECollisionEnabled::NoCollision); Wake->SetCastShadow(false);
	Wake->bVisibleInReflectionCaptures = false; Wake->bVisibleInRealTimeSkyCaptures = false; Wake->bAffectDistanceFieldLighting = false; Wake->TranslucencySortPriority = -10; Wake->RegisterComponent(); WakeMat = UMaterialInstanceDynamic::Create(Trail, this); if (Env) WakeMat->SetTextureParameterValue(TEXT("Env"), Env); Wake->SetMaterial(0, WakeMat);
	if (!FAzrPrewarm::Get().Done()) FAzrPrewarm::Get().Add(WarmAnzu);      // 換到第二關再載一次時，材質一直留著，著色器都在
	return true;
}

void AAzrAnzu::Shine(UStaticMeshComponent* C, UMaterialInstanceDynamic* M, const FVector& AtM, const FQuat& Q, const FVector& Scale, const FVector4& A)
{
	C->SetWorldTransform(FTransform(Q, AtM * 100, Scale)); C->SetVisibility(true); M->SetVectorParameterValue(TEXT("A"), A);
	M->SetVectorParameterValue(TEXT("AxisX"), Dir4(Q.GetAxisX())); M->SetVectorParameterValue(TEXT("AxisY"), Dir4(Q.GetAxisY())); M->SetVectorParameterValue(TEXT("AxisZ"), Dir4(Q.GetAxisZ()));
}

/** 震盪束、充能的光球、射出時的震波（update 裡 V.on 那一段）。樣子全在 AzrShock.ush */
void AAzrAnzu::DrawBeam(const FAnzuLook& L)
{
	const FAnzuLook::FBeam& B = L.Beam; const FQuat Q = FRotationMatrix::MakeFromX(B.Dir).ToQuat();
	const auto Box = [&](int32 I, double From, double To, double Half, const FVector4& A)      // 沿光束 From～To、半寬 Half 的方塊（公尺；引擎的方塊邊長正好 1 公尺）
	{
		UMaterialInstanceDynamic* M = ShockMat[I]; Shine(Shock[I], M, B.From + B.Dir * ((From + To) / 2), Q, FVector(To - From, Half * 2, Half * 2), A); M->SetVectorParameterValue(TEXT("From"), Dir4(B.From * 100, I == 0 ? B.Sea : 0));
	};
	if (B.Charge > 0) Box(1, -B.Radius * 4.2, B.Radius * 4.2, B.Radius * 4.2, FVector4(B.Radius, 0, B.Charge, FMath::Fmod(L.Time, 600.0)));
	if (B.K <= 0) return; const bool Rings = B.Age < 3.8 && CVarShockRings.GetValueOnGameThread() != 0;      // 三圈、出口強光和光束在同一個方塊裡一起排遠近（AzrShock_Shot），不再另外疊一個
	Box(0, -B.Radius * (Rings ? 22 : 2), B.Sea > 0 ? FMath::Min(B.Length, B.Sea + B.Radius * 24) : B.Length, B.Radius * 20, FVector4(B.Radius, Rings ? B.Length : -B.Length, B.K, B.Age));      // 20＝5 倍半徑的光暈 × 剛射出時的 3.95；強光最寬 19
}

/** 雲頂的 V 字尾流：沿航跡一條帶子，兩側各一點（CloudWake.update） */
void AAzrAnzu::DrawWake(const FAnzuLook& L)
{
	const int32 N = L.Wake.Num(); if (N < 2) { Wake->SetVisibility(false); return; }
	TArray<FVector> P, Nm; TArray<FVector2D> U0, U1, None; TArray<int32> I; const double Tail = L.Wake.Last().Age; const FVector2D O = L.Wake[0].At;
	for (int32 K = 0; K < N; K++)
	{
		const auto& W = L.Wake[K]; const double Hw = L.WakeHull + W.Age * .08, Ext = Hw + 4 * (110 + W.Age * .02) + 200, A = W.K * FMath::Min(1.0, (Tail - W.Age) / 400); const FVector2D R(-W.Dir.Y, W.Dir.X);
		for (int32 S = 1; S >= -1; S -= 2) { const FVector2D Q = (W.At - O + R * (Ext * S)) * 100; P.Add(FVector(Q.X, Q.Y, W.Z * 100)); Nm.Add(FVector::UpVector); U0.Add({Ext * S, Hw}); U1.Add({W.Age, A}); }
		if (K) { const int32 V = K * 2; I.Append({V - 2, V, V - 1, V - 1, V, V + 1}); }
	}
	Wake->SetWorldLocation(FVector(O.X, O.Y, 0) * 100); Wake->CreateMeshSection_LinearColor(0, P, I, Nm, U0, U1, None, None, TArray<FLinearColor>(), TArray<FProcMeshTangent>(), false); Wake->SetVisibility(true); WakeMat->SetScalarParameterValue(TEXT("Time"), float(FMath::Fmod(L.Time, 3600.0)));
}

void AAzrAnzu::Draw(const FAnzuLook& L, double White)
{
	if (Solid.IsEmpty()) return;
	const FVector At = L.Body.GetLocation(); const FQuat Q = L.Body.GetRotation(); RootComponent->SetWorldLocationAndRotation(At * 100, Q);
	const bool bBody = L.bShow && L.Show > .03 && L.Open > .0005, bVeil = L.Cloak > .02 && L.Open < .9995; const FVector4 Skin(L.Open, L.Sweep, L.Rush, L.Heal); const float T = float(FMath::Fmod(L.Time, 1000.0));
	const auto Part = [&](int32 S, bool bOn) { Solid[S]->SetVisibility(bBody && bOn); Veil[S]->SetVisibility(bVeil && bOn); Front[S]->SetVisibility(bVeil && bOn); };
	Part(0, true);
	for (int32 I = 0; I < PartMesh.Num(); I++) if (const int32 S = PartMesh[I]; S >= 0)
	{
		Part(S, !L.Seen.IsValidIndex(I) || L.Seen[I]);
		// 網頁繞節點的 z 轉；引擎的 X＝網頁的 −z，左右手也反過來，兩個負號抵銷
		if (Parts()[I].Kind == TEXT("aagun") && L.Yaw.IsValidIndex(I)) Solid[S]->SetRelativeRotation(Parts()[I].Rest * FQuat(FVector::ForwardVector, L.Yaw[I]));
	}
	if (bBody)
	{
		const int32 N = FMath::Min(L.Spots.Num(), kSpotMax); bool bNew = N != Was.Num(); for (int32 I = 0; I < N && !bNew; I++) bNew = L.Spots[I].At != Was[I].At || L.Spots[I].Look != Was[I].Look;
		if (bNew)
		{
			Was = L.Spots; Was.SetNum(N); FVector4f* D = new FVector4f[kSpotMax * 2]; for (int32 I = 0; I < kSpotMax; I++) { D[I] = I < N ? Was[I].At : FVector4f(0, 0, 0, 0); D[kSpotMax + I] = I < N ? Was[I].Look : FVector4f(0, 0, 0, 0); }
			FUpdateTextureRegion2D* R = new FUpdateTextureRegion2D(0, 0, 0, 0, kSpotMax, 2); Spots->UpdateTextureRegions(0, 1, R, kSpotMax * sizeof(FVector4f), sizeof(FVector4f), reinterpret_cast<uint8*>(D), [](uint8* S, const FUpdateTextureRegion2D* Rg) { delete[] reinterpret_cast<FVector4f*>(S); delete Rg; });
		}
		// 只有整片雲海的天空（第 0 份雲海、第 3 份雷雨）；掉到雲頂附近就漸漸沒有【提案】
		const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); const int32 SkyN = Dir ? Dir->CurrentSky() : -1;
		const float Bounce = SkyN == 0 || SkyN == 3 ? FMath::Max(CVarBounce.GetValueOnGameThread(), 0.f) * float(FMath::SmoothStep(2500.0, 4000.0, At.Z)) * Dir->SunUnderGreyLid() : 0.f;      // 頭上有灰雲時，雲頂收到的陽光也只剩那幾成
		const float Vivid = CVarVivid.GetValueOnGameThread() > 0 && Dir ? FMath::Clamp(1.f / FMath::Max(Dir->ScreenSaturation(), .1f), 1.f, 2.5f) : 1.f;      // 天空把整個畫面的顏色收淡（雷雨五成），六角格的藍光先補回來
		static const FPartInfo* Core = Parts().FindByPredicate([](const FPartInfo& P) { return P.Kind == TEXT("core"); });
		for (UMaterialInstanceDynamic* M : Skins)
		{
			M->SetVectorParameterValue(TEXT("RootAt"), Dir4(At * 100)); M->SetVectorParameterValue(TEXT("AxisX"), Dir4(Q.GetAxisX())); M->SetVectorParameterValue(TEXT("AxisY"), Dir4(Q.GetAxisY())); M->SetVectorParameterValue(TEXT("AxisZ"), Dir4(Q.GetAxisZ()));
			M->SetVectorParameterValue(TEXT("State"), L.State); M->SetVectorParameterValue(TEXT("ChargeAt"), FVector4(Core->Pos.Y, Core->Pos.Z, -Core->Pos.X, 0)); M->SetScalarParameterValue(TEXT("Time"), T); M->SetScalarParameterValue(TEXT("SpotCount"), float(N)); M->SetVectorParameterValue(TEXT("Cloak"), Skin); M->SetVectorParameterValue(TEXT("Span"), Span); M->SetScalarParameterValue(TEXT("Bounce"), Bounce); M->SetScalarParameterValue(TEXT("Vivid"), Vivid); M->SetScalarParameterValue(TEXT("Paint"), FMath::Clamp(CVarPaint.GetValueOnGameThread(), 0.f, 1.f)); M->SetScalarParameterValue(TEXT("Show"), float(L.Show >= .999 ? 1.01 : L.Show));
		}
	}
	if (bVeil)
	{
		VeilMat->SetVectorParameterValue(TEXT("RootAt"), Dir4(At * 100)); VeilMat->SetVectorParameterValue(TEXT("AxisX"), Dir4(Q.GetAxisX())); VeilMat->SetVectorParameterValue(TEXT("AxisY"), Dir4(Q.GetAxisY())); VeilMat->SetVectorParameterValue(TEXT("AxisZ"), Dir4(Q.GetAxisZ())); VeilMat->SetVectorParameterValue(TEXT("Cloak"), Skin); VeilMat->SetVectorParameterValue(TEXT("Span"), Span);
		VeilMat->SetScalarParameterValue(TEXT("Time"), T); VeilMat->SetScalarParameterValue(TEXT("Gate"), float(L.Cloak)); VeilMat->SetScalarParameterValue(TEXT("Glass"), CVarVeilGlass.GetValueOnGameThread() * float(L.VeilFar)); VeilMat->SetScalarParameterValue(TEXT("Lit"), CVarVeilLit.GetValueOnGameThread() * float(L.VeilFar));
	}
	for (UStaticMeshComponent* C : Shiny) C->SetVisibility(false); for (UStaticMeshComponent* C : Shock) C->SetVisibility(false);
	for (int32 I = 0; I < Engines.Num(); I++)      // 尾焰：粗細照部件的命中半徑（buildFlames）
	{
		const FPartInfo& P = Parts()[Engines[I]]; const double Seen = FMath::Clamp((L.Open * 1.02 - .07 - .88 * (-P.Pos.X - Span.X) / FMath::Max(1.0, double(Span.Y))) * 14, 0.0, 1.0);      // 現形掃到這具引擎之前，火不能先亮
		const double K = (L.Flame.IsValidIndex(I) ? L.Flame[I] : 0) * FMath::Lerp(1.0, Seen, double(L.Sweep)); if (K <= .03) continue; const bool bMain = P.Kind == TEXT("mainEngine"); const double Hit = L.Yaw.IsValidIndex(Engines[I]) ? L.Yaw[Engines[I]] : 20;      // 引擎的 Yaw 欄借放命中半徑
		const double R = Hit * (bMain ? .5 : .42), Len = R * (bMain ? 6 : 4.5); const FVector Mouth = At + Q.RotateVector(P.Pos - FVector(Hit * kEngineR, 0, 0));
		for (int32 J = 0; J < 2; J++) Shine(Shiny[kFlame + I * 2 + J], ShinyMat[kFlame + I * 2 + J], Mouth, Q, FVector(Len * (J ? .8 : 1.15), R * (J ? 1 : .55), R * (J ? 1 : .55)), FVector4(K, T, 0, 0));
	}
	DrawBeam(L);
	for (int32 I = 0; I < FMath::Min(kFlame - kLaser, L.Lasers.Num()); I++)
	{
		const auto& Z = L.Lasers[I]; const FVector D = Z.To - Z.From; const double Len = FMath::Max(1.0, D.Size()); UMaterialInstanceDynamic* M = ShinyMat[kLaser + I]; Shine(Shiny[kLaser + I], M, Z.From, FRotationMatrix::MakeFromX(D).ToQuat(), FVector(Len, Z.R, Z.R), FVector4(Z.K, T + Z.Seed, Z.bFlare ? 1 : 0, Len));
	}
	for (int32 I = 0; I < Lamps.Num(); I++)
	{
		const bool bOn = I < L.Lights.Num() && L.Lights[I].Candela > 1; Lamps[I]->SetVisibility(bOn); if (!bOn) continue; const FAnzuLook::FLight& Z = L.Lights[I];
		// 光束的每一段是引擎的膠囊光（光源沿元件自己的 Z 軸），漫射照線光源的解析解積分。長度不能超過 655 公尺：海、座艙罩讀的那份燈光資料把長度存成半精度（上限 65,504 公分），超過變無限大，海會算出壞點
		Lamps[I]->SetWorldLocationAndRotation(Z.At * 100, FRotationMatrix::MakeFromZ(Z.Dir).ToQuat()); Lamps[I]->SetSourceLength(float(FMath::Min(Z.Len, 650.0) * 100)); Lamps[I]->SetSourceRadius(float(Z.R * 100)); Lamps[I]->SetAttenuationRadius(float(L.Lights[I].Range * 100)); Lamps[I]->SetIntensity(float(L.Lights[I].Candela * .36 * White));      // 近乎白、帶一點點淡藍（導演 1/1 14:16「照到飛機跟雲的藍光換成白光」、14:17「光線也這樣調整」）。.36：白光比原本的藍 #5c9cff 亮 2.8 倍，乘回去，照出來一樣亮
	}
	DrawWake(L);
	TArray<FTransform> X[8]; TArray<FVector3f> Col[8]; for (const auto& B : L.Bits) if (B.Kind >= 0 && B.Kind < 8) { FTransform M = B.At; M.ScaleTranslation(100.0); X[B.Kind].Add(M); Col[B.Kind].Add(B.Colour); }
	for (int32 K = 0; K < 8; K++)
	{
		UInstancedStaticMeshComponent* C = Bits[K]; const int32 N = X[K].Num(); if (N == 0) { if (C->GetInstanceCount()) C->ClearInstances(); continue; }
		if (C->GetInstanceCount() != N) { C->ClearInstances(); C->AddInstances(X[K], false, true); } else C->BatchUpdateInstancesTransforms(0, X[K], true, false, true);
		for (int32 I = 0; I < N; I++) C->SetCustomData(I, MakeArrayView(&Col[K][I].X, 3), false); C->MarkRenderStateDirty();
	}
}

void AAzrAnzu::Warm(const FVector& EyeCm, const FVector& Ahead, double White)
{
	if (Solid.IsEmpty() || !FAzrPrewarm::Get().Drawing()) return;
	const FVector O = EyeCm / 100 + Ahead * 2500 + FVector(0, GFrameCounter % 4 < 2 ? .2 : 0, 0); FAnzuLook L; L.bShow = true; L.Body = FTransform(FRotationMatrix::MakeFromX(Ahead).ToQuat(), O); L.Show = .5; L.Cloak = 1; L.Open = .5; L.Rush = 1; L.Heal = .5; L.Time = double(GFrameCounter) / 60; L.State = FVector4(.5, .5, .5, .5);
	L.Spots.Add({FVector4f(0, 0, 0, 60), FVector4f(.1f, .8f, 3, 1)}); L.Flame.Init(1, 8); L.Beam.K = 1; L.Beam.Charge = .5; L.Beam.From = O; L.Beam.Dir = Ahead; L.Beam.Radius = 91; L.Beam.Length = 5000; L.Beam.Age = .6; L.Lasers.Add({O, O + Ahead * 500, 1}); for (int32 I = 0; I < 4; I++) L.Lights.Add({O - Ahead * (I ? 2400.0 : 1000.0), 3, 8000, Ahead, 650, 45});
	for (int32 I = 0; I < 8; I++) { L.Bits.Add({I, FTransform(FQuat::Identity, O + FVector(0, I * 10, 60), FVector(5)), FVector3f(.1f, .1f, .1f)}); }
	for (int32 I = 0; I < 5; I++) L.Wake.Add({FVector2D(O) - FVector2D(Ahead) * (I * 120.0), FVector2D(Ahead).GetSafeNormal(), I * 120.0, 1, O.Z - 100}); Draw(L, White); FAzrPrewarm::Get().Mark(WarmAnzu);
}
