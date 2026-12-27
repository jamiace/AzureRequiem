// src/game/Range.ts 的實作
#include "AzrRange.h"
#include "AzrTerrain.h"

namespace azr {
namespace sim {

Vector3 rangeOrigin() {
  const Island& isl = ISLANDS()[1];
  double z = isl.z, run = 0;
  for (double d = 0; d < isl.r * 3; d += 50) {
    z = isl.z + d;
    if (terrainHeight(isl.x, z) <= 0) { if ((run += 50) >= 400) break; } else run = 0;
  }
  return Vector3(isl.x, 0, z + 1100);
}

static UnitLoadout targetLoadout(const std::string& label, int index) {
  UnitLoadout lo;
  lo.slot = "t" + std::to_string(index); lo.callsign = label; lo.aircraft = "F-22"; lo.std = "MSL"; lo.aiStyle = "balanced"; lo.tgt = false; lo.pilot = "";
  return lo;
}
RangeTarget::RangeTarget(const std::string& label, double r, int index)
  : Aircraft(&AircraftRegistry::get("F-22"), "enemy", targetLoadout(label, index)), tname(label), R(r) {
  AircraftDefinition d = *def;
  d.id = "RANGE:" + std::to_string(index); d.displayName = d.shortName = label; d.gltf.clear(); d.scale = 1;
  d.collisionShape.type = "sphere"; d.collisionShape.radius = r; d.maxHP = 1e9; d.flareCount = 0; d.supportsPSM = false; d.psm.reset();
  setOwnDef(d);
  hp = maxHp = def->maxHP; flares = 0;
  rangeTarget = true;
  wave = -1; spawned = true; tgt = false;
}

RangeMode::RangeMode(Sim& sim) : origin(rangeOrigin()) {
  const double acR = AircraftRegistry::get("F-14").collisionShape.radius * AircraftRegistry::get("F-14").scale;
  struct Row { const char* label; double R, x, z; };
  const Row list[] = {      // 名稱、半徑（＝命中判定半徑）、x、z（射擊方向朝 -Z，玩家從 +Z 那一側出發）
    { "SAM", 35, -700, 0 },
    { "AIRCRAFT", acR, -250, 0 },
    { "SHIP", 74, 250, 0 },
    { "SHIP ×5", 370, 1500, -1500 },
    { "SHIP ×20", 1480, -500, -9000 },
  };
  int i = 0;
  for (const Row& r : list) {
    RangeTarget* t = sim.make<RangeTarget>(r.label, r.R, i++);
    t->scale = r.R / RANGE_BOARD_R;
    const double gx = origin.x + r.x, gz = origin.z + r.z, base = terrainHeight(gx, gz);      // 海上的標靶立在海面上，陸上的立在地面上
    t->state.pos.set(gx, base + RANGE_POST * t->scale, gz);
    t->foot.set(gx, base - 0.5, gz);
    t->onHit = [this, t](double, Aircraft*, const std::string&) { hit(*t); };
    targets.push_back(t);
  }
}
RangeMode::Spawn RangeMode::spawn() const { return { Vector3(origin.x, 160, origin.z + 2600), 0, 6 }; }

void RangeMode::hit(RangeTarget& t) {
  if (t.downT > 0 || !t.spawned) return;
  t.hits++; totalHits++; t.hitT = 0; t.downT = 0.0001;
  t.spawned = false;      // 倒下期間不能被鎖定、不會再被打中
  if (onExplosion) onExplosion(t.pos(), clamp(t.R / 30, 0.5, 8));
}

void RangeMode::update(double dt) {
  for (RangeTarget* t : targets) {
    t->hitT += dt;
    if (t->downT <= 0) continue;
    t->downT += dt;
    const double fall = clamp(t->downT / 0.55, 0, 1), rise = clamp((t->downT - 4.4) / 0.6, 0, 1), up = 1 - fall;
    t->angle = (1 - up * up * up) * (1 - rise * rise * (3 - 2 * rise)) * 82 * DEG;      // 往後（遠離玩家）倒下
    if (t->downT < 4.6 && onSmoke) {
      Vector3 p(t->pos());
      p.y = terrainHeight(p.x, p.z - t->R * 0.6) + std::max(2.0, t->R * 0.5); p.z -= t->R * 0.6;
      onSmoke(p, clamp(t->R / 22, 0.6, 14), dt, clamp((4.6 - t->downT) / 1.2, 0, 1));
    }
    if (t->downT >= 5) { t->downT = 0; t->spawned = true; t->angle = 0; }
  }
}

} // namespace sim
} // namespace azr
