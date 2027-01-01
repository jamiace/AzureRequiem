// src/ai/AIController.ts 的 demo 分支：自動飛行（玩家的飛機交給 AI 開）。選目標、纏鬥、選兵裝、齊射、下僚機命令、雷射和機砲追蹤。
//   每幀控制的主流程在 AzrAIController.cpp；網頁版寫進共用向量 _aim 的，這裡改成參數 aim。
//   第二關（Stingray 的部件、閃避、補給）在 AzrAIStage2.cpp。
#include "AzrAIController.h"
#include "AzrSim.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

/** 近的飛彈會繞回來，所以接近速度給一個保守的下限 */
double AIController::pilotMissileTime(const Missile& m, double distance, double closing) {
  const double guided = distance < 1600 ? m.speed * 0.46 : 0;
  return distance / std::max({ 1.0, closing, guided });
}

/** 雷射照射中，第一架打掉了就換下一架最快轉得過去的 */
void AIController::continueLaserAttack() {
  WeaponSystem& ws = *ac->weapons;
  if (!ws.laser.on) { nextLaserTargetAt = 0; return; }
  if (targetHeld()) return;
  if (returningToResupply || state == "recover" || state == "formation") return;
  const double range = ws.lockRange(), r2 = range * range;
  if (laserTarget && laserTarget->active() && !laserTarget->hidden && laserTarget->pos().distanceToSquared(ac->pos()) <= r2) { ac->target = laserTarget; return; }
  laserTarget = nullptr;
  if (sim->time < nextLaserTargetAt) return;
  nextLaserTargetAt = sim->time + 0.12;
  const double remaining = ws.current()->def->burnTime - ws.laser.t;
  Vector3 origin, o; laserOrigin(*ac, origin);
  Aircraft* best = nullptr; double bestTime = remaining - 0.18;
  for (Aircraft* c : sim->selectableOf(*ac)) {
    if (sim->aceImmuneTo(*c, ac)) continue;
    o.subVectors(c->pos(), origin);
    const double d2 = o.lengthSq(), mn = c->bossPart ? 1050 : 350;
    if (d2 >= r2 || d2 < mn * mn) continue;
    const double angle = jsm::acos(clamp(o.dot(ac->state.fwd) / std::sqrt(d2), -1, 1));
    const double time = angle / 0.32 + 0.12 * d2 / r2;      // 機鼻轉過去要多久，遠的稍微扣分
    if (time >= bestTime || angle > 0.85) continue;
    if (!lineOfSight(origin.x, origin.y, origin.z, c->pos().x, c->pos().y, c->pos().z)) continue;
    best = c; bestTime = time;
  }
  if (!best) return;
  laserTarget = ac->target = best;
  ws.locks.clear(); fireDelay = -1; engageTimer = 0;
  if (state == "ingress") setState("engage");
}

/** 玩家 3 秒沒有任何輸入就還給 AI；玩家選的目標、兵裝有效時 AI 不換 */
bool AIController::manualIdle() { if (sim->time - manualAt <= 3) return false; manualTarget = nullptr; manualWeapon = -1; return true; }
bool AIController::weaponHeld() {
  if (!demo || manualWeapon < 0 || manualIdle()) return false;
  WeaponSystem& ws = *ac->weapons;
  if (manualWeapon >= int(ws.slots.size()) || ws.slots[size_t(manualWeapon)].ammo <= 0) { manualWeapon = -1; return false; }
  if (ws.selected != manualWeapon) ws.select(manualWeapon);
  return true;
}
bool AIController::targetHeld() {
  Aircraft* m = manualTarget;
  if (!demo || !m || manualIdle()) return false;
  const auto sel = sim->selectableOf(*ac);
  if (!m->active() || std::find(sel.begin(), sel.end(), m) == sel.end()) { manualTarget = nullptr; return false; }
  if (ac->target != m) { ac->target = m; ac->weapons->locks.clear(); }
  return true;
}

