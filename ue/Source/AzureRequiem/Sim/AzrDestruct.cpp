// src/world/destruct.ts、render/Buildings.ts（碰撞與受損的部分）、world/meshCollider.ts 的實作
#include "AzrDestruct.h"
#include "AzrM3Geo.h"
#include <cstdio>
#include <numeric>
#include <unordered_set>

namespace azr {
namespace sim {

DestructState& DESTRUCT() { static DestructState s; return s; }
static constexpr int LMK0 = DES_MAX - DES_LMK;
static constexpr double CELL = 64;
static int64_t key(double a, double b) { return int64_t(a) * 65536 + int64_t(b); }

const DestructState::Slot* DestructState::slotAt(int s) const {
  if (s < 0) return nullptr;
  if (s >= LMK0) return size_t(s - LMK0) < lmk.size() ? &lmk[size_t(s - LMK0)] : nullptr;
  return size_t(s) < front.size() ? &front[size_t(s)] : nullptr;
}
const DesRegion* DestructState::regionOf(int slot) const { for (const DesRegion& q : regions) if (q.slot == slot) return &q; return nullptr; }
int DestructState::alloc(double hp, int b, double x, double y, double z) {
  if (int(front.size()) >= LMK0) return -1;      // 最後 DES_LMK 格留給地標
  Slot s; s.hp = s.hp0 = float(hp); s.b = b; s.x = float(x); s.y = float(y); s.z = float(z);
  front.push_back(s); return int(front.size()) - 1;
}
void DestructState::reserve0() { if (front.empty()) { front.emplace_back(); res0 = true; } }
int DestructState::registerRegion(DesRegion r, double hp) {
  int s;
  if (res0 && r.name == "center") { s = 0; res0 = false; Slot& q = front[0]; q.hp = q.hp0 = float(hp); q.b = -1; q.x = float(r.cx); q.y = float(r.floor); q.z = float(r.cz); }
  else if (r.name == "center" && int(front.size()) < LMK0) s = alloc(hp, -1, r.cx, r.floor, r.cz);
  else {
    if (int(lmk.size()) >= DES_LMK) return -1;
    Slot q; q.hp = q.hp0 = float(hp); q.x = float(r.cx); q.y = float(r.floor); q.z = float(r.cz);
    s = LMK0 + int(lmk.size()); lmk.push_back(q);
  }
  if (s < 0) return -1;
  r.slot = s; regions.push_back(std::move(r));
  return s;
}
/** 新的一局：全部回到完好 */
void DestructState::reset() {
  int i = 0;
  auto clean = [&](Slot& s, int id) { if (s.k != 0 || s.scorch) changed.push_back(id); s.hp = s.hp0; s.k = 0; s.t0 = -1; s.nuked = false; s.scorch = 0; };
  for (Slot& s : front) clean(s, i++);
  i = LMK0; for (Slot& s : lmk) clean(s, i++);
  live.clear(); rings.clear(); time = 0; hits.clear();
}
void DestructState::damage(int slot, double dmg, double x, double y, double z, double size) {
  Slot* s = slotAt(slot);
  if (!s || s->t0 >= 0 || dmg <= 0) return;
  s->hp = float(double(s->hp) - dmg);
  const DesRegion* rg = regionOf(slot);
  if (rg && rg->onHit) rg->onHit(slot, dmg, hit);
  if (hits.size() < 256) hits.push_back({ slot, hit, rg ? dmg : dmg / HIT_DMG, nuking });
  const uint8_t sc = uint8_t(jsRound(255 * std::min(1.0, std::max(0.0, 1 - double(s->hp) / double(s->hp0)))));      // 焦黑程度 = 已受損比例
  if (sc != s->scorch) { s->scorch = sc; changed.push_back(slot); }
  if (s->hp > 1e-4) return;
  s->t0 = float(time); live.push_back(slot);
  if (rg && rg->onCollapse) rg->onCollapse(slot);
  if (fxBudget != 0) { if (onCollapse) onCollapse(slot, Vector3(x, y, z), size); if (fxBudget > 0) fxBudget--; }
}
void DestructState::blast(double x, double y, double z, double r, double dmg, double shots, int skip) {
  hit.set(x, y, z);
  cityBlast(x, y, z, r, dmg, shots);
  const DesRegion *best = nullptr, *first = nullptr; double bestD = 1e9;
  for (const DesRegion& q : regions) {
    if (q.slot == skip || slotAt(q.slot)->t0 >= 0 || y > q.top + r) continue;
    if (x < q.bb[0] - r || x > q.bb[2] + r || z < q.bb[1] - r || z > q.bb[3] + r) continue;
    const bool inb = x >= q.bb[0] && x <= q.bb[2] && z >= q.bb[1] && z <= q.bb[3] && (!q.inside || q.inside(x, z));
    const double d = inb ? 0 : std::max(0.0, hypot2(x - q.cx, z - q.cz) - q.r);
    if (d >= r) continue;
    if (shots > 0) { if (d < bestD) { bestD = d; best = &q; } if (inb && !first) first = &q; continue; }
    damage(q.slot, dmg / HIT_DMG * (1 - d / r), q.cx, std::max(y, q.floor), q.cz, std::min(3.0, q.r / 25));
  }
  // 一發飛彈只算給一個地標／一段橋：爆點落在哪一區就算哪一區，都不在就算最近的
  if (shots > 0) if (const DesRegion* q = first ? first : best) damage(q->slot, shots, q->cx, std::max(y, q->floor), q->cz, std::min(3.0, q->r / 25));
}
/** 核彈的衝擊波從 r0 擴張到 r1 時，這一圈裡的建築受損。受損程度看水平距離，倒下的時間看立體距離 */
void DestructState::nukeRing(double x, double y, double z, double, double r1, double R) {
  char id[96]; std::snprintf(id, sizeof id, "%.1f,%.1f,%.1f", x, y, z);
  auto it = rings.find(id);
  if (it == rings.end()) {
    std::vector<int> ids; std::vector<double> ds, hs;
    auto add = [&](const Slot& s, int slot) {
      const double dx = double(s.x) - x, dy = double(s.y) - y, dz = double(s.z) - z, dh = std::sqrt(dx * dx + dz * dz);
      if (dh <= R) { ids.push_back(slot); ds.push_back(std::sqrt(dh * dh + dy * dy)); hs.push_back(dh); }
    };
    for (size_t i = 0; i < front.size(); i++) add(front[i], int(i));
    for (size_t i = 0; i < lmk.size(); i++) add(lmk[i], LMK0 + int(i));
    std::vector<size_t> ord(ids.size()); std::iota(ord.begin(), ord.end(), size_t(0));
    std::stable_sort(ord.begin(), ord.end(), [&](size_t a, size_t b) { return ds[a] < ds[b]; });
    Ring g; for (size_t i : ord) { g.s.push_back(ids[i]); g.d.push_back(float(ds[i])); g.h.push_back(float(hs[i])); }
    it = rings.emplace(id, std::move(g)).first;
  }
  Ring& g = it->second;
  fxBudget = 0; hit.set(x, y, z); nuking = true;      // 核爆不放倒塌特效
  while (g.i < g.s.size() && double(g.d[g.i]) <= r1) {
    const int s = g.s[g.i]; const double dh = double(g.h[g.i++]);
    const double dmg = dh < NUKE_BLD.full ? 1e5 : NUKE_BLD.peak * (1 - dh / NUKE_BLD.zero) + 0.01;
    Slot& q = *slotAt(s); if (dh < NUKE_BLD.full) q.nuked = true;
    const DesRegion* rq = regionOf(s);
    damage(s, rq ? dmg / HIT_DMG : dmg, double(q.x), double(q.y), double(q.z), rq ? std::min(3.0, rq->r / 25) : 1.5);
  }
  fxBudget = -1; nuking = false;
}
void DestructState::update(double dt) {
  time += dt;
  for (size_t i = live.size(); i-- > 0;) {
    const int id = live[i]; Slot& s = *slotAt(id);
    const double t = std::min(1.0, (time - double(s.t0)) / DES_FALL);
    s.k = float(t * t * (3 - 2 * t)); changed.push_back(id);
    if (t >= 1) { const int last = live.back(); live.pop_back(); if (i < live.size()) live[i] = last; }
  }
}
bool DestructState::droppedAt(double x, double z) const {
  for (const DesRegion& q : regions) {
    if (!q.dropCollision || K(q.slot) < 0.35) continue;
    if (x < q.bb[0] || x > q.bb[2] || z < q.bb[1] || z > q.bb[3]) continue;
    if (!q.inside || q.inside(x, z)) return true;
  }
  return false;
}

// ------------------------------------------------------------------ 城市建築（Buildings.ts）
void DestructState::clearCity() {
  _city.clear(); _slotOf.clear(); bcx.clear(); bcz.clear(); br.clear(); cells.clear();
  front.clear(); lmk.clear(); regions.clear(); live.clear(); rings.clear(); changed.clear(); res0 = false;
}
/** 換一批城市建築：之前登記的地標全部作廢，要重新 registerRegion */
void DestructState::setCity(std::vector<CityBuilding> list) {
  clearCity(); _city = std::move(list); reserve0();
  for (size_t i = 0; i < _city.size(); i++) {
    const CityBuilding& B = _city[i]; const auto& P = B.pts; const size_t c = P.size() / 2;
    double cx = 0, cz = 0, a = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (size_t k = 0, j = c - 1; k < c; j = k++) {
      const double x = double(P[k * 2]), z = double(P[k * 2 + 1]);
      cx += x; cz += z; a += double(P[j * 2]) * z - x * double(P[j * 2 + 1]);
      x0 = std::min(x0, x); x1 = std::max(x1, x); z0 = std::min(z0, z); z1 = std::max(z1, z);
    }
    cx /= double(c); cz /= double(c); a = std::fabs(a) / 2;
    bcx.push_back(cx); bcz.push_back(cz); br.push_back(std::sqrt(a / kPi));
    for (double u = std::floor(x0 / CELL); u <= std::floor(x1 / CELL); u++) for (double v = std::floor(z0 / CELL); v <= std::floor(z1 / CELL); v++) cells[key(u, v)].push_back(int(i));
    structAdd(x0, z0, x1, z1, double(B.base) + double(B.h));
    // 耐久用飛彈發數：體積 < 15,000 m³ 一發、< 80,000 兩發、其餘三發
    const double vol = kPi * br[i] * br[i] * double(B.h) / BLD_HK;
    _slotOf.push_back(B.fixed ? -1 : alloc(HIT_DMG * (vol < 15000 ? 1 : vol < 80000 ? 2 : 3), int(i), cx, double(B.base), cz));
  }
}
bool DestructState::insideCity(int i, double x, double z) const {
  const auto& p = _city[size_t(i)].pts; const size_t c = p.size() / 2; bool r = false;
  for (size_t k = 0, j = c - 1; k < c; j = k++) {
    const double xi = double(p[k * 2]), zi = double(p[k * 2 + 1]), xj = double(p[j * 2]), zj = double(p[j * 2 + 1]);
    if ((zi > z) != (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) r = !r;
  }
  return r;
}
double DestructState::edgeDist(int i, double x, double z) const {
  const auto& p = _city[size_t(i)].pts; const size_t c = p.size() / 2; double best = 1e18;
  for (size_t k = 0, j = c - 1; k < c; j = k++) {
    const double ax = double(p[j * 2]), az = double(p[j * 2 + 1]), dx = double(p[k * 2]) - ax, dz = double(p[k * 2 + 1]) - az; double L2 = dx * dx + dz * dz; if (L2 == 0) L2 = 1;
    const double t = std::max(0.0, std::min(1.0, ((x - ax) * dx + (z - az) * dz) / L2)), ex = x - ax - dx * t, ez = z - az - dz * t;
    best = std::min(best, ex * ex + ez * ez);
  }
  return std::sqrt(best);
}
void DestructState::cityBlast(double x, double y, double z, double r, double dmg, double shots) {
  if (_city.empty()) return;
  if (shots > 0) dmg = HIT_DMG * shots;      // 飛彈一發 = 一發（爆點所在那棟全額，旁邊的依距離遞減）
  std::unordered_set<int> seen; const double m = r + 60;
  for (double a = std::floor((x - m) / CELL); a <= std::floor((x + m) / CELL); a++) for (double b = std::floor((z - m) / CELL); b <= std::floor((z + m) / CELL); b++) {
    const auto it = cells.find(key(a, b)); if (it == cells.end()) continue;
    for (int i : it->second) {
      const int s = _slotOf[size_t(i)]; if (s < 0 || !seen.insert(i).second) continue;
      const CityBuilding& B = _city[size_t(i)];
      if (y > double(B.base) + double(B.h) + r) continue;
      const double d = insideCity(i, x, z) ? 0 : edgeDist(i, x, z);
      if (d < r) damage(s, dmg * (1 - d / r), bcx[size_t(i)], double(B.base), bcz[size_t(i)], std::min(3.0, 0.6 + br[size_t(i)] / 18));
    }
  }
}
double DestructState::cityTop(double x, double z, bool whole) const {
  const auto it = cells.find(key(std::floor(x / CELL), std::floor(z / CELL))); if (it == cells.end()) return 0;
  double best = 0;
  for (int i : it->second) {
    const CityBuilding& B = _city[size_t(i)]; const int s = _slotOf[size_t(i)];
    const double top = double(B.base) + double(B.h) * (!whole && s >= 0 ? mul(s) : 1);
    if (top > best && insideCity(i, x, z)) best = top;
  }
  return best;
}

// ------------------------------------------------------------------ meshCollider.ts
static std::unordered_map<int64_t, double>& SMAX() { static std::unordered_map<int64_t, double> m; return m; }
static constexpr double STRUCT_CELL = 128;
void structAdd(double x0, double z0, double x1, double z1, double top) {
  for (double a = std::floor(x0 / STRUCT_CELL); a <= std::floor(x1 / STRUCT_CELL); a++) for (double b = std::floor(z0 / STRUCT_CELL); b <= std::floor(z1 / STRUCT_CELL); b++) {
    const auto r = SMAX().emplace(key(a, b), top); if (!r.second && top > r.first->second) r.first->second = top;
  }
}
void structClear() { SMAX().clear(); }
double structMaxAlong(double ax, double az, double bx, double bz) {
  double m = -INF; if (SMAX().empty()) return m;
  const double x0 = std::floor(std::min(ax, bx) / STRUCT_CELL), x1 = std::floor(std::max(ax, bx) / STRUCT_CELL), z0 = std::floor(std::min(az, bz) / STRUCT_CELL), z1 = std::floor(std::max(az, bz) / STRUCT_CELL);
  for (double a = x0; a <= x1; a++) for (double b = z0; b <= z1; b++) { const auto it = SMAX().find(key(a, b)); if (it != SMAX().end() && it->second > m) m = it->second; }
  return m;
}

} // namespace sim
} // namespace azr
