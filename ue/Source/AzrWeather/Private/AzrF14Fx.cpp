// FAzrF14Fx 實作。看板的排法照網頁 Afterburner.ts 的頂點著色器、Effects.ts 的 Ribbon／ParticlePool；上色在 AzrAircraftFx.ush
#include "AzrF14Fx.h"

#include "Core/AzrF14Emitters.h"
#include "Engine/TextureRenderTargetCube.h"
#include "GameFramework/Actor.h"
#include "HAL/IConsoleManager.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "ProceduralMeshComponent.h"

using namespace azrw::plane;

static TAutoConsoleVariable<float> CVarF14Hum(TEXT("azr.F14Humidity"), .8f, TEXT("空氣濕度，越大水氣越明顯（網頁：晴 .8、陰 1、雨 1.25）"));

namespace
{
constexpr double NozR = .55, Two = 6.283185307179586;      // F-14（TF30）噴流半徑，m
const FVector3f Noz[2] = {{-1.434f, -.33f, 8.971f}, {1.413f, -.33f, 8.971f}};      // 噴口位置：模型量的（models.json engines）
FVector Vec(const V3& A) { return FVector(A.x, A.y, A.z); }
double WrapT(double T) { return FMath::Fmod(T, 600.0); }
}  // namespace

bool FAzrF14Fx::Build(AActor* Owner, UTextureRenderTargetCube* Env)
{
	UMaterialInterface *F = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/F14/M_AzrF14Flame.M_AzrF14Flame")), *M = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/F14/M_AzrF14Mist.M_AzrF14Mist")), *H = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/AzrWeather/F14/M_AzrF14Heat.M_AzrF14Heat"));
	if (!F || !M || !H) return false;
	Mesh = NewObject<UProceduralMeshComponent>(Owner); Mesh->SetupAttachment(Owner->GetRootComponent()); Mesh->SetUsingAbsoluteRotation(true); Mesh->SetUsingAbsoluteLocation(true); Mesh->SetMobility(EComponentMobility::Movable);
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision); Mesh->SetCastShadow(false); Mesh->bUseAsyncCooking = false; Mesh->bAffectDistanceFieldLighting = false; Mesh->bVisibleInReflectionCaptures = false; Mesh->bVisibleInRealTimeSkyCaptures = false; Mesh->RegisterComponent();
	Flame = UMaterialInstanceDynamic::Create(F, Owner); MistMat = UMaterialInstanceDynamic::Create(M, Owner); MistMat->SetTextureParameterValue(TEXT("Env"), Env); Mesh->SetMaterial(0, MistMat); Mesh->SetMaterial(1, Flame); HeatMat = UMaterialInstanceDynamic::Create(H, Owner); Mesh->SetMaterial(2, HeatMat);
	Mesh->ComponentTags.Add(TEXT("AzrF14Fx")); return true;
}

void FAzrF14Fx::Put(int32 Section, FBuf& B, const FVector& Org)
{
	if (B.I.IsEmpty()) { Mesh->ClearMeshSection(Section); return; }
	for (FVector& P : B.P) P -= Org;
	Mesh->CreateMeshSection_LinearColor(Section, B.P, B.I, B.N, B.U0, B.U1, B.U2, {}, {}, {}, false);
}

