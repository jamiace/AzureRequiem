// 建築、橋倒塌的碎片和粉塵：網頁版 src/render/CollapseFx.ts、bldSmoke.ts、GameView.ts 的 bldCollapse 整組照搬。純 C++，單位公尺、秒，x 北、y 東、z 上
//   煙和粉塵放進 AzrFxCore.h 現有的粒子池（不另開一套），碎片由 AAzrStage3Detail 畫。建築的煙只有 2 份淺灰（.70～.80）：1 份中灰（.47～.55）
//   核爆不放倒塌煙塵（導演 12-20）：呼叫的人不要叫 Start。101 的倒法在範圍外，沒有搬
#pragma once
#include "Core/AzrFxCore.h"

namespace azrw::fx
{
/** 倒的是哪一棟：外框（北、東）、底高、高、等面積半徑；Inside 空的就是整個外框 */
struct Foot { double n0 = 0, e0 = 0, n1 = 0, e1 = 0, h = 10, r = 10, floor = 0; std::function<bool(double, double)> inside; };

class Collapse
{
public:
	static constexpr double kFall = 2.5, kRubble = .12; static constexpr int kChunkCap = 1200;
	struct Chunk { P3 p, v, rot, w, s; double age = 0, acc = 0; int hops = 0; bool rest = false, trail = false; float r = 1, g = 1, b = 1; };
	std::vector<Chunk> chunks;
	/** 倒塌進度 0～1 → 剩下的高度比例要乘 1 − .88 × 這個值 */
	static double Ease(double T) { const double u = Clamp01(T / kFall); return u * u * (3 - 2 * u); }
	bool Any() const { return !cols.empty() || !chunks.empty() || !tails.empty(); }
	void Clear() { cols.clear(); chunks.clear(); tails.clear(); }

	/** Blast＝false：爆炸、18 顆塵土、14 秒灰煙尾由別人放（任務那邊的 bldCollapse 已經放了），這裡只放碎片和粉塵。
	    開始倒：Pos＝爆點，Size＝網頁 bldCollapse 的 size（一般建築 min(3, .6 + r/18)、地標 min(3, r/25)） */
	void Start(Sim& Fx, const Foot& F, P3 Pos, double Size, bool Blast = true)
	{
		if (Blast) {
		Fx.bld = Fx.soft = true; Fx.Explosion({Pos.x, Pos.y, Pos.z + 6 * Size}, 1.1 * Size); Fx.bld = Fx.soft = false;
		for (int i = 0; i < 18; i++) { const double a = i / 18.0 * 6.283, v = R(10, 22) * std::sqrt(Size), vz = R(1, 4), L = R(3.5, 5.5); P3 c = Fx.Grey({Pos.x + std::cos(a) * 6 * Size, Pos.y + std::sin(a) * 6 * Size, Pos.z}); Fx.Emit(Smoke, {Pos.x + std::cos(a) * 6 * Size, Pos.y + std::sin(a) * 6 * Size, Pos.z + 2}, {std::cos(a) * v, std::sin(a) * v, vz}, L, 6 * Size, 26 * Size, c.x, c.y, c.z, .6, 1.2, 1.5); }
		tails.push_back({Pos, Size, 0}); }
		Col c; c.f = F; c.cx = (F.n0 + F.n1) / 2; c.cy = (F.e0 + F.e1) / 2; c.cs = Clamp(F.r / 14, .6, 3.5);
		const double Hd = .5 * std::hypot(F.n1 - F.n0, F.e1 - F.e0), Rh = std::sqrt(std::max(1.0, F.r) * std::max(F.r, Hd)), sH = Clamp(Rh / 14, .3, 6), sV = Clamp(F.h / 30, .2, 8), Vol = sH * sH * sV;
		c.sz = Clamp(std::cbrt(Vol), .35, 6); c.nk = Clamp(std::pow(Vol, .4), .3, 8); c.lk = Clamp(std::pow(c.sz, .25), .8, 1.6); c.sea = F.floor <= .5;
		c.chunks = int(std::floor(Clamp(14 + F.r * 1.3 + F.h * .3, 18, 90) * std::min(1.0, 2.5 / (cols.size() + 1.0)) + .5)); cols.push_back(c);
	}

