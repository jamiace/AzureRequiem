// FAzrHasturView 實作。數字全部是網頁版的（出處寫在各段），改的時候兩邊對照
#include "Game/AzrHasturView.h"

#include "AzrBoom.h"
#include "AzrPlanes.h"
#include "Engine/World.h"

using namespace azr::sim;
using FX = azrw::fx::Sim;

static TAutoConsoleVariable<int32> CVarBoomPlate(TEXT("azr.BoomPlate"), 1, TEXT("音爆傘：1＝網頁版原樣，錐口有一片圓板（預設）；0＝拿掉圓板，Hastur 過 1 馬赫時整個傘都不畫（等導演選）"));
static TAutoConsoleVariable<int32> CVarHasturPulse(TEXT("azr.HasturPulse"), 0, TEXT("Hastur 的脈衝：0＝網頁版原樣，一團白霧（預設）；1＝看得到機身的一圈水氣（等導演選，和 azr.BoomPlate 分開）"));

namespace
{
namespace body
{
#include "AzrHasturBody.inc"
}
FVector U(const Vector3& V) { return FVector(-V.z, V.x, V.y); }
azrw::fx::P3 P(const FVector& V) { return {V.X, V.Y, V.Z}; }
double R(double A, double B) { return FMath::FRandRange(A, B); }
constexpr double Tau = 2 * UE_DOUBLE_PI;
const TCHAR* const Kind = TEXT("UFO-NULL"); constexpr int PulseTag = 3;
/** azr.HasturPulse 1 才用，等導演選【提案】：空氣扭曲照網頁版，水氣和網頁版不同：網頁版 66 顆從同一點往外，會蓋住機身；這裡從翼尖外面開始，前緣一圈薄而快，後面拖著往外、往後拉開的薄霧，看得到機身、看得出厚薄 */
void PulseThin(FX& X, const FVector& Pos, const FVector& Dir, const FVector& Vel, double S)
{
	azrw::fx::Wave Q; Q.p = P(Pos); Q.life = 2.55; Q.size = 0; Q.r0 = 3 * S; Q.rv = 47.5 * S; Q.amp = 1.5; Q.full = true; Q.tag = PulseTag; X.AddWave(Q);
	const FVector Ax = FMath::Abs(Dir.Z) < .9 ? FVector::UpVector : FVector::RightVector, A1 = (Dir ^ Ax).GetSafeNormal(), A2 = (Dir ^ A1).GetSafeNormal(); const double Ph = R(0, Tau);
	const auto Lump = [Ph](double A) { return .55 + .45 * FMath::Sin(A * 3 + Ph) * FMath::Sin(A * 7 + Ph * 2); };      // 一圈裡有濃有淡
	const auto Ring = [&](int32 N, double Jit, auto&& Put) { for (int32 I = 0; I < N; I++) { const double A = double(I) / N * Tau + R(-Jit, Jit); Put(A, A1 * FMath::Cos(A) + A2 * FMath::Sin(A)); } };
	Ring(168, .02, [&](double A, const FVector& Out) { X.Emit(azrw::fx::Smoke, P(Pos + Dir * (R(-.3, .3) * S) + Out * (4.6 * S)), P(Vel * .94 + Out * (R(23, 25.5) * S)), R(1.1, 1.7), 1.7 * S, 6.5 * S, .97, .98, 1, .34 * (.65 + .35 * Lump(A)), 1.2, 0, R(0, .03)); });
	Ring(120, .05, [&](double A, const FVector& Out) { const double K = R(0, 1); X.Emit(azrw::fx::Smoke, P(Pos - Dir * ((.6 + 2.2 * K) * S) + Out * ((4.2 + .4 * K) * S)), P(Vel * .94 + Out * ((8 + 15 * K) * S) - Dir * (3 * S * (1 - K))), R(1.8, 3.2), 3.6 * S, 12 * S, .93, .95, .98, .15 * (.4 + Lump(A)), 1.2, 0, R(0, .16)); });
}
/** Effects.ts sonicBoom()：一圈白色水氣垂直於航向炸開、跟著飛機走一小段，加上跟著機身往外擴的空氣扭曲 */
void Pulse(FX& X, const FVector& Pos, const FVector& Dir, const FVector& Vel, double S)
{
	if (CVarHasturPulse.GetValueOnGameThread() == 1) { PulseThin(X, Pos, Dir, Vel, S); return; }
	azrw::fx::Wave Q; Q.p = P(Pos); Q.life = 2.55; Q.size = 0; Q.r0 = 3 * S; Q.rv = 47.5 * S; Q.amp = 1.5; Q.full = true; Q.tag = PulseTag; X.AddWave(Q);
	const FVector Ax = FMath::Abs(Dir.Z) < .9 ? FVector::UpVector : FVector::RightVector, A1 = (Dir ^ Ax).GetSafeNormal(), A2 = (Dir ^ A1).GetSafeNormal(); constexpr int32 N = 44;
	for (int32 I = 0; I < N; I++)
	{
		const double A = double(I) / N * Tau + R(-.05, .05), Sp = R(32, 52) * S; const FVector Out = A1 * FMath::Cos(A) + A2 * FMath::Sin(A), At = Pos + Dir * (R(-1.5, 1.5) * S) + Out * (2.5 * S);
		X.Emit(azrw::fx::Smoke, P(At), P(Vel * .94 + Out * (Sp * .5)), R(2.1, 3.45), 2.6 * S, 12 * S, .97, .98, 1, .8, 1.2);
		if (I % 2 == 0) X.Emit(azrw::fx::Smoke, P(At), P(Vel * .9 + Out * (Sp * .28)), R(2.7, 4.2), 3.5 * S, 15 * S, .93, .95, .98, .45, 1);
	}
	X.Emit(azrw::fx::Fire, P(Pos), P(Vel), .12, 10 * S, 22 * S, .85, .92, 1, .55, 0);
}
}

