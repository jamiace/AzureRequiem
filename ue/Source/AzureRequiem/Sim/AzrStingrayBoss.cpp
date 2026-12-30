// src/game/Stingray.ts 的後半：雷射攔截、AAM／AA GUN、無人機、干擾、魔王戰四個階段、震盪束、擊墜、補給
#include "AzrStingray.h"
#include "AzrAIController.h"
#include "AzrSim.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

using namespace stingray_detail;

namespace {
double headDeg(double dx, double dz) { return jsMod(jsm::atan2(dx, -dz) / DEG + 360, 360); }
/** 三個 rnd 依序抽（C++ 參數的求值順序沒有規定） */
Vector3 rnd3(double x, double y, double z) { const double a = rnd(-x, x), b = rnd(-y, y), c = rnd(-z, z); return Vector3(a, b, c); }
void boom(Sim& s, const Vector3& p, double size) { SimEvent e = SimEvent::of("explosion"); e.pos = p; e.size = size; e.isMissile = true; s.emit(std::move(e)); }
/** 玩家搬家之後：速度、轉動率重設 */
void settle(Aircraft& pl) { pl.state.pitchRate = pl.state.rollRate = pl.state.yawRate = 0; pl.state.stalled = false; }
} // namespace

// ------------------------------------------------------------------ 僚機拆 CIWS、誘發雷射
int StingrayDirector::uavsAlive() const { int n = 0; for (const Uav& u : uavs) if (u.ac->active()) n++; return n; }
std::vector<StingrayDirector::Uav*> StingrayDirector::uavAlive(std::optional<int> b) { std::vector<Uav*> v; for (Uav& u : uavs) if (u.ac->alive && (!b || u.batch == *b)) v.push_back(&u); return v; }
bool StingrayDirector::baitWanted() {
  if (!cloaked || allCiwsDead() || coolingCount() >= 5 || (stage == "boss" && !partsLive)) return false;
  return (stage == "search" && sub == "probe" && F("ic10done")) || (stage == "boss" && seq == "hid");
}
BossPart* StingrayDirector::nearestCiws(Aircraft& w) {
  BossPart* best = nullptr; double bd = 1e18;
  for (BossPart* p : parts) if (p->part == "ciws" && p->alive) { const double d = p->pos().distanceToSquared(w.pos()); if (d < bd) { bd = d; best = p; } }
  return best;
}
void StingrayDirector::updateCiwsHelp() {
  const double t = sim->time;
  if (stage != "boss" || phase < 4 || sinking || allCiwsDead()) { ciwsTask.clear(); return; }
  for (Aircraft* w : wings()) {
    auto it = ciwsTask.find(w);
    if (it == ciwsTask.end()) {
      const auto r = ciwsRoll.find(w); if (t < (r == ciwsRoll.end() ? 0 : r->second)) continue;
      ciwsRoll[w] = t + 5;
      const Aircraft* tg = w->target; const bool dog = tg && tg->active() && !tg->bossPart && tg->pos().distanceTo(w->pos()) < 4000;
      if (mathRandom() >= (dog ? 0.5 : 0.8)) continue;
      BossPart* c = nearestCiws(*w); if (!c) continue;
      it = ciwsTask.emplace(w, CiwsTask{ c, t, t }).first;
    }
    CiwsTask& task = it->second;
    if (!task.ciws->alive) { BossPart* c = nearestCiws(*w); if (!c) { ciwsTask.erase(w); continue; } task.ciws = c; task.since = t; }
    const Vector3* st = stationOf(*w);
    if (!st || t < task.fireAt || w->pos().distanceTo(*st) > 600) continue;
    // 發射：必中飛彈，鎖定這一座 CIWS
    Vector3 from(w->pos()); from.addScaledVector(w->state.fwd, 12);
    Missile* m = sim->make<Missile>(WEAPONS("MSL"), w, task.ciws, from, sim);
    m->dir.subVectors(task.ciws->pos(), m->pos).normalize(); m->speed = std::max(600.0, w->state.speed + 200); m->sure = true;
    sim->missiles.push_back(m);
    SimEvent e = SimEvent::of("launch"); e.owner = w; e.missile = m; e.weapon = WEAPONS("MSL"); sim->emit(std::move(e));
    const double lr = w->weapons->lockRange(); bool uav = false;
    for (Uav* u : uavAlive()) if (u->ac->active() && u->ac->pos().distanceTo(w->pos()) < lr) { uav = true; break; }
    if (uav && mathRandom() < 0.5) { ciwsTask.erase(w); ciwsRoll[w] = t + 5; }
    else { BossPart* c = nearestCiws(*w); if (c) { task.ciws = c; task.since = t; task.fireAt = t + 2.5; } else ciwsTask.erase(w); }
  }
}
void StingrayDirector::updateBait() {
  const double t = sim->time;
  if (!baitWanted()) { baitNext = std::max(baitNext, t + rnd(1, 3)); return; }
  if (stage != "search" || t < baitNext) return;
  Aircraft* w = nullptr; double wd2 = 1e18;
  for (Aircraft* a : wings()) { if (!atStation(*a)) continue; const double d = a->pos().distanceToSquared(pos); if (d < wd2) { wd2 = d; w = a; } }
  if (!w) { baitNext = t + 1; return; }
  baitNext = t + rnd(3, 7);
  wingShot(w);
}
void StingrayDirector::updateBaitHelp() {
  const double t = sim->time;
  if (stage != "boss" || sinking || phase >= 4 || !partsLive || !cloaked || allCiwsDead()) { baitHelp.clear(); return; }
  for (Aircraft* w : wings()) {
    if (!baitHelp.count(w)) {
      const auto r = baitRoll.find(w); if (t < (r == baitRoll.end() ? 0 : r->second)) continue;
      baitRoll[w] = t + 5;
      if (mathRandom() >= 0.8) continue;
      rollProbeAng(w->slot); baitHelp.insert(w);
    }
    if (!atStation(*w)) continue;
    wingShot(w);
    baitHelp.erase(w); rollProbeAng(w->slot); baitRoll[w] = t + 5;
  }
}
// ---- Spoiler 的冷卻估計
StingrayDirector::EstCount StingrayDirector::estCount() {
  const double t = sim->time; EstCount r{ 0, 1e9 };
  for (BossPart* p : parts) { if (p->part != "ciws") continue; if (!p->alive) { r.n++; continue; } const auto it = est.find(p); const double e = it == est.end() ? -1 : it->second; if (e > t) { r.n++; r.soonest = std::min(r.soonest, e - t); } }
  return r;
}
void StingrayDirector::updateEstimates() {
  const double t = sim->time;
  if (intercepts < 10 || !cloaked || allCiwsDead()) { estPrev = 0; actPrev = coolingCount(); return; }
  int en = 0; double soonest = 1e9;
  for (BossPart* p : parts) {
    if (p->part != "ciws") continue;
    if (!p->alive) { en++; continue; }
    const auto it = est.find(p); const double e = it == est.end() ? -1 : it->second;
    if (e > t) { en++; soonest = std::min(soonest, e - t); }
    else if (e > 0 && t - e > 2 && p->icd > t && once("estLate")) say(Steps{ "09027" }, Opt().Lane("c"));
  }
  const std::string ek = "say:est" + std::to_string(en);
  if (en > estPrev && en >= 2 && en <= 4 && T0(ek, -1e9) <= t - 20) { t0[ek] = t; say(Steps{ en == 2 ? "09022" : en == 3 ? "09023" : "09024" }, Opt().Lane("c").Ok([this, en] { return cloaked && estCount().n == en; })); }
  if (en >= 2 && en < 5 && soonest < 5 && t - estSoonT > 25) { estSoonT = t; say(Steps{ "09025" }, Opt().Lane("c").Ok([this] { const EstCount e = estCount(); return cloaked && e.n >= 2 && e.n < 5 && e.soonest < 5; })); }
  const int act = coolingCount();
  if (actPrev >= 4 && act < 4) {
    if (resetN++ == 0) say(Steps{ "09028" }, Opt().Lane("c"));
    else { static const char* const R[3] = { "09029", "09030", "09031" }; sayOne({ R[int(std::floor(mathRandom() * 3))] }, 20, "reset"); }
  }
  estPrev = en; actPrev = act;
}
void StingrayDirector::onIntercept(BossPart& by) {
  const double t = sim->time; const auto it = est.find(&by); const double prev = it == est.end() ? -1 : it->second;
  if (intercepts >= 10 && prev > t + 2 && once("estEarly")) say(Steps{ "09026" }, Opt().Lane("c"));
  est[&by] = by.icd + rnd(-5, 5);
  intercepts++; lastIcptT = t;
}

