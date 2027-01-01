// src/ai/AIController.ts 的實作：敵機和僚機（決策、追擊、閃飛彈、編隊、射控、避地、避撞）。
//   玩家的自動飛行（demo = true）專用的飛法在 AzrAIDemo.cpp。第二關在 AzrAIStage2.cpp。省略【待接】：自由飛的巡航。
//   網頁版的共用暫存向量（_v、_aim…）改成各函式自己的區域變數，計算次序和原本相同（tools/ue/enemy_parity_test.cpp 逐步比對）。
//   高度一律問 terrainHeight：遊戲裡那是畫面上那座山（TERRAIN().height），敵機避的山和看到的山是同一座。
#include "AzrAIController.h"
#include "AzrSim.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

const std::map<std::string, std::string>& AI_STATE_LABEL() {
  static const std::map<std::string, std::string> m = {
    { "formation", "編隊" }, { "ingress", "接敵" }, { "engage", "交戰" }, { "extend", "脫離重整" }, { "evade", "迴避飛彈" }, { "recover", "改出" } };
  return m;
}
const double FORMATION_SLOTS[4][3] = { { 0, 0, 0 }, { 55, -3, 35 }, { -55, -3, 35 }, { 110, -6, 70 } };
const double COVER_SLOTS[4][3] = { { 0, 0, 0 }, { 140, 20, 260 }, { -140, 20, 260 }, { 0, 45, 420 } };

/** 這架飛機的 AI 群組參數：群組的共通值，加上僚機個別設定的值 */
AIGroup AIController::grp() const {
  AIGroup g = grpBase;
  if (demo) return g;
  if (!isWingman) {
    if (override) {
      if (override->aggression) g.aggression = *override->aggression;
      if (override->accuracy) g.accuracy = *override->accuracy;
      if (override->evasion) g.evasion = *override->evasion;
      if (override->hp) g.hp = *override->hp;
      if (override->dmgTaken) g.dmgTaken = override->dmgTaken;
    }
    return g;
  }
  const UnitLoadout& lo = ac->loadout;
  g.hp = lo.hpMul.value_or(g.hp); g.aggression = lo.aggression.value_or(g.aggression);
  g.accuracy = lo.accuracy.value_or(g.accuracy); g.evasion = lo.evasion.value_or(g.evasion);
  // 僚機對 Tyrant：幾乎打不中，Tyrant 留給玩家
  if (vsTyrant) { const AIGroup& t = AI_GROUPS().at("wingVsTyrant"); g.aggression = t.aggression; g.accuracy = t.accuracy; }
  if (vsStingray) { const AIGroup& t = AI_GROUPS().at("wingVsStingray"); g.aggression = t.aggression; g.accuracy = t.accuracy; }
  return g;
}

/** 轉身全速逃離的話，這枚飛彈追不追得上（簡化成一條直線） */
bool AIController::canOutrun(const Missile& m, double dist) {
  const FlightState& s = ac->state; const WeaponDefinition& d = *m.def;
  Vector3 away; away.subVectors(ac->pos(), m.pos).normalize();
  const double turn = jsm::acos(clamp(away.dot(s.fwd), -1, 1));      // 要轉多少才背對飛彈
  const double tTurn = turn / 0.35;                                   // 約 20°/s
  double ms = m.speed, age = m.age, gap = dist, v = s.speed;
  const double acc = (ac->def->acceleration + ac->def->afterburnerThrust) * 0.5 * COMMON().accelK * longKOf(*ac->def), vTop = vmaxAt(*ac->def, ac->pos().y);
  for (double t = 0; t < 30; t += 0.1) {
    if (age < d.burnTime) ms = std::min(std::max(d.speed, ms), ms + d.accel * 0.1); else ms -= (18 + 0.00004 * ms * ms) * 0.1;
    age += 0.1;
    double vAway;
    if (t < tTurn) vAway = v * jsm::cos(turn * (1 - t / tTurn)); else { v = std::min(vTop, v + acc * 0.1); vAway = v; }
    gap -= (ms - vAway) * 0.1;
    if (gap < 40) return false;
    if (age > d.life || (age > d.burnTime && ms < 230)) return true;
  }
  return true;
}

AIController::AIController(Aircraft* a, Sim* sm, int idx, bool dm) : ac(a), sim(sm), index(idx), demo(dm) {
  isWingman = ac->faction == "ally" && !demo;
  const UnitLoadout& lo = ac->loadout;
  auto styleOf = [&](std::map<std::string, AIStyle>& m, const char* def) { const auto it = m.find(lo.aiStyle); return it != m.end() ? it->second : m.at(def); };
  if (demo) {      // 自動飛行：王牌等級的技術，倍率全部是 1
    style = ENEMY_STYLES().at("balanced");
    baseSkill = SKILLS().at(4); baseSkill.reaction *= 0.28; baseSkill.aimError *= 0.3; baseSkill.energy = std::min(1.0, baseSkill.energy + 0.1);
    grpBase = AIGroup{}; grpBase.label = "自動飛行展示";
  } else if (isWingman) {
    style = styleOf(WINGMAN_STYLES(), "free");
    baseSkill = SKILLS().at(lo.skill && *lo.skill ? *lo.skill : 3);      // 僚機個別的技術等級（預設 3）
    state = "formation";
    grpBase = AI_GROUPS().at("wingman");
  } else {
    style = styleOf(ENEMY_STYLES(), "balanced");
    double lv = lo.difficulty && *lo.difficulty ? double(*lo.difficulty) : DIFFICULTIES().at(sim->roster.settings.difficulty).baseSkill;
    if (lo.ace) lv += 2;        // ACE：比同場敵機高兩級
    SkillLevel s = SKILLS().at(int(clamp(lv, 1, 4)));
    if (lo.ace) { s.reaction *= 0.28; s.aimError *= 0.3; s.energy = std::min(1.0, s.energy + 0.1); }
    baseSkill = ac->pilot == "TYRANT" ? TYRANT_SKILL() : s;      // Tyrant：固定用自己的技術等級
    grpBase = AI_GROUPS().at(ac->def->id == "UAV" ? "uav" : lo.ace ? (sim->isCerbEscort(*ac) ? "cerbEscort" : "ace") : "enemy");
  }
  skill = baseSkill;
  applyGroup();
  if (!ac->isPlayer) { const double hp = grp().hp; ac->maxHp = ac->def->maxHP * std::max(0.1, hp != 0 ? hp : 1.0); ac->hp = ac->maxHp; }      // 耐久倍率
}

/** 套用群組倍率（積極度、命中率、閃躲） */
void AIController::applyGroup() {
  AIGroup g = grp(); if (accFix) g.accuracy = *accFix;
  SkillLevel& s = skill; const SkillLevel& b = baseSkill;
  s.aimError = b.aimError / std::max(0.1, g.accuracy);
  s.gunSkill = clamp(b.gunSkill * g.accuracy, 0.05, 1);
  s.evadeSkill = clamp(b.evadeSkill * g.evasion, 0, 1);
  s.flareSkill = clamp(b.flareSkill * std::sqrt(g.evasion), 0, 0.97);
  s.missileInterval = b.missileInterval / clamp(g.aggression, 0.15, 4);
  s.missileDelay = { b.missileDelay[0] / clamp(g.aggression, 0.3, 3), b.missileDelay[1] / clamp(g.aggression, 0.3, 3) };
  ac->aiAccuracy = g.accuracy; ac->aiEvasion = g.evasion;
  // 閃躲倍率超過 1 的部分 = 閃飛彈的飛行技巧：1 → 0、5 以上 → 1（見 evade）
  mastery = demo ? 1 : clamp((g.evasion - 1) / 4, 0, 1);
}
WingOrder AIController::order() const { return sim->wingOrderOf(*ac); }
void AIController::onOrder() { retargetTimer = 0; thinkTimer = rand(0.1, 0.4); engageTimer = 0; if (state == "extend") setState("engage"); }

