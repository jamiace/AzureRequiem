// azrw 日月位置實作（純 C++）。公式出處見 AzrSunMoon.h；對照值見 tools/ue/weather_sunmoon_test.cpp。
#include "Core/AzrSunMoon.h"

#include <algorithm>
#include <cmath>

namespace azrw {
namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kDeg = kPi / 180.0;
inline double Rad(double d) { return d * kDeg; }
inline double Deg(double r) { return r / kDeg; }
inline double Wrap360(double d) { d = std::fmod(d, 360.0); return d < 0 ? d + 360.0 : d; }
inline double Wrap180(double d) { d = Wrap360(d); return d > 180.0 ? d - 360.0 : d; }

/** NOAA 的大氣折射修正（度），輸入幾何仰角（度） */
double NoaaRefractionDeg(double e) {
  if (e > 85.0) return 0.0;
  const double te = std::tan(Rad(e));
  double r;
  if (e > 5.0) r = 58.1 / te - 0.07 / (te * te * te) + 0.000086 / std::pow(te, 5.0);
  else if (e > -0.575) r = 1735.0 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)));
  else r = -20.772 / te;
  return r / 3600.0;
}

/** Saemundsson 折射（度），輸入幾何仰角（度）；月亮用。−1° 以下不修正 */
double SaemundssonRefractionDeg(double h) {
  if (h < -1.0) return 0.0;
  const double r = 1.02 / std::tan(Rad(h + 10.3 / (h + 5.11)));      // 角分
  return (r > 0 ? r : 0.0) / 60.0;
}

