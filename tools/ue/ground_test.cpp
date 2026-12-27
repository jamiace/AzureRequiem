// UE 天氣實驗室的地面參考（ue/Source/AzrWeather/Ground/AzrGroundCore.*）單元測試：純 C++，g++ 編譯
//   1. 高度取樣與原版 Sim/AzrTerrain.cpp 逐位元相同（合成的 islands.bin：tools/ue/synthBin.js 的 C++ 版）
//   2. 島嶼網格：頂點高度 = 原版取樣、同一層無縫（每條內部邊剛好兩個三角形、方向一致）、不同層之間的縫被裙邊蓋住、
//      繞向（UE 正面規則）、法線（傾斜平面的解析解）、精細度選擇
//   3. 海面網格：對稱、中間等距、外圈等比、繞向、對齊
//   4. 海浪：Hs 統計、浪峰不翻成迴圈（Jacobian > 0）、表格與 ue/Shaders/AzrOcean.ush 逐項相同
// 用法（repo 根目錄）：sh tools/ue/ground_run.sh <暫存資料夾>
#include "../../ue/Source/AzrWeather/Ground/AzrGroundCore.h"
#include "../../ue/Source/AzureRequiem/Sim/AzrTerrain.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <map>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <vector>

using namespace azr;
namespace G = azr::ground;

static int g_fail = 0, g_n = 0;
static void check(bool ok, const std::string& what) {
  g_n++;
  if (ok) return;
  if (g_fail < 40) std::printf("  失敗：%s\n", what.c_str());
  g_fail++;
}

/** tools/ue/synthBin.js 的 C++ 版（mulberry32；依檔名決定種子） */
static std::vector<uint8_t> SynthBin(const std::string& name) {
  int32_t seed = 0;
  for (unsigned char ch : name) seed = int32_t(uint32_t(seed) * 31u + ch);
  uint32_t a = uint32_t(seed);
  auto rnd = [&]() {
    a = a + 0x6d2b79f5u;
    uint32_t t = (a ^ (a >> 15)) * (1u | a);
    t = (t + ((t ^ (t >> 7)) * (61u | t))) ^ t;
    return double(t ^ (t >> 14)) / 4294967296.0;
  };
  const size_t n = size_t(4) << 20;
  std::vector<uint8_t> u(n * 2);
  for (size_t i = 0; i < n; i++) { const unsigned v = 600 + unsigned(rnd() * 4000); u[i * 2] = uint8_t(v & 255); u[i * 2 + 1] = uint8_t(v >> 8); }
  return u;
}
/** 依函式 f(島, dx, dz) 產生高度圖檔 */
template <class F> static std::vector<uint8_t> MakeBin(F f) {
  std::vector<uint8_t> u(G::Heightfield::BytesNeeded(), 0);
  for (size_t k = 0; k < G::D01Islands().size(); k++) {
    const G::IslandInfo& m = G::D01Islands()[k];
    for (int j = 0; j < m.n; j++) for (int i = 0; i < m.n; i++) {
      const double dx = -m.b + 2 * m.b * i / (m.n - 1), dz = -m.b + 2 * m.b * j / (m.n - 1);
      const double h = f(int(k), dx, dz);
      const long v = std::lround(std::min(65535.0, std::max(0.0, (h - m.z0) / 0.1)));
      const size_t o = (size_t(m.off) + size_t(j) * size_t(m.n) + size_t(i)) * 2;
      u[o] = uint8_t(v & 255); u[o + 1] = uint8_t(v >> 8);
    }
  }
  return u;
}

static void Cross(const float* a, const float* b, const float* c, double r[3]) {
  const double ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  r[0] = uy * vz - uz * vy; r[1] = uz * vx - ux * vz; r[2] = ux * vy - uy * vx;
}