// ------------------------------------------------------------------ 前兩波
void StingrayDirector::startWave(int i) {
  const Aircraft& pl = *sim->player; Vector3 c; double head;
  if (i == 0) {
    c.set(D02_POS.wave1.x, 20000 * 0.3048, D02_POS.wave1.z);
    head = headDeg(pl.pos().x - c.x, pl.pos().z - c.z);
    w1c.copy(c);
  } else {
    // 第二波：無人機在 RAVEN 1 後方 8 km，戰機在無人機群後方 15.24 km 待命
    const Vector3 r = raven ? raven->pos() : Vector3(30000, pl.pos().y, -58000);
    head = headDeg(pl.pos().x - r.x, pl.pos().z - r.z);
    const Vector3 back(-jsm::sin(head * DEG), 0, jsm::cos(head * DEG));
    Vector3 ud(r); ud.addScaledVector(back, 8000); ud.y = 20000 * 0.3048;
    spawnUavs(8, ud, head, 90);
    c.copy(ud).addScaledVector(back, HOLD_BACK); c.y = 20000 * 0.3048;
  }
  const size_t had = sim->aircraft.size();
  sim->spawnWave(i, c, head);
  const std::vector<Aircraft*> list(sim->aircraft.begin() + long(had), sim->aircraft.end());
  if (i == 1) { for (Aircraft* a : list) { a->holdBack = true; a->target = nullptr; a->tgt = true; } for (Uav& u : uavs) if (u.ac->wave == 90) u.ac->tgt = true; }
  SimEvent e = SimEvent::of("wave"); e.wave = i + 1; e.count = int(list.size()); e.reason = "劇情"; e.dirName = "east"; e.last = i == 1; sim->emit(std::move(e));
  stage = i == 0 ? "wave1" : "wave2"; t0["wave"] = sim->time;
  if (i == 0) w1Music = list; else setMusic(9);
  if (i == 0) objective("DESTROY ALL HOSTILES", "擊落敵機"); else objective("RESCUE RAVEN 1", "救援 RAVEN 1：先清無人機");
}
void StingrayDirector::onDestroyed(Aircraft& victim, Aircraft* killer) {
  if (!victim.bossPart) return;
  auto& bp = static_cast<BossPart&>(victim); const PartKind kind = bp.part;
  const auto gone = [&](const char* k) { return alive(k).empty(); };
  const Opt c = Opt().Lane("c");
  if (kind == "ciws") { if (gone("ciws")) say(Steps{ "10020" }, c); else { sayOne(KILL().at("ciws"), 6, "k:ciws"); if (once("kCiwsFc")) say(Steps{ 1.5, "10019" }, c); } }
  else if (kind == "sam") { if (gone("sam")) say(Steps{ "10023" }, c); else sayOne(KILL().at("sam"), 6, "k:sam"); }
  else if (kind == "aagun") { if (gone("aagun")) say(Steps{ "10027" }, c); else sayOne(KILL().at("aagun"), 6, "k:aagun"); }
  if (kind == "core") {      // 震盪束產生器
    SimEvent e = SimEvent::of("explosion"); e.pos = bp.pos(); e.size = 6; e.isMissile = true; e.blue = true; e.anzu = true; sim->emit(std::move(e));
    if (countdown || (cdSaid != 0 && !cdDone)) sim->emit(SimEvent::of("s2cdAbort"));
    say("emDown", Opt().Force()); beamStop(); if (seq == "charge" || seq == "fire" || seq == "post") { seq = "vis"; seqT = 4; }
    sim->damage(*hull, STINGRAY().coreBonusDamage, killer, "CORE");
    if (enginesLeft() == 0 && hull->alive && hull->hp <= 0) sim->destroy(*hull, killer, "CORE");
  }
  if (kind == "engine" || kind == "mainEngine") {
    const int left = enginesLeft();
    if (kind == "mainEngine") { say(Steps{ "10033" }, c); if (once("mainEngFc")) say(Steps{ 1, "10034", "10035" }, c); }
    else if (once("eng1")) say(Steps{ "10028", "10029", "10030" }, c);
    else if (left == 0) say(Steps{ "10032" }, c);
    else sayOne(KILL().at("engine"), 6, "k:engine");
    if (left == 1 && once("lastEng")) say("lastEng", Opt().Ok([this] { return enginesLeft() == 1; }));
    if (left == 0 && !core->alive && hull->alive && hull->hp <= 0) sim->destroy(*hull, killer, "ENGINE");
  }
  if (&bp == hull) onBossDown();
}
void StingrayDirector::onDamage(Aircraft&, Aircraft*) {}
/** 本體 HP 歸零但引擎、產生器還在：不擊毀 */
bool StingrayDirector::vetoDestroy(Aircraft& target) {
  if (&target != hull) return false;
  if (enginesLeft() <= 0 && !core->alive) return false;
  if (!hpZero) { hpZero = true; say(Steps{ "10118", "10119" }); say(Steps{ "10120", "10121" }, Opt().Ok([this] { return enginesLeft() > 0; })); }
  return true;
}
void StingrayDirector::onResult(const std::string& r, const std::string&) {
  if (r != "victory" || music != 12) setMusic(1);
  beamStop(); lasers.clear(); for (BossPart* p : parts) p->beamRef = nullptr;
  countdown.reset(); jam.on = false; ghosts.clear();
}

// ------------------------------------------------------------------ 無人機
void StingrayDirector::spawnUavs(int n, const Vector3& from, double headingDeg, int wave, bool disperse) {
  const auto& U = STINGRAY().uav; AircraftDefinition& D = UAV_DEF();
  for (int i = 0; i < n; i++) {
    UnitLoadout lo = newEnemyUnit(); lo.slot = "uav" + std::to_string(wave) + "_" + std::to_string(uavs.size()); lo.callsign = "UAV"; lo.std = "MSL"; lo.sp1.reset(); lo.sp2.reset(); lo.aiStyle = "aggressive"; lo.tgt = false;
    lo.difficulty = int(std::max(1.0, std::min(4.0, jsRound(U.skill))));
    Aircraft* ac = sim->make<Aircraft>(&D, "enemy", lo);
    ac->wave = wave; ac->tgt = false;
    ac->ai = std::make_unique<AIController>(ac, sim, i);
    ac->ai->accFix = rnd(U.acc[0], U.acc[1]); ac->ai->applyGroup();
    const int col = (i % 5) - 2, row = i / 5;
    const double lateral = n == 1 ? 0 : 2.0 * i / (n - 1) - 1, heading = headingDeg * DEG, fan = headingDeg + lateral * 80 + rnd(-3, 3);
    const double x = disperse ? from.x + jsm::cos(heading) * lateral * 250 : from.x + col * 60 + rnd(-15, 15);
    const double z = disperse ? from.z + jsm::sin(heading) * lateral * 250 : from.z + row * 90 + rnd(-15, 15);
    const double drop = disperse ? (i % 3) * 38 : row * 40;
    sim->place(*ac, x, from.y - drop, z, disperse ? fan : headingDeg + rnd(-25, 25));
    ac->state.speed = D.cruiseSpeed;
    if (disperse) {
      Vector3 exit(ac->state.fwd); exit.setY(-0.10 - (i % 3) * 0.045).normalize();
      ac->state.vel.copy(exit).multiplyScalar(ac->state.speed);
      ac->ai->launchDeparture = AIController::LaunchDeparture{ exit, sim->time + 2.4 };
    } else ac->state.vel.copy(ac->state.fwd).multiplyScalar(ac->state.speed);
    ac->spawned = true;
    sim->aircraft.push_back(ac); sim->totalEnemies++;
    Uav u; u.ac = ac; u.batch = wave; uavs.push_back(u);
    SimEvent e = SimEvent::of("spawn"); e.aircraft = ac; sim->emit(std::move(e));
  }
}
void StingrayDirector::releaseUavs(int n, bool doomOld) {
  const double head = headDeg(vel.x, vel.z);
  batch++;
  if (stage == "boss" && doomOld) for (Uav& u : uavs) if (u.ac->alive && !u.doomAt && u.batch != 100 + batch) {      // 舊的那批啟動 20 秒自毀倒數，速度、轉彎 150%
    u.doomAt = sim->time + 20;
    AircraftDefinition d = *u.ac->def; const double k = 1.5;
    d.maxSpeed *= k; for (auto* o : { &d.maxSpeedSL, &d.milSpeed, &d.milSpeedSL }) if (*o) **o *= k;
    d.cruiseSpeed *= k; d.acceleration *= k; d.afterburnerThrust = d.afterburnerThrust * k * k; d.pitchRate *= k; d.rollRate *= k; d.yawRate *= k; d.maxG *= k;
    u.ac->setOwnDef(d);
  }
  spawnUavs(n, Vector3(pos.x, pos.y - 45, pos.z), head, 100 + batch, true);
}
/** 舊一批 UAV 的自毀倒數：衝向最近的我方，近接引信同 SAAM；時間到還沒撞上就原地引爆（同 MPBM） */
void StingrayDirector::updateUavDoom() {
  const double t = sim->time; const WeaponDefinition &BP = *WEAPONS("SAAM"), &MP = *WEAPONS("MPBM");
  for (Uav& u : uavs) {
    if (!u.doomAt || !u.ac->alive) continue;
    Aircraft* ac = u.ac; AIController* ai = ac->ai.get();
    if (t >= *u.doomAt) {
      const double R = MP.burstRadius && *MP.burstRadius != 0 ? *MP.burstRadius : 182.88, b0 = MP.damage, b1 = MP.burstDmg ? (*MP.burstDmg)[1] : MP.damage * 0.4;
      SimEvent e = SimEvent::of("explosion"); e.pos = ac->pos(); e.size = 3; e.isMissile = true; e.mpbm = R; e.owner = ac; sim->emit(std::move(e));
      for (Aircraft* a : sim->allies()) { if (!a->active() || a->slot == "raven") continue; const double d = std::max(0.0, ac->pos().distanceTo(a->pos()) - a->radius() * 0.5); if (d <= R) sim->damage(*a, b0 + (b1 - b0) * std::min(1.0, d / R), ac, "UAV", "burst"); }
      sim->destroy(*ac, nullptr, "自爆"); continue;
    }
    if (ai && (!ai->ram || !ai->ram->active() || t >= u.pickT.value_or(0))) {
      u.pickT = t + 1;
      Aircraft* best = nullptr; double bd2 = INF;
      for (Aircraft* a : sim->allies()) { if (!a->active() || a->slot == "raven") continue; const double d2 = a->pos().distanceToSquared(ac->pos()); if (d2 < bd2) { bd2 = d2; best = a; } }
      const double cur = ai->ram && ai->ram->active() ? ai->ram->pos().distanceToSquared(ac->pos()) : INF;
      if ((best && best != ai->ram && bd2 < cur * 0.49) || !ai->ram || !ai->ram->active()) { u.prevD.reset(); ai->ram = best; ac->target = best; }
    }
    Aircraft* tg = ai ? ai->ram : nullptr; if (!tg) continue;
    const double d = tg->pos().distanceTo(ac->pos()), hitR = BP.fuseRadius + tg->radius() * 0.5, pr = BP.proxRadius && *BP.proxRadius != 0 ? *BP.proxRadius : 30.5;
    const bool closest = u.prevD && d > *u.prevD;
    if (d <= hitR || (d < pr && closest) || (u.prevD && *u.prevD < pr && closest)) {
      const double dd = std::min(d, u.prevD.value_or(d)), p0 = BP.proxDmg ? (*BP.proxDmg)[0] : 0.5, p1 = BP.proxDmg ? (*BP.proxDmg)[1] : 0.1;
      const double mul = dd <= hitR ? 1 : p0 + (p1 - p0) * std::min(1.0, std::max(0.0, (dd - hitR) / std::max(1.0, pr - hitR)));
      boom(*sim, ac->pos(), 1.15);
      sim->damage(*tg, BP.damage * mul, ac, "UAV", "prox");
      sim->destroy(*ac, nullptr, "自爆"); continue;
    }
    u.prevD = d;
  }
}
void StingrayDirector::selfDestruct(int b) {
  bool did = false; const auto& U = STINGRAY().uav;
  for (Uav* u : uavAlive(b)) {
    did = true; boom(*sim, u->ac->pos(), 2.2);
    for (Aircraft* a : sim->allies()) if (a->active() && a->pos().distanceTo(u->ac->pos()) < U.selfDestructR) sim->damage(*a, U.selfDestructDmg, nullptr, "UAV");
    sim->destroy(*u->ac, nullptr, "自爆");
  }
  if (did && once("sd")) say(Steps{ 1, "sd" });
}

