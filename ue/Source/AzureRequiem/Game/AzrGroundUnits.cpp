// AAzrGroundUnits 實作。數字後面沒有註明的都照 GroundView.ts
#include "Game/AzrGroundUnits.h"

#include "AzrBoom.h"
#include "AzrOceanActor.h"
#include "AzrPrewarm.h"
#include "AzrShipSea.h"
#include "AzrWeatherDirector.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "HAL/IConsoleManager.h"
#include "Engine/TextureRenderTargetCube.h"
#include "EngineUtils.h"
#include "Kismet/KismetMaterialLibrary.h"
#include "Materials/MaterialParameterCollection.h"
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
constexpr double WakeWide = 60;      // 帶子兩邊各多鋪幾公尺：白沫畫在浪真正的位置（AzrWake.ush），從低空斜看時浪頭在畫面上會偏到帶子外面
constexpr double WakeWideMax = 500;      // 遠到一個像素比航跡還寬時，跟著像素鋪寬，最多這麼多；和 AzrWake.ush 的 AZRWK_WIDE 一樣【提案】
constexpr double WakeFade = 20;      // 船翻了、毀了以後，航跡幾秒散完【提案】。網頁版是當格整條不見
constexpr double Along[5] = {-120, -60, 0, 60, 120}, Beam = 13;      // 船底下問海面高度的點：沿船身五點（船尾到船頭）、船中央左右各一點
constexpr double Draft = 1.5;      // 船沉幾公尺：模型的黑色水線帶在 .5～3.5，網頁版的海面在 0，底下的紅漆整條露出來；沉到水面在黑帶中間【提案】
constexpr double Transom = .5;      // 模型的船尾底面在水線上 .2 公尺（往前 40 公尺才到水下 4 公尺）：浪谷低過這裡，船尾就往下壓，不讓它騰空【提案】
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
	for (const TCHAR* T : {TEXT("A0"), TEXT("B0"), TEXT("A1"), TEXT("B1")}) SeaVol.Add(LoadObject<UTexture>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Textures/OceanV2/VT_AzrOceanV2_%s.VT_AzrOceanV2_%s"), T, T)));      // 海面材質讀的同一份浪
	WakeMat = UMaterialInstanceDynamic::Create(W, this); if (Env) WakeMat->SetTextureParameterValue(TEXT("Env"), Env);
	FAzrPrewarm::Get().Add(WarmGround); FAzrPrewarm::Get().Add(WarmTrail); return true;
}

UStaticMeshComponent* AAzrGroundUnits::NewUnit() { UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this); C->SetupAttachment(RootComponent); Plain(C); C->bCastInsetShadow = true; C->SetVisibility(false); C->RegisterComponent(); return C; }

UProceduralMeshComponent* AAzrGroundUnits::NewWake()
{
	UProceduralMeshComponent* C = NewObject<UProceduralMeshComponent>(this); C->SetupAttachment(RootComponent); Plain(C); C->SetCastShadow(false); C->TranslucencySortPriority = -10;      // 躺在海面上：煙、水花、爆炸都在它上面
	TArray<FVector> V, N; TArray<FVector2D> U; TArray<int32> I; V.Init(FVector::ZeroVector, VertCap); N.Init(FVector::UpVector, VertCap); U.Init(FVector2D::ZeroVector, VertCap);
	int32 At = 0; for (const int32 Cap : {MainCap, SideCap, SideCap}) { for (int32 K = 0; K + 1 < Cap; K++) { const int32 Q = (At + K) * 2; I.Append({Q, Q + 1, Q + 2, Q + 1, Q + 3, Q + 2}); } At += Cap; }
	C->CreateMeshSection(0, V, I, N, U, U, TArray<FVector2D>(), TArray<FVector2D>(), TArray<FColor>(), TArray<FProcMeshTangent>(), false); C->SetMaterial(0, UMaterialInstanceDynamic::Create(WakeMat->Parent, this)); Cast<UMaterialInstanceDynamic>(C->GetMaterial(0))->CopyParameterOverrides(WakeMat);      // 一艘一份：每份記自己的船在哪
	 C->SetVisibility(false); C->RegisterComponent(); return C;
}