// ------------------------------------------------------------------ 1. 取樣與原版相同
static void TestParity() {
  std::printf("== 1. 取樣與 Sim/AzrTerrain.cpp 逐位元相同（合成資料）\n");
  const std::vector<uint8_t> bin = SynthBin("islands.bin");
  sim::TerrainSetBin("D01", bin);
  G::Heightfield hf; std::string err;
  check(hf.Load(bin.data(), bin.size(), &err), "讀入合成資料 " + err);
  check(G::Heightfield::BytesNeeded() == sim::TerrainBinBytesNeeded("D01"), "需要的位元組數相同");
  check(!hf.Load(bin.data(), 100, &err) && !err.empty(), "太小的檔回傳 false");
  hf.Load(bin.data(), bin.size());
  const auto& L = G::D01Islands(); const auto& S = sim::ISLANDS();
  check(L.size() == S.size() && L.size() == 7, "島嶼數 7");
  for (size_t i = 0; i < L.size() && i < S.size(); i++)
    check(L[i].x == S[i].x && L[i].z == S[i].z && L[i].r == S[i].r && L[i].peak == S[i].h, "島嶼表第 " + std::to_string(i) + " 座與原版相同");
  check(G::LargestIsland() == 0, "最大的島是 El Hierro（0）");
  // 網格格點（細分 2、El Hierro）＋隨機點
  long same = 0, diff = 0;
  for (int isl : {0, 4}) {
    G::TerrainMesh M; M.centerX = L[size_t(isl)].x; M.centerZ = L[size_t(isl)].z; M.halfM = L[size_t(isl)].b; M.cells = (L[size_t(isl)].n - 1) * 2;
    for (int j = 0; j <= M.cells; j += 3) for (int i = 0; i <= M.cells; i += 3) {
      const double x = M.WorldX(i), z = M.WorldZ(j);
      const double a = hf.SignedHeight(x, z), b = sim::terrainHeightSigned(x, z);
      // 只取一座島：原版 islandHeight 不檢查範圍（邊界線上照樣取樣），這裡跟 terrainHeightSigned 一樣用嚴格的範圍檢查 → 只比範圍內
      const double B = S[size_t(isl)].r * sim::ISLAND_EXTENT, ddx = x - S[size_t(isl)].x, ddz = z - S[size_t(isl)].z;
      const bool inside = ddx > -B && ddx < B && ddz > -B && ddz < B;
      const double c = std::max(0.0, hf.SignedHeight(x, z, isl)), d = sim::islandHeight(S[size_t(isl)], x, z);
      if (a == b && (!inside || c == d) && G::Heightfield::VisualHeight(a) == sim::visualHeight(b)) same++; else diff++;
    }
  }
  uint32_t r = 12345;
  for (int k = 0; k < 200000; k++) {
    r = r * 1664525u + 1013904223u; const double x = (double(r) / 4294967296.0 - 0.5) * 80000;
    r = r * 1664525u + 1013904223u; const double z = (double(r) / 4294967296.0 - 0.5) * 80000;
    if (hf.SignedHeight(x, z) == sim::terrainHeightSigned(x, z)) same++; else diff++;
  }
  std::printf("  比對 %ld 點，不同 %ld 點\n", same + diff, diff);
  check(diff == 0, "所有點逐位元相同");
  for (double h = -200; h < 3000; h += 0.37) if (G::Heightfield::VisualHeight(h) != sim::visualHeight(h)) { check(false, "visualHeight 不同"); break; }

  // 網格頂點高度 = 原版取樣（float 公分）
  G::TerrainBuildParams p; p.island = 0; p.subdiv = 2; p.tileCells = 128;
  const G::TerrainMesh M = G::BuildTerrain(hf, p);
  long bad = 0, n = 0;
  for (const G::Tile& t : M.tiles) {
    const G::LodMesh& lm = t.lods[0];
    // LOD0 的頂點依 (j, i) 排列
    const int nx = t.c1x - t.c0x + 1;
    for (uint32_t v = 0; v < lm.skirtFirstVertex; v++) {
      const int i = t.c0x + int(v) % nx, j = t.c0z + int(v) / nx;
      // 只取這一座島（allIslands = false）：鄰島重疊區要和「只取 El Hierro」一致；原版沒有「只取一座且含海面下」的公開函式，
      //   所以：陸地（> 0）比 islandHeight，海面下比 terrainHeightSigned（El Hierro 範圍內沒有鄰島陸地時兩者相同）
      const double hs = hf.SignedHeight(M.WorldX(i), M.WorldZ(j), 0);
      const double ref = hs > 0 ? sim::islandHeight(S[0], M.WorldX(i), M.WorldZ(j)) : hs;
      const float zcm = float(sim::visualHeight(ref) * 100.0);
      n++; if (lm.pos[size_t(v) * 3 + 2] != zcm) bad++;
      const float xcm = float(-(M.WorldZ(j) - M.centerZ) * 100.0), ycm = float((M.WorldX(i) - M.centerX) * 100.0);
      if (lm.pos[size_t(v) * 3] != xcm || lm.pos[size_t(v) * 3 + 1] != ycm) bad++;
    }
  }
  std::printf("  El Hierro 細分 2：%d 塊、%zu 頂點、%zu 三角形（全部層＋裙邊）；最細層頂點 %ld 個與原版取樣比對，不同 %ld\n",
    int(M.tiles.size()), M.TotalVertices(), M.TotalTriangles(), n, bad);
  check(bad == 0, "最細層頂點位置與高度 = 原版取樣");
  check(M.cells == 1210 && M.tilesPerSide == 10, "El Hierro：1210 格、10×10 塊");
}

