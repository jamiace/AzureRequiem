// ue/Shaders/AzrOcean.ush 的 CPU 測試：把 .ush 當 C++ 編譯（tools/ue/ground_hlsl_shim.h），檢查著色器本身的數學。
//   tools/ue/ground_run.sh 先把 .ush 改寫成 $OUT/AzrOcean_cpu.h（swizzle → 函式、out → 參考），再編譯這個檔。
//   檢查：位移在範圍外為 0、浪峰不翻成迴圈（含雜訊扭曲與浪群）、法線與位移高度場的數值梯度一致、粗糙度範圍與隨風速變大、
//         網格線在 1 km／10 km 整數倍上、格子中間沒有線、關掉網格就沒有、白浪範圍
#include "ground_hlsl_shim.h"
#include "AzrOcean_cpu.h"
#include <cstdio>
#include <string>
float g_ddx = 0, g_fw = 0;
static int g_fail = 0, g_n = 0;
static void check(bool ok, const std::string& w) { g_n++; if (!ok) { g_fail++; std::printf("  失敗：%s\n", w.c_str()); } }

int main() {
  std::printf("== 5. AzrOcean.ush（當 C++ 編譯）\n");
  const float Hs = 2.0f, L = 150.f, Dir = 270.f, Chop = 0.8f, Range = 1500.f;
  // 位移：範圍外 0
  {
    float3 far = AzrOcean_WPO(float3(250000, 0, 0), float3(250000, 0, 0), 3.f, Hs, L, Dir, Chop, Range);
    check(far.x == 0 && far.y == 0 && far.z == 0, "位移範圍外為 0");
    float mx = 0; for (float x = 0; x < 3000; x += 7.7f) { float3 d = AzrOcean_WPO(float3(x * 100, 0, 0), float3(x * 10, 0, 0), 3.f, Hs, L, Dir, Chop, Range); mx = std::max(mx, std::fabs(d.z)); }
    std::printf("  Hs 2 m 的最大垂直位移 %.2f m\n", mx / 100);
    check(mx > 50 && mx < 2.0f * Hs * 100 * 2.0f, "垂直位移量級合理（Hs 的一半到兩倍之間的峰值）");
  }
  // 浪峰不翻成迴圈（最極端：Hs 15、最長 20 m、尖銳度 2；含扭曲與浪群）
  {
    double minJ = 1e9; const float h = 0.02f;
    for (float x = 0; x < 80; x += 0.53f) for (float y = 0; y < 80; y += 0.61f) {
      auto D = [&](float px, float py) { return AzrOcean_WPO(float3(px * 100, py * 100, 0), float3(0, 0, 0), 1.7f, 15.f, 20.f, Dir, 2.f, Range); };
      float3 a = D(x, y), b = D(x + h, y), c = D(x, y + h);
      const double j11 = 1 + (b.x - a.x) / 100 / h, j12 = (c.x - a.x) / 100 / h, j21 = (b.y - a.y) / 100 / h, j22 = 1 + (c.y - a.y) / 100 / h;
      minJ = std::min(minJ, j11 * j22 - j12 * j21);
    }
    std::printf("  極端參數的最小 Jacobian %.3f\n", minJ);
    check(minJ > 0, "著色器的位移不翻成迴圈");
  }
  // 法線 vs 位移高度的數值梯度（尖銳度 0、無風、最長 80 m：長浪的斜率變異數已超過 Cox–Munk → 沒有短波紋；近處 → 不淡出）
  {
    double worst = 0; int n = 0;
    for (float x = 100; x < 400; x += 13.3f) for (float y = 50; y < 300; y += 11.1f) {
      auto Z = [&](float px, float py) { return AzrOcean_WPO(float3(px * 100, py * 100, 0), float3(0, 0, 0), 2.f, Hs, 80.f, Dir, 0.f, Range).z / 100; };
      const float e = 0.05f;
      const double gx = (Z(x + e, y) - Z(x - e, y)) / (2 * e), gy = (Z(x, y + e) - Z(x, y - e)) / (2 * e);
      const float3 nn = AzrOcean_Normal(float3(x * 100, y * 100, 0), float3(0, 0, 0), 2.f, float4(Hs, 80.f, Dir, 0.f), float4(0.f, 1.f, 0.f, 0.f));
      const double ex = -gx, ey = -gy, el = std::sqrt(ex * ex + ey * ey + 1);
      worst = std::max(worst, std::max(std::fabs(nn.x - ex / el), std::fabs(nn.y - ey / el))); n++;
    }
    std::printf("  法線與位移高度場梯度的最大差 %.4f（%d 點，含雜訊扭曲與浪群的連鎖律）\n", worst, n);
    check(worst < 0.003, "法線 ≈ 位移高度場的梯度");
  }
  // 粗糙度
  {
    float r0 = 1, r1 = 0; bool inRange = true;
    for (float w = 0; w <= 30; w += 3) {
      g_ddx = 50;      // 遠處：波紋都被濾掉
      float r = AzrOcean_Roughness(float3(1e5f, 2e5f, 0), float3(3e5f, 0, 0), 1.f, float4(1.f, 263.f, Dir, w), float4(0.6f, 1.f, 0.f, 0.2f));
      if (!(r >= 0.02f && r <= 1.f)) inRange = false;
      if (w == 0) r0 = r;
      if (w == 30) r1 = r;
    }
    g_ddx = 0;
    float rn = AzrOcean_Roughness(float3(1e5f, 2e5f, 0), float3(3000, 0, 0), 1.f, float4(1.f, 263.f, Dir, 7.f), float4(0.6f, 1.f, 0.f, 0.2f));
    g_ddx = 50;
    float rf = AzrOcean_Roughness(float3(1e5f, 2e5f, 0), float3(3e6f, 0, 0), 1.f, float4(1.f, 263.f, Dir, 7.f), float4(0.6f, 1.f, 0.f, 0.2f));
    g_ddx = 0;
    std::printf("  粗糙度：無風遠處 %.3f、30 m/s 遠處 %.3f；7 m/s 近處 %.3f、遠處 %.3f\n", r0, r1, rn, rf);
    check(inRange && r1 > r0 && rf > rn, "粗糙度在 0.02～1、風越大越粗、遠處（波紋被濾掉）比近處粗");
    float rmin = AzrOcean_Roughness(float3(0, 0, 0), float3(3000, 0, 0), 1.f, float4(1.f, 263.f, Dir, 0.f), float4(0.6f, 1.f, 0.7f, 0.2f));
    check(std::fabs(rmin - 0.7f) < 1e-6f, "OceanRoughness 是最小粗糙度");
  }
  // 網格
  {
    g_fw = 0.002f;      // 每像素 0.002 格（1 km 格 → 2 m／像素）
    float4 on = AzrOcean_Grid(float3(300000, 123456, 0), 1.f, 1.f, 10.f);      // X = 3 km：在細線上
    float4 mid = AzrOcean_Grid(float3(350000, 123456, 0), 1.f, 1.f, 10.f);
    float4 bold = AzrOcean_Grid(float3(1000000, 555555, 0), 1.f, 1.f, 10.f);
    float4 off = AzrOcean_Grid(float3(300000, 123456, 0), 0.f, 1.f, 10.f);
    std::printf("  網格覆蓋率：細線上 %.2f、格子中間 %.2f、粗線上 %.2f（顏色 %.2f %.2f %.2f）、關閉 %.2f\n", on.w, mid.w, bold.w, bold.x, bold.y, bold.z, off.w);
    check(on.w > 0.9f && mid.w < 0.01f && bold.w > 0.9f && bold.x > 0.6f && off.w == 0, "網格線在整數倍上、中間沒有線、粗線比較亮、關閉就沒有");
    g_fw = 3.f;      // 格子比像素小很多：平均成線的顏色
    float4 avg = AzrOcean_Grid(float3(350000, 123456, 0), 1.f, 1.f, 10.f);
    check(avg.w > 0.9f, "遠處格子比像素小時，覆蓋率趨近 1（網頁版：越近地平線越接近線的顏色）");
    g_fw = 0;
  }
  // 白浪、表層、Opacity
  {
    float fmx = 0; bool ok = true;
    for (float x = 0; x < 2000; x += 3.1f) for (float y = 0; y < 2000; y += 97.f) {
      AzrOceanSurf S = AzrOcean_Surface(float3(x * 100, y * 100, 0), float3(x * 10, 0, 0), 5.f, 4.f, 263.f, Dir, 15.f, 0.6f, 1.f, 1.f, 1.f);
      if (!(S.Foam >= 0 && S.Foam <= 0.6f) || !(S.Normal.z > 0)) ok = false;
      fmx = std::max(fmx, S.Foam);
      const float op = AzrOcean_Opacity(float3(x * 100, y * 100, 0), float3(x * 10, 0, 0), float3(x * 100, y * 100, 0), 5.f, float4(4.f, 263.f, Dir, 15.f), float4(0.6f, 1.f, 0.f, 1.f), float4(0.f, 1.f, 10.f, 0.5f));
      if (std::fabs(op - S.Foam) > 1e-6f) ok = false;
    }
    std::printf("  大浪強風時白浪最大 %.2f\n", fmx);
    check(ok && fmx > 0.05f, "白浪 0～0.6、法線朝上、網格關閉時 Opacity = 白浪");
  }
  std::printf("== %s：%d 項檢查，%d 項失敗\n", g_fail ? "有失敗" : "全部通過", g_n, g_fail);
  return g_fail ? 1 : 0;
}
