// src/game/Sim.ts 的實作：接好自由飛行、打靶場、空戰、第一關劇情（settings.story = true：AzrDirector 決定波次、台詞、演出）。
//   已實作：建構、名單與目標選擇、傷害、擊毀、機砲彈／飛彈／電磁砲彈／熱焰彈、敵機與僚機的 AI、波次、匿蹤、音爆事件、碰撞、邊界、勝敗、每一步的次序、威脅資訊。
//   還沒接（位置用【待接】標出，次序照網頁版留好）：特殊兵裝（SpecialWeapons）、重播紀錄。第二關的分支在 AzrSimS2.cpp。核爆在 AzrSimNuke.cpp。
//   玩家的飛行：遊戲裡由 AAzrJetPawn 每 1/60 秒飛好（手感、撞地、墜毀都在那裡），這裡用 flyPlayer 把狀態抄進來；沒掛 flyPlayer 就照網頁版自己飛。
#include "AzrSim.h"
#include "AzrAIController.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

static bool has(const std::vector<Aircraft*>& v, const Aircraft* a) { return std::find(v.begin(), v.end(), a) != v.end(); }

Sim::Sim(const MissionRoster& r) : roster(r) {
  resetEntityIds();
  setTerrainMap(roster.settings.mission == "D02" ? "D02" : roster.settings.mission == "D03" ? "D03" : "D01");
  resetNukeScars();
  s3Structs();
  const auto d = DIFFICULTIES().find(roster.settings.difficulty);
  diff = d != DIFFICULTIES().end() ? d->second : DIFFICULTIES().at("normal");
  missileCapOnPlayer = diff.missileCap;
  if (roster.settings.mission == "D02") { s2 = std::make_unique<StingrayDirector>(*this); story.s2 = s2.get(); }
  else if (roster.settings.mission == "D03" && roster.settings.d03Mission && !roster.settings.freeFlight) { m3 = std::make_unique<HasturDirector>(*this); story.m3 = m3.get(); }
  else { d1Owned = std::make_unique<Director>(*this); story.d1 = d1Owned.get(); }
  if (story.story()) firstWaveDelay = story.firstWaveAt();
  const bool d03 = terrainMap() == "D03";
  freeFlight = roster.settings.freeFlight; wideArea = d03 ? !roster.settings.d03Mission : freeFlight;
  if (roster.allies.empty()) return;
  // ---- 我方：玩家＋僚機，從西側邊緣的中央朝東進場；自由飛行只有玩家自己一架
  const double alt = d03 ? 1200 : roster.settings.takeoffAlt > 0 ? roster.settings.takeoffAlt : story.startAltitude();
  for (size_t i = 0; i < roster.allies.size() && i < 4 && !(freeFlight && i > 0); i++) {
    const UnitLoadout& lo = roster.allies[i]; const double* f = FORMATION_SLOTS[i];
    Aircraft* ac = make<Aircraft>(&AircraftRegistry::get(lo.aircraft), "ally", lo);
    ac->isPlayer = i == 0; if (ac->isPlayer) ac->__sim = this;
    place(*ac, (d03 ? -25000 : -ARENA_HALF * 0.95) - f[2], alt + f[1], f[0], 90);
    ac->spawned = true;
    if (!ac->isPlayer) ac->ai = std::make_unique<AIController>(ac, this, int(i));
    aircraft.push_back(ac);
  }
  player = aircraft[0];
  player->weapons->infiniteGun = diff.infiniteGun != 0;
  if (!freeFlight && terrainMap() == "D01") {      // 我方艦艇三艘；島上的敵方防空陣地
    for (auto* g : ships(*this, 0)) ground.push_back(g);
    if (roster.settings.groundDefenses.value_or(true)) for (auto* g : islandDefenses(*this, 10)) ground.push_back(g);
  }
  if (d03 && !freeFlight) d03Ground();
  if (s2 && !freeFlight) s2->setup();
  if (m3) m3->setup();
  formUpWingmen();
  for (const auto& w : roster.waves) totalEnemies += int(w.units.size());
}
Sim::~Sim() { s3Release(); }