// ------------------------------------------------------------------ 2. 網格拓撲、裙邊、法線、繞向
static void TestMesh(const char* label, const G::Heightfield& hf, int island, int subdiv, int tileCells) {
  std::printf("== 2. 島嶼網格（%s，島 %d，細分 %d，每塊 %d 格）\n", label, island, subdiv, tileCells);
  G::TerrainBuildParams p; p.island = island; p.subdiv = subdiv; p.tileCells = tileCells;
  const G::TerrainMesh M = G::BuildTerrain(hf, p);
  const int T = M.tilesPerSide;
  // (a) 最細層全部塊合起來：每條內部邊剛好兩個三角形、方向相反；只有一個三角形的邊在整片網格外框上
  {
    std::map<std::tuple<float, float>, uint32_t> weld; std::vector<std::pair<float, float>> wpos;
    std::map<std::pair<uint32_t, uint32_t>, int> dir;
    long topBad = 0;
    for (const G::Tile& t : M.tiles) {
      const G::LodMesh& lm = t.lods[0];
      auto W = [&](uint32_t v) {
        const auto key = std::make_tuple(lm.pos[size_t(v) * 3], lm.pos[size_t(v) * 3 + 1]);
        auto it = weld.find(key); if (it != weld.end()) return it->second;
        const uint32_t id = uint32_t(wpos.size()); weld[key] = id; wpos.push_back({lm.pos[size_t(v) * 3], lm.pos[size_t(v) * 3 + 1]}); return id;
      };
      for (uint32_t k = 0; k < lm.skirtFirstIndex; k += 3) {
        const uint32_t a = W(lm.idx[k]), b = W(lm.idx[k + 1]), c = W(lm.idx[k + 2]);
        dir[{a, b}]++; dir[{b, c}]++; dir[{c, a}]++;
        double cr[3]; Cross(&lm.pos[size_t(lm.idx[k]) * 3], &lm.pos[size_t(lm.idx[k + 1]) * 3], &lm.pos[size_t(lm.idx[k + 2]) * 3], cr);
        if (!(cr[2] < 0)) topBad++;
      }
    }
    long dup = 0, open = 0, openInside = 0;
    const float lim = float(M.halfM * 100.0);
    for (const auto& e : dir) {
      if (e.second > 1) dup++;
      if (!dir.count({e.first.second, e.first.first})) {
        open++;
        const auto& A = wpos[e.first.first]; const auto& B = wpos[e.first.second];
        const bool onBorder = (A.first == B.first && std::fabs(std::fabs(A.first) - lim) < 1) || (A.second == B.second && std::fabs(std::fabs(A.second) - lim) < 1);
        if (!onBorder) openInside++;
      }
    }
    std::printf("  最細層：焊接後 %zu 頂點、%zu 有向邊；重複有向邊 %ld、外框開放邊 %ld、內部開放邊 %ld、繞向錯誤 %ld\n", wpos.size(), dir.size(), dup, open - openInside, openInside, topBad);
    check(dup == 0 && openInside == 0, "最細層無縫且方向一致");
    check(open == long(M.cells) * 4, "外框開放邊數 = 4 × 格數");
    check(topBad == 0, "地表三角形繞向（UE 正面：叉積 z < 0）");
  }
  // (b) 每一層各自：同一塊內無縫；裙邊朝外
  {
    long bad = 0, skBad = 0;
    for (const G::Tile& t : M.tiles) for (const G::LodMesh& lm : t.lods) {
      std::map<std::pair<uint32_t, uint32_t>, int> dir;
      for (uint32_t k = 0; k < lm.skirtFirstIndex; k += 3) { dir[{lm.idx[k], lm.idx[k + 1]}]++; dir[{lm.idx[k + 1], lm.idx[k + 2]}]++; dir[{lm.idx[k + 2], lm.idx[k]}]++; }
      for (const auto& e : dir) if (e.second > 1) bad++;
      const double cx = (t.bmin[0] + t.bmax[0]) / 2, cy = (t.bmin[1] + t.bmax[1]) / 2;
      for (size_t k = lm.skirtFirstIndex; k < lm.idx.size(); k += 3) {
        const float* A = &lm.pos[size_t(lm.idx[k]) * 3]; const float* B = &lm.pos[size_t(lm.idx[k + 1]) * 3]; const float* C = &lm.pos[size_t(lm.idx[k + 2]) * 3];
        double cr[3]; Cross(A, B, C, cr);
        const double mx = (A[0] + B[0] + C[0]) / 3 - cx, my = (A[1] + B[1] + C[1]) / 3 - cy;
        double ox = 0, oy = 0; if (std::fabs(mx) / (t.bmax[0] - t.bmin[0]) > std::fabs(my) / (t.bmax[1] - t.bmin[1])) ox = mx > 0 ? 1 : -1; else oy = my > 0 ? 1 : -1;
        if (!(cr[0] * ox + cr[1] * oy < 0) || std::fabs(cr[2]) > 1e-3 * std::sqrt(cr[0] * cr[0] + cr[1] * cr[1])) skBad++;
      }
    }
    check(bad == 0, "每一層內部沒有重複有向邊");
    check(skBad == 0, "裙邊垂直、面朝外（" + std::to_string(skBad) + " 個錯）");
  }
  // (c) 相鄰兩塊任意兩層：共用邊上的高度差被裙邊蓋住（高的那邊的裙邊夠長）
  {
    long pairs = 0, bad = 0; double worst = 0;
    auto edgeLine = [&](const G::LodMesh& lm, int axis, float coord, std::vector<std::pair<float, float>>& out) {
      out.clear();
      for (uint32_t v = 0; v < lm.skirtFirstVertex; v++) if (lm.pos[size_t(v) * 3 + size_t(axis)] == coord) out.push_back({lm.pos[size_t(v) * 3 + size_t(1 - axis)], lm.pos[size_t(v) * 3 + 2]});
      std::sort(out.begin(), out.end());
    };
    auto interp = [](const std::vector<std::pair<float, float>>& l, double s) {
      for (size_t k = 0; k + 1 < l.size(); k++) if (s >= l[k].first && s <= l[k + 1].first) { const double u = (s - l[k].first) / (l[k + 1].first - l[k].first); return l[k].second + u * (l[k + 1].second - l[k].second); }
      return double(l.empty() ? 0 : l.back().second);
    };
    std::vector<std::pair<float, float>> la, lb;
    for (int tz = 0; tz < T; tz++) for (int tx = 0; tx < T; tx++) for (int d = 0; d < 2; d++) {
      const int nx = tx + (d == 0), nz = tz + (d == 1);
      if (nx >= T || nz >= T) continue;
      const G::Tile& A = M.tiles[size_t(tz) * size_t(T) + size_t(tx)]; const G::Tile& B = M.tiles[size_t(nz) * size_t(T) + size_t(nx)];
      // 東鄰（d=0）：共用邊 Y = A 的東邊界；南鄰（d=1）：共用邊 X = A 的南邊界（X 小）
      const int axis = d == 0 ? 1 : 0;
      const float coord = d == 0 ? float((M.WorldX(A.c1x) - M.centerX) * 100.0) : float(-(M.WorldZ(A.c1z) - M.centerZ) * 100.0);
      for (const G::LodMesh& a : A.lods) for (const G::LodMesh& b : B.lods) {
        pairs++;
        edgeLine(a, axis, coord, la); edgeLine(b, axis, coord, lb);
        if (la.size() < 2 || lb.size() < 2) { bad++; continue; }
        std::set<float> ss; for (auto& q : la) ss.insert(q.first); for (auto& q : lb) ss.insert(q.first);
        for (float s : ss) {
          const double ha = interp(la, s), hb = interp(lb, s), gap = std::fabs(ha - hb) / 100.0;
          const double cover = ha > hb ? a.skirtM : b.skirtM;
          worst = std::max(worst, gap);
          if (gap > cover + 1e-3) bad++;
        }
      }
    }
    std::printf("  相鄰塊 × 層組合 %ld 種，最大縫 %.2f m，沒蓋住 %ld\n", pairs, worst, bad);
    check(bad == 0, "不同層之間的縫全被裙邊蓋住");
  }
  // (d) 法線：單位長、朝上
  {
    long bad = 0;
    for (const G::Tile& t : M.tiles) for (const G::LodMesh& lm : t.lods) for (size_t v = 0; v < lm.nrm.size(); v += 3) {
      const double l = std::sqrt(lm.nrm[v] * lm.nrm[v] + lm.nrm[v + 1] * lm.nrm[v + 1] + lm.nrm[v + 2] * lm.nrm[v + 2]);
      const double dt = lm.nrm[v] * lm.tan[v] + lm.nrm[v + 1] * lm.tan[v + 1] + lm.nrm[v + 2] * lm.tan[v + 2];
      if (std::fabs(l - 1) > 1e-5 || lm.nrm[v + 2] <= 0 || std::fabs(dt) > 1e-5) bad++;
    }
    check(bad == 0, "法線單位長、朝上、與切線垂直");
  }
  // (e) 每層誤差：最細層 0；範圍含所有頂點
  {
    bool ok = true;
    for (const G::Tile& t : M.tiles) {
      if (t.lods.empty() || t.lods[0].maxErrM > 1e-9) ok = false;
      for (const G::LodMesh& lm : t.lods) for (size_t v = 0; v < lm.pos.size(); v += 3) for (int q = 0; q < 3; q++) if (lm.pos[v + size_t(q)] < t.bmin[q] || lm.pos[v + size_t(q)] > t.bmax[q]) ok = false;
    }
    check(ok, "最細層誤差 0、範圍涵蓋所有頂點");
  }
}

