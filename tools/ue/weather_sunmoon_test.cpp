// AzrWeather 日月位置的單元測試（純 C++，雲端 g++ 跑）。
// 編譯：g++ -std=c++20 -Wall -Wextra -Wshadow -I ue/Source/AzrWeather/Public tools/ue/weather_sunmoon_test.cpp ue/Source/AzrWeather/Private/Core/AzrSunMoon.cpp
//
// 對照值來源（每一項旁邊也有寫）：
//   [M]  Jean Meeus《Astronomical Algorithms》第 2 版（1998）書上例題：7.a/7.b、12.a/12.b、13.b、25.a、28.b、47.a、48.a
//   [TN] time.now 台北日出日落／月出月落表（2026-12-21 取得；台北 25.03N 121.57E、UTC+8；表上只到分鐘、方位到 0.1°／1°）
//        https://time.now/taipei/sun/tomorrow/?month=12&year=2026 、?month=5&year=2026 、https://time.now/taipei/moon/
//   [NASA] 2024-04-08 日全食的朔：18:21 UT（NASA Eclipse Web Site, F. Espenak）
#include "Core/AzrSunMoon.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <functional>

using namespace azrw;

static int gFail = 0, gPass = 0;
static void Check(const char* what, double got, double want, double tol) {
  const double err = std::fabs(got - want);
  const bool ok = err <= tol;
  std::printf("%s %-58s got %.6f want %.6f |err| %.6f tol %.6f\n", ok ? "PASS" : "FAIL", what, got, want, err, tol);
  (ok ? gPass : gFail)++;
}
static double AngDiff(double a, double b) { double d = std::fmod(a - b + 540.0, 360.0) - 180.0; return d; }

/** 找 f 從 lo 到 hi（儒略日）第一個由負變正（rising=true）或由正變負的時刻；每 2 分鐘掃描、再二分 */
static double FindCrossing(const std::function<double(double)>& f, double lo, double hi, bool rising) {
  const double step = 2.0 / 1440.0;
  double a = lo, fa = f(a);
  for (double b = lo + step; b <= hi; b += step) {
    const double fb = f(b);
    if ((rising && fa < 0 && fb >= 0) || (!rising && fa > 0 && fb <= 0)) {
      double x0 = a, x1 = b, f0 = fa;
      for (int i = 0; i < 60; i++) {
        const double xm = 0.5 * (x0 + x1), fm = f(xm);
        if ((fm < 0) == (f0 < 0)) { x0 = xm; f0 = fm; } else x1 = xm;
      }
      return 0.5 * (x0 + x1);
    }
    a = b; fa = fb;
  }
  return NAN;
}
/** 儒略日 → 當地（UTC+8）當天的小時 */
static double LocalHour(double jd, double tz = 8.0) { const double x = jd + 0.5 + tz / 24.0; return (x - std::floor(x)) * 24.0; }
static double Hm(int h, int m) { return h + m / 60.0; }