/** 選目標：快打下來的先打完，咬著僚機的優先救，其餘挑飛過去最快的；要明顯比較好才換 */
Aircraft* AIController::demoPick(std::vector<Aircraft*>& hs) {
  const FlightState& s = ac->state; Vector3 v;
  Aircraft* cur = ac->target && ac->target->active() ? ac->target : nullptr;
  // 還有敵機（不論多遠）就先打敵機；地面／海上目標只有在沒有敵機時才打
  const bool airAny = std::any_of(hs.begin(), hs.end(), [](const Aircraft* h) { return !h->ground && h->active(); });
  const bool airNear = std::any_of(hs.begin(), hs.end(), [&](const Aircraft* h) { return !h->ground && h->pos().distanceTo(ac->pos()) < 20000; });
  if (cur && !(airAny && cur->ground && !cur->bossPart)) {
    const double R = cur->pos().distanceTo(ac->pos()), ata = jsm::acos(clamp(v.subVectors(cur->pos(), ac->pos()).normalize().dot(s.fwd), -1, 1));
    if (R < 2200 && ata < 0.35 && sim->story.damageMul(*cur) >= 1 && !cur->bossPart && !(sim->s2 && sim->s2->revealed)) return cur;
  }
  std::vector<Aircraft*> friends;
  for (Aircraft* f : sim->friendsOf(*ac)) if (f != ac && f->alive) friends.push_back(f);
  Aircraft* only = nullptr; if (stingrayTargets(hs, only)) return only;
  const StingrayDirector* s2 = sim->s2.get(); const bool s2On = s2 && s2->revealed && !s2->cloaked && s2->stage == "boss" && !s2->sinking;
  const bool uavMany = s2 && s2->uavsAlive() >= STINGRAY().cloak.uavN, chased = s2 && std::any_of(hs.begin(), hs.end(), [&](const Aircraft* h) { return !h->ground && h->target == ac && h->pos().distanceTo(ac->pos()) < 3000; });
  Aircraft* best = nullptr; Aircraft* resc = nullptr; double bestS = 1e9, curS = 1e9;
  for (Aircraft* h : hs) {
    const double R = h->pos().distanceTo(ac->pos()), off = jsm::acos(clamp(v.subVectors(h->pos(), ac->pos()).normalize().dot(s.fwd), -1, 1));
    double sc = R / 1000 + off * 1.6 - h->damagePct() * 0.02;
    if (h->bossPart) { if (!partScore(*h, R, off, chased, uavMany, sc)) continue; }
    else if (h->ground) { const GroundUnit* gu = h->asGround(); sc += airAny ? 1000 : airNear ? 14 : 1.5 - (gu && gu->kind == "sam" ? 1 : 0); }      // 飛彈車威脅較大，先處理
    else if (s2On && h->target != ac && !uavMany) sc += 12;      // Stingray 開打時，沒在咬我的無人機排在部件後面
    Aircraft* saving = nullptr;
    for (Aircraft* f : friends) {
      if (h->target != f) continue;
      if (h->pos().distanceTo(f->pos()) < 3500 && v.subVectors(f->pos(), h->pos()).normalize().dot(h->state.fwd) > 0.6) { sc -= 7 + f->damagePct() * 0.04; saving = f; }
      else if (std::any_of(f->incoming.begin(), f->incoming.end(), [&](const Missile* m) { return m->owner == h; })) sc -= 2;
    }
    if (h->target == ac && R < 3000) sc -= 3;
    if (sim->story.damageMul(*h) < 1) sc += 40;      // Tyrant 減傷中：先清掉隊員
    if (h == cur) { sc -= 2.5; curS = sc; }
    if (sc < bestS) { bestS = sc; best = h; resc = saving; }
  }
  if (cur && curS < 1e8 && best != cur && bestS > curS - 2.5) { best = cur; resc = nullptr; }
  rescueOf = resc;
  return best;
}

