// src/game/Stingray.ts：第二關的關卡導演（ANZU）——介面、台詞流程、航線與墜毀、前兩波、搜索與試探、自動飛行的目標
//   魔王戰（攔截、防空、無人機、震盪束、階段、補給）在 AzrStingrayBoss.cpp
//   和網頁版的差別只有：重播紀錄（rec.gone、rec.kill、rec.kills 的叉）還沒有 Recorder 內容，不寫
#include "AzrStingray.h"
#include "AzrAIController.h"
#include "AzrHudRange.h"
#include "AzrSim.h"
#include "AzrStingrayLines.generated.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

using namespace stingray_detail;

const double CRASH_DIVE = 10 * kPi / 180;
const double CRASH_FWD = (500 / 3.6) * jsm::cos(10 * kPi / 180);

namespace stingray_detail {
const double SINK_DIVE = 15 * kPi / 180;
const std::vector<Vec3a>& GROUND_PTS() {
  static const std::vector<Vec3a> v = [] {
    std::vector<Vec3a> o; for (const auto& h : STINGRAY_HULL()) o.push_back({ h[0], h[1], h[2] });
    o.push_back({ -198 * STINGRAY_SIZE, 0, 51 * STINGRAY_SIZE }); o.push_back({ 198 * STINGRAY_SIZE, 0, 51 * STINGRAY_SIZE }); o.push_back(STINGRAY_NOSE()); return o;
  }();
  return v;
}
const std::vector<std::array<double, 4>>& BEAM_HULL() {
  static const std::vector<std::array<double, 4>> v = [] {
    std::vector<std::array<double, 4>> o = STINGRAY_HULL(); const auto& g = GROUND_PTS();
    for (size_t i = g.size() - 3; i < g.size(); i++) o.push_back({ g[i][0], g[i][1], g[i][2], 0 });
    for (const auto& p : STINGRAY_PRONGS()) o.push_back({ p[0], p[1], p[2], 0 });
    return o;
  }();
  return v;
}
const std::map<std::string, Steps>& V() { static const std::map<std::string, Steps> m = { AZR_S2_V }; return m; }
const std::map<std::string, std::vector<std::string>>& KILL() { static const std::map<std::string, std::vector<std::string>> m = { AZR_S2_KILL }; return m; }
const std::map<std::string, Pin>& PIN() { static const std::map<std::string, Pin> m = { AZR_S2_PIN }; return m; }
const std::set<std::string>& OPEN_CH() { static const std::set<std::string> s = { AZR_S2_OPEN }; return s; }
const std::vector<std::pair<double, std::vector<std::string>>>& DIST_CALL() { static const std::vector<std::pair<double, std::vector<std::string>>> v = { AZR_S2_DIST }; return v; }
double wanderExcursion(double x, double z, double h, double d, double v) {
  double m = std::max(std::fabs(x), std::fabs(z)); const double w = v / WANDER.R, dt = 2;
  for (int i = 0; i < 400; i++) {
    const double c = jsm::atan2(-x, -z); double da = c - h; da = jsm::atan2(jsm::sin(da), jsm::cos(da));
    if (std::fabs(da) < 0.52) break;
    h += d * w * dt; x += jsm::sin(h) * v * dt; z += jsm::cos(h) * v * dt; m = std::max(m, std::max(std::fabs(x), std::fabs(z)));
  }
  return m;
}
} // namespace stingray_detail

namespace {
/** Math.atan2(Math.sin(a), Math.cos(a)) */
double wrap(double a) { return jsm::atan2(jsm::sin(a), jsm::cos(a)); }
double headDeg(double dx, double dz) { return jsMod(jsm::atan2(dx, -dz) / DEG + 360, 360); }
constexpr double FT20K = 20000 * 0.3048;
template <class F> double minOf(const std::vector<Aircraft*>& v, F f) { double m = INF; for (Aircraft* a : v) m = std::min(m, f(*a)); return m; }
bool has(const std::vector<Aircraft*>& v, const Aircraft* a) { return std::find(v.begin(), v.end(), a) != v.end(); }
} // namespace

// ------------------------------------------------------------------ BossPart
BossPart::BossPart(const PartKind& k, const std::string& n, int index, std::optional<double> r)
  : GroundUnit(k == "sam" ? "sam" : k == "aagun" ? "aagun" : "boss", "enemy", 500 + index), part(k), node(n) {
  const StingrayPartDef& P = STINGRAY().part.at(k);
  AircraftDefinition d = *def; d.id = "S2:" + k; d.displayName = P.name; d.shortName = P.name; d.collisionShape.type = "sphere"; d.collisionShape.radius = r.value_or(P.r); d.maxHP = P.hp;
  setOwnDef(d);
  bossPart = true; callsign = P.name; maxHp = hp = P.hp; spawned = false;
  cloakManual = true; stealth = true; plasma = true; tgt = false;
}

StingrayDirector::Wd::Wd() : h(jsm::atan2(-0.808, 0.588)) {}
StingrayDirector::StingrayDirector(Sim& s) : alt(STINGRAY().path.alt), distStep(STINGRAY().base.startKm), flickT(rnd(8, 15)), sim(&s) {
  lineHooks["M2-10090"] = [this] { if (stage == "boss") warnGot = true; };
  lineHooks["M2-10080"] = [this] { charge1Done = true; };
}

// ------------------------------------------------------------------ 和 D01 導演相同的介面
double StingrayDirector::barK() const { return barT < 0 ? 0 : std::min(1.0, (sim->time - barT) / BAR_SEC); }
/** 各階段可以打的部件：1 = AA GUN、AAM、本體；2 起加 CIWS、引擎；4 再加震盪束產生器；HP 歸零後全部 */
bool StingrayDirector::partAllowed(const BossPart& p) const {
  if (hpZero) return true;
  const PartKind& k = p.part;
  if (k == "hull" || k == "aagun" || k == "sam") return true;
  if (phase >= 2) return k == "ciws" || k == "engine" || k == "mainEngine" || (phase >= 4 && k == "core");
  return false;
}
double StingrayDirector::damageMul(Aircraft& target) {
  if (&target == raven) return 0;
  if (target.bossPart) {
    const auto& bp = static_cast<BossPart&>(target);
    if (!dmgOK || !partAllowed(bp.proxyOf ? *bp.proxyPart() : bp)) return 0;
    if (sim->time < p3LockUntil) return 0;
  }
  return target.faction == "ally" && !target.isPlayer && bossHit ? 0.3 : 1;
}
Aircraft* StingrayDirector::preferTarget(Aircraft& ac) {
  Aircraft* rv_ = raven;
  if (!rv_ || !rv_->active() || F("ravenPass") || F("ravenFree") || ac.def->id != "UAV" || ac.wave != 90) return nullptr;
  checkRavenTakeover();
  return F("ravenFree") ? nullptr : rv_;
}
/** 追殺 RAVEN 1 的那一群，只要任何一架被我方接近、鎖定或打傷，整群一起放掉她 */
void StingrayDirector::checkRavenTakeover() {
  if (F("ravenFree")) return;
  std::vector<Aircraft*> group; for (Aircraft* x : sim->enemies()) if (x->alive && (x->wave == 2 || x->wave == 90)) group.push_back(x);
  const auto al = sim->allies();
  const bool taken = std::any_of(group.begin(), group.end(), [&](Aircraft* ac) {
    return ac->hp < ac->maxHp - 0.01 || std::any_of(al.begin(), al.end(), [&](Aircraft* a) { return a->active() && a->slot != "raven" && a->pos().distanceTo(ac->pos()) < 6000; })
      || std::any_of(sim->missiles.begin(), sim->missiles.end(), [&](Missile* m) { return m->alive && m->target == ac && m->owner->faction == "ally"; });
  });
  if (!taken) return;
  f["ravenFree"] = true;
  for (Aircraft* ac : group) {
    ac->leftRaven = true;
    if (ac->holdBack) { ac->holdBack = false; if (ac->ai) ac->ai->scriptGo.reset(); }
    if (ac->target == raven) { ac->target = nullptr; ac->weapons->locks.clear(); }
    if (ac->ai) ac->ai->retargetTimer = 0;
  }
}
/** 待命中的戰機跟在無人機群後方 15.24 km；無人機全滅也放出來 */
void StingrayDirector::updateHoldBack(std::vector<Aircraft*>& drones) {
  std::vector<Aircraft*> hold; for (Aircraft* x : sim->enemies()) if (x->alive && x->holdBack) hold.push_back(x);
  if (hold.empty()) return;
  if (drones.empty() || F("ravenFree")) { for (Aircraft* a : hold) { a->holdBack = false; if (a->ai) { a->ai->scriptGo.reset(); a->ai->retargetTimer = 0; } } return; }
  Vector3 c, v;
  for (Aircraft* d : drones) { c.add(d->pos()); v.add(d->vel()); }
  c.multiplyScalar(1 / double(drones.size())); v.multiplyScalar(1 / double(drones.size()));
  const double vh = hypot2(v.x, v.z);
  const Vector3 back = vh > 5 ? Vector3(-v.x / vh, 0, -v.z / vh) : Vector3(0, 0, 1), side(-back.z, 0, back.x);
  for (size_t k = 0; k < hold.size(); k++) {
    Aircraft* a = hold[k]; AIController* ai = a->ai.get(); if (!ai) continue;
    a->target = nullptr; a->weapons->locks.clear();
    if (!ai->scriptGo) ai->scriptGo.emplace();
    auto& g = *ai->scriptGo; const double half = double(k >> 1);
    g.pos.copy(c).addScaledVector(back, HOLD_BACK + half * 600).addScaledVector(side, ((k & 1) ? 1 : -1) * (300 + half * 250));
    g.pos.y = std::max(3000.0, c.y + 300);
    g.vel.copy(v);
  }
}
bool StingrayDirector::ravenOffLimits(const Aircraft& h) { return h.slot == "raven" && (F("ravenFree") || F("ravenPass")); }

