// src/game/Sim.ts 的實作：目前接好「玩家一架、空場或打靶場」需要的部分。
//   已實作：建構（自由飛行）、名單與目標選擇、傷害、擊毀、機砲彈／飛彈／電磁砲彈／熱焰彈的移動與命中、每一步的次序、威脅資訊。
//   還沒接（位置用【待接】標出，次序照網頁版留好）：導演與波次（Director）、AI（AIController）、地面與艦艇開火（updateGround）、
//     特殊兵裝（SpecialWeapons）、第二關（StingrayDirector）、核爆、匿蹤、音爆事件（UE 的音爆由飛機自己做）、重播紀錄。
//   玩家的飛行：遊戲裡由 AAzrJetPawn 每 1/60 秒飛好（手感、撞地、墜毀都在那裡），這裡用 flyPlayer 把狀態抄進來；沒掛 flyPlayer 就照網頁版自己飛。
#include "AzrSim.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

static bool has(const std::vector<Aircraft*>& v, const Aircraft* a) { return std::find(v.begin(), v.end(), a) != v.end(); }

Sim::Sim(const MissionRoster& r) : roster(r) {
  resetEntityIds();
  setTerrainMap(roster.settings.mission == "D02" ? "D02" : "D01");
  resetNukeScars();
  const auto d = DIFFICULTIES().find(roster.settings.difficulty);
  diff = d != DIFFICULTIES().end() ? d->second : DIFFICULTIES().at("normal");
  missileCapOnPlayer = diff.missileCap;
  // 【待接】story／s2：Director、StingrayDirector。現在只有自由飛行：玩家自己一架，沒有僚機、敵機、地面單位
  freeFlight = wideArea = true;
  if (roster.allies.empty()) return;
  const UnitLoadout& lo = roster.allies[0];
  player = make<Aircraft>(&AircraftRegistry::get(lo.aircraft), "ally", lo);
  player->isPlayer = true; player->__sim = this;
  place(*player, -ARENA_HALF * 0.95, 1500, 0, 90);
  player->spawned = true;
  aircraft.push_back(player);
  player->weapons->infiniteGun = diff.infiniteGun != 0;
}
Sim::~Sim() = default;

void Sim::emit(SimEvent e) { events.push_back(std::move(e)); }
void Sim::say(const std::string& kind, const std::string& text) {
  log.push_back({ time, text, kind });
  if (log.size() > 60) log.erase(log.begin());
}
void Sim::place(Aircraft& ac, double x, double y, double z, double headingDeg) {
  ac.state.pos.set(x, std::max(y, terrainHeight(x, z) + 900), z);
  ac.state.setHeading(headingDeg);
  ac.state.speed = ac.def->cruiseSpeed;
  ac.state.vel.copy(ac.state.fwd).multiplyScalar(ac.def->cruiseSpeed);
}
bool Sim::frozen(const Aircraft& ac) const {
  if (_cine && !has(_cine->target, &ac)) return true;
  return cheats.freezeAll ? !ac.isPlayer : cheats.freezeEnemies && ac.faction == "enemy";
}

