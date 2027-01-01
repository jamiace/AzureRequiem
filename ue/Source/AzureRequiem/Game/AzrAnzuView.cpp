// FAzrAnzuView 實作。每一段的數字都是網頁 StingrayView.ts 的，改的時候兩邊對照
//   和網頁不同的地方：煙和火沒有「跟著機身走」的錨點，改成帶著機身的速度、不受空氣阻力【提案】；浪花用一般煙的粒子池（網頁另有一池 32,768 顆）
#include "Game/AzrAnzuView.h"

#include "AzrBoom.h"
#include "AzrF14.h"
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
FVector Rnd(double Side, double Z0, double Z1) { return FVector(R(-Side, Side), R(-Side, Side), R(Z0, Z1)); }
FAutoConsoleVariable CVarSeaHit(TEXT("azr.AnzuSeaHit"), TEXT("9,30,170,130,9,.5,3,.5"), TEXT("震盪束打到海面的水柱【提案】：每秒幾根,每根幾團,往上衝每秒幾公尺,多寬,幾秒,多濃,腳下幾團薄霧,最暗的一根多亮"));
FAutoConsoleVariable CVarWater(TEXT("azr.AnzuWater"), 1, TEXT("墜海的水花和傷口的黑煙：1＝一股一股往上噴、沿弧線落回海面【提案】，0＝網頁版的數量、大小、排法"));
FAutoConsoleVariable CVarSeaFlash(TEXT("azr.AnzuSeaFlash"), .005f, TEXT("沉下去那一串小爆炸照在海上、雲上的光是網頁版的幾倍。1＝原值，海面每秒閃好幾次橘色【提案】"));
FAutoConsoleVariable CVarRevealAt(TEXT("azr.AnzuRevealAt"), .4f, TEXT("登場演出第幾秒開始現形【提案】"));
FAutoConsoleVariable CVarRevealSec(TEXT("azr.AnzuRevealSec"), 3.f, TEXT("登場演出現形掃幾秒【提案】"));
/** 一團水。St＝沿速度拉長幾倍，水照 15 m/s² 往下掉（比重力快一點，這麼大的水柱看起來才有重量）【提案】 */
void Water(FX& X, const FVector& O, const FVector& V, double Life, double S0, double S1, double C, double A, double St = 2.6, double Drag = .05, double Fall = -15) { X.pull = St; X.Emit(azrw::fx::Smoke, P(O), P(V), Life, S0, S1, C * .95, C, C * 1.05, A, Drag, Fall); X.pull = 0; }
void Haze(FX& X, const FVector& O, const FVector& V) { X.Emit(azrw::fx::Smoke, P(O), P(V + Rnd(5, 4, 16)), R(6, 10), R(32, 52), R(70, 110), .82, .86, .9, .07, .3, -1); }
/** 一片水：好幾股，每一股是一串水團，前面的快、後面的慢。Wide＝根部半徑，Top＝最高的初速，Out＝整片往哪邊倒（公尺/秒） */
void Jets(FX& X, const FVector& O, int32 Num, int32 Each, double Wide, double Top, double Spread, const FVector& Out, double Size)
{
	for (int32 J = 0; J < Num; J++)
	{
		const double A = R(0, 2 * UE_DOUBLE_PI), Q = FMath::Sqrt((J + .5) / Num), Hi = Top * (1 - .5 * Q) * R(.4, 1.05), Ln = Hi * (.05 + Spread * FMath::Pow(Q, 1.4)), Tone = R(.74, 1); const FVector Dn(FMath::Cos(A), FMath::Sin(A), 0);
		for (int32 I = 0; I < Each; I++)
		{
			const double K = (I + R01()) / Each, Up = .12 + .88 * K, Vz = Hi * Up, Lf = 1.6 * (2 * Vz / 28) + 1.5; Water(X, O + Dn * (Q * Wide) + Rnd(Size * .45, 0, 3), Dn * (Ln * Up) + Out * Up + Rnd(2 + 9 * K, -5 * K, 5 * K) + FVector(0, 0, Vz), Lf, Size * R(.7, 1.2), Size * R(3.2, 5.2) * (1 + .4 * K), Tone * R(.66, 1), .42 - .14 * K, R(.7, 1.5), .05, -28);      // 每一團散開的方向、大小、深淺都不一樣，邊緣才會碎；掉得比真的快，壽命算到落回海面以後才淡完，不會停在半空中消失【提案】
			if (I % 4 == 0 || (K > .55 && I % 2)) X.Emit(azrw::fx::Smoke, P(O + Dn * (Q * Wide)), P(Dn * (Ln * Up) + Out * Up + Rnd(3, 0, 2) + FVector(0, 0, Hi * Up * .92)), R(6, 9), Size * .9, Size * R(3.4, 5.4), .8, .85, .9, .15, .12, -19);      // 水柱拖出來的水霧：散開以後才不會只剩一粒一粒
		}
	}
}
constexpr double SZ = STINGRAY_SIZE, FT = .3048, kWakeLen = 100000 * FT, kWakeStep = 120, kWakeY = 20000 * FT + 12;      // 尾流的高度：導演 12-18「anzu尾流，都在20000ft」
struct FBurnLook { double Scale, Cover, R; };
const FBurnLook Variants[6] = {{.08, .55, 1.3}, {.14, .75, 1.7}, {.22, .9, 1.1}, {.05, .6, 2.2}, {.3, .45, 1.5}, {.11, .95, 2.6}};
bool Hot(const BossPart& B) { return B.part == "engine" || B.part == "mainEngine" || B.part == "core"; }
bool Engine(const BossPart& B) { return B.part == "engine" || B.part == "mainEngine"; }
double Radius(const BossPart& B) { return B.def->collisionShape.radius; }
double Land(const FVector& V) { return terrainHeight(V.Y, -V.X); }
// 震盪束照在飛機上的光。kBeamPart：一盞膠囊光最長幾公尺（引擎上限 655，見 AzrAnzu.cpp）。kBeamGlow：光束每公尺幾燭光（還沒乘 AzrAnzu.cpp 的 .36）
//   很長的線光源，離中心 d 的照度＝2 × kBeamGlow ÷ d。以前是一盞 5e6 的點光源貼在光束表面（離中心 91.44），離中心 200 公尺時照度 5e6 ÷ 108.56²；兩邊相等得到這個數【提案】
constexpr double kBeamPart = 650, kBeamGlow = 5e6 / ((200 - 91.44) * (200 - 91.44)) * 200 / 2;
struct FBeamPart { double Mid, Len, Gain; };
/** 光束 A～B 這一段（沿光束幾公尺）用一盞燈代表。T＝玩家在沿光束幾公尺的地方、D＝離中心多遠。
 *  線光源的照度是一個向量：方向在兩端夾角的正中間，大小是 2 sin(夾角的一半) ÷ D。短的那盞擺在方向一樣的地方、亮度補到大小一樣，玩家那裡就和整段積分相同 */
FBeamPart BeamPart(double A, double B, double T, double D)
{
	if (B - A <= kBeamPart) return {(A + B) / 2, B - A, 1};
	const double H = kBeamPart / 2, Ta = FMath::Atan((A - T) / D), Tb = FMath::Atan((B - T) / D), S = FMath::Sin(Ta + Tb), C = FMath::Cos(Ta + Tb), Q = FMath::Sqrt(D * D * C * C + S * S * (D * D + H * H));
	const double X = FMath::Clamp(C >= 0 ? S * (D * D + H * H) / (Q + D * C) : (Q - D * C) / S, A - T + H, B - T - H);      // S·X² ＋ 2·D·C·X ＝ S·(D² ＋ H²) 的解；分兩種寫法，S 接近 0 也不會除以 0
	return {T + X, kBeamPart, FMath::Sin((Tb - Ta) / 2) / FMath::Sin((FMath::Atan((X + H) / D) - FMath::Atan((X - H) / D)) / 2)};
}
}

