// 核爆畫面：火球、蕈狀雲、衝擊波、水霧環、凝結環的時間曲線。數值全部照網頁版 src/render/NukeFX.ts 的 update()，只有數學，不碰引擎。
// 座標：東、北、高（m），相對於鏡頭。t＝引爆後幾秒。推開雲、火光照亮雲另外在 AzrCloudDisturb.h
#pragma once
#include <algorithm>
#include <cmath>
#include <random>
#include <vector>
#include "AzrCloudDisturb.h"
namespace azrw {
struct NukePuff { float e, n, z, size, r, g, b, a, rot, heat, seed, depth; };      // 一團煙（面向鏡頭的方片）。depth＝離鏡頭平面多遠，遠的先畫
struct NukeLight { double sunE, sunN, sunZ; double sunK; };      // 往太陽的方向；sunK：1＝白天、0＝夜裡
struct NukeShape { bool on = false; double e = 0, n = 0, z = 0, sx = 1, sy = 1, sz = 1; float k0[4] = {}, k1[4] = {}; };      // 一片或一顆：中心、大小（東、高、北）、上色用的數字
struct NukeShow
{
	NukeShape sea, ring[2], band[2], glowBase, ball, flash, wilson, shell, glowCap;
	double glow = 0;      // 火光（0～1），畫面偏橘用
};
constexpr int kNukePuffs = 1900, kNukeCap = 470, kNukeDome = 150, kNukeStem = 230, kNukeRing = 400;
constexpr double kNukeSurgeEnd = 47.0, kNukeBright = 5.0, kNukePi = 3.14159265358979;
// 每一團固定不變的亂數（同 NukeFX.ts 的 P）
struct NukeSeeds
{
	std::vector<float> p;
	explicit NukeSeeds(unsigned seed = 1) : p(kNukePuffs * 6)
	{
		std::mt19937 g(seed); std::uniform_real_distribution<double> u(0, 1); auto r = [&](double a, double b) { return a + u(g) * (b - a); };
		for (int i = 0; i < kNukePuffs; i++)
		{
			float* q = &p[i * 6];
			q[0] = float(i < kNukeCap ? double(i) / kNukeCap * kNukePi * 14.0 + r(-0.2, 0.2) : r(0, 2 * kNukePi)); q[1] = float(r(0, 2 * kNukePi)); q[2] = float(r(0.7, 1.15)); q[3] = float(r(0.75, 1.3)); q[4] = float(u(g)); q[5] = float(u(g));
		}
	}
};
// c：爆心（東、北相對於鏡頭；高＝離海面）；camZ：鏡頭離海面多高；fwd：鏡頭看的方向；ground：爆心附近的地面高度（海＝0）；humidity：晴 .8、陰 1、雨 1.25
inline NukeShow NukeUpdate(double t, double ce, double cn, double alt, double camZ, const double fwd[3], double ground, double humidity, const NukeLight& L, const NukeSeeds& S, std::vector<NukePuff>& out)
{
	NukeShow o; if (t < 0.0 || t >= kNukeEnd + kNukeCapTail) return o;
	const auto sm = [](double x) { return DisturbSmooth(x); };
	const auto capH = [&](double x) { return alt + 300.0 * std::min(1.0, x / 2.0) + 8000.0 * (1.0 - std::exp(-std::max(0.0, x - 0.8) / 10.0)); };
	const auto set = [&](NukeShape& s, double z, double sx, double sy, double sz) { s.on = true; s.e = ce; s.n = cn; s.z = z - camZ; s.sx = sx; s.sy = sy; s.sz = sz; };
	const auto k = [](float* v, double a, double b = 0, double c = 0, double d = 0) { v[0] = float(a); v[1] = float(b); v[2] = float(c); v[3] = float(d); };

	const double fl = t < 0.04 ? t / 0.04 : 0.88 * std::exp(-(t - 0.04) / 0.76) + 0.12 * std::exp(-(t - 0.04) / 2.0), pulse = t < 0.04 ? t / 0.04 : std::exp(-(t - 0.04) / 0.16);
	const double ball = std::min(1.0, t / 0.12) * std::exp(-t / 4.0), capGlow = std::min(1.0, t) * (0.4 + 0.6 * std::exp(-std::max(0.0, t - 6.0) / 12.0)), Rs = NukeShockR(t), hum = std::min(1.3, humidity);
	if (pulse > 0.007) { set(o.flash, alt + 140, 1, 1, 1); k(o.flash.k0, pulse * kNukeBright); }
	if (ball > 0.01)
	{
		const double R = 950.0 * (1.0 - std::exp(-t / 0.45)) * (1.0 + 0.2 * std::min(1.0, t / 4.0));
		set(o.ball, std::max(alt, capH(t) - 150.0 * std::min(1.0, t / 3.0)), R, R * (1.0 - 0.25 * std::min(1.0, t / 4.0)), R); k(o.ball.k0, t, (1.4 + 9.0 * fl + 3.0 * ball) * kNukeBright, 0.45 + 0.75 * std::exp(-t / 2.5), std::min(1.0, ball * 4.0));
	}
	const double wa = t < 0.2 ? 0.0 : t < 0.7 ? (t - 0.2) / 0.5 : std::max(0.0, 1.0 - (t - 0.7) / 2.2);
	if (wa > 0.01) { set(o.wilson, alt, Rs * 0.97, Rs * 0.97, Rs * 0.97); k(o.wilson.k0, 0.55 * wa * hum); }

	// 貼著海面的水霧環、基浪：衝擊波碰到海面才開始
	const double hAg = std::max(0.0, alt - ground), groundK = hAg < 2500.0 ? 1.0 : std::max(0.45, 1.0 - (hAg - 2500.0) / 10000.0), touch = hAg < 2500.0 ? 0.8 : std::max(0.8, std::pow(hAg / 2400.0, 1.0 / 0.72));
	const bool surge = hAg < 8000.0 && t >= touch;
	const double hit = std::pow(hAg / 2400.0, 1.0 / 0.72);      // 衝擊波碰到海面：水霧環從這時就開始淡入，不等 touch
	if (hAg < 8000.0 && t > std::max(0.2, hAg < 2500.0 ? std::min(hit, 0.8) : hit) && t < 25.0)
	{
		const double gr = Rs > hAg ? std::sqrt(Rs * Rs - hAg * hAg) : 0.0, half = gr + 900.0;
		set(o.sea, 3.0, half, 1, half); k(o.sea.k0, gr / half, (90.0 + 0.035 * gr) / half, 0.8 * groundK * std::min(1.0, (t - touch + 0.6) / 0.6) * std::max(0.0, 1.0 - t / 25.0));
	}
	if (t < 25.0) { set(o.shell, alt, std::max(1.0, Rs), std::max(1.0, Rs), std::max(1.0, Rs)); k(o.shell.k0, 0.65 * std::min(1.0, t / 0.1) * std::max(0.0, 1.0 - t / 25.0) * (0.6 + 0.4 * hum), t, std::max(ball, capGlow)); }

	// 蕈狀雲
	const double H = capH(t), A = 400.0 + 2600.0 * (1.0 - std::exp(-t / 9.0)), a = 300.0 + 900.0 * (1.0 - std::exp(-t / 8.0)), grow = std::min(1.0, t / 1.8), smoke = std::min(1.0, t / 40.0);
	const double span = H + a * 1.6 - alt + 3000.0, fp = sm((t - (kNukeEnd - 17.0)) / 17.0), hf = alt - 1500.0 + span * fp, cp = sm((t - (kNukeEnd - 17.0)) / (17.0 + kNukeCapTail)), chf = alt - 1500.0 + span * cp;      // 由下往上淡出
	const auto vfade = [&](double y) { return fp <= 0.0 ? 1.0 : sm((y - hf) / 1800.0); }; const auto cfade = [&](double y) { return cp <= 0.0 ? 1.0 : sm((y - chf) / 2400.0); };
	double vis = 0.0;
	const auto shade = [&](double x, double y, double z) { const double l = std::sqrt(x * x + y * y + z * z); return l > 1e-6 ? std::max(0.0, (x * L.sunE + z * L.sunN + y * L.sunZ) / l * 0.5 + 0.5) : 0.5; };      // x＝東、y＝高、z＝北
	const auto put = [&](double e, double z, double n, double size, double r, double g, double b, double al, double heat, double seed, double sh)
	{
		if (al < 0.01) return;
		const double x = ce + e, y = cn + n, w = z - camZ, d = x * fwd[0] + y * fwd[1] + (w - (x * x + y * y) / 12720000.0) * fwd[2]; if (d <= 0.0) return;
		out.push_back({float(x), float(y), float(w), float(size), float(r * sh), float(g * sh), float(b * sh), float(al), float(seed * 6.28 + t * 0.03 * (seed - 0.5)), float(heat), float(seed), float(d)});
	};
	const double sr = 0.42 + 0.5 * smoke, sg = 0.27 + 0.65 * smoke, sb = 0.2 + 0.72 * smoke;
	for (int i = 0; i < kNukeCap; i++)      // 雲帽：一圈往外翻捲的環
	{
		const float* p = &S.p[i * 6]; const double psi = p[1] - t * 0.22, ar = a * p[2] * grow, rad = A * grow + ar * std::cos(psi) * 0.95, e = rad * std::cos(p[0]), n = rad * std::sin(p[0]), y = H + ar * std::sin(psi) * 0.75;
		const double core = std::max(0.0, 1.0 - std::abs(rad - A * grow) / (ar + 1.0) * 0.6); vis = std::max(vis, cfade(y));
		put(e, y, n, a * 1.45 * p[3] * grow + 60.0, sr, sg, sb, 0.88 * cfade(y), capGlow * (0.55 + 0.6 * std::max(0.0, -std::sin(psi))) * (0.8 + 0.5 * core) + ball * 0.9, p[4], 0.55 + 0.45 * shade(e, (y - H) * 1.3, n));
	}
	for (int i = 0; i < kNukeDome; i++)      // 雲帽頂
	{
		const float* p = &S.p[(kNukeCap + i) * 6]; const double u = std::sqrt(double(p[4])) * 0.95, rad = (A + a * 0.4) * u * grow, e = rad * std::cos(p[0]), n = rad * std::sin(p[0]), y = H + a * 0.55 * (1.0 - u * u) * grow + a * 0.1; vis = std::max(vis, cfade(y));
		put(e, y, n, a * 1.6 * p[3] * grow + 60.0, sr, sg, sb, 0.82 * cfade(y), capGlow * (0.7 + 0.8 * (1.0 - u)) + ball * 0.8, p[5], 0.6 + 0.4 * shade(e, (y - H) * 1.3 + a * 0.3, n));
	}
	o.glow = std::max(ball > 0.01 ? ball : 0.0, capGlow * sm((vis - 0.013) / 0.987));
	const double top = H - a * 0.55, sv = std::min(1.0, std::max(0.0, (t - 1.2) / 6.0));
	if (sv > 0.0) for (int i = 0; i < kNukeStem; i++)      // 煙柱
	{
		const float* p = &S.p[(kNukeCap + kNukeDome + i) * 6]; const double u = std::fmod(p[4] + t * 0.05, 1.0), h = alt * 0.2 + u * (top - alt * 0.2) * sv; if (h < 5.0) continue;
		const double rs = (170.0 + 330.0 * (1.0 - std::exp(-t / 10.0))) * (0.35 + 0.65 * p[2]) * (1.0 + 1.6 * u * u * u), th = p[0] + t * 0.15, fade = std::min(1.0, u / 0.06) * std::min(1.0, (1.0 - u) / 0.12);
		put(rs * std::cos(th), h, rs * std::sin(th), (330.0 + 400.0 * (1.0 - std::exp(-t / 10.0))) * p[3] * (1.0 + u * u * u), sr, sg, sb, 0.78 * fade * vfade(h), capGlow * (0.55 + 0.5 * (1.0 - u)) + ball * 0.5, p[5], 0.5 + 0.5 * shade(std::cos(th), 0.0, std::sin(th)));
	}
	if (surge && t < kNukeSurgeEnd)      // 基浪：貼著海面往外翻滾的一大片
	{
		const double Rb = 5200.0 * (1.0 - std::exp(-(t - touch) / 7.5)), sa0 = groundK * std::min(1.0, (t - touch) / 2.0), Hb = 250.0 + 900.0 * std::min(1.0, t / 10.0);
		if (Rb > 1.0) for (int i = kNukeCap + kNukeDome + kNukeStem; i < kNukePuffs - kNukeRing; i++)
		{
			const float* p = &S.p[i * 6]; const double phi = p[0] + t * 0.02 * (p[5] - 0.5), q = std::sqrt(std::max(0.0, (p[2] - 0.7) / 0.45)), rr = Rb * (0.12 + 0.88 * q), on = sm((t - touch - 1.4 * q) / 1.6), prof = std::sqrt(std::max(0.0, 1.0 - std::pow(rr / (Rb * 1.05), 2.0)));
			const double d = sm((t - (24.0 + 9.0 * prof + 5.0 * p[5])) / 9.0); if (d >= 1.0) continue;
			const double y = std::max(30.0, ground) + 40.0 + Hb * prof * (0.25 + 0.75 * p[4]), w = d * 0.35;
			put(rr * std::cos(phi), y + d * (350.0 + 500.0 * p[4]), rr * std::sin(phi), (300.0 + 0.17 * Rb) * p[3] * (0.7 + 0.5 * prof) * (1.0 + 0.9 * d), sr + 0.06 + w, sg + 0.05 + w, sb + 0.04 + w, 0.7 * on * sa0 * (0.55 + 0.45 * prof) * (1.0 - d) * (1.0 - d), capGlow * (0.25 + 0.75 * prof * prof) * 0.85 * (1.0 - sm(d * 2.5)), p[5], 0.65 + 0.35 * shade(std::cos(phi), 0.5, std::sin(phi)));
		}
	}
	// 高溫的光暈
	const double g1 = o.glow * kNukeBright, g2 = std::max(ball, capGlow) * vfade(alt + 200.0) * kNukeBright;
	if (g1 > 0.001 && t > 0.15) { const double s = (A + a) * 3.0 * grow + 900.0; set(o.glowCap, std::max(alt + 140.0, H - 150.0) + a * 0.48 * sm((t - 0.4) / 4.6), s, s, s); k(o.glowCap.k0, 0.95 * g1, 0.42 * g1, 0.1 * g1); }
	if (g2 > 0.001 && t > 0.15) { const double s = 3200.0 + 2200.0 * std::min(1.0, t / 10.0); set(o.glowBase, alt + 200.0, s, s, s); k(o.glowBase.k0, 0.9 * g2, 0.36 * g2, 0.08 * g2); }
	// 凝結環：雲帽下緣、上方各一圈
	const double RZ[2] = {H - a * 0.35, H + a * 0.6}, RI[2] = {0.58, 0.64}, RM[2] = {4.6 * A, 3.3 * A}, gk = std::min(1.0, capGlow * 1.1);
	for (int r = 0; r < 2; r++)
	{
		const double ra = std::min(1.0, std::max(0.0, (t - 1.5 - r) / 2.5)) * hum; if (ra < 0.01) continue;
		const double rad = std::max(200.0, std::min(RM[r], Rs * 0.9)), w = rad * (1.0 - RI[r]), f = vfade(RZ[r]), mid = rad * (RI[r] + 0.45 * (1.0 - RI[r]));
		set(o.ring[r], RZ[r], rad, 1, rad); k(o.ring[r].k0, 0.5 * ra * f, RI[r], gk, r * 17.3); set(o.band[r], RZ[r], mid, w * 0.1, mid); k(o.band[r].k0, 0.3 * ra * f, 0, gk, r * 17.3);
		const int per = kNukeRing / 2;
		for (int j = 0; j < per; j++)
		{
			const float* p = &S.p[(kNukePuffs - kNukeRing + r * per + j) * 6]; const double phi = double(j) / per * 2.0 * kNukePi + p[0] * 0.05 + t * 0.01 * (r ? -1.0 : 1.0), u = p[4], rr = rad * RI[r] + w * (0.3 + 0.4 * u), edge = 1.0 - std::abs(u - 0.45) * 1.4;
			const double y = RZ[r] + (p[5] - 0.5) * w * 0.05;
			put(rr * std::cos(phi), y, rr * std::sin(phi), w * (0.05 + 0.04 * p[3]) + 90.0, 0.92, 0.88, 0.84, 0.12 * ra * std::max(0.15, edge) * vfade(y), gk * (0.3 + 0.25 * (1.0 - u)), p[5], 0.75 + 0.25 * shade(std::cos(phi), 0.6, std::sin(phi)));
		}
	}
	std::sort(out.begin(), out.end(), [](const NukePuff& x, const NukePuff& y) { return x.depth > y.depth; });
	return o;
}
// 畫面偏橘多少（main.ts updateNuke 的 grade，PostFX.ts 的上限 .9）
inline double NukeGrade(double glow, double distM) { return std::min(0.9, glow * std::clamp(30000.0 / std::max(1.0, distM), 0.35, 1.0)); }
}
