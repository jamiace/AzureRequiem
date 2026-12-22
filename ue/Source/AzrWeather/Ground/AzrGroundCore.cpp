// 見 AzrGroundCore.h。純 C++17、不用例外（UE 模組預設關閉例外）。
#include "AzrGroundCore.h"
#include "../../AzureRequiem/Sim/AzrIslandData.generated.h"   // 高度圖索引（由 tools/ue/export-sim-data.ts 產生；只有 inline 資料）
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace azr {
namespace ground {

namespace {
constexpr double kTwoPi = 6.283185307179586;   // 不用 PI 這個名字：UE 有同名巨集
constexpr double kG = 9.81;

/** JS 的 x | 0（只用在非負、遠小於 2^31 的值：等於截斷） */
inline int TruncIndex(double v) { return int(v); }
} // namespace

// ------------------------------------------------------------------ 島嶼表
const std::vector<IslandInfo>& D01Islands() {
  static const std::vector<IslandInfo> v = [] {
    // 位置、半徑：照 Sim/AzrTerrain.cpp 的 islandsD01()（= 網頁版 src/world/terrain.ts 的第一關 ISLANDS）
    struct P { double x, z, r; };
    static const P pos[] = {
      {-6000, -4000, 9500},    // El Hierro
      {15000, 9000, 6200},     // Faial
      {-21000, 15000, 7200},   // La Gomera
      {9000, -20000, 8200},    // Fogo
      {-25000, -19000, 5600},  // Santorini
      {28000, -6000, 5200},    // Tristan da Cunha
      {3000, 27000, 4600},     // Nevis
    };
    const auto& H = azr::sim::ISLAND_HM();
    std::vector<IslandInfo> out;
    for (size_t i = 0; i < H.size() && i < sizeof(pos) / sizeof(pos[0]); i++)
      out.push_back({H[i].name, pos[i].x, pos[i].z, pos[i].r, H[i].peak, H[i].n, H[i].b, H[i].off, H[i].z0});
    return out;
  }();
  return v;
}
int LargestIsland() {
  const auto& L = D01Islands(); int best = 0;
  for (size_t i = 1; i < L.size(); i++) if (L[i].r > L[size_t(best)].r) best = int(i);
  return best;
}

// ------------------------------------------------------------------ 高度圖（原版 heightmaps／sampleIsland／terrainHeightSigned／visualHeight）
size_t Heightfield::BytesNeeded() {
  size_t mx = 0;
  for (const IslandInfo& m : D01Islands()) mx = std::max(mx, (size_t(m.off) + size_t(m.n) * size_t(m.n)) * 2);
  return mx;
}
bool Heightfield::Load(const uint8_t* raw, size_t size, std::string* err) {
  hm_.clear();
  const size_t need = BytesNeeded();
  if (!raw || size < need) { if (err) *err = "地形資料檔太小：需要 " + std::to_string(need) + " 位元組，只有 " + std::to_string(size); return false; }
  for (const IslandInfo& m : D01Islands()) {
    const size_t n = size_t(m.n) * size_t(m.n);
    std::vector<float> f(n);
    for (size_t i = 0; i < n; i++) {
      const size_t o = (size_t(m.off) + i) * 2;
      const unsigned u = unsigned(raw[o]) | (unsigned(raw[o + 1]) << 8);      // Uint16Array（小端序）
      f[i] = float(double(u) * 0.1 + m.z0);
    }
    hm_.push_back(std::move(f));
  }
  return true;
}
double Heightfield::SampleIsland(int i, double dx, double dz) const {
  if (i < 0 || size_t(i) >= hm_.size()) return kSeaFloor;
  const IslandInfo& m = D01Islands()[size_t(i)];
  const int n = m.n; const double B = m.b;
  const double fx = (dx + B) / (2 * B) * (n - 1), fz = (dz + B) / (2 * B) * (n - 1);
  if (fx < 0 || fz < 0 || fx >= n - 1 || fz >= n - 1) return kSeaFloor;
  const int ix = TruncIndex(fx), iz = TruncIndex(fz);
  const double tx = fx - ix, tz = fz - iz;
  const float* d = hm_[size_t(i)].data();
  const size_t o = size_t(iz) * size_t(n) + size_t(ix);
  const double a = d[o], b = d[o + 1], c = d[o + size_t(n)], e = d[o + size_t(n) + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + e) * tx * tz;
}
double Heightfield::SignedHeight(double x, double z, int onlyIsland) const {
  double h = kSeaFloor;
  const auto& L = D01Islands();
  for (size_t i = 0; i < L.size(); i++) {
    if (onlyIsland >= 0 && int(i) != onlyIsland) continue;
    const IslandInfo& isl = L[i];
    const double dx = x - isl.x, dz = z - isl.z, B = isl.r * kIslandExtent;
    if (dx > -B && dx < B && dz > -B && dz < B) { const double v = SampleIsland(int(i), dx, dz); if (v > h) h = v; }
  }
  return h;
}
double Heightfield::VisualHeight(double h) {
  if (h < 0) return std::max(-120.0, 1.5 + h * 1.6);
  const double t = std::min(1.0, h / 8), s = t * t * (3 - 2 * t);
  return h + 1.5 + 12.5 * s;
}

// ------------------------------------------------------------------ 頂點色（網頁版 WorldView.ts 第一、二關的地表上色，41.38 版雜色＋41.2 版遮蔽）
namespace {
/** 網頁版 nHash：((x*374761393 + z*668265263) | 0) → imul 混合 → [0,1) */
double NHash(double x, double z) {
  const int64_t s = int64_t(x) * 374761393LL + int64_t(z) * 668265263LL;      // 整數格點：雙精度乘積在這個範圍是精確的，再取 ToInt32
  uint32_t h = uint32_t(uint64_t(s));
  h = (h ^ (h >> 13)) * 1274126177u;
  return double(h ^ (h >> 16)) / 4294967296.0;
}
double SmoothNoise2(double x, double z) {
  const double ix = std::floor(x), iz = std::floor(z), fx = x - ix, fz = z - iz;
  const double ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const double a = NHash(ix, iz), b = NHash(ix + 1, iz), c = NHash(ix, iz + 1), d = NHash(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
struct Rgb { double r, g, b; };
Rgb Hex(uint32_t v) { return {((v >> 16) & 255) / 255.0, ((v >> 8) & 255) / 255.0, (v & 255) / 255.0}; }      // ColorManagement 關閉：hex 直接是 sRGB 值
Rgb Lerp(const Rgb& a, const Rgb& b, double t) { return {a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t}; }
const double kAoCellM = 46;   // 網頁版遮蔽取樣用的格距（第一關格距約 46 m，取 2 格與 6 格外）→ 這裡改用公尺，跟網格疏密無關
const int kAoDirs[8][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}, {1, 1}, {1, -1}, {-1, 1}, {-1, -1}};

/** 回傳 sRGB 0～1（未轉線性；網頁版最後才 convertSRGBToLinear，UE 材質裡轉） */
Rgb VertexColor(const Heightfield& hf, int only, double wx, double wz, double h, double slope, double peak) {
  static const Rgb sand = Hex(0xd9cba0), grass = Hex(0x5d8a3e), forest = Hex(0x2c5530), scrub = Hex(0x7d8a52),
    rock = Hex(0x7c766b), cliff = Hex(0x5e594f), snow = Hex(0xf2f5f7);
  const double t = h / peak, n = SmoothNoise2(wx / 640, wz / 640) * 0.65 + SmoothNoise2(wx / 210 + 17.3, wz / 210 - 5.1) * 0.35;
  Rgb c;
  if (h < 22) c = sand;
  else {
    const double wSand = std::max(0.0, 1 - (h - 22) / 16);
    c = Lerp(grass, forest, std::min(1.0, t * 2.2 + n * 0.5));
    if (t > 0.35) c = Lerp(c, scrub, std::min(1.0, (t - 0.35) * 2));
    if (slope > 0.2) { const double k = std::min(1.0, (slope - 0.2) * 3.2); c = Lerp(c, slope > 0.42 ? cliff : rock, k); }
    if (t > 0.55) { const double k = std::min(1.0, (t - 0.55) * 2.5); c = Lerp(c, rock, k); }
    if (h > 1500 && slope < 0.5) { const double wSnow = std::min(1.0, (h - 1500) / 380); c = Lerp(c, snow, wSnow); }
    if (wSand > 0) c = Lerp(c, sand, wSand * 0.7);
  }
  double occ = 1;
  if (h > 0) {
    double acc = 0;
    const double rrs[2] = {2, 6}, wgts[2] = {0.7, 1.0};
    for (int q = 0; q < 2; q++) {
      double sum = 0;
      for (const auto& dd : kAoDirs) sum += std::max(0.0, hf.SignedHeight(wx + dd[0] * rrs[q] * kAoCellM, wz + dd[1] * rrs[q] * kAoCellM, only));
      acc += wgts[q] * (sum / 8 - h) / (rrs[q] * kAoCellM);
    }
    occ = 1 - std::min(0.5, std::max(0.0, acc) * 1.25) + std::min(0.14, std::max(0.0, -acc) * 0.3);
  }
  const double v = (0.92 + n * 0.16) * occ;
  return {c.r * v, c.g * v, c.b * v};
}
uint8_t ToByte(double v) { return uint8_t(std::lround(std::min(1.0, std::max(0.0, v)) * 255.0)); }

/** 最細格線上每一點的資料 */
struct GridPoint { double vh; float n[3], t[3]; uint8_t rgba[4]; };

/** 一個軸上這一層的格線（最細格線的索引）：c0, c0+s, …，最後一定是 c1 */
std::vector<int> AxisLines(int c0, int c1, int s) {
  std::vector<int> v;
  for (int c = c0; c < c1; c += s) v.push_back(c);
  v.push_back(c1);
  return v;
}
/** 在 (i, j) 這個最細格點上，這一層網格表面的高度（照建網格用的同一條對角線切三角形） */
double LodSurface(const std::vector<GridPoint>& G, int W, const std::vector<int>& ax, const std::vector<int>& az, int i, int j) {
  const size_t a = size_t(std::upper_bound(ax.begin(), ax.end(), i) - ax.begin()), b = size_t(std::upper_bound(az.begin(), az.end(), j) - az.begin());
  const size_t ka = std::min(std::max<size_t>(a, 1), ax.size() - 1), kb = std::min(std::max<size_t>(b, 1), az.size() - 1);
  const int i0 = ax[ka - 1], i1 = ax[ka], j0 = az[kb - 1], j1 = az[kb];
  const double u = double(i - i0) / double(i1 - i0), v = double(j - j0) / double(j1 - j0);
  auto H = [&](int x, int z) { return G[size_t(z) * size_t(W) + size_t(x)].vh; };
  const double h00 = H(i0, j0), h10 = H(i1, j0), h01 = H(i0, j1), h11 = H(i1, j1);
  return u >= v ? h00 + u * (h10 - h00) + v * (h11 - h10) : h00 + v * (h01 - h00) + u * (h11 - h01);
}
} // namespace

double TerrainMesh::WorldX(int i) const { return centerX + (-halfM + 2 * halfM * double(i) / double(cells)); }
double TerrainMesh::WorldZ(int j) const { return centerZ + (-halfM + 2 * halfM * double(j) / double(cells)); }
size_t TerrainMesh::TotalVertices() const { size_t s = 0; for (const Tile& t : tiles) for (const LodMesh& l : t.lods) s += l.pos.size() / 3; return s; }
size_t TerrainMesh::TotalTriangles() const { size_t s = 0; for (const Tile& t : tiles) for (const LodMesh& l : t.lods) s += l.idx.size() / 3; return s; }

TerrainMesh BuildTerrain(const Heightfield& hf, const TerrainBuildParams& p) {
  TerrainMesh M;
  const auto& L = D01Islands();
  const int isl = std::min(std::max(p.island, 0), int(L.size()) - 1);
  const IslandInfo& I = L[size_t(isl)];
  const int only = p.allIslands ? -1 : isl;
  const int subdiv = std::max(1, p.subdiv);
  int tc = 1; while (tc < std::max(1, p.tileCells)) tc <<= 1;      // 2 的次方
  M.island = isl; M.centerX = I.x; M.centerZ = I.z; M.halfM = I.b; M.cells = (I.n - 1) * subdiv;
  const int N = M.cells, W = N + 1;
  const double dataCell = 2 * I.b / (I.n - 1);      // 法線用高度圖原本的格距做中央差分（比細分後的格距平順，跟網頁版 46 m 網格的法線相近）

  // 1. 每個最細格點：取樣、法線、顏色
  std::vector<GridPoint> G(size_t(W) * size_t(W));
  for (int j = 0; j < W; j++) for (int i = 0; i < W; i++) {
    const double wx = M.WorldX(i), wz = M.WorldZ(j);
    const double h = hf.SignedHeight(wx, wz, only);
    GridPoint& g = G[size_t(j) * size_t(W) + size_t(i)];
    g.vh = Heightfield::VisualHeight(h);
    const double hE = Heightfield::VisualHeight(hf.SignedHeight(wx + dataCell, wz, only)), hW = Heightfield::VisualHeight(hf.SignedHeight(wx - dataCell, wz, only));
    const double hS = Heightfield::VisualHeight(hf.SignedHeight(wx, wz + dataCell, only)), hN = Heightfield::VisualHeight(hf.SignedHeight(wx, wz - dataCell, only));
    const double dhdx = (hE - hW) / (2 * dataCell), dhdz = (hS - hN) / (2 * dataCell);
    // 網頁版法線 (-dh/dx, 1, -dh/dz) → UE (X = -z, Y = x, Z = y)：(dh/dz, -dh/dx, 1)
    const double len = std::sqrt(dhdz * dhdz + dhdx * dhdx + 1);
    g.n[0] = float(dhdz / len); g.n[1] = float(-dhdx / len); g.n[2] = float(1 / len);
    // 切線沿 UE +X（北 = 網頁版 -z）：(1, 0, dh/dX) = (1, 0, -dh/dz)
    const double tl = std::sqrt(1 + dhdz * dhdz);
    g.t[0] = float(1 / tl); g.t[1] = 0; g.t[2] = float(-dhdz / tl);
    const double slope = 1 - 1 / len;      // 網頁版 slope = 1 - normal.y
    const Rgb c = VertexColor(hf, only, wx, wz, h, slope, I.peak);
    g.rgba[0] = ToByte(c.r); g.rgba[1] = ToByte(c.g); g.rgba[2] = ToByte(c.b); g.rgba[3] = 255;
  }

  // 2. 分塊、每塊每一層的網格與誤差
  const int T = (N + tc - 1) / tc;
  M.tilesPerSide = T;
  M.tiles.resize(size_t(T) * size_t(T));
  int nLod = 1; while ((1 << (nLod - 1)) < tc) nLod++;
  for (int tz = 0; tz < T; tz++) for (int tx = 0; tx < T; tx++) {
    Tile& t = M.tiles[size_t(tz) * size_t(T) + size_t(tx)];
    t.tx = tx; t.tz = tz; t.c0x = tx * tc; t.c1x = std::min(N, (tx + 1) * tc); t.c0z = tz * tc; t.c1z = std::min(N, (tz + 1) * tc);
    for (int l = 0; l < nLod; l++) {
      LodMesh lm; lm.step = 1 << l;
      const std::vector<int> ax = AxisLines(t.c0x, t.c1x, lm.step), az = AxisLines(t.c0z, t.c1z, lm.step);
      for (int j = t.c0z; j <= t.c1z; j++) for (int i = t.c0x; i <= t.c1x; i++) {
        const double e = std::fabs(LodSurface(G, W, ax, az, i, j) - G[size_t(j) * size_t(W) + size_t(i)].vh);
        lm.maxErrM = std::max(lm.maxErrM, e);
        if (i == t.c0x || i == t.c1x || j == t.c0z || j == t.c1z) lm.edgeErrM = std::max(lm.edgeErrM, e);
      }
      t.lods.push_back(std::move(lm));
    }
  }
  // 裙邊深度：這一層邊上的誤差 + 四個鄰塊任一層邊上的最大誤差 + 餘量（兩邊的邊線相差不會超過兩者誤差之和）
  std::vector<double> tileEdgeMax(M.tiles.size(), 0);
  for (size_t k = 0; k < M.tiles.size(); k++) for (const LodMesh& lm : M.tiles[k].lods) tileEdgeMax[k] = std::max(tileEdgeMax[k], lm.edgeErrM);
  for (int tz = 0; tz < T; tz++) for (int tx = 0; tx < T; tx++) {
    Tile& t = M.tiles[size_t(tz) * size_t(T) + size_t(tx)];
    double nb = 0;
    const int nbs[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
    for (const auto& d : nbs) { const int x = tx + d[0], z = tz + d[1]; if (x >= 0 && z >= 0 && x < T && z < T) nb = std::max(nb, tileEdgeMax[size_t(z) * size_t(T) + size_t(x)]); }
    for (LodMesh& lm : t.lods) lm.skirtM = lm.edgeErrM + nb + p.skirtMarginM;
  }

  // 3. 頂點與索引
  for (Tile& t : M.tiles) {
    bool first = true;
    for (LodMesh& lm : t.lods) {
      const std::vector<int> ax = AxisLines(t.c0x, t.c1x, lm.step), az = AxisLines(t.c0z, t.c1z, lm.step);
      const uint32_t nx = uint32_t(ax.size());
      auto push = [&](int i, int j, double dropM) {
        const GridPoint& g = G[size_t(j) * size_t(W) + size_t(i)];
        const double dx = M.WorldX(i) - M.centerX, dz = M.WorldZ(j) - M.centerZ;
        const float P[3] = {float(-dz * kMToCm), float(dx * kMToCm), float((g.vh - dropM) * kMToCm)};
        for (int q = 0; q < 3; q++) { lm.pos.push_back(P[q]); lm.nrm.push_back(g.n[q]); lm.tan.push_back(g.t[q]); }
        for (int q = 0; q < 4; q++) lm.rgba.push_back(g.rgba[q]);
        for (int q = 0; q < 3; q++) {
          if (first) { t.bmin[q] = t.bmax[q] = P[q]; }
          else { t.bmin[q] = std::min(t.bmin[q], P[q]); t.bmax[q] = std::max(t.bmax[q], P[q]); }
        }
        first = false;
        return uint32_t(lm.pos.size() / 3 - 1);
      };
      for (int j : az) for (int i : ax) push(i, j, 0);
      for (uint32_t b = 0; b + 1 < uint32_t(az.size()); b++) for (uint32_t a = 0; a + 1 < nx; a++) {
        const uint32_t p00 = b * nx + a, p10 = p00 + 1, p01 = p00 + nx, p11 = p01 + 1;
        // 對角線 p00–p11；繞向見標頭說明（UE 正面：叉積與法線反向）
        lm.idx.insert(lm.idx.end(), {p00, p11, p10, p00, p01, p11});
      }
      // 裙邊：四條邊各自往下垂 skirtM，面朝外
      lm.skirtFirstVertex = uint32_t(lm.pos.size() / 3); lm.skirtFirstIndex = uint32_t(lm.idx.size());
      struct Edge { std::vector<std::pair<int, int>> pts; double out[2]; };      // out：朝外方向（UE X、Y）
      std::vector<Edge> edges(4);
      for (int i : ax) { edges[0].pts.push_back({i, t.c0z}); edges[1].pts.push_back({i, t.c1z}); }
      for (int j : az) { edges[2].pts.push_back({t.c0x, j}); edges[3].pts.push_back({t.c1x, j}); }
      edges[0].out[0] = 1; edges[0].out[1] = 0;     // 北邊（z 小）→ +X
      edges[1].out[0] = -1; edges[1].out[1] = 0;    // 南邊 → -X
      edges[2].out[0] = 0; edges[2].out[1] = -1;    // 西邊（x 小）→ -Y
      edges[3].out[0] = 0; edges[3].out[1] = 1;     // 東邊 → +Y
      for (const Edge& e : edges) {
        std::vector<uint32_t> top, bot;
        for (const auto& pt : e.pts) { top.push_back(push(pt.first, pt.second, 0)); bot.push_back(push(pt.first, pt.second, lm.skirtM)); }
        for (size_t k = 0; k + 1 < top.size(); k++) {
          uint32_t tri[2][3] = {{top[k], top[k + 1], bot[k]}, {top[k + 1], bot[k + 1], bot[k]}};
          for (auto& tr : tri) {
            const float* A = &lm.pos[size_t(tr[0]) * 3]; const float* B = &lm.pos[size_t(tr[1]) * 3]; const float* C = &lm.pos[size_t(tr[2]) * 3];
            const double ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
            const double cx = uy * vz - uz * vy, cy = uz * vx - ux * vz;
            if (cx * e.out[0] + cy * e.out[1] > 0) std::swap(tr[1], tr[2]);      // 正面要朝外：叉積與朝外方向反向
            lm.idx.insert(lm.idx.end(), {tr[0], tr[1], tr[2]});
          }
        }
      }
    }
  }
  return M;
}

double DistanceToBox(const float bmin[3], const float bmax[3], double px, double py, double pz) {
  const double P[3] = {px, py, pz}; double s = 0;
  for (int q = 0; q < 3; q++) { const double d = P[q] < bmin[q] ? bmin[q] - P[q] : P[q] > bmax[q] ? P[q] - bmax[q] : 0; s += d * d; }
  return std::sqrt(s);
}
int SelectLod(const std::vector<double>& err, double distM, double ppr, double maxPx, int cur, double hyst) {
  if (err.empty()) return 0;
  const double k = ppr / std::max(distM, 1.0);
  auto pick = [&](double lim) { int best = 0; for (size_t l = 0; l < err.size(); l++) { if (err[l] * k <= lim) best = int(l); else break; } return best; };
  const int fine = pick(maxPx);
  if (cur < 0 || cur >= int(err.size()) || fine < cur) return fine;      // 需要更細：立刻換
  const int coarse = pick(maxPx * hyst);
  return coarse > cur ? coarse : cur;
}

// ------------------------------------------------------------------ 海面網格
std::vector<double> OceanAxis(const OceanGridParams& p) {
  const double s = std::max(0.01, p.stepM);
  const int n = std::max(1, int(std::ceil(p.innerHalfM / s)));
  std::vector<double> pos;
  for (int k = 0; k <= n; k++) pos.push_back(k * s);
  double x = n * s, d = s;
  const double g = std::max(1.0001, p.growth);
  while (x < p.outerHalfM) { d *= g; x = std::min(p.outerHalfM, x + d); pos.push_back(x); }
  std::vector<double> v;
  for (size_t k = pos.size(); k-- > 1;) v.push_back(-pos[k]);
  v.insert(v.end(), pos.begin(), pos.end());
  return v;
}
OceanMesh BuildOcean(const OceanGridParams& p) {
  OceanMesh m;
  const std::vector<double> a = OceanAxis(p);
  const uint32_t n = uint32_t(a.size());
  m.nx = int(n);
  m.pos.reserve(size_t(n) * n * 3);
  for (uint32_t j = 0; j < n; j++) for (uint32_t i = 0; i < n; i++) { m.pos.push_back(float(a[i] * kMToCm)); m.pos.push_back(float(a[j] * kMToCm)); m.pos.push_back(0.f); }   // i → X、j → Y
  m.idx.reserve(size_t(n - 1) * (n - 1) * 6);
  for (uint32_t j = 0; j + 1 < n; j++) for (uint32_t i = 0; i + 1 < n; i++) {
    const uint32_t p00 = j * n + i, p10 = p00 + 1, p01 = p00 + n, p11 = p01 + 1;
    m.idx.insert(m.idx.end(), {p00, p11, p10, p00, p01, p11});
  }
  return m;
}
double SnapToStep(double v, double s) { return s > 0 ? std::floor(v / s + 0.5) * s : v; }
double GridOrigin(double v, double q) { return q > 0 ? std::floor(v / q) * q : 0; }
double WrapOceanTime(double t) {
  if (!std::isfinite(t)) return 0.0;
  const double r = std::fmod(t, kOceanTimeWrapSec);
  return r < 0.0 ? r + kOceanTimeWrapSec : r;
}

double GridQuantumCm(double fineKm, double coarseKm) {
  const long long a = std::max(1LL, (long long)std::llround(fineKm * 10)), b = std::max(1LL, (long long)std::llround(coarseKm * 10));      // 0.1 km 為單位
  long long x = a, y = b; while (y) { const long long r = x % y; x = y; y = r; }
  const long long l = a / x * b;
  return double(std::min(l, 10000LL)) * 0.1 * 1000 * kMToCm;
}

// ------------------------------------------------------------------ 海浪表（與 AzrOcean.ush 同一份；tools/ue/ground_test.cpp 會比對）
const double kSwellWebL[kSwellCount] = {263, 211, 173, 139, 113, 89, 71, 59, 47, 37, 29, 23, 17, 13};
const double kSwellDirDeg[kSwellCount] = {10.9526, 25.0813, 19.9317, -8.8585, -13.3094, -14.0932, 11.8471, -15.2772, 30.1521, 25.8885, 70.0193, 59.6347, -25.7861, -6.8976};
const double kSwellPhase[kSwellCount] = {0.948, 0.455, 2.298, 3.188, 2.725, 0.570, 5.195, 1.403, 5.954, 2.492, 0.293, 1.820, 0.740, 5.128};
const double kRippleL[kRippleCount] = {10.0000, 8.1896, 6.7070, 5.4928, 4.4984, 3.6840, 3.0171, 2.4709, 2.0236, 1.6572, 1.3572, 1.1115, 0.9103, 0.7455, 0.6105, 0.5000};
const double kRippleDirDeg[kRippleCount] = {-65.0000, 15.3444, -34.3112, 46.0333, -3.6223, -53.2779, 27.0665, -22.5891, 57.7553, 8.0998, -41.5558, 38.7886, -10.8670, -60.5226, 19.8219, -29.8337};
const double kRipplePhase[kRippleCount] = {0.0000, 4.7430, 3.2029, 1.6627, 0.1226, 4.8656, 3.3255, 1.7853, 0.2452, 4.9882, 3.4481, 1.9079, 0.3678, 5.1108, 3.5707, 2.0305};

double SwellNorm() {
  double s = 0;
  for (int i = 0; i < kSwellCount; i++) { const double r = kSwellWebL[i] / kSwellWebL[0]; s += r * r; }
  return std::sqrt(0.5 * s);
}
double SwellAmp(const OceanWaveParams& w, int i) { return std::max(0.0, w.hs) * (kSwellWebL[i] / kSwellWebL[0]) / (4 * SwellNorm()); }
double SwellK(const OceanWaveParams& w, int i) { return kTwoPi / std::max(0.01, w.swellLength * kSwellWebL[i] / kSwellWebL[0]); }
double SwellChopEff(const OceanWaveParams& w) {
  double s = 0;
  for (int i = 0; i < kSwellCount; i++) s += SwellK(w, i) * SwellAmp(w, i);
  const double c = std::min(2.0, std::max(0.0, w.chop));
  return s > 0 ? std::min(c, 0.9 / s) : c;
}
double CoxMunkSlopeVar(double u) { return 0.003 + 0.00512 * std::max(0.0, u); }
double SwellSlopeVar(const OceanWaveParams& w) {
  double v = 0;
  for (int i = 0; i < kSwellCount; i++) { const double s = SwellK(w, i) * SwellAmp(w, i); v += 0.5 * s * s; }
  return v;
}
void GerstnerDisplace(const OceanWaveParams& w, double x, double y, double t, double out[3]) {
  out[0] = out[1] = out[2] = 0;
  const double q = SwellChopEff(w), down = w.windFromDeg + 180;
  for (int i = 0; i < kSwellCount; i++) {
    const double k = SwellK(w, i), A = SwellAmp(w, i), om = std::sqrt(kG * k);
    const double be = (down + kSwellDirDeg[i]) * kTwoPi / 360, dx = std::cos(be), dy = std::sin(be);      // 方位角：X 北、Y 東
    const double th = k * (dx * x + dy * y) - om * t + kSwellPhase[i];
    out[0] += q * A * dx * std::cos(th); out[1] += q * A * dy * std::cos(th); out[2] += A * std::sin(th);
  }
}

} // namespace ground
} // namespace azr
