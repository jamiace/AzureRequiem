#include "Core/AzrTrueSun.h"

#include <algorithm>
#include <cmath>

namespace azrw {
namespace {
#include "AzrTrueSunTable.inc"

constexpr double kDeg = 3.14159265358979323846 / 180.0;
constexpr double kHoldEl = -5.0;      // 引擎的天空從這裡往下掉得比真的快
constexpr double kUAxisAz = 294.9;

// 查表（亮度跨好幾個數量級，取對數內插）
void Row(double el, double out[24]) {
  el = std::clamp(el, kTrueSun[0][0], kTrueSun[kTrueSunRows - 1][0]);
  int i = 0;
  while (i < kTrueSunRows - 2 && kTrueSun[i + 1][0] < el) i++;
  const double t = (el - kTrueSun[i][0]) / (kTrueSun[i + 1][0] - kTrueSun[i][0]);
  for (int c = 0; c < 24; c++) out[c] = std::exp(std::log(kTrueSun[i][c + 1]) * (1 - t) + std::log(kTrueSun[i + 1][c + 1]) * t);
}

// 一盞光（太陽或月亮）照亮的天空，轉到固定的四個水平方向
void AddSky(double az, double el, double lux, const double col[3], TrueSunLight& o, double& meter) {
  if (lux <= 0) return;
  double r[24];
  Row(el, r);
  static const double lum[3] = {.2126, .7152, .0722};
  for (int c = 0; c < 3; c++) {
    const double k = lux * col[c], *q = r + 6 + c;
    o.sky[0][c] += k * r[c];
    o.sky[1][c] += k * r[3 + c];
    double h[5];      // 五個方位的值 → 餘弦級數（左右對稱），任何方位都查得到
    for (int n = 0; n < 5; n++) {
      h[n] = q[0] + (n & 1 ? -q[12] : q[12]);
      for (int i = 1; i < 4; i++) h[n] += 2 * q[3 * i] * std::cos(45 * i * n * kDeg);
      h[n] /= n == 0 || n == 4 ? 8 : 4;
    }
    const double axis[4] = {kUAxisAz, kUAxisAz + 180, kUAxisAz - 90, kUAxisAz + 90};
    for (int i = 0; i < 4; i++) {
      const double f = (axis[i] - az) * kDeg;
      double v = 0;
      for (int n = 0; n < 5; n++) v += h[n] * std::cos(n * f);
      o.sky[2 + i][c] += k * std::max(v, 0.0);
    }
    meter += k * r[21 + c] * lum[c];
  }
}
}  // namespace

double TrueSunCloudScale(double el) {
  static const double x[4] = {5, 24.6, 45, 65}, y[4] = {.546, .743, .85, .87};      // light.py 的 SUNK：後兩個照 Unreal 正午實拍收過（比離線亮約 1.4 倍，原因未查出）
  int i = 0;
  while (i < 2 && el > x[i + 1]) i++;
  return 2.487 * (y[i] + (y[i + 1] - y[i]) * std::clamp((el - x[i]) / (x[i + 1] - x[i]), 0.0, 1.0));
}

double TrueSunShadowKm(double el) { return std::min(1.05 * 2.75 / std::max(std::sin(el * kDeg), .02), 60.0); }      // 2.75 km＝固定立體雲的雲頂

TrueSunLight ComputeTrueSun(double sunAz, double sunEl, double moonAz, double moonEl) {
  TrueSunLight o;
  o.sunElevationDeg = std::max(sunEl, kHoldEl);
  o.sunLux = 120000.0 * std::pow(10.0, .4 * 1.057 * std::min(std::max(sunEl, -18.0) - kHoldEl, 0.0));      // 每低一度暗 1.057 星等：實測天頂亮度 hnsky.org/sqm_twilight.htm
  const double rise = std::clamp((moonEl - 1) / 4.5, 0.0, 1.0);      // 月亮 1～5.5 度漸亮【提案】
  o.moonLux = sunEl < 3.0 ? .20 * rise * rise * (3 - 2 * rise) : 0.0;      // 月光照度，不分月相；真的滿月約 .3，壓低才不會比日落後的暮色亮【提案】
  // 月光顏色：眼睛在暗處偏藍。貼地平線的月光被大氣染成橘褐色，照在暮色的藍灰雲上會髒：10 度以下把濾掉的藍綠補回來，到雲上（2 km 高）接近中性白、不褐也不藍得發亮。數字同 light.py 的 MOONCOL【提案】
  static const double me[9] = {1.5, 2, 2.5, 3, 4, 5, 6, 8, 10}, mc[9][3] = {{1.25, 3.2, 16.1}, {1.09, 2.57, 10.8}, {0.977, 2.14, 7.89}, {0.889, 1.85, 6.1}, {0.764, 1.46, 4.13}, {0.681, 1.24, 3.13}, {0.622, 1.08, 2.55}, {0.546, 0.903, 1.92}, {0.5, 0.8, 1.6}};
  int m = 0;
  while (m < 7 && moonEl > me[m + 1]) m++;
  const double mt = std::clamp((moonEl - me[m]) / (me[m + 1] - me[m]), 0.0, 1.0);
  for (int c = 0; c < 3; c++) o.moonColor[c] = std::exp(std::log(mc[m][c]) * (1 - mt) + std::log(mc[m + 1][c]) * mt);
  const auto Disc = [](double El) { const double d = std::clamp(El / .54 + .5, 0.0, 1.0); return d * d * (3 - 2 * d); };
  o.sunOnSea = Disc(sunEl);
  o.moonOnSea = Disc(moonEl);
  double meter = 0;
  const double white[3] = {1, 1, 1}, night[3] = {.003 * .55, .003 * .80, .003 * 1.25};      // 夜空底光（星光、氣輝）
  AddSky(sunAz, o.sunElevationDeg, o.sunLux, white, o, meter);
  AddSky(moonAz, moonEl, o.moonLux, o.moonColor, o, meter);
  for (int i = 0; i < 6; i++) if (i != 1) for (int c = 0; c < 3; c++) o.sky[i][c] += night[c] * (i < 1 ? 1.0 : 0.5);
  meter += 3.14159265 * (night[0] * .2126 + night[1] * .7152 + night[2] * .0722);
  const bool sun = sunEl > -1.0;      // 太陽下山後看月亮
  const double el = (sun ? sunEl : moonEl) * kDeg, az = (sun ? sunAz : moonAz) * kDeg, v = -std::sin(el), h[4] = {kUAxisAz, kUAxisAz + 180, kUAxisAz - 90, kUAxisAz + 90};
  for (int i = 0; i < 6; i++) o.away[i] = std::pow(std::max(i == 0 ? v : i == 1 ? -v : -std::cos(el) * std::cos(h[i - 2] * kDeg - az), 0.0), 2.0);
  const double x = std::log2(meter / 60000.0) + 4.8;
  // light.py 的 EVX：照度 → EV，折線、連續；引擎的 EV100 0 是 1 ÷ 1.2
  constexpr double X[12] = {-30, -18.5, -17, -14, -10, -4.2, -1.2, 0, 1.2, 2.7, 4.4, 10}, V[12] = {-11.8, -4.9, -3.4, -1.25, 2.5, 8, 10.85, 12.4, 12.89, 13.8, 14.3, 18.1};
  int k = 0;
  while (k < 10 && x > X[k + 1]) k++;
  o.ev100 = V[k] + (V[k + 1] - V[k]) * std::clamp((x - X[k]) / (X[k + 1] - X[k]), 0.0, 1.0) - std::log2(1.2) + kTrueSunBloomEv;
  return o;
}

}  // namespace azrw
