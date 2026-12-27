// 夜裡的海（azr.OceanNight）：太陽 -3 到 -10 度有沒有突然變色的離線核對。真正的 AzrOceanV2.ush 當 C++ 編譯
#include "ocean_v2_shim.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <random>
#include <string>
static float2 gDX, gDY;
#define ddx(p) gDX
#define ddy(p) gDY
#include "AzrOcean_cpu.h"
static long g_wave = 0, g_sky = 0;      // 讀浪貼圖、讀天空各幾次
#include "AzrOceanV2_count.h"
#undef ddx
#undef ddy
#include "../../ue/Source/AzrWeather/Ground/AzrGroundCore.h"
float g_ddx = 0, g_fw = 0;
static Texture3D g_T[6];
static Texture2D g_shore, g_sky2, g_noise, g_none;
static Texture3D g_isle;
static SamplerState g_s;
static bool Load(Texture3D& t, const std::string& f, int n, int nz) {
  FILE* h = std::fopen(f.c_str(), "rb"); if (!h) return false;
  std::vector<uint16_t> r(size_t(n) * n * nz * 4); const bool ok = std::fread(r.data(), 2, r.size(), h) == r.size(); std::fclose(h);
  std::vector<float4> v(r.size() / 4);
  for (size_t i = 0; i < v.size(); i++) v[i] = float4(r[i * 4] / 65535.f, r[i * 4 + 1] / 65535.f, r[i * 4 + 2] / 65535.f, r[i * 4 + 3] / 65535.f);
  t.Init(n, n, nz, v); return ok;
}