// ------------------------------------------------------------------ 名單
std::vector<Aircraft*> Sim::allies() const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction == "ally") v.push_back(a); return v; }
std::vector<Aircraft*> Sim::enemies() const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction == "enemy") v.push_back(a); return v; }
std::vector<Aircraft*> Sim::wingmen() const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction == "ally" && !a->isPlayer && a->slot != "raven" && !a->swUnit) v.push_back(a); return v; }
std::vector<Aircraft*> Sim::hostilesOf(const Aircraft& ac) const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction != ac.faction && a->active()) v.push_back(a); return v; }
std::vector<Aircraft*> Sim::friendsOf(const Aircraft& ac) const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction == ac.faction && a->active() && a != &ac) v.push_back(a); return v; }
/** 可以當成目標的敵對單位：敵機＋敵方的地面與艦艇單位（Stingray 的部件只有玩家會去打） */
std::vector<Aircraft*> Sim::targetsOf(const Aircraft& ac) const {
  std::vector<Aircraft*> v = hostilesOf(ac);      // 【待接】s2.partsLocked
  for (auto* g : ground) if (g->faction != ac.faction && g->active() && (ac.isPlayer || !g->bossPart)) v.push_back(g);
  return v;
}
std::vector<Aircraft*> Sim::entities() const { std::vector<Aircraft*> v = aircraft; v.insert(v.end(), ground.begin(), ground.end()); return v; }
bool Sim::inEcm(const Vector3& p) const {
  const double r2 = GROUND().ship.ecmRange * GROUND().ship.ecmRange;
  for (auto* g : ground) {
    if (!g->isShip() || !g->active()) continue;
    const double dx = g->pos().x - p.x, dz = g->pos().z - p.z;
    if (dx * dx + dz * dz < r2) return true;
  }
  return false;
}
double Sim::selectRange(const Aircraft& ac) const {
  const WeaponSlot* w = ac.weapons ? ac.weapons->current() : nullptr;
  return std::max(COMMON().targetRangeFt * 0.3048, w ? w->def->lockRange : 0.0);
}
/** 玩家可以選為目標的敵機（含地面目標）：可選擇距離內；AI 不受此限 */
std::vector<Aircraft*> Sim::selectableOf(const Aircraft& ac) const {
  if (!ac.isPlayer) return hostilesOf(ac);
  const double r = selectRange(ac), r2 = r * r;
  std::vector<Aircraft*> v;      // 【待接】s2：恢復中的部件、在本體下方時選不到
  for (auto* h : targetsOf(ac)) if (h->pos().distanceToSquared(ac.pos()) <= r2 && !h->hidden) v.push_back(h);
  return v;
}
std::vector<Aircraft*> Sim::selectableFor(const Aircraft& ac) const {
  std::vector<Aircraft*> v;
  for (auto* h : selectableOf(ac)) if (ac.weapons->canTarget(*h)) v.push_back(h);
  return v;
}
/** Tyrant 的隊員：就算是 ACE，僚機也照一般敵機的方式攻擊。【待接】story.tyrantWave（沒有導演 = 沒有隊員） */
bool Sim::isCerbEscort(const Aircraft&) { return false; }
bool Sim::wingFeints(const Aircraft& victim) { return victim.ace && victim.faction == "enemy" && !isCerbEscort(victim); }
bool Sim::aceImmuneTo(const Aircraft& victim, const Aircraft* attacker) {
  return wingFeints(victim) && victim.pilot != "TYRANT" && attacker && attacker->faction == "ally" && !attacker->isPlayer;
}
int Sim::enemiesRemaining() const { int n = 0; for (auto* e : enemies()) if (!e->alive && e->wave != 999) n++; return totalEnemies - n; }
int Sim::enemiesOnField() const { int n = 0; for (auto* e : enemies()) if (e->alive && e->wave != 999) n++; return n; }
bool Sim::isStealth(const Aircraft& ac) const { return ac.stealth || ac.pilot == "TYRANT" || ac.def->stealth; }
double Sim::solidTop(double x, double y, double z) const { return terrainHeightAt(x, y, z); }
/** 一步之間穿過的建築：只有第三關有 */
double Sim::sweepSolid(const Vector3&, const Vector3&, Vector3&) { return -1; }

