// 遊戲事件推開固定立體雲：時間曲線。每格算出 AzrCloudDisturb.ush 要的數字，雲繪製、雲影、海面、機身霧、進雲判定都收同一份。
// 只有數學，不碰引擎：離線工具（tools/ue/cloud_disturb）和遊戲用同一份。
// 數值全部照網頁版 src/render/NukeFX.ts（hole()、nukeShockR()、capH()、update() 的火光）、BlastLight.ts、WorldView.ts 的 setBlastLight
#pragma once
#include <algorithm>
#include <cmath>
namespace azrw {
struct CloudDisturb { float a[4]; float b[4]; };      // 就是 AzrDisA、AzrDisB 的一格
constexpr double kNukeEnd = 45.0, kNukeCapTail = 7.0, kNukeRecover = kNukeEnd - 9.0, kNukeThin = 55.0, kNukeSmoke = 150.0;      // kNukeSmoke：蕈狀雲撐到第幾秒才散光（網頁版 52），kNukeThin：第幾秒開始變薄。導演 12-29：發亮久 3 倍，但「持續時間不變」。END、CAP_TAIL；引爆後 36 秒開始恢復
inline double DisturbSmooth(double x) { x = std::clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
inline double NukeShockR(double t) { return t <= 0.0 ? 0.0 : 2400.0 * std::pow(t, 0.72); }      // 衝擊波半徑（m）
// east、north：爆心（m，雲的座標＝世界 − 現在的風位移：洞固定在世界的爆心，雲從旁邊飄過去）；alt：爆心高度；t：引爆後幾秒。傳回 false＝現在沒有洞（震波還沒碰到雲，或已經恢復完）
// 洞的半徑、多久開多大同網頁版 hole()。36 秒後不再變大，雲慢慢流回來，洞從外往裡合，300 秒合完：再快的話雲每秒飄上百公尺，罩過鏡頭像突然起霧（12-29 ROG）；煙 150 秒散光時洞還有八成大，雲不會擋到蕈狀雲（網頁版是原地淡入、63.8 秒；導演 12-29 准的第 10 項，幾秒是【提案】）。
constexpr double kNukeBack = 300.0;
// 冷卻走到第幾秒：前 6 秒照真的時間，之後慢下來，第 198 秒才走到第 66 秒（原本全暗的那一刻），發亮剛好久 3 倍（導演 12-29）；煙 150 秒先散光，火光跟著煙一起沒
// 雲帽還剩幾成（著色器 NvMarch 的 keep 不算雜訊的那條線）：火光照海、雲、飛機照這個退，煙沒了光就沒了
inline double NukeLeft(double t) { const double g = std::clamp((t - kNukeThin) / (kNukeSmoke - kNukeThin), 0.0, 1.0); return 1.0 - DisturbSmooth(std::pow(g, 1.35) * 1.5 - 0.22); }
// 照在天空、雲、海、飛機上的橘光走到第幾秒：第 1 秒以後放慢，15 秒的樣子＝原本 5 秒、45 秒＝原本 14 秒（導演 12-29 15:50「橘黃、橘紅的光線要維持300%時間長度」，基準 82ae28c4）；最後照樣跟著煙在 150 秒內收完（NukeLeft）
inline double NukeGlowT(double t) { return t < 1.0 ? t : 1.0 + (t - 1.0) * 0.3; }
inline double NukeCool(double t) { return t < 6.0 ? t : 6.0 + (t - 6.0) * 0.3125; }
inline double NukeHoleR(double t, double dz) { const double rs = NukeShockR(std::min(t, kNukeRecover)); dz = std::max(300.0, std::abs(dz)); return rs > dz ? 22500.0 * std::tanh(1.1 * std::sqrt(rs * rs - dz * dz) / 22500.0) : 0.0; }
// up：這份天空的低雲整片移高了幾公尺（tools/ue/cloud_vol/raise_sky.py；0＝沒移高）。震波碰到低雲的高度、洞邊哪裡抬高都跟著移。跟 deep（0～1）放同一個數字：b[3]＝deep＋2×(up/8 m)，AzrDis_Set 拆開，每個讀的地方都不用多傳一格
// 低雲的洞緊跟著震波（sweep＝1，azr.Nuke.Sweep）【提案】：網頁版那條線後面慢下來，25 秒時震波到 24 公里、洞才 19 公里，洞邊的雲又只被推開兩成半，
//   離爆心 15 公里的雲震波掃過了還在，只往鏡頭挪 1.5 公里，剛好擋住火環（導演 12-30）。最大一樣收在網頁版的 22.5 公里
inline double NukeHoleSweep(double t, double dz) { const double rs = NukeShockR(std::min(t, kNukeRecover)); dz = std::max(300.0, std::abs(dz)); if (rs <= dz) return 0.0; const double r = 0.98 * std::sqrt(rs * rs - dz * dz); return r * std::pow(1.0 + std::pow(r / 22500.0, 8.0), -0.125); }
// 閃光把火球周圍的低雲當下蒸發（m）：不等震波跑到，火球前面才不會還卡著雲。閃光全白的 .5 秒內就燒到定位，看得到的時候洞邊不再跑，才不會有鋸齒（火球半徑 1.5 公里），約 3 秒震波追過去，之後和原本一樣。式子和 AzrCloudDisturb.ush 的 AzrDis_BurnR 相同【提案】
//   只讓雲消失、不推：試過讓推雲的洞提早開大，火球前面的雲會被擠成一條直邊的長方塊（12-31）
inline double NukeEvap(double t) { return t <= 0.0 || t >= 4.0 ? 0.0 : 4800.0 * (1.0 - std::exp(-t / 0.12)); }
// evap：閃光蒸發（azr.Nuke.Evap）；只有 sweep 時有
inline bool NukeHole(double east, double north, double alt, double t, CloudDisturb& o, double up = 0.0, bool sweep = false, bool evap = false)
{
	if (t < 0.0) return false;
	const double low = sweep ? NukeHoleSweep(t, 1700.0 + up - alt) : NukeHoleR(t, 1700.0 + up - alt), hot = sweep && evap ? NukeEvap(t) : 0.0, high = NukeHoleR(t, 7600.0 - alt), R = std::max(low, high); if (R < 1.0 && hot < 1.0) return false;
	const double s = 1.0 - DisturbSmooth((t - kNukeRecover) / (kNukeBack - kNukeRecover)), deep = DisturbSmooth(R / 600.0);
	if (s <= 0.0) return false;
	o.a[0] = float(east); o.a[1] = float(north); o.a[2] = float(std::max(low, 1.01)); { const double k = std::exp(-t / 20.0), q = std::clamp((k - 0.2) / 0.25, 0.0, 1.0), n = q * q * (3.0 - 2.0 * q); const double m = DisturbSmooth((k - 0.17) / 0.19); o.a[3] = float(std::max(sweep ? (1.8 - 0.68 * m) * low + 1500.0 - 300.0 * m : (1.8 - 0.35 * n) * low + 1500.0 - 700.0 * n, std::max(high > 1.0 ? 1.8 * high + 1500.0 : 0.0, 1.3 * hot))); }      // 影響到多遠，同 AzrDis_Reach
	o.b[0] = float(s); o.b[1] = float(0.7 * std::exp(-t / 20.0) + 0.3 + (sweep ? 2.0 : 0.0) + (hot > 0.0 ? 4.0 : 0.0));      /* 加 2、再加 4（閃光蒸發）＝記號，AzrDis_SetUp 拆開；推法在 AzrDis_Reach */ o.b[2] = float(high); o.b[3] = float(deep + 2.0 * std::round(up / 8.0));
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
inline bool NukeFire(double alt, double t, float& z, float rgb[3], float en[2] = nullptr, double day = 1.0)
{
	if (t < 0.0 || t >= kNukeSmoke) return false; const double g0 = NukeGlowT(t), u = NukeCool(g0);
	const double H = alt + 300.0 * std::min(1.0, t / 2.0) + 8000.0 * (1.0 - std::exp(-std::max(0.0, t - 0.8) / 10.0)), a = 300.0 + 900.0 * (1.0 - std::exp(-t / 8.0)), grow = std::min(1.0, t / 1.8);      // 雲帽中心高度、雲帽厚度
	const double fl = t < 0.04 ? t / 0.04 : 0.88 * std::exp(-(t - 0.04) / 0.76) + 0.12 * std::exp(-(g0 - 0.04) / 2.0), ball = std::min(1.0, t / 0.12) * std::exp(-g0 / 4.0);
	const double cap = std::min(1.0, t) * (0.4 + 0.6 * std::exp(-std::max(0.0, u - 6.0) / 12.0)) * (1.0 - DisturbSmooth((u - 16.0) / 50.0)) * NukeLeft(t);      // 跟著立體煙的熱度一起亮、一起退，煙散多少光就少多少，136 秒收完（導演 12-29「維持發亮久300%」「持續時間不變」）
	const double glow = std::max(ball > 0.01 ? ball : 0.0, cap);
	z = float(std::max(alt + 140.0, H - 150.0) + a * 0.48 * DisturbSmooth((t - 0.4) / 4.6));
	// 前幾秒加亮：火球在雲層底下時，雲要從裡面亮起來。退得比網頁版慢（3 → 5 秒）：白天 8 秒後雲就只剩太陽的白，金橘色不見了【提案】
	const double f = fl * 2.8 * 5.0, g = glow * (0.28 + 1.1 * std::exp(-u / 5.0)) * 5.0; if (en) { en[0] = float(f); en[1] = float(g); }
	const double warm = DisturbSmooth((t - 0.5) / 1.5);      // 閃光的尾巴從白轉金橘，火光的藍收小；7 秒後火光變弱，綠要多一點，不然淡淡的紅加在偏藍的雲上就是粉白。前面亮的時候綠多了會變檸檬黃（ROG 12-29 爆後 1.5～15 秒）【提案】
	rgb[0] = float(f + g); rgb[1] = float(f * (0.95 - 0.47 * warm) + g * (1.0 - 0.25 * DisturbSmooth((t - 20.0) / 60.0)) * (0.35 + day * (0.19 * DisturbSmooth((g0 - 7.0) / 7.0) - 0.06))); rgb[2] = float(f * (0.87 - (0.62 + 0.15 * day) * warm) + g * (0.14 - 0.09 * day)); return true;
}
}
