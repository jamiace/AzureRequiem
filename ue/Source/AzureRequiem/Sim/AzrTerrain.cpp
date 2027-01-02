// src/world/terrain.ts（第一、二關）與 nukeCrater.ts 的逐行移植（見 AzrTerrain.h）
//   取樣公式、運算順序照網頁版：高度圖存成 float32（Float32Array），內插用 double
#include "AzrTerrain.h"
#include "AzrM3Geo.h"
#include "AzrSimData.h"
#include "AzrSimMath.h"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <map>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>

namespace azr {
namespace sim {

namespace {
struct TerrainState {
  MapId map = "D01";
  std::vector<Island> islands;
  const std::vector<IslandHM>* hm = nullptr;
  std::map<MapId, std::vector<uint8_t>> bins;
  std::vector<std::vector<float>> HM;      // 解碼後的高度（空 = 還沒解碼）
  bool hmReady = false;
  std::map<std::string, std::vector<std::vector<float>>> contourCache;
  std::map<int, std::vector<float>> coastCache;
  TerrainFlags flags;
  TerrainExtra extra;
  std::vector<NukeScar> scars;
};
std::vector<Island> islandsD01() {
  const auto& H = ISLAND_HM();
  return {
    {-6000, -4000, 9500, H[0].peak, 11},     // El Hierro
    {15000, 9000, 6200, H[1].peak, 23},      // Faial
    {-21000, 15000, 7200, H[2].peak, 37},    // La Gomera
    {9000, -20000, 8200, H[3].peak, 41},     // Fogo
    {-25000, -19000, 5600, H[4].peak, 53},   // Santorini
    {28000, -6000, 5200, H[5].peak, 67},     // Tristan da Cunha
    {3000, 27000, 4600, H[6].peak, 79},      // Nevis
  };
}
TerrainState& T() {
  static TerrainState s = [] { TerrainState t; t.hm = &ISLAND_HM(); t.islands = islandsD01(); return t; }();
  return s;
}
const std::vector<IslandHM>& hmFor(const MapId& id) { static const std::vector<IslandHM> none; return id == "D02" ? ISLAND_HM_D02() : id == "D03" ? none : ISLAND_HM(); }

const std::vector<std::vector<float>>& heightmaps() {
  TerrainState& s = T();
  if (s.hmReady) return s.HM;
  const auto it = s.bins.find(s.map);
  const size_t need = TerrainBinBytesNeeded(s.map);
  if (it == s.bins.end() || it->second.size() < need)
    throw std::runtime_error("地形資料檔沒有載入或太小（" + s.map + "：需要 " + std::to_string(need) + " 位元組）；先呼叫 TerrainLoadBinFile");
  const std::vector<uint8_t>& raw = it->second;
  s.HM.clear();
  for (const IslandHM& m : *s.hm) {
    const size_t n = size_t(m.n) * size_t(m.n);
    std::vector<float> f(n);
    for (size_t i = 0; i < n; i++) {
      const size_t o = (size_t(m.off) + i) * 2;
      const unsigned u = unsigned(raw[o]) | (unsigned(raw[o + 1]) << 8);      // Uint16Array（小端序）
      f[i] = float(double(u) * 0.1 + m.z0);
    }
    s.HM.push_back(std::move(f));
  }
  s.hmReady = true;
  return s.HM;
}

/** 第 i 座島、相對島中心 (dx, dz) 的高度：雙線性內插 */
double sampleIsland(int i, double dx, double dz) {
  TerrainState& s = T();
  if (i < 0 || size_t(i) >= s.hm->size()) return SEA_FLOOR;
  const IslandHM& m = (*s.hm)[size_t(i)];
  const int n = m.n; const double B = m.b;
  const double fx = (dx + B) / (2 * B) * (n - 1), fz = (dz + B) / (2 * B) * (n - 1);
  if (fx < 0 || fz < 0 || fx >= n - 1 || fz >= n - 1) return SEA_FLOOR;
  const int ix = toInt32(fx), iz = toInt32(fz);
  const double tx = fx - ix, tz = fz - iz;
  const float* d = heightmaps()[size_t(i)].data();
  const size_t o = size_t(iz) * size_t(n) + size_t(ix);
  const double a = d[o], b = d[o + 1], c = d[o + size_t(n)], e = d[o + size_t(n) + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + e) * tx * tz;
}

/** 封閉折線的 Douglas–Peucker 簡化（容許誤差 tol 公尺） */
std::vector<float> simplifyLoop(const std::vector<double>& p, double tol) {
  const size_t n = p.size() / 2;
  if (n < 8) return std::vector<float>(p.begin(), p.end());
  std::vector<uint8_t> keep(n, 0); keep[0] = 1; keep[n >> 1] = 1;
  const double t2 = tol * tol;
  auto dp = [&](size_t a, size_t b) {
    std::vector<size_t> stack = {a, b};
    while (!stack.empty()) {
      const size_t j = stack.back(); stack.pop_back();
      const size_t i = stack.back(); stack.pop_back();
      if (j < i + 2) continue;
      const double ax = p[i * 2], az = p[i * 2 + 1], bx = p[(j % n) * 2], bz = p[(j % n) * 2 + 1], dx = bx - ax, dz = bz - az;
      double L2 = dx * dx + dz * dz; if (L2 == 0 || L2 != L2) L2 = 1;      // || 1
      long best = -1; double bd = t2;
      for (size_t k = i + 1; k < j; k++) {
        const double px = p[k * 2] - ax, pz = p[k * 2 + 1] - az, cr = px * dz - pz * dx, dd = (cr * cr) / L2;
        if (dd > bd) { bd = dd; best = long(k); }
      }
      if (best >= 0) { keep[size_t(best)] = 1; stack.push_back(i); stack.push_back(size_t(best)); stack.push_back(size_t(best)); stack.push_back(j); }
    }
  };
  dp(0, n >> 1); dp(n >> 1, n);
  std::vector<float> out;
  for (size_t k = 0; k < n; k++) if (keep[k]) { out.push_back(float(p[k * 2])); out.push_back(float(p[k * 2 + 1])); }
  return out;
}

/** 高度格子上的等高線（marching squares），見網頁版 gridContours */
std::vector<std::vector<float>> gridContours(int W, int H, const std::function<double(int, int)>& get, double x0, double z0, double cell, double level, double tol, double minArea) {
  std::vector<float> g(size_t(W) * size_t(H), float(level - 1));
  for (int iz = 1; iz < H - 1; iz++) for (int ix = 1; ix < W - 1; ix++) g[size_t(iz) * size_t(W) + size_t(ix)] = float(get(ix - 1, iz - 1));
  auto pt = [&](long e, std::vector<double>& out) {
    const long c = e >> 1, ix = c % W, iz = c / W; const double a = g[size_t(c)];
    if (e & 1) { const double b = g[size_t(c + W)], t = (level - a) / (b - a); out.push_back(x0 + ix * cell); out.push_back(z0 + (iz + t) * cell); }
    else { const double b = g[size_t(c + 1)], t = (level - a) / (b - a); out.push_back(x0 + (ix + t) * cell); out.push_back(z0 + iz * cell); }
  };
  // Map<邊, 下一條邊>（保留插入順序，迭代順序同 JS 的 Map）
  std::unordered_map<long, long> next; std::vector<long> order;
  auto seg = [&](long p, long q) { auto it = next.find(p); if (it == next.end()) { next.emplace(p, q); order.push_back(p); } else it->second = q; };
  for (int iz = 0; iz < H - 1; iz++) for (int ix = 0; ix < W - 1; ix++) {
    const long o = long(iz) * W + ix;
    const int a = g[size_t(o)] > level ? 1 : 0, b = g[size_t(o + 1)] > level ? 2 : 0, c2 = g[size_t(o + W + 1)] > level ? 4 : 0, e = g[size_t(o + W)] > level ? 8 : 0;
    const int idx = a | b | c2 | e; if (idx == 0 || idx == 15) continue;
    const long Tt = o * 2, Rr = (o + 1) * 2 + 1, Bb = (o + W) * 2, Ll = o * 2 + 1;
    switch (idx) {
      case 1: seg(Ll, Tt); break; case 2: seg(Tt, Rr); break; case 3: seg(Ll, Rr); break;
      case 4: seg(Rr, Bb); break; case 6: seg(Tt, Bb); break; case 7: seg(Ll, Bb); break;
      case 8: seg(Bb, Ll); break; case 9: seg(Bb, Tt); break; case 11: seg(Bb, Rr); break;
      case 12: seg(Rr, Ll); break; case 13: seg(Rr, Tt); break; case 14: seg(Tt, Ll); break;
      case 5: { const bool ctr = (double(g[size_t(o)]) + g[size_t(o + 1)] + g[size_t(o + W)] + g[size_t(o + W + 1)]) / 4 > level; if (ctr) { seg(Ll, Bb); seg(Rr, Tt); } else { seg(Ll, Tt); seg(Rr, Bb); } break; }
      case 10: { const bool ctr = (double(g[size_t(o)]) + g[size_t(o + 1)] + g[size_t(o + W)] + g[size_t(o + W + 1)]) / 4 > level; if (ctr) { seg(Tt, Ll); seg(Bb, Rr); } else { seg(Tt, Rr); seg(Bb, Ll); } break; }
      default: break;
    }
  }
  std::vector<std::vector<float>> loops;
  std::unordered_set<long> used;
  for (long start : order) {
    if (used.count(start)) continue;
    std::vector<double> pts; long e = start; long guard = 0;
    while (!used.count(e) && guard++ < 10000000) { used.insert(e); pt(e, pts); auto it = next.find(e); if (it == next.end()) break; e = it->second; }
    if (pts.size() < 8) continue;
    double area = 0; for (size_t k = 0, n2 = pts.size(); k < n2; k += 2) { const size_t k2 = (k + 2) % n2; area += pts[k] * pts[k2 + 1] - pts[k2] * pts[k + 1]; }
    if (std::fabs(area) * 0.5 < minArea) continue;
    loops.push_back(simplifyLoop(pts, tol));
  }
  return loops;
}
} // namespace

// ------------------------------------------------------------------ 地圖
ArenaLimits arenaLimits(bool wide) {
  if (!wide) return {ARENA_HALF, ARENA_HARD};
  double half = T().map == "D03" ? 194400 : ARENA_HALF;      // 第三關地圖預覽：整張地圖
  for (const Island& isl : T().islands) half = std::max({half, std::fabs(isl.x) + isl.r * ISLAND_EXTENT, std::fabs(isl.z) + isl.r * ISLAND_EXTENT});
  return {half, half + 10000};
}
std::vector<Island>& ISLANDS() { return T().islands; }
const MapId& terrainMap() { return T().map; }
void setTerrainMap(const MapId& id) {
  TerrainState& s = T();
  if (id != "D01" && id != "D02" && id != "D03") throw std::invalid_argument("沒有這張地圖：" + id);
  if (id == s.map) return;
  s.map = id; s.hmReady = false; s.HM.clear(); s.coastCache.clear(); s.contourCache.clear();
  s.islands.clear();
  if (id == "D02") { s.hm = &ISLAND_HM_D02(); for (const IslandHM& m : ISLAND_HM_D02()) s.islands.push_back({m.x, m.z, m.r, m.peak, m.seed}); }
  else if (id == "D03") { static const std::vector<IslandHM> none; s.hm = &none; }      // 高度由 TERRAIN().height 給
  else { s.hm = &ISLAND_HM(); s.islands = islandsD01(); }
}
size_t TerrainBinBytesNeeded(const MapId& mapId) {
  size_t mx = 0;
  for (const IslandHM& m : hmFor(mapId)) mx = std::max(mx, (size_t(m.off) + size_t(m.n) * size_t(m.n)) * 2);
  return mx;
}
void TerrainSetBin(const MapId& mapId, std::vector<uint8_t> bytes) {
  TerrainState& s = T();
  s.bins[mapId] = std::move(bytes);
  if (mapId == s.map) { s.hmReady = false; s.HM.clear(); s.coastCache.clear(); s.contourCache.clear(); }
}
bool TerrainLoadBinFile(const MapId& mapId, const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f) return false;
  std::vector<uint8_t> b((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
  if (b.size() < TerrainBinBytesNeeded(mapId)) return false;
  TerrainSetBin(mapId, std::move(b));
  return true;
}

// ------------------------------------------------------------------ 高度
HeightGrid islandHeightGrid(int i) {
  TerrainState& s = T();
  if (i < 0 || size_t(i) >= s.hm->size()) return {nullptr, 0, 0};
  const IslandHM& m = (*s.hm)[size_t(i)];
  return {heightmaps()[size_t(i)].data(), m.n, m.b};
}
double islandHeight(const Island& isl, double x, double z) {
  const auto& L = T().islands; int i = -1;
  for (size_t k = 0; k < L.size(); k++) if (&L[k] == &isl) { i = int(k); break; }
  if (i < 0) for (size_t k = 0; k < L.size(); k++) if (L[k].seed == isl.seed && L[k].x == isl.x && L[k].z == isl.z) { i = int(k); break; }      // 複本也認得（indexOf 比的是同一個物件）
  return i < 0 ? 0 : std::max(0.0, sampleIsland(i, x - isl.x, z - isl.z));
}
double visualHeight(double h) {
  if (h < 0) return std::max(-120.0, 1.5 + h * 1.6);
  const double t = std::min(1.0, h / 8), s = t * t * (3 - 2 * t);
  return h + 1.5 + 12.5 * s;
}
double terrainHeightSigned(double x, double z) {
  double h = SEA_FLOOR;
  const auto& L = T().islands;
  for (size_t i = 0; i < L.size(); i++) {
    const Island& isl = L[i];
    const double dx = x - isl.x, dz = z - isl.z, B = isl.r * ISLAND_EXTENT;
    if (dx > -B && dx < B && dz > -B && dz < B) { const double v = sampleIsland(int(i), dx, dz); if (v > h) h = v; }
  }
  return h;
}
TerrainFlags& TERRAIN() { return T().flags; }
TerrainExtra& TERRAIN_EXTRA() { return T().extra; }
/** 地形本身的高度（海面 = 0）：有掛畫面那份就用它 */
static double landHeight(double x, double z) {
  const auto& f = T().flags.height;
  return std::max(0.0, f ? f(x, z) : visualHeight(terrainHeightSigned(x, z)));
}
double terrainHeight(double x, double z) {
  if (T().flags.flat) return 0;
  const double g = landHeight(x, z) + craterDy(x, z);
  return T().extra.fn ? std::max(g, T().extra.fn(x, z)) : g;
}
double staticTopHeight(double x, double z) {
  if (T().flags.flat) return 0;
  const double g = landHeight(x, z) + craterDy(x, z);
  return T().extra.fnStatic ? std::max(g, T().extra.fnStatic(x, z)) : g;
}
double terrainHeightAt(double x, double y, double z) {
  if (T().flags.flat) return 0;
  const double g = landHeight(x, z) + craterDy(x, z);
  if (g > 60 && T().map == "D03") if (const auto t = tunnelTop(x, y, z, g)) return *t;
  const auto& f3 = T().extra.fn3;
  return f3 ? std::max(g, f3(x, y, z)) : T().extra.fn ? std::max(g, T().extra.fn(x, z)) : g;
}
double groundHeight(double x, double z) { return T().flags.flat ? 0 : landHeight(x, z) + craterDy(x, z); }
double surfaceBelow(double x, double y, double z) {
  const double top = terrainHeightAt(x, y, z);
  return y >= top - 4 ? top : groundHeight(x, z);
}
bool lineOfSight(double ax, double ay, double az, double bx, double by, double bz) {
  const double d = hypot3(bx - ax, by - ay, bz - az);
  const int n = int(std::max(4.0, std::min(18.0, jsRound(d / 350))));
  for (int i = 1; i < n; i++) {
    const double t = double(i) / n, y = ay + (by - ay) * t;
    if (y > 3200) continue;
    if (terrainHeight(ax + (bx - ax) * t, az + (bz - az) * t) > y) return false;
  }
  return true;
}
bool groundDanger(const XYZ& p, const XYZ& v) {
  if (T().map == "D03") if (const auto tn = tunnelAt(p.x, p.z, true, 0, 2.5); tn && !tn->open && p.y < tn->ceil + 3) {
    // 隧道裡：沿著這一管看 1 秒內會不會掉到路面
    for (double t = 0.25; t <= 1.001; t += 0.25) {
      const double x = p.x + v.x * t, z = p.z + v.z * t, y = p.y + v.y * t; const auto q = tunnelOnBore(x, z, tn->bore);
      if (q && q->out <= 0) { if (y < q->deck + 1.5) return true; } else if (y - terrainHeightAt(x, y, z) < 1.5) return true;
    }
    return false;
  }
  if (p.y - terrainHeightAt(p.x, p.y, p.z) < COMMON().pullUpAlt) return true;
  const double clr = 4;
  for (double t = 0.25; t <= 2.001; t += 0.25) { const double y = p.y + v.y * t; if (y - terrainHeightAt(p.x + v.x * t, y, p.z + v.z * t) < clr) return true; }
  return false;
}

// ------------------------------------------------------------------ 輪廓
std::vector<std::vector<float>> islandContours(int i, double level, int step, double tol, double minArea) {
  TerrainState& s = T();
  const std::string key = s.map + ":" + std::to_string(i) + ":" + json::numberToString(level) + ":" + std::to_string(step);
  auto hit = s.contourCache.find(key); if (hit != s.contourCache.end()) return hit->second;
  if (i < 0 || size_t(i) >= s.hm->size() || size_t(i) >= s.islands.size()) return {};
  const IslandHM& m = (*s.hm)[size_t(i)]; const Island isl = s.islands[size_t(i)];
  const float* d = heightmaps()[size_t(i)].data(); const int N = m.n;
  const int W = int(std::floor(double(N - 1) / step)) + 3;
  const double cell = (2 * m.b) / (N - 1) * step;
  auto loops = gridContours(W, W, [&](int ix, int iz) { return double(d[size_t(std::min(N - 1, iz * step)) * size_t(N) + size_t(std::min(N - 1, ix * step))]); },
    isl.x - m.b - cell, isl.z - m.b - cell, cell, level, tol, minArea);
  s.contourCache[key] = loops;
  return loops;
}
double radarContourLevel(const Island& isl) { return jsRound(isl.h * 0.45); }
std::vector<std::vector<float>> shownContours(const Island& isl, double level, int cells, double tol, double minArea) {
  const double b = isl.r * ISLAND_EXTENT, cell = 2 * b / cells; const int W = cells + 3;
  // 取樣的方框會伸到隔壁的島：那些點歸隔壁，這裡當作海，不然方框邊緣會多出直線
  const auto near = [](const Island& i, double x, double z) { return ((x - i.x) * (x - i.x) + (z - i.z) * (z - i.z)) / (i.r * i.r); };
  const auto mine = [&](double x, double z) { const double d = near(isl, x, z); for (const Island& i : ISLANDS()) if (&i != &isl && near(i, x, z) < d) return false; return true; };
  return gridContours(W, W, [&](int ix, int iz) { const double x = isl.x - b + ix * cell, z = isl.z - b + iz * cell; return mine(x, z) ? terrainHeight(x, z) : 0.0; }, isl.x - b - cell, isl.z - b - cell, cell, level, tol, minArea);
}
void warmIslandContours() {
  auto& L = T().islands;
  for (size_t i = 0; i < L.size(); i++) { islandContours(int(i), 0); islandContours(int(i), radarContourLevel(L[i])); }
}
const std::vector<float>& islandCoast(const Island& isl) {
  TerrainState& s = T();
  auto it = s.coastCache.find(isl.seed); if (it != s.coastCache.end()) return it->second;
  const int N = 72; std::vector<float> c(size_t(N) * 2);
  double cx = 0, cz = 0; int cn = 0; const double B = isl.r * ISLAND_EXTENT;
  for (double a = -B; a <= B; a += B / 14) for (double b = -B; b <= B; b += B / 14) if (islandHeight(isl, isl.x + a, isl.z + b) > 0) { cx += a; cz += b; cn++; }
  cx = isl.x + (cn ? cx / cn : 0); cz = isl.z + (cn ? cz / cn : 0);
  for (int i = 0; i < N; i++) {
    const double a = (double(i) / N) * kPi * 2, ca = jsm::cos(a), sa = jsm::sin(a);
    double r = B * 1.6;
    for (; r > 60; r -= 120) if (islandHeight(isl, cx + ca * r, cz + sa * r) > 0) break;
    c[size_t(i) * 2] = float(cx + ca * (r + 60)); c[size_t(i) * 2 + 1] = float(cz + sa * (r + 60));
  }
  return s.coastCache[isl.seed] = c;
}

// ------------------------------------------------------------------ nukeCrater.ts
const NukeCraterParams& NUKE_CRATER() { static const NukeCraterParams p; return p; }
std::vector<NukeScar>& NUKE_SCARS() { return T().scars; }
void addNukeScar(double x, double z, double agl, double t) {
  if (agl > 8000) return;
  const NukeCraterParams& C = NUKE_CRATER();
  const double k = std::max(0.0, std::min(1.0, (C.maxAgl - agl) / (C.maxAgl - 300)));
  auto& S = T().scars;
  S.insert(S.begin(), NukeScar{x, z, C.rc, C.depth * k, t});
  if (S.size() > 2) S.resize(2);
}
void resetNukeScars() { T().scars.clear(); }
namespace {
double craterH1(double dx, double dz, double rc, double D) {
  if (D <= 0) return 0;
  const double r = hypot2(dx, dz); if (r > rc * 3.2) return 0;
  const double a = jsm::atan2(dz, dx);
  const double rn = rc * (1 + 0.05 * jsm::sin(3 * a + 1.3) + 0.035 * jsm::sin(7 * a + 0.4) + 0.02 * jsm::sin(13 * a + 2.1));
  const double q = r / rn;
  double h = q < 1 ? -D * (1 - q * q) : 0;
  h += 0.28 * D * jsm::exp(-jsm::pow((q - 1) / 0.22, 2)) * (0.8 + 0.2 * jsm::sin(5 * a + 0.7) + 0.15 * jsm::sin(11 * a + 2.3));
  if (q > 1) { const double ray = jsm::pow(0.5 + 0.5 * jsm::sin(23 * a + 3 * jsm::sin(5 * a)), 4); h += 0.07 * D * jsm::exp(-(q - 1) / 0.7) * ray; }
  return h;
}
} // namespace
double craterDy(double x, double z) {
  const auto& S = T().scars;
  if (S.empty()) return 0;
  double h = 0;
  for (const NukeScar& s : S) h += craterH1(x - s.x, z - s.z, s.rc, s.depth);
  return h;
}

} // namespace sim
} // namespace azr