// ------------------------------------------------------------------ 決策
void AIController::think() {
  retargetTimer -= skill.reaction;
  // 威脅：來襲飛彈
  threat = nullptr;
  double best = 1e9;
  Vector3 v, w;
  const bool s2Boss = sim->s2 && sim->s2->stage == "boss";
  for (Missile* m : ac->incoming) {
    if (demo && ac->isPlayer && sim->s2 && sim->s2->isAam(m)) continue;      // Stingray 的 AAM 由 s2PredictDodge 處理
    const double distance = v.subVectors(ac->pos(), m->pos).length();
    double tti = distance / std::max(150.0, m->speed);
    if (demo) tti = pilotMissileTime(*m, distance, w.copy(m->dir).multiplyScalar(m->speed).sub(ac->state.vel).dot(v) / std::max(1.0, distance));
    if (tti < best) { best = tti; threat = m; }
  }
  // 技巧越好，越早察覺、越早把飛彈放到側面
  const double noticeTime = demo ? (s2Boss ? 3.2 : 4.5) : 1.2 + 4 * skill.evadeSkill + 1.5 * mastery;      // 自動飛行：剩 4.5 秒才處理，之前照樣進攻
  if (threat && best < noticeTime + (demo && state == "evade" ? 0.65 : 0)) {
    if (state != "evade") { evadeSide = randSign(); setState("evade"); }
  } else if (state == "evade") setState(ac->target ? "engage" : "ingress");

  // 目標
  if (!ac->target || !ac->target->active() || retargetTimer <= 0) {
    pickTarget();
    retargetTimer = demo ? 0.26 : style.retarget * rand(0.8, 1.3);
  }
  if (state == "evade") return;
  if (demo && s2Boss && ac->target && ac->target->bossPart) setState("engage");
  if (!ac->target) { setState(isWingman ? "formation" : "ingress"); return; }
  if (state == "formation" || state == "ingress") setState("engage");
  if (state != "engage") return;
  const double corner = fightSpeed(*ac->def);
  wantHighG = mathRandom() < style.highGUse * skill.highG && ac->state.speed > corner * 0.8;
  if (!demo) chooseWeapon();      // 自動飛行只用 demoWeapon，兩邊都選會來回切，鎖定一直歸零
  // 被咬尾時，會 PSM 的機型／風格嘗試讓對手衝過頭
  if ((style.usePSM || ac->ace) && skill.level >= 3 && ac->def->supportsPSM && psmTimer <= 0 && ac->state.psmCooldown <= 0) {
    bool chaser = false;
    for (Aircraft* h : sim->hostilesOf(*ac)) {
      if (h->target != ac || !(h->pos().distanceTo(ac->pos()) < 900)) continue;
      v.subVectors(ac->pos(), h->pos()).normalize();
      if (v.dot(h->state.fwd) > 0.9 && v.dot(ac->state.fwd) > 0.5) { chaser = true; break; }
    }
    if (chaser && ac->state.speed < ac->def->psm->maxEntrySpeed && ac->state.speed > ac->def->minControllableSpeed * 1.15 &&
      ac->pos().y - terrainHeight(ac->pos().x, ac->pos().z) > 900 && mathRandom() < 0.5) psmTimer = 1.5;
  }
  if (!demo && engageTimer > style.patience * (isWingman && sim->wingOrdered() && *sim->wingOrder != "free" ? 2.2 : 1)) startExtend();
}
void AIController::startExtend() {
  extendDir.copy(ac->state.fwd).setY(0);
  if (const Aircraft* t = ac->target) {
    Vector3 v; v.subVectors(ac->pos(), t->pos()).setY(0).normalize();
    extendDir.normalize().multiplyScalar(0.6).add(v);    // 以目前航向為主，稍微遠離目標
  }
  extendDir.setY(rand(-0.05, 0.25)).normalize();
  extendTime = rand(4.5, 7.5);
  engageTimer = 0;
  setState("extend");
}

void AIController::pickTarget() {
  if (targetHeld()) return;
  std::vector<Aircraft*> hs;
  for (Aircraft* h : demo ? sim->targetsOf(*ac) : sim->hostilesOf(*ac)) if (!unseen(h) && !(demo && h->bossPart && (h->hidden || belowStingray(ac->pos().y)))) hs.push_back(h);      // 匿蹤中的敵機不挑；自動飛行也打地面目標；在 Stingray 下方選不到它的部件
  if (demo && ac->weapons->laser.on && laserTarget && laserTarget->active() && std::find(hs.begin(), hs.end(), laserTarget) != hs.end() && laserTarget->pos().distanceTo(ac->pos()) <= ac->weapons->lockRange()) return;
  if (hs.empty() && !(isWingman && sim->s2 && sim->s2->revealed)) { ac->target = nullptr; return; }      // 第二關沒有敵機時，僚機仍可能去打 Stingray
  const std::vector<Aircraft*> friends = sim->friendsOf(*ac);
  auto countOn = [&](const Aircraft* h) { int n = 0; for (auto* f : friends) if (f->target == h) n++; return n; };
  auto baseScore = [&](const Aircraft* h) {
    const double d = h->pos().distanceTo(ac->pos());
    Vector3 v; v.subVectors(h->pos(), ac->pos()).normalize();
    const double off = jsm::acos(clamp(v.dot(ac->state.fwd), -1, 1));
    return d / 1000 + off * 0.9 - (h == ac->target ? 1.5 : 0) + h->damagePct() * -0.01;
  };
  auto sortBy = [](std::vector<Aircraft*>& l, auto&& score) { std::stable_sort(l.begin(), l.end(), [&](Aircraft* a, Aircraft* b) { return score(a) < score(b); }); };
  auto front = [](const std::vector<Aircraft*>& l) { return l.empty() ? nullptr : l[0]; };
  Aircraft* pick = nullptr;
  // 劇情指定的優先目標（玩家下過僚機命令時，以玩家的命令為準）
  Aircraft* pref = isWingman && (sim->wingOrdered() || !sim->contact) ? nullptr : sim->story.preferTarget(*ac);
  if (pref) pick = pref;
  else if (isWingman) {
    Aircraft* pl = sim->player; const WingOrder ord = order();
    const bool contact = sim->contact;      // 尚未接敵：一律跟著玩家編隊
    std::vector<Aircraft*> l;
    for (auto* h : hs) if (h->target == ac && h->pos().distanceTo(ac->pos()) < 2500) l.push_back(h);
    sortBy(l, baseScore);
    Aircraft* self = front(l);      // 自己正被打：任何命令下都可以先處理貼身的威脅
    if (ord == "attack") {
      if (pl->target && pl->target->active()) pick = pl->target;      // 集中攻擊：全隊打玩家選的目標
    } else if (ord == "cover") {
      // 掩護：只處理威脅玩家的敵機；咬在玩家尾巴上的最優先
      auto tail = [&](const Aircraft* h) { Vector3 v; return v.subVectors(h->pos(), pl->pos()).normalize().dot(pl->state.fwd) < -0.3 ? 1 : 0; };
      std::vector<Aircraft*> th;
      for (auto* h : hs) if (h->target == pl || std::any_of(pl->incoming.begin(), pl->incoming.end(), [&](Missile* m) { return m->owner == h; }) || h->pos().distanceTo(pl->pos()) < 3500) th.push_back(h);
      sortBy(th, [&](Aircraft* a) { return a->pos().distanceTo(pl->pos()) - tail(a) * 2500 + countOn(a) * 1200; });
      pick = front(th);
    } else if (ord == "formation") {
      std::vector<Aircraft*> near;
      for (auto* h : hs) if (h->pos().distanceTo(ac->pos()) < 2600 || (h->target == ac && h->pos().distanceTo(ac->pos()) < 5000)) near.push_back(h);
      sortBy(near, baseScore);
      pick = front(near);
    }
    if (!pick && (ord == "free" || ord == "attack") && contact) {
      // 分散交戰：避免全部追同一架（玩家的目標也算已有人處理）
      sortBy(hs, [&](Aircraft* a) { return baseScore(a) + (countOn(a) + (pl->target == a ? 1 : 0)) * 3; });
      pick = front(hs);
    }
    if (!contact && ord != "attack") pick = nullptr;
    if (!pick && self && contact) pick = self;
    pick = wingStingrayPart(pick, self != nullptr);
  } else {
    const double bias = sim->diff.playerBias;   // 難度越高越愛找玩家；簡單時反而略偏好僚機
    if (style.followLead) {
      for (auto* e : sim->enemies()) if (e->active() && e != ac && e->wave == ac->wave && e->ai && !e->ai->style.followLead) {
        if (e->target && e->target->active()) pick = e->target;
        break;
      }
    }
    if (!pick && demo) pick = demoPick(hs);
    else if (!pick) {
      sortBy(hs, [&](Aircraft* a) { return baseScore(a) + countOn(a) * 2 - (a->isPlayer ? bias : 0); });
      pick = front(hs);
    }
  }
  if (pick != ac->target) { ac->target = pick; ac->weapons->locks.clear(); fireDelay = -1; engageTimer = 0; }
  const bool vt = isWingman && pick && pick->pilot == "TYRANT";
  if (vt != vsTyrant) { vsTyrant = vt; applyGroup(); }
  const bool vs = isWingman && pick && pick->bossPart;
  if (vs != vsStingray) { vsStingray = vs; applyGroup(); }
  // 掩護命令：對「正在攻擊玩家」的敵機，僚機的飛彈命中率加倍（對 Tyrant 例外）
  if (isWingman) ac->aiAccuracy = grp().accuracy * (!vt && !vs && order() == "cover" && pick && pick->target == sim->player ? 2 : 1);
}

