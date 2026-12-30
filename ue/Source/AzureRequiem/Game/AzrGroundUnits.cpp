// AAzrGroundUnits 實作。數字後面沒有註明的都照 GroundView.ts
#include "Game/AzrGroundUnits.h"

#include "AzrBoom.h"
#include "AzrPrewarm.h"
#include "AzrWeatherDirector.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "HAL/IConsoleManager.h"
#include "Engine/TextureRenderTargetCube.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "ProceduralMeshComponent.h"
#include "Sim/AzrGround.h"
#include "Sim/AzrSim.h"
#include "Sim/AzrTerrain.h"

using azr::sim::GroundUnit;
using azr::sim::Vector3;

namespace
{
const TCHAR* const WarmGround = TEXT("防空砲、飛彈車、艦艇的模型");
const TCHAR* const WarmTrail = TEXT("艦艇的航跡");
enum { Gun, Sam, Ship, Kinds };
const TCHAR* const Names[Kinds] = {TEXT("AaGun"), TEXT("Sam"), TEXT("Ship")};
constexpr int32 MainCap = 640, SideCap = 64, VertCap = (MainCap + 2 * SideCap) * 2;      // 一條航跡：中央 601～602 點、兩側各 54 點左右；頂點數固定，只更新內容
constexpr double WakeZ = .35, WakeLift = 7;      // 帶子平躺在 .35 m，海浪會高過它。整片以鏡頭為中心縮近，縮到離海 7 m 高【提案】（4 m 時浪頭還會戳出來）：畫面上的位置一點都不變，只有前後關係往前，浪蓋不掉、船身照樣擋得住
constexpr float Rough[Kinds] = {1.f, .5f, 1.f}, Bump[Kinds] = {1.f, 1.f, .5175f}, Glow[Kinds] = {0.f, 0.f, .2694f};      // glb 裡的係數；金屬感網頁版一律壓到 .35 以下
FVector D(const Vector3& V) { return FVector(-V.z, V.x, V.y); }      // 網頁座標（東、上、南）→ 北、東、上
azrw::fx::P3 P(double X, double Y, double Z) { return {-Z, X, Y}; }
int32 KindOf(const GroundUnit& G) { return G.kind == "ship" ? Ship : G.kind == "sam" ? Sam : G.kind == "aagun" ? Gun : INDEX_NONE; }
void Plain(UPrimitiveComponent* C) { C->SetMobility(EComponentMobility::Movable); C->SetCollisionEnabled(ECollisionEnabled::NoCollision); C->bVisibleInRealTimeSkyCaptures = false; C->bVisibleInReflectionCaptures = false; C->bAffectDistanceFieldLighting = false; C->SetHiddenInSceneCapture(true); }      // 機身反射的那張小圖不用再畫一次地面單位
// 測試、錄影用，平常都是空的。「種類 第幾台」：gun／sam／ship，0 起算
TAutoConsoleVariable<FString> CVarLook(TEXT("azr.TestGround"), TEXT(""), TEXT("鏡頭盯著一台：種類 第幾台 距離m 方位度 仰角度，例如 sam 0 120 40 15"));
TAutoConsoleVariable<FString> CVarHit(TEXT("azr.TestGroundHit"), TEXT(""), TEXT("打壞一台：種類 第幾台 開場第幾秒"));
TAutoConsoleVariable<FString> CVarNuke(TEXT("azr.TestGroundNuke"), TEXT(""), TEXT("在一台旁邊引爆核彈：種類 第幾台 往東幾m 高度m 開場第幾秒"));
TAutoConsoleVariable<FString> CVarFlip(TEXT("azr.TestGroundFlip"), TEXT(""), TEXT("從側面掀翻一台，不引爆核彈（煙會把沉船整個蓋住）：種類 第幾台 開場第幾秒"));
TAutoConsoleVariable<FString> CVarFly(TEXT("azr.TestGroundFly"), TEXT(""), TEXT("把自機搬到離一台這麼遠、對準它飛：種類 第幾台 距離m 比它高幾m 從哪個方位來（度，-1＝自己找沒有山擋住的）"));
int32 KindNamed(const FString& S) { return S == TEXT("gun") ? Gun : S == TEXT("sam") ? Sam : S == TEXT("ship") ? Ship : INDEX_NONE; }
TArray<FString> Words(const TAutoConsoleVariable<FString>& V, bool bOnce) { TArray<FString> W; const FString S = V.GetValueOnGameThread(); if (S.IsEmpty()) return W; S.ParseIntoArrayWS(W); if (bOnce) const_cast<TAutoConsoleVariable<FString>&>(V)->Set(TEXT(""), ECVF_SetByConsole); while (W.Num() < 5) W.Add(TEXT("0")); return W; }
}  // namespace

