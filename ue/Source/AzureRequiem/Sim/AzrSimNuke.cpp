// src/game/Sim.ts 的核爆部分（nuke、衝擊波、蕈狀雲燒傷、把飛機和車船掀翻、電磁干擾）和 src/game/nukeShape.ts 的逐行移植
//   還沒接：建築受損（DESTRUCT.nukeRing）、樹燒焦（TREE_BURN）、重播紀錄；Unreal 版還沒有建築
#include "AzrGround.h"
#include "AzrNukeShape.h"
#include "AzrSim.h"
#include "AzrDestruct.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

// ------------------------------------------------------------------ nukeShape.ts
static constexpr double SHAPE_END = 45;      // 和核爆畫面的長度相同：演出結束，雲體消失
static double smooth01(double x) { const double t = std::min(1.0, std::max(0.0, x)); return t * t * (3 - 2 * t); }

/** 點 (x, y, z) 在不在爆心 c、引爆後 t 秒的蕈狀雲裡面。公式和畫的雲團（AzrNukeShow.h）同一組 */
bool insideMushroom(double cx, double cy, double cz, double t, double x, double y, double z) {
  if (t < 0.3 || t > SHAPE_END) return false;
  const double H = cy + 300 * std::min(1.0, t / 2) + 8000 * (1 - jsm::exp(-std::max(0.0, t - 0.8) / 10));      // 雲帽中心高度
  const double A = 400 + 2600 * (1 - jsm::exp(-t / 9)), a = 300 + 900 * (1 - jsm::exp(-t / 8));      // 雲帽的環半徑、厚度
  const double grow = std::min(1.0, t / 1.8);
  const double fadeP = smooth01((t - (SHAPE_END - 17)) / 17), hf = cy - 1500 + (H + a * 1.6 - cy + 3000) * fadeP;      // 由下往上淡出
  if (fadeP > 0 && y < hf + 600) return false;
  const double rh = hypot2(x - cx, z - cz);
  {      // 雲帽＋圓頂：扁的橢球
    const double Rh = (A + a * 0.95) * grow + a * 0.5, top = H + (a * 0.65 + a * 0.5) * grow, bot = H - a * 0.85 * grow, cyc = (top + bot) / 2, ry = std::max(50.0, (top - bot) / 2);
    if (jsPow(rh / std::max(1.0, Rh), 2) + jsPow((y - cyc) / ry, 2) <= 1) return true;
  }
  if (const double stemVis = std::min(1.0, std::max(0.0, (t - 1.2) / 6)); stemVis > 0) {      // 煙柱：頂端變寬
    const double stemTop = H - a * 0.55, y0 = cy * 0.2, yTop = y0 + (stemTop - y0) * stemVis;
    if (y >= std::min(y0, 0.0) - 50 && y <= yTop) {
      const double k = 1 - jsm::exp(-t / 10), u = std::min(1.0, std::max(0.0, (y - y0) / std::max(1.0, stemTop - y0)));
      if (rh <= ((170 + 330 * k) * 0.8 + (330 + 400 * k) * 0.45) * (1 + 1.6 * u * u * u)) return true;
    }
  }
  if (cy < 2500 && t > 0.8) {      // 基浪：貼著地面往外擴散的一大片扁煙塵
    const double Rb = std::min(5200.0, 0.65 * nukeShockR(t)), Hb = 250 + 900 * std::min(1.0, t / 10), left = 1 - smooth01((t - 24) / 18), R = Rb * (0.35 + 0.65 * left);
    if (left > 0.02 && rh <= R) {
      const double g = std::max(0.0, terrainHeight(x, z)), prof = std::sqrt(std::max(0.0, 1 - jsPow(rh / (Rb * 1.05), 2)));
      if (y <= g + 40 + Hb * prof + 150) return true;
    }
  }
  return false;
}

