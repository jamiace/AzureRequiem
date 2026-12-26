// 島的影子高度圖離線檢查：和「每點往太陽逐步找、太陽盤切 16 層」的正確答案比，再看連續 17 秒每格變多少。
//   g++ -std=c++20 -O2 -fopenmp -Iue/Source/AzrWeather/Public tools/ue/island_shadow/check.cpp ue/Source/AzrWeather/Private/Core/AzrIslandShadow.cpp -o /tmp/isle_check
//   /tmp/isle_check <rock_height.bin> <圖的格數> [輸出資料夾]
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>
#include "Core/AzrIslandShadow.h"
using namespace azrw;
static const double kD = 3.14159265358979323846 / 180;

static double Truth(const IsleHeights& H, double az, double el, double x, double y, double z) {
  const double c = std::cos(az * kD), s = std::sin(az * kD);
  double worst = -1e9;      // 遮擋物最高的仰角（正切）
  for (double t = 6.0; t < 32000.0; t += t < 400 ? 5.0 : 12.0) {
    if (z + t * std::tan((el - .3) * kD) > 1900.0) break;
    worst = std::max(worst, (H.At(x + c * t, y + s * t) - z) / t);
  }
  const double f = std::clamp((std::atan(worst) / kD - (el - kIsleSunHalfDeg)) / (2 * kIsleSunHalfDeg), 0.0, 1.0);
  // 圓盤被水平線切掉的面積
  const double q = 2 * f - 1;
  return 1.0 - (0.5 + (q * std::sqrt(std::max(0.0, 1 - q * q)) + std::asin(q)) / 3.14159265358979323846);
}