// ------------------------------------------------------------------ 選目標
double Sim::targetScore(const Aircraft& ac, const Aircraft& h) {
  const Vector3& dir = ac.isPlayer && viewDir ? *viewDir : ac.state.fwd;
  Vector3 v; v.copy(h.pos()).sub(ac.pos());
  double d = v.length(); if (d == 0) d = 1;
  const double ang = jsm::acos(std::min(1.0, std::max(-1.0, v.dot(dir) / d))) / DEG;
  // 依角度、距離、價值打分數（越小越優先）：王牌、頭目優先；地面目標只有在 HUD 中央 10° 內才和空中目標同等；30° 外：高價值 → 空中 → 地面
  const bool gnd = h.ground, hv = !h.bossPart && (h.ace || h.boss());
  double sc = ang + (d / 1000) * 0.8;
  if (hv) sc -= ang < 60 ? 22 : 14;
  if (gnd && ang > 10) sc += 35;
  if (ang > 30) sc += 30 + (gnd ? 60 : hv ? -15 : 0);
  return sc;
}
void Sim::sortTargets(const Aircraft& ac, std::vector<Aircraft*>& hs) {
  std::stable_sort(hs.begin(), hs.end(), [&](Aircraft* a, Aircraft* b) { return targetScore(ac, *a) < targetScore(ac, *b); });
}
static SimEvent targetChange(Aircraft* t) { SimEvent e = SimEvent::of("targetChange"); e.target = t; return e; }
/** △：挑最靠近畫面中央的，並略過最近已選過的，連按可輪流選到所有目標 */
void Sim::cycleTarget(Aircraft& ac) {
  auto hs = selectableFor(ac);
  if (hs.empty()) { if (ac.target && !ac.weapons->canTarget(*ac.target)) ac.target = nullptr; return; }
  NextPick r = nextTargetOf(ac, hs);
  recentTargets = std::move(r.recent); lastCycle = time;
  ac.target = r.pick;
  recentTargets.push_back(r.pick);
  ac.weapons->locks.clear();
  emit(targetChange(ac.target));
}
/** HUD 的 NEXT 標籤：按下 △ 會選到誰（只預覽） */
Aircraft* Sim::peekNextTarget(Aircraft& ac) {
  auto hs = selectableFor(ac);
  if (hs.empty()) return nullptr;
  Aircraft* p = nextTargetOf(ac, hs).pick;
  return p == ac.target ? nullptr : p;
}
Sim::NextPick Sim::nextTargetOf(Aircraft& ac, std::vector<Aircraft*>& hs) {
  std::vector<Aircraft*> recent;      // 隔 4 秒後重新從最佳目標開始
  if (time - lastCycle <= 4) recent = recentTargets;
  if (ac.target && !has(recent, ac.target)) recent.push_back(ac.target);
  sortTargets(ac, hs);
  const double best = targetScore(ac, *hs[0]);
  std::vector<Aircraft*> pool, cand;
  for (auto* h : hs) if (targetScore(ac, *h) <= best + 45) pool.push_back(h);      // 分數比最好的差太多的跳過
  for (auto* h : pool) if (!has(recent, h)) cand.push_back(h);
  if (cand.empty()) {
    recent.clear(); if (ac.target) recent.push_back(ac.target);
    for (auto* h : pool) if (h != ac.target) cand.push_back(h);
    if (cand.empty()) cand = pool;
  }
  sortTargets(ac, cand);
  return { cand[0], recent };
}
/** 換兵裝之後：目前的目標這個兵裝鎖不到，就改選最好的可鎖目標；沒有就維持原目標（框上打叉） */
void Sim::retargetForWeapon(Aircraft& ac) {
  if (!ac.target || ac.weapons->canTarget(*ac.target)) return;
  auto hs = selectableFor(ac); sortTargets(ac, hs);
  if (hs.empty()) return;
  ac.target = hs[0]; ac.weapons->locks.clear();
  recentTargets = { hs[0] }; lastCycle = time;
  emit(targetChange(ac.target));
}