/** 纏鬥：遠的走碰撞航線，近的前置追擊，貼近用機砲；被咬就急轉，繞圈僵局就高 Yo-Yo 或拉開重來 */
AIController::SpeedCmd AIController::demoEngage(double dt, Aircraft& t, double corner, Vector3& aim) {
  const FlightState& s = ac->state; const AircraftDefinition& def = *ac->def; Vector3 v, rel, los, lead;
  rel.subVectors(t.pos(), ac->pos());
  const double R = std::max(1.0, rel.length()); los.copy(rel).multiplyScalar(1 / R);
  const double ATA = jsm::acos(clamp(los.dot(s.fwd), -1, 1)), AA = jsm::acos(clamp(los.dot(t.state.fwd), -1, 1));      // AA 0＝我在它正後方
  const double closure = v.subVectors(s.vel, t.vel()).dot(los);
  double speed = corner * 1.1; bool highG = false, brake = false;
  const auto shoot = [&] {
    fireControl(dt, t, R, ATA);
    if (ac->cmdFire && !demoShotOk(R, AA)) { ac->cmdFire = false; lastLaunch = -99; }
    demoAfterFire(t, R, AA, ATA);
  };
  // 被咬：對方在 1 km 內、機鼻正對著我
  Aircraft* att = nullptr; double attD = 1e9;
  for (Aircraft* h : sim->hostilesOf(*ac)) {
    if (h->target != ac || !h->active()) continue;
    const double d = h->pos().distanceTo(ac->pos()); if (d > 1000 || d >= attD) continue;
    v.subVectors(ac->pos(), h->pos()).multiplyScalar(1 / std::max(d, 1.0));
    if (v.dot(h->state.fwd) > 0.94 && v.dot(s.fwd) > 0.3) { att = h; attD = d; }
  }
  if (att && !(R < 1300 && ATA < 0.25) && &t != att) {
    if (sim->time > demoBreak.until + 1.5 || demoBreak.from != att) {
      v.crossVectors(s.fwd, UP()).normalize();
      const double sg = jsSign(lead.subVectors(att->pos(), ac->pos()).dot(v));
      demoBreak.until = sim->time + 2.5; demoBreak.side = sg != 0 ? sg : 1; demoBreak.from = att;
    }
    if (sim->time < demoBreak.until) {
      aim.crossVectors(UP(), lead.subVectors(att->pos(), ac->pos()).normalize()).multiplyScalar(-demoBreak.side);
      aim.addScaledVector(s.fwd, 0.3).setY(-0.05).normalize();
      note = "BREAK";
      const bool hg = s.speed > corner * 0.85; shoot();
      return { corner, hg, false };
    }
  }
  // 近距離繞圈圈的僵局
  if (R < 1800 && ATA > 0.3 && !t.ground) circleT += dt; else circleT = std::max(0.0, circleT - dt * 1.5);
  if (bfm.m.empty() && circleT > 1.5 && def.supportsPSM && def.psm && psmTimer <= 0 && s.psmCooldown <= 0 && R < 1500 &&
      s.speed < def.psm->maxEntrySpeed && s.speed > def.minControllableSpeed * 1.15 && ac->pos().y - terrainHeight(ac->pos().x, ac->pos().z) > 900) {
    Quaternion qi; qi.copy(s.quat).invert(); Vector3 l; l.copy(los).applyQuaternion(qi);
    if (std::fabs(jsm::atan2(l.x, l.y)) < 0.25 && l.y > 0.35) { psmTimer = 1.4; circleT = 0; }
  }
  if (bfm.m.empty() && circleT > 3) {
    const double eAdv = (s.speed - t.state.speed) + (ac->pos().y - t.pos().y) * 0.1;
    bfm.m = sim->time - bfm.lastAt < 20 || eAdv < -60 ? "extend" : "yoyo"; bfm.since = sim->time; bfm.lastAt = sim->time; circleT = 0;
  }
  if (bfm.m == "yoyo") {
    if (sim->time - bfm.since > 3.5) bfm.m.clear();
    else {
      const bool up = sim->time - bfm.since < 2.2;      // 前段往上拉，後段翻下來對準目標
      if (up) aim.copy(los).multiplyScalar(0.35).addScaledVector(UP(), 0.85).addScaledVector(t.state.fwd, -0.15).normalize();
      else { predictDisp(t, 1.2, lead).add(t.pos()); aim.subVectors(lead, ac->pos()).normalize(); }
      note = "HIGH YO-YO"; shoot();
      return { def.maxSpeed, !up && ATA > 0.5 && s.speed > corner * 0.9, false };
    }
  }
  if (bfm.m == "extend") {
    if (R > 2600 || sim->time - bfm.since > 5.5) { bfm.m.clear(); demoMode.m = "intercept"; demoMode.since = sim->time; }
    else {
      aim.copy(los).setY(0).normalize().negate().addScaledVector(s.fwd, 0.6).setY(0).normalize();
      aim.y = ac->pos().y > 1200 ? -0.08 : 0.02; aim.normalize();
      note = "EXTEND";
      return { def.maxSpeed, false, false };
    }
  }
  // 進攻：選飛法（有最短維持時間）
  const char* want = R > 3500 ? "intercept" : R < 1500 && ATA < 0.5 && closure < 160 ? "gun" : R < 900 && closure > 50 && ATA < 1.2 ? "lag" : "pursuit";
  if (want != demoMode.m && (sim->time - demoMode.since > 2.2 || std::string(want) == "gun" || demoMode.m.empty())) { demoMode.m = want; demoMode.since = sim->time; }
  const std::string mode = demoMode.m;
  if (mode == "intercept") {
    // 碰撞航線：目標速度先平滑，相遇點最多偏 22%，十幾公里外的敵機一轉彎不會跟著甩頭
    if (tvOf != &t) { tvOf = &t; tvF.copy(t.vel()); }
    tvF.lerp(t.vel(), std::min(1.0, dt / 2.5));
    lead.copy(tvF).multiplyScalar(clamp(R / std::max(120.0, closure + 80), 0, 20));
    const double lm = lead.length(), cap = R * 0.22;
    if (lm > cap) lead.multiplyScalar(cap / lm);
    lead.add(t.pos());
    lead.y += clamp(t.pos().y - ac->pos().y, -1500, 1500) * 0.3 + 200;
    aim.subVectors(lead, ac->pos()).normalize();
    speed = def.maxSpeed; highG = ATA > 1.2 && s.speed > corner;
  } else if (mode == "pursuit") {
    predictDisp(t, clamp(R / std::max(s.speed, 150.0), 0.2, 2.5) * (ATA > 0.8 ? 0.9 : 0.65), lead).add(t.pos());
    aim.subVectors(lead, ac->pos()).normalize();
    const double w = t.state.speed + clamp((R - 600) * 0.15, -40, 160);
    speed = clamp(ATA > 0.6 ? std::min(w, corner * 1.05) : w, corner * 0.85, def.maxSpeed);
    dHG = dHG ? ATA > 0.45 : ATA > 0.7;
    highG = dHG && s.speed > corner * (azr::RealTurn() ? 0.6 : 0.92);
  } else if (mode == "lag") {
    lead.copy(t.state.fwd).multiplyScalar(-clamp(R * 0.45, 120, 320)).add(t.pos());
    aim.subVectors(lead, ac->pos()).normalize();
    speed = std::max(corner * 0.8, t.state.speed - 20); brake = closure > 80;
  } else {
    gunSolution(*ac, t, lead);
    aim.subVectors(lead, ac->pos()).normalize();
    speed = clamp(t.state.speed + clamp((R - 550) * 0.22, -60, 110), corner * 0.75, def.maxSpeed);
    brake = R < 500 && closure > 30;
    if (R > 220 && !t.ground && jsm::acos(clamp(aim.dot(s.fwd), -1, 1)) < 0.4 && (closure < 140 || R > 650)) gunTrack = &t;
  }
  note = rescueOf ? "RESCUE " : ""; for (const char ch : mode) note += char(ch - 'a' + 'A');
  // 高度上限：留在交戰高度附近
  const double altFt = ac->pos().y / 0.3048, capFt = clamp(sim->roster.settings.altitude / 0.3048 + 10800, 16000, 26000);
  if (altFt > capFt && t.pos().y / 0.3048 < altFt + 1500) aim.setY(aim.y - clamp((altFt - capFt) / 6000, 0, 1) * 0.4).normalize();
  engageTimer += dt;
  demoTLS(t, R, ATA);
  fireControl(dt, t, R, ATA);
  if (ac->cmdFire && !ac->weapons->laser.on && ac->weapons->current()->def->kind != "laser" && !demoShotOk(R, AA)) { ac->cmdFire = false; lastLaunch = -99; }
  demoAfterFire(t, R, AA, ATA);
  return { speed, highG, brake };
}