// 入夜那段海有沒有突然變色：太陽 -3 度掃到 -10 度，每 0.1 度算同一批像素，看相鄰兩步差多少。先跑 skip_check.sh <暫存資料夾>，再 g++ -std=c++17 -O1 -w -I<暫存> -Itools/ue -Itools/ue/ocean_perf tools/ue/ocean_perf/night_sweep.cpp ue/Source/AzrWeather/Ground/AzrGroundCore.cpp，執行時給 <暫存>/tex
int main(int argc, char** argv) {
  const std::string dir = argc > 1 ? argv[1] : ".";
  for (int c = 0; c < 3; c++) for (int k = 0; k < 2; k++) if (!Load(g_T[c * 2 + k], dir + "/" + std::string(k ? "B" : "A") + char('0' + c) + ".raw", c < 2 ? 256 : 128, 64)) { std::printf("讀不到浪貼圖\n"); return 2; }
  g_shore.n = 256; g_shore.v.assign(65536, float4(50000, 200, 1, 0)); const float boxM = 16000; const float4 Box((60000 - boxM / 2) * 100, -boxM / 2 * 100, boxM * 100, 1);
  int bad = 0; std::printf("%-26s %-6s %10s %10s %14s %8s\n", "鏡頭", "開關", "-3 度", "-10 度", "相鄰最大變化", "在幾度");
  // 太陽在方位 0；最亮的燈在 -5.05 度從太陽換成月亮（方位 105 度、仰角 48 度），比遊戲裡更突然
  for (int cam = 0; cam < 6; cam++) for (int on = 0; on < 2; on++) {
    const double h = cam < 3 ? 122 : cam < 5 ? 914 : 9144, yaw = (cam % 3) * 1.5707963, pitch = cam < 3 ? -4 : -10; std::mt19937 rng(5); std::uniform_real_distribution<float> U(0, 1);
    double px[400][2]; for (auto& p : px) { p[0] = U(rng); p[1] = U(rng); }
    double prev = -1, first = 0, last = 0, worst = 0, at = 0;
    for (int st0 = 0; st0 <= 70; st0++) {
      const float sun = -3.f - .1f * st0, el = sun * .0174533f; const bool moon = sun < -5.05f;
      const float4 Sun(std::cos(el), 0, std::sin(el), sun); const float set = 3, T = 1000;
      azr::ground::OceanV2Inputs in; const float wk = set / 7.f; in.hs = 0.4 + 5 * wk; in.cloudWind = 5 + 16 * wk; in.swellFrac = 0.5; const auto st = azr::ground::OceanV2Compute(in);
      const float4 W(float(in.hs), 263, 40.f * set, float(in.cloudWind)), Gain(float(st.gain[0]), float(st.gain[1]), float(st.gain[2]), float(st.chopEff)), Fm(float(st.jThresh), float(st.jSigma), float(st.coverage), 1), Sh(0.5f, 100, 700, 1), Mi(float(st.u10), 0.03f, 8, 1);

      const float day = std::exp((sun + 3) * .5f);      // 天慢慢暗，靠太陽那一側比較亮
      for (int i = 0; i < 3; i++) View.SkyIrradianceEnvironmentMap[i] = float4(.3f * day, 0, -.2f * day, .03f + day);
      for (int i = 3; i < 7; i++) View.SkyIrradianceEnvironmentMap[i] = float4(0, 0, 0, 0);
      View.SkyLightColor = float4(1, 1, 1, 1); View.DirectionalLightColor = moon ? float4(.1f, .12f, .15f, 0) : float4(0, 0, 0, 0);
      View.DirectionalLightDirection = moon ? float3(-.17f, .64f, .74f) : float3(Sun.x, Sun.y, Sun.z);
      double sum = 0; int n = 0;
      for (auto& q0 : px) {
        const double t = std::tan(60 * 0.5 * 0.0174533), ix = std::floor(q0[0] * 1920), iy = std::floor(q0[1] * 1080), cp = std::cos(pitch * 0.0174533), sp = std::sin(pitch * 0.0174533); double g[3][2]; bool ok = true;
        for (int q = 0; q < 3; q++) {
          const double u = ((ix + .5 + (q == 1)) / 960 - 1) * t, v = (1 - (iy + .5 + (q == 2)) / 540) * t * 1080 / 1920, dx = cp - v * sp, dz = sp + v * cp;
          if (dz > -1e-4) { ok = false; break; }
          const double a = dx * h / -dz, b = u * h / -dz; g[q][0] = a * std::cos(yaw) - b * std::sin(yaw); g[q][1] = a * std::sin(yaw) + b * std::cos(yaw);
        }
        if (!ok || std::hypot(g[0][0], g[0][1]) > 3e5) continue;
        gDX = float2(float(g[1][0] - g[0][0]), float(g[1][1] - g[0][1])); gDY = float2(float(g[2][0] - g[0][0]), float(g[2][1] - g[0][1]));
        const float3 P(float(g[0][0] * 100), float(g[0][1] * 100), 0), Rel(P.x, P.y, float(-h * 100));
        AZR_OC_SKIP = 1; AZR_OC_OFF = 0; AZR_OC_NIGHT = float(on); AZR_SEA_SUN = 1; AZR_SEA55_ON = AzrV2_On55(Sun.w); AZR_SEA22_REAL = 1; AZR_SEA22_VIS = 1;
        AzrV2_gUnres = 1; AzrV2_gGust = 0; AzrV2_gEven = 0; AzrV2_gGlow = 0; AzrV2_gBack = 0;
        const AzrV2Out o = AzrOceanV2_Surface(g_T[0], g_s, g_T[1], g_s, g_T[2], g_s, g_T[3], g_s, g_T[4], g_s, g_T[5], g_s, g_shore, g_s, g_isle, g_s, g_sky2, g_s, g_noise, g_s, g_none, g_none, g_none, g_none, g_none, g_none, g_none, g_none, g_s, P, Rel, T, W, Gain, Fm, Sh, Mi, Box,
                                    float3(.0001f, .0006f, .0007f), float3(.00004f, .0001f, .0003f), float3(.004f, .0009f, .001f), float3(.0033f, .0016f, .0011f), Sun, float3(3, 2.5f, 2));
        const float3 V = normalize(float3(-Rel.x, -Rel.y, -Rel.z)); const float3 R = o.Normal * (2.f * dot(V, o.Normal)) - V;
        const float F = .008f + .392f * std::pow(1.f - std::max(0.f, dot(V, o.Normal)), 5.f); const float3 sky = AzrV2_SkyDir(float3(R.x, R.y, std::fabs(R.z)));      // 引擎自己的倒影，照它的算法估
        const float w = dot(o.Scat, float3(1, 1, 1)) / std::max(1e-6f, dot(o.Scat + o.Abs, float3(1, 1, 1))) * .05f * (.03f + day);
        sum += dot(o.Sss + sky * (F * (1 - AzrV2_ReflDown(o.Normal, V, float(std::hypot(g[0][0], g[0][1]))))), float3(.2126f, .7152f, .0722f)) + w; n++;
      }
      sum /= n; if (!st0) first = sum; last = sum;
      if (prev >= 0) { const double d = std::fabs(sum - prev) / prev; if (d > worst) { worst = d; at = sun; } } prev = sum;
    }
    const char* nm[] = {"400 呎 朝太陽", "400 呎 朝月亮", "400 呎 背太陽", "3,000 呎 朝太陽", "3,000 呎 朝月亮", "30,000 呎 背太陽"};
    std::printf("%-26s %-6s %10.4f %10.4f %12.1f %% %8.1f\n", nm[cam], on ? "開" : "關", first, last, worst * 100, at); bad += on && worst > .08;
  }
  std::printf(bad ? "== 有 %d 個鏡頭一步變太多\n" : "== 連續：每 0.1 度的變化都在 8%% 以內（天本身每步暗約 5%%）\n", bad); return bad ? 1 : 0;
}
