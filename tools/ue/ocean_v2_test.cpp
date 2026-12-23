// 新海面 OceanV2 的 C++ 核心（ue/Source/AzrWeather/Ground/AzrGroundCore.* 的 OceanV2／岸邊部分）單元測試：純 C++，g++ 編譯
//   1. 三層浪的常數和 ue/Shaders/AzrOceanV2.ush 逐項相同；分配權重和 tools/ue/ocean_v2_bake.py 同值（抽樣）、加起來＝1
//   2. 頻譜：JONSWAP 的浪高符合風區定律（Hasselmann 1973：g Hs / U² = 1.6e-3 √(g F / U²)）、峰值不低於完全發展
//   3. 增益：三層能量加起來＝(Hs/4)² × (1 − 不在任何一層的比例)、暴風的長浪份量比晴天多、尖銳度夾住、白浪覆蓋率與門檻
//   4. 岸邊：有號距離＝暴力法、圓形島的離岸距離＝解析解、離岸方向朝外、水深往外變深、範圍與座標換算
// 用法（repo 根目錄）：sh tools/ue/ground_run.sh <暫存資料夾>（會一起編譯、執行這個檔）
#include "../../ue/Source/AzrWeather/Ground/AzrGroundCore.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <regex>
#include <sstream>
#include <string>
#include <vector>

namespace G = azr::ground;
static int g_fail = 0, g_n = 0;
static void check(bool ok, const std::string& what) {
  g_n++;
  if (ok) return;
  std::printf("  失敗：%s\n", what.c_str());
  g_fail++;
}
static std::vector<double> UshArray(const std::string& src, const std::string& name) {
  const std::regex re("static const float " + name + R"(\s*\[\s*\d+\s*\]\s*=\s*\{([^}]*)\})");
  std::smatch m; std::vector<double> v;
  if (!std::regex_search(src, m, re)) return v;
  std::stringstream ss(m[1].str()); std::string tok;
  while (std::getline(ss, tok, ',')) {
    tok.erase(std::remove_if(tok.begin(), tok.end(), [](char c) { return std::isspace(static_cast<unsigned char>(c)) || c == 'f'; }), tok.end());
    if (!tok.empty()) v.push_back(std::stod(tok));
  }
  return v;
}

static void TestConstants(const std::string& ushPath) {
  std::printf("== V2-1. 常數與分配權重\n");
  std::ifstream f(ushPath); std::stringstream ss; ss << f.rdbuf(); const std::string src = ss.str();
  check(!src.empty(), "讀到 " + ushPath);
  struct Tab { const char* name; const double* v; };
  const Tab tabs[] = {{"AZR_V2_L", G::kV2L}, {"AZR_V2_RES", G::kV2Res}, {"AZR_V2_LOOP", G::kV2Loop}, {"AZR_V2_SLOPEVAR", G::kV2SlopeVar},
                      {"AZR_V2_JSIG", G::kV2JSig}, {"AZR_V2_LAMHI", G::kV2LamHi}, {"AZR_V2_LAMLO", G::kV2LamLo}};
  for (const Tab& t : tabs) {
    const std::vector<double> u = UshArray(src, t.name);
    bool same = u.size() == size_t(G::kV2Cascades);
    for (int i = 0; same && i < G::kV2Cascades; i++) if (std::fabs(u[size_t(i)] - t.v[i]) > 1e-9 * std::max(1.0, std::fabs(t.v[i]))) same = false;
    check(same, std::string(".ush 的 ") + t.name + " 與 C++ 相同");
  }
  const std::vector<double> fr = UshArray(src, "AZR_V2_FRAMES");
  check(fr.size() == 1 && fr[0] == G::kV2Frames, ".ush 的 AZR_V2_FRAMES 與 C++ 相同");
  // tools/ue/ocean_v2_bake.py band_weight 的值（python3 印出來的）
  struct S { double lam, w[3]; };
  const S ref[] = {{700, {0, 0, 0}}, {600, {0.5, 0, 0}}, {300, {1, 0, 0}}, {52, {0.736400895, 0.263599105, 0}}, {50, {0.5, 0.5, 0}}, {48, {0.254704434, 0.745295566, 0}},
                   {10, {0, 1, 0}}, {4.3, {0, 0.687682965, 0.312317035}}, {4.17, {0, 0.5, 0.5}}, {4.0, {0, 0.250296229, 0.749703771}}, {1, {0, 0, 1}}, {0.7, {0, 0, 0.5}}, {0.6, {0, 0, 0}}};
  double worst = 0;
  for (const S& r : ref) for (int c = 0; c < 3; c++) worst = std::max(worst, std::fabs(G::V2BandWeight(c, 6.283185307179586 / r.lam) - r.w[c]));
  std::printf("  和烘焙工具的分配權重最大差 %.2e\n", worst);
  check(worst < 1e-8, "分配權重和 ocean_v2_bake.py 相同");
  double ws = 0;
  for (int i = 0; i < 500; i++) { const double lam = 0.9 * std::exp(i / 500.0 * std::log(500 / 0.9)); double s = 0; for (int c = 0; c < 3; c++) s += G::V2BandWeight(c, 6.283185307179586 / lam); ws = std::max(ws, std::fabs(s - 1)); }
  check(ws < 1e-12, "0.9～500 m 三層加起來＝1");
}

