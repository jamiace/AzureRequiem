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
const std::vector<IslandInfo>& Islands(int map) {
  if (map == 1) return D01Islands();
  static const std::vector<IslandInfo> none;
  if (map != 2) return none;
  static const std::vector<IslandInfo> v = [] {
    const auto& H = azr::sim::ISLAND_HM_D02();
    std::vector<IslandInfo> out;
    for (size_t i = 0; i < H.size(); i++) out.push_back({H[i].name, H[i].x, H[i].z, H[i].r, H[i].peak, H[i].n, H[i].b, H[i].off, H[i].z0});
    return out;
  }();
  return v;
}
int LargestIsland(int map) {
  const auto& L = Islands(map); int best = 0;
  for (size_t i = 1; i < L.size(); i++) if (L[i].r > L[size_t(best)].r) best = int(i);
  return best;
}

// ------------------------------------------------------------------ 高度圖（原版 heightmaps／sampleIsland／terrainHeightSigned／visualHeight）
size_t Heightfield::BytesNeeded(int map) {
  size_t mx = 0;
  for (const IslandInfo& m : Islands(map)) mx = std::max(mx, (size_t(m.off) + size_t(m.n) * size_t(m.n)) * 2);
  return mx;
}
bool Heightfield::Load(const uint8_t* raw, size_t size, std::string* err) {
  hm_.clear();
  const size_t need = BytesNeeded(map_);
  if (!raw || size < need) { if (err) *err = "地形資料檔太小：需要 " + std::to_string(need) + " 位元組，只有 " + std::to_string(size); return false; }
  for (const IslandInfo& m : List()) {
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
  const IslandInfo& m = List()[size_t(i)];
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
  const auto& L = List();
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
  const auto& L = hf.List();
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
  while (x < p.outerHalfM) { d *= x >= p.farFromM ? std::max(g, p.farGrowth) : g; x = std::min(p.outerHalfM, x + d); pos.push_back(x); }
  std::vector<double> v;
  for (size_t k = pos.size(); k-- > 1;) v.push_back(-pos[k]);
  v.insert(v.end(), pos.begin(), pos.end());
  return v;
}
OceanMesh BuildOcean(const OceanGridParams& p) {
  OceanMesh m;
  OceanGridParams q0 = p;
  const int coarse = p.rings && p.fineHalfM > 0 && p.fineHalfM + 4 * std::max(0.01, p.stepM) <= p.innerHalfM ? std::max(1, p.coarseLevels) : 0;      // 細方格外面包幾層，每層格距是裡面那層的兩倍
  q0.stepM = std::max(0.01, p.stepM) * double(1 << coarse);      // 外圈從最粗的那層接出去
  const std::vector<double> a = OceanAxis(q0);
  if (!p.rings) {
    const uint32_t c = uint32_t(a.size());
    m.nx = int(c);
    for (uint32_t j = 0; j < c; j++) for (uint32_t i = 0; i < c; i++) { m.pos.push_back(float(a[i] * kMToCm)); m.pos.push_back(float(a[j] * kMToCm)); m.pos.push_back(0.f); }   // i → X、j → Y
    for (uint32_t j = 0; j + 1 < c; j++) for (uint32_t i = 0; i + 1 < c; i++) {
      const uint32_t p00 = j * c + i, p10 = p00 + 1, p01 = p00 + c, p11 = p01 + 1;
      m.idx.insert(m.idx.end(), {p00, p11, p10, p00, p01, p11});
    }
    return m;
  }
  const double s = std::max(0.01, p.stepM);
  int half = std::max(1, int(std::ceil((coarse ? p.fineHalfM : p.innerHalfM) / s)));
  if (coarse) half += half % 2;
  int n = 2 * half;
  auto add = [&](double x, double y) { m.pos.push_back(float(x * kMToCm)); m.pos.push_back(float(y * kMToCm)); m.pos.push_back(0.f); return uint32_t(m.pos.size() / 3 - 1); };
  auto tri = [&](uint32_t i, uint32_t j, uint32_t k) { m.idx.insert(m.idx.end(), {i, j, k}); };
  // 中間方格：i → X、j → Y
  for (int j = 0; j <= n; j++) for (int i = 0; i <= n; i++) add((i - half) * s, (j - half) * s);
  std::vector<uint32_t> grid(m.pos.size() / 3);
  for (size_t q = 0; q < grid.size(); q++) grid[q] = uint32_t(q);
  auto id = [&](int i, int j) { return grid[size_t(j) * size_t(n + 1) + size_t(i)]; };
  for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) { tri(id(i, j), id(i + 1, j + 1), id(i + 1, j)); tri(id(i, j), id(i, j + 1), id(i + 1, j + 1)); }
  double h = half * s;
  for (int L = 1; L <= coarse; L++) {
    // 外層：兩倍粗的方格，頂點一樣落在世界上固定的位置；貼著裡面那層的那一排多接一個中點，沒有裂縫。最外層鋪到 innerHalfM，中間的層每層大一倍
    const double s2 = s * double(1 << L);
    int H = std::max(half / 2 + 2, int(std::ceil((L == coarse ? p.innerHalfM : std::min(p.innerHalfM, p.fineHalfM * double(1 << L))) / s2)));
    if (L < coarse) H += H % 2;
    const int N = 2 * H, lo = H - half / 2, hi = H + half / 2, nf = n;
    std::vector<uint32_t> g2(size_t(N + 1) * size_t(N + 1));
    for (int j = 0; j <= N; j++) for (int i = 0; i <= N; i++) {
      const bool in = i >= lo && i <= hi && j >= lo && j <= hi;
      g2[size_t(j) * size_t(N + 1) + size_t(i)] = in ? id((i - lo) * 2, (j - lo) * 2) : add((i - H) * s2, (j - H) * s2);
    }
    auto at = [&](int i, int j) { return g2[size_t(j) * size_t(N + 1) + size_t(i)]; };
    auto fine = [&](int i, int j) { return id(i, j); };      // 裡面那層的編號
    for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) {
      const bool ci = i >= lo && i < hi, cj = j >= lo && j < hi;
      if (ci && cj) continue;
      const uint32_t c[4] = {at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)};      // 繞向同上
      int e = -1; uint32_t mid = 0;      // 哪一邊貼著細方格：0＝左、1＝上（y 大）、2＝右、3＝下
      if (cj && i == hi) { e = 0; mid = fine(nf, (j - lo) * 2 + 1); }
      else if (ci && j + 1 == lo) { e = 1; mid = fine((i - lo) * 2 + 1, 0); }
      else if (cj && i + 1 == lo) { e = 2; mid = fine(0, (j - lo) * 2 + 1); }
      else if (ci && j == hi) { e = 3; mid = fine((i - lo) * 2 + 1, nf); }
      if (e < 0) { tri(c[0], c[2], c[3]); tri(c[0], c[1], c[2]); }
      else for (int q = 1; q < 4; q++) tri(mid, c[(e + q) % 4], c[(e + q + 1) % 4]);
    }
    grid.swap(g2); n = N; half = H; h = H * s2;
  }
  // 外圈：rim＝目前最外面那一圈的頂點（由 (−,−) 角開始，沿 −Y、+X、+Y、−X 四邊），每邊 side 格
  std::vector<uint32_t> rim;
  for (int i = 0; i < n; i++) rim.push_back(id(i, 0));
  for (int j = 0; j < n; j++) rim.push_back(id(n, j));
  for (int i = n; i > 0; i--) rim.push_back(id(i, n));
  for (int j = n; j > 0; j--) rim.push_back(id(0, j));
  int side = n;
  for (const double h2 : a) {
    if (h2 <= h) continue;
    // 沿邊的格子比往外的格子細一半以上就併成一半；每邊至少留 minSide 格（以前為了讓遠海彎得夠圓留 100；世界改平以後不需要）
    const bool halve = side % 2 == 0 && side >= 2 * std::max(1, p.minSide) && 4.0 * h / side <= 1.5 * (h2 - h);
    const int side2 = halve ? side / 2 : side;
    std::vector<uint32_t> next;
    next.reserve(size_t(side2) * 4);
    for (int e = 0; e < 4; e++) for (int i = 0; i < side2; i++) {
      const double u = -h2 + 2.0 * h2 * i / side2;
      next.push_back(e == 0 ? add(u, -h2) : e == 1 ? add(h2, u) : e == 2 ? add(-u, h2) : add(-h2, -u));
    }
    for (size_t i = 0; i < next.size(); i++) {
      const uint32_t o0 = next[i], o1 = next[(i + 1) % next.size()];
      if (halve) {
        const uint32_t r0 = rim[2 * i], r1 = rim[2 * i + 1], r2 = rim[(2 * i + 2) % rim.size()];
        tri(r0, r1, o0); tri(r1, o1, o0); tri(r1, r2, o1);
      } else {
        const uint32_t r0 = rim[i], r1 = rim[(i + 1) % rim.size()];
        tri(r0, r1, o1); tri(r0, o1, o0);
      }
    }
    rim.swap(next); side = side2; h = h2; m.rings++;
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

// ------------------------------------------------------------------ 新海面 OceanV2
const double kV2L[kV2Cascades] = {2399.0, 199.3, 16.73};
const double kV2Res[kV2Cascades] = {256, 256, 128};
const double kV2Loop[kV2Cascades] = {63.3905, 18.0268, 5.2060};
const double kV2SlopeVar[kV2Cascades] = {0.00322083, 0.0755632, 8.68693};
const double kV2JSig[kV2Cascades] = {0.0567524, 0.274888, 2.94736};
const double kV2LamHi[kV2Cascades] = {600.0, 50.0, 4.17};
const double kV2LamLo[kV2Cascades] = {50.0, 4.17, 0.70};

namespace {
double Smooth01(double x) { x = std::min(1.0, std::max(0.0, x)); return x * x * (3 - 2 * x); }
}
double V2BandWeight(int c, double k) {
  if (c < 0 || c >= kV2Cascades || !(k > 0)) return 0;
  const double lk = std::log(k);
  const double loEdge = std::log(kTwoPi / kV2LamHi[0]), hiEdge = std::log(kTwoPi / kV2LamLo[2]);
  const double x01 = std::log(kTwoPi / kV2LamLo[0]), x12 = std::log(kTwoPi / kV2LamLo[1]);
  const double up01 = Smooth01((lk - (x01 - kV2CrossHalfLn)) / (2 * kV2CrossHalfLn));
  const double up12 = Smooth01((lk - (x12 - kV2CrossHalfLn)) / (2 * kV2CrossHalfLn));
  const double env = Smooth01((lk - (loEdge - kV2EdgeHalfLn)) / (2 * kV2EdgeHalfLn)) * (1 - Smooth01((lk - (hiEdge - kV2EdgeHalfLn)) / (2 * kV2EdgeHalfLn)));
  const double w = c == 0 ? 1 - up01 : c == 1 ? up01 * (1 - up12) : up12;
  return w * env;
}
double JonswapPeak(double u10, double fetchM) {
  const double U = std::max(0.5, u10), F = std::max(1000.0, fetchM);
  const double wp = 22.0 * std::cbrt(kG * kG / (U * F));
  return std::max(wp, 0.855 * kG / U);      // 不比完全發展的海更長
}
double JonswapS(double w, double u10, double fetchM) {
  if (!(w > 0)) return 0;
  const double U = std::max(0.5, u10), F = std::max(1000.0, fetchM);
  const double alpha = std::max(0.0081, 0.076 * std::pow(U * U / (F * kG), 0.22));
  const double wp = JonswapPeak(U, F);
  const double sig = w <= wp ? 0.07 : 0.09;
  const double r = std::exp(-(w - wp) * (w - wp) / (2 * sig * sig * wp * wp));
  return alpha * kG * kG / std::pow(w, 5) * std::exp(-1.25 * std::pow(wp / w, 4)) * std::pow(3.3, r);
}
double MonahanCoverage(double u10) { return std::min(1.0, 3.84e-6 * std::pow(std::max(0.0, u10), 3.41)); }
double InvNormalCdf(double p) {
  // Acklam（2003）有理函數近似
  static const double a[] = {-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00};
  static const double b[] = {-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01};
  static const double c[] = {-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00};
  static const double d[] = {7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00};
  p = std::min(1 - 1e-12, std::max(1e-12, p));
  if (p < 0.02425) { const double q = std::sqrt(-2 * std::log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - 0.02425) { const double q = std::sqrt(-2 * std::log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const double q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
OceanV2State OceanV2Compute(const OceanV2Inputs& in) {
  OceanV2State st;
  st.u10 = std::max(0.5, in.cloudWind * kV2SurfaceWindK);
  const double F = std::max(1.0, in.fetchKm) * 1000.0;
  st.omegaPeak = JonswapPeak(st.u10, F);
  const double ws = std::sqrt(kG * kTwoPi / std::max(1.0, in.swellLambda));
  const double f = std::min(1.0, std::max(0.0, in.swellFrac));
  // ω 從 0.02 到 40 rad/s（波長 15 萬公里～4 公分）對數取 600 點；兩種頻譜各自正規化成 1，再依湧浪比例混合
  constexpr int N = 600;
  const double l0 = std::log(0.02), l1 = std::log(40.0), dl = (l1 - l0) / N;
  double iw = 0, is = 0, ew[kV2Cascades] = {0, 0, 0}, es[kV2Cascades] = {0, 0, 0};
  for (int i = 0; i < N; i++) {
    const double w = std::exp(l0 + (i + 0.5) * dl), dw = w * dl, k = w * w / kG;
    const double sw = JonswapS(w, st.u10, F) * dw;
    const double r = std::exp(-(w - ws) * (w - ws) / (2 * 0.07 * 0.07 * ws * ws));
    const double ss = std::pow(w, -5) * std::exp(-1.25 * std::pow(ws / w, 4)) * std::pow(7.0, r) * dw;
    iw += sw; is += ss;
    for (int c = 0; c < kV2Cascades; c++) { const double bw = V2BandWeight(c, k); ew[c] += sw * bw; es[c] += ss * bw; }
  }
  const double m0 = std::pow(std::max(0.0, in.hs) / 4.0, 2);
  double sum = 0, sj = 0;
  for (int c = 0; c < kV2Cascades; c++) {
    const double frac = (iw > 0 ? (1 - f) * ew[c] / iw : 0) + (is > 0 ? f * es[c] / is : 0);
    st.energy[c] = m0 * frac;
    st.gain[c] = std::sqrt(st.energy[c]);
    sum += frac;
    sj += st.energy[c] * kV2JSig[c] * kV2JSig[c];
  }
  st.lost = std::max(0.0, 1 - sum);
  // 短浪補強（Elfouhaily 等 1997：實際海面 1 m 以下的浪比 JONSWAP 的 ω⁻⁵ 尾巴多）：第 2 層的斜率變異數至少佔 Cox–Munk 總量的 kV2ShortSlopeShare。
  //   浪高幾乎不變（第 2 層只有幾公分），但近處看得到的細浪、陽光碎閃多一些
  {
    const double want = kV2ShortSlopeShare * CoxMunkSlopeVar(st.u10) / kV2SlopeVar[2];
    if (m0 > 0 && st.energy[2] < want) { st.boost2 = want - st.energy[2]; sj += st.boost2 * kV2JSig[2] * kV2JSig[2]; st.energy[2] = want; st.gain[2] = std::sqrt(want); }
  }
  const double sj0 = std::sqrt(sj);
  const double c = std::min(2.0, std::max(0.0, in.chop));
  st.chopEff = sj0 > 0 ? std::min(c, 1.3 / (3 * sj0)) : c;      // 3σ 的地方 J ≈ −0.3：浪峰偶爾翻一點點，不會整片打結
  st.jSigma = st.chopEff * sj0;
  st.coverage = std::min(0.3, MonahanCoverage(st.u10) * std::max(0.0, in.whitecapK));
  st.jThresh = st.coverage > 1e-7 ? 1 + st.jSigma * InvNormalCdf(st.coverage) : -1.0e3;      // 沒有白浪：門檻低到永遠不起泡
  return st;
}

// ---- 岸邊距離場
namespace {
/** 一維平方距離轉換（Felzenszwalb–Huttenlocher）：f（每格的平方距離或 INF）→ d */
void Edt1D(const double* f, int n, double* d, int* v, double* z) {
  int k = 0;
  v[0] = 0; z[0] = -1e300; z[1] = 1e300;
  for (int q = 1; q < n; q++) {
    double s = ((f[q] + double(q) * q) - (f[v[k]] + double(v[k]) * v[k])) / (2.0 * q - 2.0 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + double(q) * q) - (f[v[k]] + double(v[k]) * v[k])) / (2.0 * q - 2.0 * v[k]);
    }
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e300;
  }
  k = 0;
  for (int q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (double(q) - v[k]) * (double(q) - v[k]) + f[v[k]];
  }
}
/** 到最近的 target 格（mask＝1）的格數平方距離 */
std::vector<double> Edt2D(const std::vector<uint8_t>& mask, int n) {
  const double INF = 1e20;
  std::vector<double> g(size_t(n) * n), f(size_t(n) + 1), d(size_t(n) + 1), z(size_t(n) + 2);
  std::vector<int> v(size_t(n) + 1);
  for (size_t i = 0; i < g.size(); i++) g[i] = mask[i] ? 0 : INF;
  for (int i = 0; i < n; i++) {      // 沿 j（每一行 i 固定）
    for (int j = 0; j < n; j++) f[size_t(j)] = g[size_t(j) * n + i];
    Edt1D(f.data(), n, d.data(), v.data(), z.data());
    for (int j = 0; j < n; j++) g[size_t(j) * n + i] = d[size_t(j)];
  }
  for (int j = 0; j < n; j++) {      // 沿 i
    for (int i = 0; i < n; i++) f[size_t(i)] = g[size_t(j) * n + i];
    Edt1D(f.data(), n, d.data(), v.data(), z.data());
    for (int i = 0; i < n; i++) g[size_t(j) * n + i] = d[size_t(i)];
  }
  return g;
}
} // namespace

std::vector<float> SignedDistance(const std::vector<uint8_t>& land, int n, double cellM) {
  std::vector<float> out(size_t(n) * n, 1.0e6f);
  if (n <= 0 || land.size() != size_t(n) * n) return out;
  bool anyLand = false, anyWater = false;
  for (uint8_t b : land) { if (b) anyLand = true; else anyWater = true; }
  if (!anyLand) return out;
  std::vector<uint8_t> water(land.size());
  for (size_t i = 0; i < land.size(); i++) water[i] = land[i] ? 0 : 1;
  const std::vector<double> toLand = Edt2D(land, n);
  const std::vector<double> toWater = anyWater ? Edt2D(water, n) : std::vector<double>(land.size(), 1e12);
  for (size_t i = 0; i < out.size(); i++)
    out[i] = land[i] ? -float((std::sqrt(toWater[i]) - 0.5) * cellM) : float((std::sqrt(toLand[i]) - 0.5) * cellM);
  return out;
}

double ShoreSizeM(const IslandInfo& I, const ShoreParams& p) {
  const double halfM = I.r * kIslandExtent + std::max(0.0, p.marginM);
  return 2 * (p.snap ? std::ceil(halfM / kShoreSnapM) * kShoreSnapM : halfM);
}

ShoreField BuildShoreField(const Heightfield& hf, int island, int onlyIsland, const ShoreParams& p, double offX, double offY) {
  ShoreField S;
  const auto& L = hf.List();
  if (!hf.Loaded() || island < 0 || size_t(island) >= L.size() || p.res < 8) return S;
  const IslandInfo& I = L[size_t(island)];
  const int n = p.res;
  const double halfM = 0.5 * ShoreSizeM(I, p);
  S.n = n; S.sizeCm = 2 * halfM * kMToCm;
  S.x0Cm = -I.z * kMToCm - halfM * kMToCm + offX;      // 網頁 (x, z) → UE (X＝−z, Y＝x)
  S.y0Cm = I.x * kMToCm - halfM * kMToCm + offY;
  if (p.snap) { const double q = kShoreSnapM * kMToCm; S.x0Cm = std::round(S.x0Cm / q) * q; S.y0Cm = std::round(S.y0Cm / q) * q; }
  const double cellM = 2 * halfM / n;
  std::vector<uint8_t> land(size_t(n) * n);
  std::vector<uint8_t> own;      // 自己的陸地（圓只包這些）
  std::vector<float> depth(size_t(n) * n);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      const double X = S.CellX(i) - offX, Y = S.CellY(j) - offY;
      const double h = Heightfield::VisualHeight(hf.SignedHeight(Y / kMToCm, -X / kMToCm, p.all ? -1 : onlyIsland));
      if (p.all) { if (own.empty()) own.resize(size_t(n) * n); own[size_t(j) * n + i] = Heightfield::VisualHeight(hf.SignedHeight(Y / kMToCm, -X / kMToCm, onlyIsland)) > 0 ? 1 : 0; }
      land[size_t(j) * n + i] = h > 0 ? 1 : 0;
      depth[size_t(j) * n + i] = float(-h);      // 海＝水深、陸＝負的高度（海面的島倒影要用）；著色器的水深取 max(0)
    }
  {
    const std::vector<uint8_t>& mine = p.all ? own : land;
    int a0 = n, a1 = -1, b0 = n, b1 = -1;
    for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) if (mine[size_t(j) * n + i]) { a0 = std::min(a0, i); a1 = std::max(a1, i); b0 = std::min(b0, j); b1 = std::max(b1, j); S.discH = std::max(S.discH, -double(depth[size_t(j) * n + i])); }
    if (a1 >= 0) {
      S.discX = 0.5 * (S.CellX(a0) + S.CellX(a1)) / kMToCm; S.discY = 0.5 * (S.CellY(b0) + S.CellY(b1)) / kMToCm;
      for (int j = b0; j <= b1; j++) for (int i = a0; i <= a1; i++) if (mine[size_t(j) * n + i]) S.discR = std::max(S.discR, std::hypot(S.CellX(i) / kMToCm - S.discX, S.CellY(j) / kMToCm - S.discY));
      S.discR += 2 * cellM;
      if (p.snap) { S.discX = std::round(S.discX / kShoreSnapM) * kShoreSnapM; S.discY = std::round(S.discY / kShoreSnapM) * kShoreSnapM; S.discR = std::ceil(S.discR / kShoreSnapM + 1) * kShoreSnapM; }
    }
  }
  const std::vector<float> sd = SignedDistance(land, n, cellM);
  // 離岸方向：距離的中央差分，再做兩次 3×3 平均（格點距離在岸線附近有折角，直接用會一格一格地轉向）
  std::vector<double> gx(size_t(n) * n), gy(size_t(n) * n);
  auto at = [&](int a, int b) { a = std::min(n - 1, std::max(0, a)); b = std::min(n - 1, std::max(0, b)); return double(sd[size_t(b) * n + a]); };
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) { gx[size_t(j) * n + i] = at(i + 1, j) - at(i - 1, j); gy[size_t(j) * n + i] = at(i, j + 1) - at(i, j - 1); }
  for (int pass = 0; pass < 2; pass++) {
    std::vector<double> ax(gx.size()), ay(gy.size());
    for (int j = 0; j < n; j++)
      for (int i = 0; i < n; i++) {
        double sx = 0, sy = 0;
        for (int b = -1; b <= 1; b++) for (int a = -1; a <= 1; a++) {
          const int ii = std::min(n - 1, std::max(0, i + a)), jj = std::min(n - 1, std::max(0, j + b));
          sx += gx[size_t(jj) * n + ii]; sy += gy[size_t(jj) * n + ii];
        }
        ax[size_t(j) * n + i] = sx; ay[size_t(j) * n + i] = sy;
      }
    gx.swap(ax); gy.swap(ay);
  }
  S.rgba.assign(size_t(n) * n * 4, 0.f);
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      const size_t q = size_t(j) * n + i;
      double ux = gx[q], uy = gy[q];
      const double gl = std::sqrt(ux * ux + uy * uy);
      if (gl > 1e-9) { ux /= gl; uy /= gl; } else { ux = 1; uy = 0; }
      float* o = &S.rgba[q * 4];
      o[0] = sd[q]; o[1] = depth[q]; o[2] = float(ux); o[3] = float(uy);
    }
  return S;
}

