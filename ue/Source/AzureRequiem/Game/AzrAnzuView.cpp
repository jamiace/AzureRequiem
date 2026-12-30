// FAzrAnzuView 實作。每一段的數字都是網頁 StingrayView.ts 的，改的時候兩邊對照
//   和網頁不同的地方：煙和火沒有「跟著機身走」的錨點，改成帶著機身的速度、不受空氣阻力【提案】；浪花用一般煙的粒子池（網頁另有一池 32,768 顆）
#include "Game/AzrAnzuView.h"

#include "AzrBoom.h"
#include "AzrWeatherDirector.h"
#include "Engine/World.h"
#include "Sim/AzrTerrain.h"

using namespace azr::sim;
using FX = azrw::fx::Sim;

namespace
{
FVector U(const Vector3& V) { return FVector(-V.z, V.x, V.y); }
Vector3 W(const FVector& V) { return Vector3(V.Y, V.Z, -V.X); }
azrw::fx::P3 P(const FVector& V) { return {V.X, V.Y, V.Z}; }
double R(double A, double B) { return FMath::FRandRange(A, B); }
double R01() { return FMath::FRand(); }
FAutoConsoleVariable CVarMist(TEXT("azr.AnzuMist"), TEXT("1,.35,1"), TEXT("落海水花是網頁版的幾倍：大小、濃度、數量。網頁版（1,1,1）又白又實，在這裡像一顆顆棉球；濃度不是 1＝調淡，加上高低和明暗才像水【提案】"));
FVector Mist() { TArray<FString> V; CVarMist->GetString().ParseIntoArray(V, TEXT(",")); return V.Num() > 2 ? FVector(FCString::Atod(*V[0]), FCString::Atod(*V[1]), FCString::Atod(*V[2])) : FVector(1); }
constexpr double SZ = STINGRAY_SIZE, FT = .3048, kWakeLen = 100000 * FT, kWakeStep = 120, kWakeY = 20000 * FT + 12;      // 尾流的高度：導演 12-18「anzu尾流，都在20000ft」
struct FBurnLook { double Scale, Cover, R; };
const FBurnLook Variants[6] = {{.08, .55, 1.3}, {.14, .75, 1.7}, {.22, .9, 1.1}, {.05, .6, 2.2}, {.3, .45, 1.5}, {.11, .95, 2.6}};
bool Hot(const BossPart& B) { return B.part == "engine" || B.part == "mainEngine" || B.part == "core"; }
bool Engine(const BossPart& B) { return B.part == "engine" || B.part == "mainEngine"; }
double Radius(const BossPart& B) { return B.def->collisionShape.radius; }
double Land(const FVector& V) { return terrainHeight(V.Y, -V.X); }
FVector Rnd(double Side, double Z0, double Z1) { return FVector(R(-Side, Side), R(-Side, Side), R(Z0, Z1)); }
}

void FAzrAnzuView::Init(UWorld* World, AAzrBoom* InBoom, UTextureRenderTargetCube* Env)
{
	Boom = InBoom; AAzrAnzu* A = World->SpawnActor<AAzrAnzu>(); if (A && !A->Build(Env)) { UE_LOG(LogTemp, Warning, TEXT("找不到 ANZU 的模型（要先跑 build_anzu.py），第二關看不到它，其他照常")); A->Destroy(); A = nullptr; } Body = A;
}

void FAzrAnzuView::Reset()
{
	L = FAnzuLook(); Variant.Reset(); Burnt.Reset(); Last.Reset(); Bits.Reset(); Char = Charge = Glow = FlameK = RepAcc = ChgAcc = SinkAcc = TrailAcc = BitAcc = BurnAcc = BurnSmoke = BurnMp = LocalAcc = LastTime = 0; SmokeFade = 1; bSmokeHid = false; Shot.bOn = false; Shot.EndAt = -1; if (Body.IsValid()) { Body->Draw(L, 1); if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(Body->GetWorld())) Dir->ClearCloudBeams(); }
}