AAzrGroundUnits::AAzrGroundUnits()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root")); RootComponent->SetMobility(EComponentMobility::Movable);
}

bool AAzrGroundUnits::Build(UTextureRenderTargetCube* Env)
{
	const auto Path = [](const FString& N) { return FString::Printf(TEXT("/Game/AzrWeather/GroundUnits/%s.%s"), *N, *N); };
	UMaterialInterface *M = LoadObject<UMaterialInterface>(nullptr, *Path(TEXT("M_AzrGroundUnit"))), *W = LoadObject<UMaterialInterface>(nullptr, *Path(TEXT("M_AzrWake"))); if (!M || !W) return false;
	for (int32 K = 0; K < Kinds; K++)
	{
		UStaticMesh* S = LoadObject<UStaticMesh>(nullptr, *Path(FString::Printf(TEXT("SM_AzrGround_%02d"), K))); if (!S) return false; Meshes.Add(S);
		for (const bool bBurnt : {false, true})
		{
			UMaterialInstanceDynamic* I = UMaterialInstanceDynamic::Create(M, this);
			for (const TCHAR* T : {TEXT("Base"), TEXT("Orm"), TEXT("Normal"), TEXT("Glow")})
			{
				if (K != Ship && FCString::Strcmp(T, TEXT("Glow")) == 0) continue;
				UTexture* X = LoadObject<UTexture>(nullptr, *Path(FString::Printf(TEXT("T_Azr%s%s"), Names[K], T))); if (!X) return false; I->SetTextureParameterValue(T, X);
			}
			I->SetScalarParameterValue(TEXT("Burn"), bBurnt); I->SetScalarParameterValue(TEXT("Rough"), bBurnt ? FMath::Max(.6f, Rough[K]) : Rough[K]); I->SetScalarParameterValue(TEXT("Bump"), Bump[K]); I->SetScalarParameterValue(TEXT("GlowK"), Glow[K]); Mats.Add(I);
		}
	}
	WakeMat = UMaterialInstanceDynamic::Create(W, this); if (Env) WakeMat->SetTextureParameterValue(TEXT("Env"), Env);
	FAzrPrewarm::Get().Add(WarmGround); FAzrPrewarm::Get().Add(WarmTrail); return true;
}

UStaticMeshComponent* AAzrGroundUnits::NewUnit() { UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetupAttachment(RootComponent); Plain(C); C->SetVisibility(false); C->RegisterComponent(); return C; }

UProceduralMeshComponent* AAzrGroundUnits::NewWake()
{
	UProceduralMeshComponent* C = NewObject<UProceduralMeshComponent>(this); C->SetupAttachment(RootComponent); Plain(C); C->SetCastShadow(false); C->TranslucencySortPriority = -10;      // 躺在海面上：煙、水花、爆炸都在它上面
	TArray<FVector> V, N; TArray<FVector2D> U; TArray<int32> I; V.Init(FVector::ZeroVector, VertCap); N.Init(FVector::UpVector, VertCap); U.Init(FVector2D::ZeroVector, VertCap);
	int32 At = 0; for (const int32 Cap : {MainCap, SideCap, SideCap}) { for (int32 K = 0; K + 1 < Cap; K++) { const int32 Q = (At + K) * 2; I.Append({Q, Q + 1, Q + 2, Q + 1, Q + 3, Q + 2}); } At += Cap; }
	C->CreateMeshSection(0, V, I, N, U, TArray<FColor>(), TArray<FProcMeshTangent>(), false); C->SetMaterial(0, WakeMat); C->SetVisibility(false); C->RegisterComponent(); return C;
}

