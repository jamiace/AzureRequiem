// src/ai/AIController.ts 的第二關部分：僚機打 Stingray 的部件、自動飛行打 Stingray（挑部件、匿蹤中找它、閃震盪束、閃砲彈與飛彈、補給、照劇本飛）。
//   主流程在 AzrAIController.cpp，自動飛行的其他部分在 AzrAIDemo.cpp。網頁版寫進共用向量 _aim 的改成參數 aim（s2Dodge 回傳 true 時一律已經改寫 aim，拿它當條件用的地方也一樣）。
#include "AzrAIController.h"
#include "AzrSim.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

static BossPart* asPart(Aircraft* h) { return h && h->bossPart ? static_cast<BossPart*>(h) : nullptr; }
static const BossPart* asPart(const Aircraft* h) { return h && h->bossPart ? static_cast<const BossPart*>(h) : nullptr; }
static bool isUav(const Aircraft& h) { return h.def->id == "UAV" || h.callsign == "UAV"; }

// ------------------------------------------------------------------ 選目標
/** 僚機打 Stingray：現形、沒有隱形時每 10 秒擲一次骰子，中了就在接下來 10 秒去打它一個活著的部件（不是本體） */
Aircraft* AIController::wingStingrayPart(Aircraft* pick, bool chased) {
  StingrayDirector* s2 = sim->s2.get();
  if (!s2 || !s2->revealed || s2->stage == "end" || s2->cloaked || chased) return pick;
  const double now = sim->time;
  if (now >= s2Until && now >= s2Next) {
    s2Next = now + 10;
    if (mathRandom() < AI_GROUPS().at("wingVsStingray").aggression) {
      std::vector<BossPart*> parts;
      for (BossPart* p : s2->parts) if (p->active() && !p->isHull() && p->cloakT <= 0 && !p->hidden) parts.push_back(p);
      s2Part = parts.empty() ? nullptr : parts[size_t(std::floor(mathRandom() * double(parts.size())))];
      if (s2Part) s2Until = now + 10;
    }
  }
  return now < s2Until && s2Part && s2Part->active() ? s2Part : pick;
}
/** 魔王戰挑目標前先縮小名單：匿蹤中只清它附近打得到的敵機（out = 選中的）；現形時只看打得壞的部件。回傳 true = 已經決定 */
bool AIController::stingrayTargets(std::vector<Aircraft*>& hs, Aircraft*& out) {
  StingrayDirector* s2 = sim->s2.get();
  if (!ac->isPlayer || !s2 || s2->stage != "boss" || s2->sinking) return false;
  out = nullptr;
  if (s2->cloaked) {
    double best = 0;
    for (Aircraft* h : hs) {
      if (h->ground || !h->active() || !(h->pos().distanceToSquared(s2->pos) < 4200.0 * 4200) || !ac->weapons->inEnvelope(*h)) continue;
      const double d = h->pos().distanceToSquared(ac->pos());
      if (!out || d < best) { out = h; best = d; }
    }
    return true;
  }
  std::vector<Aircraft*> att;
  for (Aircraft* h : hs) if (const BossPart* p = asPart(h)) if (h->active() && !h->hidden && !p->proxyOf && (!p->isHull() || s2->hpFrac() > 0) && sim->story.damageMul(*h) > 0) att.push_back(h);
  if (att.empty()) return true;
  hs = std::move(att);
  return false;
}
/** 部件的分數（越小越優先）：CIWS → 引擎 → 本體；最後階段先打 TGT。回傳 false = 這個部件現在不選 */
bool AIController::partScore(Aircraft& h, double R, double off, bool chased, bool uavMany, double& sc) {
  StingrayDirector* s2 = sim->s2.get(); const BossPart& bp = *asPart(&h);
  const bool s2On = s2 && s2->revealed && !s2->cloaked && s2->stage == "boss" && !s2->sinking, hull = bp.isHull();
  if (!s2On || h.hidden || !h.active() || bp.proxyOf) return false;
  if (hull && (s2->hpFrac() <= 0 || sim->story.damageMul(h) <= 0)) return false;
  if (hull && !canHurtHull(h)) return false;
  const bool noEng = s2->enginesLeft() == 0;
  const double rank = hull ? (noEng ? -10 : s2->phase == 2 ? -4 : 0) : bp.part == "engine" || bp.part == "mainEngine" ? -5 :
    bp.part == "ciws" ? -7 : bp.part == "core" ? (s2->phase >= 4 ? (noEng ? -16 : -7) : -2) : 4;
  sc = R / 1000 * 0.65 + off * 3 + rank - h.damagePct() * 0.035 + (chased ? 5 : 0) + (uavMany ? 3 : 0);
  if (h.tgt && !hull && s2->phase >= 4) sc -= 7;
  // 最近 45 秒自己的飛彈被攔下 3 發以上：先拆 CIWS；最後階段還有僚機在就留給僚機
  const auto wings = sim->wingmen();
  const bool wingsHelp = s2->phase >= 4 && std::any_of(wings.begin(), wings.end(), [](const Aircraft* w) { return w->active(); });
  if (bp.part == "ciws" && ac->isPlayer && !wingsHelp && s2->recentIntercepts(*ac) >= 3) sc -= 20;
  return true;
}