void FAzrAnzuView::Event(const SimEvent& E, Sim& Sim)
{
	if (!Sim.s2 || !Boom.IsValid()) return; FX& X = Boom->Sim; const std::string& T = E.type; const FVector M = Mist(); const bool bWeb = M.Y == 1; const double Big = M.X;
	const auto Wave = [&X](const FVector& At, double R0, double Rv, double Amp, double Life) { azrw::fx::Wave O; O.p = P(At); O.size = 0; O.r0 = R0; O.rv = Rv; O.amp = Amp; O.life = Life; O.full = true; X.AddWave(O); };
	if (T == "s2splash" && E.pos)      // 落海：一根巨大的水柱
	{
		const FVector O = U(*E.pos); const auto Drop = [&](double Ang, double Rad, double Ax, double Ay, const FVector& Vel0, double Lf, double S0, double S1, const FVector& C, double A) { X.Emit(azrw::fx::Smoke, {O.X - FMath::Sin(Ang) * Rad + Ax, O.Y + FMath::Cos(Ang) * Rad + Ay, 2}, P(Vel0), Lf, S0, S1, C.X, C.Y, C.Z, A, .5, -32); };
		if (bWeb)      // 網頁版原值：每一處一樣高、一樣白，在這裡像一塊直邊的白板子
			for (int32 I = 0; I < 480 * M.Z; I++) { const double A = R(0, 2 * UE_DOUBLE_PI), C = R(.85, .98); Drop(A, R(0, 52), 0, 0, FVector(-FMath::Sin(A) * R(10, 60), FMath::Cos(A) * R(10, 60), R(45, 145) * 2), R(4, 7), 16, R(48, 105), FVector(C, C, C * 1.02), .9); }
		else      // 同樣的位置、初速範圍、重力、壽命，改成 18 股水：中間高、外圍矮而且往外倒，根部密而暗、頂端散而亮【提案】
		{
			constexpr int32 Jets = 18; double Ja[Jets], Jh[Jets], Jt[Jets]; for (int32 I = 0; I < Jets; I++) { Ja[I] = R(0, 2 * UE_DOUBLE_PI); Jh[I] = (1 - .62 * FMath::Sqrt((I + .5) / Jets)) * R(.75, 1.12); Jt[I] = R(.8, 1); }
			for (int32 I = 0; I < 900 * M.Z; I++)
			{
				const int32 J = FMath::Min(Jets - 1, int32(Jets * FMath::Pow(R01(), 1.25))); const double Q = FMath::Sqrt((J + .5) / Jets), H = FMath::Pow(R01(), 1.15), A = R(0, 2 * UE_DOUBLE_PI), Off = R(0, 12), Up = 330 * Jh[J] * (.1 + .9 * H), Lean = Up * (.04 + .3 * Q * Q), C = Jt[J] * (.62 + .28 * H) * R(.94, 1.04);
				Drop(Ja[J], 52 * Q, FMath::Cos(A) * Off, FMath::Sin(A) * Off, FVector(-FMath::Sin(Ja[J]) * Lean + FMath::Cos(A) * R(2, 16), FMath::Cos(Ja[J]) * Lean + FMath::Sin(A) * R(2, 16), Up), R(4, 7) * (.75 + .25 * H), 16, R(60, 130) * (1.15 - .6 * H), FVector(C * .96, C, C * 1.05), .34);
			}
		}
	}
	else if (T == "s2slap" && E.pos && E.out)      // 機翼、機頭拍到水
	{
		const double Amt = E.amt.value_or(0); const FVector Out = U(*E.out), Vl = E.vel ? U(*E.vel) * .3 : FVector(0), O = U(*E.pos);
		for (int32 I = 0, N = FMath::RoundToInt((140 + 360 * Amt) * M.Z); I < N; I++)
		{
			const double A = R(0, 2 * UE_DOUBLE_PI), Q = R(0, 30 * SZ), Hk = .25 + .75 * FMath::Pow(R01(), 1.6), H = (40 + 160 * Amt) * Hk * (bWeb ? 1 : 1 - .6 * FMath::Square(Q / (30 * SZ))), Tm = 2.2 + 7 * FMath::Pow(H / 300, .8), Sp = R(8, 30) * (.6 + Amt), C = R(.88, .98) * (bWeb ? 1 : .6 + .38 * Hk), Sn = FMath::Sin(A), Cs = FMath::Cos(A), S1 = R(40, 85), J = R(2, 10);
			X.Emit(azrw::fx::Smoke, {O.X - Sn * Q, O.Y + Cs * Q, 1}, {Out.X * Sp - Sn * J + Vl.X, Out.Y * Sp + Cs * J + Vl.Y, 4 * H / Tm}, Tm * 1.05, 10 * Big, S1 * Big, C * .96, C * .99, C * 1.03, bWeb ? .85 : .55 * M.Y, .02, -8 * H / (Tm * Tm));
		}
	}
	else if (T == "s2crash" && E.pos) { FVector O = U(*E.pos); O.Z = FMath::Max(O.Z, 2.0); Wave(O, 38.4, 896, 3.5, 2.2); }
	else if (T == "s2beam")
	{
		if (E.phase == "fire") { Shot.bOn = true; Shot.From = U(Sim.s2->beam.origin); Shot.Dir = U(Sim.s2->beam.dir); Shot.EndAt = -1; Shot.FireAt = Sim.time; } else if (E.phase == "end" && Shot.bOn && Shot.EndAt < 0) Shot.EndAt = Sim.time;
	}
	else if (T == "s2beamHit" && E.target) Wave(U(E.target->pos()), 5, 70, 2.4, .5);
	else if (T == "destroyed" && E.victim && E.victim->bossPart && E.pos)
	{
		const BossPart& B = *static_cast<BossPart*>(E.victim); const FVector O = U(*E.pos); if (B.part == "core") Wave(O, 30, 600, 2.6, 1.2); else X.Explosion(P(O), B.isHull() ? 5 : B.part == "mainEngine" ? 2.2 : 1.1);
		if (Engine(B)) X.Sparks(P(O), 60, 160, 1.6, .2);
	}
}

