// 抬頭顯示有沒有跟著鏡頭邊緣校正：同一批方向，抬頭顯示用的 EdgeFix 和引擎的 PaniniProjection（照抄 5.9 LensDistortion.cpp 與左右對齊）各算一次，差要在 .01 像素內
// 編譯：g++ -std=c++20 -O2 -I ue/Source/AzureRequiem tools/ue/lens_edge/hud_test.cpp ue/Source/AzureRequiem/Hud/AzrHudCore.cpp ue/Source/AzureRequiem/Flight/*.cpp -o <暫存>/edge && <暫存>/edge
#include "Hud/AzrHudCore.h"
#include <cmath>
#include <cstdio>
static void Engine(double x, double y, double d, double& u, double& v) { const double i = 1 / std::sqrt(1 + x * x), sn = x * i, tn = y * i, c = std::sqrt(1 - sn * sn), S = (d + 1) / (d + c); u = S * sn; v = S * tn; }
int main() {
  double worst = 0, miss = 0;
  for (double fov : {58.0, 62.0, 70.0, 80.0}) for (double d : {.25, .5, 1.0}) {
    const double ty = std::tan(fov * 3.14159265358979 / 360), tx = ty * 16 / 9; double fx, fy; Engine(tx, 0, d, fx, fy); const double fit = tx / fx;
    for (int i = -20; i <= 20; i++) for (int j = -20; j <= 20; j++) { const double x = tx * i / 20, y = ty * j / 20; double a = x, b = y, u, v; azr::EdgeFix(a, b, tx, d); Engine(x, y, d, u, v);
      worst = std::max(worst, std::hypot((a - u * fit) / ty * 540, (b - v * fit) / ty * 540)); if (fov == 62 && d == .5) miss = std::max(miss, std::hypot((a - x) / ty * 540, (b - y) / ty * 540)); }
  }
  std::printf("和引擎的式子最大差 %.5f 像素；抬頭顯示若沒跟著校正（62 度、開一半）最多偏 %.0f 像素\n", worst, miss); return worst > .01;
}