void Sim::emit(SimEvent e) {
  // 第三關的可破壞建築：先排進事件，再算建築受損（倒塌會再發事件，所以先把要用的抄下來）
  const bool ex = e.type == "explosion" && !e.noBlast, hit = destructOn && e.pos && (ex || e.type == "splash");
  if (!hit) { events.push_back(std::move(e)); return; }
  const Vector3 p = *e.pos; const double size = e.size.value_or(1), mpbm = e.mpbm.value_or(0); const bool missile = e.isMissile; const Aircraft* u = e.hitUnit;
  events.push_back(std::move(e));
  s3Blast(p, ex, size, mpbm, missile, u);
}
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
  if ((_cine && !has(_cine->target, &ac)) || s2Frozen(ac)) return true;
  return cheats.freezeAll ? !ac.isPlayer : cheats.freezeEnemies && ac.faction == "enemy";
}
/** 玩家的機動與速度倍率：玩家用一份放大過的機體資料（其他同機種的飛機不受影響） */
void Sim::applyPlayerPerf() {
  if (!playerBaseDef) playerBaseDef = player->def;
  const double m = cheats.maneuverMul, v = cheats.speedMul;
  if (m == 1 && v == 1) { player->def = const_cast<AircraftDefinition*>(playerBaseDef); return; }
  AircraftDefinition d = *playerBaseDef;
  for (double* p : {&d.pitchRate, &d.rollRate, &d.yawRate}) *p *= m;
  for (double* p : {&d.maxSpeed, &d.cruiseSpeed, &d.acceleration, &d.afterburnerThrust}) *p *= v;
  for (std::optional<double>* p : {&d.maxSpeedSL, &d.milSpeed, &d.milSpeedSL}) if (*p) **p *= v;
  player->setOwnDef(d);
}

// ------------------------------------------------------------------ 名單
std::vector<Aircraft*> Sim::allies() const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction == "ally") v.push_back(a); return v; }
std::vector<Aircraft*> Sim::enemies() const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction == "enemy") v.push_back(a); return v; }
std::vector<Aircraft*> Sim::wingmen() const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction == "ally" && !a->isPlayer && a->slot != "raven" && !a->swUnit) v.push_back(a); return v; }
std::vector<Aircraft*> Sim::hostilesOf(const Aircraft& ac) const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction != ac.faction && a->active()) v.push_back(a); return v; }
std::vector<Aircraft*> Sim::friendsOf(const Aircraft& ac) const { std::vector<Aircraft*> v; for (auto* a : aircraft) if (a->faction == ac.faction && a->active() && a != &ac) v.push_back(a); return v; }
/** 可以當成目標的敵對單位：敵機＋敵方的地面與艦艇單位（Stingray 的部件只有玩家會去打） */
std::vector<Aircraft*> Sim::targetsOf(const Aircraft& ac) const {
  std::vector<Aircraft*> v = hostilesOf(ac);
  for (auto* g : ground) if (g->faction != ac.faction && g->active() && !s2PartOff(ac, *g) && (ac.isPlayer || !g->ysTrueAlly)) v.push_back(g);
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
  std::vector<Aircraft*> v;      // 在 Stingray 本體下方選不到它的部件
  for (auto* h : targetsOf(ac)) if (h->pos().distanceToSquared(ac.pos()) <= r2 && !h->hidden && !(h->bossPart && belowStingray(ac.pos().y))) v.push_back(h);
  return v;
}
std::vector<Aircraft*> Sim::selectableFor(const Aircraft& ac) const {
  std::vector<Aircraft*> v;
  for (auto* h : selectableOf(ac)) if (ac.weapons->canTarget(*h)) v.push_back(h);
  return v;
}
/** Tyrant 的隊員：就算是 ACE，僚機也照一般敵機的方式攻擊 */
bool Sim::isCerbEscort(const Aircraft& ac) { return ac.faction == "enemy" && ac.pilot != "TYRANT" && ac.wave > 0 && ac.wave == story.tyrantWave(); }
bool Sim::wingFeints(const Aircraft& victim) { return victim.ace && victim.faction == "enemy" && !isCerbEscort(victim); }
bool Sim::aceImmuneTo(const Aircraft& victim, const Aircraft* attacker) {
  return (wingFeints(victim) && victim.pilot != "TYRANT" && attacker && attacker->faction == "ally" && !attacker->isPlayer) || hasturDodges(victim, attacker);
}
int Sim::enemiesRemaining() const { int n = 0; for (auto* e : enemies()) if (!e->alive && e->wave != 999) n++; return totalEnemies - n; }
int Sim::enemiesOnField() const { int n = 0; for (auto* e : enemies()) if (e->alive && e->wave != 999) n++; return n; }
bool Sim::isStealth(const Aircraft& ac) const { return ac.stealth || ac.pilot == "TYRANT" || ac.def->stealth; }
double Sim::solidTop(double x, double y, double z) const { const double h = terrainHeightAt(x, y, z); return destructOn ? std::max(h, centerTop(x, z)) : h; }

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
  // 【待接】sw.absorb（AEGIS 吸收）
  if (!s2PartHit(target, amount, cause, part)) return;
  if (target.plasmaOn() && !target.cloakManual) amount *= 0.1;      // 電漿匿蹤中，所有傷害減 90%
  if (target.isPlayer) {
    if (godMode || cheats.noDamage || (s2 && s2->stage == "end")) return;
    // 玩家耐久以「可承受幾發標準飛彈」定義，與所選機體無關
    amount *= (target.maxHp / (std::max(0.2, diff.playerHits) * WEAPONS("MSL")->damage)) * 1.0001 * (cause == "GUN" ? diff.gunVsPlayer : cause == "TLS" ? 0.135 : 1);
  }
  amount *= m3 ? m3->damageMul(target, source, cause) : story.damageMul(target);      // Tyrant 還有隊員時的減傷；第三關要知道傷害來源
  target.hp -= amount;
  target.lastHitTime = time; target.lastHitBy = source;
  SimEvent e = SimEvent::of("damage"); e.target = &target; e.amount = amount; e.source = source; e.cause = cause; e.part = part; emit(std::move(e));
  s2Share(target, amount, source, cause, part);
  story.onDamage(target, source);
  if (target.hp <= 0) { if (s2 && s2->vetoDestroy(target)) target.hp = 0; else destroy(target, source, cause); }
}
void Sim::destroy(Aircraft& victim, Aircraft* killer, const std::string& cause) {
  if (!victim.alive) return;
  victim.alive = false; victim.hp = 0; victim.destroyedAt = time;
  victim.killedBy = killer ? killer->name() : ""; victim.cause = cause;
  if (killer) { killer->stats.kills++; if (killer->isPlayer) score += valueOf(victim); }
  say(victim.faction == "enemy" ? "kill" : "loss", killer
    ? killer->name() + " 以 " + cause + " 擊墜 " + victim.callsign + (victim.pilot.empty() ? "" : "「" + victim.pilot + "」") + "（" + victim.def->shortName + "）"
    : victim.callsign + " " + cause);
  SimEvent e = SimEvent::of("destroyed"); e.victim = &victim; e.killer = killer; e.cause = cause; e.pos = victim.pos(); e.vel = victim.vel(); emit(std::move(e)); rec.kill(*this, victim, killer, cause);
  for (auto* a : aircraft) if (a->target == &victim) { a->target = nullptr; a->weapons->locks.clear(); }
  for (auto* g : ground) if (g->target == &victim) g->target = nullptr;
  for (auto* m : missiles) if (m->target == &victim) m->target = nullptr;
  story.onDestroyed(victim, killer);      // 【待接】sw.onKill
}
/** 玩家因撞擊損失一定比例的耐久（不受飛彈傷害倍率影響）。回傳是否因此被擊墜 */
bool Sim::hurtPlayer(double frac, const std::string& cause, Aircraft* other) {
  Aircraft& pl = *player;
  if (!pl.alive || godMode || cheats.noDamage || time < pl.invulUntil) return false;
  pl.hp -= pl.maxHp * frac;
  pl.lastHitTime = time;
  SimEvent e = SimEvent::of("damage"); e.target = &pl; e.amount = pl.maxHp * frac; e.source = other; e.cause = "IMPACT"; emit(std::move(e));
  if (pl.hp <= 0.01 || frac >= 1) { destroy(pl, other, cause); return true; }
  return false;
}
/** AI 機體因相撞受損 */
void Sim::bump(Aircraft& ac, double amount, Aircraft& other) {
  if (!ac.alive) return;
  amount *= story.damageMul(ac);
  ac.hp -= amount; ac.lastHitTime = time; ac.lastHitBy = &other;
  SimEvent e = SimEvent::of("damage"); e.target = &ac; e.amount = amount; e.source = &other; e.cause = "IMPACT"; emit(std::move(e));
  if (ac.hp <= 0) destroy(ac, &other, "空中相撞");
}
/** 擊墜分數。地面單位：防空飛彈 150、防空砲 100 */
double Sim::valueOf(const Aircraft& ac) const {
  if (ac.ysTrueAlly) return 0;      // Yellow Sigh 控制中的友軍不算戰果
  if (ac.ground) { const auto* g = const_cast<Aircraft&>(ac).asGround(); return !g ? 0 : g->kind == "sam" ? 150 : g->kind == "aagun" ? 100 : 0; }
  return jsRound((ac.def->maxSpeed * 0.6 + ac.def->pitchRate * 4) / 10) * 10 * (ac.ace ? 2 : 1);
}
int Sim::missilesOn(const Aircraft& t) const { int n = 0; for (auto* m : missiles) if (m->target == &t) n++; return n; }