/** 防空砲對準：正在掃射的那座對它的目標，其他對射程 1.5 倍內最近的我方飛機，沒有就慢慢轉回機首 */
void FAzrAnzuView::Turrets(Sim& Sim, double Dt)
{
	StingrayDirector& S = *Sim.s2; const auto Aim = S.gunAim(); const double Far = FMath::Square(STINGRAY().aagun.range * 1.5); const TArray<AAzrAnzu::FPartInfo>& Info = AAzrAnzu::Parts();
	for (size_t I = 1; I < S.parts.size() && int32(I) <= Info.Num(); I++)
	{
		const BossPart& B = *S.parts[I]; if (B.part != "aagun" || !B.alive) continue;
		const Aircraft* At0 = Aim && Aim->by == &B ? Aim->at : nullptr; if (!At0) { double Best = Far; for (const Aircraft* A : Sim.allies()) if (A->active()) if (const double Q = A->pos().distanceToSquared(B.pos()); Q < Best) { Best = Q; At0 = A; } }
		double Want = 0; if (At0) { const FVector V = (Rot * Info[int32(I) - 1].Rest).UnrotateVector(U(At0->pos()) - U(B.pos())); Want = FMath::Atan2(V.Y, -V.Z); }      // 砲管朝節點的 −Y（引擎的 −Z）
		double& Now = L.Yaw[int32(I) - 1]; const double Step = (At0 ? 2.4 : .6) * Dt; Now += FMath::Clamp(FMath::UnwindRadians(Want - Now), -Step, Step);
	}
}

/** 一個壞掉的部件拖的煙：沿這一格移動的路每 6 公尺一團；引擎和產生器是黑煙帶火，其他是灰煙 */
void FAzrAnzuView::DamageTrail(int32 I, bool bCore, bool bBig, const FVector& Cur, double Dt, bool bHeavy, double Severity, bool bBurst, const FVector* Heading)
{
	FX& X = Boom->Sim; const double F = SmokeFade, Wd = .25 + .75 * F; if (F <= .001) { Last.Remove(I); return; }
	FVector* Was = Last.Find(I); const bool bHad = Was != nullptr; if (Was && FVector::DistSquared(*Was, Cur) > 160000) *Was = Cur; const FVector From = Was ? *Was : Cur; const int32 N = bHad ? FMath::Min(40, FMath::CeilToInt(FVector::Dist(From, Cur) / 6)) : bHeavy ? 5 : bBurst ? 3 : 0;
	for (int32 K = 0; K < N; K++)
	{
		const FVector O = FMath::Lerp(From, Cur, (K + R01()) / N), V = Rnd(2, 0, 3); const double C = bHeavy ? R(.026, .075) : R(.3, .42);
		if (bHeavy) { const double Lf = R(6, 9), A = R(28, 40) * Wd, B = R(78, 108) * Wd; X.Emit(azrw::fx::Smoke, P(O), P(V), Lf, A, B, C, C, C * 1.04, .88 * Severity * F, .9, 2.5); } else X.Emit(azrw::fx::Smoke, P(O), P(V), R(2.8, 3.5), 5 * Wd, 22 * Wd, C, C, C * 1.04, .62 * F, .9, 2.5);
	}
	if (bHeavy && Heading && (bBurst || R01() < Dt * 22)) { const double Sp = R(115, 185), C = R(.035, .075), Lf = R(8, 12), A = R(34, 52), B = R(115, 155); X.Emit(azrw::fx::Smoke, P(Cur + Rnd(9, -4, 8)), P(*Heading * -Sp + Rnd(8, 3, 11)), Lf, A, B, C, C, C * 1.05, .82, .055, 1.8); }
	Last.Add(I, Cur);
	if (bHeavy && (bBurst || R01() < Dt * 18 * Severity * F))
	{
		const double Sc = bBig ? 1.45 : 1; const FVector O = Cur + Rnd(9, -4, 8); const double Lf = R(.24, .46), Gr = R(.29, .54); X.Emit(azrw::fx::Fire, P(O), P(Vel + Rnd(4, 10, 24)), Lf, 12 * Sc, 22 * Sc, 1, Gr, .08, .86, 0); X.Emit(azrw::fx::Fire, P(O), P(Vel + FVector(0, 0, R(5, 14))), .16, 7 * Sc, 11 * Sc, 1, .82, .41, .96, 0);
	}
	if (bHeavy && R01() < Dt * .32 * Severity) { const FVector O = Cur + Rnd(13, -3, 11); X.Explosion(P(O), R(.7, 1.5) * (bCore ? 1.5 : 1)); X.Sparks(P(O), 7, 48, .85, .35); }
}

