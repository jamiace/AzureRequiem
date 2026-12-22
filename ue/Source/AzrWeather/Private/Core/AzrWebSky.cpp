// 網頁版天空／雲光照的換算公式（說明見 AzrWebSky.h）
#include "Core/AzrWebSky.h"

#include <algorithm>
#include <cmath>

namespace azrw {
namespace {
constexpr double kPi = 3.14159265358979323846;
constexpr double kLn2 = 0.69314718055994530942;
double Lum(const Rgb& c) { return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }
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

Rgb SunGroundIlluminance(double topLux, double elevationDeg)
{
  const double mu = std::sin(elevationDeg * kPi / 180.0);
  if (!(mu > 0.0) || !(topLux > 0.0)) return {};
  const Rgb c = WebSunColor();
  const double k = topLux / WebSunColorLuminance() * mu;
  const Rgb t = WebAtmTransmittance(mu, 0.0);
  return {c.r * t.r * k, c.g * t.g * k, c.b * t.b * k};
}

double WebHazeFogDensity(double haze, double coverage)
{
  const double mod = std::clamp((coverage - 0.2) / 0.2, 0.0, 1.0);
  return 3e-4 * std::max(0.0, haze) * mod / kLn2;
}
double WebHazeFogHeightFalloff() { return 0.01 / kLn2; }
double WebHazeAlbedo() { return 0.9 / (0.5 + 0.9); }
double WebPhaseMeanCosine(double g1, double g2, double mix) { return (1.0 - mix) * g1 + mix * g2; }

FogInscatterUE WebHazeFogInscatter(const Rgb& sun, double skyLightScale, double g1, double g2, double mix)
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
  return o;
}

double WebFixedEV100(double sunTopLux)
{
  const double S = std::max(1e-6, sunTopLux) / WebSunTopLuminanceRel();
  return std::log2(S / (1.2 * 10.0));
}
double WebExposureBiasEV(double cloudExposure) { return std::log2(std::max(1e-3, cloudExposure)); }

}  // namespace azrw
