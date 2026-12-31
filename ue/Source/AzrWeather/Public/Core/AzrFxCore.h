// 爆炸、煙、火星、碎片、震波：網頁版 src/render/Effects.ts 整組照搬（粒子池、explosion、damageSmoke、sparks、殘骸拖煙、shockWaves）。純 C++，單位公尺、秒，x 北、y 東、z 上
//   畫法在 AzrBoom.cpp／AzrBoomFx.ush。刻意不同的地方列在 ue/docs/boom.md
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <vector>

namespace azrw::fx
{
struct P3 { double x = 0, y = 0, z = 0; };
inline P3 operator+(P3 a, P3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline P3 operator-(P3 a, P3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline P3 operator*(P3 a, double k) { return {a.x * k, a.y * k, a.z * k}; }
inline double Len(P3 a) { return std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
inline double Clamp01(double x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
inline double FadeIn(double x) { const double k = Clamp01(x); return k * k * (3 - 2 * k); }      // particleOrder.ts fadeIn

/** 建築的煙和粉塵（網頁 bldSmoke.ts，導演 12-18）：2 份淺灰 .70～.80、1 份中灰 .47～.55，帶一點暖色。A、B＝兩個 0～1 的亂數 */
inline P3 BldSmoke(double A, double B) { const double L = A < 2.0 / 3 ? .7 + .1 * B : .47 + .08 * B; return {std::min(1.0, L * 1.03), L, L * .96}; }

/** 粒子池。畫的先後照網頁 setOrder：煙 5 → 飄煙 5.2 → 小爆炸 5.3 → 主爆炸 5.4 → 貼地煙圈 5.5 → 火 6 → 雷射點著的火苗 6.1 → 火球 6.2 */
enum Kind : uint8_t { Smoke, Wisp, ExA, ExB, ExBig, Skirt, Fire, FireBall, Flame, KindCount };
struct PoolDef { int cap, frames; double loopFps, maxPx; bool add; };      // maxPx：畫面高 1080 時一顆最大幾點，再大就改成變淡（網頁 uMax）
inline const PoolDef& Def(int K) { static const PoolDef D[KindCount] = {{18000, 0, 0, 320, false}, {900, 64, 20, 1100, false}, {160, 25, 0, 1100, false}, {160, 25, 0, 1100, false}, {80, 25, 0, 1100, false}, {4000, 0, 0, 1100, false}, {3000, 0, 0, 400, true}, {120, 64, 0, 1100, true}, {260, 64, 30, 1100, true}}; return D[K]; }

struct Puff { P3 p, v, ax; float r0, g0, b0, a0, r, g, b, a = 0; double life, maxLife, s0, s1, size, drag, rise, rot, spin, cell; uint32_t serial; double pull = 0, grow = 0; };      // ax：飛彈尾煙的走向（單位向量），其他是 0；pull：水花沿速度拉長幾倍，其他是 0。grow：火球花幾秒從小長到原本的大小，跳過逐格圖開頭的純白球，0＝照網頁版
struct Spark { P3 p, v; double life, maxLife; P3 base{0, 0, 0}; };      // base：跟著哪個速度走，不受阻力（網頁版 sparksMoving）
struct Wave { P3 p; double t = 0, life = 1, size = 1, r0 = 0, rv = 0, amp = 1; bool follow = false, full = false; int tag = 0; };      // full：不是爆炸（音爆），強度不打對折。tag：圓心由外面每格搬（Hastur 的脈衝跟著它走）

class Sim
{
public:
	std::vector<Puff> pool[KindCount]; std::vector<Spark> sparks; std::vector<Wave> waves;
	double flashT = 1, flashS = 0; P3 flashP; double flashLife = .35;      // 照亮四周的閃光：強度 flashI × (1 − t)²；給雲的那盞一律 2.5e6 × S
	double flashI = 0, flashR = kFlashFar; static constexpr double kFlashFar = 4000;      // 照地面的強度和最遠照到幾公尺（SetFlash）
	std::function<double(double, double)> ground = [](double, double) { return 0.0; };      // 地面高度，海是 0
	P3 followP;      // 音爆的震波跟著飛機
	uint32_t seed = 1;
	/** 打在建築上的爆炸：Explosion 之前設 true、之後關掉。煙和塵土改成 BldSmoke 的灰，逐格動畫的顏色 r 帶旗標 3（AzrBoomFx.ush 把貼圖的黑煙段換成灰），火不變。soft＝整棟倒塌：煙再少兩成、淡四成 */
	bool bld = false, soft = false;
	// 曳光彈、飛彈尾焰、發光處：每一格由外面（Game/AzrCombat）整份重填，不在這裡推進
	struct Tracer { P3 head, tail; }; std::vector<Tracer> tracers;      // 網頁最多畫 600 發
	struct Jet { P3 tail, back; double rad = .12, len = 1; }; std::vector<Jet> jets;      // 飛彈火箭尾焰：尾端、往後的方向、彈體粗細、長短（每格 .85～1.15 抖動）
	struct Lamp { P3 p; float r = 1, g = 1, b = 1; double cd = 0, range = 0; bool ground = false; }; std::vector<Lamp> lamps;      // cd＝網頁的光強；ground＝也照地面、海、機身（只有最近兩枚飛彈），其餘只照雲；sea＝另外照海（曳光彈，不照機身和地面）

	struct Slug { P3 head, tail; }; std::vector<Slug> slugs;      // 電磁砲的光條
	struct Beam { P3 s, e; double power = 0, back = 0; }; std::vector<Beam> beams;      // 雷射：砲口、落點、強度；back＝看不到自機的視角往後補幾公尺
	struct Burst { P3 p; double t = 0, R = 1, rise = .05, seed = 0; }; std::vector<Burst> bursts;      // 廣域爆炸彈的大火球（網頁 fballs＋shells），t 是秒
	struct Burn { P3 p, n; double age = 0, size = 1, turn = 0, seed = 0; }; std::vector<Burn> burns;      // 雷射掃過地面的焦痕，貼在坡面上
	static constexpr double kBurstLife = 3.4; static constexpr int kBurnCap = 640;

	/** 網頁的火光貼著地面（離坡面約 1.5 m）、地形是平滑的，光斜著擦過去：地面亮度＝I × 1.5 ÷ d³，撞點附近一圈爆白、再遠就暗。
	 *  這裡的岩面凹凸，朝著火光的小面吃滿 I ÷ d²，整座山都亮。所以在地上爆炸時換成同樣大小的一圈：爆白半徑 D＝(I × 1.5 ÷ 16)^⅓，岩面朝光取 .4，強度＝16 D² ÷ .4，到 2.71 D（網頁暗到二十分之一）為止。
	 *  海面是平的、空中爆炸離地遠，兩邊本來就一樣，照網頁的 2.5e6 × S */
	void SetFlash(P3 pos, double S, bool Land)
	{
		flashP = pos; flashT = 0; flashLife = .35; flashS = S; flashI = 2.5e6 * S; flashR = kFlashFar; if (!Land) return;
		const double D = std::cbrt(flashI * 1.5 / 16); flashI = 16 * D * D / .4; flashR = 2.71 * D;
	}
	bool Any() const { for (const auto& p : pool) if (!p.empty()) return true; return !sparks.empty() || !waves.empty() || !debris.empty() || !fallers.empty() || !tracers.empty() || !jets.empty() || !slugs.empty() || !beams.empty() || !bursts.empty() || !burns.empty() || flashT < 1; }
	void Clear() { for (auto& p : pool) p.clear(); sparks.clear(); waves.clear(); debris.clear(); fallers.clear(); tracers.clear(); jets.clear(); lamps.clear(); slugs.clear(); beams.clear(); bursts.clear(); burns.clear(); flashT = 1; }

	/** 建築的煙和粉塵取色：顏色、比例照網頁（淺灰 2、中灰 1），但同一處一次冒 2 秒的同一種灰，每 6 秒兩段淺灰、一段中灰。網頁一顆一顆抽，幾十顆疊起來就平均成一片米色，看不出兩種灰（導演：「淺灰2 中灰1」「濃淡不一的灰煙」）。35 公尺、2 秒是【提案】 */
	double clock = 0;
	static double CellHash(double a, double b, double c, double d) { const double h = std::sin(std::floor(a / 35) * 127.1 + std::floor(b / 35) * 311.7 + std::floor(c / 35) * 74.7 + d * 183.3) * 43758.5453; return h - std::floor(h); }
	/** 開關（azr.S3SmokeSpread）：建築的煙用中性灰（紅綠藍一樣），不帶網頁的暖色 1.03／.96；導演要的是「淺灰2 中灰1」「灰煙」，暖色只由陽光來。tone：0 淺灰、1 中灰，外面指定這一團用哪一種；−1 照位置和時間挑 */
	bool neutral = false; int tone = -1;
	P3 Grey(P3 p)
	{
		const bool bMid = tone >= 0 ? tone == 1 : std::fmod(std::floor(clock / 2 + CellHash(p.x, p.y, p.z, 0) * 3), 3.0) < .5; const double B = R01(); if (!neutral) return BldSmoke(bMid ? 1 : 0, B);
		const double L = bMid ? .47 + .03 * B : .70 + .03 * B; return {L, L, L};      // 仍在網頁的範圍內；淺灰取暗的那一頭，.76 以上曬到太陽就變成白煙【提案】
	}
	double pull = 0;      // 接下來冒出來的水花沿速度拉長幾倍
	double grow = 0;      // 接下來炸的火球花幾秒長大（只有 ANZU 墜機用）【提案】
	P3 axis;      // 接下來冒出來的煙的走向
	void Emit(Kind K, P3 p, P3 v, double life, double s0, double s1, double r, double g, double b, double a, double drag = 1.5, double rise = 0, double delay = 0)
	{
		if (bld && K <= Skirt)
		{
			if (K >= ExA && K <= ExBig) r = 3;
			else { const P3 c = Grey(p); r = K == Wisp ? 3 + c.y : c.x; g = c.y; b = c.z; if (K == Wisp && soft) { if (R01() < .2) return; a *= .6; } }
		}
		const PoolDef& D = Def(K); Puff q; q.p = p; q.v = v; q.ax = axis; q.pull = pull; q.grow = (K >= ExA && K <= ExBig) || K == FireBall ? grow : 0; q.maxLife = life; q.life = life + delay; q.s0 = q.size = s0; q.s1 = s1; q.r0 = q.r = float(r); q.g0 = q.g = float(g); q.b0 = q.b = float(b); q.a0 = float(a); q.a = K == Fire && delay <= 0 ? float(a) : 0; q.drag = drag; q.rise = rise; q.serial = serial++;
		if (D.frames) { q.rot = K == Flame ? 0 : (R01() - .5) * .6; q.spin = D.loopFps > 0 ? R01() * D.frames : 0; q.cell = q.spin; }
		else { q.rot = R01() * 6.283185307; q.spin = (R01() - .5) * (D.add ? 2.4 : .5); q.cell = std::floor(R01() * 4); }
		auto& A = pool[K]; if (int(A.size()) < D.cap) { A.push_back(q); return; }
		size_t Best = 0; double BR = 1e9; for (int i = 0; i < 32; i++) { const size_t J = (cursor + i) % A.size(); const double T = A[J].life / std::max(1e-6, A[J].maxLife); if (T < BR) { BR = T; Best = J; } } cursor += 32; A[Best] = q;      // 池滿：蓋掉快淡完的那一顆
	}

	/** Effects.ts explosionBlue：震盪束產生器的藍白色大爆炸，size 不乘倍率 */
	void ExplosionBlue(P3 pos, double size)
	{
		const double S = std::max(.3, size), Bl = 2;
		Emit(Fire, pos, {}, .14, 90 * S, 160 * S, .8, .92, 1, 1, 0);
		Emit(FireBall, pos, {}, .7, 22 * S, 54 * S, 1, 1, Bl, 1, 2, 0);
		Emit(ExBig, pos, {0, 0, 1.5}, 3, 36 * S, 90 * S, 1, 1, Bl, 1, 1.2, .8);
		for (int i = 0, N = Round(3 + 3 * S); i < N; i++)
		{
			const P3 D = Dir(-.6, .8) * (R(12, 26) * S); const double Dl = R(.04, .4), L = R(1.8, 2.6), A = R(16, 22) * S, B = R(40, 60) * S;
			Emit(i % 2 ? ExA : ExB, pos + D, {D.x * .9, D.y * .9, D.z * .9 + 1}, L, A, B, 1, 1, Bl, 1, 1.4, 1, Dl);
			const double D2 = R(.02, .3), L2 = R(.5, .8), A2 = R(10, 16) * S, B2 = R(26, 40) * S; Emit(FireBall, pos + D * .6, {}, L2, A2, B2, 1, 1, Bl, 1, 2, 0, D2);
		}
		Sparks(pos, Round(80 + 50 * S), 180 + 100 * S, 1.8, .15);
	}

	double sparkK = 1;      // 爆炸噴幾成的火花（1＝網頁版）。一秒炸好幾次時調低，不然一直是一球球白點，像放煙火
	double seaSpray = 1;      // 海面爆炸帶多少水花、白霧（1＝網頁版）。在機身上炸、機身泡在海裡時調低

	/** Effects.ts explosion(pos, size)。size 已經乘過倍率（自機、撞地 × 3＝COMMON.boomAircraft） */
	void Explosion(P3 pos, double size)
	{
		const double S = std::max(.3, size), Gy = std::max(0.0, ground(pos.x, pos.y)), LifeK = .85 + .15 * std::min(2.0, S); const bool Gr = pos.z - Gy < 30, Sea = Gy <= .5;
		Emit(Fire, pos, {}, .09, 70 * S, 120 * S, 1, .95, .85, 1, 0);      // 閃光
		const P3 Base = Gr ? P3{pos.x, pos.y, Gy + 20 * S} : pos;
		Emit(FireBall, Base, {0, 0, Gr ? 4.0 : 0.0}, .55 * LifeK, 18 * S, 44 * S, 1, 1, 1, 1, 2, 0);
		Emit(ExBig, Base, {0, 0, Gr ? 6.0 : 1.5}, 2.6 * LifeK, (Gr ? 40 : 34) * S, (Gr ? 92 : 80) * S, 1, 1, 1, 1, 1.2, Gr ? 3 : .8);
		if (Gr) Emit(ExBig, {pos.x, pos.y, Gy + 30 * S}, {0, 0, 9 * S}, 2.8 * LifeK, 26 * S, 80 * S, 1, 1, 1, .9, .9, 3, R(.05, .1));      // 往上衝的第二團
		for (int i = 0, N = Round(2 + 2 * S); i < N; i++)
		{
			const P3 D = Dir(Gr ? .1 : -.6, .8) * (R(10, 22) * S);
			const double Dl = R(.04, .32), L = R(1.7, 2.4) * LifeK, A = R(14, 20) * S, B = R(38, 56) * S; Emit(i % 2 ? ExA : ExB, Base + D, {D.x * .9, D.y * .9, D.z * .9 + (Gr ? 5 : 1)}, L, A, B, 1, 1, 1, 1, 1.4, Gr ? 3 : .6, Dl);
		}
		if (!Gr && S >= .8) for (int i = 0, N = S >= 1.5 ? 2 : 1; i < N; i++) { Fall f; f.bld = bld; f.p = pos; f.v = {R(-14, 14), R(-14, 14), R(-4, 6)}; f.life = R(3.2, 4.4); f.S = S; fallers.push_back(f); }      // 往下掉的殘骸拖煙
		if (Gr) for (int i = 0, N = Round(5 + 4 * S); i < N; i++)      // 火熄了以後慢慢飄散的煙
		{
			const P3 D = Dir(-.3, 1) * (R(6, 24) * S); const double c = R(.16, .34), Dl = R(.5, 1.3), L = R(4.5, 8), A = R(28, 40) * S, B = R(64, 100) * S;
			Emit(Wisp, Base + D, {D.x * .5 + R(-1, 1), D.y * .5 + R(-1, 1), D.z * .4 + 3}, L, A, B, c, c * .97, c * .94, R(.4, .6), .8, 2.5, Dl);
		}
		Sparks(pos, Round((55 + 45 * S) * sparkK), 150 + 90 * S, 1.7, Gr ? .6 : .15);
		if (S >= .25) { Wave w; w.p = pos; w.size = S; w.life = (S >= .8 ? .55 : .45) + .12 * S; AddWave(w); }
		if (S >= .8) SetFlash(pos, S, Gr && !Sea);
		if (sparkK > 0) for (int i = 0; i < 8; i++) { const P3 V = Dir(-.3, 1) * (R(60, 140) * S); Emit(Fire, pos, V, R(.25, .6), 2.2 * S, .6, 1, .8, .45, 1, 1.2, -9.8); }
		if (Gr)
		{
			const double Wk = Sea ? seaSpray : 1; for (int i = 0, N = Round((10 + 8 * S) * Wk); i < N; i++)      // 塵土（海面：水花）貼地往外推
			{
				const double a = R01() * 6.283, sp = R(14, 30) * S, c = Sea ? R(.85, .95) : R(.36, .48), L = R(2.5, 4.5), B = R(30, 46) * S;
				Emit(Smoke, {pos.x, pos.y, Gy + R(1, 4)}, {std::cos(a) * sp, std::sin(a) * sp, R(1, 4)}, L, 8 * S, B, c, c * (Sea ? 1 : .88), c * (Sea ? 1.03 : .74), Sea ? .55 : .7, 1.6, .6);
			}
			for (int i = 0, N = Round((8 + 6 * S) * std::max(Wk, .5)); i < N; i++)      // 往上噴的土石／水柱
			{
				const double c = Sea ? .92 : R(.16, .26); const P3 P{pos.x + R(-3, 3) * S, pos.y + R(-3, 3) * S, Gy + 2}, V{R(-12, 12) * S, R(-12, 12) * S, R(25, 55) * S};
				const double L = R(1.6, 2.6), B = R(10, 16) * S; Emit(Smoke, P, V, L, 3 * S, B, c, c * .92, c * .85, .85, 1.4, -9.8);
			}
			for (int w = 0; w < 2; w++) for (int i = 0, N = Round((9 + 6 * S) * Wk); i < N; i++)      // 貼地一圈，蓋住爆炸看板被地面切出的直線
			{
				const double a = (i + R01()) / N * 6.283, r = R(6, 22) * S * (1 + w * .6), sp = R(5, 13) * S, A = R(18, 28) * S, B = R(55, 85) * S * (1 + w * .3), c = Sea ? R(.86, .95) : R(.34, .46), Dl = w * .45 + R(0, .12), Vz = R(.5, 2.5), L = R(2.6, 4);
				Emit(Skirt, {pos.x + std::cos(a) * r, pos.y + std::sin(a) * r, Gy + A * .3}, {std::cos(a) * sp, std::sin(a) * sp, Vz}, L, A, B, c, c * (Sea ? .99 : .9), c * (Sea ? 1.03 : .78), Sea ? R(.5, .65) : R(.55, .7), 1.3, .25, Dl);
			}
			if (Sea) for (int i = 0, N = Round((6 + 4 * S) * Wk); i < N; i++)      // 往外濺開、很快落下的水花
			{
				const double a = R01() * 6.283, sp = R(18, 36) * S, Vz = R(8, 16) * S, L = R(.9, 1.5), B = R(16, 24) * S; Emit(Skirt, {pos.x, pos.y, Gy + 3 * S}, {std::cos(a) * sp, std::sin(a) * sp, Vz}, L, 4 * S, B, .93, .96, 1, .7, 1.6, -9.8);
			}
			else for (int i = 0, N = Round(10 * S); i < N; i++)      // 往上竄的黑煙
			{
				const double c = R(.1, .2), Dl = R(.3, 1.2), L = R(6, 9), B = R(70, 110) * S; const P3 P{pos.x + R(-4, 4) * S, pos.y + R(-4, 4) * S, Gy + R(8, 20) * S}, V{R(-2, 2), R(-2, 2), R(12, 22) * S};
				Emit(Wisp, P, V, L, 26 * S, B, c, c, c, .7, .6, 2.5, Dl);
			}
		}
		if (!Gr) for (int i = 0, N = Round((size >= 1.5 ? 16 : size >= .8 ? 9 : 0) * std::min(1.0, sparkK)); i < N; i++)      // 碎片（拖著煙往外飛，火花調少時跟著少，不然會像蒲公英）
		{
			if (debris.size() >= 120) debris.erase(debris.begin());
			Bit d; d.bld = bld; d.p = pos; d.v = Dir(-.2, 1) * R(40, 110); d.life = R(2.2, 4.5); d.burn = R01() < .75; debris.push_back(d);
		}
	}
	/** 受損冒煙（損傷四成五以上淺煙、七成五以上濃黑煙帶火） */
	void DamageSmoke(P3 p, bool Heavy)
	{
		const double c = Heavy ? .12 : .4; Emit(Smoke, p, {R(-3, 3), R(-3, 3), R(-3, 3)}, Heavy ? 2.6 : 1.6, 3, Heavy ? 16 : 9, c, c, c, Heavy ? .7 : .4, 1, 3);
		if (Heavy && R01() < .4) Emit(Fire, p, {R(-4, 4), R(-4, 4), R(-4, 4)}, .25, 5, 2, 1, .55, .15, .9, 1);
	}
	/** 殘骸身上的火（GameView.ts:804） */
	void WreckFire(P3 p) { Emit(Fire, p, {R(-5, 5), R(-5, 5), R(-5, 5)}, .3, 9, 3, 1, .5, .12, .9, 1); }
	// ---- 兵裝（Effects.ts 的 spark、splash、missileTrail、flare、smokeColumn）
	/** 機砲打中的火花 */
	void HitSpark(P3 p) { for (int i = 0; i < 4; i++) { const P3 V{R(-40, 40), R(-40, 40), R(-40, 40)}; Emit(Fire, p, V, R(.12, .3), 2.5, .5, 1, .85, .4, 1, 3); } }
	/** 砲彈落海 */
	void Splash(P3 p) { Emit(Smoke, p, {0, 0, 14}, .7, 3, 9, .9, .95, 1, .6, 2); }
	/** 飛彈尾煙：Prev → P 是這一步（1/60 秒）飛過的一段。發動機燒完後只剩很淡的一條 */
	void MissileTrail(P3 Prev, P3 P, bool bBurning)
	{
		const P3 D = P - Prev; const double L = Len(D); if (L < 1e-3) return;
		axis = D * (1 / L);
		const P3 Tail = P - D * (2.8 / L); const int N = std::clamp(Round(L / 3.2), 2, 24);
		for (int i = 0; i < N; i++)
		{
			const double t = (i + R01()) / N; const P3 Q = Prev + (Tail - Prev) * t, V{R(-2, 2), R(-2, 2), R(-2, 2)};
			if (!bBurning) { Emit(Smoke, Q, V, R(2.5, 3.5), 2.2, 10, .85, .85, .88, .25, 1, 1); continue; }
			const double Lf = R(7, 10), S1 = R(28, 40); Emit(Smoke, Q, V, Lf, 5.5, S1, .92, .92, .94, .8, .9, 1);
			if (i % 3 == 0) { const P3 W{R(-1, 1), R(-1, 1), R(-1, 1)}; Emit(Fire, Q, W, R(.12, .22), 3.2, 1.2, 1, .5, .16, .3, 0); }
		}
		axis = {};
	}
	/** 熱焰彈：每 1/60 秒一次 */
	void FlareGlow(P3 p) { const P3 V{R(-3, 3), R(-3, 3), R(-3, 3)}; Emit(Fire, p, V, .12, 16, 8, 1, .95, .75, 1, 0); if (R01() < .5) Emit(Smoke, p, {}, 1.4, 2, 8, .95, .95, .95, .35, 1, 2); }
	/** 倒下的標靶冒的煙柱，跟著風偏；K 1 → 0 收掉。bSoft＝會議中心用（網頁版 45.97，導演：濃度降 40%、數量減 20%，加入濃淡不一的灰煙） */
	void SmokeColumn(P3 p, double Size, double Dt, double K, bool bSoft = false)
	{
		windT += Dt * .05; const double We = 10 + 3 * std::sin(windT), Wn = -4 * std::cos(windT * .7), Nb = Dt * 14 * K * std::min(2.0, Size), N0 = Nb * (bSoft ? .56 : 1), Ng = bSoft ? Nb * .55 : 0;
		for (int i = 0, n = int(Ng) + (R01() < Ng - std::floor(Ng) ? 1 : 0); i < n; i++)
		{
			const double c = R(.2, .56); const P3 P{p.x + R(-3, 3) * Size, p.y + R(-3, 3) * Size, p.z + R(0, 3)}, V{Wn + R(-2, 2), We + R(-2, 2), R(7, 13) * (.7 + .3 * Size)};
			const double L = R(26, 34), S0 = 10 * Size * R(.8, 1.2), S1 = (110 + R(0, 50)) * Size; Emit(Smoke, P, V, L, S0, S1, c, c, c * 1.03, .72 * (.4 + .6 * K) * (.3 + .5 * CellHash(P.x, P.y, 0, std::floor(clock / 2))), .08, 1.6);      // 濃淡也是一團一團的，不是一顆一顆
		}
		const int N = int(N0) + (R01() < N0 - std::floor(N0) ? 1 : 0);
		for (int i = 0; i < N; i++)
		{
			const double c = R01() < .7 ? R(.04, .11) : R(.18, .3); const P3 P{p.x + R(-3, 3) * Size, p.y + R(-3, 3) * Size, p.z + R(0, 3)}, V{Wn + R(-2, 2), We + R(-2, 2), R(7, 13) * (.7 + .3 * Size)};
			const double L = R(26, 34), S1 = (110 + R(0, 50)) * Size; Emit(Smoke, P, V, L, 10 * Size, S1, c, c, c * 1.05, .72 * (.4 + .6 * K) * (bSoft ? .6 : 1), .08, 1.6);
		}
		if (R01() < Dt * 6 * K) { const P3 P{p.x + R(-2, 2) * Size, p.y + R(-2, 2) * Size, p.z}, V{R(-2, 2), R(-2, 2), R(4, 9)}; Emit(Fire, P, V, R(.4, .8), 4 * Size, 7 * Size, 1, .5, .15, .8, 1, 2); }
	}
	/** 電磁砲射出的瞬間：砲口藍白閃光＋垂直於射擊方向往外擴散的一圈（Effects.ts railShot） */
	void RailShot(P3 p, P3 d)
	{
		Wave w; w.p = p; w.life = .4; w.size = 0; w.r0 = 1.5; w.rv = 26; w.amp = .6; w.full = true; AddWave(w); Emit(Fire, p, {}, .09, 9, 2, .75, .9, 1, 1, 0); Emit(Fire, p, d * 60, .14, 6, 3, .6, .85, 1, .9, 1); P3 u, v; Across(d, u, v);
		for (int i = 0; i < 18; i++)
		{
			const double a = i / 18.0 * 6.283185307; const P3 V = (u * std::cos(a) + v * std::sin(a)) * 38 + d * 25;
			Emit(Smoke, p, V, .55, 1.5, 6, .85, .93, 1, 1, 3.5); Emit(Fire, p, V * 1.1, .4, 1.8, 5, .5, .75, 1, .8, 3); if (i % 2 == 0) Emit(Fire, p, V * .8, .3, 1.4, 3.5, 1, .82, .45, .7, 3);
		}
	}
	/** 電磁砲彈沿途的電離尾跡和衝擊波環：每一步（1/60 秒）飛過的路，每 45 公尺一團 */
	void SlugTrail(P3 p, P3 v, double dt)
	{
		const double L = Len(v) * dt; if (L < 1e-3) return; const P3 d = v * (dt / L); const int k = std::clamp(Round(L / 45), 1, 8);
		for (int j = 0; j < k; j++)
		{
			const P3 q = p - d * (L * j / k), V{R(-1, 1), R(-1, 1), R(-1, 1)}; Emit(Smoke, q, V, R(.7, 1.1), 1.2, 5, .75, .88, 1, .66, 2);
			if (R01() < .35) { Emit(Smoke, q, {}, .45, 2, 16, .85, .93, 1, .48, 0); Emit(Fire, q, {}, .3, 3, 12, .45, .7, 1, .5, 0); }
		}
	}
	/** 廣域爆炸彈（Effects.ts mpbm）：白光 → 一整顆翻滾的大火球撐滿殺傷半徑 → 透明的球形衝擊波。Rad＝殺傷半徑 */
	void Mpbm(P3 p, double Rad)
	{
		const double Gy = std::max(0.0, ground(p.x, p.y)); const bool Gr = p.z - Gy < Rad * .5; const P3 c = Gr ? P3{p.x, p.y, std::max(p.z, Gy + Rad * .35)} : p;
		Emit(Fire, c, {}, .2, Rad * 2, Rad * 3.6, 1, .98, .94, 1, 0); Emit(Fire, c, {}, .3, Rad * 1.8, Rad * 2.4, 1, .82, .5, .35, 0); Emit(Fire, c, {}, .7, Rad * 1.6, Rad * 2, 1, .5, .18, .18, 0, 0, .15);
		if (bursts.size() >= 4) bursts.erase(bursts.begin()); Burst b; b.p = c; b.R = Rad; b.rise = Gr ? .09 : .05; b.seed = R(0, 8); bursts.push_back(b);
		for (int i = 0; i < 3; i++)      // 火球熄了以後只留一點灰褐色的熱煙
		{
			const P3 o = Dir(0, .8) * (Rad * R(.2, .5)); const double g = R(.55, .68), Dl = R(2.6, 3.4), Vz = R(4, 8), L = R(4, 6), A = Rad * R(1, 1.3), B = Rad * R(1.8, 2.2); Emit(Wisp, c + o, {0, 0, Vz}, L, A, B, g, g * .92, g * .82, R(.07, .11), .7, 1.2, Dl);
		}
		Sparks(c, 260, Rad * 1.7, 1, Gr ? .6 : .15);
		for (int i = 0; i < 10; i++) { if (debris.size() >= 120) debris.erase(debris.begin()); Bit d; d.p = c; d.v = Dir(-.3, 1) * (Rad * R(.5, .9)); d.life = R(1.2, 2); d.burn = R01() < .8; debris.push_back(d); }
		if (!Gr) for (int i = 0; i < 2; i++) { Fall f; f.p = c; f.v = {R(-.3, .3) * Rad, R(-.3, .3) * Rad, R(-6, 6)}; f.life = R(3, 4); f.S = 2; fallers.push_back(f); }
		while (waves.size() >= 7) waves.erase(waves.begin()); Wave w; w.p = c; w.size = 0; w.life = .9; w.r0 = Rad * .24; w.rv = Rad * .624; w.amp = 6.6; AddWave(w); w.t = -.05; w.life = 1.4; w.r0 = Rad * .16; w.rv = Rad * .44; w.amp = 3.6; AddWave(w);
		SetFlash(c, 24, Gr && Gy > .5); flashLife = .9;      // 網頁的光強 6e7 = 24 × 2.5e6
	}
	/** 雷射打在什麼上面 */
	enum Surf : uint8_t { None, Air, Ground, Sea };
	/** 戰術雷射每一步（1/60 秒）冒出來的東西（Effects.ts setBeams）。I＝第幾道（焦痕連成線用，最多 8 道） */
	void BeamStep(int I, const Beam& B, Surf On, double dt)
	{
		const double L = Len(B.e - B.s), pw = B.power; const P3 d = (B.e - B.s) * (1 / std::max(L, 1.0)), b = B.e; beamT += dt; I = std::clamp(I, 0, 7);
		if (pw > .1) { const P3 q = B.s + d * (B.back > 0 ? 12 : 0); Emit(Fire, q, {}, .08, 10 + 4 * std::sin(beamT * 41), 18, 1, .035, .018, .62 * pw, 0); Emit(Fire, q, {}, .055, 4, 7, 1, .24, .12, .9 * pw, 0); }
		Emit(Fire, B.s, {}, .05, 6 + 4 * pw, 3, 1, .45, .38, .95, 0); Emit(Fire, B.s + d * 3, {}, .04, 14 * pw, 6, 1, .315, .266, .5, 0);
		for (int j = 0, k = std::min(10, Round(L / 160)); j < k; j++) if (R01() < .7) { const P3 q = B.s + d * (R01() * L), V{R(-2, 2), R(-2, 2), R(-1, 2)}; const double Lf = R(.15, .35), S0 = R(1.5, 3.2) * pw; Emit(Fire, q, V, Lf, S0, .4, 1, .35, .3, .9, 1); }      // 沿光束漂動的小光點
		if (pw < .05) return;
		if (On == Air)
		{
			if (R01() < dt * 25) Sparks(b, 4, 90, .7, .2);
			if (R01() < dt * 14) { const P3 V{R(-3, 3), R(-3, 3), R(2, 6)}; Emit(Wisp, b, V, R(1.5, 2.5), 6, 18, .45, .42, .4, .75, 1, 2); }
		}
		else if (On == Ground)
		{
			Emit(Fire, b, {0, 0, 2}, .06, 9, 10, 1, .8, .55, 1, 0); if (R01() < dt * 30) Sparks(b, 3, 60, .9, .9);
			if (R01() < dt * 22) { const P3 q{b.x + R(-2, 2), b.y + R(-2, 2), b.z + 1.5}; const double Vz = R(.5, 1.4), Lf = R(.6, 1.1), A = R(5, 8), Z = R(7, 10); Emit(Flame, q, {0, 0, Vz}, Lf, A, Z, 1, 1, 1, .95, 1); }
			if (R01() < dt * 16) { const P3 V{R(-2, 2), R(-2, 2), R(14, 22)}; const double Lf = R(7, 10), Z = R(100, 140); Emit(Wisp, {b.x, b.y, b.z + 8}, V, Lf, 20, Z, .3, .29, .28, .85, .5, 4); }
			P3 &Lb = lastBurn[I], &Le = lastEmber[I]; const double Gap = Len(b - Lb), Since = beamT - lastBurnT[I];      // 光束掃得快時，上一點到這一點補滿，每 4 公尺一片
			if (Gap > 4 || Since > .2)
			{
				const int N = Gap > 400 || Since > .3 ? 1 : std::clamp(Round(Gap / 4), 1, 40); const P3 From = Lb;
				for (int j = 1; j <= N; j++)
				{
					const P3 q = N == 1 ? b : From + (b - From) * (double(j) / N); AddBurn(q, R(9, 13)); const P3 g = q - Le; if (g.x * g.x + g.y * g.y + g.z * g.z <= 196) continue;
					Le = q; const P3 e{q.x + R(-2, 2), q.y + R(-2, 2), q.z + 1.5}; const double Lf = R(.9, 1.6), A = R(4, 6), Z = R(5, 8); Emit(Flame, e, {0, 0, .5}, Lf, A, Z, 1, .9, .85, .85, 1);
					if (R01() < .5) { const P3 V{R(-1, 1), R(-1, 1), R(8, 13)}; const double Lg = R(6, 9), Zg = R(60, 85); Emit(Wisp, {q.x, q.y, q.z + 8}, V, Lg, 14, Zg, .36, .34, .32, .65, .5, 3); }
				}
				Lb = b; lastBurnT[I] = beamT;
			}
		}
		else if (On == Sea)
		{
			Emit(Fire, {b.x, b.y, .5}, {}, .08, 16, 22, 1, .8, .65, 1, 0);
			for (int j = 0; j < 2; j++) if (R01() < dt * 22) { const P3 q{b.x + R(-5, 5), b.y + R(-5, 5), 3}, V{R(-3, 3), R(-3, 3), R(24, 38)}; const double Lf = R(6, 8.5), Z = R(100, 140); Emit(Wisp, q, V, Lf, 18, Z, 1.95, 2, 2.08, .8, .5, 5); }      // 蒸氣柱
			if (R01() < dt * 20) { const P3 V{R(-10, 10), R(-10, 10), R(6, 14)}; Emit(Smoke, {b.x, b.y, .6}, V, R(.7, 1.2), 1.5, 5, .95, .97, 1, .75, 1.2, -9.8); }
		}
	}
	void AddBurn(P3 p, double Size)
	{
		Burn b; const double e = 3, gx = ground(p.x + e, p.y) - ground(p.x - e, p.y), gy = ground(p.x, p.y + e) - ground(p.x, p.y - e); b.n = P3{-gx, -gy, 2 * e}; b.n = b.n * (1 / Len(b.n));
		b.p = {p.x, p.y, std::max(p.z, ground(p.x, p.y))}; b.size = Size; b.turn = R01() * 6.283; b.seed = R01(); if (int(burns.size()) >= kBurnCap) burns.erase(burns.begin()); burns.push_back(b);
	}
	/** 火球現在的大小（公尺）、溫度、濃度，大閃光和衝擊波球殼的大小、亮度（Effects.ts updateFireballs、updateShells） */
	struct BurstNow { double r, heat, a, glowR, glowA, shellR, shellA; };
	static BurstNow At(const Burst& b)
	{
		const double s = b.t, g = s < .2 ? .25 + .65 * (1 - std::pow(1 - s / .2, 3)) : .9 + .05 * (1 - std::exp(-(s - .2) / .9)), gs = std::min(1.0, s / .7), u = std::min(1.0, s / .9);
		return {b.R * g * 1.3, s < .1 ? 1.5 : s < .9 ? 1.5 - .8 * (s - .1) / .8 : .7 - 1.2 * (s - .9) / 2.1, std::min(1.0, s / .04) * (s < 2.5 ? 1 : std::max(0.0, 1 - (s - 2.5) / .9)), b.R * (1.6 + gs), std::pow(1 - gs, 1.5) * 1.2, b.R * (.3 + .72 * (1 - std::pow(1 - u, 2.2))), std::min(1.0, u * 14) * std::pow(1 - u, 1.6) * .75};
	}
	static double BurnHeat(const Burn& b) { return std::pow(std::max(0.0, 1 - std::max(0.0, b.age - 3)), 1.55); }
	static double BurnChar(const Burn& b) { return b.age < 40 ? 1 : std::max(0.0, 1 - (b.age - 40) / 20); }
	void SparksMoving(P3 p, P3 Base, int N, double Speed, double Life) { const size_t a = sparks.size(); Sparks(p, N, Speed, Life, 0); for (size_t i = a; i < sparks.size(); i++) sparks[i].base = Base * .98; }
	void Sparks(P3 p, int N, double Speed, double Life, double Up) { for (int i = 0; i < N; i++) { const Spark s{p, Dir(-1 + Up, 1 + Up) * (Speed * R(.35, 1)), 0, Life * R(.5, 1.1)}; Spark q = s; q.life = q.maxLife; if (sparks.size() < 700) sparks.push_back(q); else sparks[size_t(R01() * 699.99)] = q; } }
	void AddWave(const Wave& w) { if (waves.size() >= 8) waves.erase(waves.begin()); waves.push_back(w); }
	/** 音爆的空氣扭曲：起始半徑 3S、每秒 47.5S、2.55 秒、強度 1.5，圓心跟著飛機 */
	void BoomWave(P3 p, double S) { Wave w; w.p = p; w.life = 2.55; w.size = 0; w.r0 = 3 * S; w.rv = 47.5 * S; w.amp = 1.5; w.follow = w.full = true; followP = p; AddWave(w); }

	void Step(double dt)
	{
		if (dt <= 0) return;
		clock += dt; StepDebris(dt); StepFallers(dt);
		for (int K = 0; K < KindCount; K++) StepPool(Kind(K), dt);
		for (size_t i = 0; i < sparks.size();)
		{
			Spark& s = sparks[i]; s.life -= dt; if (s.life <= 0) { s = sparks.back(); sparks.pop_back(); continue; }
			const double k = std::exp(-1.1 * dt); s.v = {s.v.x * k, s.v.y * k, s.v.z * k - 9.8 * dt}; s.p = s.p + (s.v + s.base) * dt; i++;
		}
		for (size_t i = 0; i < waves.size();) { Wave& w = waves[i]; w.t += dt / w.life; if (w.follow) w.p = followP; if (w.t >= 1) waves.erase(waves.begin() + i); else i++; }
		for (size_t i = 0; i < bursts.size();) { Burst& b = bursts[i]; b.t += dt; b.p.z += b.R * b.rise * dt; if (b.t >= kBurstLife) bursts.erase(bursts.begin() + i); else i++; }
		for (Burn& b : burns) b.age += dt; while (!burns.empty() && burns.front().age >= 60) burns.erase(burns.begin());
		if (flashT < 1) flashT = std::min(1.0, flashT + dt / flashLife);
	}

private:
	struct Bit { P3 p, v; double life = 0, age = 0, acc = 0; bool burn = false, bld = false; }; std::vector<Bit> debris;
	struct Fall { P3 p, v; double age = 0, life = 0, acc = 0, S = 1; bool bld = false; }; std::vector<Fall> fallers;
	uint32_t serial = 0; size_t cursor = 0; double windT = 0, beamT = 0;
	P3 lastBurn[8] = {{1e9}, {1e9}, {1e9}, {1e9}, {1e9}, {1e9}, {1e9}, {1e9}}, lastEmber[8] = {{1e9}, {1e9}, {1e9}, {1e9}, {1e9}, {1e9}, {1e9}, {1e9}}; double lastBurnT[8] = {};
	/** 垂直於 d 的兩個方向 */
	static void Across(P3 d, P3& u, P3& v) { const P3 a = std::abs(d.z) < .9 ? P3{0, 0, 1} : P3{1, 0, 0}; u = {d.y * a.z - d.z * a.y, d.z * a.x - d.x * a.z, d.x * a.y - d.y * a.x}; u = u * (1 / std::max(1e-9, Len(u))); v = {d.y * u.z - d.z * u.y, d.z * u.x - d.x * u.z, d.x * u.y - d.y * u.x}; }
	static int Round(double x) { return int(std::floor(x + .5)); }
	double R01() { seed += 0x9e3779b9u; uint32_t z = seed; z = (z ^ (z >> 16)) * 0x85ebca6bu; z = (z ^ (z >> 13)) * 0xc2b2ae35u; return (z ^ (z >> 16)) / 4294967296.0; }
	double R(double a, double b) { return a + (b - a) * R01(); }
	P3 Dir(double z0, double z1) { P3 d{R(-1, 1), R(-1, 1), R(z0, z1)}; const double l = Len(d); return l > 1e-6 ? d * (1 / l) : P3{0, 0, 1}; }

	void StepPool(Kind K, double dt)
	{
		const PoolDef& D = Def(K); auto& A = pool[K];
		for (size_t i = 0; i < A.size();)
		{
			Puff& q = A[i]; q.life -= dt; if (q.life <= 0) { q = A.back(); A.pop_back(); continue; }
			i++; if (q.life > q.maxLife) { q.a = 0; continue; }      // 延後出現的，時間還沒到
			const double Top = D.frames ? q.maxLife * .84 : q.maxLife, Grown = q.grow > 0 ? FadeIn(((q.life > Top ? q.life = Top : Top) - q.life + dt) / q.grow) : 1;
			const double t = 1 - q.life / q.maxLife, k = std::exp(-q.drag * dt); q.v = {q.v.x * k, q.v.y * k, q.v.z * k + q.rise * dt}; q.p = q.p + q.v * dt;
			q.size = q.s0 + (q.s1 - q.s0) * (1 - (1 - t) * (1 - t)); q.size *= .22 + .78 * Grown;      // 一開始長得快、之後變慢
			if (D.loopFps > 0) { q.cell = std::fmod(q.spin + (q.maxLife - q.life) * D.loopFps, double(D.frames)); q.a = float(q.a0 * std::min(1.0, t * 8) * std::min(1.0, (1 - t) * 2.5)); continue; }
			if (D.frames) { q.cell = std::min(double(D.frames - 1), t * D.frames); q.a = float(q.a0 * FadeIn(t * 30) * std::min(1.0, Grown * 2.5) * std::min(1.0, (1 - t) / .45)); continue; }
			q.rot += q.spin * dt;
			if (K == Fire) { const double c = std::min(1.0, t * 1.4); q.r = float(q.r0 * (1 - c * .35)); q.g = float(q.g0 * (1 - c * .75)); q.b = float(q.b0 * (1 - c * .92)); q.a = float(q.a0 * (1 - t) * (1 - t)); }      // 冷卻：白熱 → 橘 → 暗紅
			else q.a = float(q.a0 * (1 - t) * (1 - t * .3) * FadeIn(t * 12));
		}
	}
	void StepDebris(double dt)
	{
		for (size_t i = 0; i < debris.size();)
		{
			Bit& d = debris[i]; d.age += dt; if (d.age > d.life || d.p.z < 0) { debris.erase(debris.begin() + i); continue; }
			const double e = std::exp(-.35 * dt); d.v = {d.v.x * e, d.v.y * e, d.v.z * e - 9.8 * dt}; const P3 q = d.p; d.p = d.p + d.v * dt; d.acc += Len(d.p - q); const double k = 1 - d.age / d.life, c = d.burn ? .22 : .4;
			const bool Was = bld; bld = d.bld;      // 從建築上飛出來的，拖的也是灰煙
			while (d.acc > 4) { d.acc -= 4; Emit(Smoke, d.p, {R(-1, 1), R(-1, 1), R(-1, 1)}, R(1.8, 3), 3, 16, c, c, c, .6 * k, 1.2, 2); if (d.burn) Emit(Fire, d.p, {}, R(.25, .45), 8, 3, 1, .78, .42, .95 * k, 0); }
			bld = Was; i++;
		}
	}
	void StepFallers(double dt)
	{
		for (size_t i = 0; i < fallers.size();)
		{
			Fall& f = fallers[i]; f.age += dt; if (f.age > f.life || f.p.z < std::max(0.0, ground(f.p.x, f.p.y))) { fallers.erase(fallers.begin() + i); continue; }
			const double e = std::exp(-.6 * dt); f.v = {f.v.x * e, f.v.y * e, std::max(-75.0, f.v.z - 14 * dt)}; f.p = f.p + f.v * dt; f.acc += dt; const double k = 1 - f.age / f.life, S = f.S;
			const bool Was = bld; bld = f.bld;
			while (f.acc > .05)
			{
				f.acc -= .05; const double c = R(.11, .2), L = R(2.4, 3.4); const P3 J{R(-1, 1), R(-1, 1), R(-1, 1)}, V{R(-1.5, 1.5), R(-1.5, 1.5), R(.5, 2.5)};
				Emit(Wisp, f.p + J * (4 * S), V, L, (10 + 8 * k) * S, (34 + 14 * k) * S, c, c * .97, c * .94, .62 * k + .12, .9, 1.2);
				if (f.age < 1.5) Emit(Fire, f.p, {}, R(.18, .32), 9 * S, 4 * S, 1, .72, .38, .9 * (1 - f.age / 1.5), 0);
			}
			bld = Was; i++;
		}
	}
};

/** 震波在畫面上的半徑（畫面高＝1）和強度，PostFX.ts:300–312、369。太近、太大不畫 */
inline bool WaveOnScreen(const Wave& w, double Dist, double TanHalf, double& Radius, double& K, double& DepthM)
{
	if (Dist < 5 || w.t < 0) return false; const double e = 1 - std::pow(1 - w.t, 3), M = w.rv > 0 ? w.r0 + w.rv * w.t * w.life : w.size * (15 + 95 * e) * .8;
	Radius = std::max(M / (Dist * TanHalf) * .5, w.rv > 0 ? .004 : .07 * e + .006); if (Radius > 1.2) return false;
	K = std::pow(1 - w.t, 1.5) * std::min(1.0, w.t * 12) * .9 * w.amp * (w.full ? 1 : .5); DepthM = std::max(2.0, Dist - M); return true;
}
}  // namespace azrw::fx