static void TestNormalsPlane() {
  std::printf("== 2b. 傾斜平面的法線解析解\n");
  const double gx = 0.05, gz = 0.02;      // 網頁版 dh/dx、dh/dz
  const std::vector<uint8_t> bin = MakeBin([&](int, double dx, double dz) { return 1200 + gx * dx + gz * dz; });      // 整片都在 8 m 以上（visualHeight 是線性的 h + 14）
  G::Heightfield hf; hf.Load(bin.data(), bin.size());
  G::TerrainBuildParams p; p.island = 6; p.subdiv = 1; p.tileCells = 64;      // Nevis（最小）
  const G::TerrainMesh M = G::BuildTerrain(hf, p);
  const double L = std::sqrt(gx * gx + gz * gz + 1), want[3] = {gz / L, -gx / L, 1 / L};
  double worst = 0; long n = 0;
  const float lim = float(M.halfM * 100.0 * 0.8);
  for (const G::Tile& t : M.tiles) {
    const G::LodMesh& lm = t.lods[0];
    for (uint32_t v = 0; v < lm.skirtFirstVertex; v++) {
      if (std::fabs(lm.pos[v * 3]) > lim || std::fabs(lm.pos[v * 3 + 1]) > lim) continue;
      for (int q = 0; q < 3; q++) worst = std::max(worst, std::fabs(lm.nrm[v * 3 + size_t(q)] - want[q]));
      n++;
    }
  }
  std::printf("  %ld 個內部頂點，法線與解析解最大差 %.2e\n", n, worst);
  check(n > 1000 && worst < 2e-3, "傾斜平面法線 = 解析解（UE 軸：(dh/dz, -dh/dx, 1)）");
  // 東邊比較高（dh/dx > 0）→ UE 法線往 -Y（西）傾
  check(want[1] < 0, "東高西低的坡，法線朝西");
}