/** 目標相對於我的視線角速度（弧度／秒） */
double AIController::losRate(const Aircraft& t) {
  Vector3 v, w;
  v.subVectors(t.pos(), ac->pos()); const double R = std::max(1.0, v.length()); v.multiplyScalar(1 / R);
  w.subVectors(t.vel(), ac->state.vel);
  return w.addScaledVector(v, -w.dot(v)).length() / R;
}

/** 依距離、離軸角與目標數選擇兵裝（特殊兵裝有彈量與使用限制） */
void AIController::chooseWeapon() {
  WeaponSystem& ws = *ac->weapons; const Aircraft* t = ac->target;
  if (!t || ws.laser.on) return;
  const bool allowSp = !isWingman || sim->wingSpecial;
  const double d = t->pos().distanceTo(ac->pos()), off = ws.angleTo(*t);
  const int n = int(ws.slots.size());
  int pick = 0;
  // 雷射優先：機鼻對準、3.6 公里內、目標相對角速度小時先用雷射
  int li = -1;
  if (allowSp) for (int i = 1; i < n && li < 0; i++) { const WeaponSlot& sl = ws.slots[size_t(i)]; if (sl.def->kind == "laser" && sl.ammo > 0 && sl.rails[0] <= 0) li = i; }
  if (li > 0 && d > 400 && d < 3600 && off < 0.25 && losRate(*t) < 0.15) pick = li;
  if (allowSp && !pick) for (int i = 1; i < n && !pick; i++) {
    const WeaponSlot& s = ws.slots[size_t(i)];
    if (s.ammo <= 0 || ws.readyRails(&s) <= 0) continue;
    const std::string& id = s.def->id;
    if (id == "QAAM" && d < 2600 && off > 0.3) pick = i;
    else if (id == "4AAM" && (d > 3200 || [&] { int k = 0; for (auto* h : sim->hostilesOf(*ac)) if (ws.inEnvelope(*h, &s)) k++; return k >= 2; }())) pick = i;
    else if (id == "HVAA" && d > 4200 && off < 0.2) pick = i;
    else if (id == "SAAM" && d > 900 && d < 3000 && off < 0.35) pick = i;
    else if (id == "EML" && d > 600 && d < 4500 && off < 0.25) pick = i;
  }
  if (ws.slots[size_t(pick)].ammo <= 0) { pick = -1; for (int i = 0; i < n && pick < 0; i++) if (ws.slots[size_t(i)].ammo > 0) pick = i; }
  if (pick >= 0 && pick != ws.selected && fireDelay < 0) ws.select(pick);
}

// ------------------------------------------------------------------ 每幀控制
/** 匿蹤中的敵機 AI 看不見：僚機只要它消失中；代飛玩家的 AI 照玩家的 HUD（框已消失） */
bool AIController::unseen(const Aircraft* h) {
  return h && h->faction != ac->faction && (ac->holdBack || sim->story.ravenOffLimits(*h) || (!h->bossPart && (ac->isPlayer ? h->hidden : h->cloakT > 0)));
}
void AIController::update(double dt) {
  if (unseen(ac->target)) { ac->target = nullptr; ac->weapons->locks.clear(); retargetTimer = 0; if (manualTarget && unseen(manualTarget)) manualTarget = nullptr; }
  updateCore(dt);
  if (!demo || !ac->isPlayer || !ac->target) return;
  Aircraft* t = ac->target;      // 本體減傷的武器不拿來打本體
  if (hullResisted(t, "GUN")) ac->cmdGun = false;
  if (ac->cmdFire && hullResisted(t, ac->weapons->current()->def->id)) { ac->cmdFire = false; demoWeapon(*t); }
}