// Meeus 表 47.A：D、M、M′、F 的係數，Σl（1e-6 度）、Σr（1e-3 km）
struct LrTerm { signed char d, m, mp, f; int l, r; };
const LrTerm kLr[60] = {
  {0, 0, 1, 0, 6288774, -20905355}, {2, 0, -1, 0, 1274027, -3699111}, {2, 0, 0, 0, 658314, -2955968},
  {0, 0, 2, 0, 213618, -569925},    {0, 1, 0, 0, -185116, 48888},     {0, 0, 0, 2, -114332, -3149},
  {2, 0, -2, 0, 58793, 246158},     {2, -1, -1, 0, 57066, -152138},   {2, 0, 1, 0, 53322, -170733},
  {2, -1, 0, 0, 45758, -204586},    {0, 1, -1, 0, -40923, -129620},   {1, 0, 0, 0, -34720, 108743},
  {0, 1, 1, 0, -30383, 104755},     {2, 0, 0, -2, 15327, 10321},      {0, 0, 1, 2, -12528, 0},
  {0, 0, 1, -2, 10980, 79661},      {4, 0, -1, 0, 10675, -34782},     {0, 0, 3, 0, 10034, -23210},
  {4, 0, -2, 0, 8548, -21636},      {2, 1, -1, 0, -7888, 24208},      {2, 1, 0, 0, -6766, 30824},
  {1, 0, -1, 0, -5163, -8379},      {1, 1, 0, 0, 4987, -16675},       {2, -1, 1, 0, 4036, -12831},
  {2, 0, 2, 0, 3994, -10445},       {4, 0, 0, 0, 3861, -11650},       {2, 0, -3, 0, 3665, 14403},
  {0, 1, -2, 0, -2689, -7003},      {2, 0, -1, 2, -2602, 0},          {2, -1, -2, 0, 2390, 10056},
  {1, 0, 1, 0, -2348, 6322},        {2, -2, 0, 0, 2236, -9884},       {0, 1, 2, 0, -2120, 5751},
  {0, 2, 0, 0, -2069, 0},           {2, -2, -1, 0, 2048, -4950},      {2, 0, 1, -2, -1773, 4130},
  {2, 0, 0, 2, -1595, 0},           {4, -1, -1, 0, 1215, -3958},      {0, 0, 2, 2, -1110, 0},
  {3, 0, -1, 0, -892, 3258},        {2, 1, 1, 0, -810, 2616},         {4, -1, -2, 0, 759, -1897},
  {0, 2, -1, 0, -713, -2117},       {2, 2, -1, 0, -700, 2354},        {2, 1, -2, 0, 691, 0},
  {2, -1, 0, -2, 596, 0},           {4, 0, 1, 0, 549, -1423},         {0, 0, 4, 0, 537, -1117},
  {4, -1, 0, 0, 520, -1571},        {1, 0, -2, 0, -487, -1739},       {2, 1, 0, -2, -399, 0},
  {0, 0, 2, -2, -381, -4421},       {1, 1, 1, 0, 351, 0},             {3, 0, -2, 0, -340, 0},
  {4, 0, -3, 0, 330, 0},            {2, -1, 2, 0, 327, 0},            {0, 2, 1, 0, -323, 1165},
  {1, 1, -1, 0, 299, 0},            {2, 0, 3, 0, 294, 0},             {2, 0, -1, -2, 0, 8752},
};
// Meeus 表 47.B：Σb（1e-6 度）
struct BTerm { signed char d, m, mp, f; int b; };
const BTerm kB[60] = {
  {0, 0, 0, 1, 5128122}, {0, 0, 1, 1, 280602}, {0, 0, 1, -1, 277693}, {2, 0, 0, -1, 173237},
  {2, 0, -1, 1, 55413},  {2, 0, -1, -1, 46271}, {2, 0, 0, 1, 32573},  {0, 0, 2, 1, 17198},
  {2, 0, 1, -1, 9266},   {0, 0, 2, -1, 8822},   {2, -1, 0, -1, 8216}, {2, 0, -2, -1, 4324},
  {2, 0, 1, 1, 4200},    {2, 1, 0, -1, -3359},  {2, -1, -1, 1, 2463}, {2, -1, 0, 1, 2211},
  {2, -1, -1, -1, 2065}, {0, 1, -1, -1, -1870}, {4, 0, -1, -1, 1828}, {0, 1, 0, 1, -1794},
  {0, 0, 0, 3, -1749},   {0, 1, -1, 1, -1565},  {1, 0, 0, 1, -1491},  {0, 1, 1, 1, -1475},
  {0, 1, 1, -1, -1410},  {0, 1, 0, -1, -1344},  {1, 0, 0, -1, -1335}, {0, 0, 3, 1, 1107},
  {4, 0, 0, -1, 1021},   {4, 0, -1, 1, 833},    {0, 0, 1, -3, 777},   {4, 0, -2, 1, 671},
  {2, 0, 0, -3, 607},    {2, 0, 2, -1, 596},    {2, -1, 1, -1, 491},  {2, 0, -2, 1, -451},
  {0, 0, 3, -1, 439},    {2, 0, 2, 1, 422},     {2, 0, -3, -1, 421},  {2, 1, -1, 1, -366},
  {2, 1, 0, 1, -351},    {4, 0, 0, 1, 331},     {2, -1, 1, 1, 315},   {2, -2, 0, -1, 302},
  {0, 0, 1, 3, -283},    {2, 1, 1, -1, -229},   {1, 1, 0, -1, 223},   {1, 1, 0, 1, 223},
  {0, 1, -2, -1, -220},  {2, 1, -1, -1, -220},  {1, 0, 1, 1, -185},   {2, -1, -2, -1, 181},
  {0, 1, 2, 1, -177},    {4, 0, -2, -1, 176},   {4, -1, -1, -1, 166}, {1, 0, 1, -1, -164},
  {4, 0, 1, -1, 132},    {1, 0, -1, -1, -119},  {4, -1, 0, -1, 115},  {2, -2, 0, 1, 107},
};

}  // namespace

double JulianDay(int year, int month, int day, double hourUT) {
  int y = year, mo = month;
  if (mo <= 2) { y -= 1; mo += 12; }
  const int a = y / 100;
  const int b = 2 - a + a / 4;
  return std::floor(365.25 * (y + 4716)) + std::floor(30.6001 * (mo + 1)) + day + b - 1524.5 + hourUT / 24.0;
}

double JulianDayUT(const SkyTime& t) { return JulianDay(t.year, t.month, t.day, t.hourLocal - t.utcOffset); }

double DeltaTSeconds(double year) {
  if (year >= 2005 && year < 2050) { const double u = year - 2000; return 62.92 + 0.32217 * u + 0.005589 * u * u; }
  if (year >= 1986 && year < 2005) {
    const double u = year - 2000;
    return 63.86 + 0.3345 * u - 0.060374 * u * u + 0.0017275 * u * u * u + 0.000651814 * u * u * u * u + 0.00002373599 * u * u * u * u * u;
  }
  if (year >= 2050 && year < 2150) { const double v = (year - 1820) / 100; return -20 + 32 * v * v - 0.5628 * (2150 - year); }
  const double v = (year - 1820) / 100;      // 其他年代：長期公式
  return -20 + 32 * v * v;
}