void FAzrHasturView::Init(UWorld* World, AAzrBoom* InBoom, AAzrPlanes* InSky)
{
	Boom = InBoom; Sky = InSky; bType = InSky && InSky->Scaled(Kind, body::bOwnBody ? Kind : TEXT("UAV"), body::BodyScale, body::NozR, false);      // azr.BoomPlate 0 時不畫音爆傘。 無人機時 2.1 倍、噴口半徑 .5：網頁 src/game/D03Mission.ts 的 HASTUR_DEF
	if (InSky && !bType) UE_LOG(LogTemp, Warning, TEXT("沒有 Hastur 機身的模型，第三關看不到 Hastur，其他照常"));
	AAzrHasturFx* A = World->SpawnActor<AAzrHasturFx>(); if (A && !A->Build()) { UE_LOG(LogTemp, Warning, TEXT("找不到 Hastur 的電漿殼（要先跑 build_hastur.py），看不到那層光，其他照常")); A->Destroy(); A = nullptr; } Fx = A;
}

void FAzrHasturView::Reset(const Sim& Sim)
{
	K = T = 0; Falls.Reset(); if (Fx.IsValid()) Fx->Draw(FTransform::Identity, 0, 0, 0, 0);
	if (Sim.m3 && bType && Sky.IsValid()) Sky->Reserve(Kind, 1);
}

double FAzrHasturView::Jam(const Sim& Sim)
{
	const HasturDirector* M = Sim.m3.get(); if (!M || Sim.freeFlight) return 0;
	return FMath::Max3(M->fx.hud > Sim.time ? .32 : 0, M->fx.sensor > Sim.time ? .12 : 0, M->radioLoss * .25);
}

void FAzrHasturView::Event(const SimEvent& E, Sim& Sim)
{
	if (!Boom.IsValid()) return; FX& X = Boom->Sim; const std::string& Ty = E.type;
	if (Ty == "bldCollapse") { if (E.pos) Collapse(U(*E.pos), E.size.value_or(1)); return; }
	if (!Sim.m3) return;
	if (Ty == "m3Pulse") { if (E.ac) Pulse(X, U(E.ac->pos()), U(E.ac->state.fwd), U(E.ac->vel()), 2.2); }
	else if (Ty == "m3Shield") { if (E.pos) X.Sparks(P(U(*E.pos)), 10, 60, .5, 0); }
	else if (Ty == "m3Ys" && E.on && E.pos)      // Effects.ts shock(pos, 2.5)：一圈空氣扭曲＋四周亮一下
	{
		constexpr double S = 2.5; azrw::fx::Wave Q; Q.p = P(U(*E.pos)); Q.size = S; Q.life = .55 + .12 * S; X.AddWave(Q); X.SetFlash(Q.p, S, false);
	}
}