// ------------------------------------------------------------------ 匿蹤中找它、補給
/** 記住最後看到 Stingray 的位置和速度；匿蹤中靠海面的波紋修正，要誘發 CIWS 時用大概的位置 */
void AIController::observeStingray() {
  StingrayDirector* boss = sim->s2.get();
  const bool bait = boss && ac->isPlayer && boss->baitWanted();
  if (!ac->isPlayer || !boss || (boss->stage != "boss" && !bait)) { cloakSeenAt = cloakRippleAt = -INF; return; }
  if (bait && !boss->visible() && sim->time - cloakSeenAt > 3) {
    const double a = (mathRandom() - 0.5) * 300, b = (mathRandom() - 0.5) * 300;
    cloakContact.copy(boss->pos).add(Vector3(a, 0, b)); cloakVelocity.copy(boss->vel); cloakSeenAt = sim->time;
    return;
  }
  if (boss->visible() && ac->pos().distanceToSquared(boss->pos) < 12000.0 * 12000) { cloakContact.copy(boss->pos); cloakVelocity.copy(boss->vel); cloakSeenAt = sim->time; return; }
  if (!boss->cloaked || sim->time - cloakSeenAt > 14) return;
  Vector3 est(cloakContact); est.addScaledVector(cloakVelocity, sim->time - cloakSeenAt);
  for (const auto& r : boss->ripples) {
    if (r.t <= cloakRippleAt || sim->time - r.t > 2 || hypot2(r.x - est.x, r.z - est.z) > 420) continue;
    cloakContact.set(est.x * 0.75 + r.x * 0.25, est.y, est.z * 0.75 + r.z * 0.25);
    cloakSeenAt = sim->time; cloakRippleAt = r.t;
    break;
  }
}
/** 對著匿蹤中的 Stingray 估計的位置射飛彈（機砲、雷射、電磁砲對本體減傷，不用） */
bool AIController::aimAtCloakedStingray(Vector3& aim) {
  WeaponSystem& ws = *ac->weapons;
  const double age = sim->time - cloakSeenAt;
  if (age > 12) return false;
  Vector3 contact(cloakContact); contact.addScaledVector(cloakVelocity, age);
  const double distance = contact.distanceTo(ac->pos());
  if (distance < 750) return false;
  int k = -1; const int n = int(ws.slots.size());
  const auto ready = [&](int i) { const WeaponSlot& sl = ws.slots[size_t(i)]; return sl.ammo > 0 && ws.readyRails(&sl) > 0; };
  for (int i = 0; i < n && k < 0; i++) if (ws.slots[size_t(i)].def->id == "MSL" && ready(i)) k = i;
  for (int i = 0; i < n && k < 0; i++) { const std::string& kd = ws.slots[size_t(i)].def->kind; if (kd != "laser" && kd != "rail" && ready(i)) k = i; }
  if (k < 0) return false;
  const double flight = distance / std::max(220.0, std::min(ws.slots[size_t(k)].def->speed, ac->state.speed + 190));
  aim.copy(contact).addScaledVector(cloakVelocity, flight).sub(ac->pos()).normalize();
  note = "S2 CLOAK INTERCEPT";
  if (age > 7 || ac->state.fwd.angleTo(aim) > std::min(0.045, 58 / distance) || sim->time - cloakShotAt < 1.8) return true;
  if (distance < 3200 && !ws.laser.on) {
    if (!weaponHeld()) ws.select(k);
    ac->target = nullptr; ws.locks.clear();
    ac->cmdFire = true; cloakShotAt = sim->time;
  }
  return true;
}
/** 飛彈全部打完才考慮補給：還有機砲就繼續打部件，機砲也打完、或太久沒打出傷害才離開 */
void AIController::updateResupplyIntent() {
  GunTry& g = gunTry; StingrayDirector* s2 = sim->s2.get();
  if (!demo || !ac->isPlayer || sim->freeFlight || !sim->result.empty() || !s2 || s2->stage != "boss") { returningToResupply = false; g.t0 = -1; return; }
  if (!missilesOut()) { returningToResupply = false; g.t0 = -1; return; }
  if (ac->weapons->gunAmmo <= 0) { returningToResupply = true; return; }
  if (returningToResupply) return;
  const double now = sim->time;
  if (g.t0 < 0) { g.t0 = now; g.prog = now; hullGunT = 0; }
  const BossPart* tp = asPart(ac->target);
  if (tp && tp->isHull()) {      // 只剩機砲、輪到打本體：累計對著本體 30 秒還沒擊落就回去補給
    hullGunT += now - (hullGunLast >= 0 ? hullGunLast : now);
    hullGunLast = now;
    if (hullGunT >= 30) { returningToResupply = true; return; }
    g.prog = now;
  } else hullGunLast = -1;
  for (const BossPart* p : s2->parts) if (!p->isHull() && p->lastHitBy == ac && p->lastHitTime > g.prog) g.prog = p->lastHitTime;
  returningToResupply = now - g.prog > (s2->phase >= 4 ? 75 : 45);
}