// ------------------------------------------------------------------ 搜索的漣漪、直接開打、距離、干擾
void StingrayDirector::addShadow() {
  const auto& P = STINGRAY().path;
  for (int tries = 0; tries < 30; tries++) {
    const double a = rnd(0, 6.28), d = rnd(9000, 22000), cx = pos.x + jsm::cos(a) * d, cz = pos.z + jsm::sin(a) * d;
    if (arenaDist(cx, cz) > ARENA_HALF * 0.85) continue;
    if (std::any_of(shadows.begin(), shadows.end(), [&](const Shadow& s) { return hypot2(s.cx - cx, s.cz - cz) < 7000; })) continue;
    Shadow s; s.pos.set(cx, P.alt, cz); s.a = rnd(0, 6.28); s.cx = cx; s.cz = cz; s.r = rnd(1500, 3000); s.alive = true; shadows.push_back(s);
    return;
  }
}
void StingrayDirector::rippleTick(double dt) {
  const double t = sim->time; const auto& BP = STINGRAY().search;
  for (Shadow& s : shadows) if (s.alive) { s.a += (60 / s.r) * dt; s.pos.set(s.cx + jsm::cos(s.a) * s.r, s.pos.y, s.cz + jsm::sin(s.a) * s.r); }
  ripples.erase(std::remove_if(ripples.begin(), ripples.end(), [&](const Ripple& r) { return !(t - r.t < BP.rippleLife); }), ripples.end());
  for (int i = int(pend.size()) - 1; i >= 0; i--) if (pend[size_t(i)].t <= t) { const Ripple p = pend[size_t(i)]; ripples.push_back({ p.x, p.z, t }); pend.erase(pend.begin() + i); sim->emit(SimEvent::of("s2ripple")); }
  rippleNext -= dt;
  if (rippleNext > 0) return;
  rippleNext = rnd(BP.rippleGap[0], BP.rippleGap[1]);
  const double d0 = resync ? rnd(BP.resync[0], BP.resync[1]) : 0, jx = rnd(-BP.jitter, BP.jitter), jz = rnd(-BP.jitter, BP.jitter);
  pend.push_back({ pos.x + jx, pos.z + jz, t + d0 });
  bool live = false;
  for (const Shadow& s : shadows) if (s.alive) { live = true; const double x = rnd(-BP.jitter, BP.jitter), z = rnd(-BP.jitter, BP.jitter), r = rnd(BP.relay[0], BP.relay[1]); pend.push_back({ s.pos.x + x, s.pos.z + z, t + r }); }
  if (live) doubleRipples++;
}
/** 測試用（d02Search）：跳過開場與兩波，僚機放在 ANZU 附近，直接開打 */
void StingrayDirector::skipToSearch() {
  if (anzuScript == "hold" || anzuScript == "inbound") { wd.x = 15800; wd.z = -35300; }
  if (!anzuScript.empty()) { anzuScript = ""; wd.init = false; }
  place(0);
  for (const auto& w : sim->roster.waves) sim->totalEnemies -= int(w.units.size());
  for (const char* k : { "m0", "start", "ping", "w1clear", "w2clear", "decoy", "orderHint", "icpt1", "fk" }) f[k] = true;
  Vector3 back(-fwd.x, 0, -fwd.z); back.normalize(); const Vector3 right(-back.z, 0, back.x);
  Vector3 c(pos); c.addScaledVector(back, 2500).addScaledVector(right, 2500); c.y = STINGRAY().path.alt + 1500;
  const double hd = headDeg(pos.x - c.x, pos.z - c.z);
  const Vector3 r(jsm::cos(hd * DEG), 0, jsm::sin(hd * DEG)), b(-jsm::sin(hd * DEG), 0, jsm::cos(hd * DEG));
  static const double form[4][3] = { { 0, 0, 0 }, { 95, -10, 120 }, { -95, -10, 120 }, { 190, -20, 240 } };
  const auto al = sim->allies();
  for (size_t i = 0; i < al.size(); i++) {
    const double f0 = i < 4 ? form[i][0] : 0, f1 = i < 4 ? form[i][1] : 0, f2 = i < 4 ? form[i][2] : 300 + double(i) * 120;
    sim->place(*al[i], c.x + r.x * f0 + b.x * f2, c.y + f1, c.z + r.z * f0 + b.z * f2, hd);
  }
  startFight();
}
void StingrayDirector::startFight() {
  distKm = -1; distStep = STINGRAY().base.startKm;
  for (Shadow& s : shadows) s.alive = false;
  ghosts.clear();
  startBoss();
  const double t = sim->time + ANZU_CINE_SEC;
  for (BossPart* p : parts) if (p->part == "ciws" && p->alive) p->icd = t + rnd(20, 30);
}
void StingrayDirector::updateDistance(double dt) {
  if (distKm < 0) return;
  distKm = std::max(0.0, distKm - (STINGRAY().speed * dt) / 1000);
  const auto& T = DIST_CALL();
  for (size_t i = 0; i < T.size(); i++) {
    const double km = T[i].first;
    if (!(distKm <= km && distStep > km)) continue;
    distStep = km; const double lo = i + 1 < T.size() ? T[i + 1].first : 0;
    Steps s{ RunStep([this] { return !sim->cine(); }) }; for (const auto& id : T[i].second) s.push_back(RunStep(id));
    say(s, Opt().Pr(2).Lane("c").Ok([this, km, lo] { return distKm <= km + 1 && distKm > lo && sim->result.empty(); }));
    break;
  }
  if (distKm <= 0 && !F("dist0")) {
    f["dist0"] = true;
    SimEvent e = SimEvent::of("scene"); e.ids = { M("10134") }; e.pr = 0; e.force = true; e.clear = true; sim->emit(std::move(e));
    sim->endMission("defeat", "ANZU 抵達射擊位置");
  }
}
void StingrayDirector::updateJam(double dt) {
  const double t = sim->time; const auto& BP = STINGRAY().search;
  if (jam.on && t >= jam.until) jam.on = false;
  if (t < jamBlockedUntil || repairing()) { jam.on = false; ghosts.clear(); return; }
  jam.next -= dt;
  if (!jam.on && jam.next <= 0) {
    jam.on = true; jam.until = t + BP.jamSec; jam.next = rnd(BP.jamGap[0], BP.jamGap[1]); jam.count++;
    SimEvent e = SimEvent::of("s2jam"); e.sec = BP.jamSec; sim->emit(std::move(e));
  }
  const Aircraft& pl = *sim->player;
  if (!pl.alive || t > T0("ghostEnd", 0)) ghosts.clear();
  for (int i = int(ghosts.size()) - 1; i >= 0; i--) {
    Ghost& g = ghosts[size_t(i)]; const double sp = g.vel.length(); Vector3 w;
    w.subVectors(pl.pos(), g.pos).normalize().multiplyScalar(sp);
    g.vel.lerp(w, std::min(1.0, dt * 1.5)).setLength(sp);
    g.pos.addScaledVector(g.vel, dt);
    if (g.pos.distanceTo(pl.pos()) < 150) ghosts.erase(ghosts.begin() + i);
  }
}