void AIController::updateCore(double dt) {
  FlightState& s = ac->state; ControlInput& inp = ac->input; const AircraftDefinition& def = *ac->def;
  WeaponSystem& ws0 = *ac->weapons; Vector3 v0, v2, aim, rel, lead, loc, loc2; Quaternion q2; Matrix4 m4;      // 網頁版的 _v、_v2、_aim、_rel、_lead、_loc、_loc2、_q2、_m4
  ac->cmdGun = false; ac->cmdFire = false; ac->cmdFlare = false; gunTrack = nullptr;
  thinkTimer -= dt;
  if (thinkTimer <= 0) { think(); thinkTimer = skill.reaction * rand(0.8, 1.25); }
  stateTimer += dt;
  psmTimer = std::max(0.0, psmTimer - dt);
  if (demo) { updateResupplyIntent(); observeStingray(); demoOrders(dt); continueLaserAttack(); }
  // 瞄準誤差：緩慢變化的雜訊
  noiseTimer -= dt;
  if (noiseTimer <= 0) { const double a = rand(-1, 1), b = rand(-1, 1), c = rand(-1, 1); noiseTarget.set(a, b, c); noiseTimer = rand(0.6, 1.6); }
  noise.lerp(noiseTarget, 1 - jsm::exp(-2 * dt));

  double wantSpeed = def.cruiseSpeed; bool highG = false, psm = false, hardBrake = false, calm = false;
  const double corner = fightSpeed(def);
  Aircraft* t = ac->target && ac->target->active() ? ac->target : nullptr;
  aim.copy(s.fwd);
  note.clear();
  formBank.reset(); formDirect.reset();
  if (state != "formation") formPrevT = 0;
  // 劇情指定位置在交戰中也有效——只有閃飛彈、改出時先處理自己的安全
  const bool scripted = scriptGo && (isWingman || ac->holdBack) && state != "evade" && state != "recover";
  const bool ramming = ram && ram->active();
  const AIState mode = ramming ? "ram" : scripted ? "formation" : state;

  if (mode == "ram") {
    // 自毀倒數的 UAV 盡力接近目標：比例導引的攔截點，全速、拉滿
    const Aircraft& tg = *ram; rel.subVectors(tg.pos(), ac->pos()); const double dist = rel.length();
    const double closing = std::max(80.0, s.speed - tg.vel().dot(rel) / std::max(1.0, dist));
    aim.copy(tg.pos()).addScaledVector(tg.vel(), clamp(dist / closing, 0, 6)).sub(ac->pos()).normalize();
    wantSpeed = def.maxSpeed; highG = aim.dot(s.fwd) < 0.85; note = "RAM";
  } else if (mode == "formation" && scriptGo && (isWingman || ac->holdBack)) {
    const ScriptGo& sg = *scriptGo;
    Vector3 err; err.subVectors(sg.pos, ac->pos()); const double dist = err.length();
    if (dist > 1200) {
      aim.copy(sg.pos).addScaledVector(sg.vel, clamp(dist / 450, 0, 8)).sub(ac->pos()).normalize();
      wantSpeed = def.maxSpeed; note = "SCRIPT MOVE";
    } else {
      v2.copy(err).multiplyScalar(dist > 300 ? 0.45 : 0.3); if (v2.length() > 220) v2.setLength(220);
      v2.add(sg.vel);
      aim.copy(v2).normalize();
      if (sg.look && dist < 500) { rel.subVectors(*sg.look, ac->pos()).normalize(); aim.multiplyScalar(0.6).addScaledVector(rel, 0.4).normalize(); }
      const double vl = sg.vel.length(), ahead = vl > 1 ? err.dot(rel.copy(sg.vel).multiplyScalar(1 / vl)) : 0;
      wantSpeed = clamp(vl + clamp(ahead * 0.7, -90, 220), def.minControllableSpeed * 1.3, def.maxSpeed);
      note = "SCRIPT HOLD";
    }
    const Aircraft* gt = sg.gun;
    if (gt && gt->active() && dist < 600) {
      gunLeadPoint(*ac, *gt, lead);
      aim.subVectors(lead, ac->pos()).normalize();
      const double a = jsm::acos(clamp(aim.dot(s.fwd), -1, 1)), R = gt->pos().distanceTo(ac->pos());
      if (R < 1100 && a < gt->radius() / std::max(R, 1.0) + 0.02 && (ac->weapons->gunAmmo > 0 || ac->weapons->infiniteGun)) ac->cmdGun = true;
      note = "SCRIPT GUN";
    }
  } else if (mode == "formation") {
    const Aircraft& ld = *sim->player;
    if (!ld.alive) aim.copy(s.fwd).setY(0).normalize();
    else {
      // 編隊位置跟著隊長的姿態轉；僚機用「位置誤差 → 速度指令」貼住位置，靠近後連坡度也跟隊長一致
      const bool cover = order() == "cover" && sim->contact;
      const double* f = (cover ? COVER_SLOTS : FORMATION_SLOTS)[index >= 0 && index < 4 ? index : 1];
      const FlightState& ls = ld.state;
      {      // 隊形的座標：航向與俯仰跟隊長一致，坡度跟七成（最多 ±60°），平滑地轉過去
        const Vector3& fw = ls.fwd; Vector3 rt, up0, r2, u2, bk;
        rt.crossVectors(fw, UP());
        if (rt.lengthSq() < 1e-3) rt.copy(formFwd); else rt.normalize();
        formFwd.copy(rt);
        up0.crossVectors(rt, fw).normalize();
        const double b = clamp(ls.bank() * 0.7, -1.05, 1.05), cb = jsm::cos(b), sb = jsm::sin(b);
        r2.copy(rt).multiplyScalar(cb).addScaledVector(up0, -sb);
        u2.copy(up0).multiplyScalar(cb).addScaledVector(rt, sb);
        m4.makeBasis(r2, u2, bk.copy(fw).negate());
        q2.setFromRotationMatrix(m4);
        if (formPrevT == 0) formQ.copy(q2); else formQ.slerp(q2, 1 - jsm::exp(-2.5 * dt));
      }
      rel.set(f[0], f[1], f[2]).applyQuaternion(formQ);
      const Vector3 slot = lead.copy(ld.pos()).add(rel);
      formSlot.copy(slot);
      // 編隊位置的速度與加速度：用前後兩幀估計再平滑
      if (formPrevT > 0 && dt > 1e-4) {
        v2.subVectors(slot, formPrev).multiplyScalar(1 / dt);
        if (v2.length() < def.maxSpeed * 1.6) {
          loc2.copy(formVel);
          formVel.lerp(v2, std::min(1.0, dt * 10));
          loc2.subVectors(formVel, Vector3(loc2)).multiplyScalar(1 / dt);
          if (loc2.length() < 900) formAcc.lerp(loc2, std::min(1.0, dt * 8));
        }
      } else { formVel.copy(ld.vel()); formAcc.set(0, 0, 0); formThrI = 0; }
      formPrev.copy(slot); formPrevT = 1;
      Vector3 err; err.subVectors(slot, ac->pos()); const double dist = err.length();
      // 速度上限是主角機種的極速；自己的引擎不夠時直接補速度，每秒最多 60 m/s
      const double myTop = vmaxAt(def, ac->pos().y), cap = std::max(myTop, vmaxAt(*ld.def, ld.pos().y));
      auto boost = [&](double want) {
        if (azr::RealTurn() && s.vel.y < -40) return;      // 俯衝時不幫忙加速：照真飛機的轉法會拉不起來
        if (want <= myTop * 0.95 || s.speed >= want) return;
        const double drag = std::max(0.0, s.speed - myTop) * 0.8 + 20;
        const double ns = std::min(want, s.speed + (60 + drag) * dt), k = ns / std::max(1.0, s.speed);
        s.vel.multiplyScalar(k); s.speed = ns;
      };
      if (dist > 2500) {
        // 離得很遠：先追上去（瞄準隊長前方會到的位置），全速
        aim.copy(slot).addScaledVector(formVel, clamp(dist / 450, 1, 8)).sub(ac->pos()).normalize();
        wantSpeed = cap; note = "REJOIN"; boost(wantSpeed);
      } else {
        const double kp = dist > 400 ? 0.3 : 0.45;
        v2.copy(err).multiplyScalar(kp);
        if (v2.length() > 140) v2.setLength(140);
        v2.add(formVel);
        aim.copy(v2).normalize();
        const double ahead = formVel.lengthSq() > 1 ? err.dot(rel.copy(formVel).normalize()) : 0;      // 編隊位置在我前方多遠
        wantSpeed = clamp(formVel.length() + clamp(ahead * 0.55, -90, 160), def.minControllableSpeed * 1.3, cap);
        boost(wantSpeed);
        if (dist < 180) formBank = ls.bank();
        // 400 公尺內：用「加速度指令」直接算操縱輸入，坡度直接跟隊長
        if (dist < 400 && std::fabs(ls.bank()) < 1.75 && std::fabs(ls.pitchAngle()) < 1.2 && !ls.stalled && ls.psm != PsmPhase::Active && !s.stalled && s.psm == PsmPhase::None) {
          const CommonParams& C = COMMON();
          Vector3 vcmd; vcmd.copy(err).multiplyScalar(0.5);
          if (vcmd.length() > 70) vcmd.setLength(70);
          vcmd.add(formVel);
          Vector3 acc; acc.subVectors(vcmd, s.vel).multiplyScalar(1.6).add(formAcc);
          q2.copy(s.quat).invert();
          acc.applyQuaternion(q2);                                  // 自己的機體座標：x 右、y 上、z 後
          const double V = std::max(60.0, s.speed), kA = std::max(1.0, C.kAlign);
          // 俯仰：要的航跡轉率 → 攻角 → 機鼻轉速 → 拉桿量（推桿的權限只有 55%）
          const double gdot = clamp(acc.y / V, -0.7, 1.4);
          const double wP = gdot + 6 * (gdot / kA - s.alpha);
          const double pMax = std::max(1e-3, turnRef(def, s.speed) * C.noseLead);
          double pitch = wP / pMax; if (pitch < 0) pitch /= 0.55;
          // 方向舵：側向的小修正
          loc.copy(s.vel).applyQuaternion(q2);
          const double betaN = jsm::atan2(-loc.x, std::max(1.0, -loc.z));
          const double pdot = clamp(acc.x / V, -0.25, 0.25);
          const double wY = pdot + 5 * (pdot / kA - betaN);
          const double yMax = std::max(1e-3, def.yawRate * DEG * C.yawMul);
          // 滾轉：平常跟隊長；修正量很大時把升力方向轉到要去的方向再拉
          const double rMax = std::max(1e-3, rollRef(def, s.speed));
          const double axy = hypot2(acc.x, acc.y);
          formW += (clamp((dist - 20) / 30, 0, 1) * clamp((axy - 12) / 30, 0, 1) * clamp((std::fabs(acc.x) - 8) / 15, 0, 1) - formW) * std::min(1.0, dt * 5);
          const double w = formW;
          const double phi = clamp(acc.y >= 0 ? jsm::atan2(acc.x, acc.y) : jsm::atan2(-acc.x, -acc.y), -1.6, 1.6);
          double lb = ls.bank() - s.bank(); if (lb > kPi) lb -= kPi * 2; else if (lb < -kPi) lb += kPi * 2;
          const double phiB = clamp(phi, lb - 1.1, lb + 1.1);                // 跟隊長的坡度最多差約 63°
          double be = ls.bank() + clamp(acc.x * 0.012, -0.25, 0.25) - s.bank(); if (be > kPi) be -= kPi * 2; else if (be < -kPi) be += kPi * 2;
          be = be * (1 - w) + phiB * w;
          const double roll = (ls.rollRate / rMax) * (1 - w) + be * 3 - (s.rollRate - ls.rollRate * (1 - w)) * 0.25;
          // 油門：要的推力 = 阻力 + 爬升時的重力分量 + 要的前後加速度
          const double af = -acc.z;
          formThrI = clamp(formThrI + af * 0.6 * dt, -25, 25);
          const double vdy = s.vel.y / V;
          const double treq = dragAt(def, V, ac->pos().y) + (G * vdy + af) / longKOf(def) + formThrI, mil = milThrustAt(def, ac->pos().y);
          double thr = 0, brake = 0;
          if (formAB ? treq > mil * 0.92 : treq > mil * 1.08) { thr = 1; formAB = true; }
          else {
            formAB = false;
            if (treq >= mil * 0.35) thr = clamp(((treq / mil) - 0.35) / 0.65 * 0.9, 0.06, 0.89);
            else if (treq > 0) thr = 0.06;
            else brake = clamp(-treq / (def.drag * (6 + 22 * jsPow(V / def.cruiseSpeed, 2))), 0.06, 1);
          }
          formDirect = FormDirect{ clamp(pitch, -1, 1), clamp(roll, -1, 1), clamp(wY / yMax, -1, 1), thr, brake, ld.input.highG && pitch > 0.5 };
        } else formThrI *= jsm::exp(-dt);
        note = "FORM";
      }
    }
  } else if (demo && ((mode == "ingress") || (mode == "engage" && !t))) {
    demoCruise(aim); calm = goalSpeed <= 0; if (!calm) wantSpeed = goalSpeed;
    if (mode == "ingress" && sim->s2 && sim->s2->stage == "boss") wantSpeed = chaseStingraySpeed(corner);
  } else if (mode == "ingress") {
    // 沒有目標：朝敵機或戰場中心巡航
    const auto hs = sim->hostilesOf(*ac);
    if (!hs.empty()) aim.subVectors(hs[0]->pos(), ac->pos()).normalize();
    else aim.set(-ac->pos().x, 0, -ac->pos().z).normalize();
    wantSpeed = def.cruiseSpeed * 1.15;
  } else if (demo && mode == "engage" && s2Dodge(aim)) {
    wantSpeed = def.maxSpeed; highG = true;
  } else if (demo && mode == "engage" && ac->isPlayer && sim->s2 && sim->s2->stage == "boss" && sim->s2->cloaked) {
    demoCruise(aim); wantSpeed = chaseStingraySpeed(corner);
    if (!t->bossPart && ws0.inEnvelope(*t)) { const double range = t->pos().distanceTo(ac->pos()), angle = v0.subVectors(t->pos(), ac->pos()).angleTo(s.fwd); fireControl(dt, *t, range, angle); }
  } else if (demo && mode == "engage" && t->bossPart) {
    const SpeedCmd c = demoBoss(dt, *t, corner, aim); wantSpeed = c.speed; highG = c.highG;
  } else if (demo && mode == "engage") {
    const SpeedCmd c = t->ground ? demoGround(dt, *t, corner, aim) : demoEngage(dt, *t, corner, aim); wantSpeed = c.speed; highG = c.highG; hardBrake = c.brake;
    if (psmTimer > 0 && !t->ground) { psm = psmTimer > 1.0; highG = true; note = "PSM SNAP"; }
  } else if (mode == "engage") {
    if (t) {
      rel.subVectors(t->pos(), ac->pos());
      const double dist = rel.length();
      const double closure = v0.subVectors(s.vel, t->vel()).dot(rel) / std::max(dist, 1.0);
      // 追擊點：近距離用機砲提前量，遠距離用部分前置追擊
      if (dist < 1500) gunLeadPoint(*ac, *t, lead);
      else lead.copy(t->vel()).multiplyScalar(clamp(dist / 900, 0, 3) * 0.35).add(t->pos());
      aim.subVectors(lead, ac->pos()).addScaledVector(noise, dist * skill.aimError).normalize();
      const double off = jsm::acos(clamp(aim.dot(s.fwd), -1, 1));
      // 速度／能量管理
      const double pref = corner * style.speedBias;
      if (dist > 3200) wantSpeed = def.maxSpeed;
      else if (off > 0.45) wantSpeed = pref * (0.9 + 0.2 * (1 - skill.energy));
      else wantSpeed = std::max(pref, t->state.speed + clamp((dist - 500) * 0.15, -60, 140));
      if (dist < 550 && closure > 45) hardBrake = true;        // 避免衝過頭
      // 高度：上限 = 交戰高度 + 10,800 ft（16,000～26,000 ft）。超過、而且對手不在更高的地方，把追擊點往下帶
      { const double altFt = ac->pos().y / 0.3048, tAltFt = t->pos().y / 0.3048;
        const double capFt = clamp(sim->roster.settings.altitude / 0.3048 + 10800, 16000, 26000);
        if (altFt > capFt && tAltFt < altFt + 1500) aim.setY(aim.y - clamp((altFt - capFt) / 6000, 0, 1) * 0.4).normalize(); }
      highG = wantHighG && off > 0.55 && s.speed > corner * 0.8;
      if (psmTimer > 0) { highG = true; psm = psmTimer > 1.35; aim.copy(s.up).multiplyScalar(0.9).add(s.fwd).normalize(); note = "PSM"; }
      if (dist < 200) aim.crossVectors(rel, UP()).normalize().multiplyScalar(evadeSide).addScaledVector(UP(), 0.35).normalize();      // 太近：側向脫離避免相撞
      // Tyrant 援護：前幾秒先切進隊員與追擊者之間，之後正常追擊並開火
      if (assist && sim->time < assist->until && assist->member->active() && assist->foe->active() && assist->until - sim->time > 11) {
        lead.copy(assist->member->pos()).add(assist->foe->pos()).multiplyScalar(0.5);
        if (lead.distanceTo(ac->pos()) > 350) { aim.subVectors(lead, ac->pos()).normalize(); wantSpeed = def.maxSpeed; note = "ASSIST"; }
      } else if (assist && (sim->time >= assist->until || !assist->foe->active())) assist.reset();
      engageTimer += dt;
      fireControl(dt, *t, dist, off);
    }
  } else if (mode == "extend") {
    aim.copy(extendDir);
    wantSpeed = def.maxSpeed;
    const double d = t ? t->pos().distanceTo(ac->pos()) : 1e9;
    if (stateTimer > extendTime || (stateTimer > 2.5 && d > 4500)) { setState(t ? "engage" : isWingman ? "formation" : "ingress"); engageTimer = 0; }
  } else if (mode == "evade") {
    const Missile* m = threat;
    if (!m || !m->alive || m->target != ac) setState(t ? "engage" : isWingman ? "formation" : "ingress");
    else {
      rel.subVectors(m->pos, ac->pos());
      const double dist = rel.length(), closing = -v0.copy(m->dir).multiplyScalar(m->speed).sub(s.vel).dot(rel) / std::max(1.0, dist);
      const double tti = demo ? pilotMissileTime(*m, dist, closing) : dist / std::max(150.0, m->speed);
      rel.multiplyScalar(1 / std::max(dist, 1.0));
      const double mk = mastery, agl = ac->pos().y - terrainHeight(ac->pos().x, ac->pos().z);
      // 閃飛彈：(a) 飛彈還追不上的距離就轉身全速逃離；(b) 追得上時把它放到側面，逼它一直轉向耗掉速度；(c) 在最有效的距離放熱焰彈
      auto it = evadePlan.find(m->id);
      if (it == evadePlan.end()) it = evadePlan.emplace(m->id, !demo && mk > 0 && mathRandom() < 0.3 + 0.7 * mk && canOutrun(*m, dist) ? "cold" : "beam").first;
      if (demo) { const SpeedCmd c = demoEvade(dt, *m, t, rel, tti, agl, corner, aim); wantSpeed = c.speed; highG = c.highG; }
      else if (it->second == "cold" && tti > 1.3) {
        // (a) 背對飛彈、後燃器全開、稍微往下（用高度換速度）
        aim.copy(rel).negate(); aim.y = clamp(aim.y, -0.3, 0.15) + (agl > 1500 ? -0.12 : 0.15);
        aim.normalize(); wantSpeed = def.maxSpeed; highG = false; note = "DRAG";
      } else {
        // (b) 讓飛彈保持在側方（beam）
        aim.copy(s.fwd);
        aim.addScaledVector(rel, -aim.dot(rel));
        if (aim.lengthSq() < 0.05) aim.crossVectors(rel, UP()).multiplyScalar(evadeSide);
        aim.normalize();
        aim.y += agl > 2500 ? -0.25 : 0.3;
        // 最後階段急轉，橫越飛彈的航線；技巧好的人轉向飛彈那一側並拉滿 High-G
        const double breakAt = (1.0 + 1.6 * skill.evadeSkill) * (1 - mk) + 1.6 * mk;
        if (tti < breakAt) {
          if (mk > 0 && !evadeCommitted) {
            evadeCommitted = true;
            v0.crossVectors(s.fwd, UP()).normalize();
            const double sg = jsSign(rel.dot(v0)), into = sg != 0 ? sg : evadeSide;
            if (mathRandom() < 0.55 + 0.45 * mk) evadeSide = into;
          }
          aim.crossVectors(rel, UP()).normalize().multiplyScalar(evadeSide);
          aim.y += agl > 1800 ? -0.45 : 0.5;
          highG = s.speed > corner * (0.75 - 0.25 * mk) && (skill.evadeSkill > 0.6 || mk > 0.3);
        } else evadeCommitted = false;
        aim.normalize();
        wantSpeed = def.maxSpeed;
        note = mk > 0 ? "BEAM" : "";
      }
      // (c) 熱焰彈：技巧差的人憑感覺（剩 2.6 秒內）；技巧好的人等到飛彈進到約 1,100 公尺才放
      const bool flareNow = demo ? tti < 1.65 && dist < 1550 && ac->flares > 0 && ac->flareCooldown <= 0 : mk > 0 ? dist < 2000 - 900 * mk && dist > 260 : tti < 2.6 && dist < 1700;
      if (flareNow && !flareDecided.count(m->id)) {
        flareDecided.insert(m->id);
        if (demo || mathRandom() < std::min(0.98, skill.flareSkill + 0.25 * mk)) ac->cmdFlare = true;
      }
    }
  }

  // ---------------- 第二關 UAV：剛放出來先直飛、護衛 Stingray ----------------
  if (launchDeparture && sim->time >= launchDeparture->until) launchDeparture.reset();
  if (launchDeparture && state != "evade" && state != "recover") {
    aim.copy(launchDeparture->direction);
    wantSpeed = def.maxSpeed;
    highG = psm = hardBrake = false;
    ac->cmdGun = ac->cmdFire = false;
    note = "UAV DEPARTURE";
  } else if (guard && state != "evade") {
    const double dg = guard->distanceTo(ac->pos());
    aim.subVectors(*guard, ac->pos()).normalize();
    wantSpeed = dg > 700 ? def.maxSpeed : clamp(def.cruiseSpeed * 0.8, def.minControllableSpeed * 1.4, def.maxSpeed);
    highG = dg < 900; psm = false; hardBrake = false;
    note = "GUARD";
    ac->cmdGun = false; ac->cmdFire = false;
  }
  // ---------------- 掩護玩家：有飛彈追玩家時，切到飛彈與玩家之間並放熱焰彈 ----------------
  ac->coverFor = nullptr;
  if (isWingman && order() == "cover" && state != "evade" && sim->player->alive) {
    Aircraft& pl = *sim->player; const Missile* m = nullptr; double tti = 1e9;
    for (const Missile* x : pl.incoming) { const double tt = x->pos.distanceTo(pl.pos()) / std::max(150.0, x->speed); if (tt < tti) { tti = tt; m = x; } }
    const double dPl = pl.pos().distanceTo(ac->pos());
    if (m && tti < 7 && dPl < 3500) {
      rel.subVectors(m->pos, pl.pos()).normalize();      // 擋在飛彈來的方向上、離玩家約 200 公尺的位置
      lead.copy(pl.pos()).addScaledVector(rel, 200).addScaledVector(pl.vel(), 0.8);
      aim.subVectors(lead, ac->pos()).normalize(); wantSpeed = def.maxSpeed; highG = false; psm = false; hardBrake = false;
      note = "COVER";
      ac->coverFor = &pl;
      if (dPl < 2500 && tti < 3.5 && !flareDecided.count(m->id)) { flareDecided.insert(m->id); ac->cmdFlare = true; }
    }
  }
  // ---------------- 安全覆寫：地形 > 失速 > 升限 > 邊界 ----------------
  const Vector3& p = ac->pos(); const Vector3& v = s.vel;
  stage2Override(corner, aim, wantSpeed, highG, psm, hardBrake, calm);
  // 自動飛行的雷射：機鼻對著目標，速度配合剩下的照射時間；照射中閃飛彈也繼續照
  WeaponSystem& ws = *ac->weapons; const bool laserNow = demo && ws.current()->def->kind == "laser"; Aircraft* lt = ws.laser.on ? laserTarget : ac->target; Vector3 laserDir;
  const bool laserAiming = laserNow && lt && lt->active() && !psm && (ws.laser.on ? state == "engage" || state == "evade" : state == "engage" && note.find("BREAK") == std::string::npos && note.compare(0, 4, "BEAM") != 0) && !returningToResupply && note != "HULL AVOID" && note != "S2 CLOAK INTERCEPT" && lt->pos().distanceTo(p) < ws.lockRange();
  if (laserAiming) {
    Vector3 o, r; laserOrigin(*ac, r); o.subVectors(lt->pos(), r);
    const double distance = o.length(); r.subVectors(lt->vel(), v);
    const double closing = -r.dot(o) / std::max(1.0, distance);
    r.addScaledVector(o, closing / std::max(1.0, distance));
    laserDir.copy(o.addScaledVector(r, 0.13)).normalize(); aim.copy(laserDir);
    const double remaining = ws.current()->def->burnTime - (ws.laser.on ? ws.laser.t : 0), safe = std::max(0.0, distance - (lt->bossPart ? 1450 : 650)) / std::max(1.0, remaining);
    wantSpeed = clamp(s.speed + safe - closing, def.minControllableSpeed * 1.35, def.maxSpeed);
    hardBrake = closing > safe + 45; highG = false;
  } else if (laserNow && !ws.laser.on) ac->cmdFire = false;
  const double ground = terrainHeight(p.x, p.z);
  const double c1 = p.y + v.y * 2.2 - terrainHeight(p.x + v.x * 2.2, p.z + v.z * 2.2);
  const double c2 = p.y + v.y * 5 - terrainHeight(p.x + v.x * 5, p.z + v.z * 5);
  const double clearance = std::min({ p.y - ground, c1, c2 });
  const double bandM = (def.ceilingFt - COMMON().altBandFt) * 0.3048;
  // 照真飛機的轉法，拉平要的高度多很多：俯衝時照速度和下降率提早拉，前面 9 秒內有山也提早爬（網頁版的轉法時 need＝0）
  double need = pullOutHeight(def, s.speed, std::max(0.0, -v.y)); const bool real = need > 0 || azr::RealTurn();
  if (real) { need += std::max(0.0, -v.y) * (1.5 + std::fabs(s.bank()) / rollRef(def, s.speed)) + 200; for (double T : { 7.0, 9.0 }) { const double c = p.y + std::max(0.0, v.y) * T - terrainHeight(p.x + v.x * T, p.z + v.z * T); if (c < 120) need = std::max(need, p.y - ground + 1); } }
  const bool tooLow = real && std::min(p.y - ground, c1 + std::max(0.0, -v.y) * 2.2) < need;
  if (clearance < 420 + std::max(0.0, -v.y) * 1.5 || tooLow) {
    aim.copy(s.fwd).setY(0).normalize().multiplyScalar(0.7).addScaledVector(UP(), clearance < 150 ? 1.6 : 1.0).normalize();
    wantSpeed = def.maxSpeed; highG = (clearance < 160 || tooLow) && s.speed > corner * (real ? 0.7 : 1); psm = false; hardBrake = false;
    if (real && v.y < -40 && s.speed > corner * 0.8) { wantSpeed = corner * 0.75; hardBrake = true; highG = false; }      // 太快會拉不起來：先收油門、開減速板，慢到最會轉的速度（這時不能按急轉，急轉會開後燃器）
    note = "PULL UP";
  } else if (!s.stalled && p.y > bandM - 300 - std::max(0.0, v.y) * 3) {      // 快到強制失速高度：不再往上追，壓低機頭
    aim.setY(std::min(aim.y, p.y > bandM ? -0.25 : -0.05)).normalize();
    note = "CEILING";
  } else if (s.stalled || s.speed < def.minControllableSpeed * 1.2) {
    if (!s.stalled) aim.setY(std::min(aim.y, 0.05)).normalize();
    else aim.copy(v).normalize().setY(clearance > 900 ? -0.3 : 0).normalize();
    wantSpeed = def.maxSpeed; highG = false; psm = false; hardBrake = false;
    note = "STALL";
  } else if (p.y > 10500 && aim.y > -0.05) aim.setY(-0.1).normalize();
  const double rr = std::max(std::fabs(p.x), std::fabs(p.z));      // 方形戰場
  if (!returningToResupply && rr > ARENA_RADIUS * (demo ? 0.95 : 0.86) && (!t || state != "engage" || t->pos().distanceTo(p) > 2500 || rr > ARENA_RADIUS) && !(state == "formation" && sim->player->alive && rr < ARENA_RADIUS * 1.05)) {
    aim.set(-p.x, 0, -p.z).normalize().setY(clamp((sim->roster.settings.altitude - p.y) / 4000, -0.3, 0.3)).normalize();
    note = "返回戰場";
  }
  // 避免與其他飛機相撞：雙方用同一條規則（ID 小的往連線右上方、ID 大的往左下方）決定閃避方向
  if (!storyScripted()) for (const Aircraft* o : sim->aircraft) {      // 劇情的接近／分析段落不閃其他飛機
    if (o == ac || !o->active()) continue;
    const double d2 = o->pos().distanceToSquared(p);
    if (d2 > 2600.0 * 2600) continue;
    if (demo) {      // 自動飛行：只在真的會撞上時才閃（3 秒內最接近時小於 120 m）
      if (o->faction == ac->faction && o->ai && o->ai->state == "formation") continue;
      v0.subVectors(o->pos(), p); v2.subVectors(o->vel(), v);
      if (v2.lengthSq() < 15.0 * 15) continue;
      const double tc = clamp(-v0.dot(v2) / std::max(1.0, v2.lengthSq()), 0, 3), miss = lead.copy(v0).addScaledVector(v2, tc).length();
      if (miss < 120 && (tc > 0 || v0.length() < 120)) {
        const double w = 2.5 * (1 - miss / 120), sign = ac->id < o->id ? 1 : -1;
        lead.copy(v0).normalize(); v2.crossVectors(lead, UP()); if (v2.lengthSq() < 0.01) v2.set(1, 0, 0);
        aim.addScaledVector(v2.normalize(), sign * w).addScaledVector(UP(), (clearance < 700 ? 1 : sign) * 0.5 * w).normalize();
      }
      continue;
    }
    // 我方僚機不要撞上或穿過玩家的機體：預測 4 秒內的最接近距離，太近就提早拉開
    if (o->isPlayer && ac->faction == "ally") {
      v0.subVectors(o->pos(), p); v2.subVectors(o->vel(), v);
      const double vv = std::max(1.0, v2.lengthSq()), tc = clamp(-v0.dot(v2) / vv, 0, 4);
      lead.copy(v0).addScaledVector(v2, tc);
      const double miss = lead.length(), R = state == "formation" ? 70 : 140, dNow = v0.length();
      if (miss < R && (tc > 0.05 || dNow < R)) {
        const double w = 3.4 * (1 - miss / R);
        if (miss > 1) lead.multiplyScalar(-1 / miss); else lead.crossVectors(v2.lengthSq() > 1 ? v2 : s.fwd, UP()).normalize();
        const double vert = o->pos().y > p.y ? -1 : 1;
        aim.addScaledVector(lead, w).addScaledVector(UP(), (clearance < 700 ? 1 : vert) * 0.7 * w).normalize();
        if (note == "FORM") note = "AVOID";
      }
      continue;
    }
    v0.subVectors(p, o->pos()); const double d = std::sqrt(d2);
    const double closing = std::max(0.0, -v2.subVectors(v, o->vel()).dot(v0) / std::max(d, 1.0));
    const double ar = state == "formation" ? 36 : 340 + closing * 2.8;
    if (d < ar) {
      const double w = 3.2 * (1 - d / ar), sign = ac->id < o->id ? 1 : -1;
      lead.copy(v0).multiplyScalar(-sign / std::max(d, 1.0));          // ID 小 → ID 大 的連線方向（雙方算出來相同）
      v2.crossVectors(lead, UP());
      if (v2.lengthSq() < 0.01) v2.set(1, 0, 0);
      v2.normalize();
      aim.addScaledVector(v2, sign * w).addScaledVector(UP(), (clearance < 700 ? 1 : sign) * 0.6 * w).addScaledVector(v0, (0.5 * w) / std::max(d, 1.0)).normalize();
      if (note == "FORM") note = "AVOID";
    }
  }

  // ---------------- 轉為操縱輸入 ----------------
  // 雷射照射中，機鼻一直對著目標；拉起避地、閃飛彈、編隊時不覆寫
  if (!demo && ac->weapons->laser.on && ac->target && ac->target->active() && note != "PULL UP" && note != "FORM" && state != "evade") aim.subVectors(ac->target->pos(), ac->pos()).normalize();
  if (laserAiming && aim.dot(laserDir) < 0.9999 && !ws.laser.on) ac->cmdFire = false;
  if (calm && (note.empty() || note == "CRUISE" || note == "返回戰場")) calmSteer(aim);
  else if (demo || isWingman) demoSteer(aim, highG, dt);      // 僚機和自動飛行用連續式操縱（平穩、不左右擺）
  else steer(aim, highG);
  if (demo && note != "PULL UP" && note != "CEILING" && note != "STALL") {
    if (gunTrack && gunTrack->active() && !ws.laser.on && state == "engage" && note != "AVOID") gunSteer(*gunTrack);
    if (laserAiming && ws.laser.on) laserSteer(*lt);
  }
  if (demo && state == "evade" && note == "BEAM" && !ws.laser.on) {      // 閃飛彈時不翻過去、不倒飛
    inp.pitch = clamp(inp.pitch, -0.3, 0.55);
    const double b = s.bank(), over = std::fabs(b) - 80 * DEG;
    if (over > 0) inp.roll = clamp(-jsSign(b) * std::min(1.0, over / (25 * DEG)) - 0.3 * s.rollRate / std::max(1e-3, rollRef(def, s.speed)), -1, 1);
    else if (std::fabs(b) > 65 * DEG && jsSign(inp.roll) == jsSign(b)) inp.roll *= 1 - (std::fabs(b) - 65 * DEG) / (15 * DEG);
    sP = inp.pitch; sR = inp.roll;
  }
  std::optional<FormDirect> fd; if (note == "FORM") fd = formDirect;      // 緊密編隊：直接用編隊控制的輸入
  if (fd) { inp.pitch = fd->pitch; inp.roll = fd->roll; inp.yaw = fd->yaw; }
  // 僚機和自動飛行的 High-G 至少維持 1.2 秒、關掉後 1 秒內不再開
  if ((demo || isWingman) && !psm && note != "PULL UP") {
    hgHold += dt;
    if (highG != hgLast && hgHold > (hgLast ? 1.2 : 1.0)) { hgLast = highG; hgHold = 0; }
    highG = hgLast;
  }
  inp.highG = fd ? fd->hg : highG; inp.psm = psm; inp.autoLevel = false;
  if (inp.pitch > 0 && note != "PULL UP" && !fd) inp.pitch *= skill.stick;     // 技術越低，拉桿越保守
  if (psm || psmTimer > 0) { inp.pitch = 1; inp.roll = 0; }
  // 油門：後燃器有遲滯——點燃後至少維持 1.5 秒、速度差小於 8 m/s 才收；收掉後要差 30 m/s 以上才再點
  inp.throttle = 0; inp.brake = 0;
  const double err = wantSpeed - s.speed;
  const bool abWant = highG || (abOn ? err > 8 || stateTimerAB < 1.5 : err > 30);
  if (abWant != abOn) { abOn = abWant; stateTimerAB = 0; } else stateTimerAB += dt;
  if (fd) { inp.throttle = fd->thr; inp.brake = fd->brake; abOn = fd->thr >= 0.9; }
  else if ((demo || isWingman) && !hardBrake && !highG) {
    // 僚機和自動飛行的油門是連續的：想要的速度先平滑，油門每秒最多變化 0.7
    dSpeed += (wantSpeed - dSpeed) * std::min(1.0, dt * 0.9);
    const double e2 = dSpeed - s.speed;
    const double want = clamp(0.5 + e2 / 30, 0, 1);
    dThr += clamp(want - dThr, -0.7 * dt, 0.7 * dt);
    if (abOn) { if (dThr < 0.8) abOn = false; } else if (dThr > 0.97) abOn = true;
    inp.throttle = abOn ? 1 : std::min(dThr, 0.89);
    if (dBrk) { if (e2 > -25) dBrk = false; } else if (e2 < -60) dBrk = true;      // 減速板也有遲滯
    if (dBrk) { inp.brake = 0.6; inp.throttle = 0; dThr = std::min(dThr, 0.3); abOn = false; }
  }
  else if (highG) { inp.throttle = 1; inp.brake = 1; if (demo || isWingman) { dThr = 1; dSpeed = s.speed; abOn = true; } }
  else if (hardBrake) { inp.brake = 1; abOn = false; }
  else if (abOn) inp.throttle = 1;
  else if (err > 3) inp.throttle = clamp(0.3 + err / 45, 0.3, 0.89);
  else if (err < -12) inp.brake = clamp(-err / 50, 0.15, 1);
  else inp.throttle = 0.35;
  if (!demo) return;
  // 自動飛行的第二發（齊射）：隔一下再補，補之前重新看打不打得中
  if (note.compare(0, 5, "BEAM ") == 0 || note == "HULL AVOID" || note == "PULL UP" || note == "STALL" || returningToResupply) { ac->cmdFire = ac->cmdGun = false; salvoAt = -1; salvoTarget = nullptr; }
  else if (state == "evade") { salvoAt = -1; salvoTarget = nullptr; }
  if (salvoAt > 0 && sim->time >= salvoAt) {
    Aircraft* tt = salvoTarget; salvoAt = -1; salvoTarget = nullptr;
    v0.subVectors(tt->pos(), p); const double R = v0.length(); v0.normalize();
    if (tt->active() && tt == ac->target && ws.hasLock(tt) && ws.readyRails() > 0 && demoShotOk(R, jsm::acos(clamp(v0.dot(tt->state.fwd), -1, 1)))) { ac->cmdFire = true; lastLaunch = sim->time; }
  }
}

