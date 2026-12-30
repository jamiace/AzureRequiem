// AAzrBoom 實作。看板大小、近距離淡出、大小上限照 Effects.ts 的頂點著色器；先後照 fxOrder.ts（遠的一整層先畫，同層照種類，同種由遠到近）
#include "AzrBoom.h"
#include "AzrPrewarm.h"
#include "AzrTone.h"
#include "AzrWeatherDirector.h"

#include "AzrWeatherDirector.h"
#include "Components/PointLightComponent.h"
#include "Engine/TextureRenderTargetCube.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "ProceduralMeshComponent.h"

using namespace azrw::fx;
using FxSim = azrw::fx::Sim;

// 飛彈尾煙從正後方看，幾百團煙疊在同一處，成了一顆平滑的球（網頁版也是）。1：每團照視線和煙的夾角變淡，疊起來和從旁邊看差不多濃
static TAutoConsoleVariable<int32> CVarTrailThin(TEXT("azr.TrailThin"), 0, TEXT("飛彈尾煙順著看：0＝照網頁版（疊成一顆球）；1＝變薄，看得到後面的爆炸【提案】；2＝拍對照用，每 10 格輪流"));

// 網頁版的閃光 .35 秒就熄，火球還會再亮兩秒，海面卻先全黑（查證 12-30 指出）
static TAutoConsoleVariable<float> CVarFireSea(TEXT("azr.FireSea"), 0.f, TEXT("海面的光跟著火球一起暗：0＝照網頁版（閃光 .35 秒熄掉，海就黑了）；1＝火球最亮時和閃光一樣亮，之後照火球剩下多少火一起暗【提案】"));
static TAutoConsoleVariable<float> CVarFireSmoke(TEXT("azr.FireSmoke"), 0.f, TEXT("黑煙朝火的那一面被照亮：0＝不照（網頁版也沒有，它的煙是固定的灰）；數字＝火比「畫面剛好白」亮幾倍，試 5；飛彈尾煙不照【提案】"));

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
	if (K < ExA || K > ExBig) return K == FireBall ? .21 : K == Flame ? .1 : .6;      // 小火團又密又亮，用 .2 時船上的火照不亮旁邊的煙（12-30 夜裡拍過）
	const float* T = K == ExA ? A : K == ExB ? B : Big; const int32 I = FMath::Clamp(int32(Cell), 0, 24); return FMath::Lerp(T[I], T[FMath::Min(I + 1, 24)], FMath::Clamp(Cell - I, 0.0, 1.0));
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

AAzrBoom::AAzrBoom()
{
	PrimaryActorTick.bCanEverTick = false;
	Mesh = CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("Boom")); RootComponent = Mesh; Mesh->SetMobility(EComponentMobility::Movable);
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision); Mesh->SetCastShadow(false); Mesh->bAffectDistanceFieldLighting = false; Mesh->bVisibleInRealTimeSkyCaptures = false; Mesh->bVisibleInReflectionCaptures = false;
	Mesh->ComponentTags.Add(TEXT("AzrBoom"));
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
	Mesh->SetMaterial(0, Mat); Mesh->SetMaterial(1, WaveMat); FAzrPrewarm::Get().Add(WarmPuff); FAzrPrewarm::Get().Add(WarmFlash); FAzrPrewarm::Get().Add(WarmArms); FAzrPrewarm::Get().Add(WarmHeavy); return true;
}

