// 網頁版天空／雲光照的換算公式（說明見 AzrWebSky.h）
#include "Core/AzrWebSky.h"

#include <algorithm>
#include <cmath>

namespace azrw {
namespace {
constexpr double kPi = 3.14159265358979323846;
constexpr double kLn2 = 0.69314718055994530942;
double Lum(const Rgb& c) { return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }
#include "AzrWebSkyIrradianceTable.inc"
#include "AzrWebSkyHazeTable.inc"
}  // namespace

Rgb WebSunTopIrradianceRel()
{
  // three-atmosphere AtmosphereParameters：luminanceScale＝1 ÷ dot(亮度係數, sunRadianceToLuminance)
  const double k = 1.0 / (0.2126 * 98242.8 + 0.7152 * 69954.4 + 0.0722 * 66475.0);
  return {1.474 * 98242.8 * k, 1.8504 * 69954.4 * k, 1.91198 * 66475.0 * k};
}
double WebSunTopLuminanceRel() { return Lum(WebSunTopIrradianceRel()); }
Rgb WebSunColor()
{
  const Rgb s = WebSunTopIrradianceRel();
  const double m = std::max(s.r, std::max(s.g, s.b));
  return {s.r / m, s.g / m, s.b / m};
}
double WebSunColorLuminance() { return Lum(WebSunColor()); }
Rgb WebSkySpectralFactor()
{
  // three-atmosphere AtmosphereParameters skyRadianceToLuminance ÷ sunRadianceToLuminance（兩者除同一個 luminanceScale，比例不變）
  return {114974.916437 / 98242.786222, 71305.954816 / 69954.398112, 65310.548555 / 66475.012354};
}

Rgb WebAtmTransmittance(double mu, double heightKm)
{
  const double RB = 6360.0, RT = 6420.0, r = RB + heightKm;
  const double d = -r * mu + std::sqrt(std::max(0.0, r * r * (mu * mu - 1.0) + RT * RT));
  const int N = 96;
  double ray = 0, mie = 0, oz = 0;
  for (int i = 0; i <= N; i++)
  {
    const double t = d * i / N, h = std::sqrt(t * t + 2.0 * r * mu * t + r * r) - RB, w = (i == 0 || i == N ? 0.5 : 1.0) * d / N;
    ray += std::exp(-h / 8.0) * w;
    mie += std::exp(-h / 1.2) * w;
    oz += std::max(0.0, h < 25.0 ? h / 15.0 - 2.0 / 3.0 : 8.0 / 3.0 - h / 15.0) * w;
  }
  const double R[3] = {0.005802, 0.013558, 0.0331}, OZ[3] = {0.00065, 0.001881, 0.000085}, MIE = 0.00444;
  return {std::exp(-(R[0] * ray + MIE * mie + OZ[0] * oz)), std::exp(-(R[1] * ray + MIE * mie + OZ[1] * oz)),
          std::exp(-(R[2] * ray + MIE * mie + OZ[2] * oz))};
}

Rgb WebSkyIrradianceRel(double heightKm, double muS)
{
  // three-atmosphere AtmosphereParameters：skyRadianceToRelativeLuminance＝skyRadianceToLuminance ÷ dot(亮度係數, sunRadianceToLuminance)
  const double k = 1.0 / (0.2126 * 98242.786222 + 0.7152 * 69954.398112 + 0.0722 * 66475.012354);
  const double toLum[3] = {114974.916437 * k, 71305.954816 * k, 65310.548555 * k};
  // GetTextureCoordFromUnitRange → 格子中心；雙線性內插（GPU LinearFilter、ClampToEdge）
  const double fi = std::clamp(heightKm / 60.0, 0.0, 1.0) * 15.0;
  const double fj = std::clamp(muS * 0.5 + 0.5, 0.0, 1.0) * 63.0;
  const int i0 = std::min(static_cast<int>(fi), 14), j0 = std::min(static_cast<int>(fj), 62);
  const double ti = fi - i0, tj = fj - j0;
  double o[3];
  for (int c = 0; c < 3; c++)
  {
    const double a = kWebSkyIrr[i0][j0][c] * (1.0 - tj) + kWebSkyIrr[i0][j0 + 1][c] * tj;
    const double b = kWebSkyIrr[i0 + 1][j0][c] * (1.0 - tj) + kWebSkyIrr[i0 + 1][j0 + 1][c] * tj;
    o[c] = (a * (1.0 - ti) + b * ti) * toLum[c];
  }
  return {o[0], o[1], o[2]};
}

Rgb WebSkyIrradianceLux(double topLux, double heightKm, double elevationDeg)
{
  const Rgb r = WebSkyIrradianceRel(heightKm, std::sin(elevationDeg * kPi / 180.0));
  const double k = std::max(0.0, topLux) / WebSunTopLuminanceRel();
  return {r.r * k, r.g * k, r.b * k};
}

Rgb SunGroundIlluminance(double topLux, double elevationDeg)
{
  const double mu = std::sin(elevationDeg * kPi / 180.0);
  if (!(mu > 0.0) || !(topLux > 0.0)) return {};
  const Rgb c = WebSunColor();
  const double k = topLux / WebSunColorLuminance() * mu;
  const Rgb t = WebAtmTransmittance(mu, 0.0);
  return {c.r * t.r * k, c.g * t.g * k, c.b * t.b * k};
}

WebHazePost WebHazePostInputs(double topLux, double elevationDeg, double camHeightM, double haze, double coverage, double cloudSkyLight, double maxHeightM)
{
  WebHazePost o;
  o.densityScale = 3e-5 * std::max(0.0, haze);
  o.coverage = coverage;
  o.skyLightScale = cloudSkyLight * 1.36;
  o.maxHeightM = maxHeightM;
  const double hKm = std::max(0.0, camHeightM) / 1000.0, mu = std::sin(elevationDeg * kPi / 180.0);
  if (mu > 0.0 && topLux > 0.0)
  {
    const Rgb c = WebSunColor(), t = WebAtmTransmittance(mu, hKm);
    const double k = topLux / WebSunColorLuminance();
    o.sun = {c.r * t.r * k, c.g * t.g * k, c.b * t.b * k};
  }
  const Rgb e = WebSkyIrradianceLux(topLux, hKm, elevationDeg);
  o.sky = {e.r * 2.0 * kPi, e.g * 2.0 * kPi, e.b * 2.0 * kPi};
  return o;
}

double WebHazeFogDensity(double haze, double coverage)
{
  const double mod = std::clamp((coverage - 0.2) / 0.2, 0.0, 1.0);
  return 3e-4 * std::max(0.0, haze) * mod / kLn2;
}
double WebHazeFogHeightFalloff() { return 0.01 / kLn2; }
double WebHazeCutoff(double haze, double coverage, double camHeightM)
{
  const double m = std::min(1.0, std::max(0.0, (coverage - 0.2) / 0.2));
  const double d = m * 3e-5 * haze * std::exp(-std::max(0.0, camHeightM) * 1e-3);
  const double t = std::min(1.0, std::max(0.0, (d - 1e-7) / 1e-7));
  return t * t * (3 - 2 * t);
}
double WebHazeAlbedo() { return 0.9 / (0.5 + 0.9); }
double WebPhaseMeanCosine(double g1, double g2, double mix) { return (1.0 - mix) * g1 + mix * g2; }

FogInscatterUE WebHazeFogInscatter(const Rgb& sun, double skyLightScale, double g1, double g2, double mix, const Rgb* sky)
{
  FogInscatterUE o;
  const double a = WebHazeAlbedo();
  const double gg = std::clamp(g1, 0.0, 0.99);
  o.directionalExponent = std::max(0.0, (2.0 * gg - 1.0) / (1.0 - gg));
  const double kd = a * (1.0 - mix) * (o.directionalExponent + 1.0) / (2.0 * kPi);
  const double ki = a * mix / (4.0 * kPi);
  (void)g2;      // 後向瓣當成各向同性（g2＝−0.25 很弱）
  o.directional = {sun.r * kd, sun.g * kd, sun.b * kd};
  o.isotropic = {sun.r * ki, sun.g * ki, sun.b * ki};
  o.skyAmbientScale = a * skyLightScale / 4.0;
  if (sky)
  {
    const double ks = a * skyLightScale / (4.0 * kPi);      // 網頁：skyIrradiance × 1/(4π) × skyLightScale × 反照率
    o.isotropic = {o.isotropic.r + sky->r * ks, o.isotropic.g + sky->g * ks, o.isotropic.b + sky->b * ks};
    o.skyAmbientScale = 0.0;
  }
  return o;
}

double WebFixedEV100(double sunTopLux)
{
  const double S = std::max(1e-6, sunTopLux) / WebSunTopLuminanceRel();
  return std::log2(S / 10.0);
}
double WebExposureBiasEV(double cloudExposure) { return std::log2(std::max(1e-3, cloudExposure)); }

WebLook WebLookInputs(double el, double storm)
{
  const auto C = [](double x) { return std::min(1.0, std::max(0.0, x)); };
  const double st = C(storm), golden = C((20 - el) / 16) * C((el + 7) / 7) * (1 - st * 0.85), night = C((-2 - el) / 9);
  static const double S0[4] = {0.96, 1.0, 1.05, 1.14}, H0[4] = {1.05, 1.01, 0.94, 1.16};
  static const double SG[4] = {0.86, 0.86, 1.10, 1.22}, HG[4] = {1.30, 1.00, 0.66, 1.28};
  static const double SS[4] = {0.90, 0.98, 1.05, 1.24}, HS[4] = {0.94, 1.00, 1.05, 0.66};
  static const double SN[4] = {0.76, 0.90, 1.20, 1.12}, HN[4] = {0.90, 0.98, 1.12, 0.80};
  WebLook L;
  for (int i = 0; i < 4; i++)
  {
    double s = S0[i], h = H0[i];
    s += (SG[i] - s) * golden; h += (HG[i] - h) * golden;
    s += (SS[i] - s) * st;     h += (HS[i] - h) * st;
    s += (SN[i] - s) * night;  h += (HN[i] - h) * night;
    L.s[i] = s; L.h[i] = h;
  }
  L.vignette = 0.22 + st * 0.08 + night * 0.08;
  return L;
}

namespace
{
double Smooth01(double t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
double SinDeg(double d) { return std::sin(d * 3.14159265358979323846 / 180.0); }
}

double WebNightAmount(double el) { return 1.0 - Smooth01((SinDeg(el) + 0.15) / 0.49); }
double NightDomeAmount(double el, double late) { return late <= 0.0 ? WebNightAmount(el) : WebNightAmount(el) * (1.0 - std::min(1.0, late) * (1.0 - Smooth01((-5.0 - el) / 6.0))); }
double WebTwilight(double el, double a, double b) { return Smooth01((a - el) / (a - b)); }
double WebMoonHour(double hour)
{
  double h = std::fmod(hour + 11.1, 24.0);
  return h < 0 ? h + 24.0 : h;
}
double WebMoonWeight(double sunEl, double moonEl) { return Smooth01((-6.0 - sunEl) / 6.0) * Smooth01((SinDeg(moonEl) - 0.01) / 0.2); }
Rgb WebMoonCloudColor(double topLux, double sunEl, double moonEl, double cloudK)
{
  const double k = std::min(4.0, std::max(0.0, cloudK)) * WebMoonWeight(sunEl, moonEl) * std::max(0.0, topLux) / WebSunTopLuminanceRel();
  return {0.70 * k, 0.84 * k, 1.15 * k};
}
Rgb WebMoonLightColor() { return {0.55, 0.68, 1.0}; }
double WebMoonLightColorLuminance() { return 0.2126 * 0.55 + 0.7152 * 0.68 + 0.0722 * 1.0; }
double WebMoonGroundLux(double topLux, double sunEl, double moonEl, double ground, double storm)
{
  // 網頁晴天日光顏色 #fff4e0 → 線性 (1, 0.9047, 0.7454)，亮度 0.9134
  const auto lin = [](double c) { c /= 255.0; return c <= 0.04045 ? c / 12.92 : std::pow((c + 0.055) / 1.055, 2.4); };
  const double sunColLum = 0.2126 * lin(255) + 0.7152 * lin(0xf4) + 0.0722 * lin(0xe0);
  const Rgb T = WebAtmTransmittance(SinDeg(25.0), 0.5), C = WebSunColor();
  const double tLum = (0.2126 * C.r * T.r + 0.7152 * C.g * T.g + 0.0722 * C.b * T.b) / WebSunColorLuminance();
  const double st = std::min(1.0, std::max(0.0, storm));
  return std::max(0.0, ground) / 1.78 * WebMoonLightColorLuminance() / sunColLum * WebMoonWeight(sunEl, moonEl) * (1.0 - 0.8 * st) *
         std::max(0.0, topLux) * tLum;
}
double WebDisplayToLuminance(double ev100, double biasEV) { return std::exp2(ev100 - biasEV); }

// ---------------------------------------------------------------- 第八輪
Rgb WebHazeSkyRel(double camHeightKm, double sunElevationDeg, double relAzimuthDeg)
{
  constexpr int NH = sizeof(kWebHazeSkyHKm) / sizeof(kWebHazeSkyHKm[0]);
  constexpr int NE = sizeof(kWebHazeSky[0]) / sizeof(kWebHazeSky[0][0]);
  constexpr int NA = sizeof(kWebHazeSky[0][0]) / sizeof(kWebHazeSky[0][0][0]);
  static_assert(NA == kWebHazeSkyAz, "方位格數要和 kWebHazeSkyAz 一致");
  const double h = std::clamp(camHeightKm, kWebHazeSkyHKm[0], kWebHazeSkyHKm[NH - 1]);
  int i0 = 0;
  while (i0 < NH - 2 && h > kWebHazeSkyHKm[i0 + 1]) i0++;
  const double th = (h - kWebHazeSkyHKm[i0]) / (kWebHazeSkyHKm[i0 + 1] - kWebHazeSkyHKm[i0]);
  const double fe = std::clamp((sunElevationDeg + 30.0) / 2.0, 0.0, double(NE - 1));
  const int j0 = std::min(static_cast<int>(fe), NE - 2);
  const double te = fe - j0;
  double az = std::fmod(std::fabs(relAzimuthDeg), 360.0);
  if (az > 180.0) az = 360.0 - az;
  const double fa = az / (180.0 / (NA - 1));
  const int k0 = std::min(static_cast<int>(fa), NA - 2);
  const double ta = fa - k0;
  double o[3];
  for (int c = 0; c < 3; c++)
  {
    double v = 0;
    for (int di = 0; di < 2; di++)
      for (int dj = 0; dj < 2; dj++)
        for (int dk = 0; dk < 2; dk++)
          v += kWebHazeSky[i0 + di][j0 + dj][k0 + dk][c] * (di ? th : 1 - th) * (dj ? te : 1 - te) * (dk ? ta : 1 - ta);
    o[c] = v;
  }
  return {o[0], o[1], o[2]};
}
Rgb WebHazeSkyLux(double topLux, double camHeightKm, double sunElevationDeg, double relAzimuthDeg)
{
  const Rgb r = WebHazeSkyRel(camHeightKm, sunElevationDeg, relAzimuthDeg);
  const double k = std::max(0.0, topLux) / WebSunTopLuminanceRel();
  return {r.r * k, r.g * k, r.b * k};
}

namespace
{
struct GaSrgb { double r, g, b; };
GaSrgb GaHex(unsigned h) { return {((h >> 16) & 255) / 255.0, ((h >> 8) & 255) / 255.0, (h & 255) / 255.0}; }
GaSrgb GaMix(const GaSrgb& a, const GaSrgb& b, double t) { return {a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t}; }
GaSrgb GaClamp01(const GaSrgb& a) { return {std::clamp(a.r, 0.0, 1.0), std::clamp(a.g, 0.0, 1.0), std::clamp(a.b, 0.0, 1.0)}; }
double GaToLin(double c) { return c <= 0.04045 ? c / 12.92 : std::pow((c + 0.055) / 1.055, 2.4); }
double GaEase01(double t) { t = std::clamp(t, 0.0, 1.0); return t * t * (3 - 2 * t); }
double GaSstep(double a, double b, double x) { return GaEase01((x - a) / (b - a)); }
}  // namespace

WebGroundAmbient WebGroundAmbientLux(double topLux, double sunElevationDeg, double storm, double sunK, bool nightOnly)
{
  WebGroundAmbient o;
  const double el = sunElevationDeg, y = std::sin(el * kPi / 180.0), rain = std::clamp(storm, 0.0, 1.0);
  // AtmosphereCycle.solarLighting
  const double ambDay = GaSstep(-6, 8, el), glow = GaSstep(-6, 0, el);
  const double warm = GaEase01(y / 0.38) * (1 - GaEase01((y - 0.1) / 0.54));
  // sunTransmit(max(el, 0.5))：網頁大氣透射（0.5 km）÷ 25° 的透射，每色最多 1；tint＝÷ 最大分量
  const Rgb tr0 = WebAtmTransmittance(std::sin(std::max(el, 0.5) * kPi / 180.0), 0.5), ref = WebAtmTransmittance(std::sin(25.0 * kPi / 180.0), 0.5);
  const double tr[3] = {std::min(1.0, tr0.r / ref.r), std::min(1.0, tr0.g / ref.g), std::min(1.0, tr0.b / ref.b)};
  const double peak = std::max(tr[0], std::max(tr[1], tr[2]));
  // 天氣（晴 ↔ 陰雨，WorldView.ts:159、165）
  const GaSrgb horizonD = GaMix(GaHex(0xb9d6ee), GaHex(0x8c969e), rain), seaD = GaMix(GaHex(0x1d5682), GaHex(0x2b3c47), rain), sunD = GaMix(GaHex(0xfff4e0), GaHex(0xcfd6dc), rain);
  const double ambientD = 0.215 + (0.677 - 0.215) * rain;
  // skyBlend：日光色（往 #ff995e 混 warm×0.85，× tint）；地平線、海往夜色混 1 − ambDay；環境光 lerp(0.36, ambient, ambDay)
  GaSrgb sunC = GaMix(sunD, GaHex(0xff995e), warm * 0.85);
  sunC = GaClamp01({sunC.r * tr[0] / peak, sunC.g * tr[1] / peak, sunC.b * tr[2] / peak});
  const GaSrgb horizon = GaMix(horizonD, GaHex(0x192a46), 1 - ambDay), sea = GaMix(seaD, GaHex(0x142437), 1 - ambDay);
  const double ambient = 0.36 + (ambientD - 0.36) * ambDay;
  // skyHorizon(w, sunY, glow, 0.45 × HEMI_GLOW 0.6)、lowSunScatter、scatterColor
  const double low = std::clamp(1 - y / 0.5, 0.0, 1.0) * glow * (1 - 0.8 * rain);
  const double sc = std::clamp(glow * (1 - GaSstep(-6, 8, el)), 0.0, 1.0) * (1 - 0.8 * rain);
  const GaSrgb scat = GaMix(GaHex(0xc6aca2), sunC, 0.45);
  const GaSrgb hemiSky = GaMix(GaMix(horizon, sunC, 0.27 * low * low), scat, sc);
  const GaSrgb hemiGround = GaMix(sea, {scat.r * 0.55, scat.g * 0.55, scat.b * 0.55}, 0.7 * sc);
  const double dim = 1 - 0.3 * rain;
  o.hemiI = ambient * 0.8 * kPi * dim * (1 + 0.6 * (1 - std::clamp(sunK, 0.0, 2.0)));
  o.ambDay = ambDay;
  // 換 UE 照度：÷ 網頁晴天日光（1.78 × 1.2 × π × 0.9134）× UE 太陽 25° 的地面照度（WebMoonGroundLux 同一套）
  const Rgb T = WebAtmTransmittance(std::sin(25.0 * kPi / 180.0), 0.5), C = WebSunColor();
  const double tLum = (0.2126 * C.r * T.r + 0.7152 * C.g * T.g + 0.0722 * C.b * T.b) / WebSunColorLuminance();
  const double sunColLum = 0.2126 * GaToLin(1.0) + 0.7152 * GaToLin(0xf4 / 255.0) + 0.0722 * GaToLin(0xe0 / 255.0);
  const double k = o.hemiI / (1.78 * 1.2 * kPi * sunColLum) * std::max(0.0, topLux) * tLum * (nightOnly ? 1 - ambDay : 1.0);
  o.sky = {GaToLin(hemiSky.r) * k, GaToLin(hemiSky.g) * k, GaToLin(hemiSky.b) * k};
  o.ground = {GaToLin(hemiGround.r) * k, GaToLin(hemiGround.g) * k, GaToLin(hemiGround.b) * k};
  return o;
}

double WebMoonCloudShadowK(double cloudShadowStrength, double sunElevationDeg, double moonElevationDeg)
{
  if (!(sunElevationDeg < -4.0) || !(SinDeg(moonElevationDeg) > 0.01)) return 0.0;
  return std::clamp(cloudShadowStrength, 0.0, 1.0) * WebMoonWeight(sunElevationDeg, moonElevationDeg);
}

}  // namespace azrw