void AAzrGroundUnits::Paint(int32 I, bool bBurnt) { const int32 K = Units[I].Kind; Pool[I]->SetStaticMesh(Meshes[K]); Pool[I]->SetMaterial(0, Mats[K * 2 + bBurnt]); }
/** 換了一批（新的一場、從打靶場回來）：元件重新對上 */
void AAzrGroundUnits::Ready()
{
	SeaKey++;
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
			U.DeadAt += Dt; const double Life = U.Kind == Ship ? 240 : 180;
			// 沉到只剩 6 公尺露出海面起越冒越少，整艘沒入就停；已經冒出來的照樣飄散【提案，協調者 12-30 定】。網頁版沉了還從海面一直冒
			const double Out = G.sink > 0 ? FMath::Clamp(Meshes[U.Kind]->GetBoundingBox().TransformBy(FTransform(Pose(U), FVector(0, 0, U.LandZ - G.sink) * 100)).Max.Z / 600, 0., 1.) : 1;
			if (U.DeadAt < Life && Out > 0) Boom->Sim.SmokeColumn({At.X, At.Y, U.LandZ - G.sink + (U.Kind == Ship ? 14 : 6)}, U.Kind == Ship ? 2.2 : 1, Dt, FMath::Min(Out, (Life - U.DeadAt) / 15));
		}
		else if (U.Kind == Ship && !U.bFar && G.state.speed > .5 && FMath::Abs(G.tilt) < .3 && !G.flipped && !Swept(G.pos().x, G.pos().z))
		{
			// 遠到一顆浪花最大也不到兩個像素就漸漸淡掉，小於一個像素不冒：每顆至少畫一個像素、上百顆疊在一起，遠遠看是船尾一截死白，還每格跳（導演 12-31 圈的那排第一截）【提案】
			const double PxM = PixelM * FVector::Dist(At, Eye);
			azrwake::Spray(G.pos().x, G.pos().z, G.yaw, [] { return double(FMath::FRand()); }, [Boom, &U, PxM](double X, double Y, double Z, double Vx, double Vy, double Vz, double L, double S0, double S1, double R, double Gn, double B, double A, double Drag, double Rise) { const double Far = PxM > 0 ? FMath::SmoothStep(1., 2., S1 / PxM) : 1; if (Far > .01) Boom->Sim.Emit(azrw::fx::Smoke, P(X, Y + SeaAt(U, -Z, X), Z), P(Vx, Vy, Vz), L, S0, S1, R, Gn, B, A * Far, Drag, Rise); });
		}
	}
	for (const FUnit& U : Units) if (U.Wake != INDEX_NONE) { double& K = Wakes[U.Wake]->Keep; K = FMath::Clamp(K + (U.G->active() && !U.G->flipped && FMath::Abs(U.G->tilt) < .3 ? Dt / 3 : -Dt / WakeFade), 0., 1.); }
	for (const FUnit& U : Units) if (U.Wake != INDEX_NONE) Wakes[U.Wake]->bFresh |= Wakes[U.Wake]->W.Step(Sim.time, Dt, U.G->active(), U.G->pos().x, U.G->pos().z, U.G->yaw);
}