// ------------------------------------------------------------------ 小工具
Vector3& StingrayDirector::beamAimPos(const Aircraft& a, double left, Vector3& out) {
  out.copy(a.pos()); if (beamLead) out.addScaledVector(a.vel(), std::max(0.0, left));
  if (beamVesper && &a == beamTarget) {      // 第一發打在 Vesper 旁邊 800 m（水平、垂直於她的航向，偏右）
    const double vx = a.vel().x, vz = a.vel().z, l = hypot2(vx, vz);
    if (l > 1) { out.x += (-vz / l) * 800; out.z += (vx / l) * 800; } else out.x += 800;
  }
  return out;
}
bool StingrayDirector::unknownWarn() const { return !warnGot && stage == "boss" && seq == "charge" && beam.dur - beam.t <= 3 && beamTarget == sim->player && sim->player->alive; }
bool StingrayDirector::beamLocked() const { return beam.firing || (beam.charge > 0 && beam.dur - beam.t <= beamLockLeft); }
void StingrayDirector::crashBoom() {
  crashT = sim->time;
  SimEvent e = SimEvent::of("explosion"); e.pos = pos; e.size = 6 * 1.3 * 0.8; e.isMissile = true; e.mpbm = (4572.0 / 10) * 1.3 * 0.8; e.owner = hull; sim->emit(std::move(e));
  SimEvent c = SimEvent::of("s2crash"); c.pos = pos; c.sea = seaT >= 0; sim->emit(std::move(c));
}
bool StingrayDirector::once(const std::string& k) { bool& b = f[k]; if (b) return false; b = true; return true; }
bool StingrayDirector::musicFull() const { return sinking && (crashRunIn() || crashCameraActive()); }
void StingrayDirector::setMusic(int n, double fade) { cruiseAt = -1; if (music != n) { music = n; SimEvent e = SimEvent::of("music"); e.cue = n; e.fade = fade; sim->emit(std::move(e)); } }
void StingrayDirector::battleOver() { cruiseAt = sim->time + 20; }
void StingrayDirector::clearScene(bool purge) { SimEvent e = SimEvent::of("scene"); e.pr = 0; e.clear = true; e.cut = true; e.purge = purge; sim->emit(std::move(e)); }

RunPtr StingrayDirector::say(const std::string& key, const Opt& opt) { const auto it = V().find(key); return say(it != V().end() ? it->second : Steps(), opt); }
RunPtr StingrayDirector::say(const Steps& steps, const Opt& opt) {
  if (opt.clear || opt.cut) {
    std::vector<RunPtr> kept; for (auto& x : runs) if (x->keep) kept.push_back(x); runs = std::move(kept);
    SimEvent e = SimEvent::of("scene"); e.pr = 0; e.clear = true; e.cut = opt.cut; sim->emit(std::move(e));
  }
  auto r = std::make_shared<Run>();
  r->steps = steps; r->pr = opt.pr.value_or(1); r->force = opt.force; r->lane = opt.lane.empty() ? "story" : opt.lane; r->onEnd = opt.onEnd; r->ok = opt.ok; r->onStart = opt.onStart; r->keep = opt.keep;
  runs.push_back(r);
  return r;
}
void StingrayDirector::sayOne(const std::vector<std::string>& keys, double cool, const std::string& tag) {
  std::string k = tag; if (k.empty()) for (size_t i = 0; i < keys.size(); i++) k += (i ? "|" : "") + keys[i];
  if (cool > 0 && T0("say:" + k, -1e9) > sim->time - cool) return;
  t0["say:" + k] = sim->time;
  say(Steps{ RunStep(keys[size_t(std::floor(mathRandom() * double(keys.size())))]) }, Opt().Lane("c"));
}
void StingrayDirector::tickRuns(double dt) {
  std::set<std::string> lanes;
  const auto& T = V();
  const std::vector<RunPtr> now(runs);
  for (const RunPtr& r : now) {
    if (r->lane != "c") { if (!lanes.insert(r->lane).second) continue; }      // 劇情對話：前一段還沒說完，後一段先等
    if (r->busy) continue;
    if (r->wait > 0) { r->wait -= dt; if (r->wait > 0) continue; }
    if (r->i >= r->steps.size() || (r->ok && !r->ok())) {
      const auto it = std::find(runs.begin(), runs.end(), r);
      if (it != runs.end()) runs.erase(it); else if (!runs.empty()) runs.pop_back();      // JS splice(-1, 1)：已經被清掉的對話會拿掉最後一段
      if (r->onEnd) r->onEnd();
      continue;
    }
    RunStep& st = r->steps[r->i];
    if (st.kind == RunStep::Kind::Wait) { r->wait = st.sec; r->i++; continue; }
    if (st.kind == RunStep::Kind::Fn) { if (st.fn()) r->i++; continue; }
    if (st.key == "08006?") { st = RunStep(pickGlassLine()); continue; }
    SimEvent e = SimEvent::of("scene");
    // 有 ok 的對話一句一句送（中途戰況變了可以停）
    while (r->i < r->steps.size() && r->steps[r->i].kind == RunStep::Kind::Key) {
      if (r->ok && !e.ids.empty()) break;
      const std::string x = r->steps[r->i++].key; const auto it = T.find(x);
      if (it != T.end()) { for (const RunStep& y : it->second) if (y.kind == RunStep::Kind::Key) e.ids.push_back(M(y.key == "08006?" ? pickGlassLine() : y.key)); }
      else e.ids.push_back(x.rfind("M2-", 0) == 0 ? x : M(x));
    }
    for (const auto& id : e.ids) if (OPEN_CH().count(id)) e.names[id] = "LUGAL ・公開頻道";
    r->busy = true;
    e.start = r->onStart; r->onStart = nullptr;
    e.pr = r->pr; e.force = r->force; e.okFn = r->ok; e.lineDone = &lineHooks; e.keep = r->keep; e.done = [r] { r->busy = false; };
    sim->emit(std::move(e));
  }
}
/** 08006 系列——ANZU 在玩家機鼻的左前、右前、正前方；都不是就說不講方位的版本 */
std::string StingrayDirector::pickGlassLine() {
  const Aircraft& pl = *sim->player; const Vector3& f_ = pl.state.fwd;
  const double dx = pos.x - pl.pos().x, dz = pos.z - pl.pos().z; double fl = hypot2(f_.x, f_.z), dl = hypot2(dx, dz); if (fl == 0) fl = 1; if (dl == 0) dl = 1;
  const double c = (dx * f_.x + dz * f_.z) / (dl * fl), side = (f_.x * dz - f_.z * dx) / (dl * fl), ang = jsm::acos(std::max(-1.0, std::min(1.0, c))) / DEG;
  if (ang <= 15) return "08006C";
  if (ang <= 75) return side > 0 ? "08006" : "08006B";
  return "08006D";
}
bool StingrayDirector::talking(const RunPtr& r) const { return r && std::find(runs.begin(), runs.end(), r) != runs.end(); }
void StingrayDirector::objective(const std::string& en, const std::string& zh) { SimEvent e = SimEvent::of("objective"); e.en = en; e.zh = zh; sim->emit(std::move(e)); }
Aircraft* StingrayDirector::wing(const std::string& slot) { for (Aircraft* x : sim->aircraft) if (x->slot == slot) return x->active() ? x : nullptr; return nullptr; }
int StingrayDirector::enginesLeft() const { int n = 0; for (const BossPart* p : parts) if ((p->part == "engine" || p->part == "mainEngine") && p->alive) n++; return n; }
std::vector<BossPart*> StingrayDirector::alive(const PartKind& kind) { std::vector<BossPart*> v; for (BossPart* p : parts) if (p->part == kind && p->alive) v.push_back(p); return v; }
const decltype(StingrayParams::collide)& StingrayDirector::collideCfg() const { return STINGRAY().collide; }
const std::map<std::string, double>& StingrayDirector::hullResist() const { return STINGRAY().hullResist; }
double StingrayDirector::hpFrac() const { return std::max(0.0, hull->hp) / (hull->maxHp != 0 ? hull->maxHp : STINGRAY().hp); }