// ------------------------------------------------------------------ 打部件
/** 從部件後方略高處追上去，1.5 公里內機鼻直接對著它；太近或掉到部件下方就往側面閃開 3.5 秒再重新進入 */
AIController::SpeedCmd AIController::demoBoss(double dt, Aircraft& t, double corner, Vector3& aim) {
  const FlightState& s = ac->state; const StingrayDirector& s2 = *sim->s2; WeaponSystem& ws = *ac->weapons; BossRun& B = bossRun; Vector3 rel, v, up, side, lead;
  rel.subVectors(t.pos(), ac->pos());
  const double R = std::max(1.0, rel.length()), ATA = jsm::acos(clamp(v.copy(rel).multiplyScalar(1 / R).dot(s.fwd), -1, 1));
  up.set(0, 1, 0).applyQuaternion(s2.quat);
  const double rise = v.subVectors(ac->pos(), t.pos()).dot(up);      // 自己在部件上方幾公尺
  const bool gunOnly = missilesOut(), tooLow = gunOnly ? rise < 30 && R < 700 : !ws.laser.on && R < 1500 && rise < 150;
  if (B.phase == "in" && (R < (gunOnly ? 380 : 1050) || tooLow)) { B.phase = "out"; B.since = sim->time; B.side = v.crossVectors(s2.fwd, up).dot(rel) > 0 ? -1 : 1; }
  else if (B.phase == "out" && sim->time - B.since > 3.5) B.phase = "in";
  if (B.phase == "out") {
    side.crossVectors(s2.fwd, up);
    aim.copy(up).multiplyScalar(0.85).add(v.copy(s2.fwd).multiplyScalar(0.35)).addScaledVector(side, B.side).normalize();
    note = "S2 BREAK";
    return { ac->def->maxSpeed, sim->time - B.since < 1.2, false };
  }
  demoWeapon(t);
  const double clearance = clamp((600 - rise) * 1.1, 0, 620);
  const std::string& kd = ws.current()->def->kind;
  if (R < 850 && kd != "laser" && kd != "rail") gunLeadPoint(*ac, t, lead);
  else lead.copy(t.pos()).addScaledVector(up, R > 1500 || (rise < 80 && !(gunOnly && R < 1200)) ? clearance : 0)
    .addScaledVector(t.state.vel, R > 1500 ? clamp((R - 1500) / 2800, 0, 1.2) : 0);
  aim.subVectors(lead, ac->pos()).normalize();
  const double closing = v.subVectors(s.vel, t.state.vel).dot(rel) / R;
  double speed = R > 3000 ? ac->def->maxSpeed : std::max(t.state.speed + clamp((R - 300) * 0.12, -40, 120), corner * 0.85);
  if (R < 1900 && closing > 65) speed = std::max(t.state.speed * 0.9, ac->def->minControllableSpeed * 1.35);
  note = R > 3000 ? "S2 APPROACH" : "S2 ATTACK";
  if (ws.inEnvelope(t) || R < 850) {
    fireControl(dt, t, R, ATA);
    const std::string& k2 = ws.current()->def->kind;
    if (ac->cmdFire && ws.readyRails() >= 2 && k2 != "rail" && k2 != "laser" && salvoAt < 0) { salvoAt = sim->time + 0.20; salvoTarget = &t; }
  } else fireDelay = -1;
  engageTimer += dt;
  return { speed, ATA > 0.55 && R < 3000, false };
}
/** 本體和產生器對機砲、電磁砲、雷射減傷：這些武器不拿來打它（飛彈全部打完、只剩機砲時例外） */
bool AIController::hullResisted(const Aircraft* t, const std::string& id) {
  const BossPart* bp = asPart(t);
  if (!bp || !(bp->isHull() || bp->part == "core") || !sim->s2) return false;
  const auto& rs = sim->s2->hullResist(); const auto it = rs.find(id);
  return it != rs.end() && it->second > 0 && !missilesOut();
}
/** 可以靠近用機砲打這個部件嗎：它是冷卻中的 CIWS，或 2.5 公里內沒有可以開火的 CIWS */
bool AIController::partGunSafe(const Aircraft& t) {
  if (!sim->s2) return false;
  const double now = sim->time; const BossPart& bp = *asPart(&t);
  if (bp.part == "ciws") return bp.icd > now + 1.5;
  for (const BossPart* p : sim->s2->parts) if (p->part == "ciws" && p->alive && p->icd <= now + 1.0 && p->pos().distanceTo(t.pos()) < 2500) return false;
  return true;
}
bool AIController::missilesOut() { for (const auto& sl : ac->weapons->slots) if (sl.ammo > 0) return false; return true; }
bool AIController::canHurtHull(const Aircraft&) { return !missilesOut() || ac->weapons->gunAmmo > 0 || ac->weapons->infiniteGun; }