void FAzrAnzuView::Trail(Sim& Sim, double Dt)
{
	StingrayDirector& S = *Sim.s2; const double E = Sim.time - S.reviveFxT; SmokeFade = S.reviveFxT < 0 || E < 0 || E >= 10.5 ? 1 : FMath::Max(0.0, 1 - E / 10);      // 修復的 10 秒裡煙慢慢收掉
	const bool bHid = S.cloakK > .5 && !S.sinking, bBurst = !bHid && bSmokeHid; bSmokeHid = bHid; if (!S.revealed && !S.sinking) return;
	const FVector Head = U(S.crashFlightHeading()); const FVector* Heading = S.crashCameraActive() && S.seaT < 0 ? &Head : nullptr;
	for (size_t I = 1; I < S.parts.size(); I++)
	{
		const BossPart& B = *S.parts[I]; const double Pct = B.damagePct(); const FVector O = At(U(B.local)); if (bHid || S.pristine || (B.alive && Pct < 65 && !S.sinking) || O.Z < 3 || S.crashT >= 0) { Last.Remove(int32(I)); continue; }
		DamageTrail(int32(I), B.part == "core", B.part != "engine", O, Dt, Hot(B), !B.alive || S.sinking ? 1 : (Pct - 60) / 40, bBurst, Heading);
	}
	LocalAcc += Dt * 24; const int32 N = FMath::FloorToInt(LocalAcc); LocalAcc -= N; if (S.crashT >= 0 && Sim.time - S.crashT >= BURN_SEC) return;
	for (size_t I = 1; I < S.parts.size(); I++)      // 燒著的引擎和產生器：貼著機身的一團濃煙
	{
		const BossPart& B = *S.parts[I]; const FVector O = At(U(B.local)); if ((B.alive && !S.sinking) || !Hot(B) || O.Z < 1 || bHid) continue;
		for (int32 K = 0; K < N; K++) { const double C = R(.045, .13), Lf = R(.75, 1.2), A = R(32, 46), Z = R(48, 60); Boom->Sim.Emit(azrw::fx::Smoke, P(O + Rnd(12, -3, 8)), P(Vel + Rnd(3, 3, 7)), Lf, A, Z, C, C, C * 1.03, .92, 0, 0); }
	}
}

/** 尾焰淡入淡出、修復的藍光、充能時產生器冒的光點和煙 */
void FAzrAnzuView::Engines(Sim& Sim, double Dt)
{
	StingrayDirector& S = *Sim.s2; FX& X = Boom->Sim; FlameK += ((S.cloaked ? 0 : 1) - FlameK) * FMath::Min(1.0, Dt / .9); if (FlameK < .004) FlameK = 0; const double Op = FMath::Min(FlameK, 1 - S.cloakK);
	L.Flame.Reset(); for (size_t I = 1; I < S.parts.size(); I++) if (Engine(*S.parts[I])) { L.Flame.Add(S.parts[I]->alive && L.bShow ? Op : 0); L.Yaw[int32(I) - 1] = Radius(*S.parts[I]); }
	if (L.bShow && !S.sinking) for (size_t I = 1; I < S.parts.size(); I++)      // 噴口的一團藍白
	{
		const BossPart& B = *S.parts[I]; if (!B.ex || !B.alive) continue; const double Big = B.part == "mainEngine" ? 1.5 : 1; if (R01() < Dt * 60) X.Emit(azrw::fx::Fire, P(At(U(*B.ex))), P(Vel - Rot.GetAxisX() * 60), .22, 9 * Big * Op, 3 * Big, .55, .8, 1, .8 * Op, .5);
	}
	const double E = Sim.time - S.reviveFxT; Glow = S.reviveFxT < 0 || E < 0 ? 0 : E < 8.8 ? 1 : FMath::Max(0.0, 1 - (E - 8.8) / 1.2);
	if (Glow > .02 && !S.sinking) for (RepAcc += Dt * 260 * Glow; RepAcc >= 1; RepAcc--)
	{
		const BossPart& B = *S.parts[FMath::RandHelper(int32(S.parts.size()))]; const FVector O = At(U(B.local)) + Rnd(22 * SZ, 0, .6 * 22 * SZ); const double Lf = R(.5, .9); X.Emit(azrw::fx::Fire, P(O), P(Vel + Rnd(3, 4, 14)), Lf, 70, 140, .55, .8, 1, .85, 0);
		if (R01() < .5) { const double Ls = R(2.5, 4); X.Emit(azrw::fx::Smoke, P(O), P(Vel + Rnd(4, 6, 16)), Ls, 40, 150, .8, .9, 1, .5, 0, 1.5); }
	}
	const BossPart* Core = nullptr; for (const BossPart* B : S.parts) if (B->part == "core") Core = B; const double K = S.beam.charge; const bool bOn = Core && Core->alive && K > 0 && !S.beam.firing && !S.sinking;
	Charge += ((bOn ? .35 + .65 * K : 0) - Charge) * FMath::Min(1.0, Dt * 5); if (Charge < .01) Charge = 0; if (!bOn) return;
	for (ChgAcc += Dt * (14 + 46 * K); ChgAcc >= 1; ChgAcc--)
	{
		const FVector O = At(U(Core->local)) + Rnd(16 * SZ, 0, .7 * 16 * SZ); const double Lf = R(.3, .6); X.Emit(azrw::fx::Fire, P(O), P(Vel + Rnd(3, 4, 14)), Lf, 10 + 22 * K, 18 + 34 * K, .55, .8, 1, .85, 0);
		if (R01() < .6) { const double Ls = R(2.5, 4); X.Emit(azrw::fx::Smoke, P(O), P(Vel + Rnd(4, 6, 16)), Ls, 14 + 16 * K, 50 + 60 * K, .8, .9, 1, .5, 0, 1.5); }
	}
}

