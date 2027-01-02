// AAzrBoom 實作。看板大小、近距離淡出、大小上限照 Effects.ts 的頂點著色器；先後照 fxOrder.ts（遠的一整層先畫，同層照種類，同種由遠到近）
#include "AzrBoom.h"
#include "AzrCpuParts.h"
#include "AzrFxMesh.h"
#include "AzrPrewarm.h"
#include "AzrTone.h"
#include "AzrWeatherDirector.h"

#include "Components/PointLightComponent.h"
#include "Engine/TextureRenderTargetCube.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Async/ParallelFor.h"
#include "ProceduralMeshComponent.h"

using namespace azrw::fx;
using FxSim = azrw::fx::Sim;

// 飛彈尾煙從正後方看，幾百團煙疊在同一處，成了一顆平滑的球（網頁版也是）。1：每團照視線和煙的夾角變淡，疊起來和從旁邊看差不多濃
static TAutoConsoleVariable<int32> CVarTrailThin(TEXT("azr.TrailThin"), 0, TEXT("飛彈尾煙順著看：0＝照網頁版（疊成一顆球）；1＝變薄，看得到後面的爆炸【提案】；2＝拍對照用，每 10 格輪流"));

// 網頁版的閃光 .35 秒就熄，火球還會再亮一陣子，海面卻先全黑（查證 12-30 指出）
static TAutoConsoleVariable<float> CVarFireSea(TEXT("azr.FireSea"), 1.f, TEXT("海面的光跟著當下的火走，火多大海就亮多少（導演 12-31 看過並排，選這版）：1＝開；0＝照網頁版（閃光 .35 秒熄掉，海就黑了）"));

// 煙、火一多，每格把整包網格拆掉重建會吃掉主執行緒好幾毫秒。1：顯示卡那邊的緩衝區留著重複寫（AzrFxMesh）；0：舊的。畫的東西一樣，留著給並排和對調量
static TAutoConsoleVariable<int32> CVarSmokeFast(TEXT("azr.SmokeFast"), 1, TEXT("爆炸、煙、火的網格：1＝緩衝區重複寫（預設）；0＝舊的，每格整包重建；2＝量毫秒用，每 180 格（約 3 秒）輪流"));

static const TCHAR* const WarmPuff = TEXT("爆炸、煙、水花、震波");
static const TCHAR* const WarmArms = TEXT("曳光彈、飛彈尾焰和它照出來的光");
static const TCHAR* const WarmHeavy = TEXT("電磁砲、雷射、焦痕、廣域爆炸彈的火球");
static const TCHAR* const WarmFlash = TEXT("爆炸的火光照地面、照雲");

namespace
{
/** 動畫的第 Cell 格，整格平均有多少火（只算發亮的部分，從貼圖量的：12-30） */
double FireIn(int32 K, double Cell)
{
	static const float A[25] = {.051f, .061f, .068f, .068f, .060f, .054f, .053f, .048f, .041f, .029f, .019f, .014f, .010f, .007f, .004f, .002f}, B[25] = {.079f, .083f, .070f, .053f, .044f, .040f, .034f, .022f, .013f, .010f, .007f, .005f, .003f}, Big[25] = {.100f, .134f, .165f, .192f, .196f, .165f, .128f, .087f, .065f, .043f, .024f, .012f, .006f, .003f};
	if (K == FireBall) return .21; const float* T = K == ExA ? A : K == ExB ? B : Big; const int32 I = FMath::Clamp(int32(Cell), 0, 24); return FMath::Lerp(T[I], T[FMath::Min(I + 1, 24)], FMath::Clamp(Cell - I, 0.0, 1.0));
}
/** 網頁 fireballMesh 頂點用的雜訊（h31、vn3、fbm），火球表面往外鼓多少 */
double Hash3(double X, double Y, double Z) { const double S = FMath::Sin(X * 127.1 + Y * 311.7 + Z * 74.7) * 43758.5453; return S - FMath::FloorToDouble(S); }
double Noise3(double X, double Y, double Z)
{
	const double x = FMath::FloorToDouble(X), y = FMath::FloorToDouble(Y), z = FMath::FloorToDouble(Z); const auto Sm = [](double t) { return t * t * (3 - 2 * t); }; const double u = Sm(X - x), v = Sm(Y - y), w = Sm(Z - z);
	const auto Row = [&](double b, double c) { return FMath::Lerp(Hash3(x, y + b, z + c), Hash3(x + 1, y + b, z + c), u); }; return FMath::Lerp(FMath::Lerp(Row(0, 0), Row(1, 0), v), FMath::Lerp(Row(0, 1), Row(1, 1), v), w);
}
double Fbm(double X, double Y, double Z) { double A = .5, S = 0; for (int32 I = 0; I < 4; I++) { S += A * Noise3(X, Y, Z); X = X * 2.03 + 1.7; Y = Y * 2.03 + 9.2; Z = Z * 2.03 + 3.1; A *= .5; } return S; }
}

azrcpu::FState& azrcpu::Get() { static FState S; return S; }