static double Hs(double u, double fetchM) {
  double m0 = 0; const int N = 4000; const double l0 = std::log(0.02), l1 = std::log(40.0), dl = (l1 - l0) / N;
  for (int i = 0; i < N; i++) { const double w = std::exp(l0 + (i + 0.5) * dl); m0 += G::JonswapS(w, u, fetchM) * w * dl; }
  return 4 * std::sqrt(m0);
}

static void TestSpectrum() {
  std::printf("== V2-2. JONSWAP 頻譜\n");
  const double g = 9.81;
  for (double u : {6.0, 10.0, 15.0}) {
    const double F = 30000;
    const double law = 1.6e-3 * u * u / g * std::sqrt(g * F / (u * u));
    const double hs = Hs(u, F);
    std::printf("  U10 %.0f m/s、風區 30 km：Hs %.2f m（風區定律 %.2f m）\n", u, hs, law);
    check(std::fabs(hs / law - 1) < 0.35, "JONSWAP 浪高符合風區定律（±35%；γ＝3.3 的峰讓浪高比定律多兩三成，只用它的形狀，浪高另外由 OceanWaveHeightM 決定）");
  }
  check(std::fabs(G::JonswapPeak(10, 1e9) - 0.855 * g / 10) < 1e-9, "風區極長時峰值＝完全發展（0.855 g/U）");
  check(G::JonswapPeak(10, 2e4) > G::JonswapPeak(10, 2e5), "風區越短峰值頻率越高（浪越短）");
  check(std::fabs(G::MonahanCoverage(10) - 3.84e-6 * std::pow(10.0, 3.41)) < 1e-12 && G::MonahanCoverage(10) > 0.009 && G::MonahanCoverage(10) < 0.011, "Monahan 白浪覆蓋率 U=10 m/s ≈ 1%");
  check(std::fabs(G::InvNormalCdf(0.975) - 1.959963985) < 1e-7 && std::fabs(G::InvNormalCdf(0.01) + 2.326347874) < 1e-7 && std::fabs(G::InvNormalCdf(0.5)) < 1e-12, "標準常態反函數");
}