void AAzrGroundUnits::Paint(int32 I, bool bBurnt) { const int32 K = Units[I].Kind; Pool[I]->SetStaticMesh(Meshes[K]); Pool[I]->SetMaterial(0, Mats[K * 2 + bBurnt]); }
/** 換了一批（新的一場、從打靶場回來）：元件重新對上 */
void AAzrGroundUnits::Ready()
{
	while (Pool.Num() < Units.Num()) Pool.Add(NewUnit()); while (WakePool.Num() < Wakes.Num()) WakePool.Add(NewWake());
	for (int32 I = 0; I < Pool.Num(); I++) { Pool[I]->SetVisibility(false); if (I < Units.Num()) { Units[I].bPlaced = Units[I].bShown = false; Paint(I, Units[I].bDead); } }
	for (int32 I = 0; I < WakePool.Num(); I++) { WakePool[I]->SetVisibility(false); if (I < Wakes.Num()) Wakes[I]->bFresh = true; }
}
/** 核爆貼著海面往外推的那圈（半徑同 AzrNukeShow.h 的 surgeR）掃過的地方：白沫被捲掉。不藏的話，人在煙裡會看見黑色的航跡浮在火光上【提案】 */
bool AAzrGroundUnits::Swept(double X, double Z) const { for (const FBlast& B : Blasts) if (FMath::Square(X - B.X) + FMath::Square(Z - B.Z) < FMath::Square(7000 * (1 - FMath::Exp(-FMath::Max(0., B.Age - .8) / 9)))) return true; return false; }
void AAzrGroundUnits::Clear() { Blasts.Reset(); Units.Reset(); Wakes.Reset(); SavedUnits.Reset(); SavedWakes.Reset(); Ready(); }
void AAzrGroundUnits::Stash() { if (SavedUnits.IsEmpty()) { SavedUnits = MoveTemp(Units); SavedWakes = MoveTemp(Wakes); } Units.Reset(); Wakes.Reset(); }      // 打靶場裡重來：先前收好的那一場不能蓋掉
void AAzrGroundUnits::Resume() { Units = MoveTemp(SavedUnits); Wakes = MoveTemp(SavedWakes); SavedUnits.Reset(); SavedWakes.Reset(); Ready(); }

void AAzrGroundUnits::Begin(azr::sim::Sim& Sim)
{
	Units.Reset(); Wakes.Reset(); Blasts.Reset(); if (Meshes.Num() < Kinds) return;
	for (azr::sim::Aircraft* A : Sim.ground)
	{
		GroundUnit* G = A->asGround(); if (!G || G->bossPart) continue; const int32 K = KindOf(*G); if (K == INDEX_NONE) continue;      // 打靶場的標靶、第二關大型機的部件別人畫
		FUnit& U = Units.AddDefaulted_GetRef(); U.G = G; U.Kind = K; U.LandZ = K == Ship ? 0 : azr::sim::terrainHeight(G->pos().x, G->pos().z) - .3;      // 略為埋進地裡，不會浮空
		if (K == Ship && G->path && G->path->r != 0) { U.Wake = Wakes.Add(MakeUnique<FWake>()); Wakes[U.Wake]->W.Start(G->path->cx, G->path->cz, G->path->r, G->path->a, G->path->dir, azr::sim::GROUND().ship.speed, Sim.time); }      // 停泊的沒有航跡
	}
	Ready();
}

/** 網頁版：整台轉到 yaw；被震波掀的再繞 tiltAxis 轉。網頁和引擎的座標互為鏡像，角度要反號 */
FQuat AAzrGroundUnits::Pose(const FUnit& U) const
{
	const FQuat Turn(FVector::UpVector, U.G->yaw); if (U.G->tilt != 0) return FQuat(D(U.G->tiltAxis), -U.G->tilt) * Turn;
	return U.bDead ? FQuat(FVector::RightVector, -U.LeanX) * Turn * FQuat(FVector::ForwardVector, U.LeanZ) : Turn;      // 燒毀的歪一點
}