// ------------------------------------------------------------------ CIWS：攔飛彈、照射戰機
void StingrayDirector::updateIntercept(double dt) {
  const double t = sim->time; const auto& K = STINGRAY().ciws;
  const bool fighting = stage == "boss" && !sinking, searching = stage == "search" || stage == "reveal";
  if (!fighting && !searching) return;
  const auto cs = alive("ciws"); const double low = pos.y - 10 * 0.3048;
  for (Missile* m : sim->missiles) {
    if (!m->alive || m->owner->faction != "ally") continue;
    IcptInfo& I = icptInfo[m]; if (I.seen) continue;
    if (m->owner->isPlayer && sub == "probe") playerFired = true;
    I.seen = true;
  }
  bool missileThreat = false; const bool scriptOnly = searching && sub != "probe";
  if (t >= ciwsNext) {
    Missile* pm = nullptr; BossPart* by = nullptr; double bd = K.range;
    for (Missile* m : sim->missiles) {
      if (!m->alive || m->owner->faction != "ally" || m->pos.y < low) continue;
      if (scriptOnly && !m->s2Script) continue;
      if (m->flown < 250 * 0.3048) continue;
      for (BossPart* c : cs) {
        const double d = c->pos().distanceTo(m->pos);
        if (d >= K.range) continue;
        missileThreat = true;
        IcptInfo& I = icptInfo[m];
        if ((c->icd > t && c->laserT <= 0) || I.by.count(c)) continue;
        auto roll = I.roll.find(c); if (roll == I.roll.end()) roll = I.roll.emplace(c, m->s2Script || mathRandom() < K.engage).first;
        if (!roll->second) continue;
        if (d < bd) { bd = d; by = c; pm = m; }
      }
    }
    if (pm && by) {
      icptInfo[pm].by.insert(by);
      if (by->laserT > 0) { by->laserT = 0; by->laserTarget = nullptr; if (by->beamRef) by->beamRef->until = t; by->gunCd = K.laserGap; }      // 照射戰機讓位給攔飛彈
      by->icd = t + K.cooldown;
      onIntercept(*by);
      ciwsNext = t + rnd(K.stagger[0], K.stagger[1]);
      SimEvent e = SimEvent::of("s2laser"); e.pos = by->pos(); sim->emit(std::move(e));
      Vector3 v(pm->pos); v.sub(by->pos()).normalize().multiplyScalar(K.beamLen);
      auto L = std::make_shared<BossPart::Laser>(); L->s = by->pos(); L->e = by->pos(); L->e.add(v); L->until = t + K.laserSec; L->hit = true; L->from = by; L->off = v; lasers.push_back(L);
      pm->alive = false; if (pm->outcome == "flying") pm->outcome = "miss";
      if (fighting) icptOf[pm->owner].push_back(t);
      boom(*sim, pm->pos, 0.7);
      if (fighting && decloaks >= 1 && once("icptV")) say("icpt1");
    }
  }
  if (!fighting) return;
  const auto burn = [&](Aircraft& o, BossPart* from) { bossHit = true; sim->damage(o, K.laserDps * dt, from, "TLS"); bossHit = false; };
  // 光束穿透到長度極限，途中碰到的我方飛機都會被燒到
  for (size_t i = 0; i < lasers.size(); i++) {
    const auto L = lasers[i];
    if (L->until <= t || L->track) continue;
    Vector3 u; u.subVectors(L->e, L->s); const double len = u.length(); if (len < 1) continue; u.multiplyScalar(1 / len);
    for (Aircraft* o : sim->allies()) {
      if (!o->active()) continue;
      Vector3 w; w.subVectors(o->pos(), L->s); const double al = w.dot(u);
      if (al < 0 || al > len) continue;
      if (w.addScaledVector(u, -al).lengthSq() < 36) burn(*o, L->from);
    }
  }
  for (BossPart* c : cs) {
    if (c->laserT > 0) {
      c->laserT -= dt;
      Aircraft* a = c->laserTarget;
      if (!a || !a->active() || a->pos().distanceTo(c->pos()) > K.reach || a->pos().y < pos.y - 3.048) { c->laserT = 0; c->gunCd = K.laserGap; continue; }
      auto L = c->beamRef; if (!L || L->until < t) { L = c->beamRef = std::make_shared<BossPart::Laser>(); L->from = c; lasers.push_back(L); }
      L->until = t + 0.1; L->s.copy(c->pos()); L->hit = c->laserOn; L->track = c->laserOn;
      if (c->laserOn) {
        Vector3 v; v.subVectors(a->pos(), c->pos()).normalize();
        L->e.copy(c->pos()).addScaledVector(v, K.beamLen);
        burn(*a, c);
        for (Aircraft* o : sim->allies()) {
          if (!o->active() || o == a) continue;
          Vector3 w; w.subVectors(o->pos(), c->pos()); const double al = w.dot(v);
          if (al < 0 || al > K.beamLen) continue;
          if (w.addScaledVector(v, -al).lengthSq() < 36) burn(*o, c);
        }
      } else L->e.copy(c->pos()).addScaledVector(c->laserOff, K.beamLen);
      if (c->laserT <= 0) c->gunCd = K.laserGap;
      continue;
    }
    c->gunCd -= dt;
    if (missileThreat || c->gunCd > 0 || c->icd > t || t < ciwsNext) continue;
    Aircraft* best = nullptr; double bd = K.laserRange;
    for (Aircraft* a : sim->allies()) {
      if (!a->active() || a->pos().y < low || a->slot == "raven" || repairing()) continue;
      const double d = a->pos().distanceTo(c->pos()); if (d >= bd) continue;
      if (std::any_of(cs.begin(), cs.end(), [a](BossPart* o) { return o->laserT > 0 && o->laserTarget == a; })) continue;
      bd = d; best = a;
    }
    if (!best) { c->gunCd = 0.3; continue; }
    if (mathRandom() >= K.laserHit) { c->gunCd = 1; continue; }
    c->laserOn = false;
    const bool nearOne = mathRandom() < 0.5; const double off = (nearOne ? rnd(0, 200) : rnd(200, 600)) * 0.3048;
    Vector3 u = rnd3(1, 1, 1), w; w.subVectors(best->pos(), c->pos()).normalize(); u.addScaledVector(w, -u.dot(w)); if (u.lengthSq() < 1e-4) u.set(0, 1, 0);
    c->laserOff.copy(u.normalize().multiplyScalar(off)).add(best->pos()).addScaledVector(best->state.vel, 0.4).sub(c->pos()).normalize();
    if (best->isPlayer) threat.laser = t + K.laserSec;
    if (once("laser1")) say("laser1");
    c->laserTarget = best; c->laserT = K.laserSec; c->icd = t + K.cooldown; ciwsNext = t + rnd(K.stagger[0], K.stagger[1]);
    SimEvent e = SimEvent::of("s2laser"); e.pos = c->pos(); sim->emit(std::move(e));
  }
}