// ------------------------------------------------------------------ 傷害、擊毀
void Sim::damage(Aircraft& hit, double amount, Aircraft* source, const std::string& cause, const std::string& part) {
  if (!hit.alive) return;
  if (hit.rangeTarget) { if (hit.spawned && hit.onHit) hit.onHit(amount, source, cause); return; }      // 打靶場的標靶（不扣血、不會被擊墜）
  Aircraft& target = hit.proxyOf ? *hit.proxyOf : hit;      // 打到 Stingray 的命中判定球 = 打到本體
  if (!target.alive) return;
  if (target.isPlayer && time < target.invulUntil) return;
  if (source && source != &target && source->faction == "ally" && target.faction == "ally") return;      // 我方所有兵裝都不會傷到友方
  // 【待接】sw.absorb（AEGIS 吸收）、第二關部件的減傷與分攤
  if (target.plasmaOn() && !target.cloakManual) amount *= 0.1;      // 電漿匿蹤中，所有傷害減 90%
  if (target.isPlayer) {
    if (godMode || cheats.noDamage) return;
    // 玩家耐久以「可承受幾發標準飛彈」定義，與所選機體無關
    amount *= (target.maxHp / (std::max(0.2, diff.playerHits) * WEAPONS("MSL")->damage)) * 1.0001 * (cause == "GUN" ? diff.gunVsPlayer : cause == "TLS" ? 0.135 : 1);
  }
  // 【待接】× story.damageMul（Tyrant 還有僚機時的減傷）
  target.hp -= amount;
  target.lastHitTime = time; target.lastHitBy = source;
  SimEvent e = SimEvent::of("damage"); e.target = &target; e.amount = amount; e.source = source; e.cause = cause; e.part = part; emit(std::move(e));
  if (target.hp <= 0) destroy(target, source, cause);
}
double Sim::valueOf(const Aircraft& ac) const {
  if (ac.ground) return 0;
  return jsRound((ac.def->maxSpeed * 0.6 + ac.def->pitchRate * 4) / 10) * 10 * (ac.ace ? 2 : 1);
}
void Sim::destroy(Aircraft& victim, Aircraft* killer, const std::string& cause) {
  if (!victim.alive) return;
  victim.alive = false; victim.hp = 0; victim.destroyedAt = time;
  victim.killedBy = killer ? killer->name() : ""; victim.cause = cause;
  if (killer) killer->stats.kills++;      // 【待接】score += valueOf(victim)
  say(victim.faction == "enemy" ? "kill" : "loss", killer
    ? killer->name() + " 以 " + cause + " 擊墜 " + victim.callsign + (victim.pilot.empty() ? "" : "「" + victim.pilot + "」") + "（" + victim.def->shortName + "）"
    : victim.callsign + " " + cause);
  SimEvent e = SimEvent::of("destroyed"); e.victim = &victim; e.killer = killer; e.cause = cause; e.pos = victim.pos(); e.vel = victim.vel(); emit(std::move(e));
  for (auto* a : aircraft) if (a->target == &victim) { a->target = nullptr; a->weapons->locks.clear(); }
  for (auto* g : ground) if (g->target == &victim) g->target = nullptr;
  for (auto* m : missiles) if (m->target == &victim) m->target = nullptr;
  // 【待接】rec.kill、story.onDestroyed、sw.onKill
}