/** 攻擊地面與海上目標：在上空約 2,400 公尺接近 → 7 公里內淺俯衝開火 → 拉起脫離，再轉回來下一輪 */
AIController::SpeedCmd AIController::demoGround(double dt, Aircraft& t, double corner, Vector3& aim) {
  const FlightState& s = ac->state; Gnd& Gd = gnd; Vector3 rel, los;
  rel.subVectors(t.pos(), ac->pos());
  const double R = std::max(1.0, rel.length()), horiz = hypot2(rel.x, rel.z);
  los.copy(rel).multiplyScalar(1 / R);
  const double ATA = jsm::acos(clamp(los.dot(s.fwd), -1, 1));
  const double gy = t.pos().y, agl = ac->pos().y - gy, cruiseAlt = gy + 2400; const bool beam = ac->weapons->laser.on;
  auto set = [&](const char* ph) { if (Gd.phase != ph) { Gd.phase = ph; Gd.since = sim->time; } };
  auto leave = [&] { set("egress"); Gd.side = mathRandom() < 0.5 ? -1 : 1; };
  if (Gd.phase == "approach" && horiz < 7000 && agl > 1500 && ATA < 0.6) set("dive");
  else if (Gd.phase == "dive" && !beam && (agl < 1150 || R < 1500 || (ATA > 0.7 && sim->time - Gd.since > 2.5))) leave();
  else if (Gd.phase == "dive" && beam && agl < 800) leave();
  else if (Gd.phase == "egress" && sim->time - Gd.since > 5 && (horiz > 5500 || sim->time - Gd.since > 14) && agl > 1700) set("approach");
  double speed = corner * 1.15; bool highG = false;
  if (Gd.phase == "approach") {
    aim.set(rel.x, 0, rel.z).normalize();
    aim.y = clamp((cruiseAlt - ac->pos().y) / 3000, -0.25, 0.3);
    speed = ac->def->cruiseSpeed * 1.1;
    note = "GND APPROACH";
  } else if (Gd.phase == "dive") {
    aim.copy(los);
    speed = std::min(corner * 1.15, ac->def->cruiseSpeed * 1.05);
    note = "GND ATTACK";
    demoTLS(t, R, ATA);
    fireControl(dt, t, R, ATA);
    if (!ac->weapons->laser.on && !ac->cmdFire && salvoAt < 0 && ac->weapons->readyRails() <= 0) demoWeapon(t);
  } else {
    const double a = jsm::atan2(rel.x, rel.z) + kPi + Gd.side * 0.6;      // 偏離目標方向 35°、往上爬
    aim.set(jsm::sin(a), 0, jsm::cos(a));
    aim.y = clamp((cruiseAlt + 300 - ac->pos().y) / 1500, 0.05, 0.45);
    speed = ac->def->maxSpeed;
    highG = sim->time - Gd.since < 1.5 && s.speed > corner;
    note = "GND EGRESS";
  }
  aim.normalize();
  engageTimer += dt;
  return { speed, highG, false };
}