// ------------------------------------------------------------------ RAVEN 1（劇情控制飛行，不會被擊落）
void StingrayDirector::spawnRaven(double x, double z, double yFt, double hd) {
  UnitLoadout lo = newEnemyUnit(); lo.slot = "raven"; lo.callsign = "RAVEN 1"; lo.std = "MSL"; lo.sp1.reset(); lo.sp2.reset(); lo.aiStyle = "formation"; lo.tgt = false;
  Aircraft* ac = sim->make<Aircraft>(&RAVEN_DEF(), "ally", lo);
  sim->place(*ac, x, yFt * 0.3048, z, hd);
  ac->spawned = true;
  sim->aircraft.push_back(ac);
  SimEvent e = SimEvent::of("spawn"); e.aircraft = ac; sim->emit(std::move(e));
  raven = ac;
  rv.pos.set(x, yFt * 0.3048, z); rv.h = hd * DEG; rv.tx = x; rv.tz = z; rv.ty = yFt * 0.3048; rv.follow = nullptr;
}
void StingrayDirector::ravenTo(double x, double z, double yFt, double spd, std::function<Vector3()> follow) { rv.tx = x; rv.tz = z; rv.ty = yFt * 0.3048; rv.spd = spd; rv.follow = std::move(follow); }
void StingrayDirector::ravenGone(bool shot) {
  if (raven) { raven->alive = false; ravenLast = raven; raven = nullptr; sim->rec.gone(*sim, *ravenLast); }
  if (shot && ravenLast) {      // 重播裡她的叉畫在失聯的地方，留 360 秒
    sim->rec.kill(*sim, *ravenLast, nullptr, "LOST"); ravenLast = nullptr;
    RecKill& k = sim->rec.kills.back(); k.x = lossPoint.x; k.y = 20000 * 0.3048; k.z = lossPoint.z; k.hold = 360;
  }
}
void StingrayDirector::afterFlight(double dt) {
  Aircraft* ac = raven; Rv& R = rv; if (!ac || !ac->active() || dt <= 0) return;
  if (R.follow) { const Vector3 p = R.follow(); R.tx = p.x; R.tz = p.z; }
  const double dx = R.tx - R.pos.x, dz = R.tz - R.pos.z, d = hypot2(dx, dz);
  double want = jsm::atan2(dx, -dz);
  if (d < 3000 && !R.follow) want = jsm::atan2(dx, -dz) + kPi / 2;
  const double da = wrap(want - R.h);
  const double turn = 4 * DEG * dt; R.h += std::max(-turn, std::min(turn, da));
  R.pos.x += jsm::sin(R.h) * R.spd * dt; R.pos.z -= jsm::cos(R.h) * R.spd * dt;
  R.pos.y += std::max(-35 * dt, std::min(35 * dt, R.ty - R.pos.y));
  FlightState& st = ac->state; const double bank = std::max(-0.6, std::min(0.6, da * 2));
  st.pos.copy(R.pos); st.vel.set(jsm::sin(R.h) * R.spd, std::max(-35.0, std::min(35.0, (R.ty - R.pos.y) * 0.5)), -jsm::cos(R.h) * R.spd); st.speed = R.spd;
  st.quat.setFromEuler(Euler(0, -R.h, -bank, Euler::YXZ)); st.updateAxes();
  st.throttle = 0.8; st.g = 1; ac->prevVel.copy(st.vel); ac->accel.set(0, 0, 0);
  if (F("ravenPass") && R.pos.z < -ARENA_HALF - 6000) ravenGone();
}

// ------------------------------------------------------------------ 建立、航線
void StingrayDirector::setup() {
  int i = 0;
  hull = sim->make<BossPart>("hull", "", i++); hull->tgt = true; parts.push_back(hull);
  for (const PartSpec& s : STINGRAY_PARTS()) {
    BossPart* p = sim->make<BossPart>(s.kind, s.node, i++);
    p->local.set(s.p[0], s.p[1], s.p[2]);
    if (s.kind == "core") core = p;
    if (s.kind == "engine" || s.kind == "mainEngine") p->tgt = true;
    if (s.ex) p->ex = Vector3((*s.ex)[0], (*s.ex)[1], (*s.ex)[2]);
    parts.push_back(p);
  }
  for (const auto& h : STINGRAY_HULL()) {
    BossPart* p = sim->make<BossPart>("hull", "", i++, h[3]); p->local.set(h[0], h[1], h[2]); p->proxyOf = hull;
    proxies.push_back(p);
  }
  sim->ground.insert(sim->ground.end(), parts.begin(), parts.end());
  sim->hitProxies.insert(sim->hitProxies.end(), proxies.begin(), proxies.end());
  place(0);
}
void StingrayDirector::wanderPick() {
  Wd& W = wd; const double B = WANDER.box;
  for (int i = 0; i < 300; i++) {
    const double px = rnd(-B, B), pz = rnd(-B, B);
    if (hypot2(px - W.x, pz - W.z) < 25000) continue;
    const double da = wrap(jsm::atan2(px - W.x, pz - W.z) - W.h);
    if (std::fabs(da) < 1.75) { W.wx = px; W.wz = pz; W.tw = 0; return; }
  }
  W.wx = 0; W.wz = 0; W.tw = 0;
}
void StingrayDirector::wander(double dt) {
  Wd& W = wd; const double v = STINGRAY().speed, w = v / WANDER.R;
  if (!W.init) { W.init = true; wanderPick(); }
  W.chk -= dt;
  if (W.guard != 0) { const double dd = wrap(jsm::atan2(-W.x, -W.z) - W.h); if (std::fabs(dd) < 0.52) { W.guard = 0; wanderPick(); } }
  if (W.guard == 0 && W.chk <= 0) {
    W.chk = 0.5;
    const double ep = wanderExcursion(W.x, W.z, W.h, 1, v), em = wanderExcursion(W.x, W.z, W.h, -1, v);
    if (std::min(ep, em) > WANDER.hard - 600) W.guard = ep < em ? 1 : -1;
  }
  if (W.guard != 0) W.h += W.guard * w * dt;
  else { const double da = wrap(jsm::atan2(W.wx - W.x, W.wz - W.z) - W.h); W.h += std::max(-w * dt, std::min(w * dt, da)); }
  W.x += jsm::sin(W.h) * v * dt; W.z += jsm::cos(W.h) * v * dt; W.tw += dt;
  if (W.guard == 0 && (hypot2(W.wx - W.x, W.wz - W.z) < 6000 || W.tw > 300)) wanderPick();
}

// ------------------------------------------------------------------ 墜機
void StingrayDirector::crashRestart() { crashStartT = sim->time; downADone = true; seaT = sprayT = crashT = -1; crashClr = false; f["downMusicEnd"] = false; f["downC"] = false; }
double StingrayDirector::crashElapsed() const { return sim->time - crashStartT; }
Vector3& StingrayDirector::crashLeadPosition(Vector3& out) { return crashLeadAt(-crashElapsed(), out); }
Vector3& StingrayDirector::crashLeadAt(double remaining, Vector3& out) {
  out.copy(crashPoint).addScaledVector(crashHeading, -1000 - remaining * (1000.0 / 20));
  const double base = crashContactHeight() + crashDropHeight();
  out.y = base + remaining * crashDropHeight() * 0.32 / 20;
  return out;
}
double StingrayDirector::crashContactHeight() const { return -(STINGRAY_NOSE()[1] * jsm::cos(0.3) + STINGRAY_NOSE()[2] * jsm::sin(0.3)); }
double StingrayDirector::crashDropHeight() const { return std::max(55.0, std::min(580.0, crashCloudBase - 300)); }
double StingrayDirector::crashAltitude() const { return pos.y - crashContactHeight(); }
bool StingrayDirector::crashCameraActive() const { return sinking && crashElapsed() >= 0 && (crashT < 0 || sim->time < crashT + BURN_SEC); }