AAzrBoom::AAzrBoom()
{
	PrimaryActorTick.bCanEverTick = false;
	Mesh = CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("Boom")); RootComponent = Mesh; Mesh->SetMobility(EComponentMobility::Movable);
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision); Mesh->SetCastShadow(false); Mesh->bAffectDistanceFieldLighting = false; Mesh->bVisibleInRealTimeSkyCaptures = false; Mesh->bVisibleInReflectionCaptures = false;
	Mesh->ComponentTags.Add(TEXT("AzrBoom"));
	Fast = CreateDefaultSubobject<UAzrFxMesh>(TEXT("BoomFast")); Fast->SetupAttachment(Mesh); Fast->SetMobility(EComponentMobility::Movable); Fast->SetCollisionEnabled(ECollisionEnabled::NoCollision); Fast->SetCastShadow(false); Fast->bAffectDistanceFieldLighting = false; Fast->bVisibleInRealTimeSkyCaptures = false; Fast->bVisibleInReflectionCaptures = false;
	Fast->ComponentTags.Add(TEXT("AzrBoom"));
	Flash = CreateDefaultSubobject<UPointLightComponent>(TEXT("Flash")); Flash->SetupAttachment(Mesh); Flash->SetUsingAbsoluteLocation(true); Flash->SetMobility(EComponentMobility::Movable);
	Flash->IntensityUnits = ELightUnits::Candelas; Flash->bUseInverseSquaredFalloff = true; Flash->AttenuationRadius = 400000; Flash->SetCastShadows(false); Flash->LightColor = FColor(0xff, 0xb0, 0x60); Flash->SetVisibility(false);
	for (int32 I = 0; I < 2; I++)      // 最近兩枚飛彈的尾焰光（GameView.ts missileLights）
	{
		UPointLightComponent* L = CreateDefaultSubobject<UPointLightComponent>(*FString::Printf(TEXT("Motor%d"), I)); L->SetupAttachment(Mesh); L->SetUsingAbsoluteLocation(true); L->SetMobility(EComponentMobility::Movable);
		L->IntensityUnits = ELightUnits::Candelas; L->bUseInverseSquaredFalloff = true; L->AttenuationRadius = 14000; L->SetCastShadows(false); L->LightColor = FColor(0xff, 0x70, 0x30); L->SetVisibility(false); Motor.Add(L);
	}
}

bool AAzrBoom::Build(UTextureRenderTargetCube* Env)
{
	UMaterialInterface *M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/F14/M_AzrBoom.M_AzrBoom")), *W = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/F14/M_AzrBoomWave.M_AzrBoomWave"));
	if (!M || !W) return false;
	Mat = UMaterialInstanceDynamic::Create(M, this); WaveMat = UMaterialInstanceDynamic::Create(W, this); if (Env) Mat->SetTextureParameterValue(TEXT("Env"), Env);
	Mesh->SetMaterial(0, Mat); Mesh->SetMaterial(1, WaveMat); Fast->SetMaterial(0, Mat); Fast->SetMaterial(1, WaveMat); FAzrPrewarm::Get().Add(WarmPuff); FAzrPrewarm::Get().Add(WarmFlash); FAzrPrewarm::Get().Add(WarmArms); FAzrPrewarm::Get().Add(WarmHeavy); return true;
}