/** 一個像素在海面上、往帶子的橫向蓋住幾公尺的一半（AzrWake.ush 的 AzrWake_Foot 同一個算式），取整格（兩倍寬）：畫面可能用一半的解析度畫再放大 */
static double WakeFoot(const FVector2D& AtM, const FVector2D& Across, const FVector& EyeM, double MPerPx)
{
	const FVector2D F = AtM - FVector2D(EyeM.X, EyeM.Y); const double R = FMath::Max(F.Size(), 1.0), D = FMath::Sqrt(R * R + EyeM.Z * EyeM.Z), Px = MPerPx * D; const FVector2D N = F / R;
	return FMath::Abs(FVector2D::DotProduct(Across, N)) * Px * D / FMath::Max(FMath::Abs(EyeM.Z), 1.0) + FMath::Abs(FVector2D::CrossProduct(Across, N)) * Px;
}
void AAzrGroundUnits::Upload(int32 I, const FVector& EyeM, double MPerPx)
{
	const azrwake::Wake& W = Wakes[I]->W; const int32 Main = int32(W.pts.size()) + 1, Side = (int32(W.v.size()) / 2 - Main) / 2; if (Main < 2 || Side < 1) return;
	const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); const bool bNuke = Dir && Dir->HasNuke();
	TArray<FVector> V; TArray<FVector2D> U, G; V.SetNumUninitialized(VertCap); U.SetNumUninitialized(VertCap); G.SetNumUninitialized(VertCap); int32 From = 0, To = 0;
	const int32 Have[] = {Main, Side, Side}, Cap[] = {MainCap, SideCap, SideCap};
	for (int32 S = 0; S < 3; S++)
	{
		const int32 N = FMath::Min(Have[S], Cap[S]);
		for (int32 K = 0; K < Cap[S]; K++)      // 用不到的點都疊在最後一點上
		{
			const int32 Q = (From + FMath::Min(K, N - 1)) * 2; float Hide = 1;
			if (bNuke && K < N) { const azrwake::Vert &A = W.v[Q], &B = W.v[Q + 1]; Hide = Swept((A.x + B.x) / 2, (A.z + B.z) / 2) ? 0.f : float(1 - Dir->NukeCover(EyeM, FVector(-(A.z + B.z) / 2, (A.x + B.x) / 2, A.y))); }      // 在蕈狀雲後面
			// 帶子往兩邊鋪寬 WakeWide，aS 跟著超過 ±1（濃淡在 ±1 之外是 0，看起來一樣寬）；G＝每往北、往東 1 公尺 aS 變多少
			const azrwake::Vert &L = W.v[Q], &R = W.v[Q + 1]; const FVector2D Mid(-(L.z + R.z) / 2., (L.x + R.x) / 2.), Half(-(R.z - L.z) / 2., (R.x - L.x) / 2.); const double Hw = FMath::Max(Half.Size(), .01), Grow = 1 + FMath::Clamp(WakeFoot(Mid, Half / Hw, EyeM, MPerPx), WakeWide, WakeWideMax) / Hw;
			for (const int32 E : {0, 1}) { const int32 T = (To + K) * 2 + E; const double Side1 = E ? Grow : -Grow; V[T] = FVector(Mid + Half * Side1, L.y) * 100; U[T] = FVector2D(L.a * Hide, Side1); G[T] = Half / (Hw * Hw); }
		}
		From += Have[S]; To += Cap[S];
	}
	WakePool[I]->UpdateMeshSection(0, V, TArray<FVector>(), U, G, TArray<FVector2D>(), TArray<FVector2D>(), TArray<FColor>(), TArray<FProcMeshTangent>());
}

double AAzrGroundUnits::SeaAt(const FUnit& U, double North, double East)
{
	const double L = (North + U.G->pos().z) * FMath::Cos(U.G->yaw) + (East - U.G->pos().x) * FMath::Sin(U.G->yaw), K = FMath::Clamp((L - Along[0]) / (Along[1] - Along[0]), 0., 3.999); const int32 I = int32(K); return FMath::Lerp(U.Sea[I], U.Sea[I + 1], K - I);
}