void FAzrF14Fx::Flames(const PlaneState& S, double T, const FVector& Cam, double Night, FBuf& B)
{
	const Burner A = BurnerAt(NozR, S.throttle, S.ab, S.pos.z, Night); if (!A.visible) return;
	const FVector Ax = -Vec(S.fwd), Up = Vec(S.up), Rt = Vec(Cross(S.up, S.fwd)); constexpr double M = 100;      // 尾焰往機尾；北東上是左手系，上 × 前＝右
	for (const FVector3f& NP : Noz)
	{
		const FVector N0 = PointAt(S, 0, NP), To = Cam - N0; const double Dc = FMath::Max(To.Size(), 1.0), Va = (Ax | To) / Dc, Hw = 2.5 * NozR * A.wide * M; const FVector Fc = To / Dc;
		int32 L0 = -1;
		for (int32 K = 0; K <= 16; K++)      // 0 沿軸的長條：繞著尾焰的軸轉向鏡頭
		{
			const double Z = FMath::Pow(K / 16.0, 1.3); const FVector C = N0 + Ax * ((Z * A.len - .12) * M); FVector Sd = Ax ^ (Cam - C).GetSafeNormal(); Sd = Sd.SizeSquared() > 1e-8 ? Sd.GetUnsafeNormal() : Rt;
			const int32 L = B.Vert(C - Sd * Hw, Fc, Z, 0, 0, 0, Va, 0); B.Vert(C + Sd * Hw, Fc, Z, 1, 0, 0, Va, 0); if (L0 >= 0) B.Quad(L0, L0 + 1, L + 1, L); L0 = L;
		}
		const auto Disc = [&](const FVector& C, const FVector& X, const FVector& Y, double Part, double Lay, double Rz) { const int32 V = B.Vert(C - X - Y, Fc, 0, 0, Part, Lay, Va, Rz); B.Vert(C + X - Y, Fc, 1, 0, Part, Lay, Va, Rz); B.Vert(C + X + Y, Fc, 1, 1, Part, Lay, Va, Rz); B.Vert(C - X + Y, Fc, 0, 1, Part, Lay, Va, Rz); B.Quad(V, V + 1, V + 2, V + 3); };
		const FVector Cr = (FVector::UpVector ^ Fc).GetSafeNormal(UE_SMALL_NUMBER, Rt), Cu = Fc ^ Cr;
		if (Va > .88)      // 1 正後方：烘好的圓盤，加上噴口裡面和每一格激波鑽石（垂直於軸，斜看會錯開）
		{
			Disc(N0 + Ax * (.3 * NozR * M), Cr * Hw, Cu * Hw, 1, 0, 0); Disc(N0 + Ax * (.02 * NozR * M), Rt * (NozR * M), Up * (NozR * M), 1, 1, .02 * NozR);
			for (int32 K = 0; K < 5; K++) { const double Z = (K + .5) * A.diaSpace, R = NozR * 1.15 * (1 - .07 * K) * M; Disc(N0 + Ax * (Z * M), Rt * R, Up * R, 1, 2 + K, Z); }
		}
		if (A.halo > .002) Disc(N0 + Fc * FMath::Min(3 * M, Dc * .5), Cr * (A.haloR * M), Cu * (A.haloR * M), 2, 0, 0);      // 2 機尾光暈
	}
	// 亂流往後流的相位：流速 × 時間；流速隨推力變，用固定的代表流速就不會跳【提案】
	Flame->SetVectorParameterValue(TEXT("P0"), FLinearColor(WrapT(T), A.len, NozR, A.wide)); Flame->SetVectorParameterValue(TEXT("P1"), FLinearColor(A.core, A.mantle, A.dry, A.diaGain));
	Flame->SetVectorParameterValue(TEXT("P2"), FLinearColor(A.diaSpace, A.diaCount, FMath::Frac(T * 400 / (NozR * 14)), FMath::Frac(T * 400 * 1.37 / (NozR * 6)))); Flame->SetVectorParameterValue(TEXT("P3"), FLinearColor(A.gain, A.halo, A.inner, A.heat));
}

