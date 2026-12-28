// 遊戲事件推開固定立體雲：時間曲線。每格算出 AzrCloudDisturb.ush 要的數字，雲繪製、雲影、海面、機身霧、進雲判定都收同一份。
// 只有數學，不碰引擎：離線工具（tools/ue/cloud_disturb）和遊戲用同一份。
// 數值全部照網頁版 src/render/NukeFX.ts（hole()、nukeShockR()、capH()、update() 的火光）、BlastLight.ts、WorldView.ts 的 setBlastLight
#pragma once
#include <algorithm>
#include <cmath>
namespace azrw {
struct CloudDisturb { float a[4]; float b[4]; };      // 就是 AzrDisA、AzrDisB 的一格
constexpr double kNukeEnd = 45.0, kNukeCapTail = 7.0, kNukeRecover = kNukeEnd - 9.0, kNukeSmoke = 150.0;      // kNukeSmoke：蕈狀雲撐到第幾秒才散光（網頁版 52）【提案】。 END、CAP_TAIL；引爆後 36 秒開始恢復
inline double DisturbSmooth(double x) { x = std::clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
inline double NukeShockR(double t) { return t <= 0.0 ? 0.0 : 2400.0 * std::pow(t, 0.72); }      // 衝擊波半徑（m）
// east、north：爆心（m，雲的座標＝世界 − 現在的風位移：洞固定在世界的爆心，雲從旁邊飄過去）；alt：爆心高度；t：引爆後幾秒。傳回 false＝現在沒有洞（震波還沒碰到雲，或已經恢復完）
// 洞的半徑、多久開多大同網頁版 hole()。36 秒後不再變大，雲慢慢流回來，洞從外往裡合，148 秒合完，跟煙散光（150 秒）一起：早回來的上層雲會擋在雲帽前面，像把蘑菇頭橫切（網頁版是原地淡入、63.8 秒；導演 12-29 准的第 10 項，幾秒是【提案】）。
//   蕈狀雲還在的地方先不長：60 秒起慢慢縮，煙散光（kNukeSmoke）前 2 秒補滿
constexpr double kNukeBack = 148.0;
inline double NukeHoleR(double t, double dz) { const double rs = NukeShockR(std::min(t, kNukeRecover)); dz = std::max(300.0, std::abs(dz)); return rs > dz ? 22500.0 * std::tanh(1.1 * std::sqrt(rs * rs - dz * dz) / 22500.0) : 0.0; }
inline bool NukeHole(double east, double north, double alt, double t, CloudDisturb& o)
{
	if (t < 0.0) return false;
	const double low = NukeHoleR(t, 1700.0 - alt), high = NukeHoleR(t, 7600.0 - alt), R = std::max(low, high); if (R < 1.0) return false;
	const double s = 1.0 - DisturbSmooth((t - kNukeRecover) / (kNukeBack - kNukeRecover)), keep = t <= kNukeRecover ? 0.0 : 1.0 - DisturbSmooth((t - 60.0) / (kNukeSmoke - 62.0)), deep = DisturbSmooth(R / 600.0);
	if (s <= 0.0 && keep <= 0.0) return false;
	o.a[0] = float(east); o.a[1] = float(north); o.a[2] = float(std::max(low, 1.01)); o.a[3] = float(1.8 * R + 1500.0);
	o.b[0] = float(s); o.b[1] = float(0.7 * std::exp(-t / 20.0) + 0.3); o.b[2] = float(high); o.b[3] = float(deep >= 1.0 ? 1.0 + keep : deep);
	return true;
}
// 從鏡頭看過去，後面那一點被蕈狀雲擋住幾成（0～1）。c、p＝鏡頭、那一點，相對於爆心正下方的海面（東、北、高，m）；alt＝爆心高度。
// 雲帽當成一顆扁球、煙柱當成一根直筒，尺寸同 AzrNukeShow.h；最後 24 秒煙會散，跟著退掉
inline double NukeCover(const double c[3], const double p[3], double alt, double t)
{
	if (t < 0.15 || t >= kNukeSmoke) return 0.0;
	const double H = alt + 300.0 * std::min(1.0, t / 2.0) + 8000.0 * (1.0 - std::exp(-std::max(0.0, t - 0.8) / 10.0)), A = 400.0 + 2600.0 * (1.0 - std::exp(-t / 9.0)), a = 300.0 + 900.0 * (1.0 - std::exp(-t / 8.0)), grow = std::min(1.0, t / 1.8);
	// 視線上離中心最近的地方（1＝剛好擦邊）；最近處在那一點後面的不算擋
	const auto Near = [&](double z, double rh, double rv)
	{
		const double o[3] = {c[0] / rh, c[1] / rh, (c[2] - z) / rv}, d[3] = {(p[0] - c[0]) / rh, (p[1] - c[1]) / rh, (p[2] - c[2]) / rv};
		const double dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], u = std::clamp(-(o[0] * d[0] + o[1] * d[1] + o[2] * d[2]) / std::max(dd, 1e-12), 0.0, 1.0);
		const double x = o[0] + d[0] * u, y = o[1] + d[1] * u, w = o[2] + d[2] * u;
		return std::sqrt(x * x + y * y + w * w);
	};
	double n = Near(H, (A + 1.3 * a) * grow, 1.4 * a * grow);
	if (t > 1.2) { const double h = 0.5 * H * std::min(1.0, (t - 1.2) / 6.0); n = std::min(n, Near(h, 400.0 + 330.0 * (1.0 - std::exp(-t / 10.0)), h * 1.2 + 100.0)); }
	return (1.0 - DisturbSmooth((n - 0.8) / 0.25)) * (1.0 - DisturbSmooth((t - 60.0) / (kNukeSmoke - 70.0)));
}
inline bool NukeOver(double t) { return t > kNukeSmoke; }      // 洞和火光都結束了，可以拿掉
// 火光：z＝多高（m）、rgb＝網頁版的 blastRadiance()。傳回 false＝沒有火光。en：閃光、餘光各自的亮度（BlastLight.ts 的 uBlastEnergy.x、.y）
inline bool NukeFire(double alt, double t, float& z, float rgb[3], float en[2] = nullptr)
{
	if (t < 0.0 || t >= kNukeEnd + kNukeCapTail) return false;
	const double H = alt + 300.0 * std::min(1.0, t / 2.0) + 8000.0 * (1.0 - std::exp(-std::max(0.0, t - 0.8) / 10.0)), a = 300.0 + 900.0 * (1.0 - std::exp(-t / 8.0)), grow = std::min(1.0, t / 1.8);      // 雲帽中心高度、雲帽厚度
	const double fl = t < 0.04 ? t / 0.04 : 0.88 * std::exp(-(t - 0.04) / 0.76) + 0.12 * std::exp(-(t - 0.04) / 2.0), ball = std::min(1.0, t / 0.12) * std::exp(-t / 4.0);
	const double cap = std::min(1.0, t) * (0.4 + 0.6 * std::exp(-std::max(0.0, t - 6.0) / 12.0)) * (1.0 - DisturbSmooth((t - 22.0) / 30.0));      // 前 22 秒同網頁版；之後跟著立體煙的熱度，52 秒全暗【提案】
	// 雲帽由下往上淡出，火光跟著最後還看得到的那團煙。網頁版的煙團位置是亂數，這裡用最高那團的上限（雲帽中心往上 .8625 個厚度）
	const double prog = DisturbSmooth((t - (kNukeEnd - 17.0)) / (17.0 + kNukeCapTail)), hf = alt - 1500.0 + (H + a * 1.6 - alt + 3000.0) * prog, vis = prog <= 0.0 ? 1.0 : DisturbSmooth((H + 0.8625 * a * grow - hf) / 2400.0);
	const double glow = std::max(ball > 0.01 ? ball : 0.0, cap * DisturbSmooth((vis - 0.013) / 0.987));
	z = float(std::max(alt + 140.0, H - 150.0) + a * 0.48 * DisturbSmooth((t - 0.4) / 4.6));
	// 前幾秒加亮：火球在雲層底下時，雲要從裡面亮起來。退得比網頁版慢（3 → 5 秒）：白天 8 秒後雲就只剩太陽的白，金橘色不見了【提案】
	const double f = fl * 2.8 * 5.0, g = glow * (0.28 + 1.1 * std::exp(-t / 5.0)) * 5.0; if (en) { en[0] = float(f); en[1] = float(g); } rgb[0] = float(f + g); rgb[1] = float(f * 0.95 + g * 0.39); rgb[2] = float(f * 0.87 + g * 0.12); return true;
}
}