void AAzrGroundUnits::Step(const azr::sim::Sim& Sim, double Dt, AAzrBoom* Boom)
{
	for (FBlast& B : Blasts) B.Age += Dt; Blasts.RemoveAll([](const FBlast& B) { return B.Age > 150; });      // 煙 150 秒散光
	for (const auto& W : Sim.nukeWaves) if (W.t < .1 && !Blasts.ContainsByPredicate([&W](const FBlast& B) { return B.X == W.p.x && B.Z == W.p.z && B.Age < 1; })) Blasts.Add({W.p.x, W.p.z, W.t});
	for (int32 I = 0; I < Units.Num(); I++)
	{
		FUnit& U = Units[I]; const GroundUnit& G = *U.G; const FVector At(-G.pos().z, G.pos().x, U.LandZ); U.bFar = FVector::DistSquared(At, Eye) > FMath::Square(U.Kind == Ship ? 60000. : 25000.);
		if (!G.alive && !U.bDead) { U.bDead = true; U.DeadAt = 0; U.LeanZ = FMath::FRandRange(-.12, .12); U.LeanX = FMath::FRandRange(-.08, .08); U.bPlaced = false; Paint(I, true); }
		if (!Boom) continue;
		if (U.bDead)      // 黑煙柱：地面 180 秒、艦艇 240 秒，最後 15 秒漸弱
		{
			U.DeadAt += Dt; const double Life = U.Kind == Ship ? 240 : 180; if (U.DeadAt < Life) Boom->Sim.SmokeColumn({At.X, At.Y, U.LandZ - G.sink + (U.Kind == Ship ? 14 : 6)}, U.Kind == Ship ? 2.2 : 1, Dt, FMath::Min(1.0, (Life - U.DeadAt) / 15));
		}
		else if (U.Kind == Ship && !U.bFar && G.state.speed > .5 && !G.flipped && !Swept(G.pos().x, G.pos().z))
			azrwake::Spray(G.pos().x, G.pos().z, G.yaw, [] { return double(FMath::FRand()); }, [Boom](double X, double Y, double Z, double Vx, double Vy, double Vz, double L, double S0, double S1, double R, double Gn, double B, double A, double Drag, double Rise) { Boom->Sim.Emit(azrw::fx::Smoke, P(X, Y, Z), P(Vx, Vy, Vz), L, S0, S1, R, Gn, B, A, Drag, Rise); });
	}
	for (const FUnit& U : Units) if (U.Wake != INDEX_NONE) Wakes[U.Wake]->bFresh |= Wakes[U.Wake]->W.Step(Sim.time, Dt, U.G->active(), U.G->pos().x, U.G->pos().z, U.G->yaw);
}

void AAzrGroundUnits::Upload(int32 I, const FVector& EyeM)
{
	const azrwake::Wake& W = Wakes[I]->W; const int32 Main = int32(W.pts.size()) + 1, Side = (int32(W.v.size()) / 2 - Main) / 2; if (Main < 2 || Side < 1) return;
	const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); const bool bNuke = Dir && Dir->HasNuke();
	TArray<FVector> V; TArray<FVector2D> U; V.SetNumUninitialized(VertCap); U.SetNumUninitialized(VertCap); int32 From = 0, To = 0;
	const int32 Have[] = {Main, Side, Side}, Cap[] = {MainCap, SideCap, SideCap};
	for (int32 S = 0; S < 3; S++)
	{
		const int32 N = FMath::Min(Have[S], Cap[S]);
		for (int32 K = 0; K < Cap[S]; K++)      // 用不到的點都疊在最後一點上
		{
			const int32 Q = (From + FMath::Min(K, N - 1)) * 2; float Hide = 1;
			if (bNuke && K < N) { const azrwake::Vert &A = W.v[Q], &B = W.v[Q + 1]; Hide = Swept((A.x + B.x) / 2, (A.z + B.z) / 2) ? 0.f : float(1 - Dir->NukeCover(EyeM, FVector(-(A.z + B.z) / 2, (A.x + B.x) / 2, A.y))); }      // 在蕈狀雲後面
			for (const int32 E : {0, 1}) { const azrwake::Vert& A = W.v[Q + E]; V[(To + K) * 2 + E] = FVector(-A.z, A.x, A.y) * 100; U[(To + K) * 2 + E] = FVector2D(A.a * Hide, A.s); }
		}
		From += Have[S]; To += Cap[S];
	}
	WakePool[I]->UpdateMeshSection(0, V, TArray<FVector>(), U, TArray<FColor>(), TArray<FProcMeshTangent>());
}

void AAzrGroundUnits::HideWarm() { for (UStaticMeshComponent* C : WarmUnits) if (C->GetVisibleFlag()) C->SetVisibility(false); if (WarmWake && WarmWake->GetVisibleFlag()) WarmWake->SetVisibility(false); }