void FAzrAnzuView::Beam(Sim& Sim)
{
	L.Beam.K = L.Beam.Charge = 0; L.Lights.Reset(); StingrayDirector& S = *Sim.s2; const auto& B = STINGRAY().beam;
	if (!Shot.bOn)      // 充能：出口的光球和它照在機身上的光。位置就是等一下射出來的地方
	{
		if (Charge <= 0 || !L.bShow || S.sinking) return; auto& Q = L.Beam; Q.Charge = Charge; Q.From = U(S.beam.origin); Q.Dir = U(S.beam.dir).GetSafeNormal(UE_SMALL_NUMBER, FVector::ForwardVector); Q.Radius = B.radius; L.Lights.Add({Q.From, 1.6e7 * Charge * Charge, 4000}); return;
	}
	{ Vector3 O = W(Shot.From); const Vector3 Way = W(Shot.Dir); S.beamShift(O, Way); Shot.From = U(O); }      // 射出後方向固定，起點跟著機體平移
	const double K = Shot.EndAt < 0 ? 1 : FMath::Max(0.0, 1 - (Sim.time - Shot.EndAt) / B.fadeSec), Age = Sim.time - Shot.FireAt; if (K <= 0) { Shot.bOn = false; return; }
	auto& Q = L.Beam; Q.From = Shot.From; Q.Dir = Shot.Dir.GetSafeNormal(); Q.K = K; Q.Radius = B.radius; Q.Length = B.range; Q.Age = Age;
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(Body->GetWorld())) Dir->CloudBeam(Q.From * 100, Q.Dir, B.range, K);      // 把雲打穿、往兩側震開；洞在光束收掉以後慢慢合
	// 光：發射口一盞，另外三盞放在光束上離最近三架飛機最近的地方，至少離機身 80 公尺
	const double Surge = K * (1 + 1.2 * FMath::Exp(-Age * 6)); L.Lights.Add({Q.From + Q.Dir * (B.radius * 3), 6e7 * Surge, 8000});
	struct FNear { FVector P; double D, T; }; TArray<FNear> Near; for (const Aircraft* A : Sim.aircraft) if (A->active() && !A->bossPart) { const FVector O = U(A->pos()); const double T = FMath::Clamp((O - Q.From) | Q.Dir, 0.0, B.range), D = FVector::Dist(O, Q.From + Q.Dir * T); if (D < 2500) Near.Add({O, D, T}); }
	Near.Sort([](const FNear& X, const FNear& Y) { return X.D < Y.D; });
	for (int32 I = 0; I < FMath::Min(3, Near.Num()); I++) { FVector O = Q.From + Q.Dir * Near[I].T; const FVector V = Near[I].P - O; if (V.Size() > B.radius) O += V.GetSafeNormal() * B.radius * K; const FVector Gap = O - Near[I].P; if (Gap.Size() < 80) O = Near[I].P + Gap.GetSafeNormal(UE_SMALL_NUMBER, FVector::UpVector) * 80; L.Lights.Add({O, 9e6 * Surge, 3000}); }
}

void FAzrAnzuView::Throw()
{
	if (Bits.Num() >= 1800) Bits.RemoveAt(0); FBit B; const FVector Lc(-R(-55, 50) * SZ, R(-180, 180) * SZ, R(0, 6) * SZ); B.P = At(Lc); B.S = FMath::Min(30.0, FMath::Pow(1 - R01() * .999, -1 / 1.7)); const double Big = FMath::Min(1.0, B.S / 15);      // 小的多、大的少
	B.V = Rnd(30, 5, 30) * (1 - .6 * Big) + Vel * .25; B.K = R01() < .12 ? 7 : FMath::RandHelper(7); B.Scale = FVector(R(.6, 1.4), R(.6, 1.4), R(.7, 1.3)); const double C = R01(), Grey = R(.06, .13), H = R(.7, 1);
	B.Colour = C < .6 ? FVector3f(Grey, Grey, Grey) : C < .9 ? FVector3f(R(.16, .24), R(.15, .22), R(.14, .2)) : FVector3f(.32 * H, .35 * H, .4 * H); B.R = FRotator(R(0, 360), R(0, 360), R(0, 360)); B.Spin = Rnd(172, -172, 172) * (1 - .7 * Big); B.Life = R(20, 30); Bits.Add(B);
}