// ------------------------------------------------------------------ 飛彈、機砲彈、電磁砲彈、熱焰彈
void Sim::stepProjectiles(double dt) {
  hitList = aircraft;
  hitList.insert(hitList.end(), ground.begin(), ground.end());
  hitList.insert(hitList.end(), hitProxies.begin(), hitProxies.end());
  const bool hold = cheats.freezeAll || _cine;
  // 一步之中飛彈可能讓事件處理加進新的彈體：用索引走，不用迭代器
  if (!hold) for (size_t i = 0; i < missiles.size(); i++) if (missiles[i]->alive) missiles[i]->update(dt, *this);
  std::vector<Missile*> flying;
  for (Missile* m : missiles) {
    if (m->alive) { flying.push_back(m); continue; }
    SimEvent e = SimEvent::of("missileEnd"); e.missile = m; emit(std::move(e));      // 【待接】rec.missileEnd、story.onMissileEnd
  }
  missiles = std::move(flying);

  auto splash = [&](const Vector3& p) { SimEvent e = SimEvent::of("splash"); e.pos = p; emit(std::move(e)); };
  auto boom = [&](const Vector3& p, double size) { SimEvent e = SimEvent::of("explosion"); e.pos = p; e.size = size; e.isMissile = true; emit(std::move(e)); };
  /** 這一步第一個打中的單位（清單次序同網頁版）；r = 命中判定半徑 */
  auto struck = [&](const Bullet& b, auto&& r) -> Aircraft* {
    for (Aircraft* ac : hitList) {
      if (!ac->active() || ac->faction == b.owner->faction || aceImmuneTo(*ac, b.owner)) continue;
      if (ac->bossPart && ac->isHull() && !ac->proxyOf) continue;      // Stingray 本體由命中判定球負責
      if (segmentSphere(b.prev, b.pos, ac->pos(), r(*ac))) return ac;      // 【待接】partBehindProxy
    }
    return nullptr;
  };
  if (!hold) for (Bullet& b : bullets) {
    b.age += dt;
    b.prev.copy(b.pos);
    b.pos.addScaledVector(b.vel, dt);
    if (b.age > b.life.value_or(GUN().life)) { b.alive = false; continue; }
    const double mul = b.owner->isPlayer ? GUN().playerHitMul : 1;
    if (Aircraft* ac = struck(b, [&](const Aircraft& a) { return a.radius() * 1.1 * mul; })) {
      b.alive = false; b.owner->stats.gunHits++;
      SimEvent e = SimEvent::of("gunHit"); e.pos = b.pos; e.target = ac; e.owner = b.owner; emit(std::move(e));
      damage(*ac, GUN().damage * (b.owner->isPlayer ? GUN().playerDamageMul : 1), b.owner, "GUN");
    }
    if (b.alive && b.pos.y <= solidTop(b.pos.x, b.pos.y, b.pos.z)) { b.alive = false; splash(b.pos); }
  }
  bullets.erase(std::remove_if(bullets.begin(), bullets.end(), [](const Bullet& b) { return !b.alive; }), bullets.end());

  if (!hold) for (Slug& b : slugs) {
    b.age += dt;
    b.prev.copy(b.pos);
    b.pos.addScaledVector(b.vel, dt);
    if (b.age > b.def->life) { b.alive = false; continue; }
    const double eR = b.owner->isPlayer ? std::sqrt(std::max(0.01, COMMON().emlArea)) : 1;
    if (Aircraft* ac = struck(b, [&](const Aircraft& a) { return (b.def->fuseRadius + a.radius() * 0.6) * eR; })) {
      b.alive = false; b.owner->stats.mslHits++;
      SimEvent e = SimEvent::of("railHit"); e.pos = ac->pos(); e.target = ac; e.owner = b.owner; emit(std::move(e));
      boom(ac->pos(), 0.8);
      damage(*ac, b.def->damage, b.owner, b.def->name);
    }
    if (b.alive && b.pos.y <= solidTop(b.pos.x, b.pos.y, b.pos.z)) { b.alive = false; boom(b.pos, 0.5); }
  }
  slugs.erase(std::remove_if(slugs.begin(), slugs.end(), [](const Slug& b) { return !b.alive; }), slugs.end());

  if (!hold) for (size_t i = 0; i < flares.size(); i++) flares[i]->update(dt);
  flares.erase(std::remove_if(flares.begin(), flares.end(), [](const Flare* f) { return !f->alive; }), flares.end());
  // 【待接】sw.update
}