int IsleTileN(int slot, int N, double sizeM, double cellM, int step) {
  if (slot <= 0) return N;
  return std::min(N, std::max(N / 2, int(std::ceil(sizeM / cellM / step)) * step));
}

IslePack PackIsles(const std::vector<int>& sizes, int step, int maxDim) {
  IslePack best; const int count = int(sizes.size());
  if (count == 0) return best;
  std::vector<int> ord; for (int k = 1; k < count; k++) ord.push_back(k);
  std::stable_sort(ord.begin(), ord.end(), [&](int a, int b) { return sizes[size_t(a)] > sizes[size_t(b)]; });
  ord.insert(ord.begin(), 0);
  int widest = 0; for (int s : sizes) widest = std::max(widest, s);
  for (int w = widest; w <= std::min(maxDim, widest * 3); w += step) {
    IslePack P; P.w = w; P.t.resize(size_t(count)); std::vector<int> top(size_t(w / step), 0);      // 每一直條已經放到多低
    for (int k : ord) {
      const int n = sizes[size_t(k)], c = (n + step - 1) / step; int by = 1 << 30, bx = 0;
      for (int x = 0; x + c <= int(top.size()); x++) { int y = 0; for (int i = 0; i < c; i++) y = std::max(y, top[size_t(x + i)]); if (y < by) { by = y; bx = x; } }
      for (int i = 0; i < c; i++) top[size_t(bx + i)] = by + n;
      P.t[size_t(k)] = AtlasTile{bx * step, by, n}; P.h = std::max(P.h, by + n);
    }
    if (P.h <= maxDim && (best.w == 0 || int64_t(P.w) * P.h < int64_t(best.w) * best.h)) best = P;
  }
  return best;
}