void FAzrAnzuView::Init(UWorld* World, AAzrBoom* InBoom, UTextureRenderTargetCube* Env)
{
	Boom = InBoom; Home = World; Sky = Env; Stock(true);      // 開遊戲時一定先建一次：預熱要畫過它
	for (const TCHAR* N : {TEXT("M_AzrAnzu"), TEXT("M_AzrAnzuCloak"), TEXT("M_AzrAnzuWake"), TEXT("M_AzrAnzuDebris"), TEXT("M_AzrAnzuFx"), TEXT("M_AzrShock")}) if (UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/Game/AzrWeather/Anzu/%s.%s"), N, N))) Keep.Emplace(M);
}

bool FAzrAnzuView::Stock(bool bWant)
{
	if (bWant == Body.IsValid() || !Home.IsValid()) return false; const double T0 = FPlatformTime::Seconds();
	if (!bWant) { Reset(); Body->Destroy(); Body = nullptr; UE_LOG(LogTemp, Display, TEXT("ANZU 的模型、貼圖放掉（這一關用不到）")); return true; }
	AAzrAnzu* A = Home->SpawnActor<AAzrAnzu>(); if (A && !A->Build(Sky.Get())) { UE_LOG(LogTemp, Warning, TEXT("找不到 ANZU 的模型（要先跑 build_anzu.py），第二關看不到它，其他照常")); A->Destroy(); A = nullptr; } Body = A;
	UE_LOG(LogTemp, Display, TEXT("ANZU 的模型、貼圖載好，%.2f 秒"), FPlatformTime::Seconds() - T0); return true;
}

void FAzrAnzuView::Reset()
{
	L = FAnzuLook(); Open = -1; Sweep = 1; Rush = 0; if (Boom.IsValid()) { Boom->Sim.sparkK = 1; Boom->Sim.grow = 0; } Shots.Reset(); Live.Reset(); Later.Reset(); bBoomed = false; Hits.Reset(); Variant.Reset(); Burnt.Reset(); Lit.Reset(); Last.Reset(); Bits.Reset(); Char = Charge = Glow = FlameK = RepAcc = ChgAcc = SeaAcc = SinkAcc = TrailAcc = BitAcc = BurnAcc = BurnSmoke = BurnMp = LocalAcc = LastTime = 0; SmokeFade = 1; bSmokeHid = false; Shot.bOn = false; Shot.EndAt = -1; if (Body.IsValid()) { Body->Draw(L, 1); if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(Body->GetWorld())) Dir->ClearCloudBeams(); }
}

