// src/game/Ground.ts 的實作：島上的防空砲與飛彈車、我方 DDG-1000 三艘（逐行對照，比對見 tools/ue/story_parity_test.cpp）
#include "AzrGround.h"
#include "AzrSim.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

const KindName& KIND_NAME(const GroundKind& kind) {
  static const std::map<std::string, KindName> m = { { "aagun", { "AA GUN", "AA GUN", 30 } }, { "sam", { "SAM", "SAM", 35 } }, { "ship", { "DDG-1000", "DDG-1000", 74 } }, { "boss", { "STINGRAY", "STINGRAY", 20 } } };
  return m.at(kind);
}
AircraftDefinition defFor(const GroundKind& kind) {
  AircraftDefinition d = AircraftRegistry::get("F-22"); const KindName& n = KIND_NAME(kind);
  d.id = "GROUND:" + kind; d.displayName = n.name; d.shortName = n.shortName; d.gltf.clear(); d.scale = 1;
  d.collisionShape = {}; d.collisionShape.radius = n.r;
  d.maxHP = kind == "boss" ? 100 : GROUND().byKind(kind).hp; d.flareCount = 0; d.supportsPSM = false; d.psm.reset();
  return d;
}
static UnitLoadout loadoutFor(const GroundKind& kind, int index) {
  UnitLoadout lo; lo.slot = "g" + std::to_string(index); lo.callsign = KIND_NAME(kind).name; lo.aircraft = "F-22"; lo.std = "MSL"; lo.aiStyle = "balanced"; lo.tgt = false; lo.pilot = "";
  return lo;
}
GroundUnit::GroundUnit(const GroundKind& k, const Faction& f, int index) : Aircraft(&AircraftRegistry::get("F-22"), f, loadoutFor(k, index)), kind(k) {
  setOwnDef(defFor(k));
  ground = true;
  flares = 0;
  wave = -1;      // 不屬於任何一波：不影響波次進場、勝利條件與劇情
  spawned = true;
  tgt = false;
  maxHp = hp = def->maxHP;
  weapons->infiniteGun = true;
}
const GroundWeaponParams& GroundUnit::P() const { return kind == "ship" ? GROUND().ship : kind == "boss" ? GROUND().aagun : GROUND().byKind(kind); }

std::function<double()> rng(double seed) {
  uint64_t s = uint32_t(int64_t(seed)); if (!s) s = 1;
  return [s]() mutable { s = (s * 1664525ull + 1013904223ull) & 0xffffffffull; return double(s) / 4294967296.0; };      // 乘積小於 2^53，和 JS 的雙精度算法結果相同
}

std::vector<GroundUnit*> islandDefenses(Sim& sim, int startIndex) {
  std::vector<GroundUnit*> out; int idx = startIndex;
  for (const Island& isl : ISLANDS()) {
    auto rnd = rng(double(isl.seed) * 7919 + 13);
    const GroundParams& GP = GROUND();
    const double n = GP.perIslandMin + std::floor(rnd() * (GP.perIslandMax - GP.perIslandMin + 1));
    std::vector<Vector3> pts;
    for (int tries = 0; tries < 900 && double(pts.size()) < n; tries++) {
      const double a = rnd() * kPi * 2, d = std::sqrt(rnd()) * isl.r * 1.3;
      const double x = isl.x + jsm::cos(a) * d, z = isl.z + jsm::sin(a) * d, h = terrainHeight(x, z);
      if (h < 22 || h > 514) continue;      // 原始海拔 8～500 公尺（畫面上的高度 = 原始 + 14）
      const double slope = std::max({ std::fabs(terrainHeight(x + 25, z) - h), std::fabs(terrainHeight(x - 25, z) - h), std::fabs(terrainHeight(x, z + 25) - h), std::fabs(terrainHeight(x, z - 25) - h) });
      if (slope > 7) continue;
      if (std::any_of(pts.begin(), pts.end(), [&](const Vector3& p) { return hypot2(p.x - x, p.z - z) < 450; })) continue;
      pts.emplace_back(x, h, z);
    }
    for (size_t i = 0; i < pts.size(); i++) {
      const bool sam = i % 5 == 1 || i % 5 == 3;      // 約四成是地對空飛彈
      GroundUnit* g = sim.make<GroundUnit>(sam ? "sam" : "aagun", "enemy", idx++);
      g->state.pos.set(pts[i].x, pts[i].y + LAND_LIFT + (sam ? 3 : 2.5), pts[i].z);      // 命中判定的中心（模型底部 = 地表）
      g->yaw = rnd() * kPi * 2;
      out.push_back(g);
    }
  }
  return out;
}

