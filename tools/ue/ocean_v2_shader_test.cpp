// ue/Shaders/AzrOceanV2.ush 的 CPU 測試：把 .ush 當 C++ 編譯（tools/ue/ocean_v2_shim.h），貼圖用幾道解析的週期浪合成（不需要 numpy、不需要烘焙檔）。
//   tools/ue/ground_run.sh 先把 .ush 改寫成 $OUT/AzrOceanV2_cpu.h（同 AzrOcean.ush 的改寫規則），再編譯這個檔。
//   檢查：像素法線＝頂點位移高度場的梯度（尖銳度 0）、有尖銳度時＝位移後表面的法線（Jacobian 反矩陣）、
//         隔一個格子大小的浪不相關（不重複）、順風方向的斜率比較大、粗糙度隨距離變大且有上下限、
//         岸邊：100 m 內碧綠、往外漸漸深藍、淺水沒有長浪、碎浪只在岸邊、白浪跟著浪峰、遠處白浪＝平均覆蓋率
#include "ocean_v2_shim.h"
#include "AzrFarBend_cpu.h"
#include "AzrOcean_cpu.h"
#include "AzrOceanV2_cpu.h"
#include <cstdio>
#include <string>
#include <vector>
float g_ddx = 0, g_fw = 0;
static int g_fail = 0, g_n = 0;
static void check(bool ok, const std::string& w) { g_n++; if (!ok) { g_fail++; std::printf("  失敗：%s\n", w.c_str()); } }

struct Mode { int iu, iv; float a, ph; };
static Texture3D g_A[3], g_B[3]; static Texture2D g_none;
static Texture2D g_shore, g_rows;
static Texture3D g_isle;
static SamplerState g_s;

/** 合成第 c 層：幾道貼圖格子上的週期浪（u 軸＝順風；高度標準差 1 m），編碼成和烘焙檔一樣的 [0,1] */
static void MakeCascade(int c, int n, int nz, const std::vector<Mode>& modes) {
  std::vector<float4> va(size_t(n) * n * nz), vb(va.size());
  const double L = AZR_V2_L[c], T = AZR_V2_LOOP[c];
  double s2 = 0; for (const Mode& m : modes) s2 += 0.5 * m.a * m.a;
  const double norm = 1 / std::sqrt(s2);
  for (int z = 0; z < nz; z++) {
    const double t = (z + 0.5) / nz * T - 0.5 / AZR_V2_FRAMES[0] * T;      // 和著色器 z 的對應：z＝t/T＋0.5/64
    for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) {
      const double u = (x + 0.5) / n * L, v = (y + 0.5) / n * L;
      double f[8] = {0, 0, 0, 0, 0, 0, 0, 0};
      for (const Mode& m : modes) {
        const double kx = 6.283185307179586 * m.iu / L, ky = 6.283185307179586 * m.iv / L, k = std::sqrt(kx * kx + ky * ky);
        const double w = std::max(1.0, std::round(std::sqrt(9.81 * k) * T / 6.283185307179586)) * 6.283185307179586 / T;
        const double th = kx * u + ky * v - w * t + m.ph, A = m.a * norm, cs = std::cos(th), sn = std::sin(th);
        f[0] += A * cs; f[1] += -A * kx * sn; f[2] += -A * ky * sn; f[3] += -kx * ky / k * A * cs;
        f[4] += -(kx / k) * A * sn; f[5] += -(ky / k) * A * sn; f[6] += -kx * kx / k * A * cs; f[7] += -ky * ky / k * A * cs;
      }
      float e[8];
      for (int i = 0; i < 8; i++) e[i] = float(f[i] / AZR_V2_ENC[c * 8 + i] * 0.5 + 0.5);
      const size_t o = (size_t(z) * n + y) * n + x;
      va[o] = float4(e[0], e[1], e[2], e[3]); vb[o] = float4(e[4], e[5], e[6], e[7]);
    }
  }
  g_A[c].Init(n, n, nz, va); g_B[c].Init(n, n, nz, vb);
}

struct Cfg { float4 W, Gain, Fm, Sh, Mi, Box; };
static Cfg Base() {
  Cfg c;
  c.W = float4(1.5f, 263.f, 270.f, 8.f);           // 浪從西邊來 → 往東（Y＋）
  c.Gain = float4(0.6f, 0.25f, 0.f, 0.f);
  c.Fm = float4(-1000.f, 0.08f, 0.02f, 1.f);
  c.Sh = float4(0.f, 100.f, 700.f, 1.f);
  c.Mi = float4(7.f, 0.02f, 0.5f, 1.f);
  c.Box = float4(0, 0, 0, 0);
  return c;
}
static float3 Wpo(const Cfg& c, double xM, double yM, float T) {
  return AzrOceanV2_WPO(g_A[0], g_s, g_B[0], g_s, g_A[1], g_s, g_B[1], g_s, g_shore, g_s, float3(float(xM * 100), float(yM * 100), 0), float3(0, 0, 0), T, c.W, c.Gain, c.Sh, c.Mi, c.Box, 1e7f);
}
static AzrV2Out Surf(const Cfg& c, double xM, double yM, float T, float3 camRel = float3(0, 0, -30000), float sunElev = 30.f) {
  return AzrOceanV2_Surface(g_A[0], g_s, g_B[0], g_s, g_A[1], g_s, g_B[1], g_s, g_A[2], g_s, g_B[2], g_s, g_shore, g_s, g_rows, g_s, g_rows, g_s, g_rows, g_s, g_isle, g_s, g_none, g_none, g_none, g_none, g_none, g_none, g_none, g_none, g_s, float3(float(xM * 100), float(yM * 100), 0), camRel, T,
                            c.W, c.Gain, c.Fm, c.Sh, c.Mi, c.Box, float3(0.0001f, 0.0002f, 0.0003f), float3(0.00004f, 0.0001f, 0.0003f), float3(0.004f, 0.0009f, 0.001f), float3(0.0033f, 0.0016f, 0.0011f),
                            float4(-0.5f, 0.3f, 0.5f, sunElev), float3(60000, 60000, 60000));
}