void FAzrAnzuView::Event(const SimEvent& E, Sim& Sim)
{
	if (!Sim.s2 || !Boom.IsValid()) return; FX& X = Boom->Sim; const std::string& T = E.type; const bool bWeb = CVarWater->GetInt() == 0;
	const auto Wave = [&X](const FVector& At, double R0, double Rv, double Amp, double Life) { azrw::fx::Wave O; O.p = P(At); O.size = 0; O.r0 = R0; O.rv = Rv; O.amp = Amp; O.life = Life; O.full = true; X.AddWave(O); };
	if (T == "s2splash" && E.pos)      // 落海：一根巨大的水柱
	{
		const FVector O = U(*E.pos);
		if (bWeb) for (int32 I = 0; I < 480; I++) { const double A = R(0, 2 * UE_DOUBLE_PI), Q = R(0, 52), C = R(.85, .98); X.Emit(azrw::fx::Smoke, {O.X - FMath::Sin(A) * Q, O.Y + FMath::Cos(A) * Q, 2}, {-FMath::Sin(A) * R(10, 60), FMath::Cos(A) * R(10, 60), R(45, 145) * 2}, R(4, 7), 16, R(48, 105), C, C, C * 1.02, .9, .5, -32); }
		else      // 水柱＋往外滾的底浪＋最後留在空中的細霧
		{
			const FVector Go = FVector(Vel.X, Vel.Y, 0) * .10, Fd = FVector(Vel.X, Vel.Y, 0).GetSafeNormal(), Rd(-Fd.Y, Fd.X, 0), Bow = FVector(Vel.X, Vel.Y, 0) * .42;      // 機頭把水往兩邊劈開：左右各一大片，跟著往前帶，機身從中間穿過去
			for (const double Sg : {-1., 1.}) Jets(X, FVector(O.X, O.Y, 2) + Rd * (Sg * 62), 64, 32, 74, 152, .30, Bow + Rd * (Sg * 22), 21);
			for (int32 I = 0; I < 260; I++) { const double A = R(0, 2 * UE_DOUBLE_PI), Sp = R(20, 70); const FVector Dn(FMath::Cos(A), FMath::Sin(A), 0); X.Emit(azrw::fx::Smoke, P(FVector(O.X, O.Y, 4) + Dn * 60), P(Dn * Sp + Go + FVector(0, 0, R(3, 16))), R(6, 11), 10, R(26, 52), .8, .84, .88, .30, .35, -3); }
			for (int32 I = 0; I < 150; I++) { const FVector H = Rnd(50, 0, 0); X.Emit(azrw::fx::Smoke, P(FVector(O.X, O.Y, 3) + H), P(H * .12 + Go + FVector(0, 0, 95 * R01())), R(9, 16), 14, R(55, 95), .82, .86, .9, .10, .40, -1.5); }
		}
	}
	else if (T == "s2slap" && E.pos && E.out)      // 機翼、機頭拍到水
	{
		const double Amt = E.amt.value_or(0); const FVector Out = U(*E.out), Vl = E.vel ? U(*E.vel) * .3 : FVector(0), O = U(*E.pos);
		if (!bWeb) { Jets(X, FVector(O.X, O.Y, 1), FMath::RoundToInt(16 + 26 * Amt), 14, 30 * SZ, 56 + 50 * Amt, .36, Out * (14 + 26 * Amt) + Vl * .5, 14); return; }
		for (int32 I = 0, N = FMath::RoundToInt(140 + 360 * Amt); I < N; I++)
		{
			const double A = R(0, 2 * UE_DOUBLE_PI), Q = R(0, 30 * SZ), Hk = .25 + .75 * FMath::Pow(R01(), 1.6), H = (40 + 160 * Amt) * Hk, Tm = 2.2 + 7 * FMath::Pow(H / 300, .8), Sp = R(8, 30) * (.6 + Amt), C = R(.88, .98), Sn = FMath::Sin(A), Cs = FMath::Cos(A), S1 = R(40, 85), J = R(2, 10);
			X.Emit(azrw::fx::Smoke, {O.X - Sn * Q, O.Y + Cs * Q, 1}, {Out.X * Sp - Sn * J + Vl.X, Out.Y * Sp + Cs * J + Vl.Y, 4 * H / Tm}, Tm * 1.05, 10, S1, C * .96, C * .99, C * 1.03, .85, .02, -8 * H / (Tm * Tm));
		}
	}
	else if (T == "s2crash" && E.pos) { FVector O = U(*E.pos); O.Z = FMath::Max(O.Z, 2.0); Wave(O, 38.4, 896, 3.5, 2.2);
		if (!bWeb) for (int32 I = 0; I < 170; I++)      // 大火球熄了以後往上升的一柱黑煙，網頁版火一熄就什麼都沒了【提案】
		{
			const double Q = R01(), Dl = .5 + 9 * Q * Q, C = R(.03, .085), Lf = R(14, 22), A = R(80, 125), B = R(250, 410); const FVector H = Rnd(95 - 40 * Q, 0, 0);
			X.Emit(azrw::fx::Wisp, P(O + H + FVector(0, 0, R(20, 130) * (1 - .6 * Q))), P(H * .06 + Rnd(9, 0, 0) + FVector(5, 3, R(44, 90))), Lf, A, B, C, C * .97, C * .95, R(.8, .98), .09, .5, Dl);
		}
	}
	else if (T == "s2beam")
	{
		if (E.phase == "fire") { AAzrF14::EnvBurst = 1; Shot.bOn = true; Shot.From = U(Sim.s2->beam.origin); Shot.Dir = U(Sim.s2->beam.dir); Shot.EndAt = -1; Shot.FireAt = Sim.time; } else if (E.phase == "end" && Shot.bOn && Shot.EndAt < 0) Shot.EndAt = Sim.time;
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
		FVector O = FMath::Lerp(From, Cur, (K + R01()) / N), V = Rnd(2, 0, 3); double C = bHeavy ? R(.026, .075) : R(.3, .42);
		if (CVarWater->GetInt() != 0)      // 【提案】網頁版每團煙一樣大、排在一條線上，遠看是一根根斜管子：大小、快慢、位置都打散，讓它翻滾、併成一整片
		{
			const double Q = R01(), Slow = 1 - FMath::Clamp((Vel.Size() - 20) / 120, 0.0, 1.0), Wide = FMath::Lerp(bHeavy ? 1 : .55, 1.0, Slow); O += Rnd(11 * Wide + 42 * Slow, -7 * Wide, 9 * Wide); V = Rnd(13 * Wide, -3, 11 * Wide); if (!bHeavy) C = FMath::Lerp(R(.12, .3), R(.04, .09), Slow);      // 慢下來以後每個部件各冒一柱，深淺相間會像梳子：往兩邊打散、深淺拉近
			const double A = FMath::Lerp(16.0, 46.0, Q) * Wide * Wd, B = FMath::Lerp(70.0, 200.0, Q * Q) * Wide * Wd;
			X.Emit(azrw::fx::Smoke, P(O), P(V), R(5, 11) * (bHeavy ? 1 : .6), A, B, C, C, C * 1.04, (bHeavy ? .8 * Severity : .42) * R(.6, 1) * F, .5, 2.5); continue;
		}
		if (bHeavy) { const double Lf = R(6, 9), A = R(28, 40) * Wd, B = R(78, 108) * Wd; X.Emit(azrw::fx::Smoke, P(O), P(V), Lf, A, B, C, C, C * 1.04, .88 * Severity * F, .9, 2.5); } else X.Emit(azrw::fx::Smoke, P(O), P(V), R(2.8, 3.5), 5 * Wd, 22 * Wd, C, C, C * 1.04, .62 * F, .9, 2.5);
	}
	if (bHeavy && Heading && (bBurst || R01() < Dt * 22)) { const double Sp = R(115, 185), C = R(.035, .075), Lf = R(8, 12), A = R(34, 52), B = R(115, 155); X.Emit(azrw::fx::Smoke, P(Cur + Rnd(9, -4, 8)), P(*Heading * -Sp + Rnd(8, 3, 11)), Lf, A, B, C, C, C * 1.05, .82, .055, 1.8); }
	Last.Add(I, Cur);
	if (bHeavy && (bBurst || R01() < Dt * 18 * Severity * F))
	{
		const double Sc = bBig ? 1.45 : 1; const FVector O = Cur + Rnd(9, -4, 8); const double Lf = R(.24, .46), Gr = R(.29, .54); X.Emit(azrw::fx::Fire, P(O), P(Vel + Rnd(4, 10, 24)), Lf, 12 * Sc, 22 * Sc, 1, Gr, .08, .86, 0); X.Emit(azrw::fx::Fire, P(O), P(Vel + FVector(0, 0, R(5, 14))), .16, 7 * Sc, 11 * Sc, 1, .82, .41, .96, 0);
	}
	if (bHeavy && L.Heal < 0 && R01() < Dt * .32 * Severity) { const FVector O = Cur + Rnd(13, -3, 11); X.Explosion(P(O), R(.7, 1.5) * (bCore ? 1.5 : 1)); X.Sparks(P(O), 7, 48, .85, .35); }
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
		for (int32 K = 0; K < N; K++) { if (S.seaT >= 0 && CVarWater->GetInt() != 0) { if (R01() < .2) { const double C = R(.05, .13); Boom->Sim.Emit(azrw::fx::Smoke, P(O + Rnd(26, 0, 8)), P(Rnd(6, 16, 34)), R(4, 7), R(26, 44), R(100, 170), C, C, C * 1.03, .62, .25, 2); } continue; }      // 停在海面以後要往上飄散：留在原地會是一顆黑球【提案】
			const double C = R(.045, .13), Lf = R(.75, 1.2), A = R(32, 46), Z = R(48, 60); Boom->Sim.Emit(azrw::fx::Smoke, P(O + Rnd(12, -3, 8)), P(Vel + Rnd(3, 3, 7)), Lf, A, Z, C, C, C * 1.03, .92 * SmokeFade, 0, 0); }
	}
}

