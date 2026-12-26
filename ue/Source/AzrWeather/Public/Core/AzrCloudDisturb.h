// 遊戲事件推開固定立體雲：時間曲線。每格算出 AzrCloudDisturb.ush 要的兩組數字，雲繪製、雲影、海面、機身霧、進雲判定都收同一份。
// 只有數學，不碰引擎：離線工具（tools/ue/cloud_disturb）和遊戲用同一份。
// 半徑、時間、加濃照網頁版 src/render/NukeFX.ts 的 hole()、nukeShockR()；其他標【提案】
#pragma once
#include <algorithm>
#include <cmath>
namespace azrw {
struct CloudDisturb { float a[4]; float b[4]; };      // 就是 AzrDisA、AzrDisB 的一格
constexpr double kNukeRecover = 36.0;      // 引爆後幾秒開始恢復，27.8 秒長回來（網頁版 45 − 9、37.5 ÷ 1.35）
constexpr double kNukeRegrow = 37.5 / 1.35;
constexpr double kNukePush = 0.35;         // 往外推幾成的半徑【提案】。網頁版是 1（全部讀回爆心一點），洞邊的雲會被橫著拉長
constexpr double kNukeSettle = 600.0;      // 雲長回來之後，被推開的雲用幾秒慢慢回到原位（最快約每秒 20 m，看不出來在動）【提案】
inline double DisturbSmooth(double x) { x = std::clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
inline double NukeShockR(double t) { return t <= 0.0 ? 0.0 : 2400.0 * std::pow(t, 0.72); }      // 衝擊波半徑（m）
// east、north：爆心（m，雲的座標＝世界 − 引爆那一刻的風位移，之後不變）；alt：爆心高度；cloudBase：雲底高度（m）；t：引爆後幾秒。傳回 false＝已經結束，拿掉這一顆
inline bool NukeDisturb(double east, double north, double alt, double cloudBase, double t, CloudDisturb& o, double push = kNukePush)
{
	const double end = kNukeRecover + kNukeRegrow; if (t < 0.0 || t > end + kNukeSettle) return false;
	const double rs = NukeShockR(std::min(t, kNukeRecover)), dz = std::max(300.0, cloudBase - alt), reach = rs > dz ? std::sqrt(rs * rs - dz * dz) : 0.0, rmax = 22500.0, r = rmax * std::tanh(1.1 * reach / rmax);
	const double grow = DisturbSmooth((t - kNukeRecover) / kNukeRegrow), settle = 1.0 - DisturbSmooth((t - end) / kNukeSettle);
	o.a[0] = float(east); o.a[1] = float(north); o.a[2] = float(r); o.a[3] = float(r * 1.8 + 1500.0);
	o.b[0] = float(560.0 * (1.0 - grow)); o.b[1] = float(push * settle); o.b[2] = float(std::min(850.0, r * 0.075) * (1.0 - grow)); o.b[3] = float((0.7 * std::exp(-t / 20.0) + 0.3) * (1.0 - grow));
	return true;
}
// 火光（照 NukeFX.ts 的 flash、glow 和 BlastLight.ts 的顏色）：z＝火光多高（m）、rgb＝AzrDisFire。t 超過 47 秒就沒有了
inline bool NukeFire(double alt, double t, float& z, float rgb[3])
{
	if (t < 0.0 || t > 47.0) return false;
	const double cap = alt + 300.0 * std::min(1.0, t / 2.0) + 8000.0 * (1.0 - std::exp(-std::max(0.0, t - 0.8) / 10.0));      // 雲帽中心
	const double fl = t < 0.04 ? t / 0.04 : 0.88 * std::exp(-(t - 0.04) / 0.76) + 0.12 * std::exp(-(t - 0.04) / 2.0), ball = std::min(1.0, t / 0.12) * std::exp(-t / 4.0);
	const double glow = std::max(ball, std::min(1.0, t) * (0.4 + 0.6 * std::exp(-std::max(0.0, t - 6.0) / 12.0)) * (1.0 - DisturbSmooth((t - 36.0) / 11.0)));      // 最後一段＝蕈狀雲散掉；網頁版看煙團還剩多少，這裡用時間代替【提案】
	z = float(std::max(alt + 140.0, cap - 150.0)); const double a = fl * 14.0, b = glow * 1.1; rgb[0] = float(a + b); rgb[1] = float(a * 0.95 + b * 0.39); rgb[2] = float(a * 0.87 + b * 0.12); return true;
}
}