// ------------------------------------------------------------------ 閃避
/** 僚機閃震盪束；Stingray 的無人機不飛進光束路線附近 */
bool AIController::s2BeamAvoid(Vector3& aim) {
  const StingrayDirector* s2 = sim->s2.get();
  if (!s2 || s2->stage != "boss" || demo) return false;
  const bool uav = ac->def->id == "UAV";
  if (!uav && (ac->faction != "ally" || ac->isPlayer || ac->slot == "raven")) return false;
  const auto& b = s2->beam; const double left = b.charge > 0 && !b.firing ? b.dur - b.t : 99;
  if (!b.firing && left > (uav ? 3 : 4)) return false;
  Vector3 v; v.subVectors(ac->pos(), b.origin); const double along = v.dot(b.dir);
  if (along < -200) return false;
  v.addScaledVector(b.dir, -along); const double perp = v.length();
  if (perp >= STINGRAY().beam.radius + (uav ? 30.48 + 120 : 350)) return false;
  if (perp < 1) v.set(0, 1, 0); else v.multiplyScalar(1 / perp);
  aim.copy(v); aim.y = std::max(0.18, aim.y); aim.normalize(); note = "BEAM BREAK";
  return true;
}
/** 劇情的接近、分析段落：完全照劇情給的位置飛，不做撞機體、撞飛機的閃避 */
bool AIController::storyScripted() {
  const StingrayDirector* s2 = sim->s2.get();
  return demo && ac->isPlayer && s2 && s2->stage == "search" && (s2->sub == "trails" || s2->sub == "approach" || s2->sub == "analyze" || s2->sub == "ident");
}
/** 自動飛行的保命動作：震盪束快發射、發射中往旁邊脫離；快撞上機體就往上拉開 */
bool AIController::s2Dodge(Vector3& aim) {
  const StingrayDirector* s2 = sim->s2.get();
  if (!s2 || s2->stage == "end") return false;
  const auto& b = s2->beam; const double left = b.charge > 0 && !b.firing ? b.dur - b.t : 99; Vector3 v;
  if (demo && ac->isPlayer && left <= 4.5 && left > 1.0) {
    v.crossVectors(b.dir, UP()).normalize();
    if (v.lengthSq() > 0.1) {
      if (v.dot(ac->state.vel) < 0) v.negate();
      aim.copy(v).setY(0.32).normalize(); note = "BEAM FLANK";
      return true;
    }
  }
  if (b.firing || left <= (ac->isPlayer ? 1.9 : 4)) {
    v.subVectors(ac->pos(), b.origin); const double along = v.dot(b.dir);
    if (along > -200) {
      v.addScaledVector(b.dir, -along); const double perp = v.length();
      if (perp < STINGRAY().beam.radius + (ac->isPlayer ? 650 : 350)) {
        if (perp < 1) v.set(0, 1, 0); else v.multiplyScalar(1 / perp);
        aim.copy(v); aim.y = std::max(0.18, aim.y); aim.normalize(); note = "BEAM BREAK";
        return true;
      }
    }
  }
  if (storyScripted()) return false;
  for (const Aircraft* h : sim->hitProxies) {
    if (!h->active()) continue;
    v.subVectors(ac->pos(), h->pos()); const double d = v.length(), gap = d - h->radius();
    Vector3 w; w.subVectors(ac->state.vel, h->state.vel); const double closing = v.dot(w) / std::max(1.0, d);
    const double margin = ac->isPlayer ? (s2->stage == "search" ? 260 + std::max(0.0, -closing) * 1.2 : 370 + std::max(0.0, -closing) * 2.1) : 250;
    if (gap < margin && closing < 0) { aim.copy(v).normalize().addScaledVector(UP(), 1.2).normalize(); note = "HULL AVOID"; return true; }
  }
  return false;
}
/** 預測 AA GUN 砲彈與 AAM 會不會打中，會才閃，而且挑 G 最小又閃得掉的動作；都閃不掉就用擦得最遠的那一種。空 = 不閃 */
const AIController::DodgeCache* AIController::s2PredictDodge() {
  StingrayDirector* s2 = sim->s2.get(); const FlightState& s = ac->state;
  const auto none = [&]() -> const DodgeCache* { dodgeCache.reset(); return nullptr; };
  if (!s2 || s2->stage != "boss" || s2->sinking) return none();
  if (sim->time - dodgeEvalT < 0.1) return dodgeCache ? &*dodgeCache : nullptr;
  dodgeEvalT = sim->time;
  const double r = ac->radius();
  std::vector<const Bullet*> shells; std::vector<const Missile*> aams;
  for (const Bullet& b : sim->bullets) if (const BossPart* o = asPart(b.owner)) if (b.alive && o->part == "aagun") shells.push_back(&b);
  for (const Missile* m : ac->incoming) if (m->alive && m->target == ac && s2->isAam(m)) aams.push_back(m);
  if (shells.empty() && aams.empty()) return none();
  Vector3 P, V, Q;
  const auto path = [&](double t, const Vector3& dir, double a, Vector3& out) { out.copy(ac->pos()).addScaledVector(s.vel, t).addScaledVector(dir, 0.5 * a * t * t); };
  // 最接近的距離減去判定半徑（< 0 = 打中）
  const auto shellGap = [&](const Vector3& dir, double a) {
    double worst = 1e9;
    for (const Bullet* b : shells) {
      const double left = b->life.value_or(GUN().life) - b->age; if (left <= 0) continue;
      for (double t = 0; t <= left; t += 0.02) {
        Q.copy(b->pos).addScaledVector(b->vel, t); path(t, dir, a, P);
        const double g = Q.distanceTo(P) - (r * 1.1 + 10);
        if (g < worst) worst = g;
        if (t > 0.1 && Q.distanceToSquared(P) > 4e6) break;
      }
    }
    return worst;
  };
  const auto aamGap = [&](const Vector3& dir, double a) {
    double worst = 1e9; Vector3 mPos, mDir, aim, los;
    for (const Missile* m : aams) {
      const WeaponDefinition& d = *m->def;
      double homing = sim->diff.homingVsPlayer * jsPow(clamp(m->owner->aiAccuracy, 0.03, 1.6), 1.2);
      if (m->sure) homing = std::max(homing, 3.0);
      const double hitR = (d.proxRadius && *d.proxRadius != 0 ? *d.proxRadius : d.fuseRadius + r * 0.5) + 15;
      mPos.copy(m->pos); mDir.copy(m->dir);
      double sp = m->speed, age = m->age, flown = m->flown; bool lost = false;
      for (double t = 0; t <= 8; t += 0.04) {
        path(t, dir, a, P);
        const double g = mPos.distanceTo(P) - hitR; if (g < worst) worst = g;
        if (g < 0) break;
        if (age < d.burnTime) sp = std::min(std::max(d.speed, sp), sp + d.accel * 0.04); else sp -= (18 + 0.00004 * sp * sp) * 0.04;
        if (!lost) {
          los.subVectors(P, mPos); const double dist = los.length(); los.multiplyScalar(1 / std::max(dist, 0.01));
          if (age > 0.5 && jsm::acos(clamp(los.dot(mDir), -1, 1)) > d.seekerFov * DEG) lost = true;
          else {
            const double tgo = clamp(dist / std::max(sp, 150.0), 0, 3.5);
            V.copy(s.vel).addScaledVector(dir, a * t);
            aim.copy(V).multiplyScalar(tgo * 0.92).add(P).sub(mPos).normalize();
            const double auth = clamp(sp / d.speed, 0.5, 1) * (age < 0.3 ? 0.2 : 1);
            const double turned = rotateToward(mDir, aim, d.turnRate * DEG * auth * homing * 0.04);
            sp -= turned * sp * 0.32 * clamp(30 / d.turnRate, 0.25, 1);
          }
        }
        mPos.addScaledVector(mDir, sp * 0.04); age += 0.04; flown += sp * 0.04;
        if (d.maxRange && *d.maxRange != 0 && flown >= *d.maxRange) break;
        if (mPos.distanceTo(P) > 12000 || sp < 120) break;
      }
    }
    return worst;
  };
  const auto gap = [&](const Vector3& dir, double a) { const double x = shellGap(dir, a), y = aamGap(dir, a); return std::min(x, y); };
  if (gap(Vector3(), 0) >= 0) return none();      // 照現在這樣飛就打不中
  Vector3 fwd, up, right;
  if (s.speed > 1) fwd.copy(s.vel).normalize(); else fwd.copy(s.fwd);
  up.copy(s.up).addScaledVector(fwd, -s.up.dot(fwd)).normalize(); right.crossVectors(fwd, up).normalize();
  const double aMax = std::max(1.0, loadLimit(*ac->def, ac->state.speed) - 1) * G;
  std::vector<double> mags; for (double g : { 0.5, 1., 1.5, 2., 3., 4., 5., 6., 7., 8., 9. }) if (g * G < aMax) mags.push_back(g * G);
  mags.push_back(aMax);
  bool found = false; Vector3 bestDir, farDir(up); double bestA = 0, bestCost = 0, farA = aMax, farG = -1e9;
  for (const double a : mags) {
    for (int k = 0; k < 8; k++) {
      const double ang = k * kPi / 4; Vector3 dir(up); dir.multiplyScalar(jsm::cos(ang)).addScaledVector(right, jsm::sin(ang));
      const double g = gap(dir, a);
      if (g > farG) { farDir.copy(dir); farA = a; farG = g; }
      if (g < 0) continue;
      const double cost = a * (1 + 0.25 * (1 - jsm::cos(ang)));      // 往機腹方向拉最省事，越需要滾轉越貴
      if (!found || cost < bestCost) { found = true; bestDir.copy(dir); bestA = a; bestCost = cost; }
    }
    if (found) break;      // 這一級 G 就閃得掉
  }
  const bool soon = std::any_of(aams.begin(), aams.end(), [&](const Missile* m) { return m->pos.distanceTo(ac->pos()) / std::max(150.0, m->speed) < 1.65; });
  dodgeCache = found ? DodgeCache{ bestDir, bestA, true, false } : DodgeCache{ farDir, farA, false, soon };
  return &*dodgeCache;
}