void AAzrBoom::Draw(double Dt, const FVector& CamM, const FRotator& Rot, double FovVDeg, double White, bool bNose)
{
	if (!Mat) return;
	const bool bPrewarm = FAzrPrewarm::Get().Drawing();
	const bool bHad = Sim.Any() || bPrewarm; for (double Left = Dt; Left > 1e-6; Left -= 1.0 / 30) Sim.Step(FMath::Min(Left, 1.0 / 30)); Time += Dt;
	Flash->SetVisibility(Sim.flashT < 1);
	if (Sim.flashT < 1) { Flash->SetWorldLocation(FVector(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z) * 100); Flash->SetAttenuationRadius(float(Sim.flashR * 100)); Flash->SetIntensity(float(Sim.flashI * FMath::Square(1 - Sim.flashT) * White)); }      // 網頁的光強 × 「畫面 1＝幾 nits」
	// 爆炸光也照亮附近的雲（同網頁版：同一盞燈交給雲）
	if (Sim.flashT < 1)
	{
		const double Away = FMath::Max(60.0, (FVector(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z) - CamM).Size()), Cap = 3 * Away * Away * (bHush ? 1 : FMath::Pow(FMath::Max(1.0, Away / 150), 4));      // 在雲裡擦撞、墜毀時火光就在鏡頭旁邊，照雲會整片全白：150 m 內收小，400 m 外照舊【提案】
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->AddCloudLamp(FVector(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z) * 100, FLinearColor(1.f, .69f, .376f) * float(FMath::Min(2.5e6 * Sim.flashS, Cap) * FMath::Square(1 - Sim.flashT)));
	}
	// 火有多亮：每一團火的面積 × 動畫那一格真的有多少火（FireIn）。靠近的併成一處，最多 6 處
	struct FBlaze { FVector P = FVector::ZeroVector; double W = 0; }; TArray<FBlaze, TInlineAllocator<6>> Blaze; const float SeaK = CVarFireSea.GetValueOnGameThread(), SmokeK = CVarFireSmoke.GetValueOnGameThread();
	if (SeaK > 0 || SmokeK > 0)
	{
		double Now = 0; const FVector Fl(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z);
		for (const int32 K : {int32(ExBig), int32(ExA), int32(ExB), int32(FireBall), int32(Flame), int32(Fire)}) for (const Puff& Q : Sim.pool[K])
		{
			const double W = Q.a * Q.size * Q.size * FireIn(K, Q.cell) * (K == Fire ? .7 * Q.r + .3 * Q.g : 1); if (W < .01) continue; const FVector At(Q.p.x, Q.p.y, Q.p.z);
			if (FVector::DistSquared(At, Fl) < 9e4) Now += W;
			FBlaze* Best = Blaze.FindByPredicate([&](const FBlaze& B) { return FVector::DistSquared(B.P, At) < 3600; }); if (!Best) { if (Blaze.Num() >= 6) continue; Best = &Blaze.AddDefaulted_GetRef(); }
			Best->W += W; Best->P += (At - Best->P) * (W / Best->W);
		}
		// 船上的小火一秒才冒六團，照原樣算，旁邊的煙會一亮一黑地閃（12-30 夜裡量到）：變亮當下就亮，變暗用半秒【提案】
		const double Keep = FMath::Exp(-Dt / .5);
		for (const FVector4& E : Ember)
		{
			const FVector At(E.X, E.Y, E.Z); const double W = E.W * Keep; if (W < .5) continue;
			if (FBlaze* B = Blaze.FindByPredicate([&](const FBlaze& B) { return FVector::DistSquared(B.P, At) < 3600; })) B->W = FMath::Max(B->W, W); else if (Blaze.Num() < 6) Blaze.Add({At, W});
		}
		Ember.Reset(); for (const FBlaze& B : Blaze) Ember.Add(FVector4(B.P, B.W));
		if (Sim.flashT <= Dt / Sim.flashLife + 1e-6) FireTop = 0;
		FireTop = FMath::Max(FireTop, Now);      // 海面很亮時會收住（AzrV2_PointLight 的上限），照火量等比給的話，火都變成煙了海還是滿亮；取 2.5 次方才會一起暗（12-30 夜裡量的）【提案】
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld()); Dir && SeaK > 0 && Now > .01 && FireTop > 0) Dir->SetSeaFire(Fl * 100, FLinearColor(1.f, .69f, .376f) * float(2.5e6 * Sim.flashS * SeaK * FMath::Pow(Now / FireTop, 2.5)));
	}
	else Ember.Reset();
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
	struct FQuad { uint64 Key; const Puff* Q; double Half, A; int32 K; const FxSim::Burst* B = nullptr; }; TArray<FQuad> Qs;
	const AAzrWeatherDirector* Sky = AAzrWeatherDirector::Find(GetWorld()); const AAzrWeatherDirector* Nuke = Sky && Sky->HasNuke() ? Sky : nullptr;
	// 先畫遠的再畫近的，照每一團自己的距離（火球從前緣算，所以同一個爆炸裡大半的煙在火後面）。網頁版是分段（60、150、400 m…）再照種類排：
	// 鏡頭飛進下一段的那一格，整個爆炸的先後一次全換，黑煙後面的火突然亮起來（12-29 查證：7.35→7.40 秒）【提案，和網頁版不同】
	const auto Order = [](double Dist, uint64 Kind, uint32 Serial) { return (uint64(0xfffff - FMath::Clamp(int64(FMath::Loge(1 + FMath::Max(Dist, 0.0)) * 80000), int64(0), int64(0xfffff))) << 28) | (Kind << 24) | (Serial & 0xffffff); };
	for (int32 K = 0; K < KindCount; K++)
	{
		const PoolDef& D = Def(K); static const uint64 Ord[KindCount] = {0, 1, 2, 3, 4, 5, 6, 8, 7};
		for (const Puff& Q : Sim.pool[K])
		{
			const FVector To = FVector(Q.p.x, Q.p.y, Q.p.z) - CamM; const double Z = To | F; if (Q.a < .004f || Z < Near0) continue;
			const bool bTrail = Q.ax.x != 0 || Q.ax.y != 0 || Q.ax.z != 0; const double Gone = bTrail ? Near1 : FMath::Max(Near1, FMath::Min(40.0, Q.size * .8));      // 飛彈尾煙照網頁版不動；爆炸的大團煙和火早一點淡：每秒飛一百多公尺，只留 4 公尺淡出的話，擋在鏡頭前的黑煙一格就不見，後面的火突然亮起來【提案】
			const double Scale = K == Skirt ? 600 : Px;      // 貼地煙圈在網頁裡大小基準固定 600（沒有跟著視窗），照樣保留
			double Want = Q.size * Scale / FMath::Max(Z, 1.0), A = Q.a * FMath::SmoothStep(Near0, Gone, Z); if (Want > D.maxPx) { A *= FMath::Max(.2, D.maxPx / Want); Want = D.maxPx; } Want = FMath::Max(Want, K == Fire ? 2.6 : K == Smoke || K == Skirt ? 1.5 : 2);
			const double Dist = To.Size(); if (bThin && K == Smoke) { const double C = (To | FVector(Q.ax.x, Q.ax.y, Q.ax.z)) / FMath::Max(Dist, 1.0); A *= FMath::Max(.06, FMath::Sqrt(FMath::Max(0.0, 1 - C * C))); }
			if (Nuke && Dist > 500) A *= 1 - Nuke->NukeCover(CamM, CamM + To);      // 在蕈狀雲後面
			if (A < .004) continue;
			Qs.Add({Order(Dist - ((K >= ExA && K <= ExBig) || D.add ? FMath::Min(Q.size * .5, Dist * .9) : 0), Ord[K], Q.serial), &Q, Want * FMath::Max(Z, 1.0) / Px * .5, A, K});
		}
	}
	for (const FxSim::Burst& B : Sim.bursts) { if (Nuke && Nuke->NukeCover(CamM, FVector(B.p.x, B.p.y, B.p.z)) > .5) continue; const double Q = (FVector(B.p.x, B.p.y, B.p.z) - CamM).SizeSquared(); Qs.Add({Order(FMath::Sqrt(Q), 9, 0), nullptr, 0, 0, 0, &B}); }
	Qs.Sort([](const FQuad& X, const FQuad& Y) { return X.Key < Y.Key; });
	TArray<FVector> P, N; TArray<int32> I; TArray<FVector2D> U0, U1, U2, U3; TArray<FLinearColor> C; TArray<FProcMeshTangent> T;
	const auto Rel = [&](const P3& Q) { return FVector(Q.x, Q.y, Q.z) - CamM; };
	const auto Vert = [&](const FVector& At, double U, double V, double K, double Cell, double A, double R, double G, double B) { P.Add(At * 100); N.Add(-F); U0.Add({U, V}); U1.Add({K, Cell}); U2.Add({A, R}); return U3.Add({G, B}); };
	// 煙的看板四個角各吃多少火光（角在煙團的哪一邊，就當那裡的表面朝哪邊，中間朝鏡頭）。火當成面積 W 的發光面：亮度 × W ÷ (π d² ＋ W)
	const auto Glow = [&](int32 V, const FVector& O, double Half)
	{
		C.SetNumZeroed(P.Num()); if (Blaze.IsEmpty()) return;
		for (int32 J = V; J < P.Num(); J++)
		{
			const FVector At = P[J] / 100, Nm = ((At - O) / FMath::Max(Half, .1) - O.GetSafeNormal() * .6).GetSafeNormal(); double E = 0;
			for (const FBlaze& B : Blaze) { const FVector To = B.P - CamM - O; const double D2 = To.SizeSquared(); E += B.W / (UE_DOUBLE_PI * D2 + B.W) * FMath::Clamp((To.GetSafeNormal() | Nm) * .6 + .4, 0.0, 1.0); }
			C[J] = FLinearColor(float(FMath::Sqrt(E * 12 / (1 + E * 30))), 0, 0, 0);      // 近的火球收住、遠的小火照得到：真的火比畫面白亮很多倍，等比算的話船上的火只照得出全黑（12-30）【提案】
		}
	};
	const auto Quad = [&](int32 V) { I.Append({V, V + 1, V + 2, V, V + 2, V + 3}); };
	// 一顆球（廣域爆炸彈）：U0＝方向的北、東，A＝濃度，R＝方向的高，T、G、B 每種自己用；F1 裡的 R 是這個方向往外鼓到幾成
	const auto Ball = [&](const FVector& O, double Rad, int32 K, int32 NU, int32 NV, bool bFront, TFunctionRef<void(const FVector& Dir, const FVector& ToCam, double& R, double& T, double& A, double& G, double& B)> F1)
	{
		const int32 V0 = P.Num(); TArray<bool> Seen; Seen.SetNumUninitialized((NU + 1) * (NV + 1));
		for (int32 J = 0; J <= NV; J++) for (int32 U = 0; U <= NU; U++)
		{
			const double Th = J * UE_DOUBLE_PI / NV, Ph = U * 2 * UE_DOUBLE_PI / NU; const FVector Dn(FMath::Sin(Th) * FMath::Cos(Ph), FMath::Sin(Th) * FMath::Sin(Ph), FMath::Cos(Th)); double R = 1, Tm = 0, A = 0, G = 0, B = 0; F1(Dn, -(O + Dn * Rad).GetSafeNormal(), R, Tm, A, G, B);
			const FVector At = O + Dn * (Rad * R); Seen[P.Num() - V0] = (Dn | At) < 0; Vert(At, Dn.X, Dn.Y, K, Tm, A, Dn.Z, G, B);
		}
		for (int32 J = 0; J < NV; J++) for (int32 U = 0; U < NU; U++) { const int32 a = J * (NU + 1) + U, b = a + 1, c = a + NU + 1, d = c + 1; if (!bFront || Seen[a] || Seen[b] || Seen[c] || Seen[d]) I.Append({V0 + a, V0 + b, V0 + c, V0 + b, V0 + d, V0 + c}); }
	};
	const auto Burst = [&](const FxSim::Burst& B)
	{
		const FxSim::BurstNow W = FxSim::At(B); const FVector O = Rel(B.p); const double S = B.t;
		if (W.a > .004) Ball(O, W.r, 14, 64, 32, true, [&](const FVector& D, const FVector& C, double& R, double& T, double& A, double& G, double& Sd)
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
	for (const FQuad& Q : Qs)
	{
		if (Q.B) { Burst(*Q.B); continue; }
		const Puff& S = *Q.Q; const FVector O = Rel(S.p); const double Cs = FMath::Cos(S.rot) * Q.Half, Sn = FMath::Sin(S.rot) * Q.Half; const FVector Y = Up * -Cs + Rt * Sn; FVector X = Rt * Cs + Up * Sn; const double Id = (Q.K == Flame ? 18 : Q.K) + (S.ax.x != 0 || S.ax.y != 0 || S.ax.z != 0 ? .25 : 0); if (Q.K == Flame) X *= .5;      // 貼圖由上往下；火苗的格子是瘦長的。種類多 .25＝飛彈尾煙，材質看到就不做碰到東西的柔邊
		const int32 V = Vert(O - X - Y, 0, 0, Id, S.cell, Q.A, S.r, S.g, S.b); Vert(O + X - Y, 1, 0, Id, S.cell, Q.A, S.r, S.g, S.b); Vert(O + X + Y, 1, 1, Id, S.cell, Q.A, S.r, S.g, S.b); Vert(O - X + Y, 0, 1, Id, S.cell, Q.A, S.r, S.g, S.b); Quad(V); if (SmokeK > 0 && Q.K <= ExBig && S.ax.x == 0 && S.ax.y == 0 && S.ax.z == 0) Glow(V, O, Q.Half);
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
		const FVector D(J.back.x, J.back.y, J.back.z), O = Rel(J.tail), X = (FMath::Abs(D.Z) < .9 ? FVector::UpVector : FVector::ForwardVector).Cross(D).GetSafeNormal(), Y = D ^ X; const int32 V0 = P.Num();
		for (int32 K = 0; K < 12; K++) { const double a = K * UE_DOUBLE_PI / 6; Vert(O + (X * FMath::Cos(a) + Y * FMath::Sin(a)) * R0, 0, 0, 10, 0, A, R, G, B); } Vert(O + D * L, 0, 0, 10, 0, A, R, G, B);
		for (int32 K = 0; K < 12; K++) I.Append({V0 + K, V0 + (K + 1) % 12, V0 + 12});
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
	Mat->SetScalarParameterValue(TEXT("FireSmoke"), SmokeK);
	const auto Put = [&](int32 Sec) { if (SmokeK > 0) C.SetNumZeroed(P.Num()); else C.Reset(); if (I.IsEmpty()) Mesh->ClearMeshSection(Sec); else Mesh->CreateMeshSection_LinearColor(Sec, P, I, N, U0, U1, U2, U3, C, T, false); P.Reset(); N.Reset(); I.Reset(); U0.Reset(); U1.Reset(); U2.Reset(); U3.Reset(); };
	Put(0);
	const auto AddWave = [&](const FVector& To, double Rad, double K, double Dep)
	{
		const double Hs = Rad * 1.35 + .1, Z = FMath::Max(Dep * (To.GetSafeNormal() | F), .5), W = Hs * 2 * Tan * Z; const FVector O = To * (Z / (To | F));      // 殼的前緣放在圓心前面一個半徑的地方：更近的東西（自機）不被扭曲
		const int32 V = Vert(O - Rt * W + Up * W, -Hs, -Hs, Rad, K, 0, 0, 0, 0); Vert(O + Rt * W + Up * W, Hs, -Hs, Rad, K, 0, 0, 0, 0); Vert(O + Rt * W - Up * W, Hs, Hs, Rad, K, 0, 0, 0, 0); Vert(O - Rt * W - Up * W, -Hs, Hs, Rad, K, 0, 0, 0, 0); Quad(V);
	};
	for (const Wave& W : Sim.waves) { const FVector To = Rel(W.p); double Rad, K, Dep; if ((To | F) > 1 && WaveOnScreen(W, To.Size(), Tan, Rad, K, Dep)) AddWave(To, Rad, K, Dep); }
	if (bPrewarm) AddWave(F * 40, .05, 1e-4, 40);
	if (const AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) AzrSetTone(Mat, AzrToneAt(Dir->SunElevationDeg()));
	Put(1); WaveMat->SetScalarParameterValue(TEXT("Time"), FMath::Fmod(Time, 600.0));
}
