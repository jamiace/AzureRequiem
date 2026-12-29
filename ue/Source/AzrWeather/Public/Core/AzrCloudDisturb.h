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
// 洞的半徑、多久開多大同網頁版 hole()。36 秒後不再變大，雲慢慢流回來，洞從外往裡合，300 秒合完：再快的話雲每秒飄上百公尺，罩過鏡頭像突然起霧（12-29 ROG）；煙 150 秒散光時洞還有八成大，雲不會擋到蕈狀雲（網頁版是原地淡入、63.8 秒；導演 12-29 准的第 10 項，幾秒是【提案】）。
constexpr double kNukeBack = 300.0;
inline double NukeHoleR(double t, double dz) { const double rs = NukeShockR(std::min(t, kNukeRecover)); dz = std::max(300.0, std::abs(dz)); return rs > dz ? 22500.0 * std::tanh(1.1 * std::sqrt(rs * rs - dz * dz) / 22500.0) : 0.0; }
inline bool NukeHole(double east, double north, double alt, double t, CloudDisturb& o)
{
	if (t < 0.0) return false;
	const double low = NukeHoleR(t, 1700.0 - alt), high = NukeHoleR(t, 7600.0 - alt), R = std::max(low, high); if (R < 1.0) return false;
	const double s = 1.0 - DisturbSmooth((t - kNukeRecover) / (kNukeBack - kNukeRecover)), deep = DisturbSmooth(R / 600.0);
	if (s <= 0.0) return false;
	o.a[0] = float(east); o.a[1] = float(north); o.a[2] = float(std::max(low, 1.01)); { const double k = std::exp(-t / 20.0), q = std::clamp((k - 0.2) / 0.25, 0.0, 1.0), n = q * q * (3.0 - 2.0 * q); o.a[3] = float(std::max((1.8 - 0.35 * n) * low + 1500.0 - 700.0 * n, high > 1.0 ? 1.8 * high + 1500.0 : 0.0)); }      // 影響到多遠，同 AzrDis_Reach
	o.b[0] = float(s); o.b[1] = float(0.7 * std::exp(-t / 20.0) + 0.3); o.b[2] = float(high); o.b[3] = float(deep);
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
inline bool NukeOver(double t) { return t > kNukeBack; }      // 洞和火光都結束了，可以拿掉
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
	const double f = fl * 2.8 * 5.0, g = glow * (0.28 + 1.1 * std::exp(-t / 5.0)) * 5.0; if (en) { en[0] = float(f); en[1] = float(g); }
	const double warm = DisturbSmooth((t - 0.5) / 1.5);      // 閃光的尾巴從白轉金橘，火光的藍收小；7 秒後火光變弱，綠要多一點，不然淡淡的紅加在偏藍的雲上就是粉白。前面亮的時候綠多了會變檸檬黃（ROG 12-29 爆後 1.5～15 秒）【提案】
	rgb[0] = float(f + g); rgb[1] = float(f * (0.95 - 0.47 * warm) + g * (0.37 + 0.14 * DisturbSmooth((t - 7.0) / 7.0))); rgb[2] = float(f * (0.87 - 0.77 * warm) + g * 0.05); return true;
}
}