static void TestColors() {
  std::printf("== 2c. 頂點色（平滑山形島）\n");
  const std::vector<uint8_t> bin = MakeBin([&](int k, double dx, double dz) {
    const G::IslandInfo& m = G::D01Islands()[size_t(k)];
    const double rr = std::sqrt(dx * dx + dz * dz) / (m.r * 0.6);
    return -80 + (m.peak + 80) * std::exp(-rr * rr);
  });
  G::Heightfield hf; hf.Load(bin.data(), bin.size());
  G::TerrainBuildParams p; p.island = 0; p.subdiv = 1; p.tileCells = 128;
  const G::TerrainMesh M = G::BuildTerrain(hf, p);
  long sand = 0, snow = 0, green = 0;
  for (const G::Tile& t : M.tiles) {
    const G::LodMesh& lm = t.lods[0];
    for (uint32_t v = 0; v < lm.skirtFirstVertex; v++) {
      const double z = lm.pos[v * 3 + 2] / 100.0; const uint8_t* c = &lm.rgba[v * 4];
      if (z < 0 && c[0] > c[1] && c[1] > c[2]) sand++;
      if (z > 1700 && c[0] > 200 && c[2] > 200) snow++;
      if (z > 300 && z < 700 && c[1] > c[0] && c[1] > c[2]) green++;
    }
  }
  std::printf("  海底沙色 %ld、山頂雪 %ld、山腰綠 %ld\n", sand, snow, green);
  check(sand > 1000 && snow > 10 && green > 1000, "沙灘／雪／草地依高度出現");
  TestMesh("平滑山形島", hf, 0, 2, 128);
}

// ------------------------------------------------------------------ 精細度選擇
static void TestLodSelect() {
  std::printf("== 2d. 精細度選擇\n");
  const std::vector<double> e = {0, 0.5, 1.2, 3, 8, 20, 60};
  const double ppr = 1920 / 2 / std::tan(45 * 3.141592653589793 / 180);      // 90° 水平視角
  check(G::SelectLod(e, 100, ppr, 0.5, -1, 0.75) == 0, "近距離用最細");
  int prev = 0; bool mono = true;
  for (double d = 100; d < 2e6; d *= 1.1) { const int l = G::SelectLod(e, d, ppr, 0.5, -1, 0.75); if (l < prev) mono = false; prev = l; }
  check(mono && prev == 6, "越遠越粗、最遠到最粗層");
  for (double d = 100; d < 2e6; d *= 1.37) { const int l = G::SelectLod(e, d, ppr, 0.5, -1, 0.75); if (e[size_t(l)] * ppr / d > 0.5 + 1e-12) { check(false, "選到的層誤差超過 0.5 像素"); break; } }
  // 遲滯：剛好在門檻上不往粗換；往細立刻換
  const double dEdge = e[3] * ppr / 0.5;      // 第 3 層剛好 0.5 像素
  check(G::SelectLod(e, dEdge * 1.01, ppr, 0.5, 2, 0.75) == 2, "門檻附近不往粗換（遲滯）");
  check(G::SelectLod(e, dEdge * 1.5, ppr, 0.5, 2, 0.75) >= 3, "遠超過門檻才往粗換");
  check(G::SelectLod(e, dEdge * 0.9, ppr, 0.5, 3, 0.75) == 2, "需要更細時立刻換");
  const float bmin[3] = {0, 0, 0}, bmax[3] = {10, 10, 10};
  check(G::DistanceToBox(bmin, bmax, 5, 5, 5) == 0 && std::fabs(G::DistanceToBox(bmin, bmax, 13, 14, 5) - 5) < 1e-12, "點到方塊距離");
}

