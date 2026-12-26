// 海面浪紋的柵欄狀閃爍（導演 12-27 03:10）：真正的 AzrOceanV2.ush 當 C++ 編譯，量一個像素裡漏掉多少起伏。
//   漏掉＝一個像素只取 1 點，和同一個像素裡 16 點平均差多少（飛起來時就是一明一暗）；看得到＝平均以後，像素和像素之間還有多少起伏。
//   A＝濾波前（azr.OceanFilter 0）、B＝濾波後（1）。用法見 filter_check.sh。
#include "ocean_v2_shim.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <random>
#include <string>
static float2 gDX, gDY;
#define ddx(p) gDX
#define ddy(p) gDY
#include "AzrFarBend_cpu.h"
#include "AzrOcean_cpu.h"
static long g_wave = 0, g_sky = 0;      // 讀浪貼圖、讀天空各幾次
#include "AzrOceanV2_count.h"
#undef ddx
#undef ddy
#include "../../ue/Source/AzrWeather/Ground/AzrGroundCore.h"
float g_ddx = 0, g_fw = 0;
static Texture3D g_T[6]; static Texture2D g_none;
static Texture2D g_shore, g_rows;
static Texture3D g_isle;
static SamplerState g_s;
static bool Load(Texture3D& t, const std::string& f, int n, int nz) {
  FILE* h = std::fopen(f.c_str(), "rb"); if (!h) return false;
  std::vector<uint16_t> r(size_t(n) * n * nz * 4); const bool ok = std::fread(r.data(), 2, r.size(), h) == r.size(); std::fclose(h);
  std::vector<float4> v(r.size() / 4);
  for (size_t i = 0; i < v.size(); i++) v[i] = float4(r[i * 4] / 65535.f, r[i * 4 + 1] / 65535.f, r[i * 4 + 2] / 65535.f, r[i * 4 + 3] / 65535.f);
  t.Init(n, n, nz, v); return ok;
}
static double Dif(float a, float b) { return std::fabs(double(a) - b) / std::max(1e-3, std::max(std::fabs(double(a)), std::fabs(double(b)))); }
static double Dif(float3 a, float3 b) { const double m = std::max({1e-9, std::fabs(double(a.x)), std::fabs(double(a.y)), std::fabs(double(a.z)), std::fabs(double(b.x)), std::fabs(double(b.y)), std::fabs(double(b.z))}); return std::max({std::fabs(a.x - b.x), std::fabs(a.y - b.y), std::fabs(a.z - b.z)}) / m; }