// ------------------------------------------------------------------ 每一格：轉成操縱之前的覆寫
/** 網頁版 updateCore 安全覆寫前面的第二關段落（次序照原本） */
void AIController::stage2Override(double corner, Vector3& aim, double& wantSpeed, bool& highG, bool& psm, bool& hardBrake, bool& calm) {
  const FlightState& s = ac->state; const Vector3& p = ac->pos(); StingrayDirector* s2 = sim->s2.get(); const double vmax = ac->def->maxSpeed;
  if (!s2) return;
  if (demo && ac->isPlayer && (s2->attackable() || s2->baitWanted()) && s2->cloaked && !returningToResupply && state != "evade" && !ac->cmdFire && !s2Dodge(aim) && aimAtCloakedStingray(aim)) {
    wantSpeed = std::max(corner, cloakVelocity.length() + 40);
    highG = aim.dot(s.fwd) < 0.72; hardBrake = psm = calm = false;
  }
  if (demo && ac->isPlayer && state != "recover" && !s2Dodge(aim)) if (const DodgeCache* d = s2PredictDodge()) {
    Vector3 v; if (s.speed > 1) v.copy(s.vel).multiplyScalar(1 / s.speed); else v.copy(s.fwd);
    const double ang = jsm::atan2(d->a * 1.0, std::max(100.0, s.speed));      // 1 秒後速度方向要偏多少
    aim.copy(v).multiplyScalar(jsm::cos(ang)).addScaledVector(d->dir, jsm::sin(ang)).normalize();
    highG = d->a > 0.8 * (loadLimit(*ac->def, ac->state.speed) - 1) * G;
    if (d->a > 3 * G) wantSpeed = std::max(wantSpeed, corner);
    hardBrake = psm = calm = false;
    if (d->sure) { char t[32]; std::snprintf(t, sizeof t, "DODGE %.1fG", d->a / G); note = t; } else note = "DODGE MAX";
    if (d->flare && ac->flares > 0 && ac->flareCooldown <= 0) ac->cmdFlare = true;
  }
  if (s2BeamAvoid(aim)) { wantSpeed = vmax; highG = true; hardBrake = psm = calm = false; }
  if (returningToResupply && state != "evade" && !s2Dodge(aim)) {      // 往最近的邊界離開去補給
    const auto side = [](double a, double f) { return jsSign(a != 0 ? a : f != 0 ? f : 1); };
    const bool xEdge = std::fabs(p.x) >= std::fabs(p.z);
    aim.set(xEdge ? side(p.x, s.fwd.x) : 0, clamp((4500 - p.y) / 5500, -0.22, 0.32), xEdge ? 0 : side(p.z, s.fwd.z)).normalize();
    wantSpeed = vmax; highG = aim.dot(s.fwd) < 0.65; psm = hardBrake = calm = false;
    note = "RESUPPLY RTB";
  }
  if (returningToResupply) { ac->cmdGun = ac->cmdFire = false; salvoAt = -1; salvoTarget = nullptr; }
}

