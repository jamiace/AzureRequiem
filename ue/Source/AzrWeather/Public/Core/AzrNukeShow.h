// 核爆畫面的時間曲線，只有數學，不碰引擎。衝擊波、水霧環、閃光照網頁版 src/render/NukeFX.ts 的 update()；火球、蕈狀雲是立體煙，參考見 ue/docs/nuke.md
// 座標：東、北、高（m），相對於鏡頭。t＝引爆後幾秒。推開雲、火光照亮雲另外在 AzrCloudDisturb.h
#pragma once
#include <algorithm>
#include <cmath>
#include "AzrCloudDisturb.h"
namespace azrw {
struct NukeShape { bool on = false; double e = 0, n = 0, z = 0, sx = 1, sy = 1, sz = 1; float k0[4] = {}; };      // 一片或一顆：中心、大小（東、高、北）、上色用的數字
struct NukeShow { NukeShape sea, flash, wilson, shell; };
constexpr double kNukeBright = 5.0;
// 衝擊波掃過海面的白環、閃光、水氣球、衝擊波殼（煙和火球在下面的 NukeVolume）。c：爆心（東、北相對於鏡頭；高＝離海面）；camZ：鏡頭離海面多高；ground：爆心附近的地面高度（海＝0）；humidity：晴 .8、陰 1、雨 1.25
inline NukeShow NukeUpdate(double t, double ce, double cn, double alt, double camZ, double ground, double humidity)
{
	NukeShow o; if (t < 0.0 || t >= 25.0) return o;
	const auto set = [&](NukeShape& s, double z, double sx, double sy, double sz) { s.on = true; s.e = ce; s.n = cn; s.z = z - camZ; s.sx = sx; s.sy = sy; s.sz = sz; };
	const auto k = [](float* v, double a, double b = 0, double c = 0, double d = 0) { v[0] = float(a); v[1] = float(b); v[2] = float(c); v[3] = float(d); };
	const double pulse = t < 0.04 ? t / 0.04 : std::exp(-(t - 0.04) / 0.16), ball = std::min(1.0, t / 0.12) * std::exp(-t / 4.0), glow = std::min(1.0, t) * (0.4 + 0.6 * std::exp(-std::max(0.0, t - 6.0) / 12.0)), Rs = NukeShockR(t), hum = std::min(1.3, humidity);
	// 閃光，之後變成火球四周的光暈：火球亮到鏡頭裡暈開一大圈，由白轉橘，約 12 秒收完，跟著火球往上【提案】
	const double halo = std::min(1.0, t / 0.3) * (0.95 * std::exp(-t / 2.6) + 0.16 * std::exp(-t / 7.0)), rise = 300.0 * std::min(1.0, t / 2.0) + 8000.0 * (1.0 - std::exp(-std::max(0.0, t - 0.8) / 10.0));
	if (t < 14.0) { set(o.flash, alt + std::max(140.0, rise), 1, 1, 1); k(o.flash.k0, pulse * kNukeBright, halo, DisturbSmooth((t - 0.6) / 3.0)); }
	const double wa = t < 0.2 ? 0.0 : t < 0.7 ? (t - 0.2) / 0.5 : std::max(0.0, 1.0 - (t - 0.7) / 2.2);
	if (wa > 0.01) { set(o.wilson, alt, Rs * 0.97, Rs * 0.97, Rs * 0.97); k(o.wilson.k0, 0.55 * wa * hum); }
	// 貼著海面的水霧環：衝擊波碰到海面就開始淡入
	const double hAg = std::max(0.0, alt - ground), groundK = hAg < 2500.0 ? 1.0 : std::max(0.45, 1.0 - (hAg - 2500.0) / 10000.0), hit = std::pow(hAg / 2400.0, 1.0 / 0.72), touch = hAg < 2500.0 ? 0.8 : std::max(0.8, hit);
	if (hAg < 8000.0 && t > std::max(0.2, hAg < 2500.0 ? std::min(hit, 0.8) : hit))
	{
		const double gr = Rs > hAg ? std::sqrt(Rs * Rs - hAg * hAg) : 0.0, half = gr + 900.0;
		set(o.sea, 3.0, half, 1, half); k(o.sea.k0, gr / half, (90.0 + 0.035 * gr) / half, 0.8 * groundK * std::min(1.0, (t - touch + 0.6) / 0.6) * std::max(0.0, 1.0 - t / 25.0));
	}
	set(o.shell, alt, std::max(1.0, Rs), std::max(1.0, Rs), std::max(1.0, Rs)); k(o.shell.k0, 0.65 * std::min(1.0, t / 0.1) * std::max(0.0, 1.0 - t / 25.0) * (0.6 + 0.4 * hum), t, std::max(ball, glow));
	return o;
}
// 立體煙（AzrNukeVol.ush）的時間曲線，單位 km。雲帽的高度、半徑和 NukeUpdate、Sim 的蕈狀雲同一組式子，煙柱、基浪、裙子、冰帽、潮濕層的白圈、熱度是新訂的【提案】；參考見 ue/docs/nuke.md
struct NukeVol { float v[4][4]; float gone, lean; };      // gone：55 秒起由下往上慢慢散掉，120 秒散光；lean：被風拉歪多少（每高 1 km 往下風偏幾 km）
inline NukeVol NukeVolume(double t, double altM)
{
	const auto sm = [](double x) { return DisturbSmooth(x); }; const double alt = altM * .001, grow = std::min(1.0, t / 1.8), e = std::max(0.0, t - .8);
	const double H = alt + .3 * std::min(1.0, t / 2) + 8 * (1 - std::exp(-e / 10)), A = (.4 + 2.6 * (1 - std::exp(-t / 9))) * grow * (1 + .22 * sm((t - 30) / 60)), a = (.3 + .9 * (1 - std::exp(-t / 8))) * (.35 + .65 * grow);
	const double Rb = 1.55 * (1 - std::exp(-t / .38)) * (1 + .1 * std::min(1.0, t / 3)) * (1 - .72 * sm((t - 2.2) / 7)), sv = std::max(.02, sm((t - 1) / 5));
	const double top = (H - a * .3) * sv, rs = (.17 + .33 * (1 - std::exp(-t / 10))) * 1.15 * std::max(.05, sv), surgeR = 5.2 * (1 - std::exp(-e / 7.5)), surgeH = (.2 + .75 * std::min(1.0, t / 12)) * sm(e / 2) * (1 - .92 * sm((t - 28) / 40));
	const double heat = t < .3 ? 6 : 7.0 * std::exp(-t / 2.8) + 2.6 * std::exp(-t / 9), roll = t < 1 ? t * .35 : .35 + (1 - std::exp(-(t - 1) / 22)) * 22 * .3;
	return {{{float(t), float(alt), float(H), float(A)}, {float(a), float(Rb), float(rs), float(top)}, {float(surgeR), float(surgeH), float(heat), float(sm((t - 9) / 12))}, {float(sm((t - 5) / 2) * sm((17 - t) / 6)), float(sm((t - 3) / 3) * sm((40 - t) / 14)), float(roll), float(.35 * t)}}, float(std::clamp((t - 55) / (kNukeSmoke - 55), 0.0, 1.0)), float(.2 * sm((t - 14) / 80))};
}
// 縮光圈：閃光後 .15 秒內全亮，然後整個畫面剩兩成，7 秒內慢慢張開（剩一成的話，火球被雲遮住時整片只剩灰，12-28 雲端看到）；離得遠縮得少【提案】
// 剛爆的 .1 秒左右反過來：鏡頭來不及縮光圈，整張曝光過度、全白【提案】
inline double NukeExposure(double t, double distM)
{
	const double k = DisturbSmooth(t / 7.0), in = DisturbSmooth((t - .15) / .20), f = std::clamp(30000.0 / std::max(1.0, distM), 0.0, 1.0); const double over = t < 0 ? 0.0 : 9.0 * f * std::min(1.0, t / .03) * std::exp(-std::max(0.0, t - .08) / .09); return (1.0 - in * f * .80 * (1.0 - k)) * (1.0 + over);
}
}
