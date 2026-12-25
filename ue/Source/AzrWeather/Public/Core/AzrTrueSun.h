// 真的太陽光（純 C++，不依賴 UE；azr.CloudVol 1 時用）：燈的角度與亮度、六個方向的天空亮度、曝光。全部只由太陽、月亮在哪決定，沒有哪個時刻另外調色。
//   和離線工具 tools/ue/sunlight/light.py 同一套算式；改了要兩邊一起改（tools/ue/sunlight/true_sun_test.cpp 對得起來才算）。數值全部【提案】。
#pragma once

namespace azrw {

struct TrueSunLight {
  double sunElevationDeg = 0;      // 太陽燈要擺的仰角（低於 −6.5 度時停在 −6.5，改用亮度往下降）
  double sunLux = 0;
  double moonLux = 0;
  double sky[6][3] = {};           // 天空亮度（cd/m²）：上、下、＋U、−U、−V、＋V（U、V＝固定立體雲貼圖的兩軸，世界方位 294.9、24.9 度）
  double ev100 = 0;                // 固定曝光
};

inline constexpr double kTrueSunMoonColor[3] = {.70, .84, 1.15};      // 月光顏色（和雲、天空同一個）
inline constexpr double kTrueSunCloudScale = 2.331;                   // Cloud Scattered Luminance Scale（太陽、月亮都是）
inline constexpr double kTrueSunShadowKm = 20.0, kTrueSunShadowSamples = 2.4;      // 引擎的底是 10 點 × 倍率
// 大氣（每公里）：接近螢幕三原色的波長；引擎預設 680／550／440 nm 日落後會發桃紅
inline constexpr double kTrueSunRayleigh[3] = {.0068, .0135, .0300}, kTrueSunMie[3] = {.80, 1.0, 1.30}, kTrueSunOzone[3] = {.00268, .00188, .0002};
inline constexpr double kTrueSunMieScatter = .003, kTrueSunMieAbsorb = .0003;
inline constexpr double kTrueSunContrast = 1.12, kTrueSunSaturation = 1.12;

/** 角度全部是度，方位從正北順時針 */
TrueSunLight ComputeTrueSun(double sunAzDeg, double sunElDeg, double moonAzDeg, double moonElDeg);

}  // namespace azrw