double GreenwichMeanSiderealDeg(double jdUT) {
  const double t = (jdUT - 2451545.0) / 36525.0;
  return Wrap360(280.46061837 + 360.98564736629 * (jdUT - 2451545.0) + 0.000387933 * t * t - t * t * t / 38710000.0);
}

void EquatorialToHorizontal(double hourAngleDeg, double decDeg, double latDeg, double& azDeg, double& elDeg) {
  const double h = Rad(hourAngleDeg), d = Rad(decDeg), p = Rad(latDeg);
  const double sinEl = std::sin(p) * std::sin(d) + std::cos(p) * std::cos(d) * std::cos(h);
  elDeg = Deg(std::asin(sinEl < -1 ? -1 : sinEl > 1 ? 1 : sinEl));
  // Meeus 13.5：從南方往西量；+180 換成從北順時針
  const double azS = Deg(std::atan2(std::sin(h), std::cos(h) * std::sin(p) - std::tan(d) * std::cos(p)));
  azDeg = Wrap360(azS + 180.0);
}

SunState SunPosition(double jdUT, const GeoPos& g) {
  SunState s;
  const double jc = (jdUT - 2451545.0) / 36525.0;
  const double l0 = Wrap360(280.46646 + jc * (36000.76983 + jc * 0.0003032));
  const double m = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const double e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const double c = std::sin(Rad(m)) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) + std::sin(Rad(2 * m)) * (0.019993 - 0.000101 * jc) +
                   std::sin(Rad(3 * m)) * 0.000289;
  const double trueLong = l0 + c, trueAnom = m + c;
  s.distanceAU = (1.000001018 * (1 - e * e)) / (1 + e * std::cos(Rad(trueAnom)));
  const double omega = 125.04 - 1934.136 * jc;
  const double appLong = trueLong - 0.00569 - 0.00478 * std::sin(Rad(omega));
  s.appLonDeg = Wrap360(appLong);
  const double meanObliq = 23.0 + (26.0 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60.0) / 60.0;
  const double obliq = meanObliq + 0.00256 * std::cos(Rad(omega));
  s.raDeg = Wrap360(Deg(std::atan2(std::cos(Rad(obliq)) * std::sin(Rad(appLong)), std::cos(Rad(appLong)))));
  s.decDeg = Deg(std::asin(std::sin(Rad(obliq)) * std::sin(Rad(appLong))));
  const double y = std::tan(Rad(obliq / 2)) * std::tan(Rad(obliq / 2));
  s.eqTimeMin = 4.0 * Deg(y * std::sin(2 * Rad(l0)) - 2 * e * std::sin(Rad(m)) + 4 * e * y * std::sin(Rad(m)) * std::cos(2 * Rad(l0)) -
                          0.5 * y * y * std::sin(4 * Rad(l0)) - 1.25 * e * e * std::sin(2 * Rad(m)));
  // 真太陽時（分鐘）＝UT 分鐘＋均時差＋4×經度（NOAA 用當地時間減時區，結果相同）
  const double frac = (jdUT + 0.5) - std::floor(jdUT + 0.5);
  const double tst = std::fmod(frac * 1440.0 + s.eqTimeMin + 4.0 * g.lonDeg + 1440.0 * 4, 1440.0);
  const double ha = tst / 4.0 < 0 ? tst / 4.0 + 180.0 : tst / 4.0 - 180.0;
  EquatorialToHorizontal(ha, s.decDeg, g.latDeg, s.azimuthDeg, s.elevationGeomDeg);
  s.elevationDeg = s.elevationGeomDeg + NoaaRefractionDeg(s.elevationGeomDeg);
  return s;
}