ShoreAtlas PackShore(const std::vector<ShoreField>& fields, int tabN) {
  ShoreAtlas A; const int count = int(fields.size());
  if (count == 0 || fields[0].n <= 0) return A;
  std::vector<int> dim, tz;
  for (int k = 0; k < count; k++) { dim.push_back(fields[size_t(k)].n); tz.push_back(IsleTileN(k, tabN, IsleTabSizeM(fields[size_t(k)].discR), kIsleTabCellM, 8)); }
  const IslePack P = PackIsles(dim, 8); A.tab = PackIsles(tz, 8, 2048); const int rows = P.h;
  A.w = P.w; A.h = count > 1 ? rows + kShoreTable : rows; A.rgba.assign(size_t(A.w) * A.h * 4, 0.f);
  auto put = [&](int x, int y, double r, double g, double b, double a) { float* o = &A.rgba[(size_t(y) * A.w + x) * 4]; o[0] = float(r); o[1] = float(g); o[2] = float(b); o[3] = float(a); };
  for (int k = 0; k < count; k++) {
    const ShoreField& f = fields[size_t(k)]; const AtlasTile t = P.t[size_t(k)], u = A.tab.t[size_t(k)];
    for (int j = 0; j < f.n; j++) std::copy(f.rgba.begin() + size_t(j) * f.n * 4, f.rgba.begin() + size_t(j + 1) * f.n * 4, A.rgba.begin() + (size_t(t.y + j) * A.w + t.x) * 4);
    if (count == 1) return A;
    const double s = kShoreSnapM * kMToCm;
    put(kShoreTable + k * 4, rows, f.x0Cm / s, f.y0Cm / s, f.sizeCm / s, 1);
    put(kShoreTable + k * 4 + 1, rows, f.discX, f.discY, f.discR, f.discH);
    put(kShoreTable + k * 4 + 2, rows, t.x, t.y, t.n, 0);
    put(kShoreTable + k * 4 + 3, rows, u.x, u.y, u.n, 0);
  }
  for (int j = 0; j < kShoreTable; j++) for (int i = 0; i < kShoreTable; i++) {
    const double lx = (i - kShoreTable / 2) * kShoreOwnerM, ly = (j - kShoreTable / 2) * kShoreOwnerM; int own = 0; double best = 1e12;
    for (int k = 0; k < count; k++) {
      const ShoreField& f = fields[size_t(k)]; const double x0 = f.x0Cm / kMToCm, y0 = f.y0Cm / kMToCm, sz = f.sizeCm / kMToCm;
      if (lx + kShoreOwnerM <= x0 || ly + kShoreOwnerM <= y0 || lx >= x0 + sz || ly >= y0 + sz) continue;
      // 比誰的岸近（格子中心出了這張圖，就用圖邊上那一點加上出去多遠）
      const double cx = lx + kShoreOwnerM / 2, cy = ly + kShoreOwnerM / 2, qx = std::min(std::max(cx, x0), x0 + sz), qy = std::min(std::max(cy, y0), y0 + sz);
      const int a = std::min(f.n - 1, int((qx - x0) / sz * f.n)), b = std::min(f.n - 1, int((qy - y0) / sz * f.n));
      const double d = double(f.rgba[(size_t(b) * f.n + a) * 4]) + std::hypot(cx - qx, cy - qy) + 0.01 * std::hypot(cx - f.discX, cy - f.discY)      // 一樣近時選島心近的
        + (lx < x0 || ly < y0 || lx + kShoreOwnerM > x0 + sz || ly + kShoreOwnerM > y0 + sz ? 1e5 : 0);      // 沒整格在圖裡的排後面
      if (d < best) { best = d; own = k + 1; }
    }
    put(i, rows + j, own, 0, 0, 0);
  }
  return A;
}