void StingrayDirector::debugStage(const std::string& next) {
  const StingrayParams& C = STINGRAY();
  if (!hull || !sim->result.empty() || sim->freeFlight) return;
  if (next == "end") { if (!hull->alive || sinking) return; revealed = true; sim->destroy(*hull, sim->player, "DEBUG"); return; }
  beamStop(); beam.shots = 0; warnGot = false; p4shots = 0;
  if (anzuScript == "hold" || anzuScript == "inbound") { wd.x = 15800; wd.z = -35300; }
  if (!anzuScript.empty()) { anzuScript = ""; wd.init = false; }
  place(0);
  p4LockUntil = jamBlockedUntil = blackoutUntil = -1; p3LockUntil = p3RestoreAt = p3UavAt = -1; p3NoBox = false; if (sim->cine() && sim->cine()->name == "repair") sim->setCine(std::nullopt);
  barT = -1; dmgOK = false; hpZero = false; f["p1uav"] = false;
  jam.on = false; ghosts.clear(); ripples.clear(); pend.clear(); sinking = false;
  endT = sprayT = seaT = crashT = -1; blastOffset.set(0, 0, 0);
  distKm = -1; distStep = C.base.startKm; confirmT = 0; phase = uavWave = hideBatch = 0; shadows.clear();
  for (Uav* u : uavAlive()) sim->destroy(*u->ac, nullptr, "DEBUG");
  for (BossPart* p : parts) {
    p->alive = true; p->hp = p->maxHp; p->destroyedAt = -1; p->spawned = false; p->tumble.set(0, 0, 0); p->blastDrift.set(0, 0, 0);
    SimEvent e = SimEvent::of("s2revive"); e.partUnit = p; sim->emit(std::move(e));
  }
  revealed = false;
  if (next == "search" || next == "reveal") {
    runs.clear(); clearScene();
    stage = "search"; cloaked = true; decloaks = 0;
    for (const char* k : { "m0", "brief", "w1c", "w1clear", "rvIn", "rvDr", "w2clear", "l1", "l2" }) f[k] = true;
    if (next == "search") { lostMark = pos; sub = "travel"; objective("INVESTIGATE", "前往 RAVEN 1 最後回報的位置"); }
    else { for (const char* k : { "trails", "g3", "outline", "ic4", "ic6", "ic8", "ic10" }) f[k] = true; intercepts = 10; startProbe(); say(Steps{ "09058", "09016", "09017", "09018", "09019" }); }
    return;
  }
  startBoss();
  const int n = next == "2" ? 2 : next == "3" ? 3 : next == "4" ? 4 : 1;
  if (n > 1) {
    hull->hp = hull->maxHp * C.phaseHp[size_t(n - 1)];
    barT = sim->time - BAR_SEC; dmgOK = true; f["p1uav"] = true;
    cloakForced = true; partsLive = true; for (BossPart* p : parts) if (p->part != "emitter") p->spawned = true;
    runs.clear(); clearScene();
    if (n == 2) enterP2(); else if (n == 3) { phase = 2; enterP3(); } else { phase = 3; enterP4(); }
  }
}