/** 網頁版的船固定在海平面不動；這裡的浪高到會把船底露出來，所以船跟著同一份浪抬、前後左右斜【提案，檢查組 12-30 退回後加的】。規則那邊的位置不變，只有畫面動 */
void AAzrGroundUnits::Ride(const FVector& EyeM, bool bWarm)
{
	if (!Ocean.IsValid()) if (TActorIterator<AAzrOceanActor> It(GetWorld()); It) Ocean = *It;
	const AAzrOceanActor* O = Ocean.Get(); UMaterialParameterCollection* C = O ? O->WeatherMPC : nullptr; if (!C || SeaVol.Num() < 4 || SeaVol.Contains(nullptr)) return;
	const auto Num = [&](const TCHAR* N) { return UKismetMaterialLibrary::GetScalarParameterValue(this, C, N); }; const auto Vec = [&](const TCHAR* N) { const FLinearColor V = UKismetMaterialLibrary::GetVectorParameterValue(this, C, N); return FVector4f(V.R, V.G, V.B, V.A); };
	const float Now = Num(TEXT("OceanTimeSec")); TArray<int32, TInlineAllocator<8>> Ships; constexpr int32 Each = UE_ARRAY_COUNT(Along) + 2;
	for (int32 I = 0; I < Units.Num(); I++) if (Units[I].Kind == Ship && (Ships.Num() + 1) * Each <= kAzrShipSeaMax) Ships.Add(I);

	TArray<float> H; float At = 0.f, Asked = 0.f;
	if (!bWarm && AzrShipSeaAnswer(SeaKey, H, At, Asked) && At != SeaDone && H.Num() == Ships.Num() * Each)
	{
		SeaDone = At; if (Now >= Asked && Now - Asked < 2.f) SeaLead = FMath::Lerp(SeaLead, double(Now - Asked), .3);      // 答案平均晚多久到：下次就問那麼久以後的浪
		for (int32 S = 0; S < Ships.Num(); S++)
		{
			FUnit& U = Units[Ships[S]]; const float* h = &H[S * Each]; double Sum = 0, Lever = 0, Len = 0;
			for (int32 K = 0; K < UE_ARRAY_COUNT(Along); K++) { U.Sea[K] = h[K]; Sum += h[K]; Lever += h[K] * Along[K]; Len += Along[K] * Along[K]; }
			U.Heave = Sum / UE_ARRAY_COUNT(Along); U.Pitch = Lever / Len; U.Roll = (h[Each - 1] - h[Each - 2]) / (2 * Beam) * .5;      // 左右只跟一半：船身寬，沒有浪面那麼斜【提案】
			U.Heave -= Draft; const double Up = U.Heave + U.Pitch * Along[0] + Transom - h[0]; if (Up > 0 && !U.G->flipped && FMath::Abs(U.G->tilt) < .3) { U.Heave -= Up / 2; U.Pitch -= Up / 2 / Along[0]; }      // 只壓船尾，船頭高度不變
		}
	}

	FAzrShipSeaInput In; for (int32 I = 0; I < 4; I++) In.Vol[I] = SeaVol[I];
	TInlineComponentArray<UProceduralMeshComponent*> Seas(O); for (const UProceduralMeshComponent* Sea : Seas) if (const UMaterialInterface* M = Sea->GetMaterial(0)) if (M->GetTextureParameterValue(FName(TEXT("OceanShoreTex")), In.Shore) && In.Shore) break;
	In.Wave = Vec(TEXT("OceanPackWave")); In.Gain = Vec(TEXT("OceanV2PackGain")); In.ShP = Vec(TEXT("OceanV2PackShore")); In.Mi = Vec(TEXT("OceanV2PackMisc")); In.Box = Vec(TEXT("OceanShoreBox")); In.SunEl = Vec(TEXT("SunDirection")).W;
	In.CamCm = FVector3f(EyeM * 100); In.RangeM = Num(TEXT("OceanDisplaceRangeM")); In.AskedSec = Now; In.TimeSec = Now + float(SeaLead); In.Key = bWarm ? 0u : SeaKey;
	const auto Ask = [&In](const FVector2D& P) { In.AtCm.Add(FVector2f(P * 100)); };
	if (bWarm) Ask(FVector2D(EyeM));      // 讀取時先問一次：第一次用到才建著色器會卡
	for (const int32 I : Ships) { const GroundUnit& G = *Units[I].G; const FVector2D M(-G.pos().z, G.pos().x), F(FMath::Cos(G.yaw), FMath::Sin(G.yaw)), R(-F.Y, F.X); for (const double A : Along) Ask(M + F * A); Ask(M - R * Beam); Ask(M + R * Beam); }
	AzrAskShipSea(In);
}

void AAzrGroundUnits::HideWarm() { for (UStaticMeshComponent* C : WarmUnits) if (C->GetVisibleFlag()) C->SetVisibility(false); if (WarmWake && WarmWake->GetVisibleFlag()) WarmWake->SetVisibility(false); }

void AAzrGroundUnits::Draw(double Back, const FVector& EyeM, double MPerPx)
{
	Eye = EyeM; PixelM = MPerPx; HideWarm(); Ride(EyeM, false);
	for (int32 I = 0; I < Units.Num(); I++)
	{
		FUnit& U = Units[I]; const GroundUnit& G = *U.G; const bool bTilted = G.tilt != 0 || G.sink > 0;
		if (!U.bDead || bTilted || !U.bPlaced || U.Kind == Ship)      // 燒毀的停在原地；船一直跟著浪
		{
			const FQuat Q = Pose(U); FVector At(-G.pos().z, G.pos().x, U.LandZ - G.sink); if (U.Kind == Ship && G.alive) At += FVector(FMath::Cos(G.yaw), FMath::Sin(G.yaw), 0) * (G.state.speed * Back);
			const FVector F(FMath::Cos(G.yaw), FMath::Sin(G.yaw), 0), R(-F.Y, F.X, 0); At.Z += U.Heave;
			const FTransform T(FQuat(F ^ FVector::UpVector, FMath::Atan(U.Pitch)) * FQuat(R ^ FVector::UpVector, FMath::Atan(U.Roll)) * Q, At * 100); if (!U.bPlaced || !T.Equals(U.At, 1e-6)) { U.At = T; Pool[I]->SetWorldTransform(T); } U.bPlaced = true;
		}
		const bool bSee = !U.bFar; if (bSee != U.bShown) { U.bShown = bSee; Pool[I]->SetVisibility(bSee); }
		if (U.Wake == INDEX_NONE) continue; UProceduralMeshComponent* C = WakePool[U.Wake];
		const bool bSail = Wakes[U.Wake]->Keep > 0; if (C->GetVisibleFlag() != bSail) C->SetVisibility(bSail); if (bSail && Wakes[U.Wake]->bFresh && !Wakes[U.Wake]->W.v.empty()) { Wakes[U.Wake]->bFresh = false; Upload(U.Wake, EyeM, MPerPx); }
	}
	const AAzrWeatherDirector* Dir = Wakes.Num() ? AAzrWeatherDirector::Find(GetWorld()) : nullptr;
	for (const FUnit& U : Units) if (U.Wake != INDEX_NONE && WakePool[U.Wake]->GetVisibleFlag())
	{
		UMaterialInstanceDynamic* M = Cast<UMaterialInstanceDynamic>(WakePool[U.Wake]->GetMaterial(0)); if (Dir) { Dir->ApplyCloudShadowMap(M); M->SetScalarParameterValue(TEXT("ShadowK"), Dir->SunCloudShadowK()); }
		const FVector S = U.At.GetLocation() / 100; M->SetVectorParameterValue(TEXT("Hull"), FLinearColor(S.X, S.Y, FMath::Cos(U.G->yaw), FMath::Sin(U.G->yaw))); M->SetScalarParameterValue(TEXT("Fade"), Wakes[U.Wake]->Keep);
	}
}