void BuildIsleTabDir(const ShoreField& sf, int a, float* out, int n) {
  const int sn = sf.n;
  std::fill(out, out + size_t(n) * n * 3, 0.f);
  if (sn < 2 || sf.discR <= 0) return;
  const double size = IsleTabSizeM(sf.discR), ang = 6.283185307179586 * (a + 0.5) / kIsleTabA, dx = std::cos(ang), dy = std::sin(ang), cell = sf.sizeCm / kMToCm / sn;
  const double x0 = sf.x0Cm / kMToCm, y0 = sf.y0Cm / kMToCm;
  for (int j = 0; j < n; j++)
    for (int i = 0; i < n; i++) {
      const double x = sf.discX + ((i + 0.5) / n - 0.5) * size, y = sf.discY + ((j + 0.5) / n - 0.5) * size, cx = sf.discX - x, cy = sf.discY - y, al = cx * dx + cy * dy, pe = cx * dy - cy * dx;
      double hh = sf.discR * sf.discR - pe * pe;
      if (hh <= 0) continue;
      const int ci = int((x - x0) / cell), cj = int((y - y0) / cell);
      if (ci >= 0 && cj >= 0 && ci < sn && cj < sn && sf.rgba[(size_t(cj) * sn + ci) * 4] < -2 * size / n) continue;      // 島裡面：海面上的點不會查到（岸邊兩格還是要，內插用）
      hh = std::sqrt(hh);
      double best = 0, tb = 0, ts = 0;
      for (double t = std::max(al - hh, 60.0); t < al + hh && sf.discH > best * t;) {      // 60 m 起：表的一格本來就有 190 m；後面就算是最高峰也擋不過現在的稜線就停
        const double u = (x + dx * t - x0) / cell - 0.5, v = (y + dy * t - y0) / cell - 0.5, step = std::max(cell, 0.008 * t);
        if (u < 0 || v < 0 || u >= sn - 1 || v >= sn - 1) { t += step; continue; }
        const int iu = int(u), iv = int(v); const double fu = u - iu, fv = v - iv;
        const float* q = &sf.rgba[(size_t(iv) * sn + iu) * 4]; const float* r = q + size_t(sn) * 4;
        if (q[0] > 0) { t += std::max(step, q[0] - 1.5 * cell); continue; }      // 海上：離岸多遠就跳多遠
        const double h = -((q[1] * (1 - fu) + q[5] * fu) * (1 - fv) + (r[1] * (1 - fu) + r[5] * fu) * fv);
        if (ts == 0) ts = t;
        if (h > best * t) { best = h / t; tb = t; }
        t += step;
      }
      float* o = out + (size_t(j) * n + i) * 3;
      o[0] = float(best); o[1] = float(best * tb); o[2] = float(best * ts);      // 距離先乘上正切：和看不到島的格（0）內插時，除回去才不會變短
    }
}

} // namespace ground
} // namespace azr