/** 連續控制（僚機用）：角速度指令正比於角度誤差。偏差小：俯仰、偏航對準；偏差大：滾轉到升力面再拉 */
void AIController::demoSteer(const Vector3& aim, bool hard, double dt) {
  const FlightState& s = ac->state; ControlInput& inp = ac->input; const AircraftDefinition& def = *ac->def;
  Quaternion qi; qi.copy(s.quat).invert();
  Vector3 l; l.copy(aim).applyQuaternion(qi);         // x 右、y 上、-z 前
  const double off = jsm::acos(clamp(-l.z, -1, 1));
  const double pMax = std::max(1e-3, turnRef(def, s.speed)), rMax = std::max(1e-3, rollRef(def, s.speed)), yMax = std::max(1e-3, def.yawRate * DEG);
  const double angY = jsm::atan2(l.y, -l.z), angX = jsm::atan2(l.x, -l.z);
  const double fineNow = 1 - smooth01((off - 0.2) / 0.25);
  sFine += (fineNow - sFine) * std::min(1.0, dt / 0.35);
  const double fine = sFine;
  // 精細瞄準：角速度 = 3 × 角度誤差，減去目前的角速度（阻尼）；左右偏差主要靠小坡度轉過去
  const double pFine = clamp((3 * angY - 0.55 * s.pitchRate) / pMax, -1, 1), yFine = clamp((1.1 * angX - 0.6 * s.yawRate) / yMax, -1, 1);
  const double lvl = (1 - smooth01((off - 0.03) / 0.05)) * (1 - smooth01((std::fabs(s.pitchRate) - 0.04) / 0.06));
  const double rFine = clamp((3.2 * angX - 1.3 * lvl * s.bank() - 0.35 * s.rollRate) / rMax, -1, 1);
  // 大角度：滾轉到升力面，再拉
  const double rollErr = jsm::atan2(l.x, l.y);
  const double rBig = clamp((4.0 * rollErr - 0.6 * s.rollRate) / rMax, -1, 1);
  const double inPlane = jsm::cos(clamp(rollErr, -kPi / 2, kPi / 2));      // 目標在升力面上 = 1
  const double pBig = jsPow(std::max(0.0, inPlane), 2) * clamp((off * (hard ? 4 : 2.6)) / (pMax * 0.6), 0, 1);
  inp.roll = rFine * fine + rBig * (1 - fine);
  inp.pitch = pFine * fine + pBig * (1 - fine);
  inp.yaw = yFine * fine + clamp(l.x * 1.5, -1, 1) * 0.3 * (1 - fine);
  const double k = std::min(1.0, dt / (demo && !sim->freeFlight ? 0.027 : 0.06));      // 輸入再做一點平滑
  sP += (inp.pitch - sP) * k; sR += (inp.roll - sR) * k; sY += (inp.yaw - sY) * k;
  inp.pitch = sP; inp.roll = sR; inp.yaw = sY;
}