void FAzrF14Fx::Heat(const PlaneState& S, double T, const FVector& Cam, FBuf& B)
{
	if (S.ab <= .3) return;      // 網頁：後燃器開到三成以上，噴口後 40 m 的空氣才晃
	constexpr double Wide = 2.4, Long = 40; const FVector Ax = -Vec(S.fwd);
	for (const FVector3f& NP : Noz)
	{
		const FVector N0 = PointAt(S, 0, NP); int32 L0 = -1;
		for (int32 K = 0; K <= 20; K++)
		{
			const double Z = K / 20.0; const FVector C = N0 + Ax * (Z * Long * 100), To = Cam - C, Sd = (Ax ^ To).GetSafeNormal() * (Wide * 320), F = To.GetSafeNormal(); const double A = FMath::Min(.2 * Wide * .87 / FMath::Max(To.Size() / 100, 1.0), .006) * FMath::Min(1.0, S.ab);
			const int32 L = B.Vert(C - Sd, F, Z, -3.2, Z * Long / Wide, 0, A, 0); B.Vert(C + Sd, F, Z, 3.2, Z * Long / Wide, 0, A, 0); if (L0 >= 0) B.Quad(L0, L0 + 1, L + 1, L); L0 = L;
		}
	}
	HeatMat->SetScalarParameterValue(TEXT("Time"), WrapT(T));
}