// ------------------------------------------------------------------ 照劇本飛、匿蹤中待命
/** shadow：跟著移動的位置飛；analyze：和它並排、機頭偏向它；probe：到位後朝它的前置點射一枚飛彈 */
void AIController::followStage2Goal(const PilotGoal& g, Vector3& aim) {
  const FlightState& s = ac->state; const Vector3& p = ac->pos(); const AircraftDefinition& def = *ac->def; const double corner = fightSpeed(def);
  const Vector3 P(g.pos), V(g.vel.value_or(Vector3())); const double vs = V.length();
  Vector3 rel, vdir; rel.subVectors(P, p); const double dist = rel.length();
  if (vs > 1) vdir.copy(V).multiplyScalar(1 / vs); else vdir.copy(s.fwd);
  if (dist > 3000) { aim.copy(P).addScaledVector(V, std::min(20.0, dist / std::max(150.0, s.speed))).sub(p).normalize(); goalSpeed = def.maxSpeed; }
  else {
    aim.copy(P).addScaledVector(V, 2.5).sub(p).normalize();
    goalSpeed = clamp(vs + clamp(rel.dot(vdir) * 0.25, -90, 160), def.minControllableSpeed * 1.3, def.maxSpeed);
  }
  if (g.mode == "analyze" && g.look && dist < 600) {
    Vector3 to; to.subVectors(*g.look, p); const double dl = to.length(); to.multiplyScalar(1 / std::max(1.0, dl));
    aim.copy(vdir).addScaledVector(rel, 0.004).addScaledVector(to, 0.25).normalize();
    if (aim.angleTo(to) > 18 * DEG) aim.lerp(to, 0.35).normalize();
    goalSpeed = clamp(vs + clamp(rel.dot(vdir) * 0.3, -70, 90), def.minControllableSpeed * 1.2, def.maxSpeed);
    if (dl < 130) { aim.copy(vdir).addScaledVector(to, -0.6).addScaledVector(UP(), 0.5).normalize(); goalSpeed = vs - 30; }      // 太近：先拉開
  }
  if (g.mode != "probe" || !g.look) return;
  const Vector3 look(*g.look); const double Rc = look.distanceTo(p);
  if (Rc < 2200) {      // 路線會穿過機體：往外、往上繞開
    Vector3 e; e.subVectors(p, look); e.y = std::max(0.0, e.y); if (e.lengthSq() < 1) e.set(0, 1, 0); e.normalize();
    aim.addScaledVector(e, 1.6 * (1 - Rc / 2200)).addScaledVector(UP(), 0.25 * (1 - Rc / 2200)).normalize();
  }
  if (!(Rc > 1150 && (dist < 1500 || sim->time < probeCommitUntil))) return;
  if (sim->time >= probeCommitUntil && sim->time - probeShotAt > 3) probeCommitUntil = sim->time + 10;      // 鎖定「轉向並射擊」最多 10 秒
  WeaponSystem& ws = *ac->weapons; int mi = -1;
  for (int i = 0; i < int(ws.slots.size()) && mi < 0; i++) { const WeaponSlot& sl = ws.slots[size_t(i)]; if (sl.def->kind != "laser" && sl.def->kind != "rail" && sl.ammo > 0 && ws.readyRails(&sl) > 0) mi = i; }
  aim.copy(look).addScaledVector(V, Rc / 650).sub(p).normalize();
  goalSpeed = std::max(corner, std::min(def.maxSpeed, vs + 40));
  if (mi >= 0 && aim.dot(s.fwd) > jsm::cos(5 * DEG) && sim->time - probeShotAt > 3) {
    probeCommitUntil = 0;
    blindShot(mi);
    if (sim->s2) sim->s2->probeShots++;
  }
}
/** 不鎖定直接射一枚 */
void AIController::blindShot(int slot) {
  WeaponSystem& ws = *ac->weapons;
  if (ws.selected != slot && !weaponHeld()) ws.select(slot);
  ac->target = nullptr; ws.locks.clear(); ac->cmdFire = true; probeShotAt = sim->time;
}
/** 魔王戰沒有目標時：要誘發 CIWS 就對準本體射標準飛彈，不用就在它後上方待命；附近有無人機則回傳 false（照一般規則去清） */
bool AIController::cruiseStingray(Vector3& aim) {
  StingrayDirector* s2 = sim->s2.get(); const Vector3& p = ac->pos();
  if (!s2 || s2->stage != "boss" || s2->sinking) return false;
  if (s2Dodge(aim)) return true;
  const auto hs = sim->hostilesOf(*ac);
  if (std::any_of(hs.begin(), hs.end(), [&](const Aircraft* h) { return h->active() && !h->hidden && isUav(*h) && h->pos().distanceTo(p) < 12000; })) return false;
  Vector3 lead(s2->pos); const double R = p.distanceTo(s2->pos);
  if (s2->baitWanted()) {
    WeaponSystem& ws = *ac->weapons; int mi = -1;
    for (int i = 0; i < int(ws.slots.size()) && mi < 0; i++) { const WeaponSlot& sl = ws.slots[size_t(i)]; if (sl.def->id == "MSL" && sl.ammo > 0 && ws.readyRails(&sl) > 0) mi = i; }
    lead.addScaledVector(s2->vel, R / 650);
    if (R > 4000 || R < 1600) lead.addScaledVector(s2->fwd, R < 1600 ? -2600 : 0).add(Vector3(0, R < 1600 ? 900 : 300, 0));      // 太近先拉開、太遠先靠近
    aim.subVectors(lead, p).normalize(); note = "S2 BAIT";
    if (mi >= 0 && R > 1600 && R < 4000 && aim.dot(ac->state.fwd) > jsm::cos(3 * DEG) && sim->time - probeShotAt > 4) blindShot(mi);
    return true;
  }
  Vector3 up(0, 1, 0); up.applyQuaternion(s2->quat);
  lead.addScaledVector(s2->vel, clamp(R / std::max(200.0, ac->state.speed), 2, 14)).addScaledVector(s2->fwd, -1900).addScaledVector(up, 800);
  aim.subVectors(lead, p).normalize(); note = "S2 STANDBY";
  return true;
}
/** 跟著 Stingray 飛的速度 */
double AIController::chaseStingraySpeed(double corner) {
  const StingrayDirector& b = *sim->s2; const double d = ac->pos().distanceTo(b.pos);
  return d > 4400 ? ac->def->maxSpeed : clamp(b.vel.length() + (d - 2400) * 0.09, corner, ac->def->maxSpeed);
}

} // namespace sim
} // namespace azr
