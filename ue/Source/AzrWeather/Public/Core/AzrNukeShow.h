// 核爆畫面的時間曲線，只有數學，不碰引擎。衝擊波、水霧環照網頁版 src/render/NukeFX.ts 的 update()；火球、蕈狀雲是立體煙，參考見 ue/docs/nuke.md
// 座標：東、北、高（m），相對於鏡頭。t＝引爆後幾秒。推開雲、火光照亮雲另外在 AzrCloudDisturb.h
#pragma once
#include <algorithm>
#include <cmath>
#include "AzrCloudDisturb.h"
namespace azrw {
struct NukeShape { bool on = false; double e = 0, n = 0, z = 0, sx = 1, sy = 1, sz = 1; float k0[4] = {}; };      // 一片或一顆：中心、大小（東、高、北）、上色用的數字
struct NukeShow { NukeShape sea, wall, flash, shell, air, ring[2]; };
constexpr double kNukeBright = 5.0;
// 衝擊波掃過海面的白環、閃光、衝擊波殼（煙和火球在下面的 NukeVolume）。c：爆心（東、北相對於鏡頭；高＝離海面）；camZ：鏡頭離海面多高；ground：爆心附近的地面高度（海＝0）；humidity：晴 .8、陰 1、雨 1.25
inline NukeShow NukeUpdate(double t, double ce, double cn, double alt, double camZ, double ground, double humidity)
{
	NukeShow o; if (t < 0.0 || t >= kNukeSmoke) return o;
	const auto set = [&](NukeShape& s, double z, double sx, double sy, double sz) { s.on = true; s.e = ce; s.n = cn; s.z = z - camZ; s.sx = sx; s.sy = sy; s.sz = sz; };
	const auto k = [](float* v, double a, double b = 0, double c = 0, double d = 0) { v[0] = float(a); v[1] = float(b); v[2] = float(c); v[3] = float(d); };
	// 煙自己的光把四周的空氣照亮：離蘑菇頭多遠，那條視線上的光就照距離變弱（公式在 AzrNukePass.usf）。跟著煙裡的火一起亮、一起退【提案：多亮】
	if (t > 1.0) { const double u = NukeCool(t), H = alt + 300.0 * std::min(1.0, t / 2.0) + 8000.0 * (1.0 - std::exp(-std::max(0.0, t - 0.8) / 10.0)), s = DisturbSmooth((t - 1.0) / 3.0) * (1.0 - DisturbSmooth((u - 12.0) / 54.0)) * NukeLeft(t); if (s > .004) { set(o.air, H, 2.4, 1, 1); k(o.air.k0, .30 * s, 800.0 + 3200.0 * (1.0 - std::exp(-t / 9.0)), DisturbSmooth((u - 8.0) / 26.0)); } }
	// 蘑菇雲上面留下的兩圈震波環：震波掃過高空那層濕空氣，凝出兩圈水霧，留在原來的高度，蘑菇頭從中間升上來（導演 12-29 15:50；樣子照 Castle Bravo 第 36.6 秒）。兩圈都比蘑菇頭寬、一上一下：環要細，中間看得到天空才認得出是圈，寬了就像一片抹開的雲；慢慢變寬、變淡，120 秒散完【提案：高度、半徑、停留多久】
	for (int i = 0; i < 2; i++)
	{
		const double z = alt + (i ? 9700.0 : 7000.0), R0 = i ? 7250.0 : 9100.0, t0 = std::pow(std::hypot(z - alt, R0) / 2400.0, 1.0 / .72), x = t - t0; if (x <= 0.0 || t >= 120.0) continue; const double g = 1.0 - std::exp(-x / 25.0), wide = DisturbSmooth((t - 30.0) / 70.0);
		NukeShape& s = o.ring[i]; set(s, z, R0 * (.92 + .26 * g), (i ? 200.0 : 220.0) * (.8 + .4 * g) * (1.0 + .5 * wide), (i ? 760.0 : 900.0) * (.7 + .5 * g) * (1.0 + .8 * wide));
		const double T = NukeGlowT(t); k(s.k0, DisturbSmooth(x / 2.5) * (1.0 - DisturbSmooth((t - 40.0) / 80.0)), i * 5.3 + t * .006, (.3 + .7 * std::exp(-std::max(0.0, T - 5.0) / 9.0)) * NukeLeft(t));
	}
	if (t >= 25.0) return o;
	const double pulse = t < 0.04 ? t / 0.04 : std::exp(-(t - 0.04) / 0.16), ball = std::min(1.0, t / 0.12) * std::exp(-t / 4.0), glow = std::min(1.0, t) * (0.4 + 0.6 * std::exp(-std::max(0.0, t - 6.0) / 12.0)), Rs = NukeShockR(t), hum = std::min(1.3, humidity);
	// 閃光，之後變成火球四周的光暈：火球亮到鏡頭裡暈開一大圈，由白轉橘，約 12 秒收完，跟著火球往上【提案】
	const double halo = std::min(1.0, t / 0.3) * (0.95 * std::exp(-t / 2.6) + 0.16 * std::exp(-t / 7.0)), rise = 300.0 * std::min(1.0, t / 2.0) + 8000.0 * (1.0 - std::exp(-std::max(0.0, t - 0.8) / 10.0));
	if (t < 14.0) { set(o.flash, alt + std::max(140.0, rise), 1, 1, 1); k(o.flash.k0, pulse * kNukeBright, halo, DisturbSmooth((t - 0.6) / 3.0)); }
	// 貼著海面的水霧環：衝擊波碰到海面就開始淡入
	const double hAg = std::max(0.0, alt - ground), groundK = hAg < 2500.0 ? 1.0 : std::max(0.45, 1.0 - (hAg - 2500.0) / 10000.0), hit = std::pow(hAg / 2400.0, 1.0 / 0.72), touch = hAg < 2500.0 ? 0.8 : std::max(0.8, hit);
	if (hAg < 8000.0 && t > std::max(0.2, hAg < 2500.0 ? std::min(hit, 0.8) : hit))
	{
		const double gr = Rs > hAg ? std::sqrt(Rs * Rs - hAg * hAg) : 0.0, half = gr + 900.0;
		set(o.sea, 3.0, half, 1, half); k(o.sea.k0, gr / half, (90.0 + 0.035 * gr) / half, 0.8 * groundK * std::min(1.0, (t - touch + 0.6) / 0.6) * std::max(0.0, 1.0 - t / 25.0));
	}
	// 水牆：衝擊波貼著海推起來的一圈水，越遠越高（最高 2,000 m：800 m 時從 20 公里外看只像一排牙刷毛，驗收第 3 版）、越久越薄【提案】
	if (o.sea.on) { const double gr = Rs > hAg ? std::sqrt(Rs * Rs - hAg * hAg) : 0.0, h = std::min(2000.0, 420.0 + .14 * gr); if (gr > 200.0) { set(o.wall, 0.0, gr, h, gr); o.wall.z = ground - camZ; k(o.wall.k0, 0.95 * groundK * DisturbSmooth((t - touch) / 0.8) * std::max(0.0, 1.0 - std::pow(t / 24.0, 2.0)), t, std::exp(-t / 5.0)); } }
	set(o.shell, alt, std::max(1.0, Rs), std::max(1.0, Rs), std::max(1.0, Rs)); k(o.shell.k0, 0.95 * std::min(1.0, t / 0.1) * std::max(0.0, 1.0 - t / 25.0) * (0.6 + 0.4 * hum), t, std::max(ball, glow));
	return o;
}
// 立體煙（AzrNukeVol.ush）的時間曲線，單位 km。雲帽的高度、半徑和 NukeUpdate、Sim 的蕈狀雲同一組式子，煙柱、基浪、裙子、冰帽、潮濕層的白圈、熱度是新訂的【提案】；參考見 ue/docs/nuke.md
struct NukeVol { float v[4][4]; float gone, wave; };      // wave：火牆多熱；gone：55 秒起由下往上慢慢變薄，150 秒散光。整朵全程直立（導演 12-29）
inline NukeVol NukeVolume(double t, double altM)
{
	const auto sm = [](double x) { return DisturbSmooth(x); }; const double alt = altM * .001, grow = std::min(1.0, t / 1.8), u = NukeCool(t), e = std::max(0.0, t - .8);
	const double H = alt + .3 * std::min(1.0, t / 2) + 8 * (1 - std::exp(-e / 10)), A = (.4 + 2.6 * (1 - std::exp(-t / 9))) * grow * (1 + .22 * sm((t - 30) / 60)), a = (.3 + 1.18 * (1 - std::exp(-t / 8))) * (.35 + .65 * grow);      // 環加粗三成：雲帽才像一團往外翻的煙，不像一片飛碟（協調者、驗收 12-29）
	const double Rb = 1.55 * (1 - std::exp(-t / .38)) * (1 + .1 * std::min(1.0, t / 3)) * (1 - .72 * sm((t - 2.2) / 7)), sv = std::max(.02, sm((t - 1) / 5));
	const double top = (H - a * .3) * sv, rs = (.17 + .33 * (1 - std::exp(-t / 10))) * 1.15 * std::max(.05, sv) * (1 + .75 * sm((t - 14) / 40)), surgeR = 7.0 * (1 - std::exp(-e / 9)), surgeH = (.30 + .50 * std::min(1.0, t / 10)) * sm(e / 1.6) * (1 - .45 * sm((u - 26) / 40));
	// 熱度：3～20 秒中心白熱，38 秒起慢慢冷（原本 16 秒起、66 秒全暗；放慢 3 倍，散的時候裡面還在亮，導演 12-29「維持發亮久300%」）；火牆亮到 83 秒；翻騰：前 16 秒每秒 .205 弧度，到 40 秒慢成 .04，不停（第 5 項）
	const double heat = 3.6 * std::exp(-t / 2.5) + 2.4 * (1 - sm((u - 16) / 50)), wave = 2.4 * (1 - sm((u - 12) / 18)), x = std::clamp((t - 16) / 24, 0.0, 1.0), roll = .25 * (.16 * t + .66 * (t - 24 * x * x * x * (1 - x / 2) - std::max(0.0, t - 40)));      // .25：3d560708 的四分之一（導演 12-29 13:06「翻騰速度50%」、15:50「再慢50%」）
	return {{{float(t), float(alt), float(H), float(A)}, {float(a), float(Rb), float(rs), float(top)}, {float(surgeR), float(surgeH), float(heat), float(u)}, {0.f, 0.f, float(roll), float(.175 * t)}}, float(std::clamp((t - kNukeThin) / (kNukeSmoke - kNukeThin), 0.0, 1.0)), float(wave)};
}
// 縮光圈：閃光退開時整個畫面縮到不到三成，3 秒起慢慢張開、27 秒全開；這段時間火光比太陽亮，朝爆心的一面是金橘、背面是暗的（導演 12-29 准的第 2 項；幾成、幾秒是【提案】）
// 閃光蓋住整張畫面幾成：45 公里內都是全白，更遠變弱【提案】
inline double NukeVeil(double t, double distM) { return t < 0.0 || t > 4.5 ? 0.0 : std::min(1.0, t / .03) * std::clamp((90000.0 - distM) / 45000.0, 0.0, 1.0); }
// 震波掃過鏡頭那一下：畫面白一下（前 .15 秒漸亮、後 .7 秒退，不會一格就變白），走得越遠越弱【提案】
inline double NukePass(double t, double distM) { const double tp = std::pow(std::max(1.0, distM) / 2400.0, 1.0 / .72), x = t - tp; return x < -.15 || x > 1.2 ? 0.0 : .92 * (x < 0.0 ? DisturbSmooth((x + .15) / .15) : std::exp(-x / .34) * (1.0 - DisturbSmooth((x - .5) / .7))) * std::clamp(30000.0 / std::max(1.0, distM), .15, 1.0); }
// day：太陽多高（NukeDay）。白天的太陽把火光洗成粉白，光圈多縮一些、照在雲海島上的火光照比例補回去：火光一樣亮，太陽變暗，雲才會是金黃（驗收第 3 版）。原本縮到 .14，飛機全黑、整張像入夜（ROG 第 5 版），改 .24、張開快六秒【提案】
inline double NukeDay(double sunZ) { return DisturbSmooth((sunZ - .07) / .27); }
// 不管幾點引爆，整個場景的光都像日落那一張（導演 12-29 17:53「我要让核爆的整个场景光线都像日落那一张的感觉一样」）：火球出來就把太陽、天空光真的壓低、轉成日落的暖紫，火光當主光；45～130 秒慢慢還給原本的時刻【提案：幾秒】
inline double NukeDusk(double t) { return t <= 0.0 || t >= 130.0 ? 0.0 : DisturbSmooth(t / 1.5) * (1.0 - DisturbSmooth((t - 45.0) / 85.0)); }
inline double NukeDayAt(double sunZ, double t) { return NukeDay(sunZ) * (1.0 - NukeDusk(t)); }      // 火光的顏色、光圈照「還剩幾成像白天」走，全程就是日落那一套
// 太陽、天空光往日落那一套走幾成。太陽越高壓得越多，日落、夜裡完全不動
// 夜裡引爆，海走日落那一套走幾成：天上的火光約 132 秒退完，天光那份還要幾秒才更新完，都暗了（144～152 秒；136 秒就還，海會亮成金色幾秒）海才還給夜裡；90～150 公里外的核彈照不亮天，漸漸不管【提案：幾秒、幾公里】
inline double NukeSeaK(double t, double distM) { return t <= 0.0 ? 0.0 : DisturbSmooth(t / 1.5) * (1.0 - DisturbSmooth((t - 144.0) / 8.0)) * (1.0 - DisturbSmooth((distM - 90000.0) / 60000.0)); }
inline double NukeDimK(double t, double distM) { return NukeDusk(t) * std::clamp(45000.0 / std::max(1.0, distM), 0.0, 1.0); }
inline double NukeExposure(double t, double distM, double day)
{
	const double k = DisturbSmooth((NukeGlowT(t) - 3.0) / 18.0), in = DisturbSmooth((t - .05) / .25), f = std::clamp(30000.0 / std::max(1.0, distM), 0.0, 1.0); return 1.0 - in * f * (.72 + .04 * day) * (1.0 - k);
}
}
