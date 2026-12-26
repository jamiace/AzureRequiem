// 網頁版的天色隨時刻變化：整段照搬 src/render/AtmosphereCycle.ts 的 solarLighting、sunTransmit 和 src/render/skyLight.ts 的 skyBlend（solarMix＝1，正常關卡時間會走），
// 再套 src/render/WorldView.ts 的 SMOKE_LIGHT（煙受的光）和 scene.fog（遠方霧）。核對：tools/ue/cloud_disturb/skyblend_test.sh 直接跑網頁原碼比對
// 和網頁唯一不同：網頁的太陽高度由「時刻 → 固定的春分軌道」算，這裡用遊戲裡太陽真正的高度（同 WebGroundAmbientLux），煙才會和天空對得上
#pragma once
#include <algorithm>
#include <cmath>
#include "AzrWebSky.h"
namespace azrw {
// WorldView.ts 的 WEATHER 裡煙和霧用到的欄位，色碼是 sRGB
struct WebWeatherLook { unsigned sunColor, horizon, fog; double sunIntensity, ambient, fogNear, fogFar, rain, humidity; };      // humidity：main.ts，核爆用
constexpr WebWeatherLook kWebClear{0xfff4e0, 0xb9d6ee, 0xb4d0e8, 1.78, 0.215, 14000, 110000, 0, 0.8};
constexpr WebWeatherLook kWebCloudy{0xf2f0ea, 0xc8d2dc, 0xc0cbd6, 1.07, 0.523, 7000, 68000, 0, 1.0};
constexpr WebWeatherLook kWebStorm{0xcfd6dc, 0x8c969e, 0x87919a, 0.884, 0.677, 2200, 30000, 1, 1.25};

inline double WebEase01(double t) { t = std::clamp(t, 0.0, 1.0); return t * t * (3 - 2 * t); }
inline double WebLerp(double a, double b, double t) { return a + (b - a) * t; }
inline Rgb WebHex(unsigned h) { return {(h >> 16 & 255) / 255.0, (h >> 8 & 255) / 255.0, (h & 255) / 255.0}; }
inline Rgb WebMix(const Rgb& a, const Rgb& b, double t) { return {WebLerp(a.r, b.r, t), WebLerp(a.g, b.g, t), WebLerp(a.b, b.b, t)}; }
inline Rgb WebRound8(const Rgb& c) { const auto q = [](double v) { return std::floor(std::clamp(v * 255.0, 0.0, 255.0) + 0.5) / 255.0; }; return {q(c.r), q(c.g), q(c.b)}; }      // three.js 的 getHex

// sunTransmit：每 0.25° 一格的表，格子之間直線內插；相對於仰角 25°，最多 1
inline Rgb WebSunTransmit(double elDeg)
{
	const auto at = [](int i) { return WebAtmTransmittance(std::sin(i * 0.25 * 3.14159265358979323846 / 180.0), 0.5); };
	const double f = std::clamp(elDeg, 0.0, 90.0) / 0.25; const int i = std::min(359, static_cast<int>(f));
	const Rgb ref = at(100), a = at(i), b = at(i + 1);
	const auto rel = [](double v, double r) { return std::min(1.0, v / r); };
	return WebMix({rel(a.r, ref.r), rel(a.g, ref.g), rel(a.b, ref.b)}, {rel(b.r, ref.r), rel(b.g, ref.g), rel(b.b, ref.b)}, f - i);
}

struct WebSolar { double direct, warm, ambDay, glow; Rgb tint; };
inline WebSolar WebSolarLighting(double elDeg)
{
	const auto ss = [](double a, double b, double x) { return WebEase01((x - a) / (b - a)); };
	const double y = std::sin(elDeg * 3.14159265358979323846 / 180.0);
	const Rgb tr = WebSunTransmit(std::max(elDeg, 0.5)); const double peak = std::max({tr.r, tr.g, tr.b});
	return {peak * ss(-1.5, 1.5, elDeg), WebEase01(y / 0.38) * (1 - WebEase01((y - 0.1) / 0.54)), ss(-6, 8, elDeg), ss(-6, 0, elDeg), {tr.r / peak, tr.g / peak, tr.b / peak}};
}

struct WebSmokeLook { Rgb sun, amb, fog; double fogNear, fogFar, humidity; };
// 天氣 a → b（mix 已經緩動過）、太陽高度 elDeg
inline WebSmokeLook WebSkyBlendSmoke(const WebWeatherLook& a, const WebWeatherLook& b, double mix, double elDeg)
{
	const WebSolar s = WebSolarLighting(elDeg);
	const auto tint = [&](unsigned x, unsigned y, unsigned night) { return WebRound8(WebMix(WebMix(WebHex(x), WebHex(y), mix), WebHex(night), 1 - s.ambDay)); };
	Rgb sun = WebMix(WebMix(WebHex(a.sunColor), WebHex(b.sunColor), mix), WebHex(0xff995e), s.warm * 0.85);
	sun = WebRound8({sun.r * s.tint.r, sun.g * s.tint.g, sun.b * s.tint.b});
	const Rgb horizon = tint(a.horizon, b.horizon, 0x192a46);
	const double sunI = WebLerp(a.sunIntensity, b.sunIntensity, mix) * s.direct, ambient = WebLerp(0.36, WebLerp(a.ambient, b.ambient, mix), s.ambDay), dim = 1 - 0.3 * WebLerp(a.rain, b.rain, mix);
	const double ks = std::clamp(sunI * 0.4, 0.22, 0.75) * dim, ka = std::clamp(0.42 + ambient * 0.45, 0.45, 0.8) * dim;
	return {{sun.r * ks, sun.g * ks, sun.b * ks}, {horizon.r * ka, horizon.g * ka, horizon.b * ka}, tint(a.fog, b.fog, 0x162638), WebLerp(a.fogNear, b.fogNear, mix), WebLerp(a.fogFar, b.fogFar, mix), WebLerp(a.humidity, b.humidity, mix)};
}
}  // namespace azrw