void AAzrBoom::Draw(double Dt, const FVector& CamM, const FRotator& Rot, double FovVDeg, double White, bool bNose)
{
	if (!Mat) return;
	const bool bPrewarm = FAzrPrewarm::Get().Drawing();
	const bool bHad = Sim.Any() || bPrewarm; { const azrcpu::FScope Cpu(azrcpu::BoomStep); for (double Left = Dt; Left > 1e-6; Left -= 1.0 / 30) Sim.Step(FMath::Min(Left, 1.0 / 30)); } Time += Dt; const azrcpu::FScope Cpu(azrcpu::BoomBuild);
	Flash->SetVisibility(Sim.flashT < 1);
	if (Sim.flashT < 1) { Flash->SetWorldLocation(FVector(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z) * 100); Flash->SetAttenuationRadius(float(Sim.flashR * 100)); Flash->SetIntensity(float(Sim.flashI * FMath::Square(1 - Sim.flashT) * White)); }      // 網頁的光強 × 「畫面 1＝幾 nits」
	// 爆炸光也照亮附近的雲（同網頁版：同一盞燈交給雲）
	if (Sim.flashT < 1)
	{
		const double Away = FMath::Max(60.0, (FVector(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z) - CamM).Size()), Cap = 3 * Away * Away * (bHush ? 1 : FMath::Pow(FMath::Max(1.0, Away / 150), 4));      // 在雲裡擦撞、墜毀時火光就在鏡頭旁邊，照雲會整片全白：150 m 內收小，400 m 外照舊【提案】
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->AddCloudLamp(FVector(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z) * 100, FLinearColor(1.f, .69f, .376f) * float(FMath::Min(2.5e6 * Sim.flashS, Cap) * FMath::Square(1 - Sim.flashT)));
	}
	if (const float SeaK = CVarFireSea.GetValueOnGameThread(); SeaK > 0)
	{
		// 現在有多少火：每一團的面積 × 動畫那一格真的有多少火（FireIn），只算閃光 300 公尺內的
		double Now = 0; const FVector Fl(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z);
		for (const int32 K : {int32(ExBig), int32(ExA), int32(ExB), int32(FireBall)}) for (const Puff& Q : Sim.pool[K]) if (FVector::DistSquared(FVector(Q.p.x, Q.p.y, Q.p.z), Fl) < 9e4) Now += Q.a * Q.size * Q.size * FireIn(K, Q.cell);
		if (Sim.flashT <= Dt / Sim.flashLife + 1e-6) FireTop = 0;
		FireTop = FMath::Max(FireTop, Now);
		// 閃光那盞比火球亮幾百倍，照它等比給，海面一直頂在上限，火都沒了才突然暗。海面看起來多亮和燈多強不成正比，
		// 所以從兩次試拍（夜裡、1,200 公尺外、整顆火球在畫面裡）量出的對應反推：火剩幾成，海就亮幾成，範圍也跟著縮（12-30；導演 12-31 選這版）
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); Dir && Now > .01) Dir->SetSeaFire(Fl * 100, FLinearColor(1.f, .69f, .376f) * float(2.5e6 * Sim.flashS * SeaK * (.04 * FMath::Square(Now / FireTop) + .16 * FMath::Pow(Now / FireTop, 8.0))));
	}
	int32 NMotor = 0;
	for (const FxSim::Lamp& L : Sim.lamps)
	{
		const FVector At = FVector(L.p.x, L.p.y, L.p.z) * 100; if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->AddCloudLamp(At, FLinearColor(L.r, L.g, L.b) * float(L.cd), L.range);
		if (L.ground && NMotor < Motor.Num()) { Motor[NMotor]->SetWorldLocation(At); Motor[NMotor]->SetIntensity(float(L.cd * White)); Motor[NMotor++]->SetVisibility(true); }
	}
	// 鏡頭在燈的範圍裡面、外面是兩種畫法，都要先畫。裡面＝下面的 Flash（照 4 km）；外面＝尾焰光放 300 m 外：一盞在正前方，一盞輪流放兩個對角，飛機四周實景的六個面都照得到
	if (bPrewarm) for (; NMotor < Motor.Num(); NMotor++) { const FVector Way = NMotor == 0 ? Rot.Vector() : FVector(1, 1, 1).GetSafeNormal() * (GFrameCounter / 15 % 2 ? 1 : -1); Motor[NMotor]->SetWorldLocation((CamM + Way * 300) * 100); Motor[NMotor]->SetIntensity(1e-3f); Motor[NMotor]->SetVisibility(true); }
	for (; NMotor < Motor.Num(); NMotor++) Motor[NMotor]->SetVisibility(false);
	// 等開場時火光也先亮著（亮到看不出來）：照地面的燈、照雲的那一版著色器都是有燈才用到，不先畫，第一次爆炸會卡 3 秒多（12-27 ROG）
	if (bPrewarm)
	{
		FVector At = CamM + Rot.Vector() * 100; At.Z = FMath::Min(At.Z, 300.0); At *= 100;      // 放低一點才照得到海面、島（燈照 4 km）
		Flash->SetWorldLocation(At); Flash->SetAttenuationRadius(float(Sim::kFlashFar * 100)); Flash->SetIntensity(1e-3f); Flash->SetVisibility(true);
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) { Dir->AddCloudLamp(At, FLinearColor(1e-3f, 1e-3f, 1e-3f)); Dir->WarmCloudDisturb(); FAzrPrewarm::Get().Mark(WarmFlash); }
	}
	if (!bHad && !Sim.Any() && !bDrawn) return;      // bDrawn：上一格有畫東西。重飛時 Sim 突然清空，要再跑一次把舊的看板清掉，不然最後那片黑煙一直留著
	bDrawn = bHad || Sim.Any();

	const FRotationMatrix Ax(Rot); const FVector F = Ax.GetScaledAxis(EAxis::X), Rt = Ax.GetScaledAxis(EAxis::Y), Up = Ax.GetScaledAxis(EAxis::Z);
	const double Tan = FMath::Tan(FMath::DegreesToRadians(FovVDeg / 2)), Px = 1080 / (2 * Tan), Near0 = bNose ? 12 : 2, Near1 = bNose ? 30 : 6;      // 網頁的大小上限是幾個點：以 1080 條線為準
	const int32 ThinSet = CVarTrailThin.GetValueOnGameThread(); const bool bThin = ThinSet == 1 || (ThinSet == 2 && GFrameCounter / 10 % 2);
	struct FQuad { uint64 Key; const Puff* Q; double Half, A; int32 K; const FxSim::Burst* B = nullptr; bool bSea = false; }; static TArray<FQuad> Qs, QsWas; Qs.Reset();      // 只在主執行緒用，留著不每格重新配置
	const AAzrWeatherDirector* Sky = AAzrWeatherDirector::Find(GetWorld()); const AAzrWeatherDirector* Nuke = Sky && Sky->HasNuke() ? Sky : nullptr;
	// 先畫遠的再畫近的，照每一團自己的距離（火球從前緣算，所以同一個爆炸裡大半的煙在火後面）。網頁版是分段（60、150、400 m…）再照種類排：
	// 鏡頭飛進下一段的那一格，整個爆炸的先後一次全換，黑煙後面的火突然亮起來（12-29 查證：7.35→7.40 秒）【提案，和網頁版不同】
	const auto Order = [](double Dist, uint64 Kind, uint32 Serial) { return (uint64(0xfffff - FMath::Clamp(int64(FMath::Loge(1 + FMath::Max(Dist, 0.0)) * 80000), int64(0), int64(0xfffff))) << 28) | (Kind << 24) | (Serial & 0xffffff); };
	for (int32 K = 0; K < KindCount; K++)
	{
		const PoolDef& D = Def(K); static const uint64 Ord[KindCount] = {0, 1, 2, 3, 4, 5, 6, 8, 7};
		const auto One = [&](const Puff& Q, TArray<FQuad>& Out)
		{
			const FVector To = FVector(Q.p.x, Q.p.y, Q.p.z) - CamM; const double Z = To | F; if (Q.a < .004f || Z < Near0) return;
			const bool bTrail = Q.ax.x != 0 || Q.ax.y != 0 || Q.ax.z != 0; const double Gone = bTrail ? Near1 : FMath::Max(Near1, FMath::Min(40.0, Q.size * .8));      // 飛彈尾煙照網頁版不動；爆炸的大團煙和火早一點淡：每秒飛一百多公尺，只留 4 公尺淡出的話，擋在鏡頭前的黑煙一格就不見，後面的火突然亮起來【提案】
			const double Scale = K == Skirt ? 600 : Px;      // 貼地煙圈在網頁裡大小基準固定 600（沒有跟著視窗），照樣保留
			double Want = Q.size * Scale / FMath::Max(Z, 1.0), A = Q.a * FMath::SmoothStep(Near0, Gone, Z); if (Want > D.maxPx) { A *= FMath::Max(.2, D.maxPx / Want); Want = D.maxPx; } Want = FMath::Max(Want, K == Fire ? 2.6 : K == Smoke || K == Skirt ? 1.5 : 2);
			const double Dist = To.Size(); if (bThin && K == Smoke) { const double C = (To | FVector(Q.ax.x, Q.ax.y, Q.ax.z)) / FMath::Max(Dist, 1.0); A *= FMath::Max(.06, FMath::Sqrt(FMath::Max(0.0, 1 - C * C))); }
			if (Nuke && Dist > 500) A *= 1 - Nuke->NukeCover(CamM, CamM + To);      // 在蕈狀雲後面
			if (A < .004) return;
			Out.Add({Order(Dist - ((K >= ExA && K <= ExBig) || D.add ? FMath::Min(Q.size * .5, Dist * .9) : 0), Ord[K], Q.serial), &Q, Want * FMath::Max(Z, 1.0) / Px * .5, A, K});
		};
		// 煙多時分給多個核心挑（先後由下面的排序決定，挑的順序沒關係）。核爆時要問蕈狀雲擋多少，留在主執行緒一片一片問
		const std::vector<Puff>& Pool = Sim.pool[K]; const int32 Num = int32(Pool.size()); constexpr int32 Lot = 512; if (Nuke || Num <= Lot) { for (const Puff& Q : Pool) One(Q, Qs); continue; }
		static TArray<TArray<FQuad>> Lots; const int32 NL = FMath::DivideAndRoundUp(Num, Lot); if (Lots.Num() < NL) Lots.SetNum(NL);
		ParallelFor(NL, [&](int32 L) { TArray<FQuad>& Out = Lots[L]; Out.Reset(); for (int32 J = L * Lot, E = FMath::Min(J + Lot, Num); J < E; J++) One(Pool[J], Out); }); for (int32 L = 0; L < NL; L++) Qs.Append(Lots[L]);
	}
	for (const FxSim::Burst& B : Sim.bursts) { if (Nuke && Nuke->NukeCover(CamM, FVector(B.p.x, B.p.y, B.p.z)) > .5) continue; const double Q = (FVector(B.p.x, B.p.y, B.p.z) - CamM).SizeSquared(); Qs.Add({Order(FMath::Sqrt(Q), 9, 0), nullptr, 0, 0, 0, &B}); }
	QsWas.SetNumUninitialized(Qs.Num(), EAllowShrinking::No); RadixSort64<ERadixSortBufferState::IsUninitialized>(Qs.GetData(), QsWas.GetData(), Qs.Num(), [](const FQuad& X) { return X.Key; });
	for (FQuad& Q : Qs) if (Q.Q && Q.K != Flame && Q.Q->p.z - Q.Half * (2 + Q.Q->pull) < Q.Half * .3) Q.bSea = Sim.ground(Q.Q->p.x, Q.Q->p.y) < .5;      // 碰得到海面的才問地面高度（在主執行緒問）
	const int32 FastSet = CVarSmokeFast.GetValueOnGameThread(); const bool bFast = FastSet == 1 || (FastSet == 2 && GFrameCounter / 180 % 2);
	using FPart = UAzrFxMesh::FPart; UAzrFxMesh::FFrame& Out = Fast->Begin(); Out.Normal = FVector3f(-F); FPart* To = &Out.Part[0];      // To：正在寫哪一段（0＝煙火，1＝震波）
	const auto Rel = [&](const P3& Q) { return FVector(Q.x, Q.y, Q.z) - CamM; };
	const auto Uv = [](double U, double V, double K, double Cell, double A, double R, double G, double B) { return UAzrFxMesh::FUv{{float(U), float(V), float(K), float(Cell), float(A), float(R), float(G), float(B)}}; };
	const auto VertIn = [&](FPart& P, const FVector& At, double U, double V, double K, double Cell, double A, double R, double G, double B) { P.Uv.Add(Uv(U, V, K, Cell, A, R, G, B)); return P.Pos.Add(FVector3f(At * 100)); };
	const auto Vert = [&](const FVector& At, double U, double V, double K, double Cell, double A, double R, double G, double B) { return VertIn(*To, At, U, V, K, Cell, A, R, G, B); };
	const auto QuadIn = [](FPart& P, int32 V) { const uint32 v = V; P.Index.Append({v, v + 1, v + 2, v, v + 2, v + 3}); };
	const auto Quad = [&](int32 V) { QuadIn(*To, V); };
	// 一顆球（廣域爆炸彈）：U0＝方向的北、東，A＝濃度，R＝方向的高，T、G、B 每種自己用；F1 裡的 R 是這個方向往外鼓到幾成
	const auto Ball = [&](const FVector& O, double Rad, int32 K, int32 NU, int32 NV, bool bFront, TFunctionRef<void(const FVector& Dir, const FVector& ToCam, double& R, double& T, double& A, double& G, double& B)> F1)
	{
		// 遠的球少算幾格：畫面上一格不到 3 點寬就看不出來。以前 20 點寬的火球也算滿四千多個點，無人機一起自爆時遊戲緒 20～29 毫秒（1/2 遊戲電腦）。點分給多個核心算，算法不變
		if ((O | F) < -Rad * 1.2) return;
		if (NU > 24) { const double Wide = Px * Rad * 1.1 / FMath::Max(O.Size() - Rad, 1.0); NU = FMath::Clamp(FMath::CeilToInt(FMath::Min(Wide * 2 * UE_DOUBLE_PI / 3, 1e4) / 8) * 8, 24, NU); NV = NU / 2; }
		const FVector Mid = O + CamM; const bool bWet = Mid.Z < Rad * 1.4 && Sim.ground(Mid.X, Mid.Y) < .5; TArray<FVector3f>& P = To->Pos; TArray<UAzrFxMesh::FUv>& U4 = To->Uv; TArray<uint32>& I = To->Index; const int32 V0 = P.Num(), Num = (NU + 1) * (NV + 1); TArray<FVector> Exact; Exact.SetNumUninitialized(Num); TArray<bool> Seen; Seen.SetNumUninitialized(Num);      // bWet：下半截泡在海裡。整顆直接被海面切斷會留一條硬邊、水面一條橘帶，往海面淡掉【提案】
		P.AddUninitialized(Num); U4.AddUninitialized(Num); TArray<double> Aw; Aw.SetNumUninitialized(Num);
		const EParallelForFlags Par = Num > 1000 ? EParallelForFlags::None : EParallelForFlags::ForceSingleThread;
		ParallelFor(NV + 1, [&](int32 J) { for (int32 U = 0; U <= NU; U++)
		{
			const double Th = J * UE_DOUBLE_PI / NV, Ph = U * 2 * UE_DOUBLE_PI / NU; const FVector Dn(FMath::Sin(Th) * FMath::Cos(Ph), FMath::Sin(Th) * FMath::Sin(Ph), FMath::Cos(Th)); double R = 1, Tm = 0, A = 0, G = 0, B = 0; F1(Dn, -(O + Dn * Rad).GetSafeNormal(), R, Tm, A, G, B);
			const FVector At = O + Dn * (Rad * R); if (bWet) A *= FMath::SmoothStep(0.0, Rad * .16, At.Z + CamM.Z); const int32 X = J * (NU + 1) + U, V = V0 + X; Seen[X] = (Dn | At) < 0; Exact[X] = At * 100; P[V] = FVector3f(Exact[X]); Aw[X] = A; U4[V] = Uv(Dn.X, Dn.Y, K, Tm, A, Dn.Z, G, B);
		} }, Par);
		if (bFront) ParallelFor(NV + 1, [&](int32 J) { for (int32 U = 0; U <= NU; U++)      // 鼓起來以後的表面轉到側面就淡掉：只看球的方向的話，凸出來的那一塊會露出一格一格的稜角【提案】
		{
			const auto Pt = [&](int32 j, int32 u) { return Exact[FMath::Clamp(j, 0, NV) * (NU + 1) + (u + NU) % NU]; }; const int32 V = J * (NU + 1) + U; FVector Nm = ((Pt(J, U + 1) - Pt(J, U - 1)) ^ (Pt(J + 1, U) - Pt(J - 1, U))).GetSafeNormal(); if ((Nm | (Exact[V] - O * 100)) < 0) Nm = -Nm;
			U4[V0 + V].V[4] = float(Aw[V] * FMath::Square(FMath::SmoothStep(-.05, .42, -(Nm | Exact[V].GetSafeNormal()))));
		} }, Par);
		for (int32 J = 0; J < NV; J++) for (int32 U = 0; U < NU; U++) { const int32 a = J * (NU + 1) + U, b = a + 1, c = a + NU + 1, d = c + 1; const uint32 v = V0; if (!bFront || Seen[a] || Seen[b] || Seen[c] || Seen[d]) I.Append({v + a, v + b, v + c, v + b, v + d, v + c}); }
	};
	const auto Burst = [&](const FxSim::Burst& B)
	{
		const FxSim::BurstNow W = FxSim::At(B); const FVector O = Rel(B.p); const double S = B.t;
		if (W.a > .004) Ball(O, W.r, 14, 96, 48, true, [&](const FVector& D, const FVector& C, double& R, double& T, double& A, double& G, double& Sd)
		{
			const double b = Fbm(D.Y * 2.6 + B.seed, D.Z * 2.6 + B.seed * .7 - S * .9, D.X * 2.6 + S * .4) * .7 + Fbm(D.Y * 6 + S * .7, D.Z * 6 + B.seed, D.X * 6 - S) * .3, Mu = FMath::Clamp(D | C, 0.0, 1.0);
			R = .74 + .36 * b; T = S; A = W.a * FMath::SmoothStep(0.0, .35, Mu); G = W.heat + (b - .5) * .7 + (Mu - .6) * .8; Sd = B.seed;
		});
		if (W.glowA > .003) Ball(O, W.glowR, 15, 48, 24, false, [&](const FVector&, const FVector&, double&, double&, double& A, double&, double&) { A = W.glowA; });
		if (W.shellA > .003) Ball(O, W.shellR, 16, 48, 24, false, [&](const FVector&, const FVector&, double&, double& T, double& A, double&, double&) { A = W.shellA; T = S / .9; });
	};
	// 雷射在地上燒的焦痕：平貼在坡面，最先畫。抬高半公尺，再往鏡頭拉近千分之三，才不會和地面搶前後
	const auto Burned = [&](const FxSim::Burn& B, double Heat, double Char)
	{
		const FVector Nn(B.n.x, B.n.y, B.n.z), Hd = FVector(FMath::Cos(B.turn), FMath::Sin(B.turn), 0), X = (Hd - Nn * (Hd | Nn)).GetSafeNormal() * B.size * .5, Y = (Nn ^ X) * .8; const FVector O = (Rel(B.p) + FVector(0, 0, .5)) * .997;
		if ((O | F) < 1) return; const int32 V = Vert(O - X - Y, 0, 0, 17, Heat, Char, B.seed, 0, 0); Vert(O + X - Y, 1, 0, 17, Heat, Char, B.seed, 0, 0); Vert(O + X + Y, 1, 1, 17, Heat, Char, B.seed, 0, 0); Vert(O - X + Y, 0, 1, 17, Heat, Char, B.seed, 0, 0); Quad(V);
	};
	for (const FxSim::Burn& B : Sim.burns) if (const double Ch = FxSim::BurnChar(B); Ch > 0) Burned(B, FxSim::BurnHeat(B), Ch);
	const auto Board = [&](const FQuad& Q, FPart& P)
	{
		const Puff& S = *Q.Q; const FVector O = Rel(S.p); const double Cs = FMath::Cos(S.rot) * Q.Half, Sn = FMath::Sin(S.rot) * Q.Half; FVector Y = Up * -Cs + Rt * Sn, X = Rt * Cs + Up * Sn; const double Id = (Q.K == Flame ? 18 : Q.K) + (S.ax.x != 0 || S.ax.y != 0 || S.ax.z != 0 ? .25 : 0); if (S.pull > 0) { const FVector Vl(S.v.x, S.v.y, S.v.z); const double A = Vl | Rt, B = Vl | Up, Sp = FMath::Sqrt(A * A + B * B); if (Sp > 1) { const FVector Dn = (Rt * A + Up * B) / Sp; Y = Dn * (Q.Half * (1 + S.pull * FMath::Min(1.0, Sp / 60))); X = FVector::CrossProduct(F, Dn) * Q.Half; } }      // 水：沿著飛的方向拉長，才是一股一股的
		if (Q.K == Flame) X *= .5;      // 貼圖由上往下；火苗的格子是瘦長的。種類多 .25＝飛彈尾煙，材質看到就不做碰到東西的柔邊
		P3 Tint{S.r, S.g, S.b}; if (Q.K == Smoke) for (const FxSim::Burst& B : Sim.bursts)      // 大火球旁邊的水霧、煙被火照亮：網頁版沒有，火前面的白霧會是一塊死灰【提案】
		{
			const FxSim::BurstNow W = FxSim::At(B); const double Hot = FMath::Clamp(W.heat, 0.0, 1.0) * W.a, Gap = FVector::Dist(FVector(S.p.x, S.p.y, S.p.z), FVector(B.p.x, B.p.y, B.p.z)) / FMath::Max(W.r, 1.0), Lit = Hot * FMath::Square(FMath::Clamp(1.8 - Gap, 0.0, 1.0)); Tint = {Tint.x * (1 + 1.4 * Lit), Tint.y * (1 + .7 * Lit), Tint.z * (1 + .1 * Lit)};
		}
		const double Low = O.Z + CamM.Z - FMath::Abs(X.Z) - FMath::Abs(Y.Z), Soft = Q.Half * .3;
		if (Low < Soft && Q.bSea)      // 泡在海裡的看板：被海面切斷會是一條直的硬邊，改成往海面淡掉（直徑的一成五）【提案】
		{
			struct FCorner { FVector At; double U, V; }; using FPoly = TArray<FCorner, TInlineAllocator<8>>; const double Sea = -CamM.Z; const FPoly All = {{O - X - Y, 0, 0}, {O + X - Y, 1, 0}, {O + X + Y, 1, 1}, {O - X + Y, 0, 1}};
			const auto Cut = [](const FPoly& In, double H, double Side) { FPoly Out; for (int32 A = 0; A < In.Num(); A++) { const FCorner &M = In[A], &E = In[(A + 1) % In.Num()]; const double Da = (M.At.Z - H) * Side, Db = (E.At.Z - H) * Side; if (Da >= 0) Out.Add(M); if ((Da >= 0) != (Db >= 0)) { const double K = Da / (Da - Db); Out.Add({FMath::Lerp(M.At, E.At, K), FMath::Lerp(M.U, E.U, K), FMath::Lerp(M.V, E.V, K)}); } } return Out; };
			const auto Fan = [&](const FPoly& Shape) { if (Shape.Num() < 3) return; const int32 V0 = P.Pos.Num(); for (const FCorner& M : Shape) VertIn(P, M.At, M.U, M.V, Id, S.cell, Q.A * FMath::Clamp((M.At.Z - Sea) / Soft, 0.0, 1.0), Tint.x, Tint.y, Tint.z); for (int32 A = 2; A < Shape.Num(); A++) P.Index.Append({uint32(V0), uint32(V0 + A - 1), uint32(V0 + A)}); };
			Fan(Cut(All, Sea + Soft, 1)); Fan(Cut(Cut(All, Sea, 1), Sea + Soft, -1)); return;
		}
		const int32 V = VertIn(P, O - X - Y, 0, 0, Id, S.cell, Q.A, Tint.x, Tint.y, Tint.z); VertIn(P, O + X - Y, 1, 0, Id, S.cell, Q.A, Tint.x, Tint.y, Tint.z); VertIn(P, O + X + Y, 1, 1, Id, S.cell, Q.A, Tint.x, Tint.y, Tint.z); VertIn(P, O - X + Y, 0, 1, Id, S.cell, Q.A, Tint.x, Tint.y, Tint.z); QuadIn(P, V);
	};
	// 照排好的先後寫：廣域爆炸彈的火球自己寫；中間連續的煙、火切成一批一批，多個核心同時算，再照順序接起來
	for (int32 At = 0; At < Qs.Num();)
	{
		if (Qs[At].B) { Burst(*Qs[At++].B); continue; }
		int32 End = At; while (End < Qs.Num() && !Qs[End].B) End++; constexpr int32 Lot = 256; const int32 Num = End - At; if (Num <= Lot) { for (; At < End; At++) Board(Qs[At], *To); continue; }
		static TArray<FPart> Lots; const int32 NL = FMath::DivideAndRoundUp(Num, Lot); if (Lots.Num() < NL) Lots.SetNum(NL); TArray<FIntPoint, TInlineAllocator<128>> Base; FIntPoint Sum(To->Pos.Num(), To->Index.Num());
		ParallelFor(NL, [&](int32 L) { FPart& P = Lots[L]; P.Reset(); for (int32 J = At + L * Lot, E = FMath::Min(J + Lot, End); J < E; J++) Board(Qs[J], P); });
		for (int32 L = 0; L < NL; L++) { Base.Add(Sum); Sum += FIntPoint(Lots[L].Pos.Num(), Lots[L].Index.Num()); } To->Pos.SetNumUninitialized(Sum.X, EAllowShrinking::No); To->Uv.SetNumUninitialized(Sum.X, EAllowShrinking::No); To->Index.SetNumUninitialized(Sum.Y, EAllowShrinking::No);
		ParallelFor(NL, [&](int32 L) { const FPart& P = Lots[L]; const FIntPoint B = Base[L]; FMemory::Memcpy(&To->Pos[B.X], P.Pos.GetData(), P.Pos.NumBytes()); FMemory::Memcpy(&To->Uv[B.X], P.Uv.GetData(), P.Uv.NumBytes()); uint32* I = &To->Index[B.Y]; for (const uint32 V : P.Index) *I++ = V + B.X; }); At = End;
	}
	for (const Spark& S : Sim.sparks)      // 火星：沿速度拉長 .075 秒，半寬 .5 m、遠處至少距離的 .0028 倍；近處最多 .005 倍（1080 條線約 9 點寬【提案】：網頁沒有上限，從鏡頭旁飛過會變成幾十點寬的白色粗棒）
	{
		const FVector H = Rel(S.p), E = H - FVector(S.v.x, S.v.y, S.v.z) * .075; const double Zh = H | F, Ze = E | F; if (Zh < 1 || Ze < 1) continue;
		const double Wh = FMath::Clamp(.5, Zh * .0028, Zh * .005), We = FMath::Clamp(.5, Ze * .0028, Ze * .005), A = S.life / S.maxLife; const FVector Sd = E - H, Ph = (Sd ^ H).GetSafeNormal(UE_SMALL_NUMBER, Rt), Pe = (Sd ^ E).GetSafeNormal(UE_SMALL_NUMBER, Rt);
		const int32 V = Vert(H - Ph * Wh, -Wh, Wh, 8, 0, A, 0, 0, 0); Vert(H + Ph * Wh, Wh, Wh, 8, 0, A, 0, 0, 0); Vert(E + Pe * We, We, We, 8, 1, A, 0, 0, 0); Vert(E - Pe * We, -We, We, 8, 1, A, 0, 0, 0); Quad(V);
	}
	// 飛彈尾焰：兩層錐面加噴口光暈（GameView.ts buildMissileMesh）。都是加亮，先後不影響
	const auto Cone = [&](const FxSim::Jet& J, double R0, double L, double A, double R, double G, double B)
	{
		const FVector D(J.back.x, J.back.y, J.back.z), O = Rel(J.tail), X = (FMath::Abs(D.Z) < .9 ? FVector::UpVector : FVector::ForwardVector).Cross(D).GetSafeNormal(), Y = D ^ X; const uint32 V0 = To->Pos.Num();
		for (uint32 K = 0; K < 12; K++) { const double a = K * UE_DOUBLE_PI / 6; Vert(O + (X * FMath::Cos(a) + Y * FMath::Sin(a)) * R0, 0, 0, 10, 0, A, R, G, B); } Vert(O + D * L, 0, 0, 10, 0, A, R, G, B);
		for (uint32 K = 0; K < 12; K++) To->Index.Append({V0 + K, V0 + (K + 1) % 12, V0 + 12});
	};
	const auto Motorfire = [&](const FxSim::Jet& J, double A)
	{
		const FVector O = Rel(J.tail); if ((O | F) < 1) return; Cone(J, J.rad * 2.2, 2.6 * J.len, .9 * A, 1, .333, .071); Cone(J, J.rad * 1.2, 1.43 * J.len, A, 1, .627, .29);
		const double H = J.rad * 5.5; const FVector X = Rt * H, Y = Up * -H; const int32 V = Vert(O - X - Y, 0, 0, 11, 0, A, 1, .541, .227); Vert(O + X - Y, 1, 0, 11, 0, A, 1, .541, .227); Vert(O + X + Y, 1, 1, 11, 0, A, 1, .541, .227); Vert(O - X + Y, 0, 1, 11, 0, A, 1, .541, .227); Quad(V);
	};
	for (const FxSim::Jet& J : Sim.jets) Motorfire(J, 1);
	// 曳光彈：半寬 .45 m、遠處至少距離的 .0026 倍、亮度 1（網頁 COMMON.tracerFx 2.5 換算後）
	const auto Tracer = [&](const FVector& H, const FVector& E0, double A)
	{
		const FVector E = (H - E0).SizeSquared() < 1e-6 ? H - F : E0; double Zh = H | F, Ze = E | F; if (Zh < .5 || Ze < .5) return;
		const double Wh = FMath::Max(.45, Zh * .002625), We = FMath::Max(.45, Ze * .002625); const FVector Sd = E - H, Ph = (Sd ^ H).GetSafeNormal(UE_SMALL_NUMBER, Rt), Pe = (Sd ^ E).GetSafeNormal(UE_SMALL_NUMBER, Rt);
		const int32 V = Vert(H - Ph * Wh, -Wh, Wh, 9, 0, A, 0, 0, 0); Vert(H + Ph * Wh, Wh, Wh, 9, 0, A, 0, 0, 0); Vert(E + Pe * We, We, We, 9, 1, A, 0, 0, 0); Vert(E - Pe * We, -We, We, 9, 1, A, 0, 0, 0); Quad(V);
	};
	// 電磁砲（網頁 slugMat：半寬 1.7 m、遠處至少距離的 .009 倍）、雷射（beamMat：4.2 m、.014 倍，再乘 .35～1 的強度）
	const auto Ribbon = [&](const FVector& H, const FVector& E, int32 K, double Wide, double MinK, double Mul, double A, double R, double G)
	{
		FVector a = H, b = E; double Zh = a | F, Ze = b | F; if (Zh < .5 && Ze < .5) return; if (Zh < .5) { a = a + (b - a) * ((.5 - Zh) / (Ze - Zh)); Zh = .5; } if (Ze < .5) { b = b + (a - b) * ((.5 - Ze) / (Zh - Ze)); Ze = .5; }
		const double Wh = FMath::Max(Wide, Zh * MinK) * Mul, We = FMath::Max(Wide, Ze * MinK) * Mul, Lh = K == 13 ? (a - H).Size() : 0, Le = K == 13 ? (b - H).Size() : 1; const FVector Sd = b - a, Ph = (Sd ^ a).GetSafeNormal(UE_SMALL_NUMBER, Rt), Pe = (Sd ^ b).GetSafeNormal(UE_SMALL_NUMBER, Rt);
		const int32 V = Vert(a - Ph * Wh, -Wh, Wh, K, Lh, A, R, G, 0); Vert(a + Ph * Wh, Wh, Wh, K, Lh, A, R, G, 0); Vert(b + Pe * We, We, We, K, Le, A, R, G, 0); Vert(b - Pe * We, -We, We, K, Le, A, R, G, 0); Quad(V);
	};
	for (const FxSim::Slug& S : Sim.slugs) Ribbon(Rel(S.head), Rel(S.tail), 12, 1.7, .009, 1, 1, 0, 0);
	const double Tb = FMath::Fmod(Time, 600.0);
	for (const FxSim::Beam& B : Sim.beams)
	{
		const FVector S = Rel(B.s), E = Rel(B.e); const double L = (E - S).Size(), Mul = .35 + .65 * B.power; if (B.back <= 0) { Ribbon(E, S, 13, 4.2, .014, Mul, B.power, L, Tb); continue; }
		// 看不到自機的視角：光束從畫面下緣外面伸進來，下寬上窄（網頁 aPow ≥ 4 那一段：下端在畫面高的 −1.32、半寬 1.55）
		const double Zh = E | F, Z0 = .5; if (Zh < 1) continue; const double Wh = FMath::Max(4.2, Zh * .014) * Mul, W0 = 1.55 * Tan * 16 / 9 * Z0; const FVector N0 = F * Z0 - Up * (1.32 * Tan * Z0);
		const int32 V = Vert(E - Rt * Wh, -Wh, Wh, 13, 0, B.power, L + B.back, Tb, 0); Vert(E + Rt * Wh, Wh, Wh, 13, 0, B.power, L + B.back, Tb, 0); Vert(N0 + Rt * W0, W0, W0, 13, L + B.back, B.power, L + B.back, Tb, 0); Vert(N0 - Rt * W0, -W0, W0, 13, L + B.back, B.power, L + B.back, Tb, 0); Quad(V);
	}
	if (bPrewarm)
	{
		Ribbon(F * 40, F * 41, 12, .05, 0, 1, 0, 0, 0); Ribbon(F * 40, F * 41, 13, .05, 0, 1, 0, 1, 0); FxSim::Burn B; B.p = {CamM.X + F.X * 40, CamM.Y + F.Y * 40, CamM.Z + F.Z * 40}; B.n = {0, 0, 1}; B.size = .1; Burned(B, 0, 0);
		for (int32 K = 14; K < 17; K++) Ball(F * 40, .05, K, 6, 4, false, [](const FVector&, const FVector&, double&, double&, double&, double&, double&) {}); FAzrPrewarm::Get().Mark(WarmHeavy);
	}
	for (const FxSim::Tracer& B : Sim.tracers) Tracer(Rel(B.head), Rel(B.tail), 1);
	if (bPrewarm) { FxSim::Jet J; J.tail = {CamM.X + F.X * 40, CamM.Y + F.Y * 40, CamM.Z + F.Z * 40}; J.back = {F.X, F.Y, F.Z}; Motorfire(J, 0); Tracer(F * 40, F * 41, 0); FAzrPrewarm::Get().Mark(WarmArms); }
	if (bPrewarm)      // 鏡頭前 40 m 一片 10 公分、不透明度 0 的煙。不經過 Sim：剛冒出來的煙濃度是 0，會被上面跳過，等於沒畫（12-27 雲端查到，以前那一版就是這樣）
	{
		const FVector O = F * 40, X = Rt * .05, Y = Up * -.05; const int32 V = Vert(O - X - Y, 0, 0, Smoke, 0, 0, 0, 0, 0); Vert(O + X - Y, 1, 0, Smoke, 0, 0, 0, 0, 0); Vert(O + X + Y, 1, 1, Smoke, 0, 0, 0, 0, 0); Vert(O - X + Y, 0, 1, Smoke, 0, 0, 0, 0, 0); Quad(V); FAzrPrewarm::Get().Mark(WarmPuff);
	}
	const FVector Org = CamM * 100; Mesh->SetWorldLocationAndRotation(Org, FQuat::Identity);
	azrcpu::Get().Puffs = Qs.Num(); azrcpu::Get().Verts = To->Pos.Num(); To = &Out.Part[1];
	const auto AddWave = [&](const FVector& Way, double Rad, double K, double Dep)
	{
		const double Hs = Rad * 1.35 + .1, Z = FMath::Max(Dep * (Way.GetSafeNormal() | F), .5), W = Hs * 2 * Tan * Z; const FVector O = Way * (Z / (Way | F));      // 殼的前緣放在圓心前面一個半徑的地方：更近的東西（自機）不被扭曲
		const int32 V = Vert(O - Rt * W + Up * W, -Hs, -Hs, Rad, K, 0, 0, 0, 0); Vert(O + Rt * W + Up * W, Hs, -Hs, Rad, K, 0, 0, 0, 0); Vert(O + Rt * W - Up * W, Hs, Hs, Rad, K, 0, 0, 0, 0); Vert(O - Rt * W - Up * W, -Hs, Hs, Rad, K, 0, 0, 0, 0); Quad(V);
	};
	for (const Wave& W : Sim.waves) { const FVector Way = Rel(W.p); double Rad, K, Dep; if ((Way | F) > 1 && WaveOnScreen(W, Way.Size(), Tan, Rad, K, Dep)) AddWave(Way, Rad, K, Dep); }
	if (bPrewarm) AddWave(F * 40, .05, 1e-4, 40);
	if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) AzrSetTone(Mat, AzrToneAt(Dir->SunElevationDeg()));
	const azrcpu::FScope Cpu2(azrcpu::BoomPut);
	if (bFast) { Fast->Commit(); if (bSlowDrawn) { Mesh->ClearAllMeshSections(); bSlowDrawn = false; } }
	else
	{
		const auto Flat = [&](int32 Sec)      // 舊的交法：攤成一組一組的雙精度陣列
		{
			const FPart& P = Out.Part[Sec]; if (P.Index.IsEmpty()) { Mesh->ClearMeshSection(Sec); return; } const int32 Num = P.Pos.Num(); TArray<FVector> Pos, N; TArray<int32> I; TArray<FVector2D> U[4]; TArray<FLinearColor> C; TArray<FProcMeshTangent> T; Pos.Reserve(Num); N.Init(-F, Num); for (auto& u : U) u.Reserve(Num);
			for (int32 V = 0; V < Num; V++) { Pos.Add(FVector(P.Pos[V])); for (int32 K = 0; K < 4; K++) U[K].Add(FVector2D(P.Uv[V].V[K * 2].GetFloat(), P.Uv[V].V[K * 2 + 1].GetFloat())); } for (const uint32 V : P.Index) I.Add(int32(V)); Mesh->CreateMeshSection_LinearColor(Sec, Pos, I, N, U[0], U[1], U[2], U[3], C, T, false);
		};
		Flat(0); Flat(1); bSlowDrawn = true; Fast->Begin(); Fast->Commit();
	}
	WaveMat->SetScalarParameterValue(TEXT("Time"), FMath::Fmod(Time, 600.0));
}