// ------------------------------------------------------------------ AAM、AA GUN、無人機護衛
std::optional<StingrayDirector::GunOn> StingrayDirector::aagunOn() const { if (gunBurst > 0 && gunBy && gunBy->alive && gunAt) return GunOn{ gunBy, gunAt }; return std::nullopt; }
bool StingrayDirector::isAam(const Missile* m) const { return std::any_of(aams.begin(), aams.end(), [m](const Aam& a) { return a.m == m; }); }
std::optional<StingrayDirector::GunAimS2> StingrayDirector::gunAim() const { if (gunBurst > 0 && gunBy && gunAt) return GunAimS2{ gunBy, gunAt }; return std::nullopt; }
void StingrayDirector::updateUavGuard() {
  Aircraft& pl = *sim->player; const double t = sim->time; const auto& G_ = STINGRAY().uav;
  const bool on = revealed && stage != "end" && pl.alive && !sim->freeFlight;
  for (Aircraft* ac : sim->enemies()) {
    if (ac->def->id != "UAV" || !ac->ai) continue;
    if (ac->ai->ram || !ac->alive || !on) { ac->s2Guard = false; ac->ai->guard.reset(); continue; }
    if (guardInit.insert(ac).second) ac->s2GuardNext = t + rnd(0, G_.guardCheck);
    if (ac->s2Guard && t >= ac->s2GuardUntil) { ac->s2Guard = false; ac->s2GuardNext = t + G_.guardCheck; }
    if (!ac->s2Guard && t >= ac->s2GuardNext) {
      ac->s2GuardNext = t + G_.guardCheck;
      if (mathRandom() < G_.guardChance) { ac->s2Guard = true; ac->s2GuardUntil = t + G_.guardSec; ac->s2GuardF = rnd(0.35, 0.65); ac->s2GuardOff = rnd3(80, 40, 80); }
    }
    if (!ac->s2Guard) { ac->ai->guard.reset(); continue; }
    const Aircraft* tg = pl.target && pl.target->bossPart && pl.target->active() ? pl.target : hull;
    if (!ac->ai->guard) ac->ai->guard.emplace();
    ac->ai->guard->copy(pl.pos()).lerp(tg->pos(), ac->s2GuardF).add(ac->s2GuardOff).addScaledVector(pl.vel(), 0.6);
    if (ac->target != &pl) ac->target = &pl;
  }
}
/** 難度等級：簡單 0、普通 1、困難 2、ACE 3（C++ 的難度表照字母排，不能用位置） */
int StingrayDirector::difficultyLevel() { const std::string& d = sim->roster.settings.difficulty; return d == "easy" ? 0 : d == "hard" ? 2 : d == "ace" ? 3 : 1; }
void StingrayDirector::updateDefense(double dt) {
  const auto& SA = STINGRAY().aam; const auto& GA = STINGRAY().aagun;
  for (int i = int(aams.size()) - 1; i >= 0; i--) {
    const Aam a = aams[size_t(i)];
    if (!a.m->alive) { aams.erase(aams.begin() + i); continue; }
    if (a.m->pos.distanceToSquared(a.from) > SA.flight * SA.flight) { a.m->alive = false; if (a.m->outcome == "flying") a.m->outcome = "lost"; aams.erase(aams.begin() + i); }
  }
  if (stage != "boss" || sinking) { gunBurst = 0; return; }
  const int lv = difficultyLevel();
  samT -= dt;
  if (samT <= 0) {
    samRoll -= dt;
    if (samRoll <= 0) {
      samRoll = 1;
      const auto sams = alive("sam"); std::vector<Aircraft*> tg;
      for (Aircraft* a : sim->allies()) if (a->active() && a->pos().distanceTo(pos) < SA.range && !repairing() && firePathClear(pos, *a, 3)) tg.push_back(a);
      if (!sams.empty() && !tg.empty() && mathRandom() < std::min(1.0, SA.desire + SA.desireStep * lv)) {
        BossPart* launcher = sams[size_t(nextAam) % sams.size()];
        nextAam++;
        Aircraft* target = tg[size_t(std::floor(mathRandom() * double(tg.size())))];
        Missile* m = launchSam(*sim, *launcher, *target);
        launcher->aiAccuracy = std::min(1.0, SA.accuracy + SA.accuracyStep * lv);
        aams.push_back({ m, m->pos });
        if (once("aam1")) say("aam1");
        samT = SA.cooldown; samRoll = 0;
      }
    }
  }
  const double R = GA.range;
  if (gunBurst > 0) {
    BossPart* g = gunBy; Aircraft* a = gunAt;
    gunBurst -= dt;
    if (!g || !g->alive || !a || !a->active() || repairing() || a->pos().distanceTo(g->pos()) > R * 1.3 || a->pos().y < pos.y - 3.048) { gunBurst = 0; return; }
    gunCd -= dt;
    while (gunCd <= 0) {
      gunCd += 1 / GA.rof; fireShell(*sim, *g, *a, 0.95);
      if (sim->bullets.empty() || sim->bullets.back().owner != g) continue;
      Bullet& b = sim->bullets.back();
      b.life = GA.flight / GUN().bulletSpeed;
      if (mathRandom() >= std::min(1.0, GA.accuracy + GA.accuracyStep * lv)) {      // 偏開，從旁邊 15～45 m 擦過去
        const double dist = std::max(100.0, a->pos().distanceTo(g->pos())), sp = b.vel.length();
        Vector3 u = rnd3(1, 1, 1), w(b.vel); w.multiplyScalar(1 / sp); u.addScaledVector(w, -u.dot(w)); if (u.lengthSq() < 1e-4) u.set(0, 1, 0);
        u.normalize(); b.vel.addScaledVector(u, sp * rnd(15, 45) / dist).setLength(sp); shareShellVel(*sim, b.vel);
      }
    }
    return;
  }
  gunT -= dt; if (gunT > 0) return;
  gunRoll -= dt; if (gunRoll > 0) return;
  gunRoll = 1;
  const auto guns = alive("aagun"); if (guns.empty()) return;
  struct Near { Aircraft* a; BossPart* g; }; std::vector<Near> nearBy;
  for (Aircraft* a : sim->allies()) {
    if (repairing() || !a->active() || a->pos().y < pos.y - 3.048) continue;
    BossPart* bg = nullptr; double bd = R;
    for (BossPart* g : guns) { const double d = g->pos().distanceTo(a->pos()); if (d < bd) { bd = d; bg = g; } }
    if (bg) nearBy.push_back({ a, bg });
  }
  if (nearBy.empty() || mathRandom() >= std::min(1.0, GA.chance + GA.desireStep * lv)) return;
  const Near pick = nearBy[size_t(std::floor(mathRandom() * double(nearBy.size())))];
  gunBy = pick.g; gunAt = pick.a; gunBurst = GA.burst; gunCd = 0;
  if (once("aagun1")) say("aagun1");
  gunT = GA.burst + GA.cooldown; gunRoll = 0;
  if (pick.a->isPlayer) threat.aa = sim->time + GA.burst;
}
void StingrayDirector::updateShadowHits() {
  if (shadows.empty()) return;
  for (Missile* m : sim->missiles) {
    if (!m->alive || m->owner->faction != "ally") continue;
    for (Shadow& s : shadows) {
      if (!s.alive || hypot2(m->pos.x - s.pos.x, m->pos.z - s.pos.z) > 700 || std::fabs(m->pos.y - s.pos.y) > 2500) continue;
      s.alive = false; m->alive = false; if (m->outcome == "flying") m->outcome = "hit";
      boom(*sim, s.pos, 1.2);
      sim->say("kill", m->owner->name() + " 擊毀影武者無人機");
      break;
    }
  }
}

// ------------------------------------------------------------------ 現身、登場演出
void StingrayDirector::startBoss() {
  stage = "boss"; revealed = true; phase = 1;
  partsLive = false; cloakForced = false; revealTalkDone = false; revealRuns.clear();
  for (BossPart* p : parts) p->spawned = false;
  const bool first = decloaks == 0;
  setCloak(false);
  seq = "vis"; seqT = rnd(8, 11); sub = "probe";
  if (distKm < 0 && !first) { distKm = STINGRAY().base.startKm; distStep = 1e9; }
  t0["boss"] = sim->time;
  if (first) { startCine(); refillPlayer(); }
  setMusic(11);
  jam.next = 20;
}
void StingrayDirector::refillPlayer() {
  Aircraft* pl = sim->player; if (!pl || !pl->weapons) return;
  for (auto& s : pl->weapons->slots) s.ammo = s.maxAmmo;
  pl->weapons->gunAmmo = pl->def->gunAmmo; pl->flares = pl->def->flareCount;
}
void StingrayDirector::startCine() {
  const double t = sim->time;
  Sim::Cine c; c.name = "anzu"; c.logo = "anzu"; c.title = "ANZU"; c.t0 = t; c.hold = { "J2", "J3", "J4" };
  c.sub = { "差納利斯王國　戰略打擊平台　安祖巨鳥", "KINGDOM OF CHANARIS ・ STEALTH INTERCONTINENTAL STRIKE PLATFORM ・ SISP-01" };
  sim->setCine(c);
  anzuScript = ""; wd.x = 0; wd.z = 0; place(0);      // ANZU 搬到地圖正中央，玩家搬到演出結束時它正後方 70,000 ft
  Aircraft& pl = *sim->player;
  if (pl.alive) {
    double fl = hypot2(fwd.x, fwd.z); if (fl == 0) fl = 1; const double back = 70000 * 0.3048;
    const double ex = pos.x + vel.x * ANZU_CINE_SEC, ez = pos.z + vel.z * ANZU_CINE_SEC;
    sim->place(pl, ex - (fwd.x / fl) * back, pos.y, ez - (fwd.z / fl) * back, headDeg(fwd.x, fwd.z));
    pl.prevVel.copy(pl.state.vel); settle(pl);
    for (Missile* m : sim->missiles) if (m->target == &pl) m->alive = false;
  }
  sim->formUpWingmen();
  cineEnd = t + ANZU_CINE_SEC; pristine = true;
  runs.clear(); clearScene();
  { SimEvent e = SimEvent::of("scene"); e.ids = { M("09032") }; e.pr = 0; e.delay = 0.5; e.force = true; sim->emit(std::move(e)); }
  SimEvent e = SimEvent::of("scene"); e.ids = { M("09061") }; for (const RunStep& x : V().at("revealAfter")) if (x.kind == RunStep::Kind::Key) e.ids.push_back(M(x.key));
  for (const char* id : { "09061", "09063", "09066", "09076" }) e.names[M(id)] = "LUGAL ・公開頻道";
  e.pr = 0; e.delay = 3; e.force = true; e.done = [this] { missionChange(); }; sim->emit(std::move(e));
}
bool StingrayDirector::debugAnzuCut() {
  if (!sim->result.empty()) return false;
  if (sim->cine()) { sim->setCine(std::nullopt); pristine = false; }
  decloaks = 0; debugStage("1");
  return sim->cine().has_value();
}
bool StingrayDirector::updateCine() {
  if (!sim->cine() || sim->cine()->name != "anzu") return false;
  if (sim->time >= cineEnd || !sim->result.empty() || !sim->player->alive) { sim->setCine(std::nullopt); pristine = false; return false; }
  return true;
}
void StingrayDirector::setCloak(bool on) {
  if (cloaked == on) return;
  cloaked = on;
  SimEvent e = SimEvent::of("s2cloak"); e.on = on; e.pos = pos; sim->emit(std::move(e));
  if (!on) decloaks++;
}
void StingrayDirector::missionChange() {
  const Steps& C = V().at("missionChg"); Steps s{ RunStep([this] { objective("DESTROY ANZU", "擊落 ANZU"); return true; }), C[0], RunStep([this] { if (distKm < 0) { distKm = STINGRAY().base.startKm; distStep = 1e9; } return true; }) };
  s.insert(s.end(), C.begin() + 1, C.end());
  say(s, Opt().End([this] { afterReveal(); }));
}
void StingrayDirector::afterReveal() {
  revealTalkDone = true;
  const RunPtr r1 = say("firstCloak", Opt().Start([this] { forceCloak(); }).End([this] {
    const RunPtr r2 = say(Steps{ "10060" });
    const RunPtr r3 = say(Steps{ "10061", 1, RunStep([this] { goLive(); return true; }), "10062A", "10063", "10064" });
    revealRuns = { r2, r3 };
  }));
  revealRuns = { r1 };
}
void StingrayDirector::forceCloak() {
  if (cloakForced || stage != "boss" || phase >= 4) return;
  cloakForced = true; f["cloak1"] = true;
  for (BossPart* p : parts) if (p->part == "ciws" && p->alive) p->icd = sim->time;
  if (!allCiwsDead()) { setCloak(true); seq = "hid"; seqT = 0; }
}
void StingrayDirector::goLive() {
  if (partsLive) return;
  partsLive = true;
  for (BossPart* p : parts) if (p->part != "emitter" && p->alive) p->spawned = true;
  if (barT < 0) barT = sim->time;
  dmgOK = true;
  if (once("p1uav")) releaseUavs(int(STINGRAY().uav.phase1));
}