	void Step(Sim& Fx, double dt)
	{
		if (dt <= 0) return;
		for (size_t i = 0; i < tails.size();) { if (Tail(Fx, tails[i], dt)) i++; else tails.erase(tails.begin() + i); }
		for (size_t i = 0; i < cols.size();) { if (Dust(Fx, cols[i], dt)) i++; else cols.erase(cols.begin() + i); }
		StepChunks(Fx, dt);
	}
	/** 碎片現在的大小倍率：最後三秒縮小消失 */
	static double Shrink(const Chunk& c) { return c.age < 15 ? 1 : std::max(.01, 1 - (c.age - 15) / 3); }

private:
	struct Col { Foot f; double cx = 0, cy = 0, cs = 1, sz = 1, nk = 1, lk = 1, t = 0, aF = 0, aG = 0, aL = 0; bool sea = false; int chunks = 0, made = 0, nS = 0, nK = 0; }; std::vector<Col> cols;
	struct Trail { P3 p; double sz = 1, t = 0; }; std::vector<Trail> tails;
	uint32_t seed = 7;
	double R01() { seed += 0x9e3779b9u; uint32_t z = seed; z = (z ^ (z >> 16)) * 0x85ebca6bu; z = (z ^ (z >> 13)) * 0xc2b2ae35u; return (z ^ (z >> 16)) / 4294967296.0; }
	double R(double a, double b) { return a + (b - a) * R01(); }
	static double Clamp(double x, double a, double b) { return x < a ? a : x > b ? b : x; }
	static bool In(const Col& c, double x, double y) { return x >= c.f.n0 && x <= c.f.n1 && y >= c.f.e0 && y <= c.f.e1 && (!c.f.inside || c.f.inside(x, y)); }

