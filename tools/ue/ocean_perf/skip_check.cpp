// 海面省時間（azr.OceanSkip）的離線核對：真正的 AzrOceanV2.ush 當 C++ 編譯、讀真正烘焙的浪貼圖，同一個像素開、關各算一次，每個輸出都比；順便數貼圖讀了幾次。
//   用法見 skip_check.sh。這裡沒有顯示卡：數的是讀取次數，不是毫秒；天空用低階展開代替天光擷取（每個方向顏色不同，讀少了一定看得出來）。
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

struct Cam { const char* name; double h, pitch, fov, sun; };
int main(int argc, char** argv) {
  const std::string dir = argc > 1 ? argv[1] : ".";
  const int px = argc > 2 ? std::atoi(argv[2]) : 12000;
  for (int c = 0; c < 3; c++) for (int k = 0; k < 2; k++) if (!Load(g_T[c * 2 + k], dir + "/" + std::string(k ? "B" : "A") + char('0' + c) + ".raw", c < 2 ? 256 : 128, 64)) { std::printf("讀不到浪貼圖\n"); return 2; }
  // 假的島：半徑 2 km 的圓錐，中心離鏡頭 6 km；離岸距離圖的格式同 AzrV2_Shore
  g_shore.n = 256; g_shore.v.resize(65536); const float boxM = 16000;
  for (int j = 0; j < 256; j++) for (int i = 0; i < 256; i++) {
    const float x = (i + .5f) / 256 * boxM - boxM / 2, y = (j + .5f) / 256 * boxM - boxM / 2, r = std::sqrt(x * x + y * y), d = r - 2000;
    g_shore.v[size_t(j) * 256 + i] = float4(d, d < 0 ? d * 0.4f : std::min(d * 0.1f, 200.f), r > 1 ? x / r : 0, r > 1 ? y / r : 0);
  }
  AZR_ISLE_DISC = float4(6000, 0, 2000 + 2 * boxM / 256, 800);
  const float4 Box((6000 - boxM / 2) * 100, -boxM / 2 * 100, boxM * 100, 1);
  const Cam cams[] = {{"白天 400 呎平看", 122, 0, 60, 45}, {"白天 400 呎往下 17 度", 122, -17, 60, 45}, {"白天 3,000 呎", 914, -4, 50, 40}, {"白天 10,000 呎往下 35 度", 3048, -35, 60, 45},
    {"下午 10,000 呎", 3048, -5, 60, 20}, {"日落 400 呎", 122, 0, 60, 3}, {"日落 7,500 呎", 2300, -5, 60, 4}, {"日落 30,000 呎", 9144, -10, 60, 2}, {"太陽 7 度 400 呎", 122, 0, 60, 7}, {"太陽 12 度 400 呎（交接）", 122, 0, 60, 12},
    {"餘暉 -6 度（交接）", 122, 0, 60, -6}, {"夜晚 400 呎", 122, 0, 60, -20}, {"夜晚 10,000 呎", 3048, -10, 60, -20}};
  std::mt19937 rng(7); std::uniform_real_distribution<float> U(0, 1);
  int bad = 0;
  std::printf("%-34s %8s %8s %8s %8s %10s %8s\n", "機位", "讀浪 前", "後", "讀天 前", "後", "最大相對差", "不同像素");
  for (const Cam& cam : cams) {
    double worst = 0; long diff = 0, n = 0, w0 = 0, w1 = 0, s0 = 0, s1 = 0;
    for (int set = 0; set < 8; set++) {      // 8 組天氣：浪高、風、時間、總表的海面項目、太陽有沒有被雲擋
      azr::ground::OceanV2Inputs in; const float wk = set / 7.f;
      in.hs = 0.4 + 5 * wk; in.cloudWind = 5 + 16 * wk; in.swellFrac = 0.5;
      const auto st = azr::ground::OceanV2Compute(in);
      const float4 W(float(in.hs), 263, 40.f * set, float(in.cloudWind)), Gain(float(st.gain[0]), float(st.gain[1]), float(st.gain[2]), float(st.chopEff)), Fm(float(st.jThresh), float(st.jSigma), float(st.coverage), 1), Sh(0.5f, 100, 700, 1), Mi(float(st.u10), 0.03f, 8, 1);
      float k[16]; for (float& e : k) { e = U(rng); e = e < 0.25f ? 0.f : e > 0.6f ? 1.f : e; }
      const float real = set % 4 == 3 ? 0.5f : 1.f, vis = set % 3 == 0 ? 1.f : set % 3 == 1 ? 0.f : 0.8f, lit = U(rng), T = 3000 * U(rng), sd = 6.2831853f * U(rng);
      for (int i = 0; i < 6; i++) View.SkyIrradianceEnvironmentMap[i] = float4(U(rng) - .5f, U(rng) - .5f, U(rng) - .5f, 1 + U(rng));
      View.SkyIrradianceEnvironmentMap[6] = float4(.2f, .1f, -.2f, 0); View.SkyLightColor = float4(1, 1, 1, 1); View.DirectionalLightColor = cam.sun < -4 ? float4(.1f, .12f, .15f, 0) : float4(8, 6, 4, 0);
      const float el = float(cam.sun) * 0.0174533f; const float4 Sun(std::cos(el) * std::cos(sd), std::cos(el) * std::sin(sd), std::sin(el), float(cam.sun));
      View.DirectionalLightDirection = cam.sun < -4 ? float3(.6f, .3f, .74f) : float3(Sun.x, Sun.y, Sun.z);
      for (int p = 0; p < px / 8; p++) {
        // 1920×1080 畫面上隨機一個像素，和右邊、下面那一個，投到海面
        const double t = std::tan(cam.fov * 0.5 * 0.0174533), ix = std::floor(U(rng) * 1920), iy = std::floor(U(rng) * 1080), cp = std::cos(cam.pitch * 0.0174533), sp = std::sin(cam.pitch * 0.0174533);
        double g[3][2]; bool ok = true;
        for (int q = 0; q < 3; q++) {
          const double u = ((ix + .5 + (q == 1)) / 960 - 1) * t, v = (1 - (iy + .5 + (q == 2)) / 540) * t * 1080 / 1920, dx = cp - v * sp, dz = sp + v * cp;
          if (dz > -1e-4) { ok = false; break; }
          g[q][0] = dx * cam.h / -dz; g[q][1] = u * cam.h / -dz;
        }
        if (!ok || std::hypot(g[0][0], g[0][1]) > 3e5) continue;
        gDX = float2(float(g[1][0] - g[0][0]), float(g[1][1] - g[0][1])); gDY = float2(float(g[2][0] - g[0][0]), float(g[2][1] - g[0][1]));
        const float3 P(float(g[0][0] * 100), float(g[0][1] * 100), 0), Rel(P.x, P.y, float(-cam.h * 100));
        AzrV2Out o[2]; float ex[2][5]; long rw[2], rs[2];
        for (int m = 0; m < 2; m++) {
          AZR_OC_SKIP = float(m); AZR_OC_OFF = 0; AZR_SEA_SUN = lit; AZR_SEA55_ON = AzrV2_On55(Sun.w);
          float* dst[] = {&AZR_SEA22_SKY, &AZR_SEA22_SPARK, &AZR_SEA22_TROUGH, &AZR_SEA22_ISLE, &AZR_SEA22_HAZE, &AZR_SEA22_NEAR, &AZR_SEA22_LINE, &AZR_SEA22_FLY, &AZR_SEA22_GRAD, &AZR_SEA22_RIPPLE, &AZR_SEA22_NIGHT, &AZR_SEA22_GLOW, &AZR_SEA22_RICH, &AZR_SEA22_SHORE, &AZR_SEA22_EVEN, &AZR_SEA22_KITHAZE};
          for (int i = 0; i < 16; i++) *dst[i] = k[i];
          AZR_SEA22_DAY = set == 5; AZR_SEA22_HIGH = k[2]; AZR_SEA22_FAN = k[5]; AZR_SEA22_REAL = real; AZR_SEA50_SURF = k[1]; AZR_SEA22_VIS = vis; AZR_SEA22_KITLUM = 1;
          AzrV2_gUnres = 1; AzrV2_gGust = 0; AzrV2_gEven = 0; AzrV2_gGlow = 0; AzrV2_gBack = 0; g_wave = g_sky = 0;
          o[m] = AzrOceanV2_Surface(g_T[0], g_s, g_T[1], g_s, g_T[2], g_s, g_T[3], g_s, g_T[4], g_s, g_T[5], g_s, g_shore, g_s, g_rows, g_s, g_rows, g_s, g_rows, g_s, g_isle, g_s, g_none, g_none, g_none, g_none, g_none, g_none, g_none, g_none, g_s, P, Rel, T, W, Gain, Fm, Sh, Mi, Box,
                                    float3(.0001f, .0006f, .0007f), float3(.00004f, .0001f, .0003f), float3(.004f, .0009f, .001f), float3(.0033f, .0016f, .0011f), Sun, float3(3, 2.5f, 2));
          ex[m][0] = AzrV2_gUnres; ex[m][1] = AzrV2_gGust; ex[m][2] = AzrV2_gEven; ex[m][3] = AzrV2_gGlow; ex[m][4] = o[m].Crest; rw[m] = g_wave; rs[m] = g_sky;
        }
        double d = std::max({Dif(o[0].Normal, o[1].Normal), Dif(o[0].NormalIsl, o[1].NormalIsl), Dif(o[0].Scat, o[1].Scat), Dif(o[0].Abs, o[1].Abs), Dif(o[0].Sss, o[1].Sss), Dif(o[0].Lit, o[1].Lit), Dif(o[0].Rough, o[1].Rough), Dif(o[0].Foam, o[1].Foam), Dif(o[0].Deep, o[1].Deep)});
        for (int i = 0; i < 5; i++) d = std::max(d, Dif(ex[0][i], ex[1][i]));
        if (!(d <= 1e-3)) diff++;
        if (!(d <= worst)) worst = d;
        n++; w0 += rw[0]; w1 += rw[1]; s0 += rs[0]; s1 += rs[1];
      }
    }
    std::printf("%-34s %8.1f %8.1f %8.1f %8.1f %10.2g %5ld/%ld\n", cam.name, double(w0) / n, double(w1) / n, double(s0) / n, double(s1) / n, worst, diff, n);
    bad += diff > 0;
  }
  // 島的倒影：碰不到島的方向直接跳過，和整條找完的結果比
  long miss = 0, hit = 0, wrong = 0;
  for (int i = 0; i < 30000; i++) {
    const float az = 6.2831853f * U(rng), far = 9000 * std::sqrt(U(rng)), a2 = 6.2831853f * U(rng), up = 0.5f * U(rng) * U(rng); const float2 PM(6000 + far * std::cos(a2), far * std::sin(a2));
    const float3 R = normalize(float3(std::cos(az), std::sin(az), up)); const float wd = 0.01f + 0.09f * U(rng), jit = U(rng); float cv[2], hz[2]; float4 c[2];
    for (int m = 0; m < 2; m++) { AZR_OC_SKIP = float(m); c[m] = AzrV2_IslandReflect(g_shore, g_s, g_isle, g_s, PM, R, Box, float3(.7f, 0, .7f), float3(3, 2, 1), float3(1, 1, 1), wd, jit, cv[m], hz[m]); }
    (cv[0] > 0 ? hit : miss)++; wrong += cv[0] != cv[1] || (cv[0] > 0 && (hz[0] != hz[1] || c[0].x != c[1].x || c[0].w != c[1].w));
  }
  std::printf("島的倒影 3 萬條：碰到 %ld、沒碰到 %ld，開和關不一樣 %ld\n", hit, miss, wrong); bad += wrong > 0;
  std::printf(bad ? "== 有 %d 個機位不一樣\n" : "== 全部機位：開和關算出來的一樣（相對差 0.1%% 以內）\n", bad);
  return bad ? 1 : 0;
}