/** 對僚機下命令：被咬 → 掩護；目標是王牌而且在 6 公里內 → 集中攻擊；其他 → 自由交戰 */
void AIController::demoOrders(double dt) {
  orderT -= dt; if (orderT > 0) return; orderT = 2;
  if (sim->cine() || sim->freeFlight) return;
  const auto wings = sim->wingmen();
  if (std::none_of(wings.begin(), wings.end(), [](const Aircraft* w) { return w->active(); })) return;
  bool chased = false; Vector3 v;
  for (Aircraft* h : sim->hostilesOf(*ac)) {
    if (!h->active()) continue;
    const double d = h->pos().distanceTo(ac->pos()); if (d > 1500) continue;
    v.subVectors(ac->pos(), h->pos()).multiplyScalar(1 / std::max(d, 1.0));
    if (v.dot(h->state.fwd) > 0.85 && v.dot(ac->state.fwd) > 0.3) { chased = true; break; }
  }
  const Aircraft* t = ac->target;
  const WingOrder want = returningToResupply || (sim->s2 && sim->s2->stage == "boss") || chased ? "cover" : t && t->active() && (t->ace || t->boss()) && t->pos().distanceTo(ac->pos()) < 6000 ? "attack" : "free";
  const WingOrder cur = sim->wingOrder ? *sim->wingOrder : "free";
  if (want != cur && (sim->time - orderAt > 15 || (want == "cover" && sim->time - orderAt > 6))) { sim->commandWingmen(want); orderAt = sim->time; }
  if (!sim->wingSpecial && sim->time - orderAt > 3) sim->toggleWingSpecial();
}

/** 機鼻對準、3.6 公里內、目標相對角速度小時改用雷射；標準飛彈現在就能高命中率發射時先用飛彈 */
void AIController::demoTLS(Aircraft& t, double R, double ATA) {
  WeaponSystem& ws = *ac->weapons;
  if (ws.laser.on) return;
  int i = -1; for (int k = 0; k < int(ws.slots.size()) && i < 0; k++) if (ws.slots[size_t(k)].def->kind == "laser") i = k;
  if (i < 0) return;
  const WeaponSlot& sl = ws.slots[size_t(i)];
  if (sl.ammo <= 0 || sl.rails[0] > 0) return;
  const WeaponSlot& m0 = ws.slots[0];
  const bool mslUp = m0.ammo > 0 && ws.readyRails(&m0) > 0, airOk = !t.ground && R > 1500 && !(mslUp && mslReadyHighPk(t));
  if (R < 3600 && R > 400 && ATA < 0.07 && (t.ground || (airOk && losRate(t) < 0.09))) { if (ws.selected != i && !weaponHeld()) ws.select(i); }
  else if (ws.selected == i && (R > 4200 || ATA > 0.2)) demoWeapon(t);
}

