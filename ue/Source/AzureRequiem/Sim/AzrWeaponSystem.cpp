// src/combat/WeaponSystem.ts 的實作（還沒接的部分見 AzrWeaponSystem.h 開頭說明）
#include "AzrWeaponSystem.h"
#include "AzrAircraft.h"
#include "AzrTerrain.h"
#include "AzrM3Geo.h"
#include "AzrS2State.h"
#include "AzrSim.h"
#include <algorithm>

namespace azr {
namespace sim {

static Vector3 _los;

WeaponSystem::WeaponSystem(Aircraft* o, const UnitLoadout& lo) {
  owner = o;
  gunAmmo = owner->def->gunAmmo;
  auto add = [&](const char* kind, const std::string* id) {
    if (!id || id->empty() || !WEAPONS(*id)) return;
    const WeaponDefinition* def = WEAPONS(*id);
    // 我方使用敵方機種時，標準飛彈攜帶量拉到至少 132 枚
    const double baseStd = owner->faction == "ally" && !owner->def->hasFactionAvailability("ally")
      ? std::max(132.0, owner->def->standardMissiles.count) : owner->def->standardMissiles.count;
    const double ammo = std::string(kind) == "std" ? jsRound(baseStd * (def->ammo / WEAPONS("MSL")->ammo)) : def->ammo;
    WeaponSlot s; s.kind = kind; s.def = def; s.ammo = ammo; s.maxAmmo = ammo; s.rails.assign(size_t(def->rails), 0.0);
    slots.push_back(std::move(s));
  };
  add("std", &lo.std);
  add("sp1", lo.sp1 ? &*lo.sp1 : nullptr);
  add("sp2", lo.sp2 ? &*lo.sp2 : nullptr);
}

WeaponSlot* WeaponSystem::slotOf(const std::string& kind) {
  for (auto& s : slots) if (s.kind == kind) return &s;
  return nullptr;
}

void WeaponSystem::cycle() {
  // 網頁版：(selected + 1) % 0 = NaN → slots[NaN] 不存在 → 不動
  if (slots.empty()) return;
  select((selected + 1) % int(slots.size()));
}

void WeaponSystem::select(int i) {
  if (i == selected || i < 0 || size_t(i) >= slots.size()) return;
  selected = i; locks.clear();
}

int WeaponSystem::readyRails(const WeaponSlot* slot) const {
  if (!slot) slot = current();
  int n = 0;
  for (double t : slot->rails) if (t <= 0) n++;
  return int(std::min(double(n), slot->ammo));
}

bool WeaponSystem::hasLock(const Aircraft* target) const {
  for (const auto& l : locks) if (l.locked && (!target || l.target == target)) return true;
  return false;
}

double WeaponSystem::lockRange(const WeaponSlot* slot) const {
  if (!slot) slot = current();
  return slot->def->lockRange * owner->def->sensor.lockRangeMul * lockMul;
}

bool WeaponSystem::canTarget(const Aircraft& t, const WeaponSlot* slot) const {
  if (!slot) slot = current();
  return !(slot->def->airOnly && t.ground && !t.bossPart);      // Stingray 是空中目標，對空飛彈也能鎖
}

bool WeaponSystem::inEnvelope(const Aircraft& t, const WeaponSlot* slot) const {
  if (!slot) slot = current();
  if (!t.active() || !canTarget(t, slot)) return false;
  const Aircraft& o = *owner;
  if (t.bossPart && belowStingray(o.pos().y)) return false;      // 在 Stingray 本體下方鎖不到它的任何部位
  _los.subVectors(t.pos(), o.pos());
  const double d = _los.length();
  if (d > lockRange(slot) || d < 1) return false;
  if (_los.dot(o.state.fwd) / d < jsm::cos(std::min(85.0, slot->def->lockCone * coneMul) * DEG)) return false;
  return lineOfSight(o.pos().x, o.pos().y, o.pos().z, t.pos().x, t.pos().y, t.pos().z);      // 被地形遮蔽就無法鎖定
}

double WeaponSystem::angleTo(const Aircraft& t) const {
  _los.subVectors(t.pos(), owner->pos()).normalize();
  return jsm::acos(clamp(_los.dot(owner->state.fwd), -1, 1));
}

Vector3& laserOrigin(const Aircraft& owner, Vector3& out) {
  const auto& nose = owner.def->noseTip;
  if (nose && *nose != 0) out.set(0, -0.35, *nose - 0.3);
  else out.set(0, -1.15, -2.2).multiplyScalar(owner.def->scale);
  return out.applyQuaternion(owner.state.quat).add(owner.pos());
}
double laserHitRadius(const Aircraft& owner, const Aircraft& target, const WeaponDefinition& weapon, double along) {
  return (target.radius() * 0.8 + weapon.fuseRadius + along * 0.004) * (owner.isPlayer ? std::sqrt(std::max(0.01, COMMON().tlsArea)) : 1);
}

// ------------------------------------------------------------------ 每一步
void WeaponSystem::update(double dt, Sim& sim) {
  Aircraft* o = owner;
  if (slots.empty()) return;      // 網頁版一定有標準飛彈；沒有兵裝槽時 current 不存在
  // 【待接】sim.sw：裝填加快（reloadRate）、被干擾不能開火（jammed）、鎖定圓錐（coneMul）
  for (auto& s : slots) for (double& r : s.rails) if (r > 0) r = std::max(0.0, r - dt);
  WeaponSlot& cur = *current();
  coneMul = 1;
  // ---- 鎖定 ----
  std::vector<Aircraft*> cand;
  if (cur.ammo > 0) {
    if (cur.def->multiLock > 1) {
      std::vector<Aircraft*> hs;
      for (Aircraft* h : o->isPlayer ? sim.targetsOf(*o) : sim.hostilesOf(*o)) if (inEnvelope(*h, &cur)) hs.push_back(h);
      std::stable_sort(hs.begin(), hs.end(), [&](Aircraft* a, Aircraft* b) { return angleTo(*a) < angleTo(*b); });
      auto it = o->target ? std::find(hs.begin(), hs.end(), o->target) : hs.end();
      if (it != hs.end()) { hs.erase(it); hs.insert(hs.begin(), o->target); }
      if (double(hs.size()) > cur.def->multiLock) hs.resize(size_t(cur.def->multiLock));
      cand = std::move(hs);
    } else if (o->target && inEnvelope(*o->target, &cur)) cand.push_back(o->target);
  }
  // 匿蹤機消失中（玩家：框已經消失；AI：只要消失中）鎖不到，鎖定進度開始流失
  for (size_t i = cand.size(); i-- > 0;) if (o->isPlayer ? cand[i]->hidden : cand[i]->cloakT > 0) cand.erase(cand.begin() + long(i));
  // 【待接】sim.sw.lockBlocked（WRAITH）
  const double rate = 1 / (cur.def->lockTime * o->def->sensor.lockTimeMul);
  // 多目標兵裝：第一個目標鎖定之後，其餘目標用較短的鎖定時間
  const double rateNext = cur.def->lockTimeNext && *cur.def->lockTimeNext != 0 ? 1 / (*cur.def->lockTimeNext * o->def->sensor.lockTimeMul) : rate;
  for (size_t i = locks.size(); i-- > 0;) {
    LockState& l = locks[i];
    if (std::find(cand.begin(), cand.end(), l.target) != cand.end()) continue;
    l.progress -= dt * 2.5; l.locked = false;
    if (l.progress <= 0 || !l.target->active()) locks.erase(locks.begin() + long(i));
  }
  auto find = [&](Aircraft* t) { return std::find_if(locks.begin(), locks.end(), [&](const LockState& l) { return l.target == t; }); };
  // 多目標兵裝一次只推進一個鎖定：先把進行中的那一個鎖完，再換下一個
  auto prog = [&](Aircraft* t) { auto l = find(t); return l == locks.end() ? 0.0 : l->progress; };
  if (cand.size() > 1) std::stable_sort(cand.begin(), cand.end(), [&](Aircraft* a, Aircraft* b) { return prog(a) > prog(b); });
  bool busy = false;
  for (Aircraft* t : cand) {
    auto l = find(t);
    if (l == locks.end()) { LockState n; n.target = t; locks.push_back(n); l = locks.end() - 1; }
    const double mul = t->isPlayer && o->faction == "enemy" ? sim.diff.lockTimeVsPlayer : 1;      // 【待接】× sim.sw.lockTimeMul
    if (l->progress < 1) { if (busy) continue; busy = true; }
    bool other = false;
    for (const auto& x : locks) if (&x != &*l && x.locked) other = true;
    const double r = other ? rateNext : rate;
    l->progress = std::min(1.0, l->progress + (dt * r) / mul);
    const bool was = l->locked;
    l->locked = l->progress >= 1;
    if (l->locked && !was && o->isPlayer) { SimEvent e = SimEvent::of("lockOn"); e.target = t; sim.emit(std::move(e)); }
  }
  // ---- 機砲 ----
  gunFiring = o->cmdGun && gunAmmo > 0;
  gunTimer -= dt;
  if (gunFiring) {
    int guard = 0;
    while (gunTimer <= 0 && gunAmmo > 0 && guard++ < 4) { spawnBullet(sim); gunTimer += 1 / GUN().rof; }      // 【待接】× sim.sw.gunRate
  } else if (gunTimer < 0) gunTimer = 0;
  // ---- 飛彈 ----
  if (o->cmdFire) fire(sim);
  // ---- 戰術雷射 ----
  updateLaser(dt, sim);
  // ---- 電磁砲連發 ----
  if (burst) {
    burst->t -= dt;
    if (o->plasmaOn()) burst.reset();
    while (burst && burst->t <= 0) {
      spawnSlug(sim, *burst->slot);
      burst->left--;
      const double gap = burst->slot->def->burstGap.value_or(0); burst->t += gap != 0 ? gap : 0.1;
      if (burst->left <= 0 || burst->slot->ammo <= 0) burst.reset();
    }
  }
}

/** (rand × 散布, rand × 散布)：網頁版由左到右各抽一次 */
static void spreadXY(double& x, double& y) { x = rand(-1, 1) * GUN().spread; y = rand(-1, 1) * GUN().spread; }

void WeaponSystem::spawnBullet(Sim& sim) {
  Aircraft* o = owner;
  if (!infiniteGun) gunAmmo--;
  o->stats.gunFired++;
  const Vec3a& g = o->def->visualEffectsAnchors.gun;
  Vector3 pos(g[0], g[1], g[2]);
  pos.multiplyScalar(o->def->scale).applyQuaternion(o->state.quat).add(o->pos());
  double sx, sy; spreadXY(sx, sy);
  Vector3 dir(sx, sy, -1), aim, los;
  dir.normalize().applyQuaternion(o->state.quat);
  // 玩家瞄準輔助：準星已經很接近目標時，砲彈直接射向正確的前置點（仍保留散布）
  Aircraft* tg = o->target;
  Aircraft* at = o->isPlayer && tg && tg->active() && !tg->plasmaOn() ? tg : nullptr;
  const double d2 = at ? at->pos().distanceToSquared(o->pos()) : INF;
  const double reach = GUN().range * GUN().reticleRange, close = GUN().range * 1.05;
  const bool inReticleRange = d2 < reach * reach;
  const auto& ga = o->gunAim;
  if (at && inReticleRange && GUN().track > 0 && ga.target == at && sim.time - ga.t < 0.25) {
    // 機砲追瞄：準星在前置點上 → 每一發都重新算前置點射過去；準星貼在框邊 → 朝準星的方向射
    if (ga.on) { gunSolution(*o, *at, aim); los.subVectors(aim, pos).normalize(); }
    else los.copy(ga.local).applyQuaternion(o->state.quat).normalize();
    spreadXY(sx, sy); dir.set(sx, sy, 0).add(los).normalize();
  } else if (at && inReticleRange && GUN().assistDeg > 0 && d2 < close * close) {
    gunSolution(*o, *at, aim);
    los.subVectors(aim, pos).normalize();
    if (jsm::acos(clamp(los.dot(o->state.fwd), -1, 1)) < GUN().assistDeg * DEG) { spreadXY(sx, sy); dir.set(sx, sy, 0).add(los).normalize(); }
  }
  Bullet b;
  b.pos = pos; b.prev = pos; b.owner = o;
  b.vel.copy(dir).multiplyScalar(GUN().bulletSpeed).add(o->vel());
  sim.bullets.push_back(b);
  SimEvent e = SimEvent::of("gun"); e.owner = o; sim.emit(std::move(e));
}

void WeaponSystem::updateLaser(double dt, Sim& sim) {
  Aircraft* o = owner; Laser& L = laser; WeaponSlot* slot = current(); const WeaponDefinition* d = slot ? slot->def : nullptr;
  auto stop = [&] {
    if (L.on) {
      L.on = false; L.power = 0;
      SimEvent e = SimEvent::of("laserEnd"); e.owner = o; sim.emit(std::move(e));
      if (slot && d->kind == "laser") slot->rails[0] = d->reload;
    }
    if (L.hit && L.dmg > 0) { sim.damage(*L.hit, L.dmg, o, "TLS"); L.dmg = 0; }
    L.hit = nullptr; L.surf.clear();
  };
  if (!d || d->kind != "laser" || !o->active() || o->plasmaOn()) {
    if (L.on) for (auto& s : slots) if (s.def->kind == "laser") { s.rails[0] = s.def->reload; break; }
    stop(); return;
  }
  // 按一下：開始照射（有彈、冷卻完畢）
  if (o->cmdFire && !L.on) {
    if (slot->ammo > 0 && slot->rails[0] <= 0) {
      slot->ammo--; o->stats.mslFired++; L.on = true; L.t = 0; L.dmg = 0; L.dmgT = 0;
      SimEvent e = SimEvent::of("laserStart"); e.owner = o; sim.emit(std::move(e));
    } else if (o->isPlayer) { SimEvent e = SimEvent::of("noFire"); e.reason = slot->ammo <= 0 ? "EMPTY" : "RELOADING"; sim.emit(std::move(e)); }
  }
  if (!L.on) return;
  L.t += dt;
  const double burn = d->burnTime;
  if (L.t >= burn) { stop(); return; }
  L.power = std::min(1.0, L.t / 0.35) * std::min(1.0, (burn - L.t) / 0.25);
  laserOrigin(*o, L.start);
  const Vector3 dir(o->state.fwd);
  const double range = lockRange(slot);
  // 地面／海面：先每 40 公尺粗找，再二分法找到精確的落點
  auto surf = [&](double t) { Vector3 q(L.start); q.addScaledVector(dir, t); return q.y - std::max(0.0, terrainHeight(q.x, q.z)); };
  double len = range; bool groundHit = false;
  for (double t = 40; t <= range; t += 40) {
    if (surf(t) >= 0) continue;
    double lo = t - 40, hi = t;
    for (int k = 0; k < 10; k++) { const double m = (lo + hi) / 2; if (surf(m) < 0) hi = m; else lo = m; }
    len = hi; groundHit = true; break;
  }
  Aircraft* hit = nullptr; double best = len;
  std::vector<Aircraft*> cands = o->isPlayer ? sim.targetsOf(*o) : sim.hostilesOf(*o);
  if (o->isPlayer) cands.insert(cands.end(), sim.hitProxies.begin(), sim.hitProxies.end());
  for (Aircraft* ac : cands) {
    if (!ac->active() || sim.aceImmuneTo(*ac, o) || ac->faction == o->faction) continue;
    if (ac->bossPart && ac->isHull() && !ac->proxyOf) continue;
    Vector3 q; q.subVectors(ac->pos(), L.start);
    const double along = q.dot(dir);
    if (along <= 0 || along >= best) continue;
    const double perp2 = q.lengthSq() - along * along, r = laserHitRadius(*o, *ac, *d, along);
    if (perp2 < r * r) { best = along; hit = ac; }
  }
  if (hit && hit->proxyOf) {      // 光束先碰到 Stingray 的命中判定球：直徑範圍內再往前有這個階段打得壞的部件，就算打中部件
    double pa = best + hit->radius() * 2; Aircraft* pb = nullptr;
    for (Aircraft* ac : sim.ground) {
      if (!ac->bossPart || ac->isHull() || !ac->active() || (sim.s2 && !sim.s2->partAllowed(static_cast<const BossPart&>(*ac)))) continue;
      Vector3 q; q.subVectors(ac->pos(), L.start);
      const double along = q.dot(dir); if (along <= 0 || along >= pa) continue;
      const double r = laserHitRadius(*o, *ac, *d, along);
      if (q.lengthSq() - along * along < r * r) { pa = along; pb = ac; }
    }
    if (pb) { hit = pb; best = pa; }
  }
  L.end.copy(L.start).addScaledVector(dir, best);
  L.surf = hit ? "air" : groundHit ? (terrainHeight(L.end.x, L.end.z) > 0.5 ? "ground" : "sea") : "";
  if (hit != L.hit) { if (L.hit && L.dmg > 0) sim.damage(*L.hit, L.dmg, o, "TLS"); L.dmg = 0; L.dmgT = 0; L.hit = hit; if (hit) o->stats.mslHits++; }
  if (hit) {
    L.dmg += d->damage * (o->isPlayer ? COMMON().tlsDamage : 1) * L.power * dt; L.dmgT += dt;
    if (L.dmgT >= 0.1) { sim.damage(*hit, L.dmg, o, "TLS"); L.dmg = 0; L.dmgT = 0; if (!hit->active()) L.hit = nullptr; }
  }
}

void WeaponSystem::spawnSlug(Sim& sim, WeaponSlot& slot) {
  Aircraft* o = owner; const WeaponDefinition* d = slot.def;
  if (slot.ammo <= 0) return;
  slot.ammo--; o->stats.mslFired++;
  const Vec3a& g = o->def->visualEffectsAnchors.gun;
  Vector3 pos(g[0], g[1] - 0.4, g[2] - 1);
  pos.multiplyScalar(o->def->scale).applyQuaternion(o->state.quat).add(o->pos());
  Vector3 dir(o->state.fwd), out;
  // 微量的自動瞄準（約 2 度）：前置點在機鼻 2 度內 → 直接射向前置點；2～4 度 → 往前置點修正 2 度；再遠就照機鼻直射
  const double ASSIST = 2 * DEG;
  auto leadDir = [&](Aircraft& t, Vector3& res) -> double {
    Vector3 los, aim; los.subVectors(t.pos(), pos); const double dist = los.length();
    if (dist > lockRange(&slot) || dist < 30) return INF;
    double tof = dist / (d->speed + 1e-3);
    aim.copy(t.vel()).sub(o->vel()).multiplyScalar(tof).add(t.pos());
    tof = aim.distanceTo(pos) / d->speed;
    aim.copy(t.vel()).sub(o->vel()).multiplyScalar(tof).add(t.pos());
    res.subVectors(aim, pos).normalize();
    return jsm::acos(clamp(res.dot(o->state.fwd), -1, 1));
  };
  Aircraft* best = nullptr; double bestA = 2 * ASSIST;
  std::vector<Aircraft*> cand = sim.hostilesOf(*o);
  if (o->target && o->target->active() && canTarget(*o->target, &slot)) cand.insert(cand.begin(), o->target);
  for (Aircraft* t : cand) {
    if (!t->active() || !canTarget(*t, &slot)) continue;
    const double a = leadDir(*t, out);
    if (a < bestA) { bestA = a; best = t; }
    if (t == o->target && best == t) break;      // 選定的目標在範圍內：優先
  }
  if (best && lineOfSight(pos.x, pos.y, pos.z, best->pos().x, best->pos().y, best->pos().z)) {
    leadDir(*best, out);
    if (bestA <= ASSIST) dir.copy(out); else rotateToward(dir, out, ASSIST);
    if (!o->isPlayer) {
      const double e = (0.25 + 0.6 / std::max(0.2, o->aiAccuracy)) * DEG;
      dir.x += rand(-1, 1) * e; dir.y += rand(-1, 1) * e; dir.z += rand(-1, 1) * e; dir.normalize();
    }
  }
  Slug s; s.pos = pos; s.prev = pos; s.start = pos; s.owner = o; s.def = d;
  s.vel.copy(dir).multiplyScalar(d->speed * mslSpeedMul).add(o->vel());
  sim.slugs.push_back(s);
  SimEvent e = SimEvent::of("rail"); e.owner = o; e.pos = pos; e.dir = Vector3(s.vel).normalize(); sim.emit(std::move(e));
}

int WeaponSystem::fire(Sim& sim) {
  Aircraft* o = owner; WeaponSlot& cur = *current();
  auto refuse = [&] { if (o->isPlayer) { SimEvent e = SimEvent::of("noFire"); e.reason = cur.ammo <= 0 ? "EMPTY" : "RELOADING"; sim.emit(std::move(e)); } return 0; };
  if (o->plasmaOn()) return 0;               // 電漿匿蹤中只能用機砲
  if (cur.def->kind == "laser") return 0;    // 戰術雷射由 updateLaser 處理
  if (cur.def->kind == "sw") return 0;       // 【待接】特殊兵裝：sim.sw.activate
  const int ready = readyRails(&cur);
  if (ready <= 0) return refuse();
  if (cur.def->kind == "rail") {
    if (burst) return 0;
    const int idx = nextReadyRail(cur); if (idx < 0) return 0;
    cur.rails[size_t(idx)] = cur.def->reload;
    const double n = cur.def->burst.value_or(0);
    burst = Burst{ &cur, n != 0 ? int(n) : 1, 0 };
    return 1;
  }
  std::vector<Aircraft*> targets;
  for (const auto& l : locks) if (l.locked) targets.push_back(l.target);
  if (targets.empty()) targets.push_back(nullptr);
  const size_t most = cur.def->multiLock > 1 ? size_t(ready) : 1;
  if (targets.size() > most) targets.resize(most);
  int n = 0;
  for (Aircraft* t : targets) {
    const int idx = nextReadyRail(cur);
    if (idx < 0 || cur.ammo <= 0) break;
    cur.rails[size_t(idx)] = cur.def->reload; cur.ammo--;
    const auto& py = o->def->visualEffectsAnchors.pylons;
    const Vec3a& p = py[size_t(railToggle++) % py.size()];
    Vector3 pos(p[0], p[1] - 0.6, p[2]);
    pos.multiplyScalar(o->def->scale).applyQuaternion(o->state.quat).add(o->pos());
    std::shared_ptr<WeaponDefinition> own;
    if (mslSpeedMul != 1) { own = std::make_shared<WeaponDefinition>(*cur.def); own->speed *= mslSpeedMul; own->accel *= mslSpeedMul; }
    Missile* m = sim.make<Missile>(own ? own.get() : cur.def, o, t, pos, &sim);
    m->defOwned = own;
    sim.missiles.push_back(m);
    o->stats.mslFired++;
    SimEvent e = SimEvent::of("launch"); e.owner = o; e.missile = m; e.weapon = cur.def; sim.emit(std::move(e));
    n++;
  }
  return n;
}
int WeaponSystem::nextReadyRail(const WeaponSlot& s) const {
  for (size_t i = 0; i < s.rails.size(); i++) if (s.rails[i] <= 0) return int(i);
  return -1;
}

// ------------------------------------------------------------------ 熱焰彈
Flare::Flare(Aircraft* o) : id(nextEntityId()), owner(o) {}
void Flare::update(double dt) {
  age += dt;
  vel.multiplyScalar(jsm::exp(-1.6 * dt));
  vel.y -= 9.81 * 0.7 * dt;
  pos.addScaledVector(vel, dt);
  if (age > FLARE().life || pos.y < terrainHeightAt(pos.x, pos.y, pos.z)) alive = false;
}

bool deployFlares(Aircraft& ac, Sim& sim, Aircraft* protect) {
  if (ac.flares <= 0 || ac.flareCooldown > 0 || !ac.active()) return false;
  ac.flares--; ac.flareCooldown = FLARE().cooldown; ac.stats.flaresUsed++;
  std::vector<Flare*> spawned;
  for (int i = 0; i < 4; i++) {
    Flare* f = sim.make<Flare>(&ac);
    f->pos.copy(ac.pos()).addScaledVector(ac.state.up, -2);
    const double side = (i % 2 ? 1 : -1) * (30 + i * 12);
    f->vel.copy(ac.vel()).multiplyScalar(0.55).addScaledVector(ac.state.right, side).addScaledVector(ac.state.up, -35 - i * 6);
    sim.flares.push_back(f); spawned.push_back(f);
  }
  for (Missile* m : sim.missiles) {
    if (!m->alive) continue;
    // 掩護：僚機貼在被保護的飛機附近放熱焰彈，追那架飛機的飛彈也有機會被誘開（效果打八折）
    const bool cover = protect && m->target == protect && protect->active() && ac.pos().distanceToSquared(protect->pos()) < 2500.0 * 2500;
    if (m->target != &ac && !cover) continue;
    const double d = m->pos.distanceTo(cover ? protect->pos() : ac.pos());
    double chance = FLARE().baseDecoyChance * (1 - m->def->flareResist) * (cover ? 0.8 : 1);
    if (m->owner->faction == "ally" && sim.inEcm(ac.pos())) chance *= GROUND().ship.ecmFlare;
    if (d < FLARE().tooLateDistance) chance *= 0.25;      // 太晚才放
    else if (d > 2200) chance *= 0.7;                     // 太早放，飛彈有機會重新辨識
    if (mathRandom() < chance) {
      m->decoy = spawned[size_t(std::floor(mathRandom() * double(spawned.size())))];
      m->target = nullptr;
      if (m->owner->isPlayer || ac.isPlayer || cover) { SimEvent e = SimEvent::of("decoyed"); e.missile = m; e.by = &ac; e.cover = cover; sim.emit(std::move(e)); }
    }
  }
  SimEvent e = SimEvent::of("flare"); e.owner = &ac; sim.emit(std::move(e));
  return true;
}

// ------------------------------------------------------------------ 飛彈
Missile::Missile(const WeaponDefinition* d, Aircraft* o, Aircraft* t, const Vector3& at, Sim* sim) : id(nextEntityId()), def(d), owner(o), target(t) {
  pos.copy(at); prev.copy(at);
  dir.copy(o->state.fwd);
  speed = o->state.speed + 20;
  guided = t != nullptr; firstTarget = t;
  if (t && (sim ? sim->wingFeints(*t) : t->ace && t->faction == "enemy") && o->faction == "ally" && !o->isPlayer) {
    // 僚機打敵方王牌：照常緊追，但瞄準旁邊十幾公尺，最後擦身而過
    const double hitP = t->pilot == "TYRANT" ? clamp(o->aiAccuracy, 0, 1) : 0;
    if (mathRandom() >= hitP) {
      const double a = mathRandom() - 0.5, b = mathRandom() - 0.5, c = mathRandom() - 0.5;
      Vector3 side(a, b, c);
      if (side.lengthSq() < 1e-4) side.set(1, 0.3, 0);
      Feint f; f.side = side.normalize(); f.miss = t->radius() + 9 + mathRandom() * 8;
      feint = f;
    }
  }
}

static void boom(Sim& sim, const Vector3& p, double size, Aircraft* hitUnit = nullptr) {
  SimEvent e = SimEvent::of("explosion"); e.pos = p; e.size = size; e.isMissile = true; e.hitUnit = hitUnit; sim.emit(std::move(e));
}

/** MPBM 的廣域爆炸：半徑內所有敵對目標依距離受傷；不傷自己與友軍 */
void Missile::burstAt(Sim& sim, const std::string& why) {
  const WeaponDefinition* d = def;
  const double R = d->burstRadius.value_or(0), b0 = d->damage, b1 = d->burstDmg ? (*d->burstDmg)[1] : d->damage * 0.4;
  alive = false;
  if (d->nuke) { sim.nukeStrike(pos, *owner, *d); outcome = why; hitPart = "burst"; return; }      // 核彈：傷害由衝擊波掃過時計算
  SimEvent e = SimEvent::of("explosion"); e.pos = pos; e.size = 3; e.isMissile = true; e.mpbm = R; e.owner = owner; sim.emit(std::move(e));
  int hits = 0;
  for (Aircraft* ac : sim.hitList.empty() ? sim.aircraft : sim.hitList) {
    if (!ac->active() || ac->faction == owner->faction || sim.aceImmuneTo(*ac, owner)) continue;
    const double dist = std::max(0.0, pos.distanceTo(ac->pos()) - ac->radius() * 0.5);
    if (dist > R) continue;
    hits++;
    sim.damage(*ac, b0 + (b1 - b0) * clamp(dist / R, 0, 1), owner, d->name, "burst");
  }
  if (hits) { outcome = "hit"; hitPart = "burst"; owner->stats.mslHits++; } else outcome = why == "hit" ? "miss" : why;
}

/** 線段 a → b 上離 c 最近的比例（0～1）；近炸判斷用 */
static double closestU(const Vector3& a, const Vector3& seg, const Vector3& c) {
  const double L2 = seg.lengthSq();
  if (L2 <= 1e-6) return 1;
  Vector3 q; q.subVectors(c, a);
  return clamp(q.dot(seg) / L2, 0, 1);
}

void Missile::update(double dt, Sim& sim) {
  if (swSuspend > 0) { swSuspend -= dt; prev.copy(pos); return; }
  age += dt;
  const WeaponDefinition& d = *def;
  const bool wide = d.burstRadius && *d.burstRadius != 0;
  if (age < d.burnTime) speed = std::min(std::max(d.speed, speed), speed + d.accel * dt);
  else speed -= (18 + 0.00004 * speed * speed) * dt;

  // ---- 導引 ----
  auto lost = [&] { SimEvent e = SimEvent::of("missileLost"); e.missile = this; sim.emit(std::move(e)); };
  if (target && !target->active()) { target = nullptr; outcome = "lost"; }
  // 匿蹤機從雷達上消失 → 追蹤性武器失去目標，之後直線飛行
  if (target && target->faction != owner->faction && (owner->isPlayer ? target->hidden : target->cloakT > 0) && !sim.hasturDodges(*target, owner)) { lost(); target = nullptr; outcome = "lost"; feint.reset(); }
  if (decoy && !decoy->alive) { decoy = nullptr; outcome = "decoyed"; }
  if (decoy || target) {
    const Vector3 tp(decoy ? decoy->pos : target->pos());
    Vector3 los, aim; los.subVectors(tp, pos);
    const double dist = los.length();
    los.multiplyScalar(1 / std::max(dist, 0.01));
    const double off = jsm::acos(clamp(los.dot(dir), -1, 1));
    // 第三關友軍打 Hastur 的飛彈：一路緊追，接近到 dudR（140～360 m）時失去導引，偏開幾度後直線飛走（不引爆）
    const bool dodge = target && !decoy && sim.hasturDodges(*target, owner);
    if (dodge) {
      if (dudR == 0) dudR = 140 + mathRandom() * 220;
      if (dist < dudR) {
        const double a = mathRandom() - 0.5, b = mathRandom() - 0.5, c = mathRandom() - 0.5; Vector3 o(a, b, c);
        o.addScaledVector(dir, -o.dot(dir)); if (o.lengthSq() < 1e-6) o.set(0, 1, 0);
        aim.copy(dir).addScaledVector(o.normalize(), jsm::tan((4 + mathRandom() * 4) * DEG)).normalize();
        rotateToward(dir, aim, 20 * DEG);
        target = nullptr; outcome = "lost";
      }
    }
    if (!target && !decoy) { /* 失去導引：直線飛行 */ }
    else if (age > 0.5 && off > d.seekerFov * DEG && !dodge) {
      if (target) lost();      // 目標離開尋標器視角 → 失鎖，之後直線飛行
      target = nullptr; decoy = nullptr; outcome = "lost";
    } else {
      if (target) {
        const double tgo = clamp(dist / std::max(speed, 150.0), 0, 3.5);
        aim.copy(target->vel()).multiplyScalar(tgo * 0.92).add(tp);
        if (feint && !decoy) {
          Vector3 o(feint->side); o.addScaledVector(los, -feint->side.dot(los));
          if (o.lengthSq() > 1e-6) aim.addScaledVector(o.normalize(), feint->miss);
        }
        aim.sub(pos).normalize();
      } else aim.copy(los);
      const double authority = clamp(speed / d.speed, 0.5, 1) * (age < 0.3 ? 0.2 : 1);
      double homing = target && target->isPlayer ? sim.diff.homingVsPlayer : 1;
      const bool vsAce = firstTarget && sim.wingFeints(*firstTarget) && owner->faction == "ally";
      if (!owner->isPlayer && !vsAce && !sure) homing *= jsm::pow(clamp(owner->aiAccuracy, 0.03, 1.6), 1.2);
      if (sure) homing = std::max(homing, 3.0);
      if (dodge) homing = std::max(homing, 2.5);
      if (owner->faction == "ally" && target && sim.inEcm(target->pos())) homing *= GROUND().ship.ecmHoming;
      if (target && target->faction != owner->faction && sim.isStealth(*target)) homing *= COMMON().stealthHoming;
      const double turned = rotateToward(dir, aim, d.turnRate * DEG * authority * homing * dt);
      speed -= turned * speed * 0.32 * clamp(30 / d.turnRate, 0.25, 1);      // 轉向耗能
    }
  }
  prev.copy(pos);
  pos.addScaledVector(dir, speed * dt);
  flown += speed * dt;
  const std::string idle = outcome == "flying" ? "miss" : outcome;
  if (d.maxRange && *d.maxRange != 0 && flown >= *d.maxRange) {
    if (wide) { burstAt(sim, idle); return; }
    alive = false; outcome = idle; boom(sim, pos, 0.35); return;
  }

  // ---- 近炸引信：對途中任何敵對飛機（與地面、艦艇單位）都有效 ----
  if (!swNoHit) for (Aircraft* ac : sim.hitList.empty() ? sim.aircraft : sim.hitList) {
    if (!ac->active() || ac->faction == owner->faction) continue;
    if (sim.aceImmuneTo(*ac, owner)) continue;
    if (feint && ac == firstTarget) continue;
    if (target && target->bossPart && !target->isHull() && target->active() && ac != target && ac->bossPart) continue;      // 鎖定 Stingray 的某個部件時，只對那個部件引爆
    if (!ac->bossPart && !ac->cloakManual && (owner->isPlayer ? ac->hidden : ac->cloakT > 0)) continue;                      // 從雷達上消失的匿蹤機，近炸引信也感應不到
    const Aircraft* tb = target ? target : firstTarget;
    const double guardR = ac->s2Guard && tb && tb->bossPart ? 120 : 0;
    if (!segmentSphere(prev, pos, ac->pos(), d.fuseRadius + ac->radius() * 0.5 + guardR)) continue;
    if (wide) { burstAt(sim, "hit"); return; }
    alive = false; outcome = "hit";
    owner->stats.mslHits++;
    boom(sim, pos, 1, ac);
    // 命中部位決定傷害：機艙 100%、機身 70%、機尾 50%、機翼 35%
    hitPart = ac->ground ? "" : hitZone(*ac, prev, dir); hitAc = ac;
    const auto z = HIT_ZONES().find(hitPart);
    sim.damage(*ac, d.damage * (z == HIT_ZONES().end() ? 1 : z->second) * (ac == target || !target ? 1 : 0.85), owner, d.name, hitPart);
    return;
  }
  // ---- 沒有直接碰到，但這一步經過離目標最近的位置：MPBM 在爆炸半徑內引爆、SAAM 在近炸半徑內自爆 ----
  if (target && target->active() && !feint && age > 0.4 && (wide || (d.proxRadius && *d.proxRadius != 0))) {
    Vector3 seg; seg.subVectors(pos, prev);
    const double u = closestU(prev, seg, target->pos());
    if (u < 1) {
      Vector3 at(prev); at.addScaledVector(seg, u);
      const double dist = at.distanceTo(target->pos());
      if (wide && dist < (d.nuke ? 150 : *d.burstRadius) + target->radius() * 0.5) { pos.copy(at); burstAt(sim, "hit"); return; }
      if (d.proxRadius && *d.proxRadius != 0 && dist < *d.proxRadius && !sim.aceImmuneTo(*target, owner)
        && (terrainMap() != "D03" || tunnelBlastDist(at, target->pos(), true) < *d.proxRadius * 1.5)) {      // 第三關：隔著山體（隧道裡外）不會近炸
        const double hitR = d.fuseRadius + target->radius() * 0.5, p0 = d.proxDmg ? (*d.proxDmg)[0] : 0.5, p1 = d.proxDmg ? (*d.proxDmg)[1] : 0.1;
        proxMul = p0 + (p1 - p0) * clamp((dist - hitR) / std::max(1.0, *d.proxRadius - hitR), 0, 1);
        pos.copy(at); alive = false; outcome = "hit"; hitPart = "prox";
        owner->stats.mslHits++;
        boom(sim, pos, 1.15, target);
        hitAc = target; sim.damage(*target, d.damage * proxMul, owner, d.name, "prox");
        return;
      }
    }
  }
  if (decoy && pos.distanceToSquared(decoy->pos) < 40 * 40) {
    if (wide) { burstAt(sim, "decoyed"); return; }
    alive = false; outcome = "decoyed"; boom(sim, pos, 0.6); return;
  }
  double topH = sim.solidTop(pos.x, pos.y, pos.z);
  Vector3 swp;
  if (pos.y > topH + 1 && sim.sweepSolid(prev, pos, swp) >= 0) { pos.copy(swp); topH = std::max(pos.y - 1, sim.solidTop(pos.x, pos.y, pos.z)); }
  if (pos.y <= topH + 1) {
    // 從上方穿過頂端 → 貼在頂端爆炸；從側面撞進去 → 在飛彈實際的位置爆炸
    const double lift = wide ? 2 : 1;
    pos.y = prev.y >= topH - 1 ? topH + lift : std::max(pos.y, groundHeight(pos.x, pos.z) + lift);
    if (wide) { burstAt(sim, "ground"); return; }
    alive = false; outcome = "ground"; boom(sim, pos, 0.8); return;
  }
  if (age > d.life || (age > d.burnTime && speed < 230)) {      // 推進結束後速度過低才自毀
    if (wide) { burstAt(sim, idle); return; }
    alive = false; outcome = idle; boom(sim, pos, 0.35);
  }
}

// ------------------------------------------------------------------ 前置量、命中部位
double gunLeadPoint(const Aircraft& shooter, const Aircraft& target, Vector3& out) {
  double t = 0;
  out.copy(target.pos());
  for (int i = 0; i < 3; i++) {
    t = out.distanceTo(shooter.pos()) / GUN().bulletSpeed;
    out.copy(target.vel()).sub(shooter.vel()).multiplyScalar(t).add(target.pos());
  }
  return t;
}

/** 目標 t 秒後的位移：把加速度拆成轉彎率和沿航向的加減速，照等速轉彎的圓弧分 8 段積分 */
Vector3& predictDisp(const Aircraft& target, double t, Vector3& out) {
  const Vector3& v = target.vel(); const Vector3& a = target.accel; const double vv = v.lengthSq();
  if (vv < 25 || t <= 0) return out.copy(v).multiplyScalar(t).addScaledVector(a, 0.5 * t * t);
  Vector3 axis; axis.crossVectors(v, a).multiplyScalar(1 / vv);
  const double w = axis.length(), at = a.dot(v) / std::sqrt(vv);
  if (w > 1e-6) axis.multiplyScalar(1 / w);
  const int n = 8; const double h = t / n;
  Vector3 p(v), u; Quaternion q;
  out.set(0, 0, 0);
  if (w > 1e-6) q.setFromAxisAngle(axis, w * h);
  for (int i = 0; i < n; i++) {
    out.addScaledVector(p, h * 0.5);
    if (w > 1e-6) p.applyQuaternion(q);
    u.copy(p).normalize(); p.addScaledVector(u, at * h);
    out.addScaledVector(p, h * 0.5);
  }
  return out;
}

double gunSolution(const Aircraft& shooter, const Aircraft& target, Vector3& lead, Vector3* pip) {
  double t = target.pos().distanceTo(shooter.pos()) / GUN().bulletSpeed;
  for (int i = 0; i < 4; i++) {
    predictDisp(target, t, lead);
    lead.addScaledVector(shooter.vel(), -t).add(target.pos());
    t = lead.distanceTo(shooter.pos()) / GUN().bulletSpeed;
  }
  if (pip) {
    Vector3 shell(shooter.state.fwd), disp;
    shell.multiplyScalar(GUN().bulletSpeed * t).add(shooter.pos());
    disp.subVectors(lead, target.pos());
    pip->copy(shell).sub(disp);
  }
  return t;
}

/** 把機體近似成橢球，取飛彈航線最先碰到的那一點，依它在機體座標中的位置分類 */
std::string hitZone(const Aircraft& ac, const Vector3& prev, const Vector3& dir) {
  const double R = ac.radius(), ax = 0.78 * R, ay = 0.3 * R, az = R;
  Quaternion q(ac.state.quat); q.invert();
  Vector3 o, h(dir); o.subVectors(prev, ac.pos()).applyQuaternion(q); h.applyQuaternion(q);
  const double ox = o.x / ax, oy = o.y / ay, oz = o.z / az, dx = h.x / ax, dy = h.y / ay, dz = h.z / az;
  const double a = dx * dx + dy * dy + dz * dz, b = 2 * (ox * dx + oy * dy + oz * dz), c = ox * ox + oy * oy + oz * oz - 1;
  const double disc = b * b - 4 * a * c;
  const double t = disc >= 0 ? std::max(0.0, (-b - std::sqrt(disc)) / (2 * a)) : std::max(0.0, -b / (2 * a));
  const double x = std::fabs(o.x + h.x * t) / R, z = (o.z + h.z * t) / R;
  if (x > 0.28) return "wing";
  if (z < -0.25) return "cockpit";
  if (z > 0.45) return "tail";
  return "fuselage";
}

} // namespace sim
} // namespace azr