const std::vector<ShipArea>& SHIP_AREAS() { static const std::vector<ShipArea> v = { { -32500, 6000 }, { 2000, 9000 }, { 16500, -5500 } }; return v; }
std::vector<GroundUnit*> ships(Sim& sim, int startIndex) {
  static const char* const NAME[] = { "DDG-1000 ZUMWALT", "DDG-1001 MONSOOR", "DDG-1002 JOHNSON" };
  std::vector<GroundUnit*> out;
  for (int i = 0; i < int(SHIP_AREAS().size()); i++) {
    const ShipArea& a = SHIP_AREAS()[size_t(i)];
    GroundUnit* g = sim.make<GroundUnit>("ship", "ally", startIndex + i);
    g->callsign = NAME[i];
    g->path = GroundUnit::Path{ a.cx, a.cz, 2600, i * 2.1, i % 2 ? -1.0 : 1.0 };
    placeShip(*g, 0);
    out.push_back(g);
  }
  return out;
}
void placeShip(GroundUnit& g, double dt) {
  auto& p = *g.path; const double v = GROUND().ship.speed;
  if (p.r == 0) {      // 停泊中：不移動，a = 船頭方向
    g.state.pos.set(p.cx, 10, p.cz); g.state.vel.set(0, 0, 0); g.state.speed = 0;
    g.state.fwd.set(jsm::sin(p.a), 0, -jsm::cos(p.a)); g.yaw = p.a;
    return;
  }
  p.a += (v / p.r) * dt * p.dir;
  const double x = p.cx + jsm::cos(p.a) * p.r, z = p.cz + jsm::sin(p.a) * p.r;
  const double tx = -jsm::sin(p.a) * p.dir, tz = jsm::cos(p.a) * p.dir;      // 前進方向：圓的切線
  g.state.pos.set(x, 10, z);      // 命中判定的中心：吃水線上方 10 公尺
  g.state.vel.set(tx * v, 0, tz * v); g.state.speed = v;
  g.state.fwd.set(tx, 0, tz);
  g.yaw = jsm::atan2(tx, -tz);
}

void updateGround(Sim& sim, double dt) {
  for (size_t gi = 0; gi < sim.ground.size(); gi++) {
    GroundUnit* gp = sim.ground[gi]->asGround();
    if (!gp || !gp->active() || gp->kind == "boss" || gp->bossPart) continue;      // Stingray 的砲與飛彈由關卡導演統一排程；打靶場的標靶不是 GroundUnit
    GroundUnit& g = *gp; const bool ship = g.kind == "ship"; const GroundParams& GP = GROUND();
    if (ship) placeShip(g, dt);
    g.gunCd -= dt; g.samCd -= dt; g.reactT -= dt;
    const GroundWeaponParams& P = g.P();
    // 目標：射程內最近、看得到的敵機（艦艇的飛彈射程較遠）
    const double reach = ship ? std::max(GP.ship.samRange, P.range) : P.range;
    Aircraft* best = nullptr; double bd = reach;
    for (Aircraft* a : sim.aircraft) {
      if (!a->active() || a->faction == g.faction) continue;
      const double d = a->pos().distanceTo(g.pos());
      if (d >= bd) continue;
      if (!lineOfSight(g.pos().x, g.pos().y + 12, g.pos().z, a->pos().x, a->pos().y, a->pos().z)) continue;
      best = a; bd = d;
    }
    // 第三關 Yellow Sigh：被控制的友軍只攻擊指定的目標；目標是會議中心時不看視線
    Aircraft* ft = g.forceTarget; const bool ftC = ft && ft->m3Center; const double ysK = ft ? g.ysReach : 1;
    if (ft) best = ft->active() && ft->pos().distanceTo(g.pos()) < reach * ysK && (ftC || lineOfSight(g.pos().x, g.pos().y + 12, g.pos().z, ft->pos().x, ft->pos().y + 30, ft->pos().z)) ? ft : nullptr;
    if (best != g.target) { g.target = best; g.reactT = 2.5 / clamp(P.aggression, 0.2, 3); g.burst = 0; }
    if (!g.target) continue;
    Aircraft& t = *g.target;
    Vector3 d; d.subVectors(t.pos(), g.pos()); const double dist = d.length();
    if (!ship) { g.yaw = jsm::atan2(d.x, -d.z); g.pitch = jsm::atan2(d.y, hypot2(d.x, d.z)); }
    if (g.reactT > 0) continue;
    // ---- 防空砲：點放，砲彈射向前置點；命中率決定散布
    if ((ship || g.kind == "aagun") && dist < (ship ? GP.ship.range : GP.aagun.range)) {
      if (g.burst > 0) {
        g.burst -= dt;
        const bool clear = ftC || firePathClear(g.pos(), t, clamp(dist / GUN().bulletSpeed, 0, 3));      // 砲彈會打進山坡就不開火（冷卻照走）
        while (g.gunCd <= 0) { g.gunCd += 1.0 / 12; if (clear) fireShell(sim, g, t, P.accuracy); }
      } else if (g.gunCd <= -1.2 / clamp(P.aggression, 0.1, 3)) {
        g.burst = 0.8 + 1.2 * clamp(P.aggression, 0, 1);      // 越積極，每次點放越久、間隔越短
        g.gunCd = 0;
      } else g.gunCd = std::min(g.gunCd, 0.0);
    }
    // ---- 地對空飛彈（發射車、艦艇）：一次只有一枚在空中；間隔依積極度
    const double samRange = (ship ? GP.ship.samRange : g.kind == "sam" ? GP.sam.range : 0) * ysK;
    if (samRange > 0 && dist < samRange && dist > 600 && g.samCd <= 0 && !(g.samOut && g.samOut->alive)) {
      if ((!t.isPlayer || sim.missilesOn(t) < sim.missileCapOnPlayer) && (ftC || samPathClear(g, t))) {      // 路線會撞到山就不發射
        g.samOut = launchSam(sim, g, t);
        g.samCd = 9 / clamp(P.aggression, 0.15, 3);
      }
    }
  }
}