/** 這種兵裝適不適合打這個目標（網頁版實測的命中率） */
bool AIController::demoFits(const std::string& id, const Aircraft& t) {
  if (t.ground || (id != "4AAM" && id != "HVAA")) return true;
  const double R = t.pos().distanceTo(ac->pos()), off = ac->weapons->angleTo(t);
  Vector3 v; v.subVectors(t.pos(), ac->pos()).normalize(); const double AA = jsm::acos(clamp(v.dot(t.state.fwd), -1, 1));
  return R > 3000 && std::fabs(azr::FeelG(t.state.g)) < 3 && off < 0.3 && AA <= 1.2 && losRate(t) < 0.12;
}
/** 打得中嗎：在高命中率的距離與角度內才射，機砲的距離就用機砲 */
bool AIController::demoShotOk(double R, double AA) {
  const Aircraft* t = ac->target; const WeaponSystem& ws = *ac->weapons;
  const double ATA = t ? ws.angleTo(*t) : 0;
  if (t && !t->ground && !t->bossPart) {
    const double g = std::fabs(azr::FeelG(t->state.g)); const std::string& id = ac->weapons->current()->def->id; const bool gunLeft = ws.gunAmmo > 0 || ws.infiniteGun;
    if (R < 1100 && gunLeft) return false;
    if (gunLeft && (t->def->id == "UAV" || t->callsign == "UAV") && R < 2000 && g < 5) return false;
    if (ATA > 0.35) return false;
    if (id == "4AAM" || id == "HVAA") return AA <= 1.2 && R > 3000 && R < 4500 && g < 3;
    return pkWindow(R, AA);
  }
  if (R < 1200) return AA < 1.4 && ATA < 0.3;
  return (R < 3600 && AA < 2.3) || R < 1800;
}
/** 標準飛彈現在可以高命中率發射 */
bool AIController::mslReadyHighPk(const Aircraft& t) {
  const WeaponSystem& ws = *ac->weapons; const WeaponSlot& sl = ws.slots[0];
  if (sl.ammo <= 0 || ws.readyRails(&sl) <= 0 || !ws.canTarget(t, &sl)) return false;
  Vector3 v; v.subVectors(t.pos(), ac->pos()).normalize();
  return pkWindow(t.pos().distanceTo(ac->pos()), jsm::acos(clamp(v.dot(t.state.fwd), -1, 1)));
}
/** 飛彈的高命中率範圍（AA 0＝我在目標正後方） */
bool AIController::pkWindow(double R, double AA) const {
  if (AA < 0.8) return R <= 2500;                  // 追尾
  if (AA <= 2.3) return R <= 3600;                 // 側面、斜前方
  return R >= 2200 && R <= 3600;                   // 迎頭：太近的飛彈來不及轉
}
/** 開火之後：能不能補第二發；兵裝在冷卻就立刻換別的 */
void AIController::demoAfterFire(Aircraft& t, double R, double AA, double ATA) {
  WeaponSystem& ws = *ac->weapons;
  if (ac->cmdFire && salvoAt < 0 && ws.readyRails() >= 2 && ws.current()->def->id != "EML" && ws.current()->def->kind != "laser" && salvoOk(R, AA, ATA)) { salvoAt = sim->time + 1.3; salvoTarget = &t; }
  if (!ac->cmdFire && salvoAt < 0 && ws.readyRails() <= 0) demoWeapon(t);
}
/** 選兵裝：標準飛彈能用就用標準飛彈，其次特殊兵裝 */
void AIController::demoWeapon(Aircraft& t) {
  if (weaponHeld()) return;
  WeaponSystem& ws = *ac->weapons;
  if (ws.laser.on) return;      // 照射中換武器會中斷
  const auto ok = [&](int i) { const WeaponSlot& sl = ws.slots[size_t(i)]; return sl.ammo > 0 && ws.readyRails(&sl) > 0 && ws.canTarget(t, &sl) && ws.inEnvelope(t, &sl) && !hullResisted(&t, sl.def->id) && (t.bossPart || demoFits(sl.def->id, t)); };
  if (t.bossPart) for (int i = 1; i < int(ws.slots.size()); i++) if (ok(i) && ws.slots[size_t(i)].def->kind != "laser") { if (i != ws.selected) ws.select(i); return; }      // 打 Stingray 先用特殊兵裝
  bool locking = false;
  for (const auto& l : ws.locks) if (l.target == &t) { locking = l.progress > 0.5 && ws.slots[size_t(ws.selected)].ammo > 0 && ws.readyRails() > 0; break; }
  if (ws.selected != 0 && ok(0) && !t.bossPart) { ws.select(0); return; }
  if (ok(ws.selected) || locking) return;
  for (int i = 0; i < int(ws.slots.size()); i++) if (i != ws.selected && ok(i)) { ws.select(i); return; }
}