void AAzrGroundUnits::Draw(double Back, const FVector& EyeM)
{
	Eye = EyeM; HideWarm();
	for (int32 I = 0; I < Units.Num(); I++)
	{
		FUnit& U = Units[I]; const GroundUnit& G = *U.G; const bool bTilted = G.tilt != 0 || G.sink > 0;
		if (!U.bDead || bTilted || !U.bPlaced)      // 燒毀的停在原地
		{
			const FQuat Q = Pose(U); FVector At(-G.pos().z, G.pos().x, U.LandZ - G.sink); if (U.Kind == Ship && G.alive) At += FVector(FMath::Cos(G.yaw), FMath::Sin(G.yaw), 0) * (G.state.speed * Back);
			const FTransform T(Q, At * 100); if (!U.bPlaced || !T.Equals(U.At, 1e-6)) { U.At = T; Pool[I]->SetWorldTransform(T); } U.bPlaced = true;
		}
		const bool bSee = !U.bFar; if (bSee != U.bShown) { U.bShown = bSee; Pool[I]->SetVisibility(bSee); }
		if (U.Wake == INDEX_NONE) continue; UProceduralMeshComponent* C = WakePool[U.Wake];
		const bool bSail = G.active() && !G.flipped; if (C->GetVisibleFlag() != bSail) C->SetVisibility(bSail); if (bSail && Wakes[U.Wake]->bFresh && !Wakes[U.Wake]->W.v.empty()) { Wakes[U.Wake]->bFresh = false; Upload(U.Wake, EyeM); }
	}
	const double K = FMath::Clamp((WakeLift - WakeZ) / FMath::Max(EyeM.Z - WakeZ, .01), 0., .5); for (int32 I = 0; I < Wakes.Num(); I++) if (WakePool[I]->GetVisibleFlag()) WakePool[I]->SetWorldTransform(FTransform(FQuat::Identity, EyeM * (100 * K), FVector(1 - K)));
	if (const AAzrWeatherDirector* Dir = Wakes.Num() ? AAzrWeatherDirector::Find(GetWorld()) : nullptr) { Dir->ApplyCloudShadowMap(WakeMat); WakeMat->SetScalarParameterValue(TEXT("ShadowK"), Dir->SunCloudShadowK()); }
}

void AAzrGroundUnits::Warm(const FVector& EyeCm, const FVector& Ahead)
{
	if (Meshes.Num() < Kinds || !FAzrPrewarm::Get().Drawing()) return;
	if (WarmUnits.IsEmpty()) { for (int32 I = 0; I < Kinds * 2; I++) { UStaticMeshComponent* C = NewUnit(); C->SetStaticMesh(Meshes[I / 2]); C->SetMaterial(0, Mats[I]); WarmUnits.Add(C); } WarmWake = NewWake(); }
	const FVector Rt = (FVector::UpVector ^ Ahead).GetSafeNormal(); const double Nudge = GFrameCounter % 2 ? 20 : 0;      // 原來大小、每格挪一點，影子和移動那兩步才會畫到（同 AAzrPlanes::Warm）
	for (int32 I = 0; I < WarmUnits.Num(); I++) { const bool bShip = I / 2 == Ship; WarmUnits[I]->SetWorldTransform(FTransform(EyeCm + Ahead * (bShip ? 60000 : 15000) + Rt * ((I - 2.5) * (bShip ? 12000 : 4000) + Nudge))); WarmUnits[I]->SetVisibility(true); }
	TArray<FVector> V; TArray<FVector2D> U; V.Init(FVector::ZeroVector, VertCap); U.Init(FVector2D(.01, 0), VertCap); const FVector At = EyeCm + Ahead * 8000 - FVector(0, 0, 3000); for (int32 I = 0; I < VertCap; I++) V[I] = At + Rt * (I % 2 ? 2000 : -2000) + Ahead * (FMath::Min(I / 2, MainCap - 1) * 10. + Nudge);
	WarmWake->UpdateMeshSection(0, V, TArray<FVector>(), U, TArray<FColor>(), TArray<FProcMeshTangent>()); WarmWake->SetVisibility(true);
	FAzrPrewarm::Get().Mark(WarmGround); FAzrPrewarm::Get().Mark(WarmTrail);
}