// ------------------------------------------------------------------ 劇情導演的介面（第二關是 StingrayDirector）
bool StoryRef::story() const { return m3 ? m3->story : s2 ? s2->story : d1 && d1->story; }
double StoryRef::firstWaveAt() const { return m3 ? 1e9 : s2 ? s2->firstWaveAt() : d1->firstWaveAt(); }
double StoryRef::startAltitude() const { return m3 ? 1200 : s2 ? s2->startAltitude() : d1->startAltitude(); }
int StoryRef::tyrantWave() const { return m3 ? -1 : s2 ? s2->tyrantWave : d1->tyrantWave(); }
double StoryRef::assistChance() const { return m3 ? 0 : s2 ? s2->assistChance : d1->assistChance(); }
std::set<int>& StoryRef::muteKill() { return m3 ? m3->muteKill : s2 ? s2->muteKill : d1->muteKill; }
int StoryRef::music() const { return m3 ? m3->music : s2 ? s2->music : d1->music; }
double StoryRef::damageMul(const Aircraft& t) { return m3 ? m3->damageMul(const_cast<Aircraft&>(t)) : s2 ? s2->damageMul(const_cast<Aircraft&>(t)) : d1->damageMul(t); }
Aircraft* StoryRef::preferTarget(Aircraft& ac) { return m3 ? nullptr : s2 ? s2->preferTarget(ac) : d1->preferTarget(ac); }
bool StoryRef::assist(Aircraft& member) { return !m3 && (s2 ? s2->assist(member) : d1->assist(member)); }
void StoryRef::onDestroyed(Aircraft& victim, Aircraft* killer) { if (m3) m3->onDestroyed(victim, killer); else if (s2) s2->onDestroyed(victim, killer); else d1->onDestroyed(victim, killer); }
void StoryRef::onDamage(Aircraft& target, Aircraft* source) { if (m3) m3->onDamage(target, source); else if (s2) s2->onDamage(target, source); else d1->onDamage(target, source); }
void StoryRef::onMissileEnd(Missile& m) { if (m3) return; if (s2) s2->onMissileEnd(m); else d1->onMissileEnd(m); }
void StoryRef::onResult(const std::string& r, const std::string& reason) { if (m3) m3->onResult(r, reason); else if (s2) s2->onResult(r, reason); else d1->onResult(r, reason); }
void StoryRef::afterFlight(double dt) { if (m3) m3->afterFlight(dt); else if (s2) s2->afterFlight(dt); else d1->afterFlight(dt); }
void StoryRef::update(double dt) { if (m3) m3->update(dt); else if (s2) s2->update(dt); else d1->update(dt); }
std::optional<PilotGoal> StoryRef::pilotGoal() { return m3 ? std::nullopt : s2 ? s2->pilotGoal() : d1->pilotGoal(); }
int StoryRef::cerberusAlive() { return m3 ? 0 : s2 ? 0 : d1->cerberusAlive(); }
bool StoryRef::ravenOffLimits(const Aircraft& h) { return s2 && s2->ravenOffLimits(h); }