// ------------------------------------------------------------------ 魔王戰
void StingrayDirector::updateBoss(double dt) {
  const StingrayParams& C = STINGRAY(); const double t = sim->time;
  if (sinking) return;
  updateDistance(dt);
  updateJam(dt);
  if (cloaked) { resync = true; rippleTick(dt); } else { ripples.clear(); pend.clear(); }
  if (p3RestoreAt >= 0 && t >= p3RestoreAt) { p3RestoreAt = -1; p3Restore(); }
  if (p3UavAt >= 0 && t >= p3UavAt) { p3UavAt = -1; releaseUavs(int(C.uav.phase3)); SimEvent e = SimEvent::of("scene"); e.ids = { M("10108") + "#3-3" }; e.pr = 0; e.force = true; e.jump = true; sim->emit(std::move(e)); }
  const double hf = hpFrac();
  if (dmgOK) {
    if (phase < 2 && hf <= C.phaseHp[1]) enterP2();
    if (phase < 3 && hf <= C.phaseHp[2]) enterP3();
    if (phase < 4 && hf <= C.phaseHp[3]) enterP4();
  }
  if (phase == 2 && uavWave < int(C.uav.waves.size()) && t >= T0("uavNext", 1e9)) {
    releaseUavs(int(C.uav.waves[size_t(uavWave)])); uavWave++; t0["uavNext"] = t + C.uav.waveGap;
    if (uavWave == 2) say("uav3", Opt().Lane("phase"));
  }
  updatePinned();
  if (revealTalkDone && t - T0("boss", t) > 60 && once("b60")) say("b60");
  updateEstimates();
  updateBait();
  updateCiwsHelp();
  updateBaitHelp();
  if (repairing()) for (BossPart* p : parts) if (p->part == "ciws" && p->alive) p->icd = std::max(p->icd, t + 10);
  seqT -= dt;
  if (seq == "vis") {
    if (seqT <= 0 && phase < 4 && cloakForced && coolingCount() < 5 && !allCiwsDead()) { setCloak(true); seq = "hid"; seqT = 0; if (once("cloak1")) say("firstCloak"); }
    else if (seqT <= 0 && phase >= 2 && (allCiwsDead() || phase >= 4) && core->alive) roll();
  } else if (seq == "hid") {
    if (partsLive && (coolingCount() >= 5 || allCiwsDead())) {
      pushT = t; SimEvent e = SimEvent::of("s2push"); e.pos = pos; sim->emit(std::move(e));
      setCloak(false);
      if (decloaks == 4 && once("rhythm")) say("decloak4");
      if (phase >= 2) roll(); else { seq = "vis"; seqT = 4; }
    }
  } else if (seq == "charge") updateCharge(dt);
  else if (seq == "fire") updateFire(dt);
  else if (seq == "post") { if (seqT <= 0) roll(); }
}
void StingrayDirector::updatePinned() {
  const double t = sim->time, dt = t - T0("pinTick", t); t0["pinTick"] = t;
  const bool quiet = stage == "boss" && !sinking;
  const auto sayP = [&](const std::vector<std::string>& ids) { if (!quiet) say(Steps(ids.begin(), ids.end()), Opt().Lane("c")); };
  const auto en = sim->enemies();
  const auto chasers = [&](const Aircraft* w) { int n = 0; for (Aircraft* e : en) if (e->active() && e->target == w && e->pos().distanceTo(w->pos()) < 3000) n++; return n; };
  for (const std::string k : { "wing1", "wing2", "wing3" }) {
    Aircraft* w = wing(k); auto it = pin.find(k); if (it == pin.end()) { it = pin.emplace(k, PinState()).first; it->second.t = -99; }
    PinState& P = it->second; const Pin& D = PIN().at(k);
    if (!w) { P.on = 0; continue; }
    const int n = chasers(w);
    if (n >= 2) P.on += dt;
    else {
      if (P.said && P.on > 0) {
        const double dur = t - P.t;
        if (k == "wing3" && dur < 6 && !D.self.empty() && !P.many) sayP(D.self);
        else if (k == "wing2" && P.longOn && !D.longClear.empty()) sayP(D.longClear);
        else if (P.many && !D.manyClear.empty()) sayP(D.manyClear);
        else if (!P.kingBusy) sayP(D.clear);
      }
      P.on = 0; P.said = false; P.longOn = false; continue;
    }
    if (!P.said && P.on > 3 && t - P.t > 40) {
      P.said = true; P.t = t; P.many = false; P.kingBusy = false;
      Aircraft* king = wing("wing2");
      if (k != "wing2" && king && chasers(king) >= 2) { P.kingBusy = true; sayP({ k == "wing1" ? "10058" : "10059" }); continue; }
      if (k == "wing3" && stage == "boss" && n >= 3 && !D.many.empty()) { P.many = true; sayP(D.many); }
      else sayP(D.on);
      if (k != "wing2" && king && !sim->wingOrdered()) { for (Aircraft* foe : en) if (foe->active() && foe->target == w) { if (king->ai) { king->target = foe; king->ai->retargetTimer = 6; } break; } }
    }
    if (k == "wing2" && P.said && !P.longOn && t - P.t > 10) { P.longOn = true; if (!D.longOn.empty()) sayP(D.longOn); }
  }
}
double StingrayDirector::cloakSec(const std::string& k) {
  const auto& C = STINGRAY().cloak; const bool many = uavsAlive() >= C.uavN; const auto& r = k == "on" ? (many ? C.uavOn : C.on) : (many ? C.uavOff : C.off);
  return rnd(r[0], r[1]);
}
/** 每次現身後 50% 充能震盪束；雷射全毀 = 100% */
void StingrayDirector::roll() {
  if (phase < 2) return;
  if (repairing()) { seq = "vis"; seqT = 1; return; }
  const auto& B = STINGRAY().beam;
  if (core->alive && (allCiwsDead() || mathRandom() < 0.5)) {
    beamStart(B.charge3, B.fire3);
    if (once("p3charge")) charge1Run = say(Steps{ 1, "10070", "charge1" }, Opt().Lane("phase").Pr(0));
  } else { seq = "vis"; seqT = phase >= 4 ? 4 : 0; }
}
void StingrayDirector::enterP2() {
  const auto& U = STINGRAY().uav;
  phase = 2;
  say("p3", Opt().Lane("phase"));
  uavWave = 1; releaseUavs(int(U.waves[0])); say("uav2", Opt().Lane("phase")); t0["uavNext"] = sim->time + U.waveGap;
  if (!cloaked && seq == "vis") roll();
}
bool StingrayDirector::partsLocked() const { return sim->time < p3LockUntil; }
bool StingrayDirector::attackable() const { return stage == "boss" && partsLive && dmgOK && !partsLocked() && !repairing() && !sinking; }
bool StingrayDirector::repairing() const { return phase == 3 && sim->time < p3LockUntil; }
/** HP 40%：奈米修復演出（鎖血、沒有方框、UAV 移除、不攻擊）→ 修復 10 秒 → 對話 → p3Open */
void StingrayDirector::enterP3() {
  const double t = sim->time;
  phase = 3;
  p3LockUntil = INF; p3NoBox = true; reviveFxT = -1; p3RestoreAt = -1; p3UavAt = -1;
  for (Uav& u : uavs) if (u.ac->alive) u.ac->alive = false;      // 不爆炸、不算擊墜，直接移除
  Sim::Cine c; c.name = "repair"; c.t0 = t; sim->setCine(c);
  if (cloaked) { pushT = t; SimEvent e = SimEvent::of("s2push"); e.pos = pos; sim->emit(std::move(e)); setCloak(false); seq = "vis"; seqT = 1; }
  std::vector<RunPtr> kept; for (auto& x : runs) if (x->keep) kept.push_back(x); runs = std::move(kept);
  clearScene();
  say(Steps{ "10135", "10136", "10137", 3, RunStep([this] { reviveFxT = sim->time; p3RestoreAt = sim->time + 10; return true; }) }, Opt().Lane("phase").Pr(0).Keep().Force());
  if (seq == "charge" && !beam.firing) {      // 正在充能的震盪束一律取消
    if (countdown || (cdSaid > 0 && !cdDone)) sim->emit(SimEvent::of("s2cdAbort"));
    beamStop(); cdSaid = -1; cdDone = true;
    seq = "post"; seqT = 6; beamTarget = nullptr;
  }
  Aircraft& pl = *sim->player; if (pl.target && pl.target->bossPart) { pl.target = nullptr; pl.weapons->locks.clear(); }
  f["lastEng"] = false;
}
void StingrayDirector::p3Open() {
  if (phase != 3 || p3LockUntil < 0) return;
  Aircraft& pl = *sim->player;
  if (sim->cine() && sim->cine()->name == "repair") sim->setCine(std::nullopt);
  if (pl.alive) {      // 玩家搬到 ANZU 正後方 35,000 ft
    double fl = hypot2(fwd.x, fwd.z); if (fl == 0) fl = 1; const double back = 35000 * 0.3048;
    sim->place(pl, pos.x - (fwd.x / fl) * back, pos.y, pos.z - (fwd.z / fl) * back, headDeg(fwd.x, fwd.z));
    pl.prevVel.copy(pl.state.vel); settle(pl);
  }
  for (Missile* m : sim->missiles) if (m->target && m->target->faction == "ally") m->alive = false;
  sim->formUpWingmen();
  p3LockUntil = -1; p3NoBox = false;
  objective("DESTROY ANZU", "擊墜 ANZU");
  p3UavAt = sim->time + 3;
  say(Steps{ 25, "p4b" }, Opt().Lane("phase"));
}
void StingrayDirector::p3Restore() {
  const StingrayParams& C = STINGRAY();
  const double mx = hull->maxHp != 0 ? hull->maxHp : C.hp; hull->hp = std::min(mx, std::max(0.0, hull->hp) + mx * C.repairHeal);
  say(Steps{ "10138", "10108#1-2", "10109", "10139", 1, "10140", 2, RunStep([this] { p3Open(); return true; }) }, Opt().Lane("phase").Pr(0).Keep());
  for (BossPart* p : parts) {
    if (p->part != "sam" && p->part != "aagun" && p->part != "engine" && p->part != "mainEngine" && p->part != "ciws") continue;
    const bool dead = !p->alive;
    p->alive = true; p->hp = p->maxHp; p->destroyedAt = -1; p->tumble.set(0, 0, 0); p->blastDrift.set(0, 0, 0);
    if (partsLive) p->spawned = true;
    if (p->part == "ciws") { p->icd = 0; p->laserT = 0; }
    if (dead) { SimEvent e = SimEvent::of("s2revive"); e.partUnit = p; sim->emit(std::move(e)); }
  }
}
void StingrayDirector::enterP4() {
  phase = 4;
  setCloak(false); say("p4", Opt().Lane("phase").Pr(0));
  for (BossPart* p : parts) if (p->part == "engine" || p->part == "mainEngine" || p == hull) p->tgt = true;
  if (seq == "hid" || seq == "vis") { seq = "vis"; seqT = 2; }
  releaseUavs(int(STINGRAY().uav.phase4), false);
}