/** 把「想去的方向」轉為俯仰／滾轉／偏航輸入：先滾轉讓目標進入升力面，再拉桿 */
void AIController::steer(const Vector3& aim, bool hard) {
  const FlightState& s = ac->state; ControlInput& inp = ac->input;
  Quaternion qi; qi.copy(s.quat).invert();
  Vector3 l; l.copy(aim).applyQuaternion(qi);         // x 右、y 上、-z 前
  const double off = jsm::acos(clamp(-l.z, -1, 1));
  if (off < 0.14) {
    inp.pitch = clamp(l.y * 9, -1, 1);
    inp.yaw = clamp(l.x * 9, -1, 1);
    // 小角度時順便把機翼帶回水平附近；編隊中則是對齊隊長的坡度
    inp.roll = formBank ? clamp(l.x * 2 - (s.bank() - *formBank) * 1.4 - s.rollRate * 0.2, -1, 1) : clamp(l.x * 3 - s.bank() * 0.4 - s.rollRate * 0.15, -1, 1);
  } else if (off < 0.4 && l.y < 0 && std::fabs(l.x) < 0.25) {
    inp.pitch = clamp(l.y * 5, -1, 1);
    inp.yaw = clamp(l.x * 5, -1, 1);
    inp.roll = clamp(-s.bank() * 0.8, -1, 1);
  } else {
    const double rollErr = jsm::atan2(l.x, l.y);
    inp.roll = clamp(rollErr * 3.2 - s.rollRate * 0.22, -1, 1);
    const double a = std::fabs(rollErr);
    const double pull = a < 0.5 ? 1 : a < 1.2 ? 0.45 : 0.08;
    inp.pitch = pull * clamp(off * (hard ? 6 : 3.5), 0, 1);
    inp.yaw = clamp(l.x * 2, -1, 1) * 0.5;
  }
}

