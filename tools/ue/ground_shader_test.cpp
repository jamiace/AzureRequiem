// ue/Shaders/AzrOcean.ush 的 CPU 測試：把 .ush 當 C++ 編譯（tools/ue/ground_hlsl_shim.h），檢查著色器本身的數學。
//   tools/ue/ground_run.sh 先把 .ush 改寫成 $OUT/AzrOcean_cpu.h（swizzle → 函式、out → 參考），再編譯這個檔。
//   檢查：位移在範圍外為 0、浪峰不翻成迴圈（含雜訊扭曲與浪群）、法線與位移高度場的數值梯度一致、粗糙度範圍與隨風速變大、
//         網格線在 1 km／10 km 整數倍上、格子中間沒有線、關掉網格就沒有、白浪範圍
#include "ocean_v2_shim.h"  // 含 Texture2D 替身（r12 AzrOcean.ush 讀貼圖）
#include "AzrFarBend_cpu.h"
#include "AzrOcean_cpu.h"
#include "AzrHaze_cpu.h"
#include <cstdio>
#include <string>
float g_ddx = 0, g_fw = 0;
static int g_fail = 0, g_n = 0;
static void check(bool ok, const std::string& w) { g_n++; if (!ok) { g_fail++; std::printf("  失敗：%s\n", w.c_str()); } }
struct Stat2 { double mx = 0; void add(double d) { if (d > mx) mx = d; } };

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
      const float op = AzrOcean_Opacity(float3(x * 100, y * 100, 0), float3(x * 10, 0, 0), float3(x * 100, y * 100, 0), 5.f, float4(4.f, 263.f, Dir, 15.f), float4(0.6f, 1.f, 0.f, 1.f), float4(0.f, 1.f, 10.f, 0.5f), 0.f);
      if (std::fabs(op - S.Foam) > 1e-6f) ok = false;
    }
    std::printf("  大浪強風時白浪最大 %.2f\n", fmx);
    check(ok && fmx > 0.05f, "白浪 0～0.6、法線朝上、網格關閉時 Opacity = 白浪");
  }
  // 網格的網頁畫法（OceanGridWeb 1）：只走 Emissive、顏色 hex/255 原樣（不轉線性）、亮度 1＝網頁；底色與 Opacity 沒有網格
  {
    g_fw = 0.002f;
    const float4 G(1.f, 1.f, 10.f, 1.f);
    const float3 qBold(1000000, 555555, 0), qFine(300000, 123456, 0), qMid(350000, 123456, 0);
    float3 eb = AzrOcean_GridEmissive(qBold, G, 1.f), ef = AzrOcean_GridEmissive(qFine, G, 1.f), em = AzrOcean_GridEmissive(qMid, G, 1.f);
    float3 eOld = AzrOcean_GridEmissive(qBold, float4(1.f, 1.f, 10.f, 0.5f), 0.f);
    const float3 pos(100000, 200000, 0), rel(3000, 0, 0);
    const float4 W(1.f, 263.f, Dir, 7.f), C(0.6f, 1.f, 0.05f, 0.f);      // 白浪 0：只看網格
    float opWeb = AzrOcean_Opacity(pos, rel, qBold, 1.f, W, C, G, 1.f), opOld = AzrOcean_Opacity(pos, rel, qBold, 1.f, W, C, G, 0.f);
    float3 bcWeb = AzrOcean_BaseColor(pos, rel, qBold, 1.f, W, C, G, float3(0.8f, 0.84f, 0.88f), float3(0.01f, 0.09f, 0.22f), 0.f, 1.f);
    std::printf("  網頁畫法網格 Emissive：粗線 %.4f %.4f %.4f、細線 %.4f %.4f %.4f、格子中間 %.4f；舊畫法粗線 %.4f；Opacity 網頁 %.3f／舊 %.3f；底色 %.3f\n",
      eb.x, eb.y, eb.z, ef.x, ef.y, ef.z, em.x, eOld.x, opWeb, opOld, bcWeb.x);
    check(std::fabs(eb.x - 0xd8 / 255.f) < 2e-3f && std::fabs(eb.y - 0xe8 / 255.f) < 2e-3f && std::fabs(eb.z - 0xf4 / 255.f) < 2e-3f, "網頁畫法粗線＝#d8e8f4 ÷ 255（不轉線性）");
    check(std::fabs(ef.x - 0x6f / 255.f) < 2e-3f && std::fabs(ef.z - 0xa8 / 255.f) < 2e-3f, "網頁畫法細線＝#6f8fa8 ÷ 255");
    check(em.x < 1e-3f && opWeb < 1e-6f && opOld > 0.9f && std::fabs(bcWeb.x - 0.8f) < 1e-6f, "網頁畫法：格子中間沒有線、網格不進 Opacity 與底色（舊畫法照舊進 Opacity）");
    check(AzrOcean_GridEmissive(qBold, float4(0.f, 1.f, 10.f, 1.f), 1.f).x == 0.f, "網頁畫法：網格關閉就沒有");
    g_fw = 0;
  }
  // 遠景薄霧（AzrHaze.ush，網頁 DIST_HAZE）
  {
    const float4 Prm(11.4f, 0.375f, 1.9f, 0.45f), Ray(0.0331f * 0.175287f, 0.0331f * 0.409607f, 0.0331f, 8.f), Mie(0.00444f, 1.2f, 0, 0);
    // ① 光學厚度：解析積分 vs 數值積分（斜線、水平、往上）
    double worst = 0;
    const float cases[4][3] = { { 3048.f, 0.f, 30000.f }, { 300.f, 0.f, 60000.f }, { 9144.f, 500.f, 80000.f }, { 100.f, 2500.f, 12000.f } };
    for (const auto& c : cases) {
      float3 od = AzrHaze_OpticalDepth(c[0], c[1], c[2], Ray, Mie);
      double nr = 0, nm = 0; const int N = 20000;
      for (int i = 0; i < N; ++i) { double t = (i + 0.5) / N, h = (c[0] + (c[1] - c[0]) * t) * 1e-3; nr += std::exp(-h / 8.0); nm += std::exp(-h / 1.2); }
      nr *= c[2] * 1e-3 / N; nm *= c[2] * 1e-3 / N;
      double want = 0.0331 * nr + 0.00444 * nm;
      worst = std::max(worst, std::fabs(od.z - want) / want);
    }
    std::printf("  薄霧光學厚度：解析 vs 數值積分 最大相對差 %.2e\n", worst);
    check(worst < 1e-4, "薄霧光學厚度＝平面指數大氣的直線積分");
    // ② 濃度：網頁算式（k 11.4、最多 37.5%）在海平面附近看海面：2 km 約 12%、10 km 約 32%（網頁註解寫的 9%／27% 是較早的數字；這裡照程式碼的算式）
    float f2 = AzrHaze_Factor(AzrHaze_OpticalDepth(30.f, 0.f, 2000.f, Ray, Mie), Prm), f10 = AzrHaze_Factor(AzrHaze_OpticalDepth(30.f, 0.f, 10000.f, Ray, Mie), Prm);
    float fInf = AzrHaze_Factor(float3(50, 50, 50), Prm), fOff = AzrHaze_Factor(float3(1, 1, 1), float4(0, 0.375f, 1.9f, 0.45f));
    std::printf("  薄霧濃度：2 km %.3f、10 km %.3f、很遠 %.4f、關閉 %.3f\n", f2, f10, fInf, fOff);
    check(std::fabs(f2 - 0.1245f) < 2e-3f && f10 > 0.3f && f10 < 0.34f && std::fabs(fInf - 0.375f) < 1e-4f && fOff == 0.f, "薄霧濃度照網頁算式（2 km 手算 12.45%）、最多 37.5%、k 0 時關閉");
    // ③ UE 的拆法：(m∘L ＋ E)·T ＋ S ＝ 網頁 mix(R, 目標, F)（R＝L·T＋S 灰色、亮度 ≤ 天空時精確）；有顏色時只看差多少
    Stat2 sGray, sCol;
    const float3 sky(0.55f, 0.75f, 1.2f);
    for (int i = 0; i < 40; ++i) for (int j = 0; j < 5; ++j) {
      float F = 0.375f * i / 39.f, T = 0.4f + 0.15f * j, Lg = 0.02f + 0.01f * i, Sg = 0.05f * (1 - T) / 0.6f;
      for (int col = 0; col < 2; ++col) {
        float3 Lv = col ? float3(Lg * 0.6f, Lg * 1.2f, Lg * 0.5f) : float3(Lg, Lg, Lg), Sv = col ? float3(Sg * 0.7f, Sg, Sg * 1.5f) : float3(Sg, Sg, Sg);
        float3 R = Lv * T + Sv;
        float3 web = AzrHaze_WebMix(R, F, sky, Prm);
        float3 m = AzrHaze_Mul(F, sky, Prm), E = AzrHaze_Add(F, sky, Prm, Sv, T);
        float3 ue = (m * Lv + E) * T + Sv;
        float d = std::max(std::fabs(web.x - ue.x), std::max(std::fabs(web.y - ue.y), std::fabs(web.z - ue.z))) / std::max(dot(web, AZR_HAZE_LUM), 1e-6f);
        (col ? sCol : sGray).add(d);
      }
    }
    std::printf("  薄霧 UE 拆法 vs 網頁原式：灰色場景最大相對差 %.2e；有顏色的場景（綠島、藍色散射光）最大相對差 %.3f（近似：見 AzrHaze.ush ③）\n", sGray.mx, sCol.mx);
    check(sGray.mx < 1e-5, "薄霧：灰色場景時 UE 拆法和網頁原式相同");
    check(sCol.mx < 0.25, "薄霧：有顏色的場景（最濃 37.5%、顏色很偏）差在 25% 以內（近似，已回報）");
    float3 dir = AzrHaze_SkyDir(normalize(float3(0.3f, 0.8f, -0.4f)));
    check(std::fabs(dir.z - 0.035f / std::sqrt(1 + 0.035f * 0.035f)) < 3e-4f, "薄霧取天空色的方向＝水平方位往上約 2°（網頁 0.035）");
  }
  // 第五輪 SkyAerialLinearFix（AzrHaze.ush AzrHaze_UE_MulFix／AddFix）
  //   合成大氣：灰色光學厚度 od、分色 (0.42, 0.80, 1.78)·od、每色單一光源 J（S(d)＝J·(1 − T(d))）。UE 拿到的是 Tᵤ＝e^(−od·s)、Sᵤ＝J·(1 − e^(−c·od·s))；
  //   網頁要的是 m∘(L·mix(1, T, g) ＋ S·g) ＋ 薄霧抬升。UE 最後算 (L·MulFix ＋ AddFix)·Tᵤ ＋ Sᵤ，在這個假設下要相等。
  {
    const float4 Prm(11.4f, 0.375f, 1.9f, 0.45f), Ray(0.0331f * 0.175287f, 0.0331f * 0.409607f, 0.0331f, 8.f), Mie(0.00444f, 1.2f, 0, 0);
    const float3 sky(0.55f, 0.75f, 1.2f), J(0.9f, 1.1f, 1.6f), rc(0.42f, 0.80f, 1.78f);
    Stat2 dOn, dClamp; double offDiff = 0; int nNeg = 0, nT = 0;
    for (int i = 0; i < 60; ++i) for (int k = 0; k < 6; ++k) {
      const float dist = 500.f + 2500.f * i, camZ = 30.f + 2000.f * k;
      const float3 rel(dist * 100.f * 0.97f, 0.f, -camZ * 100.f * 0.97f / std::max(1.f, dist / 2000.f)), cam(0.f, 0.f, camZ * 100.f);
      const float od = 0.012f * dist / 1000.f;
      for (int sv = 0; sv < 3; ++sv) {
        const float s = sv == 0 ? 0.238f : (sv == 1 ? 1.0f : 0.5f), g = 0.238f;
        const float Tu = std::exp(-od * s);
        float3 Tc(std::exp(-rc.x * od), std::exp(-rc.y * od), std::exp(-rc.z * od));
        float3 Su(J.x * (1 - std::exp(-rc.x * od * s)), J.y * (1 - std::exp(-rc.y * od * s)), J.z * (1 - std::exp(-rc.z * od * s)));
        const float4 Ap(Su.x, Su.y, Su.z, Tu);
        for (int lv = 0; lv < 3; ++lv) {
          const float3 Lc = lv == 0 ? float3(0.02f, 0.03f, 0.05f) : (lv == 1 ? float3(0.3f, 0.5f, 0.2f) : float3(2.f, 2.f, 2.f));
          // 關：和第四輪 Mul／Add 逐位元相同
          float4 r0 = AzrHaze_UE_Mul(rel, cam, sky, Prm, Ray, Mie);
          float3 m0(r0.x, r0.y, r0.z), e0 = AzrHaze_UE_Add(rel, cam, sky, Prm, Ray, Mie, Ap);
          float3 m1 = AzrHaze_UE_MulFix(rel, cam, sky, Prm, Ray, Mie, Ap, 0.f, s, g), e1 = AzrHaze_UE_AddFix(rel, cam, sky, Prm, Ray, Mie, Ap, 0.f, s, g, 1.f);
          offDiff = std::max(offDiff, (double)std::max({std::fabs(m1.x - m0.x), std::fabs(m1.y - m0.y), std::fabs(m1.z - m0.z), std::fabs(e1.x - e0.x), std::fabs(e1.y - e0.y), std::fabs(e1.z - e0.z)}));
          // 開：網頁的式子
          const float F = r0.w;
          const float3 hzH = AzrHaze_Hue(sky, Prm.z);
          const float hzL = std::max(dot(sky, AZR_HAZE_LUM), 1e-6f);
          const float3 Tw(1 - g + g * Tc.x, 1 - g + g * Tc.y, 1 - g + g * Tc.z), Sw(g * J.x * (1 - Tc.x), g * J.y * (1 - Tc.y), g * J.z * (1 - Tc.z));
          const float3 web = m0 * (Lc * Tw + Sw) + hzH * (F * Prm.w * hzL);
          for (int an = 0; an < 2; ++an) {
            float3 mf = AzrHaze_UE_MulFix(rel, cam, sky, Prm, Ray, Mie, Ap, 1.f, s, g), ef = AzrHaze_UE_AddFix(rel, cam, sky, Prm, Ray, Mie, Ap, 1.f, s, g, an ? 1.f : 0.f);
            float3 ue = (Lc * mf + ef) * Tu + Su;
            const double d = std::max({std::fabs(web.x - ue.x), std::fabs(web.y - ue.y), std::fabs(web.z - ue.z)}) / std::max(1e-4, (double)dot(web, AZR_HAZE_LUM));
            if (an) { dOn.add(d); nT++; float3 raw = AzrHaze_UE_AddFix(rel, cam, sky, Prm, Ray, Mie, Ap, 1.f, s, g, 1.f); if (raw.x < 0 || raw.y < 0 || raw.z < 0) nNeg++; }
            else dClamp.add(d);
          }
        }
      }
    }
    std::printf("  大氣透視線性補償：關時和第四輪最大差 %.3g；開（允許負 Emissive）vs 網頁式子 最大相對差 %.2e（%d 組，其中 Emissive 為負 %d 組）；不允許負值時最大相對差 %.3f\n",
                offDiff, dOn.mx, nT, nNeg, dClamp.mx);
    check(offDiff == 0, "SkyAerialLinearFix 關：海面、島的薄霧節點和第四輪逐位元相同");
    check(dOn.mx < 2e-4, "SkyAerialLinearFix 開：UE 套完大氣透視後＝網頁 L·mix(1, T, g)＋S·g（合成大氣，分色比例的假設下）");
  }
  // 第六輪 SkyHazeDebug 1（AzrHaze_UE_DebugSky）：UE 套完大氣透視後畫面＝天空色節點的值
  {
    double mx = 0;
    for (int i = 0; i < 40; ++i) {
      const float Tu = 0.2f + 0.02f * i;
      const float3 Su(0.01f * i, 0.012f * i, 0.02f * i), sky(1.2f, 1.5f, 2.0f);
      const float3 e = AzrHaze_UE_DebugSky(sky, float4(Su.x, Su.y, Su.z, Tu));
      const float3 r = e * Tu + Su;
      mx = std::max(mx, (double)std::max({std::fabs(r.x - sky.x), std::fabs(r.y - sky.y), std::fabs(r.z - sky.z)}));
    }
    std::printf("  薄霧診斷（天空色節點）：E·T＋S 和節點值最大差 %.2e\n", mx);
    check(mx < 1e-5, "SkyHazeDebug 1：UE 套完大氣透視後＝天空色節點的值");
  }
  // 第八輪 SkyHazeSkySource（AzrHaze_WebSkyC）：關＝UE 節點原樣；開＝依天空色方向和太陽的水平夾角在 9 格（0、22.5、…、180°）之間線性內插
  {
    float4 W[9];
    for (int k = 0; k < 9; ++k) W[k] = float4(1.0f + k, 10.0f + 2.0f * k, 100.0f + 3.0f * k, 1.0f);
    const float3 node(7.f, 8.f, 9.f), sun(0.8f, 0.0f, 0.6f);      // 太陽在 X（北）方向
    auto at = [&](float azDeg, float on) {
      float4 w0 = W[0]; w0.w = on;
      const float a = azDeg * 3.14159265f / 180.f;
      const float3 d = AzrHaze_SkyDir(normalize(float3(std::cos(a), std::sin(a), -0.3f)));
      return AzrHaze_WebSkyC(node, d, sun, w0, W[1], W[2], W[3], W[4], W[5], W[6], W[7], W[8]);
    };
    const float3 off = at(40.f, 0.f), z = at(0.f, 1.f), h = at(180.f, 1.f), m = at(-33.75f, 1.f), q = at(100.f, 1.f);
    std::printf("  網頁天空色查表：0° (%.3f) 180° (%.3f) −33.75° (%.3f) 100° (%.3f)\n", z.x, h.x, m.x, q.x);
    check(off.x == 7.f && off.y == 8.f && off.z == 9.f, "SkyHazeSkySource 0：天空色＝UE 節點原樣");
    check(std::fabs(z.x - 1.f) < 1e-3f && std::fabs(h.x - 9.f) < 1e-3f, "SkyHazeSkySource 1：朝太陽＝第 0 格、背太陽＝第 8 格");
    check(std::fabs(m.x - 2.5f) < 2e-3f && std::fabs(m.z - 104.5f) < 6e-3f, "SkyHazeSkySource 1：−33.75°＝第 1、2 格中間（左右對稱）");
    check(std::fabs(q.y - (10.f + 2.f * (100.f / 22.5f))) < 1e-2f, "SkyHazeSkySource 1：100° 線性內插");
    const float3 top = AzrHaze_WebSkyC(node, AzrHaze_SkyDir(float3(0.5f, 0.5f, -0.7f)), float3(0.f, 0.f, 1.f), W[0], W[1], W[2], W[3], W[4], W[5], W[6], W[7], W[8]);
    check(std::fabs(top.x - 1.f) < 1e-6f, "太陽在正上方：夾角當 0（不除以 0）");
  }
  // 第八輪 SkyGroundNightAmbient（AzrHaze_WebGroundAmbient）：three.js HemisphereLight，朝上＝天空色、朝下＝地面色、側面＝平均，× 底色 ÷ π
  {
    const float4 sky(300.f, 400.f, 600.f, 0.f), gr(100.f, 150.f, 200.f, 0.f);
    const float3 base(0.2f, 0.3f, 0.1f);
    const float3 up = AzrHaze_WebGroundAmbient(base, float3(0.f, 0.f, 1.f), sky, gr), dn = AzrHaze_WebGroundAmbient(base, float3(0.f, 0.f, -1.f), sky, gr),
                 sd = AzrHaze_WebGroundAmbient(base, float3(1.f, 0.f, 0.f), sky, gr);
    const float ip = 0.31830988f;
    check(std::fabs(up.x - 0.2f * 300.f * ip) < 1e-3f && std::fabs(up.z - 0.1f * 600.f * ip) < 1e-3f, "夜間環境光：朝上＝底色 × 天空色 ÷ π");
    check(std::fabs(dn.y - 0.3f * 150.f * ip) < 1e-3f, "夜間環境光：朝下＝底色 × 地面色 ÷ π");
    check(std::fabs(sd.x - 0.2f * 200.f * ip) < 1e-3f, "夜間環境光：側面＝平均");
    const float3 zero = AzrHaze_WebGroundAmbient(base, float3(0.f, 0.f, 1.f), float4(0.f, 0.f, 0.f, 0.f), float4(0.f, 0.f, 0.f, 0.f));
    check(zero.x == 0.f && zero.y == 0.f && zero.z == 0.f, "夜間環境光：白天（MPC 0）＝加 0，和第七輪相同");
  }
  std::printf("== %s：%d 項檢查，%d 項失敗\n", g_fail ? "有失敗" : "全部通過", g_n, g_fail);
  return g_fail ? 1 : 0;
}
