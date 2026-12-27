// 說明見 noise_check.sh
#include "ocean_v2_shim.h"
#include <cstdio>
#include <random>
#include "AzrOcean_cpu.h"
static long g_hash = 0, g_tap = 0;
// 顯示卡的雙線性取樣：四周繞圈、16 位元存、內插的比例只有 8 位元
struct NoiseTex { std::vector<float> v; float4 SampleLevel(SamplerState, float2 uv, float) const {
  g_tap++; const int n = 289; const float x = uv.x * n - .5f, y = uv.y * n - .5f; const int i = int(std::floor(x)), j = int(std::floor(y)); const float fx = std::floor((x - i) * 256 + .5f) / 256, fy = std::floor((y - j) * 256 + .5f) / 256;
  auto at = [&](int a, int b) { return v[size_t((b + n) % n) * n + (a + n) % n]; }; const float r = (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy; return float4(r, r, r, 1); } };
static float2 gDX, gDY;
#define ddx(p) gDX
#define ddy(p) gDY
#include "AzrOceanV2_noise.h"
#undef ddx
#undef ddy
#include "../../ue/Source/AzrWeather/Ground/AzrGroundCore.h"
float g_ddx = 0, g_fw = 0;
int main() {
  NoiseTex T; T.v.resize(289 * 289); int wrong = 0; SamplerState s;
  for (int y = 0; y < 289; y++) for (int x = 0; x < 289; x++) { const float h = azr::ground::OceanRowHash(x, y); wrong += std::fabs(h - AzrV2_RowHash(float2(float(x), float(y)))) > 1e-6f; T.v[y * 289 + x] = std::round(h * 65535.f) / 65535.f; }
  std::printf("亂數表 289×289：和著色器的亂數不一樣的 %d 格\n", wrong); int bad = wrong;
  std::mt19937 g(7); std::uniform_real_distribution<float> U(0, 1);
  for (float alt : {30.f, 122.f, 914.f, 3048.f, 9144.f}) {
    double e[3] = {}, mx[3] = {}, sd = 0; long h = 0, t = 0; const int N = 20000;
    for (int i = 0; i < N; i++) {      // 1920×1080、視野 60 度的像素：往下看 0.3～45 度
      const float pi = .005f + .78f * U(g) * U(g), D = alt / std::tan(pi), a = 6.2831853f * U(g), px = .00055f * alt / std::sin(pi), FR = px / std::sin(pi), Ti = 4000 * U(g), al = 6.2831853f * U(g);
      const float2 P(30000 * (U(g) - .5f) + D * std::cos(a), 30000 * (U(g) - .5f) + D * std::sin(a)), Al(std::cos(al), std::sin(al)); float2 r[2]; float q[2];
      for (int m = 0; m < 2; m++) { AZR_OC_NOISE = float(m); g_hash = g_tap = 0; r[m] = AzrV2_Rows(T, s, P, Al, FR, px, Ti); q[m] = AzrV2_Grain(T, s, P, Al, FR, px, Ti); if (m) t += g_tap; else h += g_hash; }
      const double d[3] = {std::fabs(r[0].x - r[1].x), std::fabs(r[0].y - r[1].y), std::fabs(q[0] - q[1])}; for (int k = 0; k < 3; k++) { e[k] += d[k]; mx[k] = std::max(mx[k], d[k]); } sd += r[0].x * r[0].x;
    }
    std::printf("高 %5.0f m：每點亂數 %5.1f 次 → 讀圖 %4.1f 次；浪紋平均差 %.4f、最大 %.3f（浪紋本身起伏 %.2f）；切段差 %.4f、%.3f；碎亮粒差 %.4f、%.3f\n", alt, double(h) / N, double(t) / N, e[0] / N, mx[0], std::sqrt(sd / N), e[1] / N, mx[1], e[2] / N, mx[2]);
    bad += e[0] / N > .01 || mx[0] > .1 || e[2] / N > .01;
  }
  std::puts(bad ? "== 不一樣" : "== 查表和現算一樣（浪紋平均差 .01 以內、最大 .1 以內）"); return bad ? 1 : 0;
}