// ------------------------------------------------------------------ 每一步（次序照網頁版）
void Sim::step(double dt) {
  time += dt;
  // 【待接】核爆（updateNukeWaves、updateMushrooms、updateBlast）、story.update、波次進場、updateStealth、updateBooms、updateContact
  // 【待接】AI：for (ac : aircraft) if (ac->active() && ac->ai && !frozen(*ac)) ac->ai->update(dt)；接著 updateGround
  Aircraft* pl = player;
  if (!pl) return;
  // ---- 玩家目標：超出可選擇距離立刻解除；沒有目標時自動補選最靠近畫面中央的
  if (!pl->ai && pl->target && pl->target->active()) {
    const double r = selectRange(*pl);
    if (pl->target->pos().distanceToSquared(pl->pos()) > r * r) { pl->target = nullptr; pl->weapons->locks.clear(); }
  }
  if (pl->alive && !pl->ai && (!pl->target || !pl->target->active())) {
    pl->target = nullptr;
    auto hs = selectableFor(*pl); sortTargets(*pl, hs);
    if (!hs.empty()) { pl->target = hs[0]; emit(targetChange(pl->target)); }
  }
  // ---- 飛行、武器、反制
  for (Aircraft* ac : aircraft) {
    if (!ac->active()) continue;
    if (frozen(*ac)) {      // 凍結期間速度當作 0，前置量才不會照「還在飛」去算
      if (!ac->frozenVel) { ac->frozenVel = ac->vel(); ac->frozenSpeed = ac->state.speed; }
      ac->vel().set(0, 0, 0); ac->prevVel.set(0, 0, 0); ac->accel.set(0, 0, 0);
      continue;
    }
    if (ac->frozenVel) { ac->vel().copy(*ac->frozenVel); ac->prevVel.copy(*ac->frozenVel); if (ac->frozenSpeed) ac->state.speed = *ac->frozenSpeed; ac->frozenVel.reset(); }
    if (ac->isPlayer) {
      ac->weapons->lockMul = cheats.lockMul; ac->weapons->mslSpeedMul = cheats.mslSpeedMul;
      if (cheats.noMslCooldown) for (auto& s : ac->weapons->slots) std::fill(s.rails.begin(), s.rails.end(), 0.0);
      if (cheats.infMissiles) for (auto& s : ac->weapons->slots) s.ammo = std::max(s.ammo, s.maxAmmo);
      if (cheats.infFlares) ac->flares = std::max(ac->flares, ac->def->flareCount);
      if (cheats.noFlareCooldown) ac->flareCooldown = 0;
    }
    ac->prevVel.copy(ac->vel());
    // 【待接】核爆的電磁干擾（nukeInterference、nukePowerDropout、nukeGust）、特殊兵裝的飛行狀態（sw.flight）
    if (ac->isPlayer && flyPlayer) flyPlayer(*ac, dt); else stepFlight(ac->state, *ac->def, ac->input, dt);
    if (ac->blastDrift.lengthSq() > 0) { ac->pos().addScaledVector(ac->blastDrift, dt); ac->blastDrift.multiplyScalar(jsm::exp(-dt * 1.35)); }
    if (dt > 1e-5) { Vector3 a; a.subVectors(ac->vel(), ac->prevVel).multiplyScalar(1 / dt); ac->accel.lerp(a, std::min(1.0, dt * 8)); }      // 加速度估計：機砲前置量用
    ac->flareCooldown = std::max(0.0, ac->flareCooldown - dt);
    if (ac->cmdFlare) deployFlares(*ac, *this, ac->coverFor);
    ac->weapons->update(dt, *this);
  }
  // ---- 撞地：玩家在遊戲裡由 AAzrJetPawn 判（flyPlayer 有掛）。【待接】玩家扣耐久彈回、機體互撞、撞上 Stingray
  for (Aircraft* ac : aircraft) {
    if (!ac->active() || frozen(*ac) || ac->noTerrain || (ac->isPlayer && flyPlayer)) continue;
    if (ac->pos().y > solidTop(ac->pos().x, ac->pos().y, ac->pos().z) + 2) continue;
    SimEvent e = SimEvent::of("explosion"); e.pos = ac->pos(); e.size = 2.2; emit(std::move(e));
    const bool forced = ac->lastHitBy && time - ac->lastHitTime < 6;
    destroy(*ac, forced ? ac->lastHitBy : nullptr, forced ? "迫使墜毀" : "墜毀");
  }
  stepProjectiles(dt);
  // ---- 威脅資訊（HUD 警告與 AI 迴避用）
  for (Aircraft* ac : hitList) { ac->incoming.clear(); ac->lockedBy = 0; ac->lockingBy = 0; }
  for (Missile* m : missiles) if (m->target && m->alive && !m->swStealth) m->target->incoming.push_back(m);
  for (Aircraft* ac : aircraft) if (ac->active()) for (auto& l : ac->weapons->locks) { if (l.locked) l.target->lockedBy++; else l.target->lockingBy++; }
  // 【待接】作戰區邊界、勝敗、rec.update（自由飛行不會結束）
}

} // namespace sim
} // namespace azr