/** 飛去關卡給的位置，到了就在旁邊繞圈待命。第二關的 shadow、analyze、probe 在 AzrAIStage2.cpp */
void AIController::followGoal(const PilotGoal& g, Vector3& aim) {
  const Vector3& p = ac->pos(); const double dh = hypot2(g.pos.x - p.x, g.pos.z - p.z), R = g.radius.value_or(3000), corner = fightSpeed(*ac->def);
  note = g.note;
  if (g.mode != "go") { followStage2Goal(g, aim); return; }
  if (dh > R) { aim.set(g.pos.x - p.x, 0, g.pos.z - p.z).normalize(); goalSpeed = dh > 6000 ? ac->def->maxSpeed : std::max(corner, ac->def->cruiseSpeed * 1.15); }
  else {
    Vector3 v(p.x - g.pos.x, 0, p.z - g.pos.z); const double r = std::max(1.0, v.length()); v.multiplyScalar(1 / r);
    aim.crossVectors(UP(), v).multiplyScalar(-1).addScaledVector(v, clamp((R * 0.8 - r) / R, -0.6, 0.6)).normalize();
    goalSpeed = std::max(corner, ac->def->cruiseSpeed);
  }
  aim.y = clamp((g.pos.y - p.y) / 4000, -0.25, 0.25); aim.normalize();
}
/** 沒有目標：朝最近的敵人飛；沒有敵人就在戰場中央附近直飛、飛遠了再繞回來 */
void AIController::demoCruise(Vector3& aim) {
  const Vector3& p = ac->pos(); goalSpeed = 0;
  if (ac->isPlayer) if (const auto g = sim->story.pilotGoal()) { followGoal(*g, aim); return; }
  if (cruiseStingray(aim)) return;
  Aircraft* n = nullptr;
  for (Aircraft* h : sim->hostilesOf(*ac)) if (h->active() && (!n || h->pos().distanceToSquared(p) < n->pos().distanceToSquared(p))) n = h;
  const double alt = sim->roster.settings.altitude;
  if (n) {
    aim.subVectors(n->pos(), p); aim.y = 0; aim.normalize();
    aim.y = clamp(((n->ground ? std::max(alt, n->pos().y + 1500) : n->pos().y) - p.y) / 4000, -0.2, 0.2);
  } else {
    const double r = hypot2(p.x, p.z);
    if (r > 12000) cruiseBack = true; else if (r < 4000) cruiseBack = false;
    if (cruiseBack) aim.set(-p.x, 0, -p.z).normalize(); else aim.copy(ac->state.fwd).setY(0).normalize();
    aim.y = clamp((alt - p.y) / 4000, -0.2, 0.2);
  }
  aim.normalize();
  note = "CRUISE";
}
/** 巡航的操縱：小坡度協調轉彎，不左右擺 */
void AIController::calmSteer(const Vector3& aim) {
  const FlightState& s = ac->state; ControlInput& inp = ac->input; Vector3 fh, rh, ah;
  fh.copy(s.fwd).setY(0); if (fh.lengthSq() < 1e-4) { steer(aim, false); return; }
  fh.normalize(); rh.crossVectors(fh, UP()).normalize();
  ah.copy(aim).setY(0); if (ah.lengthSq() < 1e-6) ah.copy(fh); ah.normalize();
  const double hErr = jsm::atan2(ah.dot(rh), ah.dot(fh));      // 正＝目標在右邊
  if (std::fabs(s.bank()) > 1.3 || std::fabs(s.pitchAngle()) > 1.1) { steer(aim, false); return; }      // 姿態很怪：先用一般操縱恢復
  double be = clamp(hErr * 1.6, -0.75, 0.75) - s.bank(); if (be > kPi) be -= kPi * 2; else if (be < -kPi) be += kPi * 2;
  inp.roll = clamp(be * 2.2 - s.rollRate * 0.35, -0.6, 0.6);
  const double V = std::max(60.0, s.speed), gWant = jsm::asin(clamp(aim.y, -0.25, 0.25)), gNow = jsm::asin(clamp(s.vel.y / V, -1, 1));
  const double pMax = std::max(1e-3, turnRef(*ac->def, s.speed)), b = std::fabs(s.bank());
  const double turn = (G * std::fabs(jsm::sin(s.bank())) * jsm::tan(std::min(1.2, b))) / V;      // 協調轉彎要的俯仰角速度
  inp.pitch = clamp((gWant - gNow) * 3.5 + turn / pMax, -0.45, 0.6);
  inp.yaw = clamp(hErr * 0.8, -0.25, 0.25) * (std::fabs(hErr) < 0.15 ? 1 : 0.3);
}