void Nutation(double jde, double& dPsiDeg, double& dEpsDeg, double& epsTrueDeg) {
  const double t = (jde - 2451545.0) / 36525.0;
  const double om = Rad(125.04452 - 1934.136261 * t);
  const double ls = Rad(280.4665 + 36000.7698 * t), lm = Rad(218.3165 + 481267.8813 * t);
  dPsiDeg = (-17.20 * std::sin(om) - 1.32 * std::sin(2 * ls) - 0.23 * std::sin(2 * lm) + 0.21 * std::sin(2 * om)) / 3600.0;
  dEpsDeg = (9.20 * std::cos(om) + 0.57 * std::cos(2 * ls) + 0.10 * std::cos(2 * lm) - 0.09 * std::cos(2 * om)) / 3600.0;
  const double eps0 = 23.0 + 26.0 / 60.0 + (21.448 - 46.8150 * t - 0.00059 * t * t + 0.001813 * t * t * t) / 3600.0;
  epsTrueDeg = eps0 + dEpsDeg;
}

MoonEcliptic MoonEclipticTD(double jde) {
  const double t = (jde - 2451545.0) / 36525.0, t2 = t * t, t3 = t2 * t, t4 = t3 * t;
  const double lp = Wrap360(218.3164477 + 481267.88123421 * t - 0.0015786 * t2 + t3 / 538841.0 - t4 / 65194000.0);
  const double d = Wrap360(297.8501921 + 445267.1114034 * t - 0.0018819 * t2 + t3 / 545868.0 - t4 / 113065000.0);
  const double m = Wrap360(357.5291092 + 35999.0502909 * t - 0.0001536 * t2 + t3 / 24490000.0);
  const double mp = Wrap360(134.9633964 + 477198.8675055 * t + 0.0087414 * t2 + t3 / 69699.0 - t4 / 14712000.0);
  const double f = Wrap360(93.2720950 + 483202.0175233 * t - 0.0036539 * t2 - t3 / 3526000.0 + t4 / 863310000.0);
  const double a1 = Wrap360(119.75 + 131.849 * t), a2 = Wrap360(53.09 + 479264.290 * t), a3 = Wrap360(313.45 + 481266.484 * t);
  const double e = 1.0 - 0.002516 * t - 0.0000074 * t2;
  double sl = 0, sr = 0, sb = 0;
  for (const LrTerm& k : kLr) {
    const double arg = Rad(k.d * d + k.m * m + k.mp * mp + k.f * f);
    const double ef = k.m == 0 ? 1.0 : (k.m == 1 || k.m == -1) ? e : e * e;
    sl += k.l * ef * std::sin(arg);
    sr += k.r * ef * std::cos(arg);
  }
  for (const BTerm& k : kB) {
    const double arg = Rad(k.d * d + k.m * m + k.mp * mp + k.f * f);
    const double ef = k.m == 0 ? 1.0 : (k.m == 1 || k.m == -1) ? e : e * e;
    sb += k.b * ef * std::sin(arg);
  }
  sl += 3958 * std::sin(Rad(a1)) + 1962 * std::sin(Rad(lp - f)) + 318 * std::sin(Rad(a2));
  sb += -2235 * std::sin(Rad(lp)) + 382 * std::sin(Rad(a3)) + 175 * std::sin(Rad(a1 - f)) + 175 * std::sin(Rad(a1 + f)) +
        127 * std::sin(Rad(lp - mp)) - 115 * std::sin(Rad(lp + mp));
  MoonEcliptic r;
  r.lonDeg = Wrap360(lp + sl / 1e6);
  r.latDeg = sb / 1e6;
  r.distanceKm = 385000.56 + sr / 1000.0;
  return r;
}