int main(int argc, char** argv) {
  if (argc < 3) return 2;
  IsleHeights H;
  { FILE* f = std::fopen(argv[1], "rb"); float o[3]; int n; if (!f || std::fread(&n, 4, 1, f) != 1 || std::fread(o, 4, 3, f) != 3) return 2;
    H.n = n; H.x0 = o[0]; H.y0 = o[1]; H.cell = o[2]; H.h.resize(size_t(n) * size_t(n)); if (std::fread(H.h.data(), 4, H.h.size(), f) != H.h.size()) return 2; std::fclose(f); }
  std::setvbuf(stdout, nullptr, _IOLBF, 0);
  const int N = std::atoi(argv[2]);
  const IsleShadowArea A = FitIsleShadow(H);
  std::printf("圖 %d 格、一邊 %.1f km、一格 %.1f m\n", N, A.sizeM / 1000, A.sizeM / N);
  struct Case { const char* name; double az, el; };
  const Case cs[] = {{"正午", 180, 62}, {"下午", 235, 35}, {"斜陽", 255, 15}, {"低太陽", 265, 6}, {"日落前", 270, 2}};
  IsleShadowMap a, b, b2;
  for (const Case& c : cs) {
    const auto t0 = std::chrono::steady_clock::now();
    BuildIsleShadow(H, A, N, c.az, c.el, a);
    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    // 地面（帶看得到的網格誤差 ±1.5 m）和海面
    double se[2] = {}, bad[2] = {}, sh[2] = {}, shT[2] = {}; long cnt[2] = {};
    const int G = 360; std::vector<unsigned char> im(size_t(G) * G * 2);
#pragma omp parallel for schedule(dynamic, 8)
    for (int i = 0; i < G; i++) for (int j = 0; j < G; j++) {
      const double x = A.cx + ((i + .5) / G - .5) * A.sizeM * 1.15, y = A.cy + ((j + .5) / G - .5) * A.sizeM * 1.15, h = H.At(x, y), z = std::max(h, 0.0);
      const double nx = (H.At(x + 7, y) - H.At(x - 7, y)) / 14, ny = (H.At(x, y + 7) - H.At(x, y - 7)) / 14;
      const double nl = (-nx * std::cos(c.az * kD) - ny * std::sin(c.az * kD)) * std::cos(c.el * kD) + std::sin(c.el * kD);
      const int sea = h <= 0;
      const double t = Truth(H, c.az, c.el, x, y, z), g = IsleLit(a, a, 0, A, x, y, z + ((i * 7 + j * 13) % 5 - 2) * .75);
      im[(size_t(G - 1 - i) * G * 2 + size_t(j))] = (unsigned char)(t * (sea ? 200 : 255)); im[(size_t(G - 1 - i) * G * 2 + size_t(j + G))] = (unsigned char)(g * (sea ? 200 : 255));
      if (!sea && nl <= 0.02) continue;      // 背著太陽的面本來就沒有直射光
#pragma omp critical
      { se[sea] += (t - g) * (t - g); bad[sea] += std::fabs(t - g) > .5; sh[sea] += 1 - g; shT[sea] += 1 - t; cnt[sea]++; }
    }
    std::printf("%s 仰角 %.0f：算一張 %.0f ms｜地面 差(rms) %.3f、差過半 %.2f%%、影子面積 %.2f%%（正確 %.2f%%）｜海面 差 %.3f、差過半 %.2f%%、影子 %.2f%%（正確 %.2f%%）\n", c.name, c.el, ms,
      std::sqrt(se[0] / cnt[0]), 100 * bad[0] / cnt[0], 100 * sh[0] / cnt[0], 100 * shT[0] / cnt[0], std::sqrt(se[1] / cnt[1]), 100 * bad[1] / cnt[1], 100 * sh[1] / cnt[1], 100 * shT[1] / cnt[1]);
    if (argc > 3) { FILE* f = std::fopen((std::string(argv[3]) + "/" + c.name + ".pgm").c_str(), "wb"); std::fprintf(f, "P5 %d %d 255\n", G * 2, G); std::fwrite(im.data(), 1, im.size(), f); std::fclose(f); }
    // 連續 17 秒、每秒 30 格、8 倍速（方位也照一樣快走）。每 T 秒換一張：每點每格最多變多少，和換張那一格有沒有特別大
    const double rate = 360.0 / 86164 * 8;
    for (double T : {4.0, 8.0}) {
      std::vector<double> prev, px, py, pz; const int M = 12000;
      for (int k = 0; k < M; k++) { const double r1 = std::fmod(k * .7548776662, 1.0), r2 = std::fmod(k * .5698402910, 1.0); px.push_back(A.cx + (r1 - .5) * A.sizeM); py.push_back(A.cy + (r2 - .5) * A.sizeM); pz.push_back(std::max(0.0, H.At(px[size_t(k)], py[size_t(k)]))); }
      prev.assign(M, -1); double mxSwap = 0, mxIn = 0, err = 0; int seg = -1;
      for (int f = 0; f <= 17 * 30; f++) {
        const double t = f / 30.0; const int sg = int(t / T);
        if (sg != seg) { seg = sg; BuildIsleShadow(H, A, N, c.az + rate * sg * T, c.el - rate * .8 * sg * T, b); BuildIsleShadow(H, A, N, c.az + rate * (sg + 1) * T, c.el - rate * .8 * (sg + 1) * T, b2); }
        const bool sw = f > 0 && int((f - 1) / 30.0 / T) != sg; double m = 0;
#pragma omp parallel for reduction(max:m)
        for (int k = 0; k < M; k++) { const double v = IsleLit(b, b2, t / T - sg, A, px[size_t(k)], py[size_t(k)], pz[size_t(k)]); if (prev[size_t(k)] >= 0) m = std::max(m, std::fabs(v - prev[size_t(k)])); prev[size_t(k)] = v; }
        (sw ? mxSwap : mxIn) = std::max(sw ? mxSwap : mxIn, m);
      }
      (void)err; std::printf("   每 %.0f 秒換一張：一萬二千點裡單格最大變化 %.4f；換張那一格 %.4f（1＝全亮變全黑）\n", T, mxIn, mxSwap);
    }
  }
}
