// src/game/D03Mission.ts 的實作（次序、亂數照網頁版；標【提案】的數值見網頁版註解）
#include "AzrHastur.h"
#include "AzrAIController.h"
#include "AzrJsSort.h"
#include "AzrM3Geo.h"
#include "AzrSim.h"
#include "AzrTerrain.h"

namespace azr {
namespace sim {

namespace {
constexpr double MACH = 340;
double rnd(double a, double b) { return a + mathRandom() * (b - a); }
const Vector3& CENTER_V() { static const Vector3 v(M3_CENTER_X, M3_CENTER_Y, M3_CENTER_Z); return v; }
bool isIn(const std::vector<std::string>& v, const std::string& s) { return std::find(v.begin(), v.end(), s) != v.end(); }
} // namespace

const M3Params& M3() { static const M3Params p; return p; }
const std::vector<std::string>& M3_ABILITIES() { static const std::vector<std::string> v = { "hud", "radar", "gauge", "laser", "audio", "visual", "blind", "pulse", "voice" }; return v; }
AircraftDefinition HASTUR_DEF() {
  AircraftDefinition d = *AIRCRAFT("Su-47");
  d.ceilingFt = 32000;      // 網頁版在載入時就複製了 Su-47，還沒套調整檔（調整檔把 Su-47 改成 31,200）
  d.id = d.displayName = "UFO-NULL"; d.shortName = "???"; d.gltf = "uav"; d.scale = 2.1;
  d.collisionShape = {}; d.collisionShape.radius = 9; d.role = "超流體飛行器（超 AI、無人）";
  d.maxHP = M3().hasturHp; d.flareCount = 0; d.gunAmmo = 0; d.supportsPSM = false; d.psm.reset();
  d.standardMissiles.allowed = { "MSL" }; d.standardMissiles.count = 999; d.specialWeaponSlots = {};
  auto& a = d.visualEffectsAnchors; a.engines = { { -1.4, 0.2, 3.3 }, { 1.4, 0.2, 3.3 } }; a.wingtips = { { -4.4, 0.3, 0.6 }, { 4.4, 0.3, 0.6 } }; a.pylons.clear();
  return d;
}
CenterUnit::CenterUnit(int index) : GroundUnit("boss", "ally", index) {
  m3Center = true;
  AircraftDefinition d = *def; d.id = "M3:center"; d.displayName = "CONFERENCE CENTER"; d.shortName = "CENTER"; d.collisionShape = {}; d.collisionShape.radius = 95; d.maxHP = M3().centerHp;
  setOwnDef(d);
  callsign = "CONFERENCE CENTER"; maxHp = hp = M3().centerHp;
}

// ------------------------------------------------------------------ 小工具
double HasturDirector::now() const { return sim->time; }
bool HasturDirector::active(double until) const { return until > sim->time; }
bool HasturDirector::pulsing() const { return pulseUntil > sim->time; }
void HasturDirector::say(const std::vector<std::string>& ids, const Say& o) {
  SimEvent e = SimEvent::of("scene");
  for (auto& id : ids) e.ids.push_back("M3-" + id);
  e.pr = o.pr; e.force = true; e.keep = o.keep; e.cut = o.cut; e.clear = o.clear; e.glitch = o.glitch; e.delay = o.delay; e.jump = o.jump; e.okFn = o.ok; e.done = o.done;
  for (auto& n : o.names) e.names["M3-" + n.first] = n.second;
  sim->emit(std::move(e));
  static const std::vector<std::string> FAKE = { "R087", "R089", "R091", "R093", "R041", "R066" };
  for (auto& id : ids) log.push_back({ now(), "M3-" + id, isIn(FAKE, id) ? "HASTUR" : "AUTHENTIC" });
}
void HasturDirector::setMusic(int n) { if (music == n) return; music = n; SimEvent e = SimEvent::of("music"); e.cue = n; sim->emit(std::move(e)); }
void HasturDirector::objective(const char* en, const char* zh) { SimEvent e = SimEvent::of("objective"); e.en = en; e.zh = zh; sim->emit(std::move(e)); }

// ------------------------------------------------------------------ 建立
void HasturDirector::setup() {
  // 玩家與僚機：關渡上空、往西北飛向河口
  const double head = 300, hr = head * DEG, fx0 = jsm::sin(hr), fz = -jsm::cos(hr), rx = -fz, rz = fx0;
  static const double SL[4][3] = { { 0, 0, 0 }, { 55, -3, 35 }, { -55, -3, 35 }, { 110, -6, 70 } };
  for (Aircraft* a : sim->allies()) {
    const int i = a->isPlayer ? 0 : a->ai ? a->ai->index : 1; const double* s = SL[i >= 0 && i < 4 ? i : 1];
    a->state.pos.set(11500 + rx * s[0] - fx0 * s[2], 900 + s[1], 8200 + rz * s[0] - fz * s[2]);
    a->state.setHeading(head); a->state.speed = 230; a->state.vel.copy(a->state.fwd).multiplyScalar(230); a->prevVel.copy(a->state.vel);
  }
  // Hastur：西北方外海，先不出現在雷達上
  UnitLoadout lo = newEnemyUnit(); lo.slot = "hastur"; lo.callsign = "UNKNOWN"; lo.pilot = std::string(); lo.std = "MSL"; lo.sp1.reset(); lo.sp2.reset(); lo.aiStyle = "balanced"; lo.tgt = true;
  AircraftDefinition d = HASTUR_DEF();
  HasturAc* h = sim->make<HasturAc>(&d, "enemy", lo); h->setOwnDef(d);
  h->maxHp = h->hp = M3().hasturHp;
  h->plasma = true; h->cloakManual = true; h->stealth = true; h->noTerrain = true;      // 由導演負責避開地形（穿過隧道時不能被當成撞山）
  h->state.pos.set(-30000, 2600, -26000); h->state.setHeading(135); h->state.speed = M3().cruise; h->state.vel.copy(h->state.fwd).multiplyScalar(M3().cruise);
  h->spawned = false;
  sim->aircraft.push_back(h); hastur = h;
  ctl.mode = "goto"; ctl.p.set(-2500, 1500, -1500); ctl.spd = M3().cruise;
  // 會議中心與城市防衛
  CenterUnit* c = sim->make<CenterUnit>(900);
  centerGround = groundHeight(M3_CENTER_X, M3_CENTER_Z);
  c->state.pos.set(M3_CENTER_X, centerGround + 45, M3_CENTER_Z);      // 命中球心：建築中段
  center = c; sim->ground.push_back(c);
  for (Aircraft* a : sim->ground) {
    GroundUnit* g = a->asGround(); if (!g) continue;
    if (g->cityDef) city.push_back(g);
    else if (g != c && (g->kind == "aagun" || g->kind == "sam" || g->kind == "ship")) estuary.push_back(g);
  }
  for (auto* l : { &estuary, &city }) for (GroundUnit* g : *l) g->m3Home = g->callsign;
}

// ------------------------------------------------------------------ Sim 的回呼
double HasturDirector::damageMul(Aircraft& target, Aircraft* source, const std::string& cause) {
  if (&target == hastur) {
    if (phase == "down" || phase == "end") return 1;
    double k = target.plasmaOn() ? 1 - M3().plasmaResist : 1;
    if (source && source->faction == "ally" && !source->isPlayer) k *= M3().groundVsHastur;
    // 城市防衛前的損傷上限（超過的命中只有電漿閃光、不扣血）
    if (phase != "city") { const double low = target.maxHp * (1 - M3().preCityCap); if (target.hp <= low + 0.01) { SimEvent e = SimEvent::of("m3Shield"); e.pos = target.pos(); sim->emit(std::move(e)); return 0; } }
    return k;
  }
  if (&target == center) {
    if (phase != "city") return 0;
    double k = cause == "GUN" ? M3().centerGunMul : 1;
    if (source && source->ysTrueAlly && ys && center->hp <= ys->centerHp0 - center->maxHp * M3().ysCenterCap) k = 0;      // 每一輪 Yellow Sigh 的承傷上限
    return k;
  }
  return 1;
}
void HasturDirector::onDamage(Aircraft& target, Aircraft* source) {
  Aircraft& h = *hastur;
  if (&target == &h) {
    if (phase != "city" && phase != "down" && phase != "end") { const double low = h.maxHp * (1 - M3().preCityCap); if (h.hp < low) h.hp = low; }
    if (source && source->isPlayer && !sawHit && phase == "city") { sawHit = true; say({ "R061" }, pr(2)); }
    if (phase == "city" && hasturFrac() < 0.75 && once("r062")) say({ "R062" }, pr(1));
    if (phase == "city" && hasturFrac() < 0.08 && once("r100")) say({ "R100" }, pr(0.5));
    abilityStage = int(clamp(std::floor(dmgPct() / 10), 0, 9));
  }
  // 誤擊友軍（被 Yellow Sigh 控制、暫時被標成敵方的友軍單位）三次任務失敗
  if (source && source->isPlayer && &target != source && (target.ysTrueAlly || target.faction == "ally") && phase != "down" && phase != "end") friendlyHit(target);
  if (&target == center) {
    if (once("c1")) say({ "R059" }, pr(1));
    if (source && source->ysTrueAlly && ys) center->hp = std::max(center->hp, ys->centerHp0 - center->maxHp * M3().ysCenterCap);
    if (centerFrac() < 0.3 && once("c30")) say({ "R060" }, pr(0.5));
    if (center->hp < 0.5) center->hp = 0.5;      // 歸零由 update 判定
  }
}
void HasturDirector::onDestroyed(Aircraft& victim, Aircraft*) {
  if (&victim == hastur) hasturDown();
  if (!victim.m3Home.empty() && victim.faction == "enemy") victim.faction = "ally";
}
void HasturDirector::onResult(const std::string& r, const std::string& reason) {
  endYs(true);
  fx = Fx(); deaf = 1; deafMuffle = 0;
  if (r == "defeat" && reason.find("玩家") != std::string::npos) { Say o = pr(0); o.clear = true; say({ "R106", "R107" }, o); }
}
void HasturDirector::friendlyHit(Aircraft& target) {
  const auto it = ffLast.find(&target); const bool soon = it != ffLast.end() && now() - it->second < M3().ffGap;
  ffLast[&target] = now();
  if (soon || has("fail") || !sim->result.empty()) return;
  ffCount++; ffAt = now();
  Say o = pr(0); o.jump = o.cut = true;
  if (ffCount == 1) say({ "R119" }, o);
  else if (ffCount < M3().ffLimit) say({ "R120" }, o);
  else fail("R121", "誤擊友軍三次");
}
/** 任務失敗（台詞講完結束；保險 12 秒） */
void HasturDirector::fail(const char* line, const std::string& reason) {
  if (!once("fail")) return;
  endYs(true);
  failReason = reason;
  Say o = pr(0); o.clear = o.jump = true; o.done = [this, reason] { sim->endMission("defeat", reason); };
  say({ line }, o);
  t0["fail"] = now();
}
/** 聲音干擾的音量包絡：先完全無聲，再一段一段忽有忽無、越來越常有聲、越來越大聲，最後回到正常 */
void HasturDirector::stepDeaf(double dt) {
  const double end = fx.audio, total = M3().deafSilent + M3().deafRecover;
  if (end <= now()) { deaf = 1; deafMuffle = 0; return; }
  const double el = total - (end - now());
  if (el < M3().deafSilent) { deaf = 0; deafMuffle = 1; deafSeg = 0; return; }
  const double p = clamp((el - M3().deafSilent) / M3().deafRecover, 0, 1);
  deafSeg -= dt;
  if (deafSeg <= 0) {
    deafOn = !deafOn;
    if (deafOn) deafSeg = rnd(0.05, 0.14 + 0.55 * p);
    else { const double a = rnd(0.05, 0.08 + 0.5 * (1 - p)); deafSeg = a * (p < 0.3 && mathRandom() < 0.25 ? 3 : 1); }
    deafLv = clamp((0.25 + 0.75 * p) * rnd(0.6, 1.1), 0, 1);
  }
  deaf = p > 0.88 ? std::max(deafOn ? deafLv : 0, (p - 0.88) / 0.12) : deafOn ? deafLv : 0;
  deafMuffle = 1 - p;
}

// ------------------------------------------------------------------ 每一幀
void HasturDirector::update(double dt) {
  if (dt <= 0) return;
  Aircraft& h = *hastur;
  if (!sim->result.empty()) return;
  if (once("intro")) { setMusic(1); say({ "R001", "R002", "R003" }, pr(1)); objective("INVESTIGATE THE UNKNOWN CONTACT", "查明不明接觸"); t0["intro"] = now(); }
  if (ys) stepYs(dt);
  stepDeaf(dt);
  updateEvac(dt);
  if (phase == "contact") flowContact();
  else if (phase == "ys1") flowYs1();
  else if (phase == "chase") flowChase();
  else if (phase == "tunnel") flowTunnel(dt);
  else if (phase == "ambush") flowAmbush();
  else if (phase == "city") flowCity();
  else if (phase == "down") flowDown();
  if (h.active() && phase != "down" && phase != "end") { updatePlasma(dt); if (phase == "city") updateAbilities(); }
  barK = clamp(barK + (phase == "city" || phase == "down" ? dt / 1.6 : -dt), 0, 1);
  radioLoss = playerInTunnel ? 1 : std::max(0.0, radioLoss - dt * 0.8);
  if (phase == "city" && center->hp <= 0.5 && h.alive) fail("R105", "國際會議中心失守");
  if (has("fail") && now() - T0("fail") > 12) sim->endMission("defeat", failReason);
}
void HasturDirector::afterFlight(double dt) {
  if (!hastur || !hastur->active() || dt <= 0) return;
  pilot(dt);
  checkTunnel();
}

// ------------------------------------------------------------------ 劇情流程
void HasturDirector::flowContact() {
  Aircraft &pl = *sim->player, &h = *hastur; const double t = now() - T0("intro");
  if (t > 14 && once("r004")) {      // 起飛後的閒聊講完：Hastur 出現在雷達上
    h.spawned = true; SimEvent e = SimEvent::of("spawn"); e.aircraft = &h; sim->emit(std::move(e));
    say({ "R004", "R005", "R006", "R007" }, pr(1));
    marker.reset();
  }
  if (!h.spawned) return;
  const double d = h.pos().distanceTo(pl.pos());
  if (ctl.mode == "goto" && h.pos().distanceTo(ctl.p) < 3000) dance(Vector3(-1500, 1400, -2000), 3200);
  if (d < 25000 && once("r008")) { setMusic(10); say({ "R008" }, pr(1)); }
  // 目視（玩家接近、看得到之後才識別）
  if (d < 7000 && once("r009")) {
    Say o = pr(0.8); o.done = [this] { identify(); Say q = pr(0.8); q.done = [this] { startYs1(); }; say({ "R011", "R012", "R013", "R014", "R015" }, q); };
    say({ "R009", "R010" }, o);
  }
  if (has("r004") && !has("r009") && t > 95 && d > 12000 && once("nudge")) say({ "R108" }, pr(2));
}
void HasturDirector::identify() {
  identified = true; hastur->callsign = "HASTUR"; AircraftDefinition d = *hastur->def; d.shortName = "UFO-NULL"; hastur->setOwnDef(d);
  objective("INTERCEPT UFO-NULL HASTUR", "攔截 UFO-NULL Hastur");
}
/** Yellow Sigh 首輪（固定 45 秒，目標 = 玩家） */
void HasturDirector::startYs1() {
  if (phase != "contact") return;
  phase = "ys1";
  { Say o = pr(0); o.jump = true; say({ "R016" }, o); }
  Aircraft& pl = *sim->player;
  const auto byD = [&](GroundUnit* a, GroundUnit* b) { return a->pos().distanceToSquared(pl.pos()) < b->pos().distanceToSquared(pl.pos()); };
  std::vector<GroundUnit*> units, all;
  for (GroundUnit* g : estuary) if (g->active()) { all.push_back(g); if (g->pos().distanceTo(pl.pos()) < 14000) units.push_back(g); }
  if (units.empty()) units = all;
  std::stable_sort(units.begin(), units.end(), byD);
  if (units.size() > size_t(M3().ys1Max)) units.resize(size_t(M3().ys1Max));
  startYs(M3().ys1Sec, "player", units, true);
  setMusic(3);
  Say o = pr(0.6); o.delay = 1.2; say({ "R017", "R018", "R019", "R020", "R021", "R022", "R023", "R024" }, o);
  t0["ys1"] = now();
}
void HasturDirector::flowYs1() {
  const double el = ys ? ys->total - ys->left : M3().ys1Sec;
  if (el > 16 && once("ys1b")) { Say o = pr(1.2); o.ok = [this] { return ys && ys->left > 4; }; say({ "R025", "R026", "R027", "R028", "R029" }, o); }
  Say j = pr(0.5); j.jump = true;
  if (el > 30 && once("ys1c")) { say({ "R030" }, j); toward(Vector3(-600, 900, 6500), M3().cruise); }      // 30 秒：開始往南移動
  if (!ys && once("ys1end")) {
    say({ "R031", "R032", "R114" }, j);
    phase = "chase"; t0["chase"] = now();
    objective("PURSUE HASTUR", "追擊 Hastur");
    goTunnel();
  }
}
/** Hastur 往觀音山隧道（八里端）飛，對準隧道方向後進去 */
void HasturDirector::goTunnel() {
  const auto& T = M3_TUNNEL(); const Vector3 &a = T[0], &b = T[1];
  Vector3 v; v.subVectors(a, b).setY(0).normalize();      // 隧道外往洞口的方向（反過來）
  Vector3 pre(a), pre2(a); pre.addScaledVector(v, 2200); pre.y = a.y + 60; pre2.addScaledVector(v, 700); pre2.y = a.y + 8;
  ctl.mode = "path"; ctl.path = { pre, pre2 }; ctl.path.insert(ctl.path.end(), T.begin(), T.end()); if (keepAbove) for (size_t i = 2; i < ctl.path.size(); i++) ctl.path[i].y += 9; ctl.pi = 0;      // 隧道的點是路面高，照著飛機身有一半埋在路裡（網頁版就這樣）；遊戲裡離路面 9 公尺，和前一點的 8 公尺接得上 ctl.spd = M3().cruise;
  marker = Marker{ a, "TUNNEL" };
}
void HasturDirector::flowChase() {
  Aircraft &pl = *sim->player, &h = *hastur;
  if (h.pos().distanceTo(M3_TUNNEL()[0]) < 4500 && once("r033")) say({ "R033" }, pr(1));
  if (ctl.mode == "path" && ctl.pi >= 2 && once("r034")) {
    phase = "tunnel"; t0["tunnel"] = now();
    setMusic(10);
    say({ "R034", "R035", "R036" }, pr(0.8)); if (once("r117")) say({ "R117" }, pr(0.8));
    objective("FOLLOW HASTUR INTO THE TUNNEL", "追進隧道");
  }
  if (now() - T0("chase") > 50 && h.pos().distanceTo(pl.pos()) > 12000 && once("r109a")) say({ "R109" }, pr(1));
}
/** 玩家看得到 Hastur：6,000 ft 以內，而且兩者之間每 20 m 取一點，都在地表（含建築）之上或在隧道裡面 */
bool HasturDirector::seesHastur() const {
  const Aircraft &pl = *sim->player, &h = *hastur;
  if (!pl.alive || !h.active()) return false;
  const double d = pl.pos().distanceTo(h.pos());
  if (d > M3().chaseDist) return false;
  const double n = std::max(1.0, std::ceil(d / 20));
  for (double i = 1; i < n; i++) {
    Vector3 u(pl.pos()); u.lerp(h.pos(), i / n);
    if (u.y > terrainHeight(u.x, u.z) + 1 || m3TunnelInside(u)) continue;
    return false;
  }
  return true;
}
void HasturDirector::flowTunnel(double dt) {
  auto& ts = tunnelState;
  const auto inT = [this] { return phase == "tunnel"; };      // 伏擊開始後還沒講到的隧道台詞就不講
  const auto line = [&](double p, std::optional<double> delay, bool glitch) { Say o = pr(p); o.delay = delay; o.glitch = glitch; o.ok = inT; return o; };
  if (ts.inside && once("r037")) { say({ "R039" }, line(0.8, {}, true)); say({ "R037", "R038" }, line(0.9, 2, false)); }
  if (ts.inside && ts.s > 0.35 && once("r040")) { say({ "R040" }, line(1, {}, true)); Say q = line(1, 2.5, true); q.names["R041"] = "Lumen 4 Vesper ?"; say({ "R041" }, q); say({ "R042" }, line(1, 5, false)); }
  // Hastur 出了隧道：繞到出口側面埋伏（連續飛過去，在玩家看不到的低空等）
  if (ctl.mode == "path" && ctl.pi >= int(ctl.path.size()) - 1 && once("hexit")) {
    const auto& T = M3_TUNNEL(); const Vector3 &a = T[T.size() - 2], &b = T[T.size() - 1]; Vector3 v; v.subVectors(b, a).setY(0).normalize(); const Vector3 w(-v.z, 0, v.x);
    ambushSide = mathRandom() < 0.5 ? 1 : -1;
    lurk.copy(b).addScaledVector(v, 2600).addScaledVector(w, 3200 * ambushSide); lurk.y = terrainHeight(lurk.x, lurk.z) + 160;
    ctl.mode = "lurk"; ctl.anchor.copy(lurk); ctl.r = 900; ctl.spd = 200;
    t0["hexit"] = now();
  }
  // 玩家穿過隧道。一定要鑽隧道，繞過去就任務失敗
  if (ts.passed && has("hexit") && once("transit")) { phase = "ambush"; t0["ambush"] = now(); marker.reset(); lostT = 0; return; }
  // 隧道段：Hastur 超出 6,000 ft 或被遮蔽，連續超過 15 秒任務失敗（看得到就歸零）
  if (seesHastur()) { lostT = 0; return; }
  lostT += dt;
  if (lostT > M3().chaseWarnSec && once("r109b")) { Say o = pr(0.4); o.jump = true; say({ "R109" }, o); }
  if (lostT > M3().chaseLostSec) fail("R118", "隧道段跟丟 Hastur（超出 6,000 ft 或被遮蔽超過 15 秒）");
}
void HasturDirector::flowAmbush() {
  Aircraft &pl = *sim->player, &h = *hastur; const double t = now() - T0("ambush");
  if (once("r043")) { Say o = pr(0.6); o.jump = true; say({ "R043", "R044" }, o); }
  // 側面現身：先有聲音、光影與警告，再有攻擊判定
  if (t > 3.5 && once("amb")) {
    Vector3 v(pl.state.fwd); v.setY(0).normalize(); const Vector3 w(-v.z, 0, v.x); Vector3 u; u.subVectors(h.pos(), pl.pos());
    const bool right = u.dot(w) >= 0;
    ctl.mode = "run"; ctl.p.copy(pl.pos()); ctl.spd = M3().run; ctl.g = 8;
    Say o = pr(0); o.cut = o.jump = true; say({ right ? "R045" : "R045L" }, o);
    SimEvent e = SimEvent::of("m3Ambush"); e.pos = h.pos(); sim->emit(std::move(e));
  }
  if (has("amb") && ctl.mode == "run") {
    ctl.p.copy(pl.pos()).addScaledVector(pl.state.vel, 1.5);
    const double d = h.pos().distanceTo(pl.pos());
    if (d < 3200 && once("ambShot")) { if (abilityStage >= 4) fireLaser(); else fireMissile(pl); }
    if ((has("ambShot") && d < 900) || t > 22) { Vector3 c(CENTER_V()); c.setY(c.y + 900); toward(c, M3().run); }
  }
  if (has("ambShot") && once("r046")) { Say o = pr(0.8); o.delay = 2; o.done = [this] { startCity(); }; say({ "R046", "R047", "R048", "R049" }, o); }
  if (t > 40 && phase == "ambush") startCity();
}
/** 新北高譚市 */
void HasturDirector::startCity() {
  if (phase != "ambush") return;
  phase = "city"; t0["city"] = now();
  objective("PROTECT THE CONFERENCE CENTER", "保護國際會議中心");
  setMusic(5);
  say({ "R050", "R051" }, pr(0.8));
  orbitCenter();
  nextYs = now() + 28; nextRun = now() + 14; nextShot = now() + 10;
  round.reset();
}
void HasturDirector::orbitCenter() { const Vector3& c = CENTER_V(); ctl.mode = "orbit"; ctl.anchor.set(c.x, c.y + 800, c.z); ctl.r = rnd(2600, 3600); ctl.spd = M3().dance; ctl.g = M3().danceG; }
void HasturDirector::flowCity() {
  Aircraft &pl = *sim->player, &h = *hastur; const double t = now() - T0("city");
  if (t > 10 && once("r052")) say({ "R052", "R053" }, pr(1.2));
  // 城市 Yellow Sigh：會議中心 7 km 內的友軍隨機挑六成
  if (!ys && now() > nextYs && h.alive) {
    std::vector<GroundUnit*> near;
    for (auto* l : { &city, &estuary }) for (GroundUnit* g : *l) if (g->active() && g->kind != "ship" && hypot2(g->pos().x - M3_CENTER_X, g->pos().z - M3_CENTER_Z) < M3().ysCityR) near.push_back(g);
    jsSort(near, [](GroundUnit*, GroundUnit*) { return mathRandom() - 0.5; });
    const size_t n = size_t(std::max(1.0, std::min(double(M3().ysCityMax), jsRound(double(near.size()) * M3().ysCityShare))));
    if (near.size() > n) near.resize(n);
    ysCount++;
    { Say o = pr(0); o.jump = true; say({ "R054" }, o); }
    startYs(M3().ysCitySec, ysCount % 3 == 2 ? "player" : "mix", near, false);
    if (once("r055")) { Say o = pr(0.6); o.delay = 1; say({ "R055", "R056", "R057", "R058" }, o); }
    else { Say o = pr(1); o.delay = 1; say({ "R055" }, o); }
    nextYs = now() + M3().ysCitySec + rnd(M3().ysCityGap[0], M3().ysCityGap[1]);
  }
  // 對會議中心的攻擊航線（途中被打掉 4% 以上就放棄這一次）
  if (ctl.mode == "orbit" && now() > nextRun && !pulsing()) {
    ctl.mode = "run"; ctl.p.copy(center->pos()); ctl.p.y += 200; ctl.spd = M3().run; ctl.g = 7; runShots = 0; runHp = h.hp;
  }
  if (ctl.mode == "run") {
    const double d = h.pos().distanceTo(center->pos());
    if (d < 5200 && runShots < 2 && now() > nextShot) { fireMissile(*center); runShots++; nextShot = now() + 1.2; }
    const bool hurt = h.hp < runHp - h.maxHp * 0.04;
    if (d < 1600 || hurt || (runShots >= 2 && d < 3000)) { orbitCenter(); nextRun = now() + rnd(24, 34); if (hurt && once("r063")) say({ "R063", "R064" }, pr(1.3)); }
  }
  // 對玩家：低機率（玩家咬在後面、很近時回擊）
  if (ctl.mode == "orbit" && now() > nextShot && pl.alive) {
    const double d = h.pos().distanceTo(pl.pos());
    if (d < 4500 && d > 900 && mathRandom() < 0.004) { fireMissile(pl); nextShot = now() + 14; }
  }
  if (evac > 0.33 && once("r065")) say({ "R065" }, pr(1.5));
  if (abilityStage >= 2 && once("r066")) { Say o = pr(1.2); o.names["R066"] = "NEWS ・公開頻道"; say({ "R066", "R067", "R068" }, o); }
  if (evac >= 1 && once("r111")) say({ "R111" }, pr(1));
  // 終局（80% 以上）
  if (dmgPct() >= 80 && once("final")) setMusic(11);
  if (dmgPct() >= 90 && once("r095")) { Say o = pr(1); o.delay = 6; say({ "R095" }, o); }
  if (dmgPct() >= 93 && once("r096")) say({ "R096", "R097", "R098", "R099" }, pr(1));
}
static const char* const WON = "UFO-NULL Hastur 擊墜，國際會議中心保全";
void HasturDirector::hasturDown() {
  if (phase == "down" || phase == "end") return;
  if (center->hp <= 0.5) return;      // 同一幀會議中心也歸零時以真值判定
  phase = "down"; t0["down"] = now();
  endYs(true);
  fx = Fx(); fakes.clear(); marker.reset(); deaf = 1; deafMuffle = 0;
  { SimEvent e = SimEvent::of("scene"); e.purge = true; sim->emit(std::move(e)); }
  setMusic(0);
  { SimEvent e = SimEvent::of("music"); e.cue = 0; sim->emit(std::move(e)); }
  Say o = pr(0); o.keep = true; o.delay = 3.5; say({ "R102" }, o);
  o.delay = 6; o.done = [this] { phase = "end"; setMusic(1); sim->endMission("victory", WON); };
  say({ "R103", "R104", "R113", "R116", "R112" }, o);
}
void HasturDirector::flowDown() { if (now() - T0("down") > 60) { phase = "end"; sim->endMission("victory", WON); } }
void HasturDirector::updateEvac(double dt) { if (phase == "city" || phase == "down") evac = std::min(1.0, evac + dt / M3().evacSec); }

// ------------------------------------------------------------------ Yellow Sigh
void HasturDirector::startYs(double sec, const std::string& target, const std::vector<GroundUnit*>& units, bool first) {
  endYs(false);
  Aircraft* pl = sim->player;
  for (size_t i = 0; i < units.size(); i++) {
    GroundUnit& g = *units[i];
    g.faction = "enemy"; g.ysTrueAlly = true; g.callsign = (g.m3Home.empty() ? g.callsign : g.m3Home) + " ・COMPROMISED";
    g.forceTarget = target == "player" || (target != "center" && i % 3 == 0) ? pl : static_cast<Aircraft*>(center);
    g.ysReach = M3().ysReach; g.target = nullptr; g.reactT = 1.2 + double(i) * 0.25;
  }
  ys = YellowSigh{ sec, sec, target, units, first, center ? center->hp : 0 };
  ysFlash = now();
  SimEvent e = SimEvent::of("m3Ys"); e.on = true; e.first = first; e.pos = hastur->pos(); sim->emit(std::move(e));
}
void HasturDirector::stepYs(double dt) {
  ys->left -= dt;
  if (ys->left > 0) return;
  const bool first = ys->first;
  endYs(false);
  if (!first && phase == "city") say({ "R110" }, pr(1.2));
}
/** 結束：之後不再新增攻擊；已經發射的彈體照原本的系統自然結束 */
void HasturDirector::endYs(bool all) {
  if (!ys && !all) return;
  if (ys) for (GroundUnit* g : ys->units) release(*g);
  if (all) for (auto* l : { &estuary, &city }) for (GroundUnit* g : *l) release(*g);
  if (ys) { SimEvent e = SimEvent::of("m3Ys"); e.first = ys->first; sim->emit(std::move(e)); }
  ys.reset();
}
void HasturDirector::release(GroundUnit& g) {
  if (!g.ysTrueAlly) return;
  g.faction = "ally"; g.ysTrueAlly = false; g.forceTarget = nullptr; g.target = nullptr; if (!g.m3Home.empty()) g.callsign = g.m3Home;
  g.burst = 0; g.samOut = nullptr;
  for (Aircraft* a : sim->aircraft) if (a->target == &g) { a->target = nullptr; a->weapons->locks.clear(); }
}

// ------------------------------------------------------------------ 武器
void HasturDirector::fireMissile(Aircraft& t) {
  Aircraft& h = *hastur;
  if (!h.active() || pulsing()) return;
  if (t.isPlayer && sim->missilesOn(t) >= sim->missileCapOnPlayer) return;
  h.aiAccuracy = 0.8;
  Vector3 at(h.pos()); at.addScaledVector(h.state.up, -2);
  const WeaponDefinition* msl = WEAPONS("MSL");
  Missile* m = sim->make<Missile>(msl, &h, &t, at, sim);
  sim->missiles.push_back(m);
  SimEvent e = SimEvent::of("launch"); e.owner = &h; e.missile = m; e.weapon = msl; sim->emit(std::move(e));
}
/** 戰術雷射：短暫照射，局部系統受損（不是一擊必殺） */
bool HasturDirector::fireLaser() {
  Aircraft &pl = *sim->player, &h = *hastur;
  if (!pl.alive || h.pos().distanceTo(pl.pos()) > 4000) return false;
  laser = Laser{ h.pos(), pl.pos(), now() + 0.35 };
  fx.sensor = now() + 8;
  sim->damage(pl, WEAPONS("MSL")->damage * 0.35, &h, "TLS");
  SimEvent e = SimEvent::of("m3Laser"); e.from = h.pos(); e.to = pl.pos(); sim->emit(std::move(e));
  if (once("r075")) say({ "R075", "R076" }, pr(0.8));
  return true;
}

// ------------------------------------------------------------------ 電漿披覆、能力
void HasturDirector::updatePlasma(double dt) {
  Aircraft& h = *hastur;
  const auto tell = [&](const char* type) { SimEvent e = SimEvent::of(type); e.ac = &h; sim->emit(std::move(e)); };
  if (pulsing()) { h.cloakT = 0; return; }
  if (h.cloakT > 0) { h.cloakT -= dt; if (h.cloakT <= 0) { h.cloakT = 0; tell("decloak"); } return; }
  if (!identified || phase == "tunnel") return;
  plasmaNext -= dt;
  if (plasmaNext <= 0) { h.cloakT = rnd(3.5, 6); plasmaNext = rnd(10, 18); tell("cloak"); }
}
/** 每輪從已解鎖的能力挑 3～4 項，交錯施放；下一輪換組 */
void HasturDirector::updateAbilities() {
  const double t = now();
  if (!round || t > round->end) {
    const auto& A = M3_ABILITIES(); const std::vector<std::string> unlocked(A.begin(), A.begin() + abilityStage);
    if (unlocked.empty()) { round = Round{ {}, t + 5, t + 5 }; return; }
    const size_t n = std::min(unlocked.size(), size_t(mathRandom() < 0.5 ? 3 : 4));
    std::vector<std::string> pool, pick;
    for (auto& a : unlocked) if (!isIn(lastRound, a)) pool.push_back(a);
    const auto take = [&](std::vector<std::string> s) { jsSort(s, [](const std::string&, const std::string&) { return mathRandom() - 0.5; }); for (auto& a : s) if (pick.size() < n && !isIn(pick, a)) pick.push_back(a); };
    if (abilityStage >= 9 && !castFirst.count("voice")) pick.push_back("voice");      // 90% 一解鎖就先上語音入侵
    take(pool); take(unlocked);
    const double len = rnd(M3().roundSec[0], M3().roundSec[1]);
    round = Round{ pick, t + rnd(1, 3), t + len };
    // 網頁版 lastRound 和 round.list 是同一個陣列：施放時 shift 掉的，下一輪不算「上一輪用過」
    lastRound = pick;
  }
  if (!round->list.empty() && t > round->next) {
    const std::string a = round->list.front(); round->list.erase(round->list.begin()); lastRound = round->list;
    cast(a);
    round->next = t + rnd(3.5, 6);
  }
}
void HasturDirector::cast(const std::string& a) {
  const double t = now(); const bool first = !castFirst.count(a);
  // 相容限制：全盲不和強烈視覺干擾同時；隧道裡不全盲
  if (a == "blind" && (active(fx.visual) || playerInTunnel || active(fx.blind))) return;
  if (a == "visual" && active(fx.blind)) return;
  bool did = true;
  if (a == "hud") { fx.hud = t + 7; if (first) say({ "R069", "R070" }, pr(1.2)); }
  else if (a == "radar") {
    fx.radar = t + 9; fakes.clear();
    for (int i = 0; i < 4; i++) { const double x = rnd(-3500, 3500), y = rnd(-300, 300), z = rnd(-3500, 3500); fakes.emplace_back(x, y, z); }
    if (first) say({ "R071", "R072" }, pr(1.2));
  }
  else if (a == "gauge") { fx.gauge = t + 10; gaugeOff.spd = rnd(-260, 260); gaugeOff.alt = rnd(-2200, 2200); if (first) say({ "R073", "R074" }, pr(1.2)); }
  else if (a == "laser") did = fireLaser();
  else if (a == "audio") { fx.audio = t + M3().deafSilent + M3().deafRecover; deafSeg = 0; if (first) say({ "R077", "R078" }, pr(1.2)); }
  else if (a == "visual") { fx.visual = t + 10; if (first) say({ "R079", "R080" }, pr(1.2)); }
  else if (a == "blind") {
    fx.blindWarn = t + 2.2; fx.blind = t + 2.2 + 2.6;
    { Say o = pr(0.4); o.jump = true; say({ "R081" }, o); }
    if (first) { Say o = pr(1.2); o.delay = 5.5; say({ "R082" }, o); }
  }
  else if (a == "pulse") {
    if (!hastur->active()) did = false;
    else {
      pulseUntil = t + M3().pulseSec; hastur->cloakT = 0;
      SimEvent e = SimEvent::of("m3Pulse"); e.ac = hastur; sim->emit(std::move(e));
      if (first) { Say o = pr(1); o.delay = 0.5; say({ "R083", "R084" }, o); }
    }
  }
  else if (a == "voice") did = spoof();
  if (did) castFirst.insert(a);
}
/** 90%：語音頻道入侵。四組依序（每輪一組）；不符合當下狀態的組跳過 */
bool HasturDirector::spoof() {
  if (once("r085")) { say({ "R085", "R086", "R115" }, pr(0.9)); return true; }
  static const char* const G4[4][3] = { { "R087", "R088", "Lumen 4 Vesper" }, { "R089", "R090", "SPOILER" }, { "R091", "R092", "Lumen 3 King" }, { "R093", "R094", "CONFERENCE CENTER" } };
  for (int i = 0; i < 4; i++) {
    const int k = (spoofGroup + i) % 4; const std::function<bool()> ok = [this, k] { return hastur->alive && (k != 3 || evac < 1); };
    if (!ok()) continue;
    spoofGroup = (spoofGroup + i + 1) % 4;
    { Say o = pr(0.9); o.names[G4[k][0]] = G4[k][2]; o.ok = ok; say({ G4[k][0] }, o); }
    { Say o = pr(0.9); o.delay = 3.5; o.ok = ok; say({ G4[k][1] }, o); }
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ Hastur 的飛行（不用飛行物理）
void HasturDirector::toward(const Vector3& p, double spd) { ctl.mode = "goto"; ctl.p.copy(p); ctl.spd = spd; ctl.g = M3().danceG; }
void HasturDirector::dance(const Vector3& anchor, double r) { ctl.mode = "dance"; ctl.anchor.copy(anchor); ctl.r = r; ctl.spd = M3().dance; ctl.g = M3().danceG; ctl.ang = jsm::atan2(hastur->pos().z - anchor.z, hastur->pos().x - anchor.x); }
void HasturDirector::pilot(double dt) {
  Aircraft &h = *hastur, &pl = *sim->player; FlightState& st = h.state; Ctl& C = ctl;
  Vector3 want(C.p); double spd = C.spd, gMax = C.g; const bool terrain = C.mode != "path";
  if (C.mode == "dance" || C.mode == "orbit" || C.mode == "lurk") {
    // 繞著錨點飛；高度上下起伏；玩家咬在後面很近時急轉脫離（生存優先）
    const bool low = C.mode == "lurk";
    C.ang += (spd / C.r) * dt * C.dir;
    const double a = C.ang + 0.5 * C.dir;
    want.set(C.anchor.x + jsm::cos(a) * C.r, C.anchor.y + jsm::sin(now() * 0.21) * (low ? 40 : 350), C.anchor.z + jsm::sin(a) * C.r);
    if (low) spd = 200;
    if (!low && pl.alive) {
      Vector3 rel; rel.subVectors(h.pos(), pl.pos()); const double d = rel.length();
      const bool behind = d < 2600 && rel.dot(pl.state.fwd) > d * 0.8 && st.fwd.dot(pl.state.fwd) > 0.5;
      const bool msl = std::any_of(sim->missiles.begin(), sim->missiles.end(), [&](Missile* m) { return m->alive && m->target == &h && m->pos.distanceTo(h.pos()) < 2200; });
      if ((behind || msl) && now() > C.breakT) {
        C.breakT = now() + rnd(2.5, 4); C.dir = mathRandom() < 0.5 ? 1 : -1;
        C.breakP.copy(h.pos()).addScaledVector(st.right, C.dir * 3000).addScaledVector(st.fwd, 1200); C.breakP.y = clamp(h.pos().y + rnd(-400, 400), C.anchor.y - 500, C.anchor.y + 500);
      }
      if (now() < C.breakT) { want.copy(C.breakP); gMax = M3().maxG; spd = std::max(spd, M3().run); }
    }
  } else if (C.mode == "path") {
    // 沿折線（隧道中心線）飛
    const auto& P = C.path; const int last = int(P.size()) - 1; const auto at = [&](int i) -> const Vector3& { return P[size_t(i)]; };
    const auto passed = [&] { Vector3 w, v; return w.subVectors(at(C.pi + 1), at(C.pi)).dot(v.subVectors(h.pos(), at(C.pi))) > 0; };      // 已經越過目前這一點也算到了
    while (C.pi < last && (h.pos().distanceTo(at(C.pi)) < 160 || (C.pi >= 1 && h.pos().distanceTo(at(C.pi)) < 1200 && passed()))) C.pi++;
    want.copy(at(std::min(C.pi, last))); gMax = M3().maxG;
    spd = C.pi >= 2 ? M3().tunnel : C.spd;
    // 從洞口前 700 m 那一段開始往中心線拉（只拉回橫向，不沿著隧道方向拉）
    if (C.pi >= 2) {
      const Vector3 &a = at(C.pi - 1), &b = at(C.pi); Vector3 ab, ap; ab.subVectors(b, a); double len = ab.length(); if (len == 0) len = 1;
      const double s = ap.subVectors(h.pos(), a).dot(ab) / (len * len);
      Vector3 on(a); on.addScaledVector(ab, s); on.y += 6;
      h.pos().lerp(on, clamp(dt * (C.pi >= 3 ? 6 : 2.5), 0, 1));
    }
  } else if (C.mode == "run") gMax = std::max(gMax, 7.0);
  if (pulsing()) { spd = M3().pulseMach * MACH; gMax = 2; }
  // 速度
  const double acc = pulsing() ? 2500 : 70;
  st.speed += clamp(spd - st.speed, -acc * dt * 1.5, acc * dt);
  if (!pulsing() && st.speed > 900) st.speed = std::max(900.0, st.speed - 1800 * dt);
  // 方向：以最大 G 轉向目標點
  Vector3 dir; dir.subVectors(want, h.pos()); const double dl = dir.length();
  if (dl > 1) dir.multiplyScalar(1 / dl); else dir.copy(st.fwd);
  // 高度上限（隧道、Mach 6 脈衝以外）
  if (terrain && !pulsing()) {
    const double top = std::max(groundHeight(h.pos().x, h.pos().z), 0.0) + M3().ceilAGL;
    if (h.pos().y > top) dir.y = std::min(dir.y, -clamp((h.pos().y - top) / 600, 0.1, 0.5)); else if (want.y > top) dir.y = std::min(dir.y, 0.0);
    dir.normalize();
  }
  // 地形：預測 4 秒後的位置，離地低於 120 m 就往上拉
  if (terrain) {
    Vector3 look(h.pos()); look.addScaledVector(st.fwd, std::max(400.0, st.speed * 4));
    const double gh = std::max({ terrainHeight(look.x, look.z), terrainHeight(h.pos().x, h.pos().z), 0.0 }), need = gh + 140 - h.pos().y;
    if (need > 0) { dir.y = std::max(dir.y, clamp(need / 400, 0.15, 0.85)); dir.normalize(); }
  }
  const double maxTurn = (gMax * 9.81 / std::max(60.0, st.speed)) * dt, ang = jsm::acos(clamp(st.fwd.dot(dir), -1, 1));
  const Vector3 prev(st.fwd);
  if (ang > 1e-4) st.fwd.lerp(dir, std::min(1.0, maxTurn / ang)).normalize();
  // 網頁版沒有這一段（keepAbove）。way：往隧道去、還沒到洞口前。離洞口前的定點 1.5 km 內不管，那裡本來就要貼地進去，擋了會繞不進洞
  const bool way = C.mode == "path" && C.pi < 2 && hypot2(want.x - h.pos().x, want.z - h.pos().z) > 1500, above = keepAbove && (terrain || way); const double margin = way ? 40 : 120;
  if (!pulsing()) pullUp = false;
  if (above && (pulsing() || way)) {      // 脈衝只有 2 G，機頭朝下就拉不起來；往隧道那段沒有看地形：都帶到水平，前面有山就朝上
    Vector3 look(h.pos()); look.addScaledVector(st.fwd, std::max(400.0, st.speed * 2)); const double up = std::max({ terrainHeight(look.x, look.z), terrainHeight(h.pos().x, h.pos().z), 0.0 }) + margin + 20 - h.pos().y;
    // 照原本的方向衝完會鑽到地下的那幾次，機頭帶到朝上 17 度左右。只壓平的話它飛得比網頁版遠，代飛最後一段的勝率從 53% 掉到 48%；拉起是 53%（177、200、333 場）【提案】
    if (pulsing() && prev.y < -0.02 && h.pos().y + prev.y * M3().pulseMach * MACH * (pulseUntil - now()) < std::max(terrainHeight(look.x, look.z), 0.0)) pullUp = true;
    const double least = std::max(up > 0 ? clamp(up / 400, 0.0, 0.85) : 0, pullUp ? 0.3 : 0);
    if (pulsing() || up > 0) if (st.fwd.y < least) { st.fwd.y = std::min(least, st.fwd.y + (pulsing() ? 5 : 1.5) * dt); st.fwd.normalize(); }
  }
  // 姿態：機翼傾斜對準轉彎方向
  Vector3 turn; turn.subVectors(st.fwd, prev).multiplyScalar(1 / std::max(1e-4, dt));
  const double lat = turn.length() * st.speed;      // 側向加速度
  Vector3 upW(0, 1, 0); upW.multiplyScalar(9.81).add(turn.multiplyScalar(st.speed));
  if (lat < 0.5) upW.set(0, 1, 0);
  upW.addScaledVector(st.fwd, -upW.dot(st.fwd)).normalize();
  st.up.lerp(upW, clamp(dt * 6, 0, 1)).normalize();
  st.right.crossVectors(st.fwd, st.up).normalize(); st.up.crossVectors(st.right, st.fwd).normalize();
  Vector3 back(st.fwd); back.negate(); Matrix4 m; m.makeBasis(st.right, st.up, back); st.quat.setFromRotationMatrix(m);
  st.vel.copy(st.fwd).multiplyScalar(st.speed);
  h.pos().addScaledVector(st.vel, dt);
  if (above) { const double low = std::max(terrainHeight(h.pos().x, h.pos().z), 0.0) + margin; if (h.pos().y < low) h.pos().y = std::min(low, h.pos().y + 1500 * dt); }
  st.g = 1 + lat / 9.81; st.throttle = 0.85; st.afterburner = st.speed > 320; st.abVis = st.afterburner ? 1 : 0.4;
  h.prevVel.copy(st.vel); h.accel.set(0, 0, 0);
}
/** 玩家在隧道裡的位置 */
void HasturDirector::checkTunnel() {
  auto& ts = tunnelState; const auto r = m3TunnelInside(sim->player->pos());
  playerInTunnel = r.has_value();
  if (r) { ts.inside = true; ts.s = *r; }
  else if (ts.inside) { ts.inside = false; if (ts.s > 0.85) ts.passed = true; }
}

// ------------------------------------------------------------------ 測試用：直接跳到某個階段
void HasturDirector::debugPhase(const std::string& p) {
  Aircraft &pl = *sim->player, &h = *hastur;
  if (!h.spawned) { h.spawned = true; SimEvent e = SimEvent::of("spawn"); e.aircraft = &h; sim->emit(std::move(e)); }
  for (const char* k : { "intro", "r004", "r008", "r009" }) f[k] = true;
  identify();
  if (p == "ys1") { h.state.pos.set(pl.pos().x - 3000, pl.pos().y + 300, pl.pos().z - 3000); dance(Vector3(-1500, 1400, -2000), 3200); startYs1(); return; }
  endYs(true);
  if (p == "tunnel") { phase = "chase"; t0["chase"] = now(); const Vector3& a = M3_TUNNEL()[0]; h.state.pos.set(a.x - 2500, a.y + 200, a.z - 2500); pl.state.pos.set(a.x - 4200, a.y + 260, a.z - 4200); goTunnel(); return; }
  phase = "ambush"; for (const char* k : { "amb", "ambShot", "r046", "r043" }) f[k] = true; t0["ambush"] = now();
  const Vector3& c = CENTER_V();
  h.state.pos.set(c.x + 6000, c.y + 1200, c.z - 4000);
  pl.state.pos.set(c.x + 9000, c.y + 1500, c.z - 7000);
  startCity();
  if (p == "final") { h.hp = h.maxHp * 0.15; abilityStage = 8; }
}

} // namespace sim
} // namespace azr