MoonState MoonPosition(double jdUT, const GeoPos& g) {
  MoonState s;
  // 年份（給 ΔT）：由儒略日粗估即可
  const double year = 2000.0 + (jdUT - 2451545.0) / 365.25;
  const double jde = jdUT + DeltaTSeconds(year) / 86400.0;
  const MoonEcliptic ec = MoonEclipticTD(jde);
  double dPsi, dEps, eps;
  Nutation(jde, dPsi, dEps, eps);
  s.eclLonDeg = Wrap360(ec.lonDeg + dPsi);
  s.eclLatDeg = ec.latDeg;
  s.distanceKm = ec.distanceKm;
  const double lam = Rad(s.eclLonDeg), bet = Rad(s.eclLatDeg), ep = Rad(eps);
  s.raDeg = Wrap360(Deg(std::atan2(std::sin(lam) * std::cos(ep) - std::tan(bet) * std::sin(ep), std::cos(lam))));
  s.decDeg = Deg(std::asin(std::sin(bet) * std::cos(ep) + std::cos(bet) * std::sin(ep) * std::sin(lam)));

  // 視恆星時（加章動的赤經修正）→ 地心時角
  const double gast = GreenwichMeanSiderealDeg(jdUT) + dPsi * std::cos(ep);
  const double haGeo = Wrap180(gast + g.lonDeg - s.raDeg);
  // Meeus 第 40 章：站心視差（海平面）
  const double phi = Rad(g.latDeg);
  const double u = std::atan(0.99664719 * std::tan(phi));
  const double rhoSin = 0.99664719 * std::sin(u), rhoCos = std::cos(u);
  const double sinPi = 6378.14 / s.distanceKm;
  const double hR = Rad(haGeo), dR = Rad(s.decDeg);
  const double dAlpha = std::atan2(-rhoCos * sinPi * std::sin(hR), std::cos(dR) - rhoCos * sinPi * std::cos(hR));
  const double decTopo = std::atan2((std::sin(dR) - rhoSin * sinPi) * std::cos(dAlpha), std::cos(dR) - rhoCos * sinPi * std::cos(hR));
  const double haTopo = haGeo - Deg(dAlpha);
  EquatorialToHorizontal(haTopo, Deg(decTopo), g.latDeg, s.azimuthDeg, s.elevationGeomDeg);
  s.elevationDeg = s.elevationGeomDeg + SaemundssonRefractionDeg(s.elevationGeomDeg);

  // Meeus 第 48 章：受光比例（地心）
  const SunState sun = SunPosition(jdUT, g);
  const double a0 = Rad(sun.raDeg), d0 = Rad(sun.decDeg), a = Rad(s.raDeg), d = Rad(s.decDeg);
  double cosPsi = std::sin(d0) * std::sin(d) + std::cos(d0) * std::cos(d) * std::cos(a0 - a);
  cosPsi = cosPsi < -1 ? -1 : cosPsi > 1 ? 1 : cosPsi;
  const double psi = std::acos(cosPsi);
  const double rKm = sun.distanceAU * 149597870.7;
  const double i = std::atan2(rKm * std::sin(psi), s.distanceKm - rKm * std::cos(psi));
  s.phaseAngleDeg = Deg(i);
  s.illumination = (1.0 + std::cos(i)) / 2.0;
  s.elongationDeg = Wrap360(s.eclLonDeg - sun.appLonDeg);
  s.waxing = s.elongationDeg < 180.0;
  s.ageDays = s.elongationDeg / 360.0 * 29.530589;
  return s;
}

void DirectionFromAzEl(double azDeg, double elDeg, double& x, double& y, double& z) {
  const double a = Rad(azDeg), e = Rad(elDeg);
  x = std::cos(e) * std::cos(a);
  y = std::cos(e) * std::sin(a);
  z = std::sin(e);
}

void LightRotationFromAzEl(double azDeg, double elDeg, double& pitchDeg, double& yawDeg) {
  pitchDeg = -elDeg;
  yawDeg = Wrap360(azDeg + 180.0);
}

double SunMaxElevation(double jdUT, const GeoPos& g) { return std::min(90.0, 90.0 - std::abs(g.latDeg - SunPosition(jdUT, g).decDeg)); }

double ShadowFill(double el, double elMax, double low, double high) {
  auto ease = [](double a, double b, double x) { const double t = std::clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3 - 2 * t); };
  const double top = std::max(elMax, 25.0);      // 當天一直很低（高緯度冬天）時，不和日出那一段打架
  low *= ease(0.3, 2.5, el);      // 太陽貼著海平線時再平順收到 0：17:58（1.2 度）剩三成五，只看得到剪影【提案】
  return (low + (1 - low) * ease(5.0, 19.0, el)) * (1 + (high - 1) * ease(0.70 * top, top, el));
}

double SunElevationForClouds(double geom, double app) {
  if (geom > -0.575) return app;
  const double t = std::clamp((-1.7 - geom) / 3.3, 0.0, 1.0), w = 1 - t * t * (3 - 2 * t);
  return app + (std::max(geom + .575, app) - app) * w;
}

}  // namespace azrw
