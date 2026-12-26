// AAzrBoom 實作。看板大小、近距離淡出、大小上限照 Effects.ts 的頂點著色器；先後照 fxOrder.ts（遠的一整層先畫，同層照種類，同種由遠到近）
#include "AzrBoom.h"
#include "AzrPrewarm.h"
#include "AzrTone.h"
#include "AzrWeatherDirector.h"

#include "AzrFarBend.h"
#include "AzrWeatherDirector.h"
#include "Components/PointLightComponent.h"
#include "Engine/TextureRenderTargetCube.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "ProceduralMeshComponent.h"

using namespace azrw::fx;

static const TCHAR* const WarmPuff = TEXT("爆炸、煙、水花、震波");
static const TCHAR* const WarmFlash = TEXT("爆炸的火光照地面、照雲");

AAzrBoom::AAzrBoom()
{
	PrimaryActorTick.bCanEverTick = false;
	Mesh = CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("Boom")); RootComponent = Mesh; Mesh->SetMobility(EComponentMobility::Movable);
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision); Mesh->SetCastShadow(false); Mesh->bAffectDistanceFieldLighting = false; Mesh->bVisibleInRealTimeSkyCaptures = false; Mesh->bVisibleInReflectionCaptures = false;
	Mesh->ComponentTags.Add(TEXT("AzrBoom"));
	Flash = CreateDefaultSubobject<UPointLightComponent>(TEXT("Flash")); Flash->SetupAttachment(Mesh); Flash->SetUsingAbsoluteLocation(true); Flash->SetMobility(EComponentMobility::Movable);
	Flash->IntensityUnits = ELightUnits::Candelas; Flash->bUseInverseSquaredFalloff = true; Flash->AttenuationRadius = 400000; Flash->SetCastShadows(false); Flash->LightColor = FColor(0xff, 0xb0, 0x60); Flash->SetVisibility(false);
}

bool AAzrBoom::Build(UTextureRenderTargetCube* Env)
{
	UMaterialInterface *M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/F14/M_AzrBoom.M_AzrBoom")), *W = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/F14/M_AzrBoomWave.M_AzrBoomWave"));
	if (!M || !W) return false;
	Mat = UMaterialInstanceDynamic::Create(M, this); WaveMat = UMaterialInstanceDynamic::Create(W, this); if (Env) Mat->SetTextureParameterValue(TEXT("Env"), Env);
	Mesh->SetMaterial(0, Mat); Mesh->SetMaterial(1, WaveMat); FAzrPrewarm::Get().Add(WarmPuff); FAzrPrewarm::Get().Add(WarmFlash); return true;
}