// ------------------------------------------------------------------ 引爆
void Sim::nuke(const Vector3& pos, Aircraft* owner, double waveR, const WeaponDefinition* def) {
  const double r = waveR != 0 ? waveR : 4572;
  addNukeScar(pos.x, pos.z, pos.y - groundHeight(pos.x, pos.z), time);
  NukeWave w; w.p = pos; w.t = 0; w.owner = owner; w.def = def; w.radius = r; nukeWaves.push_back(w);
  SimEvent e = SimEvent::of("nuke"); e.pos = pos; e.r = r; emit(std::move(e));
  rec.nukes.push_back({ time, pos.x, pos.y, pos.z, r, owner ? (owner->isPlayer ? "player" : owner->faction == "ally" ? "ally" : "enemy") : "enemy" });
  mushrooms.push_back({ pos, 0, 1, owner ? owner->faction : Faction("ally"), owner });
}
void Sim::nukeStrike(const Vector3& pos, Aircraft& owner, const WeaponDefinition& def) {
  Vector3 p(pos); p.y = std::max(p.y, terrainHeight(p.x, p.z) + 300);      // 太貼地時抬到 300 m（蕈狀雲從地面長出來）
  nuke(p, &owner, def.burstRadius.value_or(4572), &def);
  say("warn", def.name + " DETONATION");
}
bool Sim::nukeFreeze(Aircraft& ac) { return cheats.freeCam || cheats.freezeAll || (ac.isPlayer && cheats.freezePlayer) || frozen(ac); }

/** 蕈狀雲本身也有傷害：每秒檢定一次，在雲裡面的敵方扣 50 */
void Sim::updateMushrooms(double dt) {
  for (size_t i = mushrooms.size(); i-- > 0;) {
    Mushroom& m = mushrooms[i];
    m.t += dt;
    if (m.t > 46) { mushrooms.erase(mushrooms.begin() + long(i)); continue; }
    if (m.t < m.next) continue;
    m.next += 1;
    _mushHit.clear();
    const std::vector<Aircraft*> list = hitList.empty() ? aircraft : hitList;
    for (Aircraft* ac : list) {
      if (!ac->active() || ac->faction == m.faction || (m.owner && aceImmuneTo(*ac, m.owner))) continue;
      Aircraft* who = ac->proxyOf ? ac->proxyOf : ac; if (_mushHit.count(who)) continue;
      if (!nukeFreeze(*ac) && insideMushroom(m.p.x, m.p.y, m.p.z, m.t, ac->pos().x, ac->pos().y, ac->pos().z)) { _mushHit.insert(who); damage(*ac, 50, m.owner, "NUKE", "cloud"); }
    }
  }
}

/** 衝擊波以和畫面相同的速度往外擴張，每個目標在掃過的那一刻受傷一次、被推一次 */
void Sim::updateNukeWaves(double dt, bool bldOnly) {
  for (size_t i = nukeWaves.size(); i-- > 0;) {
    NukeWave& w = nukeWaves[i];
    const double previous = nukeShockR(w.t);
    w.t += dt;
    if (previous > 65000) { nukeWaves.erase(nukeWaves.begin() + long(i)); continue; }
    const double front = nukeShockR(w.t);
    if (destructOn && previous <= NUKE_BLD.edge * 1.6) DESTRUCT().nukeRing(w.p.x, w.p.y, w.p.z, previous, front, NUKE_BLD.edge);      // 第三關：建築跟著衝擊波一圈一圈受損
    if (bldOnly) continue;
    if (previous <= w.radius && w.owner && w.def && !cheats.freeCam) {
      const std::vector<Aircraft*> list = hitList.empty() ? aircraft : hitList;
      for (Aircraft* ac : list) {
        const int hid = (ac->proxyOf ? ac->proxyOf : ac)->id;
        if (!ac->active() || ac->faction == w.owner->faction || w.hit.count(hid) || aceImmuneTo(*ac, w.owner)) continue;
        const double d = std::max(0.0, ac->pos().distanceTo(w.p) - ac->radius() * 0.5);
        if (d > w.radius || d > front) continue;
        w.hit.insert(hid);
        if (nukeFreeze(*ac)) continue;
        const double edge = w.def->burstDmg ? (*w.def->burstDmg)[1] : w.def->damage * 0.1;
        damage(*ac, w.def->damage + (edge - w.def->damage) * clamp(d / w.radius, 0, 1), w.owner, w.def->name, "burst");
      }
    }
    for (Aircraft* ac : entities()) {
      if (!ac->active() || w.pushed.count(ac->id)) continue;
      const double d = ac->pos().distanceTo(w.p);
      if (d > 65000 || d > front) continue;
      w.pushed.insert(ac->id);
      if (!nukeFreeze(*ac)) blastKnock(*ac, w.p, d);
    }
  }
}
void Sim::stepDrone(double dt) { if (!nukeWaves.empty()) updateNukeWaves(dt, true); stepProjectiles(dt); }

