// 浪紋讀貼圖（azr.OceanTex 1）和現算（0）比：同一個鏡頭各畫一張圖（左現算、右貼圖），量看得到的起伏，和一個像素裡漏掉的起伏。
// 漏掉的起伏＝一個像素只取 1 點，和取 16 點平均差多少；飛起來時它就是一明一暗的柵欄狀閃爍。用法見 rows_check.sh。
#include <cstdio>
#include <cstdlib>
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
static std::vector<Texture2D> g_mip; static Texture2D g_rows; static SamplerState g_s;
int main(int argc, char** argv) {
  const std::string raw = argv[1], out = argv[2]; const int NX = 256, NY = 1024;
  if (argc > 3) AZR_ROW_FINE = float(std::atof(argv[3]));
  std::vector<unsigned char> b(size_t(NX) * NY * 4); FILE* f = std::fopen(raw.c_str(), "rb"); if (!f || std::fread(b.data(), 1, b.size(), f) != b.size()) return 2; std::fclose(f);
  g_mip.resize(8); g_rows.mip = &g_mip; g_mip[0].n = NX; g_mip[0].v.resize(size_t(NX) * NY);
  for (size_t i = 0; i < size_t(NX) * NY; i++) g_mip[0].v[i] = float4(b[i * 4] / 255.f, b[i * 4 + 1] / 255.f, b[i * 4 + 2] / 255.f, 1);
  for (int m = 1; m < 8; m++) { const Texture2D& p = g_mip[size_t(m) - 1]; Texture2D& q = g_mip[size_t(m)]; q.n = p.n / 2; const int h = NY >> m; q.v.resize(size_t(q.n) * h);
    for (int y = 0; y < h; y++) for (int x = 0; x < q.n; x++) q.v[size_t(y) * q.n + x] = (p.v[size_t(y * 2) * p.n + x * 2] + p.v[size_t(y * 2) * p.n + x * 2 + 1] + p.v[size_t(y * 2 + 1) * p.n + x * 2] + p.v[size_t(y * 2 + 1) * p.n + x * 2 + 1]) * 0.25f; }
  const int W = 720, H = 480; const double hs[] = {30, 122, 914, 3048}, t = 1.0355 / 960;
  auto at = [&](double h, double x, double y, float2& P, float& FR, float& FW) { const double dz = -(0.004 + y * t), lat = (x - W / 2) * t, D = h / -dz; P = float2(float(D + 10000), float(lat * D + 4000)); FR = float(D * t / -dz); FW = float(D * t); };
  for (double h : hs) {
    std::vector<unsigned char> im(size_t(W) * 2 * H, 0);
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) for (int k = 0; k < 2; k++) {
      float2 P; float FR, FW; at(h, x + .5, y + .5, P, FR, FW); AZR_OC_TEX = float(k);
      const float2 r = AzrV2_RowsAt(g_rows, g_s, P, float2(1, 0), FR, FW, 100.f); const float g = AzrV2_GrainAt(g_rows, g_s, P, float2(1, 0), FR, FW, 100.f);
      im[size_t(y) * W * 2 + size_t(k * W + x)] = (unsigned char)(255 * saturate(y < H / 2 ? 0.5f + 0.3f * r.x : saturate(0.42f + 0.34f * r.x) * 0.5f + g * 0.5f));
    }
    for (int k = 0; k < 2; k++) {
      double m[2] = {}, sq[2] = {}, al[2] = {}; long n = 0; AZR_OC_TEX = float(k);
      for (int y = 3; y < H; y += 9) for (int x = 5; x < W; x += 13) {
        float2 P; float FR, FW, c[2], a[2] = {}; at(h, x + .5, y + .5, P, FR, FW); const float fr = FR, fw = FW;
        c[0] = AzrV2_RowsAt(g_rows, g_s, P, float2(1, 0), fr, fw, 100.f).x; c[1] = AzrV2_GrainAt(g_rows, g_s, P, float2(1, 0), fr, fw, 100.f);
        for (int j = 0; j < 16; j++) { at(h, x + (j % 4 + .5) / 4, y + (j / 4 + .5) / 4, P, FR, FW); a[0] += AzrV2_RowsAt(g_rows, g_s, P, float2(1, 0), fr, fw, 100.f).x / 16; a[1] += AzrV2_GrainAt(g_rows, g_s, P, float2(1, 0), fr, fw, 100.f) / 16; }
        for (int q = 0; q < 2; q++) { m[q] += a[q]; sq[q] += a[q] * a[q]; al[q] += (c[q] - a[q]) * (c[q] - a[q]); } n++;
      }
      for (int q = 0; q < 2; q++) { m[q] /= n; sq[q] = std::sqrt(sq[q] / n - m[q] * m[q]); al[q] = std::sqrt(al[q] / n); }
      std::printf("%5.0f m %s：浪紋 看得到 %.3f、漏掉 %.3f（%3.0f%%）、平均 %.3f；碎亮點 看得到 %.3f、漏掉 %.3f（%3.0f%%）\n", h, k ? "貼圖" : "現算", sq[0], al[0], 100 * al[0] / sq[0], m[0], sq[1], al[1], 100 * al[1] / sq[1]);
    }
    f = std::fopen((out + "/rows_" + std::to_string(int(h)) + ".pgm").c_str(), "wb"); std::fprintf(f, "P5\n%d %d\n255\n", W * 2, H); std::fwrite(im.data(), 1, im.size(), f); std::fclose(f);
  }
}