static void TestGains() {
  std::printf("== V2-3. 三層增益、尖銳度、白浪\n");
  struct W { const char* name; double hs, swell, windKt, chop, cap; };
  const W ws[] = {{"晴（寫實）", 1.2, 0.5, 20, 0.6, 1}, {"多雲", 1.5, 0.4, 20, 0.6, 1}, {"雨", 2.5, 0.2, 30, 0.6, 1}, {"雷雨", 3.0, 0.15, 40, 0.6, 1.3}};
  double prevCov = -1, clearC0 = 0, stormC0 = 0;
  for (const W& w : ws) {
    G::OceanV2Inputs in; in.hs = w.hs; in.swellFrac = w.swell; in.cloudWind = w.windKt * 0.514444; in.chop = w.chop; in.whitecapK = w.cap;
    const G::OceanV2State s = G::OceanV2Compute(in);
    const double m0 = std::pow(w.hs / 4, 2), sum = s.energy[0] + s.energy[1] + s.energy[2];
    std::printf("  %s：U10 %.1f m/s、峰值波長 %.0f m；增益 %.3f／%.3f／%.4f m；不在三層 %.1f%%；尖銳度 %.2f；J 標準差 %.3f；白浪 %.2f%%、門檻 J < %.3f\n",
                w.name, s.u10, 6.283185307 * 9.81 / (s.omegaPeak * s.omegaPeak), s.gain[0], s.gain[1], s.gain[2], s.lost * 100, s.chopEff, s.jSigma, s.coverage * 100, s.jThresh);
    check(std::fabs((sum - s.boost2) / (m0 * (1 - s.lost)) - 1) < 1e-9, std::string(w.name) + "：三層能量（扣掉短浪補強）＋遺失＝(Hs/4)²");
    check(s.gain[2] * s.gain[2] * G::kV2SlopeVar[2] >= G::kV2ShortSlopeShare * G::CoxMunkSlopeVar(s.u10) * (1 - 1e-9), std::string(w.name) + "：第 2 層的斜率變異數 ≥ Cox–Munk 的 25%");
    check(s.energy[2] < 0.01 * m0 + 0.002, std::string(w.name) + "：短浪補強後第 2 層的高度變異數仍很小（不改變浪高）");
    check(s.lost < 0.06, std::string(w.name) + "：不在任何一層的能量 < 6%");
    check(s.chopEff <= w.chop + 1e-12 && 3 * s.jSigma <= 1.3 + 1e-9, std::string(w.name) + "：尖銳度不超過面板值、3σ 的 J ≥ −0.3");
    check(s.jThresh < 1 && s.jThresh > 1 - 4 * s.jSigma, std::string(w.name) + "：白浪門檻在 1 以下、4σ 以內");
    check(s.coverage >= prevCov, std::string(w.name) + "：風越大白浪越多（同風速相同）");
    prevCov = s.coverage;
    const double frac0 = s.energy[0] / sum;
    if (w.windKt == 20 && w.swell == 0.5) clearC0 = frac0;
    if (w.windKt == 40) stormC0 = frac0;
  }
  std::printf("  第 0 層（600～50 m）佔的比例：晴 %.0f%%、雷雨 %.0f%%\n", clearC0 * 100, stormC0 * 100);
  check(stormC0 > 0.5, "雷雨的能量大多在長浪（第 0 層）");
  {
    G::OceanV2Inputs in; in.hs = 0; const G::OceanV2State s = G::OceanV2Compute(in);
    check(s.gain[0] == 0 && s.gain[1] == 0 && s.gain[2] == 0, "浪高 0：三層增益都是 0（鏡面）");
    G::OceanV2Inputs in2; in2.whitecapK = 0; const G::OceanV2State s2 = G::OceanV2Compute(in2);
    std::printf("  白浪倍數 0：覆蓋率 %g、門檻 %g\n", s2.coverage, s2.jThresh);
    check(s2.jThresh < -100, "白浪倍數 0：門檻低到不起泡");
  }
}