/** 尾焰淡入淡出、修復的藍光、充能時產生器冒的光點和煙 */
void FAzrAnzuView::Engines(Sim& Sim, double Dt)
{
	StingrayDirector& S = *Sim.s2; FX& X = Boom->Sim; FlameK += ((S.cloaked ? 0 : 1) - FlameK) * FMath::Min(1.0, Dt / .9); if (FlameK < .004) FlameK = 0; const double Op = FMath::Min(FlameK, 1 - S.cloakK);
	L.Flame.Reset(); for (size_t I = 1; I < S.parts.size(); I++) if (Engine(*S.parts[I])) { const bool bRun = S.parts[I]->alive && S.seaT < 0; double& Lt = Lit.FindOrAdd(int32(I), bRun ? 1 : 0); Lt = bRun ? FMath::Min(1.0, Lt + Dt / .8) : 0; L.Flame.Add(L.bShow ? Op * Lt * Lt * (Lt < 1 ? .75 + .25 * FMath::Sin(Sim.time * 47 + I) : 1) : 0); L.Yaw[int32(I) - 1] = Radius(*S.parts[I]); }
	if (L.bShow && Op > .02 && !S.sinking) for (size_t I = 1; I < S.parts.size(); I++)      // 噴口的一團藍白
	{
		const BossPart& B = *S.parts[I]; if (!B.ex || !B.alive || Open < .97 || Lit.FindRef(int32(I)) < .9) continue; const double Big = B.part == "mainEngine" ? 1.5 : 1; if (R01() < Dt * 60) X.Emit(azrw::fx::Fire, P(At(U(*B.ex))), P(Vel - Rot.GetAxisX() * 60), .22, 9 * Big * Op, 3 * Big, .55, .8, 1, .8 * Op, .5);
	}
	const double E = Sim.time - S.reviveFxT; Glow = S.reviveFxT < 0 || E < 0 ? 0 : E < 8.8 ? 1 : FMath::Max(0.0, 1 - (E - 8.8) / 1.2);
	if (Glow > .02 && !S.sinking) for (RepAcc += Dt * 900 * Glow; RepAcc >= 1; RepAcc--)      // 奈米機：從機身各處飛起來的細小亮點，弧線飛向壞掉的部件（網頁版是 70～140 公尺的大光團，看起來像一片藍霧）
	{
		const BossPart& B = *S.parts[FMath::RandHelper(int32(S.parts.size()))]; const BossPart* Bad = nullptr; for (int32 Q = 0; Q < 4 && !Bad; Q++) { const BossPart* C = S.parts[1 + size_t(FMath::RandHelper(int32(S.parts.size()) - 1))]; if (!C->alive) Bad = C; }
		const FVector O = At(U(B.local) + Rnd(34 * SZ, 0, 6)), To = Bad ? At(U(Bad->local) + Rnd(8, -2, 4)) : O + Rnd(20, 5, 25); const double Lf = R(.7, 1.5), Sz = R(1.1, 2.6); const FVector V = (To - O) / Lf + FVector(0, 0, R(4, 16)); X.Emit(azrw::fx::Fire, P(O), P(Vel + V), Lf, Sz, Sz * .5, .5, .82, 1, 1, 0);
		if (Bad && R01() < .10) X.Emit(azrw::fx::Fire, P(To), P(Vel + Rnd(2, 1, 4)), R(.25, .5), 13, 22, .22, .55, 1, .35, 0);
	}
	const BossPart* Core = nullptr; for (const BossPart* B : S.parts) if (B->part == "core") Core = B; const double K = S.beam.charge; const bool bOn = Core && Core->alive && K > 0 && !S.beam.firing && !S.sinking;
	Charge += ((bOn ? .35 + .65 * K : 0) - Charge) * FMath::Min(1.0, Dt * 5); if (Charge < .01) Charge = 0; if (!bOn) return;
	for (ChgAcc += Dt * (14 + 46 * K); ChgAcc >= 1; ChgAcc--)
	{
		const FVector O = At(U(Core->local)) + Rnd(16 * SZ, 0, .7 * 16 * SZ); const double Lf = R(.3, .6); X.Emit(azrw::fx::Fire, P(O), P(Vel + Rnd(3, 4, 14)), Lf, 10 + 22 * K, 18 + 34 * K, .74, .79, .85, .85, 0);
		// 煙活不過開砲前 0.1 秒，最後 0.6 秒不再冒：以前活 2.5～4 秒，開砲後還留在砲口，疊在光束前面變成一團灰影（1/1 遊戲裡第 7 秒拍到）
		if (const double Left = S.beam.dur - S.beam.t - .1; R01() < .6 && Left > .5) { const double Ls = FMath::Min(R(2.5, 4), Left * R(.7, 1)); X.Emit(azrw::fx::Smoke, P(O), P(Vel + Rnd(4, 6, 16)), Ls, 14 + 16 * K, 50 + 60 * K, .8, .9, 1, .5, 0, 1.5); }
	}
}