void FAzrAnzuView::Spray(Sim& Sim, double Dt, double Since)
{
	const FVector M = Mist(); const bool bWeb = M.Y == 1; const double Big = M.X, Thick = bWeb ? .85 : .4 * M.Y; StingrayDirector& S = *Sim.s2; if (S.sprayT < 0 || (Since >= 0 && Since >= BURN_SEC)) return;
	const double Wet = Sim.time - S.sprayT, Front = FMath::Min(1.0, Wet / 2.8), K = FMath::Min(1.0, Wet / 6), F = Since < 0 ? 1 : .5 * FMath::Max(0.0, 1 - Since / BURN_SEC), Top = 50 + 350 * FMath::Max(K, Since >= 0 ? 1.0 : 0.0), Deg = UE_DOUBLE_PI / 180;
	const auto Wb = Since < 0 ? S.skimWobble() : std::nullopt; const double Sd = Wb ? FMath::Clamp(Wb->sideDown / (14 * Deg), -1.0, 1.0) : 0, Nd = Wb ? FMath::Clamp(Wb->noseDown / (6 * Deg), -1.0, 1.0) : 0, Nose = STINGRAY_NOSE()[2];
	for (int32 I = 0, N = FMath::Min(500, FMath::FloorToInt((400 + 2600 * K) * F * Dt * M.Z + R01())); I < N; I++)
	{
		const double Deep = Front * 145 * SZ * FMath::Sqrt(R01()) * (R01() < .35 * FMath::Max(0.0, Nd) ? .3 : 1), Wide = FMath::Min(1.0, Deep / (82 * SZ)), Sg = R01() < .5 + .42 * Sd ? 1 : -1, Side = R01(); const FVector Gd = Rot.RotateVector(FVector(-(Nose + Deep), Sg * Side * (26 + 164 * Wide) * SZ, 0)), Out = FVector(Gd.X, Gd.Y, 0).GetSafeNormal();
		// 網頁版整片一樣高、一樣白又很實，在這裡是一塊直角的白磚，6 秒後把整台 ANZU 蓋住；大小照網頁版，調淡，越靠後、越外側越矮，一股一股有高有低，低的地方暗一點、藍一點【提案】
		const double Lump = FMath::PerlinNoise2D(FVector2D(Gd.X / 90 + Sim.time * .3, Gd.Y / 90)), Shape = bWeb ? 1 : (1 - .65 * FMath::Square(Deep / FMath::Max(1.0, Front * 145 * SZ))) * (1 - .5 * Side * Side) * (.7 + .6 * Lump);
		const double H = FMath::Max(16.0, Shape * Top * FMath::Max(.35, 1 + .9 * Sd * Sg) * FMath::Pow(R01(), 1.8)), T = 2.5 + 12.5 * FMath::Pow(FMath::Min(1.5, H / 400), .8), Sp = R(2, 10) * (.5 + K), C = R(.88, .98) * (bWeb ? 1 : FMath::Clamp(.55 + .38 * FMath::Min(1.0, H / (.5 * Top)) + .2 * Lump, .42, 1.0));
		Boom->Sim.Emit(azrw::fx::Smoke, {Pos.X + Gd.X, Pos.Y + Gd.Y, 1}, {Out.X * Sp + Vel.X * .2, Out.Y * Sp + Vel.Y * .2, 4 * H / T}, T * 1.05, (8 + 10 * K) * Big, (30 + 70 * K) * Big, C * .96, C * .99, C * 1.03, Thick, .02, -8 * H / (T * T));
	}
}