/** 網頁版的地面砲彈全部共用同一個速度向量（Ground.ts 的 _aim）：每開一發，還在飛的砲彈一起改成新的方向 */
void shareShellVel(Sim& sim, const Vector3 vel) { for (Bullet& b : sim.bullets) if (b.owner->ground) b.vel = vel; }
void fireShell(Sim& sim, GroundUnit& g, Aircraft& t, double acc) {
  const bool ship = g.kind == "ship";
  if (!g.bossPart) g.state.vel.set(0, 0, 0);
  Vector3 muzzle(g.pos()), aim; muzzle.y += ship ? 24 : g.bossPart ? 3 : 7.5;
  gunSolution(g, t, aim);
  // 散布：讓大約「命中率」比例的砲彈落在戰機半徑（約 7 公尺）以內
  const double sigma = 7 / std::sqrt(-2 * jsm::log(1 - clamp(acc, 0.01, 0.95)));
  auto gauss = []() { const double u = mathRandom(), v = mathRandom(); return std::sqrt(-2 * jsm::log(u + 1e-9)) * jsm::cos(kPi * 2 * v); };
  aim.x += gauss() * sigma; aim.y += gauss() * sigma; aim.z += gauss() * sigma;
  if (sim.hasturDodges(t, &g)) {      // 第三關友軍打 Hastur：砲彈從旁邊 12～35 m 擦過
    const double a = mathRandom() - 0.5, b = mathRandom() - 0.5, c = mathRandom() - 0.5; Vector3 q(a, b, c), p; p.subVectors(aim, muzzle).normalize();
    q.addScaledVector(p, -q.dot(p)); if (q.lengthSq() < 1e-6) q.set(0, 1, 0);
    aim.addScaledVector(q.normalize(), 12 + mathRandom() * 23);
  }
  aim.sub(muzzle).normalize();
  if (ship) { const double v = GROUND().ship.speed; g.state.vel.set(jsm::sin(g.yaw) * v, 0, -jsm::cos(g.yaw) * v); }
  Bullet b; b.pos = b.prev = muzzle; b.vel = aim.multiplyScalar(GUN().bulletSpeed).add(g.state.vel); b.owner = &g;
  sim.bullets.push_back(b); shareShellVel(sim, b.vel);
  g.shots = (g.shots + 1) % 4;      // 每四發發一次事件（聲音與特效用）
  if (g.shots == 0) { SimEvent e = SimEvent::of("gun"); e.owner = &g; sim.emit(std::move(e)); }
}

bool firePathClear(const Vector3& from, const Aircraft& t, double lead) {
  auto clear = [&](const Vector3& to) {
    const double d = from.distanceTo(to); if (d < 1) return true;
    for (double s = 60; s < d; s += 30) {
      Vector3 p(from); p.lerp(to, s / d);
      const double th = terrainHeight(p.x, p.z);
      if (th > 0.5 ? p.y - th < 25 : p.y < 2) return false;
    }
    return true;
  };
  if (!clear(t.pos())) return false;
  if (lead <= 0) return true;
  Vector3 q(t.state.vel); q.multiplyScalar(lead).add(t.pos());
  return clear(q);
}
bool samPathClear(const GroundUnit& g, const Aircraft& t) { return firePathClear(g.pos(), t, 3); }

Missile* launchSam(Sim& sim, GroundUnit& g, Aircraft& t) {
  Vector3 d; d.subVectors(t.pos(), g.pos()).normalize();      // 一出筒就朝目標發射
  g.state.fwd.copy(d); g.state.speed = 0;
  g.aiAccuracy = g.P().accuracy;
  Vector3 pos(g.pos());
  if (g.kind == "ship") pos.y += 15;
  else { double h = hypot2(d.x, d.z); if (h == 0) h = 1; pos.x += (d.x / h) * 1.5; pos.z += (d.z / h) * 1.5; pos.y += 1.2; }
  const WeaponDefinition* msl = WEAPONS("MSL");
  Missile* m = sim.make<Missile>(msl, &g, &t, pos);
  sim.missiles.push_back(m);
  SimEvent e = SimEvent::of("launch"); e.owner = &g; e.missile = m; e.weapon = msl; sim.emit(std::move(e));
  if (g.kind == "ship") g.state.fwd.set(jsm::sin(g.yaw), 0, -jsm::cos(g.yaw));
  return m;
}

} // namespace sim
} // namespace azr