// ------------------------------------------------------------------ 震盪束
void StingrayDirector::beamStart(double charge, double fire) {
  Beam& b = beam; const double aim = STINGRAY().beam.aim;
  if (!core->alive) { seq = "vis"; seqT = 4; return; }
  seq = "charge"; b.dur = charge; b.fireDur = fire; b.t = 0; b.charge = 0; b.firing = false; b.dirLocked = false;
  cdSaid = 0; cdDone = false; beamHit.clear();
  beamLead = mathRandom() < 0.5; beamLockLeft = beamLead ? 2 : 1;      // B：倒數 2 秒鎖定，打前置量；A：倒數 1 秒鎖定，打當下位置
  std::vector<Aircraft*> cands{ sim->player }; const auto wm = sim->wingmen(); cands.insert(cands.end(), wm.begin(), wm.end());
  const auto inRange = [&](Aircraft* a) { return a->active() && a->pos().distanceTo(pos) < aim; };
  cands.erase(std::remove_if(cands.begin(), cands.end(), [&](Aircraft* a) { return !inRange(a) || repairing(); }), cands.end());
  if (cands.empty()) { seq = "post"; seqT = 6; b.charge = 0; return; }
  jamBlockedUntil = sim->time + charge + fire + STINGRAY().beam.jamResume; jam.on = false;
  beamTarget = cands[0];
  Aircraft* ves = nullptr; if (b.shots == 0) for (Aircraft* w : wm) if (w->slot == "wing3" && inRange(w)) { ves = w; break; }      // 第一發瞄在 Vesper 旁邊 800 m
  beamVesper = ves && !repairing(); if (beamVesper) beamTarget = ves;
  beamHoldT = 0; beamOff.set(0, 0, 0);
  aimBeam(kPi, 1, -60 * DEG, true);
  SimEvent e = SimEvent::of("s2beam"); e.phase = "charge"; e.dur = charge; sim->emit(std::move(e));
}
void StingrayDirector::aimBeam(double maxStep, double tracking, double sweep, bool scanning) {
  Beam& b = beam; const Aircraft* a = scanning && sim->player->active() ? sim->player : beamTarget;
  if (!a || !a->active()) return;
  beamAnchor.copy(core->pos());
  Vector3 v(a->pos()); v.addScaledVector(a->state.vel, STINGRAY().beam.aimFreeze).sub(beamAnchor);
  if (!scanning) v.add(beamOff);
  const double distance = v.length(); if (distance == 0) return;
  v.multiplyScalar(1 / distance).applyAxisAngle(Vector3(0, 1, 0), sweep);
  const double ang = b.dir.angleTo(v);
  maxStep = std::min(maxStep, ang * tracking);
  if (ang <= maxStep) b.dir.copy(v); else { Vector3 u; u.crossVectors(b.dir, v).normalize(); Quaternion q; q.setFromAxisAngle(u, maxStep); b.dir.applyQuaternion(q).normalize(); }
  b.aimPoint.copy(beamAnchor).addScaledVector(b.dir, distance);
  beamLineTo(b.aimPoint, b.origin, b.dir);
}
void StingrayDirector::trackBeam(double dt, double left) {
  Beam& b = beam; const Aircraft* a = beamTarget && beamTarget->active() ? beamTarget : sim->player->active() ? sim->player : nullptr;
  if (!a) return;
  beamAnchor.copy(core->pos());
  Vector3 v; beamAimPos(*a, left, v).sub(beamAnchor);
  const double distance = v.length(); if (distance == 0) return;
  v.multiplyScalar(1 / distance);
  const double ang = b.dir.angleTo(v), remain = left - beamLockLeft, step = remain <= dt ? ang : ang * std::min(1.0, dt / remain);
  if (step >= ang - 1e-6) b.dir.copy(v);
  else { Vector3 u; u.crossVectors(b.dir, v); if (u.lengthSq() > 1e-12) { u.normalize(); Quaternion q; q.setFromAxisAngle(u, step); b.dir.applyQuaternion(q).normalize(); } else b.dir.copy(v); }
  b.aimPoint.copy(beamAnchor).addScaledVector(b.dir, distance);
  beamLineTo(b.aimPoint, b.origin, b.dir);
}
void StingrayDirector::updateCharge(double dt) {
  Beam& b = beam;
  b.t += dt;
  if (b.shots == 0 && talking(charge1Run) && b.dur - b.t < 2.5 && beamHoldT < 30) { beamHoldT += dt; b.t = b.dur - 2.5; }      // 第一發等分析講完
  b.charge = std::min(1.0, b.t / b.dur);
  const double left = b.dur - b.t, scanStart = std::min(10.0, b.dur), sweepDuration = std::max(0.25, std::min(3.0, scanStart - SWEEP_END)), scanAge = std::max(0.0, scanStart - left);
  countdown.reset();
  if (left > SWEEP_END) {
    const double pass = std::min(1.0, scanAge / sweepDuration), half = 60 * DEG;
    const double width = half * std::min(1.0, (left - SWEEP_END) / std::max(0.25, scanStart - sweepDuration - SWEEP_END));
    aimBeam(kPi, 1, pass < 1 ? half * (2 * pass - 1) : jsm::cos((scanAge - sweepDuration) * 2.1) * width, true);
  } else if (left > beamLockLeft) trackBeam(dt, left);
  else if (!b.dirLocked) {
    b.dirLocked = true;
    const Aircraft* a = beamTarget && beamTarget->active() ? beamTarget : sim->player->active() ? sim->player : nullptr;
    if (a) { beamAimPos(*a, left, b.aimPoint); beamLineTo(b.aimPoint, b.origin, b.dir); }
  }
  if (beamWarned()) {      // 座艙警告系統的倒數
    if (left <= 10) countdown = std::max(0.0, left);
    const auto warn = [this](const std::string& id) { SimEvent e = SimEvent::of("scene"); e.ids = { M(id) }; e.pr = 0; e.force = true; e.cut = true; sim->emit(std::move(e)); };
    if (cdSaid == 0) { cdSaid = left > 10.8 ? 11 : 10; warn("10095"); }
    const bool locked = left <= beamLockLeft;
    if (locked && cdSaid > 0) { cdSaid = -1; warn("10106"); sim->emit(SimEvent::of("s2lockTone")); }
    cdDone = cdSaid < 0;
    const int nx = int(std::ceil(left));
    if (!locked && cdSaid > 0 && b.t >= 1.8 && nx <= 10 && nx >= 1 && nx < cdSaid) { cdSaid = nx; warn(std::to_string(10096 + (10 - nx))); }
  }
  if (left <= 0) {
    seq = "fire"; b.t = 0; b.firing = true; b.shots++; countdown.reset(); beamHitAny = false;
    SimEvent e = SimEvent::of("s2beam"); e.phase = "fire"; e.dur = b.fireDur; e.origin = b.origin; e.dir = b.dir; sim->emit(std::move(e));
  }
}
double StingrayDirector::beamPlayerDmg() {
  const auto& B = STINGRAY().beam; const std::string& d = sim->roster.settings.difficulty;
  if (d == "easy") return warnGot ? B.hitEasy : B.hitPreEasy;
  if (d == "hard") return warnGot ? B.hitHard : B.hitPreHard;
  if (d == "ace") return warnGot ? B.hitAce : B.hitPreAce;
  return warnGot ? B.hitNormal : B.hitPreNormal;
}
void StingrayDirector::updateFire(double dt) {
  Beam& b = beam; const auto& B = STINGRAY().beam;
  b.t += dt;
  for (Aircraft* a : sim->allies()) {
    if (!a->active() || beamHit.count(a->id)) continue;
    Vector3 v; v.subVectors(a->pos(), b.origin);
    const double along = v.dot(b.dir);
    if (along < 0 || along > B.range) continue;
    if (v.addScaledVector(b.dir, -along).length() > B.radius + a->radius() * 0.5) continue;
    beamHit.insert(a->id); beamHitAny = true;
    { SimEvent e = SimEvent::of("s2beamHit"); e.target = a; sim->emit(std::move(e)); }
    if (a->isPlayer) { if (!sim->godMode && !sim->cheats.noDamage) { blackoutUntil = sim->time + B.blackout; sim->hurtPlayer(beamPlayerDmg(), "震盪束", hull); } }
    else {
      a->hp -= a->maxHp * B.hitWing; a->lastHitTime = sim->time; a->lastHitBy = hull;
      SimEvent e = SimEvent::of("damage"); e.target = a; e.amount = a->maxHp * B.hitWing; e.source = hull; e.cause = "BEAM"; sim->emit(std::move(e));
      if (a->hp <= 0) sim->destroy(*a, hull, "震盪束");
    }
  }
  if (b.t < b.fireDur) return;
  b.firing = false; b.charge = 0;
  { SimEvent e = SimEvent::of("s2beam"); e.phase = "end"; sim->emit(std::move(e)); }
  if (phase == 4) { p4shots++; if (p4shots == 2 && once("emHint")) say(Steps{ 1, "emHint" }); }
  const Opt o = Opt().Lane("beam").Pr(0);
  if (b.shots == 1) beamTalk = beamVesper ? say(Steps{ 0.5, "beam1" }, Opt(o).Ok([this] { return wing("wing3") != nullptr; })) : say(Steps{ 0.5, "10083", 2, "10084" }, o);
  else if (b.shots == 2) beamTalk = say(charge1Done ? Steps{ 0.5, "beam2" } : Steps{ 0.5, "10086", "10087" }, o);
  else if (b.shots == 3) { Steps s{ 0.5 }; for (const RunStep& x : V().at("beam3")) s.push_back(x); beamTalk = say(s, Opt(o).Keep().Force().Ok([this] { return core->alive && !sinking && stage == "boss"; })); }
  else if (!beamHitAny && mathRandom() < 0.35 && once("bmiss")) say(Steps{ 0.8, "beamMiss" });
  seq = "post"; seqT = B.jamResume; t0["beamPost"] = sim->time;
}
void StingrayDirector::beamStop() {
  if (beam.firing || beam.charge > 0) { SimEvent e = SimEvent::of("s2beam"); e.phase = "end"; sim->emit(std::move(e)); }
  beam.firing = false; beam.charge = 0; beam.dirLocked = false; countdown.reset();
}