// ------------------------------------------------------------------ 3. 海面
static void TestOcean() {
  std::printf("== 3. 海面網格\n");
  G::OceanGridParams p;
  const std::vector<double> a = G::OceanAxis(p);
  bool ok = !a.empty() && a.front() == -p.outerHalfM && a.back() == p.outerHalfM;
  for (size_t k = 0; k < a.size(); k++) { if (a[k] != -a[a.size() - 1 - k]) ok = false; if (k && !(a[k] > a[k - 1])) ok = false; }
  check(ok, "軸：對稱、嚴格遞增、到 ±outerHalf");
  long inner = 0; bool uni = true;
  for (size_t k = 0; k < a.size(); k++) if (std::fabs(a[k]) <= p.innerHalfM + 1e-9) { inner++; if (std::fabs(a[k] / p.stepM - std::round(a[k] / p.stepM)) > 1e-12) uni = false; }
  check(uni && inner == long(2 * std::ceil(p.innerHalfM / p.stepM) + 1), "中間方格等距、格線在 step 的整數倍上");
  double maxRatio = 0;
  for (size_t k = 2; k + 1 < a.size(); k++) if (a[k - 1] >= p.innerHalfM) maxRatio = std::max(maxRatio, (a[k] - a[k - 1]) / (a[k - 1] - a[k - 2]));
  check(maxRatio <= p.growth + 1e-9, "外圈相鄰格距比 ≤ growth");
  for (int two = 0; two < 3; two++) {      // 0＝azr.OceanMesh 1、1＝azr.OceanMesh 2、2＝azr.OceanMesh 3
  if (two) { p.fineHalfM = 0.5 * p.innerHalfM; p.growth = 1.16; p.farGrowth = 1.4; }
  if (two > 1) { p.fineHalfM = 0.25 * p.innerHalfM; p.coarseLevels = 2; p.growth = p.farGrowth = 3.0; p.minSide = 12; }
  const G::OceanMesh m = G::BuildOcean(p);
  long bad = 0;
  for (size_t k = 0; k < m.idx.size(); k += 3) { double cr[3]; Cross(&m.pos[size_t(m.idx[k]) * 3], &m.pos[size_t(m.idx[k + 1]) * 3], &m.pos[size_t(m.idx[k + 2]) * 3], cr); if (!(cr[2] < 0)) bad++; }
  std::printf("  外圈 %d 圈、%zu 頂點、%zu 三角形；繞向錯誤 %ld\n", m.rings, m.pos.size() / 3, m.idx.size() / 3, bad);
  // 沒有裂縫、沒有重疊：內部每條邊剛好兩個三角形、方向相反；只有最外圈的邊是一個；面積加起來＝整片正方形
  std::map<std::pair<uint32_t, uint32_t>, int> edge;
  double area = 0; long dup = 0;
  for (size_t k = 0; k < m.idx.size(); k += 3) {
    double x[3], y[3];
    for (int e = 0; e < 3; e++) { x[e] = m.pos[size_t(m.idx[k + e]) * 3] * 0.01; y[e] = m.pos[size_t(m.idx[k + e]) * 3 + 1] * 0.01; if (++edge[{m.idx[k + e], m.idx[k + (e + 1) % 3]}] > 1) dup++; }
    area += 0.5 * std::fabs((x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]));
  }
  long open = 0, openIn = 0;
  for (const auto& e : edge) if (!edge.count({e.first.second, e.first.first})) {
    open++;
    for (const uint32_t v : {e.first.first, e.first.second}) if (std::max(std::fabs(m.pos[size_t(v) * 3]), std::fabs(m.pos[size_t(v) * 3 + 1])) < p.outerHalfM * 100 * 0.999) openIn++;
  }
  check(dup == 0 && openIn == 0 && open > 0, "海面沒有裂縫：每條邊兩邊都有三角形（最外圈除外）");
  check(std::fabs(area / (4 * p.outerHalfM * p.outerHalfM) - 1) < 1e-6, "海面沒有重疊、沒有漏洞：面積＝整片正方形");
  check(bad == 0, "海面三角形繞向（UE 正面）");
  check(m.pos.size() / 3 < 600000, "海面頂點數 < 60 萬");
  long loose = 0;
  for (size_t k = 0; k < m.pos.size(); k += 3) {
    const double x = m.pos[k] * 0.01, y = m.pos[k + 1] * 0.01, far = std::max(std::fabs(x), std::fabs(y)), st = !two || far <= p.fineHalfM + 1e-3 ? p.stepM : two > 1 && far > 2 * p.fineHalfM + 1e-3 ? 4 * p.stepM : 2 * p.stepM;
    if (far <= p.innerHalfM + 1e-3 && (std::fabs(x / st - std::round(x / st)) > 1e-4 || std::fabs(y / st - std::round(y / st)) > 1e-4)) loose++;
  }
  check(loose == 0, "會起伏的範圍內，頂點都在格距的整數倍上（跟著鏡頭走時浪不會游動）");
  }
  // 50,000 ft 看海面邊緣在地平線下幾度
  const double dip = std::atan(15240.0 / p.outerHalfM) * 180 / 3.141592653589793;
  std::printf("  50,000 ft（15,240 m）看海面邊緣：地平線下 %.3f°\n", dip);
  check(dip < 0.1, "高空看海面邊緣離地平線 < 0.1°");
  check(G::SnapToStep(1234.0, 800) == 1600 && G::SnapToStep(-1234.0, 800) == -1600 && G::SnapToStep(399.0, 800) == 0, "對齊到 step");
  check(G::GridOrigin(1.5e6) == 1e6 && G::GridOrigin(-1.0) == -1e6 && G::GridOrigin(0) == 0, "網格原點 = 10 km 格子的角");
  check(G::WrapOceanTime(5.0) == 5.0 && G::WrapOceanTime(G::kOceanTimeWrapSec + 5.0) == 5.0 && G::WrapOceanTime(-1.0) == G::kOceanTimeWrapSec - 1.0 &&
        G::WrapOceanTime(1e9) >= 0.0 && G::WrapOceanTime(1e9) < G::kOceanTimeWrapSec, "海面時間折回到 0～4 小時");
  {
    // float 寫進 MPC 後的時間精度：最短波紋（0.5 m，ω≈11.1 rad/s）每格的相位量化 < 0.02 rad
    const float t = float(G::kOceanTimeWrapSec * 0.999);
    const double ulp = double(std::nextafter(t, 1e30f)) - double(t);
    std::printf("  海面時間折回 %.0f 秒：折回前 float 精度 %.2g 秒（最短波紋相位 %.3f rad）\n", G::kOceanTimeWrapSec, ulp, ulp * 11.1);
    check(ulp * 11.1 < 0.02, "海面時間 float 精度（折回後）");
  }
  check(G::GridQuantumCm(1, 10) == 1e6 && G::GridQuantumCm(0.3, 10) == 3e6 && std::fabs(G::GridQuantumCm(0.7, 99) - 6.93e7) < 1 && G::GridQuantumCm(1.3, 97) == 1e8, "網格原點的格子 = 間距的最小公倍數（上限 1,000 km）");
}