// ------------------------------------------------------------------ 被衝擊波掀翻
void Sim::blastKnock(Aircraft& ac, const Vector3& c, double d) {
  Vector3 n; n.subVectors(ac.pos(), c); if (n.lengthSq() < 1e-6) n.set(0, 1, 0); n.normalize();
  const double strength = 1 - clamp(d / 65000, 0, 1), imp = blastImpulse(d) * (1 + 2 * strength);
  if (ac.bossPart && !(s2 && &ac == s2->hull)) return;
  if (ac.ground) {
    GroundUnit* gu = ac.asGround(); if (!gu) return;      // 打靶場的標靶不會倒
    const auto it = GROUND_BLAST().find(gu->kind); if (it == GROUND_BLAST().end()) return;
    const GroundBlast& B = it->second;
    Vector3 h(n.x, 0, n.z); if (h.lengthSq() < 1e-6) h.set(1, 0, 0); h.normalize();      // 往遠離爆心的方向推倒
    const double L = imp * B.area * B.cpH * std::max(0.25, hypot2(n.x, n.z)), I = B.mass * B.gyr * B.gyr;
    gu->tiltAxis.set(h.z, 0, -h.x); gu->tiltV += 3 * L / I; blasted.insert(gu);
    return;
  }
  const auto it = AIR_BLAST().find(ac.def->id); const AirBlast& B = it != AIR_BLAST().end() ? it->second : AIR_BLAST_DEFAULT(); const FlightState& s = ac.state;
  const double J = imp * B.area, dv = std::min(220.0, std::max(J / B.mass, 75 * strength));
  ac.blastDrift.addScaledVector(n, 3 * dv);
  // 力臂：壓力中心在重心後方、上方；多一點隨機（正對或背對爆心時也會翻）
  Vector3 r(s.fwd); r.multiplyScalar(-B.cpBehind).addScaledVector(s.up, B.cpAbove).addScaledVector(s.right, (mathRandom() - 0.5) * 0.6);
  Vector3 t; t.crossVectors(r, n).multiplyScalar(AIR_TUMBLE_GAIN * J / (B.mass * B.gyr * B.gyr));
  if (t.length() > 14) t.setLength(14);      // 每秒最多約 800°
  if (t.length() < 1.3 * strength) { t.copy(s.fwd); t.multiplyScalar((n.dot(s.right) < 0 ? -1 : 1) * 1.3 * strength); }
  ac.tumble.addScaledVector(t, 3);
  blasted.insert(&ac);
}

void Sim::updateBlast(double dt) {
  for (auto it = blasted.begin(); it != blasted.end();) {
    Aircraft* ac = *it; bool done = false;
    if (GroundUnit* gu = ac->asGround()) {
      const GroundBlast& B = GROUND_BLAST().at(gu->kind); const double I = B.mass * B.gyr * B.gyr, W = B.mass * 9.8, side = gu->tilt < 0 ? -1 : 1;
      if (gu->kind == "ship") {
        double tau;
        if (!gu->flipped) {
          tau = -W * B.gm.value_or(1) * jsm::sin(gu->tilt) - I * 0.15 * gu->tiltV;      // 扶正力矩＋水的阻尼
          if (std::fabs(gu->tilt) > B.capsize.value_or(1.2)) { gu->flipped = true; capsized(*gu); }
        } else { tau = side * W * 0.4 - I * 0.5 * gu->tiltV; gu->sink = std::min(30.0, gu->sink + dt * 0.9); }      // 翻到底朝天、慢慢沉下去
        gu->tiltV += tau / I * dt; gu->tilt += gu->tiltV * dt;
        if (gu->flipped && std::fabs(gu->tilt) >= kPi) { gu->tilt = jsSign(gu->tilt) * kPi; gu->tiltV = 0; }
        if (!gu->flipped && std::fabs(gu->tilt) < 0.002 && std::fabs(gu->tiltV) < 0.002) { gu->tilt = gu->tiltV = 0; done = true; }
      } else {
        const double hw = B.halfW.value_or(1.4), ch = B.cgH.value_or(1.4), arm = hypot2(hw, ch) * jsm::sin(jsm::atan2(hw, ch) - std::fabs(gu->tilt));      // 越過臨界角：重力把它拉倒
        gu->tiltV += (-side * W * arm - I * 0.8 * gu->tiltV) / I * dt; gu->tilt += gu->tiltV * dt;
        if (std::fabs(gu->tilt) >= kPi / 2) { gu->tilt = jsSign(gu->tilt) * kPi / 2; gu->tiltV = 0; if (!gu->flipped) { gu->flipped = true; capsized(*gu); } }
        if (gu->tilt < 0 && !gu->flipped) { gu->tilt = gu->tiltV = 0; done = true; }      // 落回地面
      }
    } else if (!ac->active() || nukeFreeze(*ac)) { ac->tumble.set(0, 0, 0); ac->blastDrift.set(0, 0, 0); done = true; }
    else {
      const double w = ac->tumble.length();
      if (w >= 0.02) { Spin(ac->state, ac->tumble, dt); ac->tumble.multiplyScalar(jsm::exp(-dt * 0.9)); }
      if (ac->blastDrift.lengthSq() < 0.01) ac->blastDrift.set(0, 0, 0);
      if (w < 0.02 && ac->blastDrift.lengthSq() == 0) { ac->tumble.set(0, 0, 0); done = true; }
    }
    if (done) it = blasted.erase(it); else ++it;
  }
}
void Sim::Spin(FlightState& s, const Vector3& tumble, double dt) {
  const double w = tumble.length(); if (w < 0.02) return;
  Vector3 axis(tumble); axis.multiplyScalar(1 / w); Quaternion q; q.setFromAxisAngle(axis, w * dt); s.quat.premultiply(q).normalize(); s.updateAxes();
}
/** 翻覆的艦艇、翻倒的車輛：失去作用（直接擊毀） */
void Sim::capsized(GroundUnit& gu) {
  if (!gu.alive) return;
  gu.hp = std::min(gu.hp, 0.0001);
  damage(gu, 1, nukeWaves.empty() ? nullptr : nukeWaves[0].owner, "NUKE", "burst");
  const bool ship = gu.kind == "ship"; const std::string& nm = gu.def->displayName; say("warn", (nm.empty() ? std::string(ship ? "SHIP" : "UNIT") : nm) + (ship ? " CAPSIZED" : " OVERTURNED"));
}