void AAzrBoom::Draw(double Dt, const FVector& CamM, const FRotator& Rot, double FovVDeg, double White, bool bNose)
{
	if (!Mat) return;
	const bool bPrewarm = FAzrPrewarm::Get().Drawing();
	const bool bHad = Sim.Any() || bPrewarm; for (double Left = Dt; Left > 1e-6; Left -= 1.0 / 30) Sim.Step(FMath::Min(Left, 1.0 / 30)); Time += Dt;
	Flash->SetVisibility(Sim.flashT < 1);
	if (Sim.flashT < 1) { Flash->SetWorldLocation(AzrFarBend::VisualPos(FVector(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z) * 100, CamM * 100)); Flash->SetIntensity(float(2.5e6 * Sim.flashS * FMath::Square(1 - Sim.flashT) * White)); }      // 網頁的光強 × 「畫面 1＝幾 nits」
	// 爆炸光也照亮附近的雲（同網頁版：同一盞燈交給雲）
	if (Sim.flashT < 1)
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) Dir->AddCloudLamp(FVector(Sim.flashP.x, Sim.flashP.y, Sim.flashP.z) * 100, FLinearColor(1.f, .69f, .376f) * float(2.5e6 * Sim.flashS * FMath::Square(1 - Sim.flashT)));
	// 等開場時火光也先亮著（亮到看不出來）：照地面的燈、照雲的那一版著色器都是有燈才用到，不先畫，第一次爆炸會卡 3 秒多（12-27 ROG）
	if (bPrewarm)
	{
		FVector At = CamM + Rot.Vector() * 100; At.Z = FMath::Min(At.Z, 300.0); At *= 100;      // 放低一點才照得到海面、島（燈照 4 km）
		Flash->SetWorldLocation(At); Flash->SetIntensity(1e-3f); Flash->SetVisibility(true);
		if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(GetWorld())) { Dir->AddCloudLamp(At, FLinearColor(1e-3f, 1e-3f, 1e-3f)); Dir->WarmCloudDisturb(); FAzrPrewarm::Get().Mark(WarmFlash); }
	}
	if (!bHad && !Sim.Any()) return;

	const FRotationMatrix Ax(Rot); const FVector F = Ax.GetScaledAxis(EAxis::X), Rt = Ax.GetScaledAxis(EAxis::Y), Up = Ax.GetScaledAxis(EAxis::Z);
	const double Tan = FMath::Tan(FMath::DegreesToRadians(FovVDeg / 2)), Px = 1080 / (2 * Tan), Near0 = bNose ? 12 : 2, Near1 = bNose ? 30 : 6;      // 網頁的大小上限是幾個點：以 1080 條線為準
	struct FQuad { uint64 Key; const Puff* Q; double Half, A; int32 K; }; TArray<FQuad> Qs;
	for (int32 K = 0; K < KindCount; K++)
	{
		const PoolDef& D = Def(K);
		for (const Puff& Q : Sim.pool[K])
		{
			const FVector To = FVector(Q.p.x, Q.p.y, Q.p.z) - CamM; const double Z = To | F; if (Q.a < .004f || Z < Near0) continue;
			const double Scale = K == Skirt ? 600 : Px;      // 貼地煙圈在網頁裡大小基準固定 600（沒有跟著視窗），照樣保留
			double Want = Q.size * Scale / FMath::Max(Z, 1.0), A = Q.a * FMath::SmoothStep(Near0, Near1, Z); if (Want > D.maxPx) { A *= FMath::Max(.2, D.maxPx / Want); Want = D.maxPx; } Want = FMath::Max(Want, K == Fire ? 2.6 : K == Smoke || K == Skirt ? 1.5 : 2);
			if (A < .004) continue; const double Dist = To.Size(); static const uint64 Ord[KindCount] = {0, 1, 2, 3, 4, 5, 6, 7};
			const uint64 Far = D.add ? 0 : 0xfffff - FMath::Min<uint64>(0xfffff, uint64(FMath::Loge(1 + Dist) * 80000)); Qs.Add({(uint64(Band(Dist * Dist)) << 44) | (Ord[K] << 40) | (Far << 20) | (Q.serial & 0xfffff), &Q, Want * FMath::Max(Z, 1.0) / Px * .5, A, K});
		}
	}
	Qs.Sort([](const FQuad& X, const FQuad& Y) { return X.Key < Y.Key; });
	TArray<FVector> P, N; TArray<int32> I; TArray<FVector2D> U0, U1, U2, U3; TArray<FLinearColor> C; TArray<FProcMeshTangent> T;
	const FVector CamCm = CamM * 100; const auto Rel = [&](const P3& Q) { return AzrFarBend::VisualPos(FVector(Q.x, Q.y, Q.z) * 100, CamCm) / 100 - CamM; };      // 40 km 外跟著海往下彎
	const auto Vert = [&](const FVector& At, double U, double V, double K, double Cell, double A, double R, double G, double B) { P.Add(At * 100); N.Add(-F); U0.Add({U, V}); U1.Add({K, Cell}); U2.Add({A, R}); return U3.Add({G, B}); };
	const auto Quad = [&](int32 V) { I.Append({V, V + 1, V + 2, V, V + 2, V + 3}); };
	for (const FQuad& Q : Qs)
	{
		const Puff& S = *Q.Q; const FVector O = Rel(S.p); const double Cs = FMath::Cos(S.rot) * Q.Half, Sn = FMath::Sin(S.rot) * Q.Half; const FVector X = Rt * Cs + Up * Sn, Y = Up * -Cs + Rt * Sn;      // 貼圖由上往下
		const int32 V = Vert(O - X - Y, 0, 0, Q.K, S.cell, Q.A, S.r, S.g, S.b); Vert(O + X - Y, 1, 0, Q.K, S.cell, Q.A, S.r, S.g, S.b); Vert(O + X + Y, 1, 1, Q.K, S.cell, Q.A, S.r, S.g, S.b); Vert(O - X + Y, 0, 1, Q.K, S.cell, Q.A, S.r, S.g, S.b); Quad(V);
	}
	for (const Spark& S : Sim.sparks)      // 火星：沿速度拉長 .075 秒，半寬 .5 m、遠處至少距離的 .0028 倍
	{
		const FVector H = Rel(S.p), E = H - FVector(S.v.x, S.v.y, S.v.z) * .075; const double Zh = H | F, Ze = E | F; if (Zh < 1 || Ze < 1) continue;
		const double Wh = FMath::Max(.5, Zh * .0028), We = FMath::Max(.5, Ze * .0028), A = S.life / S.maxLife; const FVector Sd = E - H, Ph = (Sd ^ H).GetSafeNormal(UE_SMALL_NUMBER, Rt), Pe = (Sd ^ E).GetSafeNormal(UE_SMALL_NUMBER, Rt);
		const int32 V = Vert(H - Ph * Wh, -Wh, Wh, 8, 0, A, 0, 0, 0); Vert(H + Ph * Wh, Wh, Wh, 8, 0, A, 0, 0, 0); Vert(E + Pe * We, We, We, 8, 1, A, 0, 0, 0); Vert(E - Pe * We, -We, We, 8, 1, A, 0, 0, 0); Quad(V);
	}
	if (bPrewarm)      // 鏡頭前 40 m 一片 10 公分、不透明度 0 的煙。不經過 Sim：剛冒出來的煙濃度是 0，會被上面跳過，等於沒畫（12-27 雲端查到，以前那一版就是這樣）
	{
		const FVector O = F * 40, X = Rt * .05, Y = Up * -.05; const int32 V = Vert(O - X - Y, 0, 0, Smoke, 0, 0, 0, 0, 0); Vert(O + X - Y, 1, 0, Smoke, 0, 0, 0, 0, 0); Vert(O + X + Y, 1, 1, Smoke, 0, 0, 0, 0, 0); Vert(O - X + Y, 0, 1, Smoke, 0, 0, 0, 0, 0); Quad(V); FAzrPrewarm::Get().Mark(WarmPuff);
	}
	const FVector Org = CamM * 100; Mesh->SetWorldLocationAndRotation(Org, FQuat::Identity);
	const auto Put = [&](int32 Sec) { if (I.IsEmpty()) Mesh->ClearMeshSection(Sec); else Mesh->CreateMeshSection_LinearColor(Sec, P, I, N, U0, U1, U2, U3, C, T, false); P.Reset(); N.Reset(); I.Reset(); U0.Reset(); U1.Reset(); U2.Reset(); U3.Reset(); };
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