// ------------------------------------------------------------------ 4. 海浪
static std::vector<double> UshArray(const std::string& src, const std::string& name) {
  const std::regex re("static const float " + name + R"(\s*\[\s*\d+\s*\]\s*=\s*\{([^}]*)\})");
  std::smatch m; std::vector<double> v;
  if (!std::regex_search(src, m, re)) return v;
  std::stringstream ss(m[1].str()); std::string tok;
  while (std::getline(ss, tok, ',')) { tok.erase(std::remove_if(tok.begin(), tok.end(), [](char c) { return std::isspace(static_cast<unsigned char>(c)) || c == 'f'; }), tok.end()); if (!tok.empty()) v.push_back(std::stod(tok)); }
  return v;
}
static void TestWaves(const std::string& ushPath) {
  std::printf("== 4. 海浪\n");
  // 方向表 = 網頁版向量換算
  const double web[14][2] = {{0.9818, 0.1900}, {0.9057, 0.4239}, {0.9401, 0.3409}, {0.9881, -0.1540}, {0.9731, -0.2302}, {0.9699, -0.2435}, {0.9787, 0.2053}, {0.9647, -0.2635}, {0.8647, 0.5023}, {0.8996, 0.4366}, {0.3417, 0.9398}, {0.5055, 0.8628}, {0.9004, -0.4350}, {0.9928, -0.1201}};
  bool ok = true;
  for (int i = 0; i < 14; i++) { const double b = std::atan2(web[i][0], -web[i][1]) * 180 / 3.141592653589793 - 90; if (std::fabs(b - G::kSwellDirDeg[i]) > 1e-4) ok = false; }
  check(ok, "長浪方向 = 網頁版方向向量（主方向往東 = 順風方位 90°）");
  // Hs 統計
  for (double hs : {0.5, 1.2, 4.0}) {
    G::OceanWaveParams w; w.hs = hs;
    double s2 = 0; long n = 0;
    for (double x = 0; x < 6000; x += 3.7) for (double y = 0; y < 6000; y += 4.3) { double d[3]; G::GerstnerDisplace(w, x, y, 0, d); s2 += d[2] * d[2]; n++; }
    const double est = 4 * std::sqrt(s2 / n);
    std::printf("  Hs 設 %.1f m → 取樣估計 %.3f m\n", hs, est);
    check(std::fabs(est - hs) / hs < 0.05, "Hs 統計誤差 < 5%");
  }
  // 浪峰不翻成迴圈：最極端的參數下，水平映射的 Jacobian 仍 > 0
  {
    G::OceanWaveParams w; w.hs = 15; w.swellLength = 20; w.chop = 2;      // 面板範圍的極端值
    double sum = 0; for (int i = 0; i < G::kSwellCount; i++) sum += G::SwellK(w, i) * G::SwellAmp(w, i);
    check(G::SwellChopEff(w) * sum <= 0.9 + 1e-12, "Σ Q k A ≤ 0.9");
    double minJ = 1e9; const double h = 0.01;
    for (double x = 0; x < 60; x += 0.37) for (double y = 0; y < 60; y += 0.41) {
      double a[3], b[3], c[3]; G::GerstnerDisplace(w, x, y, 1.3, a); G::GerstnerDisplace(w, x + h, y, 1.3, b); G::GerstnerDisplace(w, x, y + h, 1.3, c);
      const double j11 = 1 + (b[0] - a[0]) / h, j12 = (c[0] - a[0]) / h, j21 = (b[1] - a[1]) / h, j22 = 1 + (c[1] - a[1]) / h;
      minJ = std::min(minJ, j11 * j22 - j12 * j21);
    }
    std::printf("  極端參數（Hs 15 m、最長波長 20 m、尖銳度 2）最小 Jacobian %.3f\n", minJ);
    check(minJ > 0, "浪峰不翻成迴圈");
  }
  check(std::fabs(G::CoxMunkSlopeVar(7) - 0.03884) < 1e-9, "Cox–Munk σ²(7 m/s) = 0.03884");
  // .ush 表格
  std::ifstream f(ushPath); std::stringstream ss; ss << f.rdbuf(); const std::string src = ss.str();
  check(!src.empty(), "讀到 " + ushPath);
  struct Tab { const char* name; const double* v; int n; };
  const Tab tabs[] = {{"AZR_SWELL_L", G::kSwellWebL, G::kSwellCount}, {"AZR_SWELL_DIR", G::kSwellDirDeg, G::kSwellCount}, {"AZR_SWELL_PH", G::kSwellPhase, G::kSwellCount},
                      {"AZR_RIPPLE_L", G::kRippleL, G::kRippleCount}, {"AZR_RIPPLE_DIR", G::kRippleDirDeg, G::kRippleCount}, {"AZR_RIPPLE_PH", G::kRipplePhase, G::kRippleCount}};
  for (const Tab& t : tabs) {
    const std::vector<double> u = UshArray(src, t.name);
    bool same = int(u.size()) == t.n;
    for (int i = 0; same && i < t.n; i++) if (std::fabs(u[size_t(i)] - t.v[i]) > 1e-9) same = false;
    check(same, std::string(".ush 的 ") + t.name + " 與 C++ 表相同");
  }
  const std::regex rn(R"(static const float AZR_SWELL_NORM\s*=\s*([0-9.]+))"); std::smatch m;
  check(std::regex_search(src, m, rn) && std::fabs(std::stod(m[1].str()) - G::SwellNorm()) < 1e-6, ".ush 的 AZR_SWELL_NORM = C++ SwellNorm()");
}

int main(int argc, char** argv) {
  const std::string ush = argc > 1 ? argv[1] : "ue/Shaders/AzrOcean.ush";
  TestParity();
  {
    const std::vector<uint8_t> bin = SynthBin("islands.bin");
    G::Heightfield hf; hf.Load(bin.data(), bin.size());
    TestMesh("合成雜訊", hf, 4, 2, 64);      // Santorini：小、跑得快
  }
  TestNormalsPlane();
  TestColors();
  TestLodSelect();
  TestOcean();
  TestWaves(ush);
  std::printf("== %s：%d 項檢查，%d 項失敗\n", g_fail ? "有失敗" : "全部通過", g_n, g_fail);
  return g_fail ? 1 : 0;
}