/** 建築倒塌（GameView.ts bldCollapse）：偏灰的爆炸、一圈 18 顆粉塵，接著 14 秒的灰煙。兩種灰照網頁版，同一處一次冒同一種（AzrFxCore.h 的 Grey），才看得出濃淡 */
void FAzrHasturView::Collapse(const FVector& At, double Size)
{
	FX& X = Boom->Sim; X.bld = X.soft = true; X.Explosion(P(At + FVector(0, 0, 6 * Size)), 1.1 * Size); X.bld = X.soft = false;
	for (int32 I = 0; I < 18; I++)
	{
		const double A = I / 18. * 6.283, V = R(10, 22) * FMath::Sqrt(Size), C = FMath::Cos(A), S = FMath::Sin(A); const azrw::fx::P3 Q = P(At + FVector(C * 6 * Size, S * 6 * Size, 2)); const azrw::fx::P3 Gy = X.Grey(Q);
		X.Emit(azrw::fx::Smoke, Q, {C * V, S * V, R(1, 4)}, R(3.5, 5.5), 6 * Size, 26 * Size, Gy.x, Gy.y, Gy.z, .6, 1.2, 1.5);
	}
	Falls.Add({At, Size});
}

void FAzrHasturView::Smoke(double Dt)
{
	FX& X = Boom->Sim;
	for (int32 I = Falls.Num() - 1; I >= 0; I--)
	{
		FFall& F = Falls[I]; F.T += Dt; if (F.T > 14) { Falls.RemoveAt(I); continue; }
		const double Rate = 14 * (1 - F.T / 16) * Dt; const bool bHeavy = F.T < 8; const double Dark = bHeavy ? .55 : .3, Life = bHeavy ? 2.6 : 1.6, S = F.Size;
		const auto At = [&] { return P(F.P + FVector(R(-5, 5) * S, R(-5, 5) * S, 3 + R(0, 6) * S)); };
		if (FMath::FRand() < Rate * Dark * .8)
		{
			const azrw::fx::P3 Q = At(); const azrw::fx::P3 Gy = X.Grey(Q); X.Emit(azrw::fx::Smoke, Q, {R(-3, 3), R(-3, 3), R(-3, 3)}, Life, 3, bHeavy ? 16 : 9, Gy.x, Gy.y, Gy.z, (bHeavy ? .55 : .4) * .6, 1, 3);
			if (bHeavy && FMath::FRand() < .4) X.Emit(azrw::fx::Fire, Q, {R(-4, 4), R(-4, 4), R(-4, 4)}, .25, 5, 2, 1, .55, .15, .9, 1);
		}
		if (FMath::FRand() < Rate * (1 - Dark)) { const azrw::fx::P3 Q = At(); const azrw::fx::P3 Gy = X.Grey(Q); X.Emit(azrw::fx::Smoke, Q, {R(-4, 4), R(-4, 4), R(-3, 3)}, Life, 3, (bHeavy ? 16 : 9) * R(.9, 1.4), Gy.x, Gy.y, Gy.z, R(.12, .38), 1, 3); }
	}
}

void FAzrHasturView::Draw(Sim& Sim, const FTransform* Body, double Back, double Dt, bool bNuke)
{
	if (!Boom.IsValid()) return; if (Dt > 0 && !Falls.IsEmpty()) Smoke(Dt);
	HasturDirector* M = Sim.m3.get(); if (!M || Sim.freeFlight) return; const double Now = Sim.time + Back; T += Dt;
	if (M->laser && M->laser->until > Now)      // Hastur 的戰術雷射：同一套光束，落點當空中
	{
		const FVector Off = Body ? Body->GetRotation().RotateVector(body::LaserAt * body::BodyScale) : FVector::ZeroVector;      // 規則從機身中心算起，畫面從模型的雷射口射出
		const azrw::fx::Sim::Beam B{P(U(M->laser->s) + Off), P(U(M->laser->e)), 1, 0}; if (Dt > 0) Boom->Sim.BeamStep(7, B, FX::Air, Dt); Boom->Sim.beams.push_back(B);
	}
	if (Body) for (azrw::fx::Wave& Q : Boom->Sim.waves) if (Q.tag == PulseTag) Q.p = P(Body->GetLocation());
	if (!Fx.IsValid()) return; const bool bWant = M->hastur && M->hastur->active() && M->hastur->cloakT > 0; K += (bWant - K) * FMath::Min(1.0, Dt / (bWant ? .5 : .7));      // stepPlasma：半秒開、.7 秒關
	const auto Ease = [Now](double End, double Dur) { return End > Now ? FMath::Clamp(FMath::Min((End - Now) / 1.2, (Dur - (End - Now)) / 1.2 + .001), 0.0, 1.0) : 0; };
	const double Yellow = bNuke ? 0 : Ease(M->fx.visual, 10) * .55; if (!Body) { Fx->Draw(FTransform::Identity, 0, T, 0, Yellow); return; }
	Fx->Draw(FTransform(Body->GetRotation(), Body->GetLocation(), FVector(body::BodyScale)), K, T, 2.4 * K * (.9 + .1 * FMath::Sin(T * 30)), Yellow);
}