void AAzrGroundUnits::Warm(const FVector& EyeCm, const FVector& Ahead)
{
	if (Meshes.Num() < Kinds || !FAzrPrewarm::Get().Drawing()) return;
	if (WarmUnits.IsEmpty()) { for (int32 I = 0; I < Kinds * 2; I++) { UStaticMeshComponent* C = NewUnit(); C->SetStaticMesh(Meshes[I / 2]); C->SetMaterial(0, Mats[I]); WarmUnits.Add(C); } WarmWake = NewWake(); }
	Ride(EyeCm / 100, true);
	const FVector Rt = (FVector::UpVector ^ Ahead).GetSafeNormal(); const double Nudge = GFrameCounter % 4 < 2 ? 20 : 0;      // 原來大小；兩格動、兩格不動：會動的和停著的（防空砲、停泊的船）深度那一步用的著色器不同，兩種都要畫到
	for (int32 I = 0; I < WarmUnits.Num(); I++) { const bool bShip = I / 2 == Ship; WarmUnits[I]->SetWorldTransform(FTransform(EyeCm + Ahead * (bShip ? 60000 : 15000) + Rt * ((I - 2.5) * (bShip ? 12000 : 4000) + Nudge))); WarmUnits[I]->SetVisibility(true); }
	TArray<FVector> V; TArray<FVector2D> U; V.Init(FVector::ZeroVector, VertCap); U.Init(FVector2D(.01, 0), VertCap); const FVector At = EyeCm + Ahead * 8000 - FVector(0, 0, 3000); for (int32 I = 0; I < VertCap; I++) V[I] = At + Rt * (I % 2 ? 2000 : -2000) + Ahead * (FMath::Min(I / 2, MainCap - 1) * 10. + Nudge);
	WarmWake->UpdateMeshSection(0, V, TArray<FVector>(), U, TArray<FColor>(), TArray<FProcMeshTangent>()); WarmWake->SetVisibility(true);
	FAzrPrewarm::Get().Mark(WarmGround); FAzrPrewarm::Get().Mark(WarmTrail);
}

FString AAzrGroundUnits::Report() const
{
	int32 N[Kinds] = {}, Dead[Kinds] = {}, Aim = 0; double Near = 1e9; for (const FUnit& U : Units) { N[U.Kind]++; Aim += !U.bDead && U.G->target; Dead[U.Kind] += U.bDead; Near = FMath::Min(Near, FVector::Dist(U.At.GetLocation() / 100, Eye)); }
	FString Waves; for (const FUnit& U : Units) if (U.Kind == Ship) Waves += FString::Printf(TEXT("船隨浪 高 %.1f m、俯仰 %.1f 度、左右 %.1f 度（海面 %.1f %.1f %.1f %.1f %.1f）"), U.Heave, FMath::RadiansToDegrees(FMath::Atan(U.Pitch)), FMath::RadiansToDegrees(FMath::Atan(U.Roll)), U.Sea[0], U.Sea[1], U.Sea[2], U.Sea[3], U.Sea[4]);
	return FString::Printf(TEXT("防空砲 %d（毀 %d）、飛彈車 %d（毀 %d）、艦艇 %d（毀 %d）、盯上目標的 %d、最近的 %.0f m；%s"), N[Gun], Dead[Gun], N[Sam], Dead[Sam], N[Ship], Dead[Ship], Aim, Units.Num() ? Near : 0.0, *Waves);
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