std::optional<StingrayDirector::SkimWobble> StingrayDirector::skimWobble() {
  if (!sinking || seaT < 0) return std::nullopt;
  const double s = std::max(0.0, std::min(sim->time - seaT, crashT >= 0 ? crashT - seaT : 1e9)), D = kPi / 180;
  auto ss = [](double a, double b, double x) { const double t = std::max(0.0, std::min(1.0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const double kick = std::min(1.0, s / 1);
  const double sway = 11 * D * kick * jsm::exp(-s / 11.2) * jsm::sin(2 * kPi * s / 7.2), sideDown = sway + 8 * D * ss(0.8, 6.5, s);
  const double bob = 4 * D * kick * jsm::exp(-s / 7.2) * jsm::sin(2 * kPi * s / 5.2 + 0.6), noseDown = bob + 4 * D * ss(1, 7.5, s);
  const double yaw = -(6 * D * ss(1.5, 8, s) + 2 * D * kick * jsm::exp(-s / 12) * jsm::sin(2 * kPi * s / 9.6 + 1.1));
  return SkimWobble{ -sideDown, -noseDown, yaw, sideDown, noseDown, s };
}
void StingrayDirector::place(double dt) {
  const StingrayParams& C = STINGRAY(); const auto& P = C.path;
  const bool splash = sinking && crashClr && crashElapsed() >= 0 && crashAltitude() < 1.5 * CRASH_FWD * jsm::tan(CRASH_DIVE) && sprayT < 0;
  if (sinking && !downADone && crashElapsed() > -0.5) crashStartT += dt;      // 艦長還沒講完：時間軸停在開始前 0.5 秒
  if (sinking) {
    const double elapsed = crashElapsed();
    if (elapsed >= 0 && !crashClr) { crashClr = true; sim->clearForCine(); crashDropH = std::max(60.0, CRASH_START_FT * 0.3048 - crashContactHeight()); }
    if (elapsed < 0) {
      const double hs = hypot2(vel.x, vel.z); double sp = vel.length(); if (sp == 0) sp = C.speed;
      if (hs > 1) { vel.x *= sp * jsm::cos(SINK_DIVE) / hs; vel.z *= sp * jsm::cos(SINK_DIVE) / hs; vel.y = -sp * jsm::sin(SINK_DIVE); }
      if (pos.y <= 300 && vel.y < 0) vel.y = 0;
      pos.addScaledVector(vel, dt);
    } else {
      const double H0 = crashDropH, D = H0 / jsm::tan(CRASH_DIVE), T = D / CRASH_FWD, fall = std::min(1.0, elapsed / T);
      pos.copy(crashPoint).addScaledVector(crashHeading, -D * (1 - fall));
      if (fall < 1) {
        pos.y = crashContactHeight() + H0 * (1 - fall);
        vel.copy(crashHeading).multiplyScalar(CRASH_FWD).setY(-CRASH_FWD * jsm::tan(CRASH_DIVE));
      } else {
        if (seaT < 0) seaT = sim->time;
        const double skim = std::min(8.0, sim->time - seaT), v0 = CRASH_FWD, kk = 2 * v0 / 64;
        pos.addScaledVector(crashHeading, v0 * skim - kk * skim * skim * skim / 6);
        pos.y = crashContactHeight() * (1 - skim / 8);
        if (crashT < 0 && skim >= 8) crashBoom();
        const double submerged = crashT < 0 ? 0 : std::min(1.0, (sim->time - crashT) / 30);
        if (crashT >= 0) { pos.y = -100 * submerged; vel.set(0, -100.0 / 30, 0); }
        else vel.copy(crashHeading).multiplyScalar(std::max(0.0, CRASH_FWD - (CRASH_FWD / 32) * skim * skim)).setY(-crashContactHeight() / 8);
      }
    }
  } else {
    Wd& W = wd;
    if (anzuScript == "hold") {
      if (!holdInit) { holdInit = true; W.x = WANDER.R; W.z = -85000; W.h = 0; }
      W.h += (C.speed / WANDER.R) * dt; W.x += jsm::sin(W.h) * C.speed * dt; W.z += jsm::cos(W.h) * C.speed * dt;
    } else if (anzuScript == "inbound" || anzuScript == "east") {
      if (anzuScript == "east") {
        const double want = jsm::atan2(jsm::sin(95 * DEG), -jsm::cos(95 * DEG)), d = wrap(want - W.h);
        W.h += jsSign(d) * std::min(std::fabs(d), (C.speed / WANDER.R) * dt);
        if (W.x > 30000) { anzuScript = ""; W.init = false; }
      }
      W.x += jsm::sin(W.h) * C.speed * dt; W.z += jsm::cos(W.h) * C.speed * dt;
    } else wander(dt);
    const double targetAlt = stage == "reveal" || stage == "boss" ? P.bossAlt : P.alt;
    alt += jsSign(targetAlt - alt) * std::min(std::fabs(targetAlt - alt), 60 * dt);
    pos.set(W.x, alt, W.z);
    vel.set(jsm::sin(W.h) * C.speed, 0, jsm::cos(W.h) * C.speed);
  }
  const double emp = hull ? sim->nukeInterference(*hull) : 0;
  const Vector3* gust = emp > 0 ? &sim->nukeGust(*hull, dt) : nullptr;
  const double disturbance = std::sqrt(emp);
  if (hull && !sinking) {
    Vector3& drift = hull->blastDrift;
    blastOffset.multiplyScalar(jsm::exp(-dt * 0.18)).addScaledVector(drift, dt);
    pos.add(blastOffset); vel.add(drift); drift.multiplyScalar(jsm::exp(-dt * 1.35));
    if (gust) { pos.x += gust->y * disturbance * 16; pos.y += gust->x * disturbance * 12; }
  }
  const Vector3& heading = sinking && crashElapsed() >= 0 ? crashHeading : vel;
  const double head = jsm::atan2(heading.x, -heading.z);
  const double pitch = sinking ? (crashElapsed() < 0 ? (vel.y < 0 ? -SINK_DIVE : 0) : -0.3 * std::min(1.0, std::max(0.0, crashElapsed() / std::max(1.0, crashDropH / jsm::tan(CRASH_DIVE) / CRASH_FWD)))) : 0;
  const Vector3 G0 = gust ? *gust : Vector3(), tb = hull ? hull->tumble : Vector3();
  quat.setFromEuler(Euler(pitch + G0.x * disturbance * 0.14 + tb.x * 0.18, -head + G0.y * disturbance * 0.18 + tb.y * 0.18, G0.z * disturbance * 0.27 + tb.z * 0.25, Euler::YXZ));
  if (sinking && crashElapsed() >= 0) {
    const auto w = skimWobble();      // 碰海的瞬間擺動、翻轉、失去平衡
    quat.setFromEuler(Euler(pitch + (w ? w->pitch : 0), -head + (w ? w->yaw : 0), w ? w->roll : 0, Euler::YXZ));
    Wob& W = wob;
    if (w && crashT < 0 && dt > 0) {
      const double sdV = (w->sideDown - W.sd) / dt, ndV = (w->noseDown - W.nd) / dt, D = kPi / 180;
      auto slap = [&](double side, double amt) {
        SimEvent e = SimEvent::of("s2slap"); Vector3 p(side * 190 * STINGRAY_SIZE, 0, side == 0 ? STINGRAY_NOSE()[2] : 45 * STINGRAY_SIZE), out(side, 0, side == 0 ? -1 : 0);
        e.pos = p.applyQuaternion(quat).add(pos).setY(0); e.out = out.applyQuaternion(quat).setY(0).normalize(); e.amt = amt; e.side = side; e.vel = vel; sim->emit(std::move(e));
      };
      if (W.sdV > 0 && sdV <= 0 && w->sideDown > 2 * D) slap(1, std::min(1.0, w->sideDown / (16 * D)));
      if (W.sdV < 0 && sdV >= 0 && w->sideDown < -2 * D) slap(-1, std::min(1.0, -w->sideDown / (16 * D)));
      if (W.ndV > 0 && ndV <= 0 && w->noseDown > 1.5 * D) slap(0, std::min(1.0, w->noseDown / (8 * D)) * 0.7);
      W.sdV = sdV; W.ndV = ndV;
    }
    if (w) { W.sd = w->sideDown; W.nd = w->noseDown; } else W = Wob();
  }
  if (splash) {
    sprayT = sim->time;
    Vector3 nose(STINGRAY_NOSE()[0], STINGRAY_NOSE()[1], STINGRAY_NOSE()[2]);
    SimEvent e = SimEvent::of("s2splash"); e.pos = nose.applyQuaternion(quat).add(pos).setY(0); sim->emit(std::move(e));
  }
  fwd.set(0, 0, -1).applyQuaternion(quat);
  auto set = [&](BossPart* p) {
    p->state.pos.copy(p->local).applyQuaternion(quat).add(pos);
    p->state.vel.copy(vel); p->state.speed = C.speed; p->state.fwd.copy(fwd); p->state.quat.copy(quat);
  };
  for (BossPart* p : parts) set(p);
  for (BossPart* p : proxies) set(p);
}

double StingrayDirector::beamFadeSec() const { return STINGRAY().beam.fadeSec; }
void StingrayDirector::beamLineTo(const Vector3& point, Vector3& origin, Vector3& dir) {
  origin.copy(core->local).applyQuaternion(quat).add(pos);
  dir.subVectors(point, origin).normalize();
  beamSource(dir, origin);
}
void StingrayDirector::beamShift(Vector3& origin, const Vector3& dir, Vector3* aim) {
  const double ox = origin.x, oy = origin.y, oz = origin.z;
  beamSource(dir, origin);
  if (aim) aim->set(aim->x + origin.x - ox, aim->y + origin.y - oy, aim->z + origin.z - oz);
}
Vector3& StingrayDirector::beamSource(const Vector3& direction, Vector3& out) {
  const Vector3& anchor = core->local;
  beamInverse.copy(quat).invert(); beamRay.copy(direction).applyQuaternion(beamInverse);
  double distance = SHOCK_ORIGIN_CLEARANCE();
  for (const auto& h : BEAM_HULL()) {
    beamHullDelta.set(h[0], h[1], h[2]).sub(anchor);
    const double along = beamHullDelta.dot(beamRay), clearance = h[3] + SHOCK_ORIGIN_CLEARANCE();
    const double disc = clearance * clearance - (beamHullDelta.lengthSq() - along * along);
    if (disc >= 0) distance = std::max(distance, along + std::sqrt(disc));
  }
  return out.copy(anchor).applyQuaternion(quat).add(pos).addScaledVector(direction, distance);
}

// ------------------------------------------------------------------ 每一幀
void StingrayDirector::update(double dt) {
  S2STATE().hullY = pos.y;
  const double t = sim->time;
  if (sim->freeFlight) return;
  place(dt);
  if (beam.firing) beamShift(beam.origin, beam.dir, &beam.aimPoint);
  else if (seq == "charge") beamLineTo(beam.aimPoint, beam.origin, beam.dir);
  if (!sim->result.empty()) return;
  if (cruiseAt > 0 && t >= cruiseAt) setMusic(1);
  if (w1Music && stage == "wave1" && anyInHud(*sim->player, *w1Music)) { w1Music.reset(); setMusic(3); }
  Aircraft& pl = *sim->player;
  const double k = std::min(1.0, dt / 0.9), ck = cloaked ? 1 - partialReveal() : 0;
  cloakK += (ck - cloakK) * k;
  if (std::fabs(ck - cloakK) < 0.004) cloakK = ck;
  for (BossPart* p : parts) {
    p->cloakT = cloaked || !revealed ? 1 : 0; p->hidden = cloaked || !revealed || !partAllowed(*p);
    const bool showBox = revealed && !cloaked && !p3NoBox && partAllowed(*p) && (p == hull || p == pl.target || p->pos().distanceToSquared(pl.pos()) < 3600.0 * 3600);
    p->boxA += ((showBox ? 1 : 0) - p->boxA) * std::min(1.0, dt / 0.35);
    if (p->boxA < 0.02) p->boxA = 0;
    if (p->boxA > 0.98) p->boxA = 1;
    p->arrowA = p->boxA;
  }
  const bool solid = hull->spawned && (hull->alive || (sinking && !crashCameraActive()));
  for (BossPart* p : proxies) { p->spawned = solid; p->hidden = !revealed; }
  lasers.erase(std::remove_if(lasers.begin(), lasers.end(), [t](const auto& l) { return !(l->until > t); }), lasers.end());
  for (auto& l : lasers) if (l->from && l->off) { if (!l->from->alive) { l->until = 0; continue; } l->s.copy(l->from->pos()); l->e.copy(l->from->pos()).add(*l->off); }
  if (t > cleanT) {
    cleanT = t + 5;
    for (int i = int(uavs.size()) - 1; i >= 0; i--) {
      Uav& u = uavs[size_t(i)];
      if (u.ac->alive) continue;
      if (!u.deadT || *u.deadT == 0) { u.deadT = t; continue; }
      if (t - *u.deadT < 12) continue;
      const auto it = std::find(sim->aircraft.begin(), sim->aircraft.end(), u.ac); if (it != sim->aircraft.end()) { sim->aircraft.erase(it); sim->totalEnemies--; }
      uavs.erase(uavs.begin() + i);
    }
  }
  driveWings();
  if (updateCine()) return;      // 登場演出中只照航線飛
  tickRuns(dt);
  if (stage == "intro" || stage == "wave1" || stage == "gap" || stage == "wave2" || stage == "raven") flowEarly(dt);
  else if (stage == "search") flowSearch(dt);
  else if (stage == "boss") updateBoss(dt);
  else if (stage == "end") {
    if (t >= T0("downMusic", 1e9) && once("downMusic")) setMusic(12);
    if (crashT >= 0 && !crashCameraActive() && once("downMusicEnd")) setMusic(1, 8);
    if (crashT >= 0 && !crashCameraActive() && once("downC")) say(Steps{ 1, "downC" }, Opt().Pr(0).End([this] { f["epilogue"] = true; t0["epilogue"] = sim->time; }));
    if (directorHold) {}
    else if (crashT >= 0 && t >= crashT + 35 && F("epilogue") && t >= T0("epilogue", 0) + 3) sim->endMission("victory", "Stingray 擊墜");
    else if (crashT >= 0 && t >= crashT + 150) sim->endMission("victory", "Stingray 擊墜");      // 保險：對話卡住時最多等 150 秒
  }
  updateIntercept(dt);
  updateDefense(dt);
  updateUavGuard();
  updateUavDoom();
  updateShadowHits();
  if (pl.target && pl.target->bossPart && cloaked) { pl.target = nullptr; pl.weapons->locks.clear(); }
  if (pl.target && pl.target->bossPart && pl.pos().y < pos.y) { pl.target = nullptr; pl.weapons->locks.clear(); }
}

// ------------------------------------------------------------------ v10 的流程
double StingrayDirector::nearAlly(const Vector3& p) { double d = 1e9; for (Aircraft* a : sim->allies()) if (a->active() && a->slot != "raven") d = std::min(d, a->pos().distanceTo(p)); return d; }
double StingrayDirector::hullDist(const Aircraft& a) { double d = 1e9; for (BossPart* h : proxies) d = std::min(d, h->pos().distanceTo(a.pos()) - h->radius()); return std::max(0.0, d); }
int StingrayDirector::coolingCount() const { const double t = sim->time; int n = 0; for (const BossPart* p : parts) if (p->part == "ciws" && (!p->alive || p->icd > t)) n++; return n; }
double StingrayDirector::partialReveal() { if (!cloaked || allCiwsDead() || (stage == "boss" && !partsLive)) return 0; const int n = coolingCount(); return n >= 4 ? 0.75 : n == 3 ? 0.5 : n == 2 ? 0.25 : 0; }
bool StingrayDirector::allCiwsDead() const { return std::none_of(parts.begin(), parts.end(), [](const BossPart* p) { return p->part == "ciws" && p->alive; }); }
std::vector<Aircraft*> StingrayDirector::wings() { std::vector<Aircraft*> v; for (const char* k : { "wing1", "wing2", "wing3" }) if (Aircraft* w = wing(k)) v.push_back(w); return v; }
Missile* StingrayDirector::wingShot(Aircraft* w, double) {
  if (!w || !w->active()) return nullptr;
  Vector3 from(w->pos()); from.addScaledVector(w->state.fwd, 12);
  Vector3 aim(pos);
  for (int k = 0; k < 3; k++) { const double tt = aim.distanceTo(from) / 650; aim.copy(pos).addScaledVector(vel, tt); }
  aim.y += 40;
  Missile* m = sim->make<Missile>(WEAPONS("MSL"), w, nullptr, from, sim);
  m->dir.subVectors(aim, from).normalize(); m->speed = 600; sim->missiles.push_back(m);
  SimEvent e = SimEvent::of("launch"); e.owner = w; e.missile = m; e.weapon = WEAPONS("MSL"); sim->emit(std::move(e));
  return m;
}
int StingrayDirector::recentIntercepts(Aircraft& a, double win) {
  const auto it = icptOf.find(&a); if (it == icptOf.end()) return 0;
  auto& L = it->second; const double t = sim->time; while (!L.empty() && L[0] < t - win) L.erase(L.begin()); return int(L.size());
}
std::vector<Aircraft*> StingrayDirector::dronesOf90() const { std::vector<Aircraft*> v; for (const Uav& u : uavs) if (u.ac->alive && u.ac->wave == 90) v.push_back(u.ac); return v; }

void StingrayDirector::flowEarly(double) {
  Aircraft* pl = sim->player; const double t = sim->time;
  if (stage == "intro") {
    if (sim->roster.settings.d02Search && once("skip")) { skipToSearch(); return; }
    if (once("m0")) setMusic(1);
    if (t > 4 && once("brief")) briefRun = say("brief");
    if (t > 40 && (!talking(briefRun) || t > 80)) startWave(0);
    return;
  }
  if (stage == "wave1") {
    std::vector<Aircraft*> w, live; for (Aircraft* e : sim->enemies()) if (e->wave == 1) { w.push_back(e); if (e->alive) live.push_back(e); }
    if (t - T0("wave", 0) > 2 && once("w1c")) say("w1Contact", Opt().Ok([this, live] { return !engaged(live, 9000); }));
    if (!live.empty() && minOf(live, [&](Aircraft& e) { return nearAlly(e.pos()); }) < 15000 && once("w115")) say("w1At15", Opt().Ok([this, live] { return !engaged(live, 8000); }));
    if (live.size() == 2 && once("w1two")) say("w1Two");
    if (!w.empty() && live.empty() && once("w1clear")) { stage = "gap"; t0["e1"] = t; say("e1"); battleOver(); }
    return;
  }
  if (stage == "gap") {
    const double e = t - T0("e1", 0);
    if (e > 58 && once("rvIn")) say("ravenIn");
    if (e > 100 && once("rvDr")) say(Steps{ "03008", "03009", "03010B", RunStep([this] { ravenChased(); return true; }), "03011", "03012", "03013D", "03014", "03015" });
    return;
  }
  auto w2Live = [this] { std::vector<Aircraft*> v; for (Aircraft* x : sim->enemies()) if ((x->wave == 2 || x->wave == 90) && x->alive) v.push_back(x); return v; };
  if (stage == "wave2") {
    Aircraft* rv_ = raven; auto drones = dronesOf90();
    checkRavenTakeover();
    updateHoldBack(drones);
    const double gap = rv_ && !drones.empty() ? minOf(drones, [&](Aircraft& d) { return d.pos().distanceTo(rv_->pos()); }) : 1e9;
    if (rv_ && rv_->active() && !F("ravenPass") && (gap < 6500 || t - T0("wave", 0) > 45) && once("rvCl")) {
      say("ravenClose", Opt().Ok([this, w2Live] { return !F("ravenPass") && raven && nearAlly(raven->pos()) > 9000 && !engaged(w2Live(), 8000); }));
      ravenTo(0, 0, 20000, 300, [pl] { return pl->pos(); });
    }
    if (!drones.empty() && minOf(drones, [&](Aircraft& d) { return nearAlly(d.pos()); }) < 22000 && once("w2f")) {
      auto w2Dead = [this] { int n = 0; for (Aircraft* x : sim->enemies()) if ((x->wave == 2 || x->wave == 90) && !x->alive) n++; return n; };
      say("w2Front", Opt().Ok([this, w2Live] { return !engaged(w2Live(), 7000); }).End([this, w2Dead] { const int dead0 = w2Dead(); say(Steps{ 8, "w2FrontB" }, Opt().Ok([w2Dead, dead0] { return w2Dead() == dead0; })); }));
    }
    if (rv_ && rv_->active() && !F("ravenPass") && nearAlly(rv_->pos()) < 8000) {      // 8 km 內就交接
      f["ravenPass"] = true; say("w2Pass"); ravenNorth();
      for (Uav& u : uavs) if (u.ac->ai) u.ac->ai->retargetTimer = 0;
    }
    const auto all = w2Live(); std::vector<Aircraft*> fighters; for (Aircraft* x : all) if (x->wave == 2) fighters.push_back(x);
    if (F("w2f") && !fighters.empty() && minOf(fighters, [&](Aircraft& x) { return nearAlly(x.pos()); }) < 8000 && once("w2f8")) say("w2Fighters");
    if (all.size() == 4 && once("w2four")) say("w2Four");
    if (all.empty() && once("w2clear")) {
      stage = "raven"; t0["e2"] = t; say("e2"); battleOver();
      if (rv_ && !F("ravenPass")) { f["ravenPass"] = true; ravenNorth(); }
      planRavenLoss();
    }
    return;
  }
  // 'raven'：lost2 講完 → 雜訊、失聯；標記、任務提示、ANZU 進場都等 05021D 那一句
  const double e = t - T0("e2", 0);
  if (e > 15 && once("l1")) say("lost1");
  if (e > 27 && once("l2")) say("lost2", Opt().End([this] {
    SimEvent ev = SimEvent::of("s2static"); ev.sec = 2; sim->emit(std::move(ev));
    ravenGone(true);
    setMusic(10);
    Steps steps = V().at("lost3");
    // JS：splice(indexOf('05021D'), 0, …)；找不到時 -1 = 插在最後一個前面
    auto it = std::find_if(steps.begin(), steps.end(), [](const RunStep& s) { return s.kind == RunStep::Kind::Key && s.key == "05021D"; });
    if (it == steps.end() && !steps.empty()) --it;
    steps.insert(it, RunStep([this] { markLost(); return true; }));
    say(steps);
    stage = "search"; sub = "travel"; cloaked = true; jam.next = 20;
  }));
}
void StingrayDirector::ravenNorth() { if (raven) ravenTo(raven->pos().x * 0.5, -ARENA_HALF - 40000, 20000, 340); }
void StingrayDirector::markLost() {
  lostMark = Vector3(lossPoint.x, FT20K, lossPoint.z);
  objective("INVESTIGATE", "前往 RAVEN 1 最後回報的位置");
  if (anzuScript == "hold") { wd.h = jsm::atan2(jsm::sin(160 * DEG), -jsm::cos(160 * DEG)); wd.x = lossPoint.x; wd.z = lossPoint.z; wd.init = true; wd.tw = 0; wd.guard = 0; anzuScript = "east"; }
}
bool StingrayDirector::engaged(const std::vector<Aircraft*>& list, double range) {
  if (list.empty()) return false;
  for (Aircraft* e : list) if (nearAlly(e->pos()) < range) return true;
  for (Missile* m : sim->missiles) if (m->alive && m->target && ((m->owner->faction == "enemy" && has(list, m->owner) && m->target->slot != "raven") || (m->owner->faction == "ally" && has(list, m->target)))) return true;
  return false;
}
void StingrayDirector::ravenChased() {
  Aircraft* pl = sim->player; const double x = D02_POS.chase.x, z = D02_POS.chase.z;
  spawnRaven(x, z, 20000, headDeg(pl->pos().x - x, pl->pos().z - z));
  ravenTo(0, 0, 20000, 300, [pl] { return pl->pos(); });
  startWave(1);
}
void StingrayDirector::planRavenLoss() { lossPoint.set(D02_POS.lost.x, 0, D02_POS.lost.z); }

void StingrayDirector::flowSearch(double dt) {
  Aircraft* pl = sim->player; const double t = sim->time;
  updateJam(dt);
  if (distKm >= 0) updateDistance(dt);
  const double dAnzu = pl->alive ? hullDist(*pl) : 1e9;
  if (sub == "travel") {
    if (jam.count > 0 && once("jam1")) say("jam1");
    if (lostMark && pl->alive && dH(pl->pos(), *lostMark) < 3000) { sub = "search"; t0["search"] = t; say("arrive"); }
    if (dAnzu < TRAIL_SEE) startTrails();
  } else if (sub == "search") {
    const double st = t - T0("search", 0); const auto far = [this] { return hullDist(*sim->player) > TRAIL_SEE; };
    if (st > 40 && dAnzu > TRAIL_SEE && once("s40")) say("search40", Opt().Ok(far));
    if (st > 90 && dAnzu > TRAIL_SEE && once("s90")) say("search90", Opt().Ok(far));
    if (dAnzu < TRAIL_SEE) startTrails();
  } else if (sub == "trails") { if (F("trailsSaid") && dAnzu < GLASS_SEE) startGlass(); }
  else if (sub == "probe") updateProbe(dt);
  else if (sub == "analyze") {
    // 近距離分析：機體表面 1,000 ft 內，而且在 HUD 裡（離畫面中央 25° 內），中斷就歸零
    BossPart* nearest = nullptr; double nd = 1e9;
    for (BossPart* h : proxies) { const double d = h->pos().distanceTo(pl->pos()) - h->radius(); if (d < nd) { nd = d; nearest = h; } }
    const Vector3 dir = sim->viewDir ? *sim->viewDir : pl->state.fwd; Vector3 v;
    const bool inHud = nearest && v.subVectors(nearest->pos(), pl->pos()).normalize().dot(dir) > jsm::cos(25 * DEG);
    const bool ok = pl->alive && nd < 1000 * 0.3048 && inHud;
    if (ok && once("anIn")) say("anIn");
    if (ok) {
      analyzeT += dt;
      if (analyzeT >= ANALYZE_SEC / 2 && once("an50")) say("an50");
      if (analyzeT >= ANALYZE_SEC) { sub = "ident"; say("anDone"); say("ident", Opt().End([this] { startProbe(); })); }
    } else if (analyzeT > 0.3) {
      analyzeT = 0;
      if (anLostN++ == 0) say("anLost1");
      else if (mathRandom() < 0.6) { const char* id = mathRandom() < 0.5 ? "08022" : "08023"; sayOne({ id }, 8, "anLost"); }
    } else analyzeT = 0;
  }
}
void StingrayDirector::startTrails() {
  if (sub == "trails" || !once("trails")) return;
  sub = "trails"; ghosts.clear();
  say("trails", Opt().End([this] { f["trailsSaid"] = true; objective("APPROACH TRAILS", "接近雲頂上的航跡"); }));
}
/** King 試射被雷射攔截 → Bishop 也射一發、迷彩減弱 → 回報 Spoiler → 主角靠近收集資料；到位才射，攔截後才接下一句 */
void StingrayDirector::startGlass() {
  if (!once("glass")) return;
  Aircraft* king = wing("wing2"); if (!king) king = wing("wing1"); if (!king) king = wing("wing3");
  Aircraft* bishop = nullptr; for (const char* k : { "wing1", "wing3", "wing2" }) { Aircraft* w = wing(k); if (w && w != king) { bishop = w; break; } }
  std::map<std::string, double> task; if (king) task[king->slot] = 0; if (bishop) task[bishop->slot] = -1;
  trailTask = task;
  const auto gone = [](Missile* m) { return RunStep([m] { return !m || !m->alive; }); };
  say(Steps{ "glass", RunStep([this, king] { return !king || atStation(*king); }), "07023" }, Opt().End([=, this] {
    Missile* m1 = scriptShot(king);
    say(Steps{ gone(m1), "shot1", RunStep([this, bishop] { return !bishop || atStation(*bishop); }), "07025" }, Opt().End([=, this] {
      Missile* m2 = scriptShot(bishop, -1);
      say(Steps{ gone(m2), "shot2" }, Opt().End([this] {
        trailTask.reset(); sub = "approach"; f["g3"] = true;
        say("collect", Opt().End([this] { sub = "analyze"; analyzeT = 0; objective("TRACK TARGET", "照準目標：1,000 ft 內讓目標留在 HUD 10 秒"); }));
      }));
    }));
  }));
}
void StingrayDirector::rollProbeAng(const std::string& slot) {
  const double a = rnd(35, 100), b = slot == "wing3" ? rnd(-30, 30) * DEG : 0;
  probeAng[slot] = (slot == "wing1" ? 1 : slot == "wing2" ? -1 : 0) * a * DEG + b;
}
const Vector3* StingrayDirector::stationOf(Aircraft& w) {
  std::optional<double> ang;
  const auto probe = [&] { if (!probeAng.count(w.slot)) rollProbeAng(w.slot); return probeAng[w.slot]; };
  if (stage == "search" && sub == "trails" && trailTask && trailTask->count(w.slot)) ang = (*trailTask)[w.slot] * 40 * DEG;
  else if (stage == "search" && sub == "probe") ang = probe();
  else if (stage == "boss" && !sinking && baitHelp.count(&w)) ang = probe();
  if (!ang) {
    const auto it = ciwsTask.find(&w);
    if (stage == "boss" && phase >= 4 && !sinking && it != ciwsTask.end() && it->second.ciws->alive) {
      Vector3 up(0, 1, 0); up.applyQuaternion(quat);
      return &_st.copy(it->second.ciws->pos()).addScaledVector(fwd, -1500).addScaledVector(up, 300);
    }
    return nullptr;
  }
  const double bx = -fwd.x, bz = -fwd.z, c = jsm::cos(*ang), sn = jsm::sin(*ang); double l = hypot2(bx, bz); if (l == 0) l = 1;
  const double dx = (bx * c - bz * sn) / l, dz = (bx * sn + bz * c) / l;
  return &_st.set(pos.x + dx * 3000, pos.y + 450, pos.z + dz * 3000);
}
bool StingrayDirector::atStation(Aircraft& w) { const Vector3* st = stationOf(w); return st && w.pos().distanceTo(*st) < 1000 && w.pos().y > pos.y + 100 && w.pos().distanceTo(pos) < 7000; }
void StingrayDirector::driveWings() {
  for (const char* k : { "wing1", "wing2", "wing3" }) {
    Aircraft* w = wing(k); AIController* ai = w ? w->ai.get() : nullptr; if (!ai) continue;
    const Vector3* st = stationOf(*w);
    if (!st) { ai->scriptGo.reset(); continue; }
    if (!ai->scriptGo) ai->scriptGo.emplace();
    auto& g = *ai->scriptGo; g.pos.copy(*st); g.vel.copy(vel);
    if (stage == "search" && (sub == "trails" || sub == "probe") && w->pos().distanceTo(*st) > 1200) {      // 趕往試射位置：主角＋0.5 馬赫
      const double v = sim->player->state.speed + 170;
      if (w->state.speed < v) { w->state.speed = v; w->state.vel.copy(w->state.fwd).multiplyScalar(v); }
    }
    const auto it = ciwsTask.find(w);
    g.look = it != ciwsTask.end() ? it->second.ciws->pos() : pos; g.gun = nullptr; g.hasGun = true;
  }
}
Missile* StingrayDirector::scriptShot(Aircraft* w, double side) { Missile* m = wingShot(w, side); if (m) m->s2Script = true; return m; }
void StingrayDirector::startProbe() {
  sub = "probe"; t0["probe"] = sim->time; lastIcptT = sim->time;
  objective("STOP ANZU", "阻止 ANZU：讓雷射攔截飛彈，削弱光學迷彩");
  say("probe");
  for (const char* k : { "wing1", "wing2", "wing3" }) t0[std::string("ws:") + k] = sim->time + rnd(12, 22);
}
void StingrayDirector::updateProbe(double) {
  const double t = sim->time; const int n = intercepts;
  for (const std::string k : { "wing1", "wing2", "wing3" }) {
    Aircraft* w = wing(k); if (!w) continue;
    if (n < 10 && t > T0("ws:" + k, 0) && atStation(*w)) { t0["ws:" + k] = t + rnd(15, 25); wingShot(w); rollProbeAng(k); }
  }
  if (n >= 10 && playerFired) { playerFired = false; const auto ws = wings(); for (size_t i = 0; i < ws.size(); i++) t0["vol:" + ws[i]->slot] = t + 1 + double(i) * 0.9 + rnd(0, 0.6); }
  for (Aircraft* w : wings()) { const double at = T0("vol:" + w->slot, 0); if (at != 0 && t >= at && atStation(*w)) { t0["vol:" + w->slot] = 0; wingShot(w); } }
  if (n >= 4 && once("ic4")) say("ic4");
  if (n >= 6 && once("ic6")) say("ic6");
  if (n >= 8 && once("ic8")) say("ic8");
  if (coolingCount() >= 2 && F("g3") && once("outline")) outlineRun = say("outline");
  if (n >= 10 && once("ic10")) say("ic10", Opt().End([this] { say(Steps{ RunStep([this] { return F("outline") && !talking(outlineRun); }), "ic10b" }, Opt().End([this] { f["ic10done"] = true; })); }));
  if (n < 10 && t - lastIcptT > 120) { lastIcptT = t; const char* id = mathRandom() < 0.5 ? "09020" : "09021"; sayOne({ id }); }
  updateEstimates();
  updateBait();
  if (coolingCount() >= 5 && F("ic10done")) startBoss();      // 五座同時冷卻 → 迷彩解除、第一次現身
}

// ------------------------------------------------------------------ 自動飛行照劇本的目標
void StingrayDirector::behindAt(double dist, double high, Vector3& out) const { Vector3 up(0, 1, 0); up.applyQuaternion(quat); out.set(pos.x - fwd.x * dist + up.x * high, pos.y - fwd.y * dist + up.y * high, pos.z - fwd.z * dist + up.z * high); }
std::optional<PilotGoal> StingrayDirector::pilotGoal() {
  const Aircraft& pl = *sim->player; const double A = sim->roster.settings.altitude, t = sim->time;
  const auto go = [](const Vector3& p, double r, const std::string& note) { PilotGoal g; g.mode = "go"; g.pos = p; g.radius = r; g.note = note; return g; };
  const auto shadow = [&](double dist, double high, const std::string& note) { PilotGoal g; g.mode = "shadow"; behindAt(dist, high, g.pos); g.vel = vel; g.note = note; return g; };
  if (stage == "intro") return go(Vector3(-30000, A, 0), 4000, "PATROL EAST STRAIT");
  if (stage == "wave1") return go(Vector3(w1c.x, A, w1c.z), 4000, "SWEEP");
  if (stage == "gap") return t - T0("e1", t) > 35 ? go(Vector3(0, A, -ARENA_HALF * 0.5), 5000, "PATROL NORTH") : go(Vector3(pl.pos().x, A, pl.pos().z), 4000, "HOLD");
  if (stage == "wave2") {
    const Aircraft* r = raven && raven->active() ? raven : nullptr; if (!r) return std::nullopt;
    Vector3 side; side.crossVectors(r->state.fwd, Vector3(0, 1, 0)).normalize(); const Vector3& ff = r->state.fwd;
    PilotGoal g; g.mode = "shadow"; g.pos.set(r->pos().x - ff.x * 900 + side.x * 500, r->pos().y + 150, r->pos().z - ff.z * 900 + side.z * 500); g.vel = r->vel(); g.note = "ESCORT RAVEN 1";
    const double lim = ARENA_HALF - 5000; g.pos.x = std::max(-lim, std::min(lim, g.pos.x)); g.pos.z = std::max(-lim, std::min(lim, g.pos.z));      // 護送時不跟出地圖
    return g;
  }
  if (stage == "raven") return go(Vector3(lossPoint.x - 15000, A, lossPoint.z + 22000), 5000, "HOLD NORTH");
  if (stage != "search") return std::nullopt;
  if (sub == "travel" && lostMark) { const double k = std::max(0.0, 1 - 1500 / std::max(1.0, hypot2(lostMark->x, lostMark->z))); return go(Vector3(lostMark->x * k, FT20K, lostMark->z * k), 1500, "TO RAVEN 1 LAST POSITION"); }
  if (sub == "search" && lostMark) {
    const double st = t - T0("search", t);
    if (st > 30) return shadow(4500, 400, "SEARCH: FOLLOW SPOILER CUE");
    const double a = st * 0.12, r = 2000 + st * 120;
    return go(Vector3(lostMark->x + jsm::sin(a) * r, FT20K, lostMark->z - jsm::cos(a) * r), 400, "SEARCH PATTERN");
  }
  if (sub == "trails" || sub == "ident") return shadow(sub == "ident" ? 1800 : F("trailsSaid") ? 3000 : 8000, 400, sub == "ident" ? "STAND BY" : F("trailsSaid") ? "APPROACH TRAILS" : "OBSERVE TRAILS");
  if (sub == "approach") return shadow(F("g3") ? 1100 : 2400, 250, "APPROACH");
  if (sub == "analyze") {
    BossPart* rear = nullptr; double rd = 1e9; Vector3 v;
    for (BossPart* h : proxies) { const double d = v.subVectors(h->pos(), pos).dot(fwd); if (d < rd) { rd = d; rear = h; } }
    if (!rear) return std::nullopt;
    const Vector3& p = rear->pos(); const double k = rear->radius() + 200; Vector3 up(0, 1, 0); up.applyQuaternion(quat);
    PilotGoal g; g.mode = "analyze"; g.pos.set(p.x - fwd.x * k + up.x * 45, p.y - fwd.y * k + up.y * 45, p.z - fwd.z * k + up.z * 45); g.vel = vel; g.look = p; g.note = "ANALYZE"; return g;
  }
  if (sub == "probe") {
    static const int BEAR[5] = { 0, 60, -60, 110, -110 };      // 都在後半圈換方位
    const int b = BEAR[probeShots % 5]; const double a = jsm::atan2(fwd.x, -fwd.z) + kPi + b * DEG, d = 2600;
    PilotGoal g; g.mode = "probe"; g.pos.set(pos.x + jsm::sin(a) * d, pos.y + 350, pos.z - jsm::cos(a) * d); g.vel = vel; g.look = pos; g.note = "PROBE FROM BEARING " + std::to_string(b); return g;
  }
  return std::nullopt;
}

} // namespace sim
} // namespace azr
