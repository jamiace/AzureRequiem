// 浪紋讀貼圖（azr.OceanTex 1）和現算（0）比：同一個鏡頭各畫一張圖（左現算、右貼圖），並比平均、起伏、相鄰兩格的變化。
// 用法見 rows_check.sh。花紋的亂數不同，不會逐點一樣；要一樣的是平均、起伏和看起來的樣子。
#include <cstdio>
#include <cmath>
#include <vector>
#include <string>
#include "ocean_v2_shim.h"
static float2 gDX, gDY;
#define ddx(p) gDX
#define ddy(p) gDY
#include "AzrFarBend_cpu.h"
#include "AzrOcean_cpu.h"
static long g_wave = 0, g_sky = 0;
#include "AzrOceanV2_count.h"
float g_ddx = 0, g_fw = 0;
static std::vector<Texture2D> g_mip(3); static Texture2D g_rows; static SamplerState g_s;
int main(int argc, char** argv) {
  const std::string raw = argv[1], out = argv[2]; const int N = 1024;
  std::vector<unsigned char> b(size_t(N) * N * 4); FILE* f = std::fopen(raw.c_str(), "rb"); if (!f || std::fread(b.data(), 1, b.size(), f) != b.size()) return 2; std::fclose(f);
  g_rows.mip = &g_mip; g_mip[0].n = N; g_mip[0].v.resize(size_t(N) * N);
  for (size_t i = 0; i < size_t(N) * N; i++) g_mip[0].v[i] = float4(b[i * 4] / 255.f, b[i * 4 + 1] / 255.f, b[i * 4 + 2] / 255.f, 1);
  for (int m = 1; m < 3; m++) { const Texture2D& p = g_mip[size_t(m) - 1]; Texture2D& q = g_mip[size_t(m)]; q.n = p.n / 2; q.v.resize(size_t(q.n) * q.n);
    for (int y = 0; y < q.n; y++) for (int x = 0; x < q.n; x++) q.v[size_t(y) * q.n + x] = (p.v[size_t(y * 2) * p.n + x * 2] + p.v[size_t(y * 2) * p.n + x * 2 + 1] + p.v[size_t(y * 2 + 1) * p.n + x * 2] + p.v[size_t(y * 2 + 1) * p.n + x * 2 + 1]) * 0.25f; }
  const int W = 720, H = 480; const double hs[] = {30, 122, 914, 3048};
  for (double h : hs) {
    std::vector<unsigned char> im(size_t(W) * 2 * H, 0); double mean[2][2] = {}, sq[2][2] = {}, mv[2] = {}; long n = 0;
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
      const double t = 1.0355 / 960, dz = -(0.004 + (y + .5) * t), lat = (x - W / 2) * t, D = h / -dz; const float2 P(float(D + 10000), float(lat * D + 4000));
      const float FR = float(D * t / -dz), FW = float(D * t);
      for (int k = 0; k < 2; k++) {
        AZR_OC_TEX = float(k);
        const float2 r = AzrV2_RowsAt(g_rows, g_s, P, float2(1, 0), FR, FW, 100.f); const float g = AzrV2_GrainAt(g_rows, g_s, P, float2(1, 0), FR, FW, 100.f);
        const float2 r2 = AzrV2_RowsAt(g_rows, g_s, P, float2(1, 0), FR, FW, 100.f + 1 / 30.f);
        mean[k][0] += r.x; sq[k][0] += r.x * r.x; mean[k][1] += g; sq[k][1] += g * g; mv[k] += std::fabs(r2.x - r.x);
        const float show = y < H / 2 ? 0.5f + 0.3f * r.x : saturate(0.42f + 0.34f * r.x) * 0.5f + g * 0.5f;
        im[size_t(y) * W * 2 + size_t(k * W + x)] = (unsigned char)(255 * saturate(show));
      }
      n++;
    }
    std::printf("%5.0f m 現算／貼圖：浪紋平均 %.3f／%.3f，起伏 %.3f／%.3f；碎亮點平均 %.3f／%.3f，起伏 %.3f／%.3f；1/30 秒的變化 %.4f／%.4f\n", h,
      mean[0][0] / n, mean[1][0] / n, std::sqrt(sq[0][0] / n - mean[0][0] * mean[0][0] / n / n), std::sqrt(sq[1][0] / n - mean[1][0] * mean[1][0] / n / n),
      mean[0][1] / n, mean[1][1] / n, std::sqrt(sq[0][1] / n - mean[0][1] * mean[0][1] / n / n), std::sqrt(sq[1][1] / n - mean[1][1] * mean[1][1] / n / n), mv[0] / n, mv[1] / n);
    f = std::fopen((out + "/rows_" + std::to_string(int(h)) + ".pgm").c_str(), "wb"); std::fprintf(f, "P5\n%d %d\n255\n", W * 2, H); std::fwrite(im.data(), 1, im.size(), f); std::fclose(f);
  }
}