void FAzrF14Fx::Mist(const PlanePath& Path, const PlaneState& S, double T, const FVector& Cam, FBuf& B)
{
	const double Hum = CVarF14Hum.GetValueOnGameThread(); struct FPuff { FVector C; double R, A, Rot, D; int32 Cell; }; TArray<FPuff> Ps;
	// ---- 煙團：往回看最長壽命 .36 秒內噴出來、現在還在的每一顆
	//      候選的時刻固定（每秒最多 Rate 顆），噴不噴看那一刻的強度抽籤：強度一直在變，已經噴出來的也不會移位
	//      煙團跟著飛機「實際移動的方向」走（網頁 s.vel），不是機鼻方向：攻角大時照機鼻走，整團霧會往上飄到飛機前面
	const auto Emit = [&](uint32 Id, double Rate, const PuffKind& K, TFunctionRef<double(double, const PlaneState&, FVector&, double&, double&)> Src)      // Src：強度（≤ 0 不噴）、位置、大小倍率、這一刻每秒幾顆
	{
		if (Rate <= 0) return;
		for (int64 J = FMath::CeilToInt64((T - K.life1) * Rate); J <= FMath::FloorToInt64(T * Rate); J++)
		{
			const double T0 = J / Rate, Age = T - T0; const uint32 U = static_cast<uint32>(J); const auto R = [&](uint32 C) { return Rand(Id, U, C); }; const double Life = FMath::Lerp(K.life0, K.life1, R(0)); if (Age >= Life || T0 < 0) continue;
			const PlaneState E = Path.At(T0); FVector P; double Sc = 1, Now = Rate; const double W = Src(T0, E, P, Sc, Now); if (W <= 0 || R(6) * Rate >= Now) continue;
			const FVector V = Vec(Path.At(T0).pos - Path.At(T0 - .05).pos) * (20 * (K.vx > 0 ? .93 : .97)) + FVector((R(1) * 2 - 1) * K.vx, (R(2) * 2 - 1) * K.vx, R(3) * K.vy); P += V * (100 * (1 - FMath::Exp(-K.drag * Age)) / K.drag);
			const double X = Age / Life, A = FMath::Min(K.aMax, K.aK * W) * PuffFade(X), D = (P - Cam).Size(); const double Near = FMath::SmoothStep(200.0, 600.0, D); if (A * Near < .004) continue;      // 2～6 m 內的淡掉，不會貼著鏡頭糊一片
			Ps.Add({P, .5 * PuffSize(K.s0, K.s1, X) * Sc * 100, A * Near, R(4) * Two, D, static_cast<int32>(R(5) * 3.999)});
		}
	};
	const auto Jit = [](uint32 Id, double T0, FVector& P) { const uint32 Q = static_cast<uint32>(FMath::RoundToInt64(T0 * 1000)); P.X += (Rand(Id, Q, 11) * 2 - 1) * 25; P.Y += (Rand(Id, Q, 12) * 2 - 1) * 25; };
	// 機翼水氣的強度取前 .7 秒的平均：直接跟著拉桿走，機身外會忽然冒出一大團、不到 1 秒又整團不見（12-26 即時錄影）【提案】
	double Vap[24]; constexpr double VapStep = .05; for (int32 I = 0; I < 24; I++) Vap[I] = WingVapor(Path.At(T - I * VapStep), Hum);
	const auto Soft = [&](double T0) { const double X = FMath::Clamp((T - T0) / VapStep, 0.0, 8.999); const int32 K = int32(X); double A = 0, B1 = 0; for (int32 I = 0; I < 14; I++) { A += Vap[K + I]; B1 += Vap[K + 1 + I]; } return FMath::Lerp(A, B1, X - K) / 14; };
	if (FMath::Max3(Soft(T), Soft(T - .18), Soft(T - .36)) > .05)
	{
		const auto Wing = [&](double T0, double On, double& Sc) { const double W = Soft(T0); Sc = .85 + .3 * FMath::Clamp(W, 0.0, 1.0); return W > On ? W : 0.0; };
		for (int32 I = 0; I < UE_ARRAY_COUNT(Emitters); I++)
		{
			const Emitter& E = Emitters[I]; const auto Rate = [&E](double W) { return PuffAmount * LineK(W) * E.rate * (E.kind == 1 ? .35 + .65 * FMath::Min(1.0, W) : 1); };
			Emit(I + 1, Rate(2), E.kind == 1 ? PuffTail : PuffWing, [&](double T0, const PlaneState& Q, FVector& P, double& Sc, double& Now) { const double W = Wing(T0, E.on, Sc); Now = Rate(W); if (W > 0) { P = PointAt(Q, E.node, FVector3f(E.x, E.y, E.z)); Jit(I + 1, P.X, P); } return W; });
		}
		for (int32 I = 0; I < Fins.Num(); I++) Emit(100 + I, 60 * PuffAmount, PuffFin, [&](double T0, const PlaneState& Q, FVector& P, double& Sc, double& Now) { const double W = Wing(T0, .05, Sc); Sc = 1; Now = 60 * PuffAmount * (.35 + .65 * FMath::Min(1.0, W)); if (W > 0) P = PointAt(Q, Fins[I], FVector3f(0, 0, 0)); return W; });
	}
	if (SonicVapor(S, Hum) > .02) Emit(200, 600 * PuffAmount, PuffSonic, [&](double, const PlaneState& Q, FVector& P, double&, double& Now)
	{
		const uint32 J = static_cast<uint32>(FMath::RoundToInt64(Q.pos.x * 100)); const double An = Rand(200, J, 6) * Two, R = FMath::Lerp(.85, 1.25, Rand(200, J, 7)) * 9.4 * .42; const FVector Rt = Vec(Cross(Q.up, Q.fwd));
		P = (Vec(Q.pos) + Rt * (FMath::Cos(An) * R) + Vec(Q.up) * (FMath::Sin(An) * R) - Vec(Q.fwd) * (3 * Rand(200, J, 8))) * 100; const double C = SonicVapor(Q, Hum); Now = 60 * (4 + 6 * C) * PuffAmount; return C > .05 ? C : 0.0;
	});
	// 大煙團（海面水花、音爆氣環）：噴出去以後被空氣拖住，可以往下掉。V 每秒幾公尺、S0→S1 大小（公尺）、G 每秒每秒幾公尺
	const auto Loose = [&](const FVector& P0, const FVector& V, double Age, double Life, double S0, double S1, double Al, double Drag, double G, double R0, double R1)
	{
		const double X = Age / Life, E = 1 - FMath::Exp(-Drag * Age); FVector P = P0 + V * (100 * E / Drag); P.Z += 100 * (G / Drag) * (Age - E / Drag); const double D = (P - Cam).Size(), A = Al * PuffFade(X) * FMath::SmoothStep(200.0, 600.0, D);
		if (A >= .004) Ps.Add({P, .5 * PuffSize(S0, S1, X) * 100, A, R0 * Two, D, static_cast<int32>(R1 * 3.999)});
	};
	// ---- 貼海飛的水花（Effects.ts spray）：海面上 200 ft（61 m）以下、約 175 kt 以上才有。灑在機尾後面的海面，留在原地 2.5～6 秒
	{
		constexpr double Rate = 260, MaxLife = 6.2; const double From = FMath::Max(0.0, T - MaxLife); double Low = 1e9; for (double A = From; A <= T; A += .25) Low = FMath::Min(Low, Path.At(A).pos.z);
		if (Low < 61) for (int64 J = FMath::CeilToInt64(From * Rate); J <= FMath::FloorToInt64(T * Rate); J++)
		{
			const double T0 = J / Rate, Age = T - T0; const PlaneState E = Path.At(T0); if (E.land > .5 || E.pos.z >= 61) continue;
			const double K = FMath::Pow(1 - FMath::Max(E.pos.z, 0.0) / 61, 1.2) * FMath::Clamp((E.speed - 90) / 210, 0.0, 1.0); const uint32 U = static_cast<uint32>(J); const auto R = [&](uint32 C) { return Rand(500, U, C); };
			if (K < .03 || R(0) * Rate >= E.speed * (.22 + .42 * K)) continue;      // 每公尺幾顆固定
			const double Life = FMath::Lerp(2.5, 3.6 + 2.6 * K, R(1)); if (Age >= Life) continue;
			const FVector D = FVector(E.fwd.x, E.fwd.y, 0).GetSafeNormal(UE_SMALL_NUMBER, FVector::ForwardVector), Sd(-D.Y, D.X, 0); const double Lat = (R(2) * 2 - 1) * (2.25 + 10.5 * K), Back = 10 + E.pos.z * .3 + R(3) * 6, Side = (Lat < 0 ? -1 : 1) * FMath::Lerp(2.2, 6 + 12 * K, R(4)); const bool bCore = R(5) < .3;
			const FVector V = D * (E.speed * FMath::Lerp(.3, .62, R(6))) + Sd * Side + FVector(0, 0, bCore ? FMath::Lerp(9.0, 14 + 22 * K, R(7)) : FMath::Lerp(3.0, 6 + 12 * K, R(7)));
			Loose(FVector(E.pos.x, E.pos.y, .4) * 100 + (Sd * Lat - D * Back) * 100, V, Age, Life, 5 + 7 * K, bCore ? 20 + 30 * K : 14 + 26 * K, bCore ? .34 + .5 * K : .22 + .42 * K, 3.4, bCore ? -7 : -2.5, R(8), R(9));
		}
	}
	// ---- 音爆那一下（Effects.ts sonicBoom）：垂直於航向的一圈白氣往外炸開，跟著飛機走一段才散
	double Since = 1e9; for (double A = 0; A < 4.3; A += 1.0 / 60) if (Path.At(T - A).speed >= 340 && Path.At(T - A - 1.0 / 60).speed < 340 && T - A > 0) { Since = A; break; }      // 往回找最近一次由慢變快跨過 340 m/s
	if (Since < 4.2)
	{
		const PlaneState E = Path.At(T - Since); const FVector F = Vec(E.fwd), Rt = Vec(Cross(E.up, E.fwd)), Up = Vec(E.up); constexpr double Sz = 1.5;      // 機體大小倍率：F-14 半徑 10 m ÷ 8 × 1.2
		for (uint32 I = 0; I < 44; I++)
		{
			const auto R = [&](uint32 C) { return Rand(600, I, C); }; const double An = I / 44.0 * Two + (R(0) - .5) * .1, Sp = FMath::Lerp(32.0, 52.0, R(1)) * Sz; const FVector Ra = Rt * FMath::Cos(An) + Up * FMath::Sin(An), P0 = Vec(E.pos) * 100 + F * ((R(2) * 3 - 1.5) * Sz * 100) + Ra * (250 * Sz);
			if (const double L = FMath::Lerp(2.1, 3.45, R(3)); Since < L) Loose(P0, F * (E.speed * .94) + Ra * (Sp * .5), Since, L, 2.6 * Sz, 12 * Sz, .8, 1.2, 0, R(4), R(5));
			if (const double L = FMath::Lerp(2.7, 4.2, R(6)); I % 2 == 0 && Since < L) Loose(P0, F * (E.speed * .9) + Ra * (Sp * .28), Since, L, 3.5 * Sz, 15 * Sz, .45, 1.0, 0, R(7), R(8));
		}
	}
	Ps.Sort([](const FPuff& X, const FPuff& Y) { return X.D > Y.D; });
	for (const FPuff& P : Ps)
	{
		const FVector F = (Cam - P.C).GetSafeNormal(), X = (FVector::UpVector ^ F).GetSafeNormal(UE_SMALL_NUMBER, FVector::RightVector), Y = F ^ X, A = X * (P.R * FMath::Cos(P.Rot)) + Y * (P.R * FMath::Sin(P.Rot)), C = Y * (P.R * FMath::Cos(P.Rot)) - X * (P.R * FMath::Sin(P.Rot));
		const int32 V = B.Vert(P.C - A - C, F, 0, 0, 0, P.Cell, P.A, 0); B.Vert(P.C + A - C, F, 1, 0, 0, P.Cell, P.A, 0); B.Vert(P.C + A + C, F, 1, 1, 0, P.Cell, P.A, 0); B.Vert(P.C - A + C, F, 0, 1, 0, P.Cell, P.A, 0); B.Quad(V, V + 1, V + 2, V + 3);
	}
	// ---- 翼尖尾跡：沿翼尖這 1.7 秒走過的地方拉一條細帶子，朝向鏡頭。濃淡取前 .4 秒的平均，慢慢拉出來、慢慢收掉【提案】
	for (int32 Sd = 0; Sd < 2; Sd++)
	{
		constexpr double Life = 1.7; const double Step = FMath::Max(2.5 / FMath::Max(S.speed, 60.0), Life / 170); struct FPt { FVector P; double A, Age; }; TArray<FPt> R; const int64 J1 = FMath::FloorToInt64(T / Step);
		const auto At = [&](double T0) { const PlaneState E = Path.At(T0); const WingTip& W = Tips[Sd]; double K = 0; for (int32 I = 0; I < 6; I++) K += TipVapor(Path.At(T0 - I * .08), Hum, Sd ? 1 : -1, T0) / 6; R.Add({PointAt(E, W.node, FVector3f(W.x, W.y, W.z)), K > .03 ? K : 0.0, T - T0}); };
		At(T); for (int64 J = J1; J >= 0 && T - J * Step < Life; J--) if (T - J * Step > 1e-4) At(J * Step);      // 固定的時刻取點，尾巴不會一格一格抖
		double Along = 0; int32 L0 = -1;
		for (int32 I = 0; I < R.Num(); I++)
		{
			if (I > 0) Along += (R[I].P - R[I - 1].P).Size() / 100; if (R[I].A <= 0) Along = 0;
			const FVector Dir = R[FMath::Max(I - 1, 0)].P - R[FMath::Min(I + 1, R.Num() - 1)].P, To = Cam - R[I].P; const double X = R[I].Age / Life, D = To.Size() / 100, Ww = FMath::Min(FMath::Max((.24 + .96 * X) * 2, D * .0036), D * .028); const FVector Sv = (Dir ^ To).GetSafeNormal() * (Ww * 100 * FMath::Min(1.0, Along / FMath::Max(2.5, Ww * 1.6)));
			const double Nz = .55 + .45 * Rand(300 + Sd, static_cast<uint32>(FMath::Max<int64>(J1 - I, 0)), 1), A = FMath::Min(1.0, R[I].A * Nz * FMath::Pow(1 - X, 1.15) * .9 * 1.6) * FMath::Min(1.0, I / 2.0 + .45) * FMath::Clamp((D - 6) / 18, 0.0, 1.0); const FVector F = To.GetSafeNormal();
			const int32 L = B.Vert(R[I].P + Sv, F, X, 1, 1, 0, A, 0); B.Vert(R[I].P - Sv, F, X, 0, 1, 0, A, 0); if (L0 >= 0 && (R[I].A > 0 || R[I - 1].A > 0)) B.Quad(L0, L0 + 1, L + 1, L); L0 = L;
		}
	}
	// ---- 音爆傘：突破音速後 3.9 秒內
	if (const double I = BoomCone(S, Since); I > .005)
	{
		const double Half = 9.4, L = Half * 1.05, Z0 = 3.5 + .6 - L; const FVector Ax = -Vec(S.fwd), Up = Vec(S.up), Rt = Vec(Cross(S.up, S.fwd)), O = Vec(S.pos) * 100 + Up * 20; const auto At = [&](double X, double Y, double Z) { return O + (Rt * (X * Half * .92) + Up * (Y * Half * .92) + Ax * (Z0 + Z * L)) * 100; };
		static const double Ly[3][3] = {{1, 1, 0}, {.78, .9, .08}, {.55, .78, .18}};      // 外層加裡面兩層
		for (const auto& Y : Ly) for (int32 K = 0; K <= 24; K++) for (int32 J = 0; J <= 48; J++)
		{
			const double U = K / 24.0, An = J / 48.0 * Two, R = .06 + .94 * FMath::Pow(FMath::Sin(U * Two / 4), 1.15), Dr = .94 * 1.15 * FMath::Pow(FMath::Max(FMath::Sin(U * Two / 4), 1e-3), .15) * FMath::Cos(U * Two / 4) * Two / 4; const FVector Ra = Rt * FMath::Sin(An) + Up * FMath::Cos(An);
			const int32 V = B.Vert(At(FMath::Sin(An) * R * Y[0], FMath::Cos(An) * R * Y[0], Y[2] + U * Y[1]), (Ra - Ax * Dr).GetSafeNormal(), J / 48.0, U, 2, 0, I, 0); if (K > 0 && J > 0) B.Quad(V - 50, V - 49, V, V - 1);
		}
		const auto Disc = [&](double Z, double R, double Kind, double A) { const int32 V = B.Vert(At(-R, -R, Z), Ax, 0, 0, Kind, 0, A, 0); B.Vert(At(R, -R, Z), Ax, 1, 0, Kind, 0, A, 0); B.Vert(At(R, R, Z), Ax, 1, 1, Kind, 0, A, 0); B.Vert(At(-R, R, Z), Ax, 0, 1, Kind, 0, A, 0); B.Quad(V, V + 1, V + 2, V + 3); };
		Disc(.88, 1.12, 3, I * .9); if (Since < 3.9) { const double Ph = Since / 3.9, Bu = BoomCone(PlaneState(), Since); Disc(1.05 + 2.6 * Ph, 1.05 + 1.15 * Ph, 4, Bu * .6 * (1 - Ph) * FMath::Min(1.0, Ph * 7)); }
	}
	MistMat->SetScalarParameterValue(TEXT("Time"), WrapT(T));
}

void FAzrF14Fx::Update(const PlanePath& Path, double T, const FVector& Cam, double Night)
{
	if (!Mesh) return;
	const PlaneState S = Path.At(T); const FVector Org = Vec(S.pos) * 100; Mesh->SetWorldLocation(Org); FBuf A, B, C; Mist(Path, S, T, Cam, A); Flames(S, T, Cam, Night, B); Heat(S, T, Cam, C); Put(0, A, Org); Put(1, B, Org); Put(2, C, Org);
}