FString AAzrGroundUnits::Report() const
{
	int32 N[Kinds] = {}, Dead[Kinds] = {}, Aim = 0; double Near = 1e9; for (const FUnit& U : Units) { N[U.Kind]++; Aim += !U.bDead && U.G->target; Dead[U.Kind] += U.bDead; Near = FMath::Min(Near, FVector::Dist(U.At.GetLocation() / 100, Eye)); }
	return FString::Printf(TEXT("防空砲 %d（毀 %d）、飛彈車 %d（毀 %d）、艦艇 %d（毀 %d）、盯上目標的 %d、最近的 %.0f m"), N[Gun], Dead[Gun], N[Sam], Dead[Sam], N[Ship], Dead[Ship], Aim, Units.Num() ? Near : 0.0);
}

bool AAzrGroundUnits::TestLook(FVector& EyeM, FRotator& Rot) const
{
	const TArray<FString> W = Words(CVarLook, false); if (W.IsEmpty()) return false; int32 N = FCString::Atoi(*W[1]); const int32 K = KindNamed(W[0]);
	for (const FUnit& U : Units) if (U.Kind == K && N-- == 0)
	{
		const double Tall = K == Ship ? 15 : 10; const FVector At(-U.G->pos().z, U.G->pos().x, U.LandZ + Tall), Way = FRotator(FCString::Atod(*W[4]), FCString::Atod(*W[3]), 0).Vector(); EyeM = At + Way * FCString::Atod(*W[2]);
		EyeM.Z = FMath::Max(EyeM.Z, FMath::Max(0., azr::sim::terrainHeight(EyeM.Y, -EyeM.X)) + 4); Rot = (At - EyeM).Rotation(); return true;
	}
	return false;
}

bool AAzrGroundUnits::TestStep(azr::sim::Sim& Sim, FVector& PosM, double& HeadingDeg)
{
	const auto Find = [this](const TArray<FString>& W) -> GroundUnit* { int32 N = FCString::Atoi(*W[1]); const int32 K = KindNamed(W[0]); for (const FUnit& U : Units) if (U.Kind == K && N-- == 0) return U.G; return nullptr; };
	if (const TArray<FString> W = Words(CVarHit, false); W.Num() && Sim.time >= FCString::Atod(*W[2])) { CVarHit->Set(TEXT(""), ECVF_SetByConsole); if (GroundUnit* G = Find(W)) Sim.damage(*G, 1e6, Sim.player, "missile"); }
	if (const TArray<FString> W = Words(CVarNuke, false); W.Num() && Sim.time >= FCString::Atod(*W[4])) { CVarNuke->Set(TEXT(""), ECVF_SetByConsole); if (const GroundUnit* G = Find(W)) Sim.nukeStrike(Vector3(G->pos().x + FCString::Atod(*W[2]), FCString::Atod(*W[3]), G->pos().z), *Sim.player, *azr::sim::WEAPONS("NUKE")); }
	if (const TArray<FString> W = Words(CVarFlip, false); W.Num() && Sim.time >= FCString::Atod(*W[2])) { CVarFlip->Set(TEXT(""), ECVF_SetByConsole); if (GroundUnit* G = Find(W)) { G->tiltAxis.set(FMath::Sin(G->yaw), 0, -FMath::Cos(G->yaw)); G->tiltV = 1; Sim.blasted.insert(G); } }      // 翻多快由規則接著算（Sim::updateBlast）
	const TArray<FString> W = Words(CVarFly, true); const GroundUnit* G = W.Num() ? Find(W) : nullptr; if (!G) return false;
	double Deg = FCString::Atod(*W[4]); const double Far = FCString::Atod(*W[2]); const auto From = [&](double A, double M) { A = FMath::DegreesToRadians(A); return FVector(-G->pos().z + FMath::Cos(A) * M, G->pos().x + FMath::Sin(A) * M, G->pos().y + FCString::Atod(*W[3])); };
	const auto Seen = [&](double A) { for (double M = Far; M > 300; M -= 300) { const FVector Q = From(A, M); if (Q.Z < azr::sim::terrainHeight(Q.Y, -Q.X) + 100 || !azr::sim::lineOfSight(G->pos().x, G->pos().y + 12, G->pos().z, Q.Y, Q.Z, -Q.X)) return false; } return true; };
	if (Deg < 0) { for (Deg = 0; Deg < 360 && !Seen(Deg); Deg += 10) {} UE_LOG(LogTemp, Display, TEXT("自機從方位 %.0f 度飛過去（360＝四面都有山擋住）"), Deg); }
	PosM = From(Deg, Far); HeadingDeg = FRotator::ClampAxis(Deg + 180); return true;
}