	P3 InPt(const Col& c) { for (int k = 0; k < 8; k++) { const double x = R(c.f.n0, c.f.n1), y = R(c.f.e0, c.f.e1); if (In(c, x, y)) return {x, y, 0}; } return {c.cx, c.cy, 0}; }
	/** 外牆上的一點和往外的方向 */
	P3 EdgePt(const Col& c, P3& D)
	{
		P3 q = InPt(c); double dx = q.x - c.cx, dy = q.y - c.cy, L = std::hypot(dx, dy); if (L < .5) { const double a = R01() * 6.283; dx = std::cos(a); dy = std::sin(a); L = 1; } dx /= L; dy /= L; D = {dx, dy, 0};
		if (!c.f.inside) { const double tx = dx ? ((dx > 0 ? c.f.n1 : c.f.n0) - c.cx) / dx : 1e9, ty = dy ? ((dy > 0 ? c.f.e1 : c.f.e0) - c.cy) / dy : 1e9, t = std::min(tx, ty); return {c.cx + dx * t, c.cy + dy * t, 0}; }
		const double St = std::max(1.5, std::hypot(c.f.n1 - c.f.n0, c.f.e1 - c.f.e0) / 24); for (int k = 0; k < 26 && In(c, q.x, q.y); k++) { q.x += dx * St; q.y += dy * St; } return q;
	}
	/** 大顆的（最後直徑超過 70 m）和貼地的放 Skirt 池，其他放 Smoke 池；每棟有上限 */
	void Put(Sim& Fx, Col& c, P3 p, P3 v, double life, double s0, double s1, P3 k, double a, double drag, double rise, bool bSkirt = false)
	{
		if ((bSkirt || s1 > 70) && c.nK < 900 && Fx.pool[Skirt].size() < 3200) { c.nK++; Fx.Emit(Skirt, p, v, life, s0, s1, k.x, k.y, k.z, a, drag, rise); return; }
		if (c.nS >= 1800) return; c.nS++; Fx.Emit(Smoke, p, v, life, s0, s1, k.x, k.y, k.z, a, drag, rise);
	}
	bool Dust(Sim& Fx, Col& c, double dt)
	{
		const Foot& f = c.f; c.t += dt; if (c.t > kFall + 9) return false;
		const double e = Ease(c.t), Front = f.floor + f.h * (1 - (1 - kRubble) * e), Sq = std::sqrt(c.cs), Load = std::min(1.0, 2.5 / cols.size()), sz = c.sz, lk = c.lk;
		for (const int Want = std::min(c.chunks, int(std::floor(c.chunks * std::min(1.0, c.t / (kFall * .9)) + .5))); c.made < Want; c.made++)
		{
			const bool Blast = c.made < c.chunks * .2; P3 D, q; if (R01() < .7) q = EdgePt(c, D); else { q = InPt(c); const double L = std::hypot(q.x - c.cx, q.y - c.cy); D = L > .1 ? P3{(q.x - c.cx) / L, (q.y - c.cy) / L, 0} : P3{1, 0, 0}; }
			q.z = std::min(f.floor + f.h, std::max(f.floor + 1, Front + R(-.08, .22) * f.h)); const double Sp = (Blast ? R(18, 38) : R(3, 14)) * Sq; const bool Slab = R01() < .14; const double k = R(.8, 2.3) * std::pow(c.cs, .75) * (Slab ? 2.6 : 1), g = R(.42, .66), Warm = R(.92, 1);
			Chunk h; h.p = q; h.v = {D.x * Sp + R(-3, 3), D.y * Sp + R(-3, 3), (Blast ? R(6, 18) : R(-2, 7)) * Sq}; h.s = {k, k * R(.6, 1.3), Slab ? k * R(.25, .4) : k * R(.55, 1)}; h.r = float(g); h.g = float(g * Warm * .97); h.b = float(g * Warm * .9);
			h.rot = {R(0, 6.28), R(0, 6.28), R(0, 6.28)}; h.w = {R(-4, 4), R(-4, 4), R(-4, 4)}; h.trail = k > 1.6 && R01() < .5; if (int(chunks.size()) >= kChunkCap) chunks.erase(chunks.begin()); chunks.push_back(h);
		}
		// 粉塵雲的長、寬＝建築外形的 2 倍，高＝建築高度（導演 12-19）：每顆壽命走完時剛好到「中心＋2 × 離中心的位置」減自己的半徑
		const double Hx = (f.n1 - f.n0) / 2, Hy = (f.e1 - f.e0) / 2, SMax = std::max(6.0, std::min(2 * std::min(Hx, Hy), f.h));
		const auto Out = [&](const P3& p, double Life, double Drag, double S1) { const double rx = p.x - c.cx, ry = p.y - c.cy, L = std::max(1e-3, std::hypot(rx, ry)), g = std::max(0.0, 1 - .5 * S1 / L) * Drag / (1 - std::exp(-Drag * Life)); return P3{rx * g, ry * g, 0}; };
		if (c.t < kFall + .3) for (c.aF += dt * 47 * c.nk * Load; c.aF >= 1; c.aF -= 1)      // 崩落的那一層往外噴
		{
			P3 D, p = EdgePt(c, D); p.z = std::max(f.floor + 2, Front + R(-.04, .12) * f.h); const double Life = R(4, 7.5) * lk, S1 = std::min(SMax, R(20, 36) * sz), S0 = std::min(S1, R(5, 9) * sz); P3 v = Out(p, Life, 1.1, S1); v.z = R(-5, 2); Put(Fx, c, p, v, Life, S0, S1, Fx.Grey(p), R(.42, .58), 1.1, .9);
		}
		if (c.t > .25 && c.t < kFall + 1.5) for (c.aG += dt * 24 * c.nk * Load; c.aG >= 1; c.aG -= 1)      // 貼地翻滾
		{
			P3 D, p = EdgePt(c, D); const double Life = R(5, 9) * lk, S1 = std::min(SMax, R(40, 70) * sz), S0 = std::min(S1, R(8, 14) * sz), w = R(.86, .95); P3 v = Out(p, Life, .9, S1); v.z = R(.5, 3); p.z = f.floor + S0 * .3;
			Put(Fx, c, p, v, Life, S0, S1, c.sea ? P3{w, w * .99, w * 1.03} : Fx.Grey(p), c.sea ? R(.55, .72) : R(.45, .6), .9, .35, true);
		}
		if (c.t > kFall * .7 && c.t < kFall + 7) for (c.aL += dt * 10.3 * c.nk * Load * (1 - std::max(0.0, c.t - kFall) / 7.5); c.aL >= 1; c.aL -= 1)      // 倒完慢慢往上飄，最高到原本的屋頂
		{
			P3 p = InPt(c); const double w = R(.82, .92), Life = R(7, 11) * lk, Dr = .8, S1 = std::min(SMax, R(55, 85) * sz), S0 = std::min(S1, R(14, 22) * sz); p.z = f.floor + std::min(R(.02, .25) * f.h + 4, std::max(S0 * .5, f.h - S1 * .5));
			const double Top = f.floor + std::max(S1 * .5, R(.45, 1) * f.h - S1 * .5), Rise = std::max(0.0, Top - p.z) * Dr / std::max(.05, Life - (1 - std::exp(-Dr * Life)) / Dr); Put(Fx, c, p, Out(p, Life, Dr, S1), Life, S0, S1, c.sea ? P3{w, w * .97, w * .97} : Fx.Grey(p), R(.3, .42), Dr, Rise);
		}
		return true;
	}
	/** 倒完後 14 秒的灰煙和一點火光（GameView.ts 的 collapses） */
	bool Tail(Sim& Fx, Trail& c, double dt)
	{
		c.t += dt; if (c.t > 14) return false; const double Rt = 14 * (1 - c.t / 16); const bool Heavy = c.t < 8; const double Share = Heavy ? .55 : .3, Life = Heavy ? 2.6 : 1.6, S1 = Heavy ? 16 : 9;
		const auto At = [&] { return P3{c.p.x + R(-5, 5) * c.sz, c.p.y + R(-5, 5) * c.sz, c.p.z + 3 + R(0, 6) * c.sz}; };
		if (R01() < dt * Rt * Share * .8) { const P3 p = At(), k = Fx.Grey(p); Fx.Emit(Smoke, p, {R(-3, 3), R(-3, 3), R(-3, 3)}, Life, 3, S1, k.x, k.y, k.z, (Heavy ? .55 : .4) * .6, 1, 3); if (Heavy && R01() < .4) Fx.Emit(Fire, p, {R(-4, 4), R(-4, 4), R(-4, 4)}, .25, 5, 2, 1, .55, .15, .9, 1); }
		if (R01() < dt * Rt * (1 - Share)) { const P3 p = At(), k = Fx.Grey(p); Fx.Emit(Smoke, p, {R(-4, 4), R(-4, 4), R(-3, 3)}, Life, 3, S1 * R(.9, 1.4), k.x, k.y, k.z, R(.12, .38), 1, 3); }
		return true;
	}
	void StepChunks(Sim& Fx, double dt)
	{
		for (size_t i = 0; i < chunks.size();)
		{
			Chunk& c = chunks[i]; c.age += dt; if (c.age > 18) { c = chunks.back(); chunks.pop_back(); continue; } if (c.rest) { i++; continue; }
			c.v = c.v * std::exp(-.25 * dt); c.v.z -= 9.8 * dt; const P3 d = c.v * dt; c.p = c.p + d; c.rot = c.rot + c.w * dt;
			if (c.trail && c.age < 3 && (c.acc += Len(d)) > 7) { c.acc = 0; const double k = c.s.x; const P3 g = Fx.Grey(c.p); Fx.Emit(Smoke, c.p, {R(-1, 1), R(-1, 1), R(-1, 1)}, R(1.4, 2.4), 2 * k, 7 * k, g.x, g.y, g.z, .4, 1.4, .6); }
			if (c.v.z < 0)
			{
				const double Gy = Fx.ground(c.p.x, c.p.y), Half = c.s.z * .35;
				if (c.p.z - Half <= Gy)
				{
					if (Gy <= .5) { const double k = c.s.x; Fx.Emit(Skirt, {c.p.x, c.p.y, 1 + k}, {0, 0, R(4, 9) * std::sqrt(k)}, R(1, 1.6), 2 * k, 9 * k, .93, .96, 1, .65, 1.6, -9.8); c = chunks.back(); chunks.pop_back(); continue; }
					c.p.z = Gy + Half; if (c.hops >= 1 || std::abs(c.v.z) < 3) { c.rest = true; c.v = {}; } else { c.hops++; c.v = {c.v.x * .45, c.v.y * .45, -c.v.z * .25}; c.w = c.w * .4; }
				}
			}
			i++;
		}
	}
};
}