// ------------------------------------------------------------------ 演出
/** 換成另一段演出（名稱不同）時先把場上的武器全部拿掉 */
void Sim::setCine(const std::optional<Cine>& c) {
  const bool start = c && (!_cine || _cine->name != c->name);
  _cine = c;
  if (start) clearForCine();
}
/** 拿掉的飛彈不算命中也不算閃過（不觸發劇情、無線電的「飛彈已脫鎖」） */
void Sim::clearForCine() {
  for (auto* m : missiles) if (m->alive) { m->alive = false; if (m->outcome == "flying") m->outcome = "miss"; m->cineCut = true; }
  for (auto& b : bullets) b.alive = false;
  for (auto& b : slugs) b.alive = false;
  for (auto* f : flares) f->alive = false;
  for (auto* ac : aircraft) if (ac->weapons) {
    auto& L = ac->weapons->laser; if (L.on) { L.on = false; L.power = 0; L.hit = nullptr; L.dmg = 0; L.surf.clear(); }
    ac->weapons->gunFiring = false;
  }
  extraBeams.clear();      // 【待接】sw.clear
  emit(SimEvent::of("cineClear"));
}

// ------------------------------------------------------------------ 波次、僚機、匿蹤、音爆
/** 我方是否已經「接敵」；在這之前，僚機一律跟著玩家編隊飛行 */
void Sim::updateContact() {
  const double r = COMMON().targetRangeFt * 0.3048, r2 = r * r;
  contact = (player->target && player->target->active()) || std::any_of(missiles.begin(), missiles.end(), [](Missile* m) { return m->owner->faction == "enemy"; })
    || std::any_of(aircraft.begin(), aircraft.end(), [&](Aircraft* a) { return a->faction == "enemy" && a->active() && a->pos().distanceToSquared(player->pos()) <= r2; });
}
/** 把僚機直接搬到玩家身邊排成飛行隊形，速度、航向和玩家一樣 */
void Sim::formUpWingmen() {
  if (!player || !player->alive) return;
  Aircraft& pl = *player; const Vector3& f = pl.state.fwd;
  double fl = hypot2(f.x, f.z); if (fl == 0) fl = 1;
  const double bx = -f.x / fl, bz = -f.z / fl, rx = -bz, rz = bx;      // 後方、右方（水平）
  const double head = jsMod(jsm::atan2(f.x, -f.z) / DEG + 360, 360);
  for (Aircraft* w : wingmen()) {
    if (!w->active()) continue;
    const int i = w->ai ? w->ai->index : 1; const double* s = FORMATION_SLOTS[i >= 0 && i < 4 ? i : 1];
    place(*w, pl.pos().x + rx * s[0] + bx * s[2], pl.pos().y + s[1], pl.pos().z + rz * s[0] + bz * s[2], head);
    w->state.speed = pl.state.speed; w->state.vel.copy(w->state.fwd).multiplyScalar(pl.state.speed); w->prevVel.copy(w->state.vel);
    w->state.pitchRate = w->state.rollRate = w->state.yawRate = 0; w->state.stalled = false;
    if (w->ai) { w->ai->scriptGo.reset(); w->ai->resetFormation(); w->target = nullptr; w->weapons->locks.clear(); w->ai->setState("formation"); }
  }
}
/** 讓第 index 波（0 起算）進場：此時才依編成建立每架敵機的實體、兵裝與 AI */
std::vector<Aircraft*> Sim::spawnWave(int index, const Vector3& center, double headingDeg) {
  const double h = headingDeg * DEG;
  const Vector3 right(jsm::cos(h), 0, jsm::sin(h)), back(-jsm::sin(h), 0, jsm::cos(h));
  const auto& units = roster.waves[size_t(index)].units; std::vector<Aircraft*> out;
  for (int i = 0; i < int(units.size()); i++) {
    Aircraft* ac = make<Aircraft>(&AircraftRegistry::get(units[size_t(i)].aircraft), "enemy", units[size_t(i)]);
    ac->wave = index + 1;
    ac->ai = std::make_unique<AIController>(ac, this, i);
    const double col = (i % 4) - 1.5; const int row = i / 4;
    Vector3 p(center); p.addScaledVector(right, col * 320).addScaledVector(back, row * 500 + std::fabs(col) * 140);
    place(*ac, p.x, p.y + (i % 2) * 180, p.z, headingDeg);
    ac->spawned = true;
    aircraft.push_back(ac); out.push_back(ac);
    SimEvent e = SimEvent::of("spawn"); e.aircraft = ac; emit(std::move(e));
  }
  wave = index + 1; lastWaveTime = time;
  return out;
}
/** 各波的固定進場點，一律朝西飛：第一波地圖正中央、第二波中央與東側邊緣的正中間、第三波以後東側邊緣的中央 */
Sim::WaveEntry Sim::waveEntry(int index, double alt) { return { Vector3(ARENA_HALF * (index <= 0 ? 0 : index == 1 ? 0.5 : 1), alt, 0), 270, "east" }; }
void Sim::nextWave(const std::string& reason) {
  if (wave >= int(roster.waves.size())) return;
  const size_t had = aircraft.size(); const bool first = wave == 0;
  const WaveEntry w = waveEntry(wave, size_t(wave) < roster.settings.waveAlt.size() ? roster.settings.waveAlt[size_t(wave)] : roster.settings.altitude + (first ? 0 : 600));
  spawnWave(wave, w.c, w.heading);
  SimEvent e = SimEvent::of("wave"); e.wave = wave; e.count = int(aircraft.size() - had); e.reason = reason; e.first = first; e.dirName = w.dir; e.last = wave >= int(roster.waves.size());
  for (size_t i = had; i < aircraft.size() && !e.lead; i++) if (aircraft[i]->ace) e.lead = aircraft[i];
  emit(std::move(e));
}
WingOrder Sim::wingOrderOf(const Aircraft& ac) const {
  if (wingOrder && !wingOrder->empty()) return *wingOrder;
  const auto it = WINGMAN_STYLES().find(ac.loadout.aiStyle); return (it != WINGMAN_STYLES().end() ? it->second : WINGMAN_STYLES().at("free")).order;
}
const std::map<std::string, std::string>& WING_ORDER_LABEL() {
  static const std::map<std::string, std::string> m = { { "attack", "集中攻擊" }, { "cover", "掩護玩家" }, { "free", "分散交戰" }, { "formation", "保持編隊" } };
  return m;
}
/** 方向鍵：僚機命令 */
void Sim::commandWingmen(const WingOrder& order) {
  wingOrder = order; wingOrderAuto = false;
  std::vector<Aircraft*> live; for (auto* w : wingmen()) if (w->active()) live.push_back(w);
  for (auto* w : live) if (w->ai) w->ai->onOrder();
  if (live.empty()) say("info", "沒有可接受命令的僚機");
  else say("radio", live[0]->name() + "：收到，" + WING_ORDER_LABEL().at(order) + (order == "attack" && player->target ? " → " + player->target->label() : ""));
  SimEvent e = SimEvent::of("order"); e.order = order; e.ok = !live.empty(); emit(std::move(e));
}
void Sim::toggleWingSpecial() {
  wingSpecial = !wingSpecial;
  Aircraft* first = nullptr; for (auto* w : wingmen()) if (w->active()) { first = w; break; }
  say("radio", first ? first->name() + "：特殊兵裝" + (wingSpecial ? "解除限制" : "停止使用") : std::string("僚機特殊兵裝：") + (wingSpecial ? "允許" : "禁止"));
  SimEvent e = SimEvent::of("order"); e.order = "special"; e.ok = first != nullptr; emit(std::move(e));
}
/** 匿蹤機：離玩家越遠，越容易從雷達上消失、消失得越久、判定得越頻繁 */
void Sim::updateStealth(double dt) {
  const CommonParams& C = COMMON();
  for (Aircraft* ac : aircraft) {
    if (ac->cloakManual) continue;
    if (!ac->active() || ac->faction == player->faction || !isStealth(*ac)) { ac->cloakT = 0; continue; }
    const double dft = ac->pos().distanceTo(player->pos()) * 3.28084;
    const double t = clamp((dft - C.stealthNearFt) / std::max(1.0, C.stealthFarFt - C.stealthNearFt), 0, 1), gap = C.stealthGapNear + (C.stealthGapFar - C.stealthGapNear) * t;
    if (ac->cloakT > 0) {
      ac->cloakT -= dt;
      if (ac->cloakT <= 0) { ac->cloakT = 0; ac->cloakNext = gap; SimEvent e = SimEvent::of("decloak"); e.ac = ac; emit(std::move(e)); }
      continue;
    }
    ac->cloakNext -= dt;
    if (ac->cloakNext > 0) continue;
    ac->cloakNext = gap;
    if (dft > C.stealthNearFt && mathRandom() < C.stealthChanceMin + (C.stealthChanceMax - C.stealthChanceMin) * t) {
      ac->cloakT = C.stealthDurMin + (C.stealthDurMax - C.stealthDurMin) * t;
      SimEvent e = SimEvent::of("cloak"); e.ac = ac; emit(std::move(e));
    }
  }
}
/** 音爆：速度突破 boomMach 的那一刻觸發一次；觸發後 20 秒內、降回 boomReset 之前不再準備 */
void Sim::updateBooms(double dt) {
  const CommonParams& C = COMMON();
  for (Aircraft* ac : aircraft) {
    ac->boomT += dt;
    if (!ac->active() || ac->bossPart) continue;
    const double mach = ac->state.speed / 340;
    if (mach < C.boomReset && ac->boomT > 20) { ac->boomArmed = true; continue; }
    if (!ac->boomArmed || mach < C.boomMach) continue;
    ac->boomArmed = false; ac->boomT = 0;
    // 6 秒內、4 km 內已經有一次音爆，或玩家就在旁邊也接近音速：不再出聲（玩家自己的一定有）
    const Aircraft& pl = *player; constexpr double R2 = 4000.0 * 4000;
    const bool near = !ac->isPlayer && ((pl.active() && pl.pos().distanceToSquared(ac->pos()) < R2 && pl.state.speed / 340 >= C.boomReset)
      || std::any_of(lastBooms.begin(), lastBooms.end(), [&](const Boom& b) { return time - b.t < 6 && b.p.distanceToSquared(ac->pos()) < R2; }));
    if (!near) { SimEvent e = SimEvent::of("sonicBoom"); e.ac = ac; e.pos = ac->pos(); e.dir = ac->state.fwd; e.vel = ac->state.vel; emit(std::move(e)); lastBooms.push_back({ time, ac->pos() }); }
    if (lastBooms.size() > 8) lastBooms.erase(lastBooms.begin());
  }
}
void Sim::finish(const std::string& r, const std::string& reason) {
  result = r; resultTime = time; resultReason = reason; rec.finish(*this, r);
  SimEvent e = SimEvent::of("result"); e.name = r; e.reason = reason; emit(std::move(e));
  story.onResult(r, reason);
}