int main() {
  // ---- 儒略日 [M 7.a、7.b 及書中表列]
  Check("JD 1957-10-04.81 [M 7.a]", JulianDay(1957, 10, 4, 0.81 * 24), 2436116.31, 1e-6);
  Check("JD 2000-01-01.5 [M]", JulianDay(2000, 1, 1, 12), 2451545.0, 1e-9);
  Check("JD 1987-01-27.0 [M]", JulianDay(1987, 1, 27, 0), 2446822.5, 1e-9);
  Check("JD 1988-06-19.5 [M]", JulianDay(1988, 6, 19, 12), 2447332.0, 1e-9);

  // ---- 恆星時 [M 12.a：1987-04-10 0h UT 平恆星時 13h10m46.3668s；12.b：19:21:00 UT 8h34m57.0896s]
  Check("GMST 1987-04-10 0h UT [M 12.a] (deg)", GreenwichMeanSiderealDeg(2446895.5), (13 + 10 / 60.0 + 46.3668 / 3600.0) * 15, 1e-5);
  Check("GMST 1987-04-10 19:21 UT [M 12.b] (deg)", GreenwichMeanSiderealDeg(JulianDay(1987, 4, 10, 19.35)), 128.7378734, 1e-5);

  // ---- 地平座標 [M 13.b：美國海軍天文台看金星；視恆星時 8h34m56.853s，α=23h09m16.641s、δ=−6°43′11.61″，
  //       緯度 38°55′17″N、經度 77°03′56″W → H=64.352133°、A（從南起算）=68.0337°、h=15.1249°]
  {
    const double theta = (8 + 34 / 60.0 + 56.853 / 3600.0) * 15;
    const double alpha = (23 + 9 / 60.0 + 16.641 / 3600.0) * 15;
    const double delta = -(6 + 43 / 60.0 + 11.61 / 3600.0);
    const double lat = 38 + 55 / 60.0 + 17 / 3600.0, lonE = -(77 + 3 / 60.0 + 56 / 3600.0);
    const double h = std::fmod(theta + lonE - alpha + 720.0, 360.0);
    // 書上 H=64.352133°；用書上列出的 θ、α、L 自己相減是 64.351994°（書上內部多保留位數），容許 2e-4°
    Check("Hour angle [M 13.b]", h, 64.352133, 2e-4);
    double az, el;
    EquatorialToHorizontal(h, delta, lat, az, el);
    Check("Azimuth from north = 68.0337+180 [M 13.b]", az, 248.0337, 1e-3);
    Check("Altitude [M 13.b]", el, 15.1249, 1e-3);
  }

  // ---- 太陽（NOAA＝Meeus 低精度法）[M 25.a：1992-10-13 0h TD：α=198.38083°、δ=−7.78507°、R=0.99766 AU、視黃經 199.90895°]
  {
    const SunState s = SunPosition(2448908.5, GeoPos{0, 0});
    Check("Sun RA 1992-10-13 [M 25.a]", s.raDeg, 198.38083, 2e-4);
    Check("Sun Dec 1992-10-13 [M 25.a]", s.decDeg, -7.78507, 2e-4);
    Check("Sun R (AU) [M 25.a]", s.distanceAU, 0.99766, 1e-5);
    Check("Sun apparent longitude [M 25.a]", s.appLonDeg, 199.90895, 2e-4);
    // [M 28.b] 同一天的均時差 13m42.6s＝13.710 分（書上是高精度法；NOAA 的近似式差約 0.01 分）
    Check("Equation of time (min) [M 28.b]", s.eqTimeMin, 13.710, 0.05);
  }

  // ---- 台北日出日落（NOAA 定義：幾何仰角 −0.833°）[TN]
  const GeoPos taipei{25.03, 121.57};
  struct SunDay { int y, m, d; double rise, set, noon, riseAz, setAz; const char* tag; };
  const SunDay days[] = {
    {2026, 12, 22, Hm(6, 34), Hm(17, 9), Hm(11, 52), 115.6, 244.4, "2026-12-22 [TN]"},
    {2026, 5, 15, Hm(5, 9), Hm(18, 30), Hm(11, 50), -1, -1, "2026-05-15 [TN]"},
    {2026, 12, 1, Hm(6, 21), Hm(17, 3), Hm(11, 42), -1, -1, "2026-12-01 [TN]"},
  };
  for (const SunDay& sd : days) {
    const double jd0 = JulianDay(sd.y, sd.m, sd.d, -8.0);      // 當地 0 時
    auto el = [&](double jd) { return SunPosition(jd, taipei).elevationGeomDeg + 0.833; };
    const double rise = FindCrossing(el, jd0, jd0 + 0.5, true);
    const double set = FindCrossing(el, jd0 + 0.5, jd0 + 1.0, false);
    char buf[128];
    // 表只給到分鐘（可能是四捨五入或無條件捨去）：容許 ±1.5 分
    std::snprintf(buf, sizeof buf, "Sunrise %s (h)", sd.tag); Check(buf, LocalHour(rise), sd.rise, 1.5 / 60);
    std::snprintf(buf, sizeof buf, "Sunset %s (h)", sd.tag); Check(buf, LocalHour(set), sd.set, 1.5 / 60);
    // 太陽正中：仰角最高 ≈ 方位角跨過 180°
    auto az = [&](double jd) { return AngDiff(SunPosition(jd, taipei).azimuthDeg, 180.0); };
    const double noon = FindCrossing(az, jd0 + 0.3, jd0 + 0.7, true);
    std::snprintf(buf, sizeof buf, "Solar noon %s (h)", sd.tag); Check(buf, LocalHour(noon), sd.noon, 1.5 / 60);
    if (sd.riseAz > 0) {
      std::snprintf(buf, sizeof buf, "Sunrise azimuth %s", sd.tag); Check(buf, SunPosition(rise, taipei).azimuthDeg, sd.riseAz, 0.3);
      std::snprintf(buf, sizeof buf, "Sunset azimuth %s", sd.tag); Check(buf, SunPosition(set, taipei).azimuthDeg, sd.setAz, 0.3);
    }
    // 正中仰角＝90−|緯度−赤緯|（幾何關係；同一個函式的自我一致性）
    const SunState sn = SunPosition(noon, taipei);
    std::snprintf(buf, sizeof buf, "Noon elevation = 90-|lat-dec| %s", sd.tag); Check(buf, sn.elevationGeomDeg, 90 - std::fabs(25.03 - sn.decDeg), 0.01);
  }

  // ---- 月亮 [M 47.a：1992-04-12 0h TD（JDE 2448724.5）：λ=133.162655°、β=−3.229126°、Δ=368409.7 km；
  //       Δψ=+0.004610°、ε=23.440636°；視赤經 α=134.688470°、視赤緯 δ=13.768368°]
  {
    const MoonEcliptic e = MoonEclipticTD(2448724.5);
    Check("Moon lambda [M 47.a]", e.lonDeg, 133.162655, 2e-6);
    Check("Moon beta [M 47.a]", e.latDeg, -3.229126, 2e-6);
    Check("Moon distance km [M 47.a]", e.distanceKm, 368409.7, 0.1);
    double dPsi, dEps, eps;
    Nutation(2448724.5, dPsi, dEps, eps);
    Check("Nutation dPsi [M 47.a]", dPsi, 0.004610, 2e-4);      // 低精度章動，誤差約 0.5″
    Check("True obliquity [M 47.a]", eps, 23.440636, 1e-4);
    const double jdUT = 2448724.5 - DeltaTSeconds(1992.28) / 86400.0;
    const MoonState m = MoonPosition(jdUT, GeoPos{0, 0});
    Check("Moon RA [M 47.a]", m.raDeg, 134.688470, 3e-4);
    Check("Moon Dec [M 47.a]", m.decDeg, 13.768368, 3e-4);
    // [M 48.a] 同一刻的受光比例 k=0.6786（書上太陽用 VSOP87 高精度位置，這裡用 NOAA，差很小）
    Check("Moon illuminated fraction [M 48.a]", m.illumination, 0.6786, 1e-3);
    Check("Moon waxing [M 48.a] (1=yes)", m.waxing ? 1 : 0, 1, 0);
  }

  // ---- 台北 2026-12-22 月出 15:09（方位約 61°）、月落 04:20（約 297°）[TN]
  //   月出月落定義：站心、含折射的月面上緣碰到地平線 → 月心視仰角 = −視半徑（≈0.27°）
  {
    const double jd0 = JulianDay(2026, 12, 22, -8.0);
    auto el = [&](double jd) {
      const MoonState m = MoonPosition(jd, taipei);
      const double sd = std::asin(0.2725 * 6378.14 / m.distanceKm) / (3.14159265358979323846 / 180);
      return m.elevationDeg + sd;
    };
    const double rise = FindCrossing(el, jd0, jd0 + 1.0, true);
    const double set = FindCrossing(el, jd0, jd0 + 1.0, false);
    // 2026-12 整個月對照：這裡算的月出一律比表早 1～2 分、月落晚 1.5～2.5 分（系統性，約等於月亮 0.3° 的高度差）。
    //   推測是表的定義不同（月心 vs 月面上緣、折射值、海拔）；time.now 沒寫定義，無法確認 → 容許 ±3 分，並列為「不確定」
    Check("Moonrise 2026-12-22 Taipei (h) [TN]", LocalHour(rise), Hm(15, 9), 3.0 / 60);
    Check("Moonset 2026-12-22 Taipei (h) [TN]", LocalHour(set), Hm(4, 20), 3.0 / 60);
    Check("Moonrise azimuth [TN, 1-deg table]", MoonPosition(rise, taipei).azimuthDeg, 61, 1.0);
    Check("Moonset azimuth [TN, 1-deg table]", MoonPosition(set, taipei).azimuthDeg, 297, 1.0);
    // [TN] 2026-12-21 21:26:47 受光 90.7%
    const MoonState m = MoonPosition(JulianDay(2026, 12, 21, 21 + 26 / 60.0 + 47 / 3600.0 - 8), taipei);
    Check("Moon illumination 2026-12-21 21:26:47 (%) [TN]", m.illumination * 100, 90.7, 0.3);
  }

  // ---- 朔望：月亮減太陽的視黃經 = 180°（望）／0°（朔）
  {
    auto elong = [&](double jd) { return AngDiff(MoonPosition(jd, taipei).elongationDeg, 180.0); };
    // [TN] 2026-12-24 09:28（UTC+8）滿月
    const double full = FindCrossing(elong, JulianDay(2026, 12, 23, 0), JulianDay(2026, 12, 25, 0), true);
    Check("Full moon 2026-12-24 09:28 CST (h) [TN]", LocalHour(full), Hm(9, 28), 2.0 / 60);
    Check("Illumination at full moon > 0.99", MoonPosition(full, taipei).illumination, 1.0, 0.01);
    auto elong0 = [&](double jd) { return AngDiff(MoonPosition(jd, taipei).elongationDeg, 0.0); };
    // [TN] 2027-01-08 04:24（UTC+8）新月
    const double nw = FindCrossing(elong0, JulianDay(2027, 1, 7, 0), JulianDay(2027, 1, 9, 0), true);
    Check("New moon 2027-01-08 04:24 CST (h) [TN]", LocalHour(nw), Hm(4, 24), 2.0 / 60);
    // [NASA] 2024-04-08 18:21 UT
    const double nw2 = FindCrossing(elong0, JulianDay(2024, 4, 7, 12), JulianDay(2024, 4, 9, 12), true);
    Check("New moon 2024-04-08 18:21 UT (h) [NASA]", LocalHour(nw2, 0.0), Hm(18, 21), 2.0 / 60);
    Check("Illumination at new moon < 0.01", MoonPosition(nw2, taipei).illumination, 0.0, 0.01);
  }

  // ---- 方向與 UE 平行光旋轉
  {
    double x, y, z;
    DirectionFromAzEl(90, 0, x, y, z);
    Check("Dir az90 el0 -> +Y (east) y", y, 1, 1e-12);
    DirectionFromAzEl(0, 30, x, y, z);
    Check("Dir az0 el30 x=cos30", x, std::cos(30 * 3.14159265358979323846 / 180), 1e-12);
    Check("Dir az0 el30 z=sin30", z, 0.5, 1e-12);
    double p, yaw;
    LightRotationFromAzEl(270, 20, p, yaw);
    Check("Light pitch = -elevation", p, -20, 0);
    Check("Light yaw = az+180 wrapped", yaw, 90, 0);
  }

  {      // 影子濃度（導演 12-27 05:44）：日出、黃昏、正午最黑，斜照時是認可的那格；一整天慢慢變
    const GeoPos g{};
    auto fill = [&](double h) { const double jd = JulianDay(2026, 3, 20, h - 8); return ShadowFill(SunPosition(jd, g).elevationDeg, SunMaxElevation(jd, g), 0.0, 0.3); };
    Check("Shadow 16:15 approved frame unchanged", fill(16.25), 1, 0);
    Check("Shadow 09:00 same as approved", fill(9), 1, 0);
    Check("Shadow 06:15 darkest", fill(6.25), 0, 1e-9);
    Check("Shadow 17:50 darkest", fill(17.83), 0, 1e-9);
    Check("Shadow noon darkest", fill(12.1), 0.3, 1e-3);
    double jump = 0, low = 1;
    for (int month = 1; month <= 12; month++) {
      double last = -1;
      for (int m = 0; m <= 1440; m++) {
        const double jd = JulianDay(2026, month, 20, m / 60.0 - 8), f = ShadowFill(SunPosition(jd, g).elevationDeg, SunMaxElevation(jd, g), 0.0, 0.3);
        if (last >= 0) jump = std::max(jump, std::fabs(f - last));
        last = f; low = std::min(low, f);
      }
    }
    Check("Shadow all year: change per minute < 5%", jump < 0.05, 1, 0);
    Check("Shadow all year: never negative", low >= 0, 1, 0);
    double top = 0;
    for (int m = 0; m < 1440; m++) top = std::max(top, SunPosition(JulianDay(2026, 7, 20, m / 60.0 - 8), g).elevationDeg);
    Check("SunMaxElevation vs scan (July)", SunMaxElevation(JulianDay(2026, 7, 20, 4), g), top, 0.1);
  }

  std::printf("\n%d passed, %d failed\n", gPass, gFail);
  return gFail ? 1 : 0;
}