/** 擊落以後：引擎和產生器連環爆、拖大煙、掉碎片、燒黑；撞下去再燒 15 秒 */
void FAzrAnzuView::Sinking(Sim& Sim, double Dt)
{
	StingrayDirector& S = *Sim.s2; FX& X = Boom->Sim; TArray<const BossPart*> Hots; for (const BossPart* B : S.parts) if (Hot(*B)) Hots.Add(B); const bool bLive = Pos.Z > 25 && S.seaT < 0;
	const auto Pick = [&] { return Hots[FMath::RandHelper(Hots.Num())]; };
	if ((SinkAcc += Dt) > 2.2 && Hots.Num() && bLive) { SinkAcc = 0; X.Explosion(P(At(U(Pick()->local) + Rnd(3, 0, 4))), R(1.2, 3) * .8); }
	if ((TrailAcc += Dt) > .045 && bLive) { TrailAcc = 0; for (const BossPart* B : Hots) { const double C = R(.07, .16), A = R(32, 48); X.Emit(azrw::fx::Smoke, P(At(U(B->local))), P(Rnd(4, -2, 3)), 14, A, 150, C, C, C * 1.05, .75, .6, 2); } }
	for (BitAcc += Dt * (bLive ? 60 : 0); BitAcc >= 1; BitAcc--) Throw(); Char = FMath::Min(1.0, Char + Dt / 4);
	const double Since = S.crashT >= 0 ? Sim.time - S.crashT : -1;
	if (Since >= 0)
	{
		Char = 1 + FMath::Min(1.0, Since / (BURN_SEC + BURN_FADE * .5));
		if (Since < BURN_SEC)
		{
			const double Taper = 1 - FMath::Max(0.0, (Since - BURN_SEC + 6) / 6); BurnMp -= Dt; const auto Lift = [this](FVector O) { O.Z = FMath::Max3(O.Z, Pos.Z + 4, Land(O) + 6); return O; };
			for (BurnAcc += Dt * 2.94 * Taper; BurnAcc >= 1; BurnAcc--)
			{
				const bool bHot = Hots.Num() && R01() < .45; const FVector O = Lift(At(bHot ? U(Pick()->local) + Rnd(7.5, 0, 5) : FVector(-R(-55, 45) * SZ, R(-210, 210) * SZ, R(2, 8)))); const double Kind = R01();
				if (Kind < .16 && BurnMp <= 0) { BurnMp = R(4, 8) * (1.4 - .6 * Taper) / 1.4; X.Mpbm(P(O), R(150, 457) * (.55 + .45 * Taper) * 1.04); }
				else if (Kind < .4) for (int32 Q = 0, N = 4 + FMath::RandHelper(3); Q < N; Q++) X.Explosion(P(O + Rnd(30, 0, 15)), R(1.5, 3.2) * 1.04);
				else if (Kind < .55)
				{
					for (int32 Q = 0; Q < 16; Q++) { const FVector Gp = O + Rnd(12.5, 0, 0); const double Lf = R(1.4, 2.6), A = R(17.6, 32), Z = R(48, 88), Gn = R(.55, .8), Bl = R(.15, .35); X.Emit(azrw::fx::Fire, P(Gp), P(Rnd(6, 32, 76)), Lf, A, Z, 1, Gn, Bl, .95, .6); if (Q % 3 == 0) { const double C = R(.08, .16), Ls = R(6, 10); X.Emit(azrw::fx::Smoke, P(Gp), P(Rnd(8, 35, 80)), Ls, 40, 170, C, C, C * 1.05, .8, .5, 4); } }
					X.Explosion(P(O), R(3, 5) * 1.04);
				}
				else X.Explosion(P(O), R(2.5, bHot ? 6.5 : 5.5) * 1.04);
			}
			if ((BurnSmoke += Dt) > .08)
			{
				BurnSmoke = 0; for (int32 I = 0; I < 3; I++) { const FVector O = Lift(At(FVector(-R(-100, 80) * SZ, R(-380, 380) * SZ, R(4, 12)))); const double C = R(.06, .14); X.Emit(azrw::fx::Smoke, P(O), P(Rnd(5, 10, 22)), 16, 34, 200, C, C, C * 1.05, .8 * Taper + .1, .6, 2); if (R01() < .7 * Taper) X.Emit(azrw::fx::Fire, P(O), P(Rnd(3, 4, 12)), .6, 14, 5, 1, .5, .12, .9, 1); }
			}
			BitAcc += Dt * 24 * Taper;
		}
	}
	Spray(Sim, Dt, Since);
}

/** 燒焦的地方：每個部件一種花樣，相鄰的不一樣；被打掉以後 1.5 秒燒開 */
void FAzrAnzuView::Spots(Sim& Sim, double Dt)
{
	StingrayDirector& S = *Sim.s2; const int32 N = int32(S.parts.size());
	if (Variant.Num() != N)
	{
		Variant.Init(0, N); Burnt.Init(0, N); TArray<int32> Order, Done; for (int32 I = 1; I < N; I++) Order.Add(I); const auto Lc = [&S](int32 I) { return S.parts[size_t(I)]->local; };
		Order.Sort([&](int32 A, int32 B) { const Vector3 a = Lc(A), b = Lc(B); return a.x != b.x ? a.x < b.x : a.z < b.z; });
		for (const int32 I : Order)
		{
			TArray<int32> Close = Done; Close.Sort([&](int32 A, int32 B) { return Lc(A).distanceTo(Lc(I)) < Lc(B).distanceTo(Lc(I)); }); Close.SetNum(FMath::Min(4, Close.Num())); int32 V = FMath::RandHelper(6);
			for (int32 K = 0; K < 6 && Close.ContainsByPredicate([&](int32 J) { return Variant[J] == V; }); K++) V = (V + 1) % 6; Variant[I] = V; Done.Add(I);
		}
	}
	L.Spots.Reset();
	for (int32 I = 1; I < N; I++)
	{
		const BossPart& B = *S.parts[size_t(I)]; Burnt[I] = B.alive ? 0 : FMath::Min(1.0, Burnt[I] + Dt / 1.5); if (Burnt[I] <= 0) continue; const FBurnLook& V = Variants[Variant[I]];
		L.Spots.Add({FVector4f(B.local.x, B.local.y, B.local.z, Radius(B) * V.R), FVector4f(V.Scale, V.Cover, Variant[I] * 17.3 + 3.1, Burnt[I])});
	}
}