void FAzrAnzuView::Beam(Sim& Sim, double Dt)
{
	L.Beam.K = L.Beam.Charge = 0; L.Lights.Reset(); StingrayDirector& S = *Sim.s2; const auto& B = STINGRAY().beam;
	if (!Shot.bOn)      // 充能：出口的光球和它照在機身上的光。位置就是等一下射出來的地方。開火前 0.2 秒縮小熄掉再爆開：皇牌空戰 X 155.40、Zero 399.73（導演 1/1 12:09 要照別款遊戲做）
	{
		if (Charge <= 0 || !L.bShow || S.sinking) return; auto& Q = L.Beam; Q.Charge = Charge * FMath::SmoothStep(.04, .22, S.beam.dur - S.beam.t); Q.From = U(S.beam.origin); Q.Dir = U(S.beam.dir).GetSafeNormal(UE_SMALL_NUMBER, FVector::ForwardVector); Q.Radius = B.radius; L.Lights.Add({Q.From, 2.5e6 * Q.Charge * Q.Charge, 4000}); return;
	}
	{ Vector3 O = W(Shot.From); const Vector3 Way = W(Shot.Dir); S.beamShift(O, Way); Shot.From = U(O); }      // 射出後方向固定，起點跟著機體平移
	const double K = Shot.EndAt < 0 ? 1 : FMath::Max(0.0, 1 - (Sim.time - Shot.EndAt) / B.fadeSec), Age = Sim.time - Shot.FireAt; if (K <= 0) { Shot.bOn = false; return; }
	auto& Q = L.Beam; Q.From = Shot.From; Q.Dir = Shot.Dir.GetSafeNormal(); Q.K = K; Q.Radius = B.radius; Q.Length = B.range; Q.Age = Age; Q.Sea = 0;
	if (AAzrWeatherDirector* Dir = AAzrWeatherDirector::Find(Body->GetWorld())) Dir->CloudBeam(Q.From * 100, Q.Dir, B.range, K);      // 把雲打穿、往兩側震開；洞在光束收掉以後慢慢合
	// 打到海面【提案，網頁版沒有】：一團藍白光，海水炸成一根根水柱。沒有這個的話，光束看起來是憑空停在半路。光束每秒往旁邊掃約 280 公尺，水柱就沿著掃過的地方排開
	if (const double T = Q.Dir.Z < -.02 ? Q.From.Z / -Q.Dir.Z : B.range; T < B.range * .97 && Boom.IsValid())
	{
		FX& X = Boom->Sim; const FVector O = Q.From + Q.Dir * T; const bool bSea = X.ground(O.X, O.Y) <= .5; if (bSea) Q.Sea = T; const double Fade = FMath::Clamp(1.5 * K - .4, 0., 1.);
		if (bSea && Fade > 0 && Dt > 0 && Age > .2)
		{
			// 一根一根往上噴的水柱：每次在被打到的那一片隨便挑個地方，整根一起往上衝、往外倒，再照重力落回海面。每根的明暗、高矮都不一樣，疊起來才看得出是水花，不是一團白煙（12-31 查證退過）
			const TArray<double> Hit = [] { TArray<FString> W; CVarSeaHit->GetString().ParseIntoArray(W, TEXT(",")); TArray<double> V; for (const FString& T1 : W) V.Add(FCString::Atod(*T1)); while (V.Num() < 8) V.Add(1); return V; }();
			for (SeaAcc += Dt * Hit[0] * Fade; SeaAcc >= 1; SeaAcc -= 1)
			{
				const double A = R(0, 2 * UE_DOUBLE_PI), Big = R(.35, 1) * R(.7, 1), C = R(Hit[7], .98), Out = R(10, 45); const FVector Dn(FMath::Cos(A), FMath::Sin(A), 0), At = O + Dn * (150 * FMath::Sqrt(R01())); const int32 Num = FMath::Clamp(int32(Hit[1] * (.4 + .6 * Big)), 1, 80);
				for (int32 I = 0; I < Num; I++)
				{
					const double H = (I + R01()) / Num, Q1 = C * R(.93, 1.04), Side = .7 * Hit[3] * (1.2 - H), Sz = FMath::Pow(R01(), 1.6), Thin = (1.15 - .75 * H) * (.45 + .55 * Sz);      // H＝在這一根的多高：越上面越細、越淡。Sz＝這一團多大：大小差到五倍、小的淡，不然收細時看起來是一堆一樣大的小白球（12-31 查證）
					X.Emit(azrw::fx::Smoke, P(At + FVector(R(-Side, Side), R(-Side, Side), 14 + 20 * H)), P(Dn * (Out * (.3 + H)) + FVector(R(-16, 16), R(-16, 16), Big * Hit[2] * (.12 + .88 * H) * R(.8, 1.1))), R(.45, 1.15) * Hit[4] * (.6 + .4 * Big), Hit[3] * FMath::Lerp(.16, .75, Sz), Hit[3] * FMath::Lerp(.8, 2.4, Sz) * (1.25 - .4 * H), Q1 * .97, Q1, Q1 * 1.03, Hit[5] * R(.6, 1.1) * Thin, .15, -11);
				}
				// 水柱腳下貼著海散開的薄霧：很淡、快慢不一，不要繞成整齊的一圈（以前會在底邊排出一格一格的小齒）
				for (int32 I = 0; I < int32(Hit[6]); I++) { const double To = R(0, 2 * UE_DOUBLE_PI), V = R(8, 95); const FVector Db(FMath::Cos(To), FMath::Sin(To), 0); X.Emit(azrw::fx::Smoke, P(At + Db * R(10, 120) + FVector(0, 0, R(25, 60))), P(Db * V), R(2.2, 4), R(60, 110), R(130, 230), .80, .85, .90, R(.07, .15), .5, 0); }
				for (int32 I = 0; I < 3; I++) X.Emit(azrw::fx::Smoke, P(O + Dn * R(0, 110) + FVector(0, 0, 30)), P(FVector(0, 0, 40)), R(.25, .5), 160, 260, .8, 1.5, 2.2, .35 * Fade, .5, 0);      // 根部被光束照成藍白色
			}
		}
	}
	// 光：照整根發光圓柱算，一開砲整根就亮。一盞照 ANZU 的是砲口那段；一盞照玩家，放在玩家旁邊，方向和強弱等於整根積分（BeamPart）
	//   亮度跟著看得到的粗細走：三條式子同 AzrShock.ush 的 AzrSk_Thin、AzrSk_Grow、AzrSk_Gone，那邊改這邊要跟著改
	const double Past = B.fadeSec * (1 - K), Thin = .05 + .95 * FMath::Pow(1 - FMath::Clamp(Past / 1.15, 0.0, 1.0), 2.2), U1 = FMath::Max(Age, 0.0) / .25, Grow = FMath::Lerp(.3, 1.0, FMath::SmoothStep(0.0, .12, Age)) + FMath::Pow(FMath::Max(U1, 1e-4) * FMath::Exp(1 - U1), 3.0), Gone = 1 - FMath::SmoothStep(.9, 1.9, Past);
	const double Lum = kBeamGlow * Thin * FMath::Max(Grow, 1.0) * Gone, End = Q.Sea > 0 ? FMath::Min(B.range, Q.Sea) : B.range; if (Lum <= 0) return;
	const double Fat = FMath::CeilToDouble(B.radius * .5 * Thin * Grow / 5) * 5;      // 半徑給一半：引擎對貼近的粗光源會算太亮（離中心 100 公尺多三成），一半時和真的圓柱差 5% 以內。5 公尺一階，不用每格重建燈【提案】
	const auto Add = [&](double Mid, double Len, double Candela, double Range) { L.Lights.Add({Q.From + Q.Dir * Mid, Candela, Range, Q.Dir, Len, Fat}); };
	Add(kBeamPart * .5756, kBeamPart, Lum * kBeamPart * (UE_DOUBLE_PI / 4), 1500);      // 砲口是圓弧，平均 π/4 粗、重心在 .5756。只照 1.5 公里：再遠的是玩家那盞在算
	if (!Sim.player) return;
	const FVector Me = U(Sim.player->pos()) - Q.From; const double T = Me | Q.Dir, Off = (Me - Q.Dir * T).Size(), D = FMath::Clamp(Off, B.radius, 2500.0), In = FMath::Min(1.0, Off / B.radius);      // In：飛進光束裡面，照度停在表面那麼亮，不會衝到無限大
	if (const FBeamPart Z = BeamPart(0, End, T, D); (Me - Q.Dir * FMath::Clamp(T, 0.0, End)).Size() < 6000) Add(Z.Mid, Z.Len, Lum * In * Z.Len * Z.Gain, 8000);
}

/** 現形、隱形：照 Sim 的隱形狀態，一片片打開或關上。登場演出從第 azr.AnzuRevealAt 秒開始、掃 azr.AnzuRevealSec 秒；打鬥中快一點。能不能鎖定、打不打得到照舊由 Sim 決定，這裡只管畫面 */
void FAzrAnzuView::Unveil(Sim& Sim, double Dt)
{
	StingrayDirector& S = *Sim.s2; const double Part = S.cloaked ? S.partialReveal() : 1, Want = S.sinking ? 1 : Part; const bool bCine = Sim.cine() && Sim.cine()->name == "anzu", bWait = bCine && Sim.time - Sim.cine()->t0 < CVarRevealAt->GetFloat();
	if (Open < 0) Open = Want; if (bWait) Open = 0; const double Step = Dt / FMath::Max(.1, double(bCine ? CVarRevealSec->GetFloat() : S.cloaked && Sweep < .5 && Want < Open ? 5. : 1.5)), Was = Open; if (!bWait) Open += FMath::Clamp(Want - Open, -Step, Step);
	const double To = S.cloaked && (Part > 0 || Sweep < .5) ? 0 : 1;      // 被打中露出的那幾片收掉時，照原本的順序一片片收，不要中途改成從頭掃到尾（那會一次全不見）
	 if (Open < .001 || Open > .999) Sweep = To; else Sweep += FMath::Clamp(To - Sweep, -Dt / .6, Dt / .6);
	const double Fast = FMath::Abs(Open - Was) > 1e-5 ? 1 : 0; Rush += (Fast - Rush) * FMath::Min(1.0, Dt / (Fast > 0 ? .08 : .45)); L.Open = Open; L.Sweep = Sweep; L.Rush = Rush;
	const double E = Sim.time - S.reviveFxT; L.Heal = S.reviveFxT < 0 || E < 0 || E > 10.5 || S.sinking ? -1 : FMath::SmoothStep(.4, 9.2, E);
}