// ------------------------------------------------------------------ 電磁干擾
double Sim::nukeInterference(Aircraft& ac) {
  if (nukeFreeze(ac)) return 0;
  double strength = 0;
  for (const NukeWave& w : nukeWaves) {
    const double t = w.t, near = jsPow(clamp(1 - ac.pos().distanceTo(w.p) / 45000, 0, 1), 1.3), env = t < 3 ? 1 : t < 45 ? 0.22 + 0.78 * jsm::exp(-(t - 3) / 9) : std::max(0.0, 0.22 * (51 - t) / 6);
    strength = std::max(strength, near * env * (empLate ? 0.12 + 0.88 * clamp((t - 5) / 2, 0, 1) : 1));
  }
  return strength;
}
std::string Sim::nukePowerDropout(Aircraft& ac, double strength) {
  if (strength <= 0) { empPowerDropouts.erase(&ac); return {}; }
  auto it = empPowerDropouts.find(&ac);
  if (it == empPowerDropouts.end() || time >= it->second.next) {
    const double duration = 0.10 + mathRandom() * 0.34 * strength, recovery = 0.65 + mathRandom() * 0.55 + (1 - strength) * 2.2;
    it = empPowerDropouts.insert_or_assign(&ac, EmpDrop{ time + duration, time + duration + recovery, mathRandom() < 0.5 ? "throttle" : "brake" }).first;
  }
  return time < it->second.until ? it->second.channel : std::string();
}
const Vector3& Sim::nukeGust(Aircraft& ac, double dt) {
  EmpGust& g = empGusts.try_emplace(&ac, EmpGust{ 0, {}, {} }).first->second;
  if (time >= g.end) {
    g.end = time + 0.18 + mathRandom() * 0.58;
    const double x = mathRandom() * 2 - 1, y = mathRandom() * 2 - 1, z = mathRandom() * 2 - 1; g.target.set(x, y, z);
  }
  return g.current.lerp(g.target, 1 - jsm::exp(-dt * 21));
}
ControlInput Sim::nukeInput(Aircraft& ac, const ControlInput& raw, double dt) {
  const double emp = nukeInterference(ac); const std::string cut = nukePowerDropout(ac, emp); const double att = ac.def->flyByWire ? emp : 0; Vector3 g; if (att > 0) g = nukeGust(ac, dt);
  if (emp <= 0) return raw;
  ControlInput in = raw; const double response = 1 - 0.75 * att, shake = std::sqrt(att);
  in.pitch = clamp(raw.pitch * response + g.x * 1.5 * shake, -1, 1); in.roll = clamp(raw.roll * response + g.z * 2.1 * shake, -1, 1); in.yaw = clamp(raw.yaw * response + g.y * 1.8 * shake, -1, 1);
  in.autoLevel = raw.autoLevel && att < 0.08; if (cut == "throttle") in.throttle = raw.throttle * (1 - 0.8 * emp); if (cut == "brake") in.brake = raw.brake * (1 - 0.8 * emp);
  return in;
}

} // namespace sim
} // namespace azr