void FAzrAnzuView::Draw(Sim& Sim, double Back, double Dt, const FVector& EyeM, double White)
{
	if (!Body.IsValid() || !Boom.IsValid()) return; if (!Sim.s2 || !Sim.s2->hull) { if (L.bShow || L.Wake.Num() || L.Beam.K > 0) Reset(); return; }
	StingrayDirector& S = *Sim.s2; const double T = Sim.time; const int32 N = AAzrAnzu::Parts().Num(); if (L.Yaw.Num() != N) { L.Yaw.Init(0, N); L.Seen.Init(true, N); }
	Vel = U(S.vel); Pos = U(S.pos) + Vel * Back; { const Quaternion& Q = S.quat; Rot = FQuat(Q.z, -Q.x, -Q.y, Q.w); }      // 四元數換軸：同 make_anzu.py
	const double Op = 1 - S.cloakK; bool bShown = ((S.revealed || S.stage == "reveal" || S.stage == "search") && Op > .03) || S.sinking; const double Since = S.crashT >= 0 ? T - S.crashT : -1, Gone = Since > BURN_SEC ? FMath::Min(1.0, (Since - BURN_SEC) / BURN_FADE) : 0; if (Gone >= 1) bShown = false;
	L.bShow = bShown; L.Body = FTransform(Rot, Pos); L.Show = FMath::Min(1.0, Op) * (1 - Gone); L.Time = T; const double Far = FVector::Dist(EyeM, Pos);
	L.Cloak = S.sinking || S.stage == "end" || S.stage == "intro" ? 0 : S.cloakK * (1 - FMath::Clamp((Far - 3000) / 4000, 0.0, 1.0));      // 3 公里（約 9,800 ft）內全強，7 公里外沒有
	for (int32 I = 0; I < N && size_t(I + 1) < S.parts.size(); I++) { const BossPart& B = *S.parts[size_t(I + 1)]; L.Seen[I] = B.alive || Engine(B); }
	if (Dt > 0)
	{
		const bool bNear = Far < 30000; if (bShown) Turrets(Sim, Dt);
		// 尾流：每 120 公尺記一點，頂點跟著兩翼尖的中點（機體中心後方 128 公尺）
		const bool bTrail = !S.sinking && S.stage != "intro" && S.stage != "end" && S.hull->alive; const FVector Tip = At(FVector(-128.4, 0, 10.6)); const FVector2D Way = FVector2D(U(S.fwd)).GetSafeNormal(); auto& Wk = L.Wake;
		if (Wk.IsEmpty() ? bTrail : (Wk.Num() < 2 || FVector2D::Distance(FVector2D(Tip), Wk[1].At) >= kWakeStep)) Wk.Insert(FAnzuLook::FWakePoint(), 0);
		if (Wk.Num())
		{
			Wk[0].At = FVector2D(Tip); Wk[0].Dir = Way; Wk[0].K = bTrail ? 1 : 0; Wk[0].Age = 0; bool bAny = false;
			for (int32 I = 0; I < Wk.Num(); I++) { if (I) { Wk[I].Age = Wk[I - 1].Age + FVector2D::Distance(Wk[I].At, Wk[I - 1].At); if (Wk[I].Age > kWakeLen) Wk.SetNum(I + 1); } Wk[I].Z = kWakeY + (Tip.Z - kWakeY) * FMath::Exp(-Wk[I].Age / 2500); bAny |= Wk[I].K > .01; }
			if (!bAny) Wk.Reset();
		}
		if (bNear) Trail(Sim, Dt); if (S.sinking) Sinking(Sim, Dt); Spots(Sim, Dt); Engines(Sim, Dt); Beam(Sim);
		for (int32 I = Bits.Num() - 1; I >= 0; I--)
		{
			FBit& B = Bits[I]; if ((B.T += Dt) >= B.Life) { Bits.RemoveAt(I); continue; } const double K = FMath::Exp(-1.2 * Dt); B.V.X *= K; B.V.Y *= K; B.V.Z = B.V.Z * K + (-5 - B.S * .5) * (1 - K); B.P += B.V * Dt; B.R += FRotator(B.Spin.X, B.Spin.Z, B.Spin.Y) * Dt;
		}
		L.Bits.Reset(); for (const FBit& B : Bits) L.Bits.Add({B.K, FTransform(B.R.Quaternion(), B.P, B.Scale * (B.S * FMath::Min(1.0, (B.Life - B.T) / 2))), B.Colour});
		L.Lasers.Reset(); for (const auto& Z : S.lasers)      // CIWS 雷射，發射端一顆藍色光球（GameView.ts:580）
		{
			const double Rem = Z->until - T, K = Rem > 0 ? 1 : 1 + Rem / .25; if (K <= 0) continue; const FVector A = U(Z->s), B = U(Z->e); if (Rem > 0) L.Lasers.Add({A, B, 1.0}); FX& X = Boom->Sim;
			X.Emit(azrw::fx::Fire, P(A), P(Vel), .05, 70 * K, 70 * K, .184, .482, 1, .55 * K, 0); X.Emit(azrw::fx::Fire, P(A), P(Vel), .05, 34 * K, 34 * K, .624, .769, 1, K, 0); X.Emit(azrw::fx::Fire, P(A), P(Vel), .05, 14 * K, 14 * K, 1, 1, 1, .9 * K, 0);
		}
	}
	L.State = FVector4(S.pristine ? 0 : 1 - S.hpFrac(), Char, Glow, Charge); Body->Draw(L, White); LastTime = T;
}