static void TestShore() {
  std::printf("== V2-4. 岸邊距離場\n");
  // (a) 有號距離＝暴力法（隨機團塊）
  {
    const int n = 48; const double cell = 7.5;
    std::vector<uint8_t> land(size_t(n) * n, 0);
    uint32_t a = 12345u;
    auto rnd = [&]() { a = a * 1664525u + 1013904223u; return double(a >> 8) / 16777216.0; };
    for (int b = 0; b < 6; b++) {
      const double cx = rnd() * n, cy = rnd() * n, r = 2 + rnd() * 7;
      for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) if ((i - cx) * (i - cx) + (j - cy) * (j - cy) < r * r) land[size_t(j) * n + i] = 1;
    }
    const std::vector<float> sd = G::SignedDistance(land, n, cell);
    double worst = 0;
    for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
      const bool L = land[size_t(j) * n + i] != 0; double best = 1e30;
      for (int q = 0; q < n; q++) for (int p = 0; p < n; p++) if ((land[size_t(q) * n + p] != 0) != L) best = std::min(best, double((p - i) * (p - i) + (q - j) * (q - j)));
      const double ref = (std::sqrt(best) - 0.5) * cell * (L ? -1 : 1);
      worst = std::max(worst, std::fabs(sd[size_t(j) * n + i] - ref));
    }
    std::printf("  有號距離和暴力法的最大差 %.2e m\n", worst);
    check(worst < 1e-3, "有號距離＝暴力法（精確的歐氏距離）");
    std::vector<uint8_t> none(size_t(n) * n, 0);
    check(G::SignedDistance(none, n, cell)[0] > 1e5, "沒有陸地：一律很遠");
  }
  // (b) 圓形島（平滑山形，第 0 座島）：離岸距離＝解析解
  {
    std::vector<uint8_t> u(G::Heightfield::BytesNeeded(), 0);
    const double R0 = 3000;      // h = 200 − 200·(r/R0)²（r = R0 時 h = 0）→ visualHeight = 0 在 h = −0.9375
    for (size_t k = 0; k < G::D01Islands().size(); k++) {
      const G::IslandInfo& m = G::D01Islands()[k];
      for (int j = 0; j < m.n; j++) for (int i = 0; i < m.n; i++) {
        const double dx = -m.b + 2 * m.b * i / (m.n - 1), dz = -m.b + 2 * m.b * j / (m.n - 1);
        const double rr = std::sqrt(dx * dx + dz * dz) / R0;
        const double h = std::max(-150.0, 200 - 200 * rr * rr);
        const long v = std::lround(std::min(65535.0, std::max(0.0, (h - m.z0) / 0.1)));
        const size_t o = (size_t(m.off) + size_t(j) * size_t(m.n) + size_t(i)) * 2;
        u[o] = uint8_t(v & 255); u[o + 1] = uint8_t(v >> 8);
      }
    }
    G::Heightfield hf; hf.Load(u.data(), u.size());
    G::ShoreParams sp; sp.res = 512; sp.marginM = 3000;
    const G::ShoreField S = G::BuildShoreField(hf, 0, 0, sp);
    const G::IslandInfo& I = G::D01Islands()[0];
    const double cX = -I.z * 100, cY = I.x * 100, cellM = S.sizeCm / 100 / S.n;
    const double rShore = R0 * std::sqrt(1 + 0.9375 / 200.0);      // visualHeight(h)=0 → h=−0.9375
    std::printf("  貼圖 %d×%d、一格 %.1f m、左下角 (%.0f, %.0f) m\n", S.n, S.n, cellM, S.x0Cm / 100, S.y0Cm / 100);
    check(S.n == 512 && std::fabs(S.sizeCm / 100 - 2 * (I.r * 1.75 + 3000)) < 1e-6, "範圍＝高度圖範圍＋3 km");
    check(std::fabs((S.x0Cm + S.sizeCm / 2) - cX) < 1 && std::fabs((S.y0Cm + S.sizeCm / 2) - cY) < 1, "中心＝島的 UE 世界位置（X＝−z、Y＝x）");
    double worst = 0, worstDir = 1; int n = 0; bool deeper = true, sign = true;
    for (int j = 0; j < S.n; j += 7) for (int i = 0; i < S.n; i += 7) {
      const double X = S.CellX(i), Y = S.CellY(j), r = std::hypot(X - cX, Y - cY) / 100;
      const float* o = &S.rgba[(size_t(j) * S.n + i) * 4];
      if (r < 6000 && r > 800) {
        worst = std::max(worst, std::fabs(o[0] - (r - rShore))); n++;
        const double dot = (o[2] * (X - cX) + o[3] * (Y - cY)) / (r * 100);
        if (o[0] > 0) worstDir = std::min(worstDir, dot);
      }
      if ((o[0] > 0) != (r > rShore) && std::fabs(r - rShore) > cellM) sign = false;
    }
    std::printf("  離岸距離和解析解的最大差 %.1f m（一格 %.1f m，%d 點）；離岸方向和徑向的最小內積 %.3f\n", worst, cellM, n, worstDir);
    check(worst < 1.0 * cellM, "圓形島的離岸距離＝解析解（誤差 < 一格）");
    check(worstDir > 0.95, "海上的離岸方向朝外");
    check(sign, "陸上為負、海上為正");
    // 水深往外變深
    double prev = -1;
    for (int i = S.n / 2; i < S.n; i += 4) {
      const float* o = &S.rgba[(size_t(S.n / 2) * S.n + i) * 4];
      if (o[0] > 0) { if (o[1] < prev - 1e-3) deeper = false; prev = o[1]; }
    }
    check(deeper, "水深往外海單調變深");
    const float* corner = &S.rgba[0];
    check(corner[0] > 5000 && corner[1] > 50, "貼圖角落＝外海（離岸遠、水深）");
  }
}

int main(int argc, char** argv) {
  const std::string ush = argc > 1 ? argv[1] : "ue/Shaders/AzrOceanV2.ush";
  TestConstants(ush);
  TestSpectrum();
  TestGains();
  TestShore();
  std::printf("== %s：%d 項檢查，%d 項失敗\n", g_fail ? "有失敗" : "全部通過", g_n, g_fail);
  return g_fail ? 1 : 0;
}