/** 射控：遵守鎖定、彈量、冷卻；有反應延遲與開火間隔 */
void AIController::fireControl(double dt, Aircraft& t, double dist, double off) {
  if (ram) return;      // 自毀衝撞中不開火
  WeaponSystem& ws = *ac->weapons;
  const bool locked = ws.hasLock();
  const std::string& kind = ws.current()->def->kind;
  if (kind == "rail" || kind == "laser") {
    // 電磁砲與雷射不需要等鎖定：機鼻對準（電磁砲 4°、雷射 2.6°）、在射程內就開火
    const bool laser = kind == "laser";
    const double rmax = demo && (laser || t.bossPart) ? ws.lockRange() * 0.95 : laser ? 3600 : 4500;
    bool aligned = off < (laser ? 0.045 : 0.07) && (!laser || t.ground || losRate(t) < 0.15);
    if (demo && laser) {      // 自動飛行：光束真的會落在目標上、照完之前不會衝太近，才開
      aligned = false;
      if (!ws.laser.on && ws.readyRails() > 0 && dist < rmax && off < 0.12) {
        Vector3 o, r; laserOrigin(*ac, r); o.subVectors(t.pos(), r);
        const WeaponDefinition& wd = *ws.current()->def; const double along = o.dot(ac->state.fwd), radius = laserHitRadius(*ac, t, wd, along) * 0.65;
        const double closing = r.subVectors(ac->state.vel, t.vel()).dot(ac->state.fwd), mn = t.bossPart ? 1450 : t.ground ? 650 : 1400;
        aligned = along > mn && o.lengthSq() - along * along < radius * radius && along - std::max(0.0, closing - 45) * wd.burnTime > mn && (t.ground || losRate(t) < 0.12);
      }
    }
    if (!ws.laser.on && ws.readyRails() > 0 && aligned && dist < rmax && dist > 300 && sim->time - lastLaunch > (demo ? 0.32 : 1.5)) {
      if (demo && laser) laserTarget = &t;
      ac->cmdFire = true; lastLaunch = sim->time; fireDelay = -1;
    }
  } else if (locked && ws.readyRails() > 0) {
    if (fireDelay < 0) fireDelay = demo ? rand(0.035, 0.085) : rand(skill.missileDelay[0], skill.missileDelay[1]) * (1.35 - style.aggression * 0.6);
    else {
      fireDelay -= dt;
      // 玩家下過「集中攻擊」或「掩護」：僚機開火間隔縮短四成；Tyrant 援護時幾乎一鎖定就打
      const double ord = isWingman && sim->wingOrdered() && (*sim->wingOrder == "attack" || *sim->wingOrder == "cover") ? 0.6 : 1;
      const double interval = demo ? 0.32 : (assist ? 2.5 : skill.missileInterval * (1.4 - style.aggression * 0.6)) * ord * (isWingman ? 1 : sim->diff.fireIntervalMul);
      if (assist) fireDelay = std::min(fireDelay, 0.3);
      const bool capOk = !t.isPlayer || sim->missilesOn(t) < sim->missileCapOnPlayer;
      if (fireDelay <= 0 && sim->time - lastLaunch > interval && capOk) {
        ac->cmdFire = true; lastLaunch = sim->time; fireDelay = -1; engageTimer = 0;
        if (style.extendAfterAttack && dist < 2600 && mathRandom() < 0.6) engageTimer = style.patience - 1.2;
      }
    }
  } else fireDelay = -1;
  // 機砲：在射程內且提前量解在準星附近才開火
  const BossPart* bp = demo && t.bossPart ? static_cast<const BossPart*>(&t) : nullptr;
  const bool partGun = bp && !bp->isHull() && bp->part != "core" && partGunSafe(t);      // Stingray 的部件：附近的 CIWS 都在冷卻才靠近用機砲
  if (demo && !t.ground && (!t.bossPart || partGun) && dist < (partGun ? 1300 : 1150) && (ws.gunAmmo > 0 || ws.infiniteGun)) {
    Vector3 lead, v; gunSolution(*ac, t, lead); v.subVectors(lead, ac->pos()).normalize();
    if (jsm::acos(clamp(v.dot(ac->state.fwd), -1, 1)) < t.radius() / std::max(dist, 1.0) * 1.6 + 0.009) { ac->cmdGun = true; engageTimer = std::max(0.0, engageTimer - dt * 2); note = partGun ? "GUN PART" : "GUN"; }
    return;
  }
  const double gunRange = GUN().range * (0.35 + 0.35 * skill.gunSkill) * clamp(0.5 + 0.5 * grp().aggression, 0.4, 1.3);
  if (dist < gunRange && ws.gunAmmo > 0) {
    Vector3 lead, v;
    gunLeadPoint(*ac, t, lead);
    v.subVectors(lead, ac->pos()).normalize();
    const double a = jsm::acos(clamp(v.dot(ac->state.fwd), -1, 1));
    const double tol = t.radius() / std::max(dist, 1.0) + 0.012 + 0.03 * (1 - skill.gunSkill);
    // AI 用點放：打一小段就停一下
    gunRest = std::max(0.0, gunRest - dt);
    if (a < tol && gunRest <= 0) {
      ac->cmdGun = true; gunBurst += dt; engageTimer = std::max(0.0, engageTimer - dt * 2);
      if (gunBurst > 0.3 + 0.5 * skill.gunSkill) { gunBurst = 0; gunRest = 1.7 - skill.gunSkill; }
    } else if (a >= tol) gunBurst = 0;
  }
}

} // namespace sim
} // namespace azr