/** 追蹤控制：機鼻的角速度＝目標視線角速度＋4×角度誤差，滾轉讓轉向落在升力面上。dir＝要指的方向，range＝視線角速度用的距離 */
void AIController::trackSteer(const Aircraft& t, const Vector3& dir, double range) {
  const FlightState& s = ac->state; ControlInput& inp = ac->input; const AircraftDefinition& def = *ac->def; Vector3 rel, m, l;
  rel.subVectors(t.vel(), s.vel);
  m.copy(rel).addScaledVector(dir, -rel.dot(dir)).divideScalar(range);
  m.addScaledVector(dir, 4).addScaledVector(s.fwd, -4);
  Quaternion qi; qi.copy(s.quat).invert(); l.copy(m).applyQuaternion(qi);
  const double mUp = l.y, mRight = l.x, mag = hypot2(mUp, mRight), sg = jsSign(mUp != 0 ? mUp : 1);
  const double pMax = std::max(1e-3, turnRef(def, s.speed)), rMax = std::max(1e-3, rollRef(def, s.speed)), yMax = std::max(1e-3, def.yawRate * DEG);
  const double w = smooth01((mag - 0.01) / 0.04), rollErr = jsm::atan2(mRight * sg, std::fabs(mUp));
  inp.roll = clamp((4 * rollErr * w - 0.45 * s.rollRate) / rMax, -1, 1);
  inp.pitch = clamp((mUp + 0.6 * (mUp - s.pitchRate)) / pMax, -1, 1);
  inp.yaw = clamp((mRight + 0.6 * (mRight - s.yawRate)) / yMax, -1, 1);
  sP = inp.pitch; sR = inp.roll; sY = inp.yaw;
}
void AIController::laserSteer(const Aircraft& t) {
  Vector3 o, los; laserOrigin(*ac, o); los.subVectors(t.pos(), o); const double d = std::max(1.0, los.length());
  trackSteer(t, los.divideScalar(d), d);
}
void AIController::gunSteer(const Aircraft& t) {
  Vector3 dir; gunSolution(*ac, t, dir); dir.sub(ac->pos()); dir.divideScalar(std::max(1.0, dir.length()));
  trackSteer(t, dir, std::max(1.0, t.pos().distanceTo(ac->pos())));
}

/** 閃飛彈：早的時候機鼻照樣對著目標，越接近越往側面帶，最後約 1 秒橫越飛彈航線急轉；閃避中照樣開火。to＝往飛彈的方向 */
AIController::SpeedCmd AIController::demoEvade(double dt, const Missile& m, Aircraft* t, const Vector3& to, double tti, double agl, double corner, Vector3& aim) {
  const FlightState& s = ac->state; Vector3 beam, base; const double noticeT = sim->s2 && sim->s2->stage == "boss" ? 3.2 : 4.5; bool highG = false;
  beam.crossVectors(to, UP()).normalize();
  if (evadingMissileId != m.id || sim->time - beamT > 1.4) {
    if (t) base.subVectors(t->pos(), ac->pos()).normalize(); else base.copy(s.fwd);
    const double sg = jsSign(base.dot(beam) * 0.7 + s.fwd.dot(beam) * 0.3); beamSide = sg != 0 ? sg : evadeSide;      // 往目標（和機鼻）那一側閃
  }
  evadingMissileId = m.id; beamT = sim->time;
  beam.multiplyScalar(beamSide);
  const double u = clamp((noticeT - tti) / std::max(0.5, noticeT - 1.1), 0, 1);      // 0＝剛察覺，1＝該急轉了
  if (t) base.subVectors(t->pos(), ac->pos()).normalize(); else base.copy(s.fwd);
  base.y = clamp(base.y, -0.35, 0.35);
  if (tti > 1.1) {
    aim.copy(base).multiplyScalar(1 - 0.55 * u).addScaledVector(beam, 0.55 * u).normalize();
    if (aim.angleTo(s.fwd) > 0.6) { Vector3 ax; ax.crossVectors(s.fwd, aim); if (ax.lengthSq() > 1e-8) { ax.normalize(); aim.copy(s.fwd).applyAxisAngle(ax, 0.6); } }      // 最多偏離機頭約 35°
    note = "BEAM";
  } else {
    aim.copy(beam).addScaledVector(s.fwd, 0.35);
    aim.y = clamp(aim.y + (agl > 1500 ? -0.06 : 0.12), -0.15, 0.2);
    highG = azr::RealTurn() ? tti < 1.1 && s.speed > corner * 0.5 : tti < 0.7 && s.speed > corner * 0.85; note = "BREAK";      // 照真飛機轉得慢：早一點按急轉
  }
  aim.normalize();
  const double speed = std::max(corner * 1.05, std::min(ac->def->maxSpeed, s.speed + 40));
  if (t && t->active()) {
    const double d = t->pos().distanceTo(ac->pos()); Vector3 dir; dir.subVectors(t->pos(), ac->pos()).normalize();
    const double aa = jsm::acos(clamp(dir.dot(t->state.fwd), -1, 1));
    fireControl(dt, *t, d, dir.angleTo(s.fwd));
    if (ac->cmdFire && ac->weapons->current()->def->kind != "laser" && !demoShotOk(d, aa)) { ac->cmdFire = false; lastLaunch = -99; }
  }
  return { speed, highG, false };
}

} // namespace sim
} // namespace azr