int main() {
  std::printf("== V2-5. AzrOceanV2.ush（當 C++ 編譯，合成貼圖）\n");
  MakeCascade(0, 96, 16, {{4, 0, 1.0f, 0.3f}, {5, 1, 0.6f, 1.9f}, {3, -1, 0.5f, 4.0f}, {6, 2, 0.4f, 2.5f}});
  MakeCascade(1, 64, 16, {{3, 0, 1.0f, 2.2f}, {2, 1, 0.7f, 0.4f}, {3, -1, 0.4f, 5.1f}});
  MakeCascade(2, 32, 8, {{1, 0, 1.0f, 1.1f}, {1, 1, 0.5f, 3.3f}});
  g_ddx = 0.01f;
  const float T = 7.3f;
  // 1. 法線＝頂點位移高度場的梯度（尖銳度 0、沒有第 2 層：頂點只有第 0、1 層）
  {
    Cfg c = Base(); double worst = 0, sum = 0; int n = 0;
    for (double x = 137; x < 2600; x += 211.7) for (double y = -900; y < 1400; y += 173.1) {
      const double e = 0.5;
      const double gx = (Wpo(c, x + e, y, T).z - Wpo(c, x - e, y, T).z) / 100 / (2 * e), gy = (Wpo(c, x, y + e, T).z - Wpo(c, x, y - e, T).z) / 100 / (2 * e);
      const AzrV2Out o = Surf(c, x, y, T);
      const double el = std::sqrt(gx * gx + gy * gy + 1);
      const double d = std::max(std::fabs(o.Normal.x + gx / el), std::fabs(o.Normal.y + gy / el));
      worst = std::max(worst, d); sum += d; n++;
    }
    std::printf("  法線 vs 頂點高度場梯度：平均差 %.4f、最大差 %.4f（%d 點；剩下的差＝貼圖線性內插）\n", sum / n, worst, n);
    check(sum / n < 0.002 && worst < 0.006, "像素法線＝頂點位移的高度場梯度");
  }
  // 2. 有尖銳度：法線＝位移後表面（x0＋λD, h）的法線
  {
    Cfg c = Base(); c.Gain.w = 0.8f; c.Gain.x = 6.f / AZR_V2_LONG; c.Gain.y = 0.6f; double worst = 0, minJ = 9; int n = 0;
    for (double x = 37; x < 2600; x += 197.3) for (double y = -700; y < 1300; y += 161.9) {
      const double e = 0.5;
      const float3 px = Wpo(c, x + e, y, T), mx = Wpo(c, x - e, y, T), py = Wpo(c, x, y + e, T), my = Wpo(c, x, y - e, T);
      const double tx[3] = {1 + (px.x - mx.x) / 100 / (2 * e), (px.y - mx.y) / 100 / (2 * e), (px.z - mx.z) / 100 / (2 * e)};
      const double ty[3] = {(py.x - my.x) / 100 / (2 * e), 1 + (py.y - my.y) / 100 / (2 * e), (py.z - my.z) / 100 / (2 * e)};
      double nn[3] = {tx[1] * ty[2] - tx[2] * ty[1], tx[2] * ty[0] - tx[0] * ty[2], tx[0] * ty[1] - tx[1] * ty[0]};
      const double l = std::sqrt(nn[0] * nn[0] + nn[1] * nn[1] + nn[2] * nn[2]);
      minJ = std::min(minJ, tx[0] * ty[1] - tx[1] * ty[0]);
      const AzrV2Out o = Surf(c, x, y, T);
      worst = std::max(worst, std::max(std::fabs(o.Normal.x - nn[0] / l), std::fabs(o.Normal.y - nn[1] / l))); n++;
    }
    std::printf("  尖銳度 0.8、浪高 6 m：法線 vs 位移後表面的法線最大差 %.4f（%d 點，最小 Jacobian %.2f；剩下的差＝貼圖線性內插）\n", worst, n, minJ);
    check(worst < 0.025 && minJ > 0.1, "有尖銳度時法線＝位移後表面的法線（Jacobian 反矩陣）");
  }
  // 3. 不重複：隔一個第 0 層格子大小的高度不相關
  {
    Cfg c = Base(); c.Gain.y = 0;
    double sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0; int n = 0;
    for (int i = 0; i < 600; i++) {
      const double x = 13.7 + i * 97.31, y = -4000 + (i * 7919 % 9001);
      const double a = Wpo(c, x, y, T).z, b = Wpo(c, x + AZR_V2_L[0], y, T).z;
      sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
    }
    const double r = (sab / n - sa / n * sb / n) / std::sqrt((saa / n - sa / n * sa / n) * (sbb / n - sb / n * sb / n));
    std::printf("  隔 2,399 m（第 0 層一格）的高度相關係數 %.2f（只取一份＝1.00）\n", r);
    check(r < 0.75, "第二份＋浪群讓相隔一格的浪不再相同");
  }
  // 4. 順風（Y＋，浪從 270° 來）的斜率比較大
  {
    Cfg c = Base(); double su = 0, sv = 0;
    for (double x = 0; x < 2000; x += 37.3) for (double y = 0; y < 2000; y += 41.1) { const AzrV2Out o = Surf(c, x, y, T); su += std::fabs(o.Normal.y); sv += std::fabs(o.Normal.x); }
    std::printf("  順風方向斜率／側風 %.1f 倍\n", su / sv);
    check(su > 1.5 * sv, "貼圖 u 軸依浪的方向旋轉（順風斜率較大）");
  }
  // 5. 粗糙度：近處＝最小值附近、遠處變大，上限＝Cox–Munk 的 sqrt(sqrt(σ²))
  {
    // 單點會剛好踩到浪面的平處或陡處，所以看 400 點平均。很遠時陣風的濃淡收掉，平均會回落約 4%，容許 5%
    Cfg c = Base(); c.Gain.z = 0.03f; float prev = 0; bool mono = true;
    auto Avg = [&](float fp) { g_ddx = fp; float r = 0; for (int i = 0; i < 400; i++) r += Surf(c, 500.f + 13.7f * (i % 20), 500.f + 17.3f * (i / 20), T).Rough / 400.f; return r; };
    for (float fp : {0.02f, 0.2f, 1.f, 5.f, 30.f, 200.f, 2000.f}) { const float r = Avg(fp); if (r < prev * 0.95f) mono = false; prev = r; std::printf("  腳印 %.2f m 粗糙度 %.4f\n", fp, r); }
    const float far = Avg(2000.f), nearR = Avg(0.01f);
    const float cm = std::sqrt(std::sqrt(0.003f + 0.00512f * 7.f));
    std::printf("  粗糙度：近 %.3f、遠 %.3f（Cox–Munk 上限 %.3f）\n", nearR, far, cm);
    check(mono && std::fabs(far - cm) < 0.01f && nearR < far && nearR >= 0.02f, "粗糙度隨距離變大、遠處＝Cox–Munk、不低於最小值");
  }
  // 6. 岸邊：距離場＝X 座標（離岸方向 X＋）、水深＝距離 × 0.05
  {
    const int n = 256; g_shore.n = n; g_shore.v.resize(size_t(n) * n);
    const double size = 4000;      // m：X 從 −1000 到 3000
    for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
      const double X = -1000 + (i + 0.5) / n * size;
      g_shore.v[size_t(j) * n + i] = float4(float(X), float(std::max(0.0, X * 0.05)), 1.f, 0.f);
    }
    Cfg c = Base(); c.Box = float4(-100000.f, -200000.f, float(size * 100), 1.f); c.Sh.x = 1.0f; c.Gain.z = 0.03f;
    g_ddx = 0.05f;
    float prev = -1; bool mono = true; float d50 = 0, d100 = 0, d400 = 0, d800 = 0;
    for (double X = 0; X < 1500; X += 10) {
      const AzrV2Out o = Surf(c, X, 0, T);
      if (o.Deep < prev - 1e-6f) mono = false;
      prev = o.Deep;
      if (X == 50) d50 = o.Deep;
      if (X == 100) d100 = o.Deep;
      if (X == 400) d400 = o.Deep;
      if (X == 800) d800 = o.Deep;
    }
    std::printf("  離岸 50 m 深藍比例 %.2f、100 m %.2f、400 m %.2f、800 m %.2f（單調 %d）\n", d50, d100, d400, d800, int(mono));
    check(d50 == 0 && d100 < 1e-4f && d400 > 0.3f && d400 < 0.8f && d800 == 1 && mono, "離岸 100 m 內碧綠、往外漸漸轉藍、700 m 外深藍（單調）");
    // r14l 起太陽仰角 10～50° 時，影子補光把一部分散射移到吸收（散射＋吸收總量不變）；水色比對用正午（80°），30° 另驗總量
    // r14o 起下午的外海另乘一組顏色（面向太陽那側拉回正午的藍）：這裡往正下方看＝中間值，x 的倍率 0.95→0.90 之間；r15 起兩側 x 都是 0.72
    const AzrV2Out o50 = Surf(c, 50, 0, T, float3(0, 0, -30000), 80.f), o900 = Surf(c, 900, 0, T, float3(0, 0, -30000), 80.f);
    {
      const AzrV2Out a = Surf(c, 900, 0, T, float3(0, 0, -30000), 30.f);
      const float sumN = o900.Scat.x * 0.72f + o900.Abs.x, sumA = a.Scat.x + a.Abs.x;
      std::printf("  影子補光（30°）：散射 %.2f 倍、散射＋吸收 正午 %.6f／30° %.6f\n", a.Scat.z / o900.Scat.z, sumN, sumA);
      check(a.Scat.z < 0.9f * o900.Scat.z && std::fabs(sumA - sumN) < 1e-6f, "下午影子補光：散射移到吸收，總量不變");
      // 下午面向太陽看外海：綠藍比要比正午低（光偏黃、往前散，不收就變翠綠）；岸邊 50 m 的翠綠不動
      auto gb = [&](double X, float3 cam, float el) { const AzrV2Out o = Surf(c, X, 0, T, cam, el); return (o.Scat.y + 0.f) / o.Scat.z; };
      const float3 toSun(-50000, 30000, -20000); const float n9 = gb(900, toSun, 80.f), a9 = gb(900, toSun, 30.f), n5 = gb(50, toSun, 80.f), a5 = gb(50, toSun, 30.f);
      std::printf("  面向太陽的綠藍比：外海 正午 %.3f／30° %.3f，岸邊 正午 %.3f／30° %.3f\n", n9, a9, n5, a5);
      check(a9 < 0.8f * n9 && std::fabs(a5 - n5) < 1e-4f, "下午面向太陽：外海收綠、岸邊的翠綠不變");
    }
    // r13b 起散射乘上浪面明暗（只改濃淡、不換色）：比色相（各通道比例）與吸收，濃淡倍數要在合理範圍
    // r14 起白天（太陽仰角 ≥ 30°，這裡 30°）水色另乘 (1, 1.22, 0.93)：新大氣的天光偏藍，補回定案漸層（AzrOceanV2.ush「只有白天」那一行）
    // 2026-12-25：外海白天色調改回 r18（導演認可的白天 05 是這個藍），岸邊與外海同一組
    const float tX = 1.f, tY = 1.22f, tZ = 0.93f;
    const float lift900 = o900.Scat.z / (0.0003f * tZ);
    std::printf("  外海散射濃淡倍數 %.3f、色相 x %.2e y %.2e\n", lift900, o900.Scat.x / lift900 - 0.00004f * tX, o900.Scat.y / lift900 - 0.0001f * tY);
    check(lift900 > 0.3f && lift900 < 3.0f && std::fabs(o900.Scat.x / lift900 - 0.00004f * tX) < 1e-8f && std::fabs(o900.Scat.y / lift900 - 0.0001f * tY) < 1e-8f && std::fabs(o900.Abs.x - 0.0033f) < 1e-7f, "外海的散射／吸收＝深藍那一組（散射只差濃淡與白天色調）");
    check(o50.Scat.y > 0.0002f * 1.0f && std::fabs(o50.Abs.x - 0.004f) < 1e-7f, "岸邊的散射／吸收＝碧綠那一組（碎浪帶再混濁一點）");
    // 淺水沒有長浪：水深 0.5 m（X＝10）第 0 層幾乎是 0
    Cfg c2 = c; c2.Sh.x = 0; c2.Gain.y = 0;
    double hs = 0, hd = 0; for (int i = 0; i < 40; i++) { hs = std::max(hs, std::fabs(double(Wpo(c2, 10, -1000 + i * 53.0, T).z))); hd = std::max(hd, std::fabs(double(Wpo(c2, 2500, -1000 + i * 53.0, T).z))); }
    std::printf("  第 0 層浪高：水深 0.5 m 處 %.3f m、外海 %.2f m\n", hs / 100, hd / 100);
    check(hs < 0.02 * hd, "淺水沒有長浪");
    // 碎浪只在岸邊、有泡沫
    double sNear = 0, sFar = 0, fNear = 0, fFar = 0, fSwash = 0;
    Cfg c3 = c; c3.Gain = float4(0, 0, 0, 0); c3.W.x = 0;      // r13c 起 W.x＝長湧浪浪高：這裡只看碎浪
    for (int i = 0; i < 80; i++) {
      const float t = i * 0.37f;
      sNear = std::max(sNear, std::fabs(double(Wpo(c3, 40, 0, t).z))); sFar = std::max(sFar, std::fabs(double(Wpo(c3, 400, 0, t).z)));
      // r13b 起碎浪泡沫與沖刷一段一段（沿岸雜訊），所以沿岸取多個位置
      for (int j = 0; j < 12; j++) {
        const double y = -600 + j * 97.0;
        fNear = std::max(fNear, double(Surf(c3, 25, y, t).Foam)); fFar = std::max(fFar, double(Surf(c3, 400, y, t).Foam)); fSwash = std::max(fSwash, double(Surf(c3, 3, y, t).Foam));
      }
    }
    std::printf("  碎浪 1 m：離岸 40 m 最大起伏 %.2f m、400 m %.2f m；泡沫 25 m %.2f、400 m %.2f、岸邊 3 m %.2f\n", sNear / 100, sFar / 100, fNear, fFar, fSwash);
    check(sNear > 30 && sFar == 0 && fNear > 0.3 && fFar == 0 && fSwash > 0.3, "碎浪與泡沫只在岸邊");
    c.Box.w = 0;
  }
  // 7. 白浪：浪峰比浪谷多；看不清楚的距離＝平均覆蓋率；門檻低到不起泡時沒有
  {
    Cfg c = Base(); c.Gain = float4(1.5f, 0.6f, 0.0f, 0.8f); c.Fm = float4(0.97f, 0.08f, 0.05f, 1.f);
    g_ddx = 0.05f; double fc = 0, ft = 0; int nc = 0, nt = 0;
    for (double x = 0; x < 2400; x += 23.7) for (double y = 0; y < 600; y += 31.3) {
      const AzrV2Out o = Surf(c, x, y, T);
      if (o.Crest > 0.4f) { fc += o.Foam; nc++; } else if (o.Crest < -0.4f) { ft += o.Foam; nt++; }
    }
    std::printf("  白浪平均：浪峰 %.3f（%d 點）、浪谷 %.3f（%d 點）\n", fc / std::max(1, nc), nc, ft / std::max(1, nt), nt);
    check(nc > 10 && nt > 10 && fc / nc > 3 * (ft / nt + 1e-4), "白浪集中在浪峰（Jacobian 被擠）");
    g_ddx = 5000; const float far = Surf(c, 300, 300, T).Foam;
    check(std::fabs(far - 0.05f) < 1e-4f, "遠處白浪＝平均覆蓋率");
    g_ddx = 0.05f; c.Fm.x = -1000; double mx = 0; for (double x = 0; x < 2400; x += 37.1) mx = std::max(mx, double(Surf(c, x, 77, T).Foam));
    check(mx == 0, "門檻 −1000：沒有白浪");
  }
  // 8. mip 與看得到的比例
  {
    bool ok = true;
    for (int c = 0; c < 3; c++) {
      ok = ok && AzrV2_Resolved(c, 1e-4f) == 1.f && AzrV2_Resolved(c, 1e5f) == 0.f && AzrV2_Lod(c, 1e-4f, 1.f) == 0.f && AzrV2_Lod(c, 1e6f, 1.f) == log2(AZR_V2_RES[c]);
      float prev = 2; for (float f = 0.01f; f < 1e4f; f *= 1.3f) { const float r = AzrV2_Resolved(c, f); if (r > prev + 1e-6f) ok = false; prev = r; }
    }
    check(ok, "看得到的比例 1 → 0 單調、mip 夾在 0～log2(解析度)");
  }
  // 8b. 太陽低時遠海的法線不朝鏡頭傾，只在高空（1,500 m 以上）；低空照認可版 r18，太陽倒影到海平線是碎亮點，不是整條黃柱（r21）
  {
    Cfg c = Base(); g_ddx = 30.f;
    auto tilt = [&](float zM, float el, float dM = 10000.f) { double t = 0; for (int i = 0; i < 200; i++) { const AzrV2Out o = Surf(c, 300 + i * 71.3, 500 + i * 37.7, T, float3(-dM * 100, 0, -zM * 100), el); t += o.Normal.x / o.Normal.z / 200; } return t; };
    const double farLow = tilt(50, 2.f), farDay = tilt(50, 25.f), nearLow = tilt(2000, 2.f), nearDay = tilt(2000, 25.f),      // 白天取太陽 25 度：26 度以上往下看的海故意改了粗糙度（cu44、cu45），另外在下面查
                  hiLow = tilt(1500, 2.f, 300000.f), hiDay = tilt(1500, 40.f, 300000.f);
    std::printf("  朝鏡頭的平均傾斜：貼海平線 日落 %.3f／白天 %.3f，往下看 日落 %.3f／白天 %.3f，高空貼海平線 日落 %.3f／白天 %.3f\n", farLow, farDay, nearLow, nearDay, hiLow, hiDay);
    check(farDay > 0.05 && std::fabs(farLow - farDay) < 1e-6 && std::fabs(nearLow - nearDay) < 1e-6 && hiLow < 0.35 * hiDay, "低空日落與往下看同白天（認可版的碎亮點），高空日落的遠海不朝鏡頭傾");
    // 白天的海灰斑（cu45）：太陽 40 度、往下看，陣風濃淡不可以讓相鄰海面的粗糙度跳好幾倍；貼海平線看時和 25 度完全相同
    auto rough = [&](float zM, float dM, float el) { Cfg d = Base(); std::pair<double, double> r(1e9, 0); for (int i = 0; i < 400; i++) { const double v = Surf(d, 300 + i * 71.3, 500 + i * 37.7, T, float3(-dM * 100, 0, -zM * 100), el).Rough; r.first = std::min(r.first, v); r.second = std::max(r.second, v); } return r; };
    g_ddx = 2.f; const auto rd = rough(213, 1060, 40.f), rf = rough(50, 10000, 40.f), rf0 = rough(50, 10000, 25.f);
    std::printf("  太陽 40 度往下看的粗糙度 %.3f～%.3f；貼海平線 %.4f～%.4f（25 度 %.4f～%.4f）\n", rd.first, rd.second, rf.first, rf.second, rf0.first, rf0.second);
    check(rd.first > 0 && rd.second < 2.0 * rd.first && rf == rf0, "白天往下看的海粗糙度連續、沒有灰斑；貼海平線不受影響");
  }
  // 9. 浪頭透光：太陽在浪背後才亮、浪谷不亮
  {
    Cfg c = Base(); g_ddx = 0.05f; double back = 0, front = 0;
    for (double y = 100; y < 1500; y += 171) for (double x = 0; x < 2400; x += 41.3) {      // 浪群有大有小：多取幾排
      back = std::max(back, double(Surf(c, x, y, T, float3(-50000, 30000, -20000)).Sss.y));      // 鏡頭朝太陽的方向看（太陽在 (−0.5, 0.3)）：逆光
      front = std::max(front, double(Surf(c, x, y, T, float3(50000, -30000, -20000)).Sss.y));    // 背對太陽：順光
    }
    std::printf("  浪頭透光（綠）：逆光最大 %.1f、順光最大 %.1f\n", back, front);
    check(back > 1.5 * front && back > 0, "逆光時浪頭透出光，順光很弱");
  }
  // 10. 島的倒影（r13d）：隨反射仰角平滑變淡，不是有或沒有；沒有島的方向＝0
  {
    const int n = 256; const double size = 8000;      // X 2000 m 起是陸地，斜坡升到 400 m
    std::vector<float4> v(size_t(n) * n);
    for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
      const double X = -1000 + (i + 0.5) / n * size, l = X - 2000;
      v[size_t(j) * n + i] = float4(float(-l), l > 0 ? float(-std::min(400.0, l * 1.5)) : float(-l * 0.05), -1.f, 0.f);
    }
    g_shore.n = n; g_shore.v = v;
    const float4 Box(-100000.f, -400000.f, float(size * 100), 1.f);
    const float3 L = normalize(float3(-0.5f, 0.3f, 0.8f)), SunN(3, 3, 3), SkyL(0.4f, 0.5f, 0.7f);
    float prev = 1, step1 = 0, lowC = 0, highC = 1, c0 = 0, z = 0; bool mono = true;
    for (int i = 0; i <= 200; i++) {
      const float k = 0.03f + i * 0.002f;
      AzrV2_IslandReflect(g_shore, g_s, g_isle, g_s, float2(0, 0), normalize(float3(1, 0, k)), Box, L, SunN, SkyL, 0.06f, 0.5f, c0, z);
      if (i == 0) lowC = c0;
      if (i > 0) { step1 = std::max(step1, std::fabs(prev - c0)); if (c0 > prev + 0.02f) mono = false; }
      prev = c0; highC = c0;
    }
    float back = 0; AzrV2_IslandReflect(g_shore, g_s, g_isle, g_s, float2(0, 0), normalize(float3(-1, 0, 0.05f)), Box, L, SunN, SkyL, 0.06f, 0.5f, back, z);
    std::printf("  島倒影覆蓋：低仰角 %.2f、高仰角 %.2f、相鄰 0.11° 最大差 %.3f；背對島 %.2f\n", lowC, highC, step1, back);
    check(lowC > 0.99f && highC == 0 && back == 0 && mono && step1 < 0.08f, "島倒影的邊是柔的（單調、沒有跳階）");
    // 近處的倒影法線：浪坡連續變化時，倒影仰角單調、不夾平、不翻折
    const float3 V = normalize(float3(-1, 0, 0.12f)); bool up = true; float pz = -1;
    for (int i = 0; i <= 100; i++) {
      const float sl = -0.3f + i * 0.006f;
      const float4 m = AzrV2_JitterNormal(normalize(float3(-sl, 0, 1)), V, 0.02f, float2(1, 0), 0.9f, 200.f);
      const float3 M(m.x, m.y, m.z); const float rz = 2 * dot(V, M) * M.z - V.z;
      if (rz <= pz + 1e-5f || rz < 0) up = false;
      pz = rz;
    }
    check(up, "近處倒影仰角隨浪坡單調上升、不低於海平線");
  }
  // 日落的海（總表 OceanSea22Sky／OceanSea22Spark）：0＝關時白天日落都不變；開了白天也不變；碎亮片遠處比近處亮、只在太陽那一側
  {
    const Cfg c = Base();
    for (int i = 0; i < 3; i++) View.SkyIrradianceEnvironmentMap[i] = float4(0, 0, 0, 1);      // 每個方向一樣亮的天
    View.SkyLightColor = float4(1, 1, 1, 1);
    auto lum = [&](float distM, float dirSign, float sunElev, float sky, float spark) {
      AZR_SEA22_SKY = sky; AZR_SEA22_SPARK = spark;
      double s = 0; int n = 0;
      for (int i = 0; i < 40; i++) for (int j = 0; j < 40; j++) {
        // 太陽在 (-0.5, 0.3)：鏡頭 120 m 高，看向太陽那一側（dirSign 1）或背對（-1）
        const float ux = -0.857493f * dirSign, uy = 0.514496f * dirSign, d = distM * (0.95f + 0.0025f * i), side = distM * 0.0006f * (j - 20);
        const AzrV2Out o = Surf(c, 50000 + ux * d - uy * side, 50000 + uy * d + ux * side, 7.3f, float3((ux * d - uy * side) * 100, (uy * d + ux * side) * 100, -12000), sunElev);
        s += o.Sss.x; n++;
      }
      AZR_SEA22_SKY = 0; AZR_SEA22_SPARK = 0;
      return s / n;
    };
    const double day0 = lum(4000, 1, 30, 0, 0), day1 = lum(4000, 1, 30, 1, 1), far0 = lum(6000, 1, 1, 0, 0), far1 = lum(6000, 1, 1, 0, 1), near0 = lum(700, 1, 1, 0, 0), near1 = lum(700, 1, 1, 0, 1), back0 = lum(6000, -1, 1, 0, 0), back1 = lum(6000, -1, 1, 0, 1);
    std::printf("  碎亮片多出的光：遠 %.4g、近 %.4g、背對太陽 %.4g；白天開關差 %.3g\n", far1 - far0, near1 - near0, back1 - back0, day1 - day0);
    check(day1 == day0, "日落的海：白天開或關都一樣");
    {      // 夜晚、陰霧白天：各自只在自己的時段作用；夜晚水色的紅綠不能趨近 0（不然超出螢幕能顯示的藍，紅綠會被夾成 0）
      auto rb = [&](float el) { const AzrV2Out o = Surf(c, 50000, 50000, 7.3f, float3(60000, 20000, -12000), el); return float3(o.Scat.x / o.Abs.x, o.Scat.y / o.Abs.y, o.Scat.z / o.Abs.z); };
      const float3 n0 = rb(-20), s0 = rb(-2), d0 = rb(30); AZR_SEA22_NIGHT = 1; const float3 n1 = rb(-20), s1 = rb(-2), d1 = rb(30); AZR_SEA22_NIGHT = 0;
      AZR_SEA22_DAY = 1; const float3 n2 = rb(-20), s2 = rb(-2); AZR_SEA22_DAY = 0;
      std::printf("  夜晚水色 紅／藍 %.3f → %.3f、綠／藍 %.3f → %.3f\n", n0.x / n0.z, n1.x / n1.z, n0.y / n0.z, n1.y / n1.z);
      check(n1.x / n1.z > 0.25 && n1.y / n1.z > 0.5 && n1.z < n0.z, "夜晚的海：水色是很暗的藍黑，不是純藍");
      check(s1.x == s0.x && s1.z == s0.z && d1.x == d0.x && d1.z == d0.z && n2.z == n0.z, "夜晚的海只在夜裡、陰霧的海不在夜裡");
      std::printf("  灰天傍晚水色 紅／藍 %.3f → %.3f、綠／藍 %.3f → %.3f\n", s0.x / s0.z, s2.x / s2.z, s0.y / s0.z, s2.y / s2.z);
      check(s2.y / s2.z > 0.85 && s2.x / s2.z > 0.4 && s2.x < s2.y, "灰天的傍晚：水色偏灰綠，不是藍紫");
    }
    {      // 夜晚的海映到城市光：城市那一側變亮、背面幾乎不變；夜晚的海沒開、白天都完全不變
      auto cy = [&](float v) { AZR_SEA22_CITY = float3(v, 59.26f, 34.57f); AZR_SEA22_CITYLUM = v > 0 ? 20.f : 0.f; };
      const double x0 = lum(6000, 1, -20, 0, 0), dd0 = lum(4000, 1, 30, 0, 0); cy(0.6f); const double x1 = lum(6000, 1, -20, 0, 0), dd1 = lum(4000, 1, 30, 0, 0); cy(0);
      AZR_SEA22_NIGHT = 1; const double a0 = lum(6000, 1, -20, 0, 0), b0 = lum(6000, -1, -20, 0, 0); cy(0.6f); const double a1 = lum(6000, 1, -20, 0, 0), b1 = lum(6000, -1, -20, 0, 0); cy(0); AZR_SEA22_NIGHT = 0;
      std::printf("  城市光：對城市 %.4g → %.4g、背城市 %.4g → %.4g\n", a0, a1, b0, b1);
      check(a1 > 1.2 * a0 && std::fabs(b1 - b0) < 0.01 * b0 && x1 == x0 && dd1 == dd0, "夜晚的海只在城市那一側映到暖光，白天不變");
    }
    {      // 高空日落的水色：高空變、400 呎完全不變
      auto sh = [&](float zcm, float el) { const AzrV2Out o = Surf(c, 50000, 50000, 7.3f, float3(60000, 20000, zcm), el); return float3(o.Scat.x + o.Sss.x, o.Scat.y + o.Sss.y, o.Scat.z + o.Sss.z); };
      const float3 l0 = sh(-12000, 1), h0 = sh(-457200, 5), y0 = sh(-457200, 40); AZR_SEA22_HIGH = 1; const float3 l1 = sh(-12000, 1), h1 = sh(-457200, 5), y1 = sh(-457200, 40); AZR_SEA22_HIGH = 0;
      std::printf("  高空日落 綠／藍 %.3f → %.3f\n", h0.y / h0.z, h1.y / h1.z);
      check(l1.x == l0.x && l1.y == l0.y && l1.z == l0.z && y1.z == y0.z && h1.y / h1.z > 1.3 * h0.y / h0.z, "高空日落的海不是紫塊，400 呎與白天不變");
    }
    {      // 日落日出的水色：開了紅綠不再趨近 0；白天不變
      auto sc = [&](float el) { const AzrV2Out o = Surf(c, 50000, 50000, 7.3f, float3(60000, 20000, -12000), el); return float3(o.Scat.x / o.Abs.x, o.Scat.y / o.Abs.y, o.Scat.z / o.Abs.z); };
      const float3 d0 = sc(30), s0 = sc(-1); AZR_SEA22_SHORE = 1; AZR_SEA22_RICH = 1; const float3 d1 = sc(30), s1 = sc(-1); AZR_SEA22_SHORE = 0; AZR_SEA22_RICH = 0;
      std::printf("  日落水色 紅／藍 %.3f → %.3f\n", s0.x / s0.z, s1.x / s1.z);
      check(d1.x == d0.x && d1.z == d0.z && s1.x / s1.z > 0.25, "日落日出的水色不是純藍，白天不變");
    }
    {      // 太陽那側遠海更亮：白天、深夜不變；越靠近太陽、越遠越亮
      const double a0 = lum(6000, 1, -4, 1, 0), b0 = lum(6000, -1, -4, 1, 0), e0 = lum(4000, 1, 30, 0, 0), z0 = lum(4000, 1, -30, 0, 0); AZR_SEA22_GLOW = 1;
      const double a1 = lum(6000, 1, -4, 1, 0), b1 = lum(6000, -1, -4, 1, 0), e1 = lum(4000, 1, 30, 0, 0), z1 = lum(4000, 1, -30, 0, 0); AZR_SEA22_GLOW = 0;
      std::printf("  太陽那側遠海：對太陽 %.3g → %.3g、背太陽 %.3g → %.3g\n", a0, a1, b0, b1);
      check(a1 > a0 && a1 > b1 && e1 == e0 && z1 == z0, "太陽那側遠海更亮，白天與深夜不變");
    }
    {      // 其餘八項：白天全開也不變；海平線壓暗只降不升、近處不動
      auto all = [](float v) { AZR_SEA22_TROUGH = AZR_SEA22_ISLE = AZR_SEA22_HAZE = AZR_SEA22_NEAR = AZR_SEA22_LINE = AZR_SEA22_FLY = AZR_SEA22_GRAD = AZR_SEA22_RIPPLE = v; };
      all(1); const double d1 = lum(4000, 1, 30, 1, 1), n1 = lum(700, 1, 30, 1, 1); all(0);
      check(d1 == day0 && n1 == lum(700, 1, 30, 0, 0), "日落的海：其餘八項白天全開也一樣");
      const double fb = lum(9000, -1, 1, 0, 0), gb = lum(700, -1, 1, 0, 0), f0 = lum(9000, -1, 1, 1, 0) - fb, g0 = lum(700, -1, 1, 1, 0) - gb;      // 只看加上去的天色
      AZR_SEA22_LINE = 1; const double f1 = lum(9000, -1, 1, 1, 0) - fb, g1 = lum(700, -1, 1, 1, 0) - gb; AZR_SEA22_LINE = 0;
      std::printf("  海平線壓暗：遠 %.3f 倍、近 %.3f 倍\n", f1 / f0, g1 / g0);
      // 細浪紋：平均不變亮變暗、格子換級前後濃淡一致（沒有帶狀）、相鄰一格時間（1/60 秒）幾乎不變（不閃）
      double lo = 1e9, hi = 0, mean = 0, step = 0; int bands = 0;
      for (float fr = 4; fr < 400; fr *= 1.19f, bands++) {
        double a = 0, b = 0; const int N = 3000;
        for (int i = 0; i < N; i++) { const float2 q(i * fr * 7.31f, i * fr * 3.17f + fr * 1000); const double v = AzrV2_Ripple(q, fr, 5.0f, 0.08f), w = AzrV2_Ripple(q, fr, 5.0f + 1.0f / 60, 0.08f); a += v; b += v * v; step = std::max(step, std::fabs(w - v)); }
        const double sd = std::sqrt(b / N - a * a / N / N); lo = std::min(lo, sd); hi = std::max(hi, sd); mean += a / N;
      }
      std::printf("  細浪紋：濃淡 %.3f～%.3f、平均 %.4f、一格最大變化 %.4f\n", lo, hi, mean / bands, step);
      check(hi / lo < 1.35 && std::fabs(mean / bands) < 0.05 && step < 0.05, "細浪紋：換級沒有帶狀、平均為 0、不閃");
      check(f1 < 0.9 * f0 && f1 > 0.4 * f0 && std::fabs(g1 - g0) < 0.01 * std::fabs(g0) + 1e-9, "日落的海：海平線壓暗只作用在遠處");
    }
    check(far1 - far0 > 1.5 * (near1 - near0) && near1 >= near0 && back1 == back0, "碎亮片越靠近海平線越亮，背對太陽沒有");
  }
  std::printf("== %s：%d 項檢查，%d 項失敗\n", g_fail ? "有失敗" : "全部通過", g_n, g_fail);
  return g_fail ? 1 : 0;
}
