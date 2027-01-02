// AzrPlaneFx：F-14 的後燃器、翼尖尾跡、機翼水氣、穿音速水氣的強度公式，照搬網頁 src/render/（Afterburner.ts、GameView.ts、wingVapor.ts、Effects.ts）。純 C++，g++ 測得到
//   所有東西都只看「這條路線在這一刻的狀態」，不累積：同一秒永遠長一樣，錄影可以跳著看，也不會因為格率不同而變多變少。
#pragma once
#include "AzrPlanePath.h"

namespace azrw::plane
{
// ---- 後燃器（Afterburner.ts afterburnerParams 原式；r＝噴流半徑，F-14 .55 m）
struct Burner { double len = 0, wide = 1, core = 0, mantle = 0, dry = 0, diaGain = 0, diaSpace = 1, diaCount = 1, flow = 0, gain = 0, halo = 0, haloR = 0, inner = 0, heat = 0; bool visible = false; };
inline constexpr double kDiaStep = 0.88, kDiaSize = 0.80;      // 亮點每往後一格：間距、大小剩幾成（導演 12-27「越遠要越淡越小」；網頁兩個都是 1、後面的圓盤 1 − .07 × 格）。亮度在 AzrAircraftFx.ush
inline Burner BurnerAt(double r, double throttle, double ab, double altM, double night)
{
	Burner b; const double thr = Clamp(throttle, 0, 1), a = Clamp(ab, 0, 1), n = Clamp(night, 0, 1), altK = Clamp(1 - std::exp(-std::max(0.0, altM) / 8500), 0, 1), dryLen = r * (2.4 + 5 * thr), dryK = Smooth(.12, 1, thr);
	b.len = dryLen + std::max(0.0, r * 20 * (1 + .25 * altK) - dryLen) * std::pow(a, 1.25); b.wide = (1 + .12 * a + .35 * altK * a) * (1 + .2 * std::sin(3.141592653589793 * a)); b.dry = .4 * dryK * (1 - a);
	b.core = .22 * Smooth(.5, 1, thr) * (1 - a) + a * (.85 + .15 * thr); b.mantle = std::pow(a, .8) * (.75 + .25 * thr); b.diaSpace = r * 2 * (.75 + .6 * thr + .25 * a) * (1 + .9 * altK); b.diaCount = (1.5 + 3.5 * thr * a) * (1 - .35 * altK);
	b.diaGain = a * (.45 + .55 * thr) * (1 - .4 * altK); b.flow = 60 + 140 * thr + 220 * a; b.gain = .62 + .38 * n; b.halo = a * (.1 + .9 * n); b.haloR = r * 7;
	b.inner = ((.3 + .15 * altK) * dryK * (1 - a) + a * (.7 + .3 * thr) * (1 + .15 * altK)) * (1 + .2 * n); b.heat = .4 * dryK * (1 - a) + a * (.7 + .3 * thr); b.visible = b.core + b.mantle + b.dry + b.halo > .003; return b;
}

/** 天有多黑（0 白天～1 夜裡），看太陽仰角：網頁 AtmosphereCycle.ts daylight 原式 */
inline double NightAt(double sunElDeg) { return 1 - Smooth(-.15, .34, std::sin(sunElDeg * .017453292519943295)); }

/** 白天到入夜的機身補光（網頁 45.28 skinFill＝天光 × 1.6 ＋ 直射 × .4，晴天）：用網頁原程式 skyLight.ts 每個太陽仰角算出來的（tools/ue/f14/day_fill_table.ts），中間直線內插。太陽 −6 度以下由 AircraftNight 的 fill 接手 */
inline V3 DayFill(double el)
{
	static const double T[11][4] = {{-6, .02, .036, .092}, {-4.11, .108, .075, .114}, {-1.37, .611, .169, .133}, {1.37, 1.451, .265, .171}, {4.11, 2.070, .678, .362}, {8.22, 2.586, 1.283, .768}, {13.68, 2.872, 1.603, 1.078}, {20.46, 3.042, 1.990, 1.510}, {31.16, 3.104, 2.790, 2.469}, {37.68, 3.104, 2.987, 2.720}, {46.45, 3.104, 3.010, 2.740}};
	int i = 0; while (i < 9 && el > T[i + 1][0]) i++; const double k = Clamp((el - T[i][0]) / (T[i + 1][0] - T[i][0]), 0, 1), w = Smooth(-6, -1, el);
	return V3{T[i][1] + (T[i + 1][1] - T[i][1]) * k, T[i][2] + (T[i + 1][2] - T[i][2]) * k, T[i][3] + (T[i + 1][3] - T[i][3]) * k} * w;
}

/** 白天到入夜的半球光（網頁 HemisphereLight，晴天）：前三個＝天那邊、後三個＝地那邊。來源同 DayFill；太陽 −6 度以下不給（夜裡那組已經對過） */
inline void DayHemi(double el, V3& sky, V3& ground)
{
	static const double T[10][7] = {{-4.11, 0.068, 0.047, 0.071, 0.016, 0.02, 0.037}, {-1.37, 0.38, 0.106, 0.083, 0.047, 0.031, 0.04}, {1.37, 0.331, 0.135, 0.106, 0.029, 0.037, 0.058}, {4.11, 0.292, 0.232, 0.211, 0.013, 0.046, 0.092}, {8.22, 0.295, 0.337, 0.371, 0.007, 0.05, 0.121}, {13.68, 0.278, 0.352, 0.423, 0.007, 0.05, 0.121}, {20.46, 0.269, 0.363, 0.453, 0.007, 0.05, 0.121}, {31.16, 0.262, 0.363, 0.462, 0.007, 0.05, 0.121}, {37.68, 0.262, 0.363, 0.462, 0.007, 0.05, 0.121}, {46.45, 0.262, 0.363, 0.462, 0.007, 0.05, 0.121}};
	int i = 0; while (i < 8 && el > T[i + 1][0]) i++; const double k = Clamp((el - T[i][0]) / (T[i + 1][0] - T[i][0]), 0, 1), w = Smooth(-6, -1, el); const auto M = [&](int c) { return (T[i][c] + (T[i + 1][c] - T[i][c]) * k) * w; };
	sky = {M(1), M(2), M(3)}; ground = {M(4), M(5), M(6)};
}
/** 白天到入夜機身映到的天空（網頁 skyLight.ts envParams × envMul .35 × envIntensity，晴天）：天頂、地平線、海、太陽四個顏色。只看太陽仰角 */
inline void DaySky(double el, V3 (&c)[4])
{
	static const double T[14][13] = {{-4.11, 0.0095, 0.0059, 0.0109, 0.0222, 0.0146, 0.0216, 0.0014, 0.0038, 0.0085, 0, 0, 0}, {-1.37, 0.0732, 0.0253, 0.0272, 0.1525, 0.0365, 0.0266, 0.0016, 0.0063, 0.014, 0.0019, 0, 0}, {0, 0.07, 0.0276, 0.0347, 0.1752, 0.0395, 0.0269, 0.0019, 0.0084, 0.0193, 0.178, 0.0043, 0.0001}, {1.37, 0.0472, 0.0307, 0.05, 0.1717, 0.0539, 0.0352, 0.0021, 0.0109, 0.0252, 0.549, 0.029, 0.0007}, {2.33, 0.0345, 0.0345, 0.0673, 0.1719, 0.072, 0.0474, 0.0023, 0.013, 0.0306, 0.7385, 0.0721, 0.0025}, {4.11, 0.0188, 0.0401, 0.1163, 0.1831, 0.1163, 0.088, 0.0026, 0.0174, 0.041, 1.0185, 0.1947, 0.0155}, {5.48, 0.0122, 0.0438, 0.1567, 0.1939, 0.1548, 0.1345, 0.0028, 0.0203, 0.0485, 1.1774, 0.304, 0.039}, {8.22, 0.0081, 0.0465, 0.2022, 0.2044, 0.2067, 0.2067, 0.003, 0.0228, 0.0547, 1.2, 0.4218, 0.0987}, {13.68, 0.0081, 0.0465, 0.2022, 0.1888, 0.2232, 0.2557, 0.003, 0.0228, 0.0547, 1.2, 0.5144, 0.1982}, {20.46, 0.0081, 0.0465, 0.2022, 0.176, 0.2329, 0.288, 0.003, 0.0228, 0.0547, 1.2, 0.6474, 0.3607}, {24.5, 0.0081, 0.0465, 0.2022, 0.1719, 0.2354, 0.2964, 0.003, 0.0228, 0.0547, 1.2, 0.8069, 0.5545}, {31.16, 0.0081, 0.0465, 0.2022, 0.1698, 0.2354, 0.2992, 0.003, 0.0228, 0.0547, 1.2, 0.9873, 0.7734}, {37.68, 0.0081, 0.0465, 0.2022, 0.1698, 0.2354, 0.2992, 0.003, 0.0228, 0.0547, 1.2, 1.0755, 0.8855}, {46.45, 0.0081, 0.0465, 0.2022, 0.1698, 0.2354, 0.2992, 0.003, 0.0228, 0.0547, 1.2, 1.0856, 0.8945}};
	int i = 0; while (i < 12 && el > T[i + 1][0]) i++; const double k = Clamp((el - T[i][0]) / (T[i + 1][0] - T[i][0]), 0, 1); const auto M = [&](int n) { return T[i][n] + (T[i + 1][n] - T[i][n]) * k; };
	for (int n = 0; n < 4; n++) c[n] = {M(1 + n * 3), M(2 + n * 3), M(3 + n * 3)};
}
/** 網頁的太陽照到飛機多亮、什麼顏色（晴天，three.js 的燈 × 顏色；skyLight.ts sceneLights）。太陽 −1.4 度以下是 0 */
inline V3 DaySun(double el)
{
	static const double T[12][4] = {{-1.37, 0.008, 0, 0}, {0, 0.774, 0.019, 0}, {1.37, 2.303, 0.122, 0.003}, {2.33, 3.023, 0.295, 0.01}, {4.11, 4.006, 0.766, 0.061}, {5.48, 4.548, 1.174, 0.151}, {8.22, 5.285, 1.858, 0.435}, {13.68, 6.066, 2.601, 1.002}, {20.46, 6.53, 3.523, 1.963}, {24.5, 6.694, 4.501, 3.093}, {37.68, 6.71, 6.014, 4.952}, {46.45, 6.71, 6.071, 5.002}};
	int i = 0; while (i < 10 && el > T[i + 1][0]) i++; const double k = Clamp((el - T[i][0]) / (T[i + 1][0] - T[i][0]), 0, 1); return V3{T[i][1] + (T[i + 1][1] - T[i][1]) * k, T[i][2] + (T[i + 1][2] - T[i][2]) * k, T[i][3] + (T[i + 1][3] - T[i][3]) * k};
}

/** 只照飛機的夜間月光，整組照網頁 src/render/skyLight.ts aircraftNight（數值、公式、方向都一樣；檢查：tools/ue/f14/night_parity_test.cpp）
 *    46.75 導演：「夜晚飛機太暗，要反射月光；夜裡飛機要比地面亮很多很多」、46.76 導演：「太亮了，降低40%亮度」。
 *    太陽 10 度以上全部沒有作用；太陽 −1 度以上沿太陽那側、帶日光色，−8 度以下轉成月亮那側、冷白月光；仰角至少墊到約 24 度。
 *  fill 機身補光（網頁 45.28 skinFill，導演：「追尾視角時自機暗暗的，打個自帶光」）：天光 × 1.6 ＋ 直射 × .4，太陽 −6 度以下和網頁一樣；−1 度以上由 DayFill 給
 *  dir 朝光源（北、東、上）；col 強度×顏色（網頁單位：1＝畫面剛好白）；amb 四周實景的倍率；dirK 引擎太陽、月亮照到機身的倍率。storm＝網頁 cgStorm（晴 0、多雲 .45、陰雨 1）：只照飛機的月光減六成、場景月光減八成 */
struct NightLight { V3 dir{0, 0, 1}, col{0, 0, 0}, fill{0, 0, 0}; double amb = 1, dirK = 1, moon = 0, moonK = 0; };      // moon＝場景月光照機身幾成（網頁 moonLight 的 k）；moonK＝再扣掉雲擋住的（mw）
inline NightLight AircraftNight(const V3& sun, const V3& moon, double storm = 0)
{
	// 網頁的日光色（晴天預設 × 下午暖色 × 大氣透射）調成亮度 .86，太陽 0～11 度每半度一格；由網頁程式算出來
	static const double Sun[23][3] = {{3.76935, 0.08190, 0.00089}, {3.76935, 0.08190, 0.00089}, {3.62153, 0.12570, 0.00225}, {3.45213, 0.17585, 0.00427}, {3.26034, 0.23260, 0.00689}, {3.07852, 0.28632, 0.01010}, {2.92312, 0.33205, 0.01469}, {2.78188, 0.37349, 0.02009}, {2.63477, 0.41649, 0.02733}, {2.53393, 0.44569, 0.03499}, {2.43166, 0.47514, 0.04446}, {2.35434, 0.49727, 0.05293}, {2.30183, 0.51182, 0.06338}, {2.24956, 0.52638, 0.07312}, {2.19721, 0.54083, 0.08407}, {2.17023, 0.54781, 0.09441}, {2.14373, 0.55486, 0.10256}, {2.14192, 0.55439, 0.11257}, {2.11595, 0.56153, 0.11832}, {2.11462, 0.56118, 0.12576}, {2.11321, 0.56080, 0.13360}, {2.11248, 0.56061, 0.13767}, {2.13630, 0.55294, 0.14350}};
	const double el = std::asin(Clamp(sun.z, -1, 1)) * 57.29577951308232, w = (1 - Smooth(-4, 10, el)) * (1 - .6 * storm), f = 1 - Smooth(-8, -1, el);
	const double tN = Clamp((-6 - el) / 6, 0, 1), up = Clamp((moon.z - .01) / .2, 0, 1), sceneK = tN * tN * (3 - 2 * tN) * up * up * (3 - 2 * up), k = 1 - (.18 * (1 - Smooth(6, 10, el)) + (.4 - .18) * (1 - Smooth(-6, -1, el)));
	const double e = Clamp(el * 2, 0, 22); const int i = std::min(int(e), 21); const double t = e - i, g = (3.0 + 1.6 * (1 - sceneK) * f) * w * k;
	const auto C = [&](int c, double m) { return Mix(Mix(Sun[i][c], Sun[i + 1][c], t), m, f) * g; };
	NightLight o; o.dir = Unit(Unit({moon.x, moon.y, std::max(moon.z, .42)}) * f + Unit({sun.x, sun.y, std::max(sun.z, .42)}) * (1 - f)); o.col = {C(0, .78), C(1, .87), C(2, 1.0)}; o.amb = (1 + 2.2 * w) * k; o.dirK = k;
	// 夜裡的天光色 × .36 × .8 × π × 1.6，場景月光色 (.55, .68, 1) × .24 × 1.2 × π × .4，都再乘夜間倍率 amb。
	o.moon = sceneK; const double fw = 1 - Smooth(-6, -1, el), fh = .36 * .8 * 3.141592653589793 * 1.6, fm = .24 * 1.2 * 3.141592653589793 * .4 * (o.moonK = sceneK * (1 - .8 * storm)); o.fill = (V3{.009721217, .023153366, .061246054} * (fh * fw) + V3{.55, .68, 1.0} * (fm * fw)) * o.amb; return o;
}

// ---- 水氣的強度。Hum＝空氣濕度（網頁：晴 .8、陰 1、雨 1.25）；F-14 最大過載 8
constexpr double MaxG = 8;
inline double DynQ(const PlaneState& s) { return Clamp(std::exp(-std::max(0.0, s.pos.z) / 8500) * std::pow(s.speed / 230, 2), 0, 2.2); }
inline double WingVapor(const PlaneState& s, double Hum)      // 機翼、機背上的水氣（wingVapor.ts vaporStrength），.05 以下沒有
{
	const double sp = Clamp((s.speed - 125) / 110, 0, 1), ld = Clamp((std::fabs(s.nG) - MaxG * .45 * (1 - .25 * Clamp(DynQ(s) - .6, 0, 1))) / (MaxG * .4), 0, 1); return sp * std::min(1.3, std::max(Clamp((s.alphaDeg - 7) / 11, 0, 1), ld * .85) * (s.highG > .5 ? 1.35 : 1) + (s.highG > .5 ? .25 : 0)) * Clamp(Hum, .8, 1.25);
}
inline double Wet(const PlaneState& s, double Hum) { return Clamp(Hum - Clamp((s.pos.z - 6000) / 6000, 0, .5), .4, 1.3); }
inline double TipVapor(const PlaneState& s, double Hum, int side, double t)      // 翼尖尾跡（GameView.ts tipK）：看這一側機翼的升力，滾轉時只有上升那一側拉出來
{
	const double qn = DynQ(s), wet = Wet(s, Hum), th = MaxG * (.58 - .12 * (wet - 1)) * (1 - .4 * Clamp(qn - .5, 0, 1.2)), base = Clamp((qn - 1.05) / .6, 0, 1) * Clamp(wet - .75, 0, .5) * .5, g = std::max(0.0, std::fabs(s.nG) - side * s.rollK * 5.5 * qn);
	const double flick = .82 + .18 * std::sin(t * 23 + 1.7) * std::sin(t * 7.3 + 1); return Clamp((s.speed - 120) / 80, 0, 1) * std::max({Clamp((g - th) / (MaxG * .3), 0, 1), s.highG > .5 && std::fabs(s.nG) > 3 ? .55 : 0, base}) * Clamp(wet, .6, 1.3) * flick * 1.5;
}
inline double SonicVapor(const PlaneState& s, double Hum)      // 穿音速：機身中段一圈
{
	const double M = s.speed / (340 - .004 * std::max(0.0, s.pos.z)); return Clamp(1 - std::fabs(M - .99) / .065, 0, 1) * Clamp((Wet(s, Hum) - .7) / .4, 0, 1) * Clamp(1.4 - s.pos.z / 6000, 0, 1);
}
/** 音爆傘濃淡：接近音速淡淡一層；突破後 .12 秒最濃，3.9 秒淡出。Since＝突破音速後幾秒（沒有突破給很大的數） */
inline double BoomCone(const PlaneState& s, double Since) { const double m = s.speed / 340, pre = m < 1 ? Clamp((m - .96) / .04, 0, 1) * .35 : 0, bu = Since < 0 ? 0 : Since < .12 ? Since / .12 : std::max(0.0, 1 - (Since - .12) / 3.9); return std::max(pre, bu); }

// ---- 煙團：每個噴發點每秒噴固定顆數，第 k 顆的時刻、抖動、壽命都由 (噴發點, k) 決定
inline double Rand(unsigned a, unsigned b, unsigned c) { unsigned h = a * 0x9E3779B1u ^ b * 0x85EBCA77u ^ c * 0xC2B2AE3Du; h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 12; h *= 0x297A2D39u; h ^= h >> 15; return h / 4294967296.0; }
struct PuffKind { double vx, vy, life0, life1, s0, s1, aK, aMax, drag; };
inline constexpr PuffKind PuffWing{1, 2.5, .2, .36, 2.0, 5.4, .62, .9, .6}, PuffTail{1, 2, .18, .3, 1.5, 4.2, .58 * .75, .85, .6}, PuffFin{1, 2, .18, .3, 1.5, 4.2, .58 * .55, .85, .6}, PuffSonic{0, 0, .1, .18, 2.2, 4.5, .5, .5, .4};
inline double PuffSize(double a, double b, double t) { return a + (b - a) * (1 - (1 - t) * (1 - t)); }
inline double PuffFade(double t) { return (1 - t) * (1 - t * .3) * Smooth(0, 1, t * 12); }      // 淡入照網頁 46.82 的 fadeIn：從 0 開始，不會一冒出來就有兩成五
/** 音爆什麼時候炸（網頁 Sim.ts updateBooms）：降到 .95 馬赫以下、而且離上次過了 20 秒才準備好；到 1 馬赫炸一次。導演 42.14：「音爆後面還有兩三次較弱的」 */
struct BoomOnce { bool armed = false; double since = 99; bool Step(double speed, double dt) { since += dt; const double m = speed / 340; if (m < .95 && since > 20) armed = true; else if (armed && m >= 1) { armed = false; since = 0; return true; } return false; } };
/** 畫出來的音爆傘濃淡（導演 12-30：減速後、第二次破音速都要慢慢淡掉；網頁版是固定 3.9 秒、第二次一格就沒了）。
 *  第一次破音速、速度留在 .96 馬赫以上：和 BoomCone 同值，只有剛到 1 馬赫的前幾格不同：網頁版那一格舊的霧歸零、炸開的霧從 0 長起，整團白霧會不見一格再回來；這裡讓舊的霧接著淡，直到炸開的那團蓋過它（12-31 查證抓到）。.96 掉到 .90 跟著速度變淡；要一下子不見的，每 .25 秒剩約三成七，約 1.5 秒看不見【.90、.25 是提案】
 *  傘有好幾層疊在一起，I 剩 .03 畫面上還有三成濃，所以淡出的尾巴要一路收到 .0005，不能用直線收（12-30 雲端看到最後 .1 秒突然不見） */
struct BoomFade
{
	double now = 0; bool bSoft = false, bBurst = false;      // bSoft＝正在補的淡出；bBurst＝上一格就是原本 3.9 秒那條
	double down = -1; bool bOver = false;      // 從音速以上減速掉回來幾秒（−1＝不是）。網頁版那一格直接從 0 跳到 .35，機頭前整團白霧跳出來；這裡用 kRise 秒漸漸變濃，加速通過的樣子不變【1 秒是提案】
	static constexpr double kRise = 1;
	double Step(const PlaneState& s, double Since, double dt)
	{
		const double m = s.speed / 340; if (m >= 1) { bOver = true; down = -1; } else if (bOver) { bOver = false; down = 0; } else if (down >= 0) down = m < .96 ? -1 : down + dt;
		PlaneState Still; const double bu = BoomCone(Still, Since), slow = Clamp((s.speed / 340 - .9) / .06, 0, 1), pre = BoomCone(s, 99) * (down < 0 ? 1 : Smooth(0, 1, down / kRise)), to = std::max(pre, bu * slow), left = now * std::exp(-std::max(dt, 0.0) / .25);
		const bool bAsWas = slow >= 1 && bBurst; bSoft = !bAsWas && left > to; bBurst = slow >= 1 && !bSoft && bu > 0 && bu >= pre;
		return now = bSoft ? left : to;
	}
	bool Seen() const { return now > (bSoft ? .0005 : .005); }
};
constexpr double PuffAmount = 1.0 / 3;      // 47.03 導演：顆數是 46.87 的三分之一，大小、濃度不變
}  // namespace azrw::plane