// ------------------------------------------------------------------ 飛彈、機砲彈、電磁砲彈、熱焰彈
void Sim::stepProjectiles(double dt) {
  s3Update(dt);
  hitList = aircraft;
  hitList.insert(hitList.end(), ground.begin(), ground.end());
  hitList.insert(hitList.end(), hitProxies.begin(), hitProxies.end());
  const bool hold = cheats.freezeAll || _cine;
  // 一步之中飛彈可能讓事件處理加進新的彈體：用索引走，不用迭代器
  if (!hold) for (size_t i = 0; i < missiles.size(); i++) if (missiles[i]->alive) missiles[i]->update(dt, *this);
  std::vector<Missile*> flying;
  for (Missile* m : missiles) {
    if (m->alive) { flying.push_back(m); continue; }
    SimEvent e = SimEvent::of("missileEnd"); e.missile = m; emit(std::move(e)); rec.missileEnd(*this, *m);
    if (!m->cineCut) story.onMissileEnd(*m);
  }
  missiles = std::move(flying);

  auto splash = [&](const Vector3& p) { SimEvent e = SimEvent::of("splash"); e.pos = p; emit(std::move(e)); };
  auto boom = [&](const Vector3& p, double size) { SimEvent e = SimEvent::of("explosion"); e.pos = p; e.size = size; e.isMissile = true; emit(std::move(e)); };
  /** 這一步第一個打中的單位（清單次序同網頁版）；r = 命中判定半徑 */
  auto struck = [&](const Bullet& b, auto&& r) -> Aircraft* {
    for (Aircraft* ac : hitList) {
      if (!ac->active() || ac->faction == b.owner->faction || aceImmuneTo(*ac, b.owner)) continue;
      if (ac->bossPart && ac->isHull() && !ac->proxyOf) continue;      // Stingray 本體由命中判定球負責
      if (segmentSphere(b.prev, b.pos, ac->pos(), r(*ac))) { Aircraft* q = ac->proxyOf ? partBehindProxy(b.prev, b.pos, *ac, r) : nullptr; return q ? q : ac; }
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
    if (Vector3 q; b.alive && sweepSolid(b.prev, b.pos, q) >= 0) { b.pos.copy(q); b.alive = false; splash(b.pos); }      // 一步之間穿過的建築也擋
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
    if (Vector3 q; b.alive && sweepSolid(b.prev, b.pos, q) >= 0) { b.pos.copy(q); b.alive = false; boom(b.pos, 0.5); }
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
  Aircraft* pl = player;
  if (!pl) return;
  if (!nukeWaves.empty()) updateNukeWaves(dt);
  if (!mushrooms.empty()) updateMushrooms(dt);
  if (!blasted.empty()) updateBlast(dt);
  if (!(cheats.freezeAll && s2)) story.update(dt);      // 「停止所有物件」時 Stingray 也停住
  // ---- 一般模式：場上敵機夠少、或距上一波夠久，就讓下一波進場（自由飛行沒有敵機）
  if (!story.story() && !freeFlight && result.empty() && wave < int(roster.waves.size())) {
    if (wave == 0) { if (time >= firstWaveDelay) nextWave("開場"); }
    else if (enemiesOnField() <= roster.settings.nextWaveRemain) nextWave("場上敵機已減少");
    else if (roster.settings.waveInterval > 0 && time - lastWaveTime >= roster.settings.waveInterval) nextWave("時間已到");
  }
  updateStealth(dt);
  updateBooms(dt);
  updateContact();
  for (size_t i = 0; i < aircraft.size(); i++) if (Aircraft* ac = aircraft[i]; ac->active() && ac->ai && !frozen(*ac)) ac->ai->update(dt);
  if (playerManual && pl->ai && pl->active() && !frozen(*pl)) playerManual(*pl);      // 自動飛行中玩家的操作蓋在 AI 上面（玩家優先）
  if (!cheats.freezeAll && !_cine) updateGround(*this, dt);      // 演出中地面與艦艇也暫停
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
      if (m3 && m3->active(m3->fx.sensor)) ac->weapons->lockMul = 0.001;      // Hastur 的雷射打壞感測器：暫時無法鎖定
      if (cheats.noMslCooldown) for (auto& s : ac->weapons->slots) std::fill(s.rails.begin(), s.rails.end(), 0.0);
      if (cheats.infMissiles) for (auto& s : ac->weapons->slots) s.ammo = std::max(s.ammo, s.maxAmmo);
      if (cheats.infFlares) ac->flares = std::max(ac->flares, ac->def->flareCount);
      if (cheats.noFlareCooldown) ac->flareCooldown = 0;
    }
    ac->prevVel.copy(ac->vel());
    // 【待接】特殊兵裝的飛行狀態（sw.flight）
    const bool outside = ac->isPlayer && flyPlayer;      // 外面飛的玩家：電磁干擾、翻滾、被推走也由外面套（FAzrCombat::Jam、Knock）
    if (outside) flyPlayer(*ac, dt); else if (m3 && m3->stepOnce && ac == m3->hastur) {} else stepFlight(ac->state, *ac->def, nukeInput(*ac, ac->input, dt), dt);
    if (ac->blastDrift.lengthSq() > 0) { if (!outside) ac->pos().addScaledVector(ac->blastDrift, dt); ac->blastDrift.multiplyScalar(jsm::exp(-dt * 1.35)); }
    if (dt > 1e-5) { Vector3 a; a.subVectors(ac->vel(), ac->prevVel).multiplyScalar(1 / dt); ac->accel.lerp(a, std::min(1.0, dt * 8)); }      // 加速度估計：機砲前置量用
    ac->flareCooldown = std::max(0.0, ac->flareCooldown - dt);
    if (ac->cmdFlare) deployFlares(*ac, *this, ac->coverFor);
    ac->weapons->update(dt, *this);
  }
  story.afterFlight(dt);      // 演出前後的編隊鎖定
  // ---- 撞地：玩家在遊戲裡由 AAzrJetPawn 判（flyPlayer 有掛）
  for (Aircraft* ac : aircraft) {
    if (!ac->active() || frozen(*ac)) continue;
    ac->bumpCd = std::max(0.0, ac->bumpCd - dt);
    if (ac->noTerrain || (ac->isPlayer && flyPlayer)) continue;
    Vector3& p = ac->pos();
    if (destructOn) { Vector3 from(p), q; from.addScaledVector(ac->state.vel, -dt); if (sweepSolid(from, p, q) >= 0) p.copy(q); }      // 這一步之間穿過的建築、橋墩也算撞到
    const double floorY = solidTop(p.x, p.y, p.z);
    if (ac->isPlayer) tunnelNote(*ac);
    if (p.y > floorY + 2) continue;
    if (ac->isPlayer && tunnelBounce(*ac)) continue;      // 隧道裡撞牆、撞頂：在隧道裡反彈，3 秒無敵
    SimEvent e = SimEvent::of("explosion"); e.pos = p; e.size = 2.2;
    if (ac->isPlayer && diff.crashDamage < 1) {      // 依難度扣耐久，並把機體彈回空中、機鼻抬起
      if (ac->bumpCd <= 0 && !hurtPlayer(diff.crashDamage, "墜毀")) {
        FlightState& st = ac->state; const double spd = std::max(ac->def->minControllableSpeed * 1.5, st.speed * 0.8);
        st.setHeading(jsMod(jsm::atan2(st.vel.x, -st.vel.z) / DEG + 360, 360), 14);
        st.vel.copy(st.fwd).multiplyScalar(spd); st.speed = spd;
        st.pitchRate = st.rollRate = st.yawRate = 0; st.stalled = false;
        ac->bumpCd = 1.5;
        e.size = 0.9; emit(std::move(e));
      }
      if (ac->alive) p.y = floorY + 12;
      continue;
    }
    emit(std::move(e));
    const bool forced = ac->lastHitBy && time - ac->lastHitTime < 6;
    destroy(*ac, forced ? ac->lastHitBy : nullptr, forced ? "迫使墜毀" : "墜毀");
  }
  // ---- 機體互撞：只有敵我之間才會相撞
  for (size_t i = 0; i < aircraft.size(); i++) {
    Aircraft& a = *aircraft[i]; if (!a.active()) continue;
    for (size_t j = i + 1; j < aircraft.size(); j++) {
      Aircraft& b = *aircraft[j]; if (!b.active() || a.faction == b.faction) continue;
      const double r = a.bodyRadius() + b.bodyRadius();
      if (a.pos().distanceToSquared(b.pos()) >= r * r || a.bumpCd > 0 || b.bumpCd > 0) continue;
      SimEvent e = SimEvent::of("explosion"); e.pos = a.pos(); e.size = 1.4; emit(std::move(e));
      a.bumpCd = b.bumpCd = 1.2;
      for (auto& [x, y] : { std::pair<Aircraft*, Aircraft*>(&a, &b), std::pair<Aircraft*, Aircraft*>(&b, &a) }) {
        if (x->isPlayer) hurtPlayer(diff.collideDamage, "空中相撞", y);      // 玩家：依難度受損
        else if (y->isPlayer) bump(*x, x->maxHp * 0.6, *y);                  // 被玩家撞到的敵機：重創但不一定墜毀
        else bump(*x, std::max(x->def->maxHP * 0.9, 80.0), *y);              // AI 之間：以一般機體的耐久計算
      }
    }
  }
  s2Collide();
  stepProjectiles(dt);
  // ---- 威脅資訊（HUD 警告與 AI 迴避用）
  for (Aircraft* ac : hitList) { ac->incoming.clear(); ac->lockedBy = 0; ac->lockingBy = 0; }
  for (Missile* m : missiles) if (m->target && m->alive && !m->swStealth) m->target->incoming.push_back(m);
  for (Aircraft* ac : aircraft) if (ac->active()) for (auto& l : ac->weapons->locks) { if (l.locked) l.target->lockedBy++; else l.target->lockingBy++; }
  rules(dt); rec.update(*this);
}
// ---- 作戰區邊界、勝敗（自由飛行不會結束）
void Sim::rules(double dt) {
  Aircraft* pl = player;
  if (freeFlight || !result.empty()) return;
  if (s2) { s2Rules(); return; }
  if (pl->alive) {
    if (arenaDist(pl->pos().x, pl->pos().z) > arenaLimits(wideArea).hard) { outOfAreaTimer += dt; if (outOfAreaTimer > 15) { finish("defeat", "脫離作戰區域"); return; } }
    else outOfAreaTimer = 0;
  } else { finish("defeat", pl->cause == "墜毀" ? "玩家墜毀" : "玩家遭 " + (pl->killedBy.empty() ? std::string("不明原因") : pl->killedBy) + " 擊墜"); return; }
  if (m3 || wave < int(roster.waves.size())) return;      // 第三關任務：勝敗由關卡導演決定
  // 所有波次都進場後：任務目標（TGT）全數擊墜即勝利；完全沒有 TGT 則需全數擊墜
  const auto foes = enemies(); std::vector<Aircraft*> tg;
  for (auto* e : foes) if (e->tgt) tg.push_back(e);
  for (auto* e : tg.empty() ? foes : tg) if (e->alive) return;
  finish("victory", !tg.empty() && tg.size() < foes.size() ? "任務目標全數擊墜" : "敵機全數擊墜");
}

} // namespace sim
} // namespace azr
