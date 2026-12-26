// AzrToneCore.h：Unreal 的調色曲線（灰階）和它的反函數。網頁搬來的火焰、爆炸、夜裡機身要「在螢幕上」和網頁一樣亮，就得先知道 Unreal 的調色會把它變成多亮，再反算回去。
//   式子照引擎 PostProcessCombineLUTs.usf ColorCorrectAll、TonemapCommon.ush FilmToneMap（不含跨顏色的部分），參數由 TrueSunShadowSoft(太陽仰角) 給，和 AzrWeatherDirector.cpp 設給後製的是同一組。
//   沒算進去：黃昏的局部曝光、泛光、色溫。核對：tools/ue/f14/tone_check.py（同一個 F-14 夜景，四塊機身兩種亮度，算的和拍的差 4～25%）
#pragma once
#include <algorithm>
#include <cmath>
#include "Core/AzrTrueSun.h"

namespace azrw
{
inline double ToneFwd(double x, const TrueSunShadowGrade& g)
{
	constexpr double Slope = .88, White = .04;      // 引擎預設 FilmSlope、FilmWhiteClip；FilmBlackClip 0
	x = std::max(x, 1e-9); const auto Con = [&](double k) { return .18 * std::pow(x / .18, k); }; const auto SS = [](double t) { t = std::clamp(t, 0.0, 1.0); return t * t * (3 - 2 * t); };
	const double gain = .2126 * g.gain[0] + .7152 * g.gain[1] + .0722 * g.gain[2], ws = 1 - SS(x / g.shadowsMax), y = Con(g.mid * g.contrast) * gain * ws + Con(g.mid) * (1 - ws);
	const double ts = 1 - g.filmToe, hs = 1 + White - g.filmShoulder, bt = .18 / ts - 1, tm = std::log10(.18) - .5 * std::log((1 + bt) / (1 - bt)) * (ts / Slope), sm = (1 - g.filmToe) / Slope - tm, hm = g.filmShoulder / Slope - sm;
	const double L = std::log10(std::max(y, 1e-12)), st = Slope * (L + sm), tc = L < tm ? 2 * ts / (1 + std::exp(-2 * Slope / ts * (L - tm))) : st, hc = L > hm ? 1 + White - 2 * hs / (1 + std::exp(2 * Slope / hs * (L - hm))) : st;
	double t = std::clamp((L - tm) / (hm - tm), 0.0, 1.0); if (hm < tm) t = 1 - t; t = (3 - 2 * t) * t * t; return std::max(0.0, tc + (hc - tc) * t);
}
/** 著色器用的兩張表：各 8 點、以 2 為底等距。F：場景亮度 2^(−9＋i×11/7) → log2(螢幕亮度／場景亮度)；I：螢幕亮度 2^(−9＋i×9/7) → log2(場景亮度／螢幕亮度)。螢幕亮度最多反算到 .96 */
struct ToneTable { double f[8], i[8]; };
inline ToneTable MakeToneTable(double sunElDeg)
{
	const TrueSunShadowGrade g = TrueSunShadowSoft(sunElDeg); ToneTable T;
	for (int k = 0; k < 8; k++)
	{
		const double x = std::pow(2.0, -9 + k * 11 / 7.0); T.f[k] = std::log2(std::max(ToneFwd(x, g), 1e-6) / x);
		const double d = std::pow(2.0, -9 + k * 9 / 7.0), want = std::min(d, .96); double lo = -14, hi = 5; for (int n = 0; n < 40; n++) { const double m = .5 * (lo + hi); (ToneFwd(std::pow(2.0, m), g) < want ? lo : hi) = m; }
		T.i[k] = lo - std::log2(d);
	}
	return T;
}
}  // namespace azrw