// ------------------------------------------------------------------ 擊墜：找一條整段都是海的下滑線
void StingrayDirector::onBossDown() {
  crashHeading.copy(vel).setY(0);
  if (crashHeading.lengthSq() < 1) crashHeading.set(0, 0, -1);
  crashHeading.normalize();
  crashPoint.copy(pos).setY(0);
  const Vector3 fwd0 = crashHeading;
  double half = 300;
  for (BossPart* h : proxies) { Vector3 v; v.subVectors(h->pos(), pos); half = std::max(half, std::fabs(v.x * fwd0.z - v.z * fwd0.x) + h->radius()); }
  half += 200;
  const double H0 = std::max(60.0, CRASH_START_FT * 0.3048 - crashContactHeight()), D = H0 / jsm::tan(CRASH_DIVE);
  const auto siteOK = [&](double x, double z, double hx, double hz) {
    const double rx = -hz, rz = hx;
    for (double d = -D - 600; d <= 1800; d += 150) {
      const double top = d >= -300 ? 0.5 : (crashContactHeight() + H0 * std::min(1.0, -d / D)) - 120;
      for (const double l : { -1.0, -0.5, 0.0, 0.5, 1.0 }) if (terrainHeight(x + hx * d + rx * l * half, z + hz * d + rz * l * half) > top) return false;
    }
    return true;
  };
  const auto search = [&] {
    for (const double hd : { 0.0, 45.0, -45.0, 90.0, -90.0, 135.0, -135.0, 180.0 }) {
      const double c = jsm::cos(hd * DEG), sn = jsm::sin(hd * DEG), hx = fwd0.x * c - fwd0.z * sn, hz = fwd0.x * sn + fwd0.z * c;
      for (double radius = 0; radius <= 24000; radius += 700) for (int i = 0; i < (radius != 0 ? 16 : 1); i++) {
        const double an = i * kPi / 8, x = pos.x + jsm::cos(an) * radius, z = pos.z + jsm::sin(an) * radius;
        if (siteOK(x, z, hx, hz)) { crashPoint.set(x, 0, z); crashHeading.set(hx, 0, hz).normalize(); return; }
      }
    }
  };
  search();
  stage = "end"; sinking = true; endT = sim->time; beamStop(); jam.on = false; ghosts.clear(); cloaked = false;
  for (BossPart* p : parts) if (p != hull) p->spawned = false;
  for (Uav* u : uavAlive()) sim->destroy(*u->ac, nullptr, "失去控制");
  for (Missile* m : sim->missiles) if (m->owner->faction == "enemy") { m->alive = false; if (m->outcome == "flying") m->outcome = "miss"; }
  ripples.clear(); distKm = std::max(0.1, distKm);
  runs.clear(); clearScene(true);
  crashStartT = sim->time + 50; crashClr = false; downADone = false; t0["downMusic"] = sim->time + 5; cruiseAt = -1;
  { SimEvent e = SimEvent::of("music"); e.cue = 0; e.hold = true; sim->emit(std::move(e)); }
  say(Steps{ 10, "downA" }, Opt().Pr(0).Force().End([this] { downADone = true; }));
  SimEvent e = SimEvent::of("s2down"); e.pos = pos; sim->emit(std::move(e));
}

// ------------------------------------------------------------------ 補給
void StingrayDirector::onResupplyOut() { say("supOut", Opt().Clear()); }
void StingrayDirector::resupplyDone(const std::optional<std::string>& sp1, const std::optional<std::string>& sp2) {
  Aircraft& pl = *sim->player;
  pl.loadout.sp1 = sp1; pl.loadout.sp2 = sp2;      // 只改這一場（不寫回編成）
  const bool inf = pl.weapons->infiniteGun;
  pl.weapons = std::make_unique<WeaponSystem>(&pl, pl.loadout); pl.weapons->infiniteGun = inf;
  pl.hp = pl.maxHp; pl.flares = pl.def->flareCount; pl.flareCooldown = 0; pl.target = nullptr;
  const double lim = ARENA_HALF - 3500, px = pl.pos().x, pz = pl.pos().z, x = std::max(-lim, std::min(lim, px)), z = std::max(-lim, std::min(lim, pz));
  const bool ex = std::fabs(px) >= std::fabs(pz);      // 從離開的那一邊進場，機頭朝場內
  const double ix = ex ? -jsSign(px != 0 ? px : 1) : 0, iz = ex ? 0 : -jsSign(pz != 0 ? pz : 1);
  sim->place(pl, x, std::max(pl.pos().y, 4500.0), z, headDeg(ix, iz));
  settle(pl);
  for (Missile* m : sim->missiles) if (m->target == &pl) m->alive = false;
  sim->resupply = false; sim->outOfAreaTimer = 0;
  static const char* const K[3] = { "supInA", "supInB", "supInC" };
  say(Steps{ 1, K[int(std::floor(mathRandom() * 3))] });
}

} // namespace sim
} // namespace azr