/** CIWS 雷射。遠看至少有幾個畫素粗，不會斷成虛線；開火 .1 秒內變粗變亮，打完 .3 秒內變細收掉；砲口一顆亮點，打中的地方一小撮火星 */
void FAzrAnzuView::Lasers(Sim& Sim, double Dt, const FVector& EyeM)
{
	StingrayDirector& S = *Sim.s2; const double T = Sim.time; FX& X = Boom->Sim; L.Lasers.Reset();
	// 粗細【提案】：離鏡頭最近的地方多遠就多粗，遠近看起來差不多；上下限照砲口的距離訂。另一頭在 9 公里外，不拿來算，不然朝自己射來的那道會粗到把鏡頭包住
	const auto Wide = [&EyeM](const FVector& A, const FVector& B) { const double M = FVector::Dist(EyeM, A); return FMath::Max(2.6, FMath::Clamp(FVector::Dist(EyeM, FMath::ClosestPointOnSegment(EyeM, A, B)) * .038, M * .0070, M * .0140)); };
	for (FAnzuLook::FLaser& Z : Shots) Z.K -= Dt / .3; Shots.RemoveAll([](const FAnzuLook::FLaser& Z) { return Z.K <= 0; });
	// 砲口亮點：往鏡頭挪一點才不會埋在機身裡，橫著放，著色器畫成一團圓的光；大小跟距離走，遠近看起來一樣大【提案】
	const auto Flare = [this, &EyeM](const FVector& A, double K, double Seed)
	{
		const double Far = FVector::Dist(EyeM, A), Fr = FMath::Clamp(Far * .034, 5.0, 60.0) * (.5 + .5 * FMath::Min(1.0, K)); const FVector Ey = (EyeM - A).GetSafeNormal(), Sd = FVector::CrossProduct(Ey, FVector::UpVector).GetSafeNormal(), M = A + Ey * FMath::Min(14.0, Far * .2);
		if (!Sd.IsNearlyZero()) L.Lasers.Add({M - Sd * Fr, M + Sd * Fr, K, Fr, Seed, true});
	};
	TMap<const void*, FBeamOn> Now;
	for (const auto& Z : S.lasers)
	{
		if (Z->until <= T) continue; const FVector A = U(Z->s), B = U(Z->e); const void* Id = Z.get(); const double Seed = double(GetTypeHash(Id) % 997) * .01, Fl = .85 + .15 * FMath::Sin(T * 71 + Seed * 40), Wr = Wide(A, B);
		const FBeamOn* Was = Live.Find(Id); const double Born = Was ? Was->Born : T - FMath::Min(Dt, .03), On = FMath::Clamp((T - Born) / .1, .2, 1.0); L.Lasers.Add({A, B, Fl * On, Wr * (.4 + .6 * On), Seed}); Now.Add(Id, {{Rot.UnrotateVector(A - Pos), B - A, Fl, Wr, Seed}, Born});      // 記機體座標和方向：熄掉的那 0.3 秒根部要跟著機身走
		Flare(A, Fl * On, Seed);
		if (Z->hit && T - Hits.FindRef(Id) > .06) { Hits.Add(Id, T); X.Sparks(P(B), 5, 70, .5, .3); X.Emit(azrw::fx::Fire, P(B), P(Rnd(6, -4, 6)), .12, 9, 16, .8, .9, 1, .9, 0); }
	}
	for (const auto& Z : Live) if (!Now.Contains(Z.Key)) Shots.Add(Z.Value.Beam); Live = MoveTemp(Now);      // 上一格還在、這一格沒了＝剛打完
	for (const FAnzuLook::FLaser& Z : Shots) { FAnzuLook::FLaser Q = Z; Q.From = At(Z.From); Q.To = Q.From + Z.To; Q.R *= .4 + .6 * Q.K; Q.K *= Q.K; L.Lasers.Add(Q); Flare(Q.From, Q.K, Q.Seed); }
	if (Hits.Num() > 64) Hits.Reset();
}

void FAzrAnzuView::Throw()
{
	if (Bits.Num() >= 1800) Bits.RemoveAt(0); FBit B; const FVector Lc(-R(-55, 50) * SZ, R(-180, 180) * SZ, R(0, 6) * SZ); B.P = At(Lc); B.S = FMath::Min(30.0, FMath::Pow(1 - R01() * .999, -1 / 1.7)); const double Big = FMath::Min(1.0, B.S / 15);      // 小的多、大的少
	B.V = Rnd(30, 5, 30) * (1 - .6 * Big) + Vel * .25; B.K = R01() < .12 ? 7 : FMath::RandHelper(7); B.Scale = FVector(R(.6, 1.4), R(.6, 1.4), R(.7, 1.3)); const double C = R01(), Grey = R(.06, .13), H = R(.7, 1);
	B.Colour = C < .6 ? FVector3f(Grey, Grey, Grey) : C < .9 ? FVector3f(R(.16, .24), R(.15, .22), R(.14, .2)) : FVector3f(.32 * H, .35 * H, .4 * H); B.R = FRotator(R(0, 360), R(0, 360), R(0, 360)); B.Spin = Rnd(172, -172, 172) * (1 - .7 * Big); B.Life = R(20, 30); Bits.Add(B);
}

void FAzrAnzuView::Spray(Sim& Sim, double Dt, double Since)
{
	const bool bWeb = CVarWater->GetInt() == 0; StingrayDirector& S = *Sim.s2; if (S.sprayT < 0 || (Since >= 0 && Since >= BURN_SEC)) return;
	const double Wet = Sim.time - S.sprayT, Front = FMath::Min(1.0, Wet / 2.8), K = FMath::Min(1.0, Wet / 6), F = Since < 0 ? 1 : .5 * FMath::Max(0.0, 1 - Since / BURN_SEC), Top = 50 + 350 * FMath::Max(K, Since >= 0 ? 1.0 : 0.0), Deg = UE_DOUBLE_PI / 180;
	const auto Wb = Since < 0 ? S.skimWobble() : std::nullopt; const double Sd = Wb ? FMath::Clamp(Wb->sideDown / (14 * Deg), -1.0, 1.0) : 0, Nd = Wb ? FMath::Clamp(Wb->noseDown / (6 * Deg), -1.0, 1.0) : 0, Nose = STINGRAY_NOSE()[2];
	if (!bWeb)      // 貼海滑行：機身兩側像船頭切開水，一片片往外翻，機尾拖一道往後上方噴的水；水不從機身正上方冒，機身一直看得到【提案】
	{
		const double Fast = FMath::Clamp(FVector2D(Vel).Size() / 110, 0.0, 1.0) * (Since < 0 ? 1 : 0); const FVector Fd = FVector(Rot.GetAxisX().X, Rot.GetAxisX().Y, 0).GetSafeNormal(), Rd(-Fd.Y, Fd.X, 0);
		for (int32 I = 0, N = FMath::FloorToInt(1200 * Fast * Dt + R01()); I < N; I++)
		{
			const bool bTail = R01() < .34; const double Deep = bTail ? Front * R(120, 150) * SZ : Front * 140 * SZ * FMath::Sqrt(R01()), Wd = FMath::Min(1.0, Deep / (82 * SZ)), Sg = R01() < .5 + .42 * Sd ? 1 : -1, Edge = (26 + 164 * Wd) * SZ, Side = bTail ? R(-.85, .85) * Edge : Sg * Edge * R(.90, 1.06);
			const FVector O(Pos.X - Fd.X * (Nose + Deep) + Rd.X * Side, Pos.Y - Fd.Y * (Nose + Deep) + Rd.Y * Side, 1); const double Lump = .55 + .9 * FMath::Abs(FMath::PerlinNoise2D(FVector2D(Side / 34 + (Sg > 0 ? 7 : 0), Sim.time * 1.9 + Deep / 60))) * 1.6, Q = FMath::Pow(R01(), .7), Hi = (bTail ? 46 : 38 * FMath::Max(.4, 1 + .7 * Sd * Sg)) * Lump * (.35 + .65 * K) * Q;
			Water(Boom->Sim, O, Rd * (Sg * (bTail ? R(0, 8) : 42 * Q * (.5 + .5 * Fast))) + Vel * (bTail ? .18 : .42) + Rnd(2, 0, 2) + FVector(0, 0, Hi), 1.7 * (2 * Hi / 26) + 1.4, R(9, 15), R(30, 56), R(.66, .96) * (.78 + .2 * Q), .36, 1.5, .05, -26);
		}
		for (int32 I = 0, N = FMath::FloorToInt((150 * Fast + (Since >= 0 ? 60 * F : 0)) * Dt + R01()); I < N; I++)      // 細霧：只留在機尾後面
			Haze(Boom->Sim, FVector(Pos.X, Pos.Y, 2) - Fd * (Nose + 150 * SZ * R(.95, 1.5)) + Rd * (R(-1, 1) * 170 * SZ), Vel * .1);
		return;
	}
	for (int32 I = 0, N = FMath::Min(500, FMath::FloorToInt((400 + 2600 * K) * F * Dt + R01())); I < N; I++)
	{
		const double Deep = Front * 145 * SZ * FMath::Sqrt(R01()) * (R01() < .35 * FMath::Max(0.0, Nd) ? .3 : 1), Wide = FMath::Min(1.0, Deep / (82 * SZ)), Sg = R01() < .5 + .42 * Sd ? 1 : -1; const FVector Gd = Rot.RotateVector(FVector(-(Nose + Deep), Sg * R01() * (26 + 164 * Wide) * SZ, 0)), Out = FVector(Gd.X, Gd.Y, 0).GetSafeNormal();
		const double H = FMath::Max(16.0, Top * FMath::Max(.35, 1 + .9 * Sd * Sg) * FMath::Pow(R01(), 1.8)), T = 2.5 + 12.5 * FMath::Pow(FMath::Min(1.5, H / 400), .8), Sp = R(2, 10) * (.5 + K), C = R(.88, .98);
		Boom->Sim.Emit(azrw::fx::Smoke, {Pos.X + Gd.X, Pos.Y + Gd.Y, 1}, {Out.X * Sp + Vel.X * .2, Out.Y * Sp + Vel.Y * .2, 4 * H / T}, T * 1.05, 8 + 10 * K, 30 + 70 * K, C * .96, C * .99, C * 1.03, .85, .02, -8 * H / (T * T));
	}
}