int main(int argc, char** argv) {
  const std::string dir = argv[1]; const double only = argc > 2 ? std::atof(argv[2]) : 122, sun = argc > 3 ? std::atof(argv[3]) : 40;
  for (int c = 0; c < 3; c++) for (int k = 0; k < 2; k++) if (!Load(g_T[c * 2 + k], dir + "/" + std::string(k ? "B" : "A") + char('0' + c) + ".raw", c < 2 ? 256 : 128, 64)) { std::printf("讀不到浪貼圖\n"); return 2; }
  std::mt19937 rng(5); std::uniform_real_distribution<float> U(0, 1);
  azr::ground::OceanV2Inputs in; in.hs = 1.0; in.cloudWind = 7; in.swellFrac = 0.5; const auto st = azr::ground::OceanV2Compute(in);
  const float4 W(1, 60, 270, 7), Gain(float(st.gain[0]), float(st.gain[1]), float(st.gain[2]), float(st.chopEff)), Fm(float(st.jThresh), float(st.jSigma), float(st.coverage), 1), Sh(0.5f, 100, 700, 1), Mi(float(st.u10), 0.03f, 8, 1), Box(0, 0, 0, 0);
  for (int i = 0; i < 6; i++) View.SkyIrradianceEnvironmentMap[i] = float4(0, 0, 0.1f, 1);
  View.SkyIrradianceEnvironmentMap[6] = float4(0, 0, 0, 0); View.SkyLightColor = float4(1, 1, 1, 1); View.DirectionalLightColor = float4(8, 7, 6, 0);
  const float el = float(sun * 0.0174533); const float4 Sun(0, std::cos(el), std::sin(el), float(sun)); View.DirectionalLightDirection = float3(Sun.x, Sun.y, Sun.z);
  if (argc > 5) { AZR_OC_FEXP = float(std::atof(argv[4])); AZR_OC_FMUL = float(std::atof(argv[5])); }
  AZR_OC_SKIP = 1; AZR_SEA_SUN = 1; AZR_SEA55_ON = AzrV2_On55(Sun.w); AZR_SEA22_REAL = 1; AZR_SEA22_VIS = 1;
  const double t = 1.0355 / 960; std::printf("鏡頭高 %.0f m、太陽 %.0f 度\n%8s %7s | %28s | %28s | %s\n", only, sun, "往下幾度", "距離 m", "視線方向的坡 A 看得到/漏掉", "B 看得到/漏掉", "水裡亮度 A 漏掉%  B 漏掉%｜粗糙度 A→B");
  for (double dn : {0.4, 0.8, 1.5, 3.0, 6.0, 12.0, 25.0}) {
    double sum[2][2] = {}, sq[2][2] = {}, al[2][2] = {}, rg[2] = {}; int n = 0;
    for (int p = 0; p < 24; p++) {
      const double x = (U(rng) - .5) * 1200, y = std::tan(dn * 0.0174533) / t + (U(rng) - .5) * 4;
      auto pos = [&](double px, double py) { const double dz = py * t, D = only / dz; return float2(float(D), float(px * t * D)); };
      const float2 a = pos(x, y), b = pos(x + 1, y), c = pos(x, y + 1); gDX = b - a; gDY = c - a; const float T = 1000 * U(rng), ox = 90000 * U(rng);
      for (int m = 0; m < 2; m++) {
        AZR_OC_FILTER = float(m); double v[17][2];
        for (int j = 0; j < 17; j++) {
          const float2 q = j == 16 ? a : pos(x + ((j % 4) + .5) / 4 - .5, y + ((j / 4) + .5) / 4 - .5); const float3 Rel(q.x * 100, q.y * 100, float(-only * 100)), P((q.x + ox) * 100, q.y * 100, 0);
          AzrV2_gUnres = 1; AzrV2_gGust = 0; AzrV2_gEven = 0; AzrV2_gGlow = 0;
          const AzrV2Out o = AzrOceanV2_Surface(g_T[0], g_s, g_T[1], g_s, g_T[2], g_s, g_T[3], g_s, g_T[4], g_s, g_T[5], g_s, g_shore, g_s, g_rows, g_s, g_rows, g_s, g_rows, g_s, g_isle, g_s, g_none, g_none, g_none, g_none, g_none, g_none, g_none, g_none, g_s, P, Rel, T, W, Gain, Fm, Sh, Mi, Box, float3(.0001f, .0006f, .0007f), float3(.00004f, .0001f, .0003f), float3(.004f, .0009f, .001f), float3(.0033f, .0016f, .0011f), Sun, float3(3, 2.5f, 2));
          v[j][0] = o.Normal.x / o.Normal.z; v[j][1] = std::log(std::max(1e-9f, o.Scat.y)); if (j == 16) rg[m] += o.Rough;
        }
        for (int k = 0; k < 2; k++) { double av = 0; for (int j = 0; j < 16; j++) av += v[j][k] / 16; double e = 0; for (int j = 0; j < 16; j++) e += (v[j][k] - av) * (v[j][k] - av) / 16; sum[m][k] += av; sq[m][k] += av * av; al[m][k] += e; }
      }
      n++;
    }
    double sd[2][2], a2[2][2]; for (int m = 0; m < 2; m++) for (int k = 0; k < 2; k++) { sd[m][k] = std::sqrt(std::max(0.0, sq[m][k] / n - sum[m][k] * sum[m][k] / n / n)); a2[m][k] = std::sqrt(al[m][k] / n); }
    std::printf("%8.1f %7.0f | %10.4f/%.4f（%4.0f%%） | %10.4f/%.4f（%4.0f%%） | %5.3f/%.3f → %5.3f/%.3f｜%.3f→%.3f\n", dn, only / std::tan(dn * 0.0174533), sd[0][0], a2[0][0], 100 * a2[0][0] / sd[0][0], sd[1][0], a2[1][0], 100 * a2[1][0] / sd[1][0], sd[0][1], a2[0][1], sd[1][1], a2[1][1], rg[0] / n, rg[1] / n);
  }
}