bool FAzrAnzuView::OwnsBlast(const SimEvent& E, const Sim& Sim) const { return CVarWater->GetInt() != 0 && Sim.s2 && E.owner == Sim.s2->hull; }

/** 擊落以後：引擎和產生器連環爆、拖大煙、掉碎片、燒黑；撞下去再燒 15 秒 */
void FAzrAnzuView::Sinking(Sim& Sim, double Dt)
{
	StingrayDirector& S = *Sim.s2; FX& X = Boom->Sim; TArray<const BossPart*> Hots; for (const BossPart* B : S.parts) if (Hot(*B)) Hots.Add(B); const bool bLive = Pos.Z > 25 && S.seaT < 0;
	const auto Bang = [&X, &S](const azrw::fx::P3& O, double Size) { if (CVarWater->GetInt() != 0) { X.seaSpray = .08; X.sparkK = S.crashT >= 0 ? 0 : .12; } X.Explosion(O, Size); X.seaSpray = X.sparkK = 1; X.flashS *= CVarSeaFlash->GetFloat(); X.flashI *= CVarSeaFlash->GetFloat(); };      // 炸的是機身不是海面：海面爆炸自帶的那圈白霧疊幾十次會把機身整條蓋掉
	// 大爆炸【提案，和網頁版不同】：網頁版用廣域爆炸彈的一整顆火球，遠看像一顆黃色氣球。改成中間先一小團、旁邊九團在一秒內由裡往外接連炸，每團花 .3 秒長大，再往上湧一柱黑煙。Rad＝整團大約多寬（公尺）
	const auto Blast = [&](const FVector& O, double Rad)
	{
		Bang(P(O), Rad / 100 * .5); for (int32 I = 0; I < 9; I++) { const double Q = (I + 1) / 9.0; Later.Add({Sim.time + .07 + .85 * Q, O + Rnd(Rad * (.12 + .5 * Q), 0, Rad * .34 * Q), Rad / 100 * R(.5, .78) * (1 + .35 * FMath::Sin(Q * UE_DOUBLE_PI))}); }
		for (int32 I = 0; I < 16; I++) { const double C = R(.05, .11); X.Emit(azrw::fx::Smoke, P(O + Rnd(Rad * .35, 0, Rad * .25)), P(Rnd(7, 24, 62)), R(11, 18), Rad * R(.22, .34), Rad * R(.7, 1.1), C, C, C * 1.05, .82, .32, 2.5, R(.3, 1.4)); }
	};
	for (int32 I = Later.Num() - 1; I >= 0; I--) if (Later[I].At <= Sim.time) { Bang(P(Later[I].O), Later[I].Size); Later.RemoveAtSwap(I); }
	const auto Wing = [](double Q, double Up) { const double K = FMath::Abs(Q); return FVector(FMath::Lerp(-112.0, 90 - 215 * K, R01()), Q * 480, Up); };      // 機身上隨便一點：Q＝往翼尖幾成。機翼往後斜（照模型外形量的：翼尖在中心後面 128 公尺），網頁版用長方形的範圍，靠翼尖的會炸在前面的海上【提案】
	const auto Pick = [&] { return Hots[FMath::RandHelper(Hots.Num())]; };
	if ((SinkAcc += Dt) > 2.2 && Hots.Num() && bLive) { SinkAcc = 0; Bang(P(At(U(Pick()->local) + Rnd(3, 0, 4))), R(1.2, 3) * .8); }
	if ((TrailAcc += Dt) > .045 && bLive) { TrailAcc = 0; for (const BossPart* B : Hots) { const double C = R(.09, .14), A = R(38, 60), Slow = 1 - FMath::Clamp((Vel.Size() - 20) / 120, 0.0, 1.0); X.Emit(azrw::fx::Smoke, P(At(U(B->local) + Rnd(10 + 50 * Slow, 0, 6)) - Vel * (R01() * .08)), P(Rnd(6, -2, 7)), R(9, 15), A, R(130, 190), C, C, C * 1.05, .7, .6, 2); } }      // 位置打散：機身慢下來以後，固定從幾個引擎冒會排成一條條直紋
	for (BitAcc += Dt * (bLive ? 60 : 0); BitAcc >= 1; BitAcc--) Throw(); Char = FMath::Min(1.0, Char + Dt / 4);
	const double Since = S.crashT >= 0 ? Sim.time - S.crashT : -1;
	if (Since >= 0)
	{
		Char = 1 + FMath::Min(1.0, Since / (BURN_SEC + BURN_FADE * .5));
		if (Since < BURN_SEC)
		{
			const double Taper = 1 - FMath::Max(0.0, (Since - BURN_SEC + 6) / 6); BurnMp -= Dt; const auto Lift = [this](FVector O) { O.Z = FMath::Max3(O.Z, Pos.Z + 4, Land(O) + 6); return O; };
			if (!bBoomed && CVarWater->GetInt() != 0) { bBoomed = true; BurnMp = 5; Blast(Lift(Pos), 520);      // 解體的那一下一定是最大的：中間先炸，再沿著兩邊機翼一路炸到翼尖，整架冒火
				for (int32 I = 0; I < 22; I++) { const double Q = (I + R01()) / 22 * 2 - 1; const FVector O = Lift(At(Wing(Q, R(4, 12)))); Later.Add({Sim.time + .15 + 1.5 * FMath::Abs(Q) + R(0, .2), O, R(2.4, 4.2) * (1.15 - .4 * FMath::Abs(Q))}); }
				for (int32 I = 0; I < 90; I++) { const double Q = R(-1, 1), Hi = 1.2 - .7 * FMath::Abs(Q); const FVector O = Lift(At(Wing(Q, 6))); X.Emit(azrw::fx::Fire, P(O), P(Rnd(9, 40, 120) * Hi), R(1.6, 3.2), R(24, 44), R(80, 150) * Hi, 1, R(.55, .8), R(.15, .35), .95, .5, 0, .2 + 1.5 * FMath::Abs(Q) + R(0, .5)); }      // 跟著爆炸一路燒過去；全部同時亮會像一串燈泡
			}
			for (BurnAcc += Dt * 2.94 * Taper; BurnAcc >= 1; BurnAcc--)
			{
				const bool bHot = Hots.Num() && R01() < .45; const FVector O = Lift(At(bHot ? U(Pick()->local) + Rnd(7.5, 0, 5) : CVarWater->GetInt() != 0 ? Wing(R(-1, 1), R(2, 8)) : FVector(-R(-55, 45) * SZ, R(-210, 210) * SZ, R(2, 8)))); const double Kind = R01();
				if (Kind < .16 && BurnMp <= 0) { BurnMp = R(4, 8) * (1.4 - .6 * Taper) / 1.4; if (CVarWater->GetInt() == 0) X.Mpbm(P(O), R(150, 457) * (.55 + .45 * Taper) * 1.04); else Blast(O, R(240, 400) * (.55 + .45 * Taper)); }
				else if (Kind < .4) for (int32 Q = 0, N = 4 + FMath::RandHelper(3); Q < N; Q++) Bang(P(O + Rnd(30, 0, 15)), R(1.5, 3.2) * 1.04);
				else if (Kind < .55)
				{
					for (int32 Q = 0; Q < 16; Q++) { const FVector Gp = O + Rnd(12.5, 0, 0); const double Lf = R(1.4, 2.6), A = R(17.6, 32), Z = R(48, 88), Gn = R(.55, .8), Bl = R(.15, .35); X.Emit(azrw::fx::Fire, P(Gp), P(Rnd(6, 32, 76)), Lf, A, Z, 1, Gn, Bl, .95, .6); if (Q % 3 == 0) { const double C = R(.08, .16), Ls = R(6, 10); X.Emit(azrw::fx::Smoke, P(Gp), P(Rnd(8, 35, 80)), Ls, 40, 170, C, C, C * 1.05, .8, .5, 4); } }
					Bang(P(O), R(3, 5) * 1.04);
				}
				else Bang(P(O), R(2.5, bHot ? 6.5 : 5.5) * 1.04);
			}
			if ((BurnSmoke += Dt) > .08)
			{
				BurnSmoke = 0; for (int32 I = 0; I < 3; I++) { const FVector O = Lift(At(CVarWater->GetInt() != 0 ? Wing(R(-1, 1), R(4, 12)) : FVector(-R(-100, 80) * SZ, R(-380, 380) * SZ, R(4, 12)))); const double C = R(.06, .14); X.Emit(azrw::fx::Smoke, P(O), P(Rnd(5, 10, 22)), 16, 34, 200, C, C, C * 1.05, .8 * Taper + .1, .6, 2); if (R01() < .7 * Taper) X.Emit(azrw::fx::Fire, P(O), P(Rnd(3, 4, 12)), .6, R(12, 26), R(20, 40), 1, .5, .12, .6, 1); }
			}
			BitAcc += Dt * 24 * Taper;
		}
	}
	// 逐格爆炸圖的前四格是一整顆白球，幾顆疊起來像雪人：從第四格開始放（AzrFxCore 的 grow），加亮的火球改暖色；燒成煙以前回到原色，不然煙會發綠【提案】
	if (CVarWater->GetInt() != 0)
	{
		for (const int32 K : {int32(azrw::fx::ExA), int32(azrw::fx::ExB), int32(azrw::fx::ExBig)}) for (azrw::fx::Puff& Q : X.pool[K]) { Q.b = float(FMath::Lerp(.7, 1.0, FMath::Clamp((.84 - Q.life / Q.maxLife) / .18, 0.0, 1.0))); }
		for (azrw::fx::Puff& Q : X.pool[azrw::fx::FireBall]) { Q.g = .72f; Q.b = .34f; }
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
	bool bShown = S.revealed || S.stage == "reveal" || S.stage == "search" || S.sinking; const double Since = S.crashT >= 0 ? T - S.crashT : -1, Gone = Since > BURN_SEC ? FMath::Min(1.0, (Since - BURN_SEC) / BURN_FADE) : 0; if (Gone >= 1) bShown = false;
	L.bShow = bShown; L.Body = FTransform(Rot, Pos); L.Show = 1 - Gone; L.Time = T; const double Far = FVector::Dist(EyeM, Pos);
	L.Cloak = S.sinking || S.stage == "end" || S.stage == "intro" ? 0 : (1 - FMath::Clamp((Far - 3000) / 4000, 0.0, 1.0));      // 3 公里（約 9,800 ft）內全強，7 公里外沒有
	for (int32 I = 0; I < N && size_t(I + 1) < S.parts.size(); I++) { const BossPart& B = *S.parts[size_t(I + 1)]; L.Seen[I] = B.alive || Engine(B) || L.Heal > .45 + .5 * FMath::Frac(I * .618); }      // 修復時掉了的零件一個個長回來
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
		if (bNear) Trail(Sim, Dt); if (S.sinking) Sinking(Sim, Dt); if (S.sinking && CVarWater->GetInt() != 0) { Boom->Sim.flashI = FMath::Min(Boom->Sim.flashI, FMath::Min(FMath::Lerp(1.0e4, 2.5e5, FMath::Clamp((Pos.Z - 200) / 500, 0.0, 1.0)), .15 * FMath::Square(FMath::Max(30.0, Boom->Sim.flashP.z)))); Boom->Sim.flashS = FMath::Min3(Boom->Sim.flashS, .003, 6.7e-8 * FMath::Square(FMath::Max(30.0, Boom->Sim.flashP.z))); /* 海面的光是照雲那盞給的（AzrCloudNuke 的 SeaRgb），離海越近越亮，照高度平方收 */ } Boom->Sim.grow = S.sinking && CVarWater->GetInt() != 0 ? .3 : 0; Boom->Sim.sparkK = S.sinking && CVarWater->GetInt() != 0 ? (S.crashT >= 0 ? 0 : .12) : 1; Spots(Sim, Dt); Engines(Sim, Dt); Beam(Sim, Dt);
		for (int32 I = Bits.Num() - 1; I >= 0; I--)
		{
			FBit& B = Bits[I]; if ((B.T += Dt) >= B.Life) { Bits.RemoveAt(I); continue; } const double K = FMath::Exp(-1.2 * Dt); B.V.X *= K; B.V.Y *= K; B.V.Z = B.V.Z * K + (-5 - B.S * .5) * (1 - K); B.P += B.V * Dt; B.R += FRotator(B.Spin.X, B.Spin.Z, B.Spin.Y) * Dt;
		}
		L.Bits.Reset(); for (const FBit& B : Bits) L.Bits.Add({B.K, FTransform(B.R.Quaternion(), B.P, B.Scale * (B.S * FMath::Min(1.0, (B.Life - B.T) / 2))), B.Colour});
		Unveil(Sim, Dt); Lasers(Sim, Dt, EyeM);
	}
	L.State = FVector4(S.pristine ? 0 : 1 - S.hpFrac(), Char, Glow, Charge); Body->Draw(L, White); LastTime = T;
}
