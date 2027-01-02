// src/game/Director.ts 的實作：劇情導演（逐行對照；比對見 tools/ue/story_parity_test.cpp）
//   和網頁版一樣：不替玩家飛、不傳送敵機、沒有「時間到就硬觸發」；只決定何時進場、優先打誰、說哪一句、播哪一首
#include "AzrDirector.h"
#include "AzrAIController.h"
#include "AzrHudRange.h"
#include "AzrSim.h"
#include "AzrTerrain.h"
#include <algorithm>

namespace azr {
namespace sim {

using json::Value;
using director_detail::LINE_WHO;
namespace director_detail {
const std::vector<std::string>& SLOTS() { static const std::vector<std::string> v = { "wing1", "wing2", "wing3" }; return v; }
std::string LINE_WHO(const std::string& id) { const Value* l = LINES().find(id); return l && (*l)["w"].isString() ? (*l)["w"].asString() : std::string(); }
}
/** 腳本裡 enabled: false 的區塊 */
static bool off(const Value& v) { return v["enabled"].isBool() && !v["enabled"].asBool(); }
/** 開著的區塊；關掉或沒寫 → nullptr */
static const Value* on(const Value& v) { return v.truthy() && !off(v) ? &v : nullptr; }
static bool has(const std::vector<Aircraft*>& v, const Aircraft* a) { return a && std::find(v.begin(), v.end(), a) != v.end(); }
static double dist(const Aircraft& a, const Aircraft& b) { return a.pos().distanceTo(b.pos()); }

Director::Director(Sim& s) : sim(&s) {
  if (MissionStore::loaded()) S = missionScript();
  story = s.roster.settings.story;
  for (size_t i = 0; i < s.roster.waves.size() && cerbWave < 0; i++) for (const auto& u : s.roster.waves[i].units) {
    std::string p = u.pilot.value_or(""); for (char& c : p) if (c >= 'a' && c <= 'z') c = char(c - 32);
    if (p == "TYRANT") { cerbWave = int(i) + 1; break; }
  }
}
double Director::num(const Value& b, const std::string& k, double def) {
  if (!b.isObject()) return def;
  const Value* v = b.asObject().find(k); if (!v) return def;
  const double d = v->toNumber(); return std::isfinite(d) ? d : def;
}
double Director::firstWaveAt() const { const double v = num(S["waves"], "firstAt", 30); return (v >= 0 ? v : 30) + introSec(); }
double Director::introSec() const { const Value* c = cineCfg("intro"); return story && c ? std::max(0.0, num(*c, "sec", 10)) : 0; }
double Director::baseAltitude() const { const double a = sim->roster.settings.altitude; return std::isfinite(a) && a > 300 ? a : director_detail::START_ALT; }

// ------------------------------------------------------------------ 小工具
bool Director::once(const std::string& k) { bool& v = f[k]; if (v) return false; return v = true; }
void Director::setMusic(int n) {
  cruiseAt = -1; pendMusic.reset();
  if (n < 1 || n > MUSIC_MAX_CUE || music == n) return;
  music = n; SimEvent e = SimEvent::of("music"); e.cue = n; sim->emit(std::move(e));
}
void Director::objective(const Value& o) {
  if (!o["en"].truthy() && !o["zh"].truthy()) return;
  SimEvent e = SimEvent::of("objective"); if (o["en"].truthy()) e.en = o["en"].toString(); e.zh = o["zh"].truthy() ? o["zh"].toString() : e.en; sim->emit(std::move(e));
}
Aircraft* Director::wing(const std::string& slot) { for (auto* a : sim->aircraft) if (a->slot == slot) return a->active() ? a : nullptr; return nullptr; }
Aircraft* Director::slotAc(const std::string& slot) { return slot == "player" ? (sim->player->active() ? sim->player : nullptr) : wing(slot); }
Aircraft* Director::tyrant() { for (auto* e : sim->aircraft) if (e->faction == "enemy" && e->active() && e->pilot == "TYRANT") return e; return nullptr; }
std::vector<Aircraft*> Director::waveUnits(int w) { std::vector<Aircraft*> v; for (auto* e : sim->aircraft) if (e->faction == "enemy" && e->wave == w) v.push_back(e); return v; }
std::vector<Aircraft*> Director::waveAlive(int w) { std::vector<Aircraft*> v; for (auto* e : sim->aircraft) if (e->faction == "enemy" && e->wave == w && e->active()) v.push_back(e); return v; }
int Director::cerberusAlive() { return cerbWave < 0 ? 0 : int(waveAlive(cerbWave).size()); }
double Director::hold(const std::string& k, bool ok, double dt) { double& v = t[k]; v = ok ? v + dt : 0; return v; }
bool Director::onTail(const Aircraft& a, const Aircraft& b, double range) {
  const double d = dist(a, b); if (d > range || d < 1) return false;
  Vector3 to; to.subVectors(a.pos(), b.pos()).multiplyScalar(1 / d);      // b → a
  return to.dot(b.state.fwd) < -0.4 && -to.dot(a.state.fwd) > 0.6;
}

// ------------------------------------------------------------------ 腳本
const Value* Director::beat(const std::string& name) const { return on(S["beats"][name]); }
bool Director::needOk(const Value& need) {
  if (!need.truthy()) return true;
  const std::string s = need.toString(); size_t i = 0;
  while (i <= s.size()) {
    size_t j = s.find(',', i); if (j == std::string::npos) j = s.size();
    size_t a = i, b = j; while (a < b && s[a] == ' ') a++; while (b > a && s[b - 1] == ' ') b--;
    if (b > a && !slotAc(s.substr(a, b - a))) return false;
    i = j + 1;
  }
  return true;
}
bool Director::cond(const std::string& name) {
  Aircraft* ty = tyrant(); const Aircraft& pl = *sim->player;
  if (name == "anyWingAlive") { for (const auto& s : director_detail::SLOTS()) if (wing(s)) return true; return false; }
  if (name == "tyrantSlow") return ty && ty->state.speed < cornerSpeed(*ty->def) * 0.8;
  if (name == "kingNearTyrant") { const Aircraft* k = wing("wing2"); return k && ty && dist(*k, *ty) < 35000 * FT; }
  if (name == "screening") {
    if (cerbWave > 0) for (auto* x : waveAlive(cerbWave)) if (x != ty) return x->target && x->target->faction == "ally" && dist(*x, *x->target) < 6000;
    return false;
  }
  if (name == "playerSlow") return pl.state.speed < cornerSpeed(*pl.def);
  if (name == "targetSlow") return ctx.target && ctx.target->state.speed < cornerSpeed(*ctx.target->def) * 0.85;
  if (name == "killerIsKing") return ctx.killer && ctx.killer->slot == "wing2";
  return false;
}
std::vector<std::string> Director::resolve(const Value& list) {
  std::vector<std::string> out;
  std::function<void(const Value&)> one = [&](const Value& x) {
    if (!x.truthy()) return;
    if (x.isString()) { std::string s = x.asString(); const size_t i = s.find("{dir}"); if (i != std::string::npos) s.replace(i, 5, ctx.dir.value_or("E")); out.push_back(s); return; }
    one(needOk(x["need"]) && (!x["if"].truthy() || cond(x["if"].toString())) ? x["id"] : x["else"]);
  };
  if (list.isArray()) for (const auto& x : list.asArray()) one(x);
  return out;
}
bool Director::play(const Value* b) { return play(b, PlayOpt()); }
bool Director::play(const Value* b, const PlayOpt& opt) {
  if (!b || !needOk((*b)["need"])) return false;
  const std::string which = opt.which.value_or("lines");
  std::vector<std::string> ids = resolve((*b)[which]);
  if (opt.extra.isArray()) for (auto& s : resolve(opt.extra)) ids.push_back(s);
  if (ids.empty()) { if (opt.done) opt.done(); return false; }
  SimEvent e = SimEvent::of("scene");
  const Value& alt = (*b)["prAlt"]; const Value& pr = (*b)["pr"];
  e.pr = opt.pr ? *opt.pr : which == "linesAlt" && !alt.isNull() ? alt.toNumber() : pr.isNull() ? 2 : pr.toNumber();
  e.ids = std::move(ids); e.names = opt.names; e.okFn = opt.ok; e.force = opt.force; e.clear = opt.clear; e.mute = opt.mute.value_or(""); e.glitch = opt.glitch; e.done = opt.done;
  const double delay = std::max(num(*b, "delay", 0), opt.minDelay.value_or(0)); if (delay > 0) e.delay = delay;
  sim->emit(std::move(e));
  return true;
}
const Value& Director::waveCfg(int w) const {
  const Value& W = S["waves"];
  if (w == cerbWave && W["tyrant"].truthy()) return W["tyrant"];
  const Value& l = W["list"][std::to_string(w)];
  return l.truthy() ? l : W["other"];
}
bool Director::engagedWith(const std::vector<Aircraft*>& list, double range) {
  if (list.empty()) return false;
  for (auto* e : list) for (auto* a : sim->aircraft) if (a->faction == "ally" && a->active() && dist(*a, *e) < range) return true;
  for (auto* m : sim->missiles) if (m->alive && ((m->owner->faction == "enemy" && has(list, m->owner)) || (m->owner->faction == "ally" && has(list, m->target)))) return true;
  return false;
}

// ------------------------------------------------------------------ 進場
void Director::spawn(int index, bool skipLines) {
  const int w = index + 1; const bool isCerb = w == cerbWave; const Value& cfg = waveCfg(w); const Value& en = cfg["entry"];
  auto capAlt = [&](double ft) { return std::min(26000 * FT, baseAltitude() + ft * FT); };
  const auto& fixedAlt = sim->roster.settings.waveAlt; const bool fixed = !isCerb && index >= 0 && size_t(index) < fixedAlt.size();
  const double alt = fixed ? fixedAlt[size_t(index)] : capAlt(en.truthy() ? num(en, "altOffsetFt", 0) : isCerb ? 8000 : 0);
  Vector3 c; double heading;
  if (en.truthy()) { c.set(ARENA_HALF * num(en, "x", 0.5), alt, ARENA_HALF * num(en, "z", 0)); heading = num(en, "heading", 270); }
  else { const auto e = sim->waveEntry(index, alt); c = e.c; heading = e.heading; }
  const char* dir = std::fabs(c.x) >= std::fabs(c.z) ? (c.x >= 0 ? "E" : "W") : (c.z >= 0 ? "S" : "N");
  const std::vector<Aircraft*> list = sim->spawnWave(index, c, heading);
  // 個別機種另外指定高度（例如第二波的 Su-35 從雲帶進場）
  const Value& per = en["typeAltOffsetFt"];
  if (!fixed && per.isObject()) for (auto* a : list) if (const Value* v = per.asObject().find(a->def->id); v && std::isfinite(v->toNumber())) a->state.pos.y = capAlt(v->toNumber()) + (a->id % 2) * 150;
  waveSpawnT = sim->time; waveClearT = -1; cruiseAt = -1;
  { SimEvent e = SimEvent::of("wave"); e.wave = w; e.count = int(list.size()); e.reason = "劇情"; e.dirName = *dir == 'N' ? "north" : *dir == 'E' ? "east" : *dir == 'S' ? "south" : "west";
    for (auto* x : list) if (x->ace) { e.lead = x; break; }
    e.last = w >= int(sim->roster.waves.size()); e.first = w == 1; sim->emit(std::move(e)); }
  const Value& os = cfg["onSpawn"];
  const std::string cn = os["cine"].isString() && cineCfg(os["cine"].asString()) ? os["cine"].asString() : std::string();
  const bool hasCine = !cn.empty();
  // 配樂：有登場動畫的那一波等動畫開始才換；沒有動畫的地獄犬進場就換；一般波次等方框出現在 HUD 上
  if (cfg["music"].truthy()) { const int cue = int(cfg["music"].toNumber()); if (isCerb && hasCine) cineMusic = cue; else if (isCerb) setMusic(cue); else pendMusic = PendMusic{ cue, list, sim->time }; }
  if (hasCine) pendObj = cfg["objective"]; else objective(cfg["objective"]);
  if (isCerb) { prevCerb = int(list.size()); restrainTyrant(list); }
  ctx = Ctx(); ctx.dir = dir;
  // onSpawn 有 cine：從進場就開始跑演出用的尾跡，那組台詞說完切鏡頭
  if (hasCine) { for (auto* a : list) a->cineFx = 1e9; holdSplit = true; lockFormation(list, skipLines); }
  if (skipLines && hasCine) { queueCine(cn, true); return; }
  PlayOpt o;
  if (hasCine) o.done = [this, cn] { queueCine(cn); };
  else o.ok = [this, list] { std::vector<Aircraft*> l; for (auto* a : list) if (a->active()) l.push_back(a); return !engagedWith(l, 8000); };      // 已經接戰就不再說進場的閒聊
  if (!play(os.truthy() ? &os : nullptr, o) && hasCine) queueCine(cn);
}

// ------------------------------------------------------------------ 編隊鎖定（從進場到登場演出結束維持隊形）
void Director::lockFormation(const std::vector<Aircraft*>& list, bool instant) {
  if (list.empty()) return;
  Aircraft* lead = nullptr; bool lumen = false;
  for (auto* a : list) { if (a->isPlayer) lumen = true; if (!lead && (a->isPlayer || a->pilot == "TYRANT")) lead = a; }
  if (!lead) lead = list[0];
  static const double CB[3][3] = { { -45, -5, 40 }, { 45, -5, 40 }, { 0, -12, 80 } };      // 長機座標：x 右、y 上、z 後（公尺）
  static const std::map<std::string, std::vector<double>> LU = { { "wing1", { 55, -3, 35 } }, { "wing2", { -55, -3, 35 } }, { "wing3", { 110, -6, 70 } } };
  Form F; int n = 0;
  for (auto* a : list) if (a != lead) {
    if (lumen) { const auto it = LU.find(a->slot); F.slots[a->id] = it != LU.end() ? it->second : std::vector<double>{ 0, -10, 120 }; }
    else { const double* s = CB[n++ % 3]; F.slots[a->id] = { s[0], s[1], s[2] }; }
  }
  Vector3 fw(lead->state.fwd); fw.y = 0; if (fw.lengthSq() < 1e-6) fw.set(-1, 0, 0); fw.normalize();
  F.q.setFromUnitVectors(Vector3(0, 0, -1), fw);
  Quaternion inv(F.q); inv.invert();
  for (auto* a : list) { Vector3 p(a->pos()); p.sub(lead->pos()).applyQuaternion(inv); F.start[a->id] = p; }
  F.lead = lead; F.list = list; F.t0 = sim->time; F.p0 = lead->pos(); F.v = fw; F.v.multiplyScalar(std::max(lead->state.speed, lead->def->cruiseSpeed)); F.tight = instant ? 0 : 6;
  form = std::move(F);
}
void Director::releaseFormation() {
  if (!form) return;
  const auto list = form->list; form.reset();
  for (auto* a : list) if (a->active() && a->ai) a->ai->retargetTimer = 0;
}
std::optional<PilotGoal> Director::pilotGoal() {
  for (auto* e : sim->aircraft) if (e->faction == "enemy" && e->active()) return std::nullopt;
  if (sim->wave >= int(sim->roster.waves.size())) return std::nullopt;
  const Value& en = waveCfg(sim->wave + 1)["entry"]; const Vector3& p = sim->player->pos();
  Vector3 d = en.truthy() ? Vector3(ARENA_HALF * num(en, "x", 0.5), baseAltitude(), ARENA_HALF * num(en, "z", 0)) : sim->waveEntry(sim->wave, baseAltitude()).c;
  d.sub(p); d.y = 0; const double L = d.length();
  PilotGoal g; g.mode = "go"; g.pos = p; if (L > 9000) g.pos.addScaledVector(d.normalize(), L - 9000);
  const auto& fixedAlt = sim->roster.settings.waveAlt; g.pos.y = size_t(sim->wave) < fixedAlt.size() ? fixedAlt[size_t(sim->wave)] : baseAltitude(); g.radius = 3500; g.note = "TO NEXT WAVE ENTRY"; return g;
}
void Director::afterFlight(double) {
  if (!form) return;
  Form& F = *form; std::vector<Aircraft*> alive; for (auto* a : F.list) if (a->active()) alive.push_back(a);
  bool near = false, hit = false;
  for (auto* e : alive) { for (auto* a : sim->aircraft) if (a->faction == "ally" && a->active() && dist(*a, *e) < 40000 * FT) near = true; if (e->hp < e->maxHp - 1e-6) hit = true; }
  if (!F.lead->active() || !sim->result.empty() || (!cine && !holdSplit) || (!sim->cine() && (near || hit))) { releaseFormation(); return; }
  const double T = sim->time - F.t0, k = F.tight > 0 ? std::min(1.0, T / F.tight) : 1, kk = k * k * (3 - 2 * k);
  Vector3 lp(F.p0); lp.addScaledVector(F.v, T);
  for (auto* a : alive) {
    FlightState& st = a->state;
    if (a == F.lead) st.pos.copy(lp);
    else {
      const auto& sl = F.slots.at(a->id); const Vector3& s0 = F.start.at(a->id);
      Vector3 v(s0.x + (sl[0] - s0.x) * kk, s0.y + (sl[1] - s0.y) * kk, s0.z + (sl[2] - s0.z) * kk); v.applyQuaternion(F.q);
      st.pos.copy(lp).add(v);
    }
    st.vel.copy(F.v); st.speed = F.v.length(); st.quat.copy(F.q);
    st.fwd.set(0, 0, -1).applyQuaternion(F.q); st.up.set(0, 1, 0).applyQuaternion(F.q); st.right.set(1, 0, 0).applyQuaternion(F.q);
    st.pitchRate = st.rollRate = st.yawRate = 0; st.ctlPitch = st.ctlRoll = st.ctlYaw = 0; st.g = 1; st.alpha = 0; st.aoa = 0; st.highG = false; st.visPitch = 0;
    a->prevVel.copy(F.v); a->accel.set(0, 0, 0);
  }
}
bool Director::cineAhead(Vector3& pos, Vector3& fwd, double& sec, bool& home, bool& sure) const {
  const double T = sim->time; sure = cine.has_value(); if (cine && cine->name != "cerbCut") return false;      // 開場的鏡頭本來就在玩家身邊
  home = cine && cine->phase == "hold";
  if (home) { const Aircraft* p = sim->player; if (!p) return false; sec = std::max(0.0, cine->at - T); pos = p->pos(); pos.addScaledVector(p->vel(), sec); fwd = p->state.fwd; return true; }
  if (!form || !holdSplit || sim->cine() || (cine && cine->phase != "wait")) return false;
  sec = std::max(0.0, (cine ? cine->at : waveSpawnT + 10) - T);      // 台詞還沒說完就不知道哪一刻切；隊形照同一條直線飛，差幾公里內都能用
  pos = form->p0; pos.addScaledVector(form->v, T - form->t0 + sec); fwd = form->v; fwd.normalize(); return true;
}
/** 除錯用：直接看 Cerberus 登場演出 */
bool Director::debugCerbCut() {
  if (cine && cine->name != "cerbCut") endCine(false);
  if (!story || cerbWave < 0 || !sim->result.empty() || cine) return false;
  { SimEvent e = SimEvent::of("scene"); e.clear = e.cut = true; sim->emit(std::move(e)); }
  if (sim->wave < cerbWave) {
    for (auto* e : sim->aircraft) if (e->faction == "enemy" && e->active()) e->alive = false;      // 不經過擊墜，直接消失
    for (auto& kv : f) if (kv.first.compare(0, 2, "tl") == 0) kv.second = true;
    f["intro"] = true;
    spawn(cerbWave - 1, true);
    return true;
  }
  const auto live = waveAlive(cerbWave); const Value& cn = waveCfg(cerbWave)["onSpawn"]["cine"];
  if (live.empty() || !cn.truthy()) return false;
  for (auto* a : live) a->cineFx = 1e9;
  holdSplit = true; lockFormation(live, true); queueCine(cn.toString(), true);
  return true;
}

// ------------------------------------------------------------------ 演出（動畫模式）
void Director::flushObj() { const Value o = std::move(pendObj); pendObj = Value(); objective(o); }
const Value* Director::cineCfg(const std::string& name) const { const Value& c = S["cutscenes"][name]; return c.isObject() ? on(c) : nullptr; }
std::vector<Aircraft*> Director::cineUnits(const Value& cfg) {
  if (!(cfg["target"].isString() && cfg["target"].asString() == "lumen")) return cerbWave > 0 ? waveAlive(cerbWave) : std::vector<Aircraft*>();
  std::vector<Aircraft*> v; for (auto* a : sim->aircraft) if (a->faction == "ally" && a->active() && (a->isPlayer || !a->slot.empty())) v.push_back(a);
  return v;
}
void Director::queueCine(const std::string& name, bool now) {
  const Value* cfg = cineCfg(name);
  if (!cfg || cine || !sim->result.empty()) { if (!cine) flushObj(); releaseSplit(); return; }
  const bool lumen = (*cfg)["target"].isString() && (*cfg)["target"].asString() == "lumen";
  cine = Cine{ ++cineSerial, name, *cfg, "wait", lumen || now ? sim->time : std::max(sim->time, waveSpawnT + num(*cfg, "prewarmSec", 10)), 0 };
}
void Director::releaseSplit() {
  holdSplit = false;
  if (!pendSplit) return;
  SimEvent e = std::move(*pendSplit); pendSplit.reset(); sim->emit(std::move(e));
}
void Director::endCine(bool ok) {
  if (!cine) return;
  const Cine c = std::move(*cine);
  if (cineMusic) { const int m = cineMusic; setMusic(m); cineMusic = 0; }      // 動畫沒播就結束（那一波已經被打光）：配樂在這時換
  // 地獄犬登場演出最後一格：主角在暴君正前方 45,000 ft（高度不變、機頭對著暴君），僚機在身邊排好隊形；之後不再搬動
  if (c.name == "cerbCut") {
    Aircraft* ty = nullptr; for (auto* a : sim->aircraft) if (a->pilot == "TYRANT" && a->active()) { ty = a; break; }
    Aircraft& pl = *sim->player;
    if (ty && pl.alive) {
      const double fx = ty->state.fwd.x, fz = ty->state.fwd.z, h = hypot2(fx, fz), fl = h != 0 ? h : 1, d = 45000 * 0.3048;
      const double x = ty->pos().x + (fx / fl) * d, z = ty->pos().z + (fz / fl) * d;
      const double head = jsMod(jsm::atan2(ty->pos().x - x, -(ty->pos().z - z)) * 180 / kPi + 360, 360);
      sim->place(pl, x, pl.pos().y, z, head);
      pl.prevVel.copy(pl.state.vel); pl.state.pitchRate = pl.state.rollRate = pl.state.yawRate = 0; pl.state.stalled = false;
      sim->playerMoved = true;
      sim->formUpWingmen();
    }
  }
  cine.reset(); sim->setCine(std::nullopt);
  flushObj();
  for (auto* a : sim->aircraft) if (a->cineFx > sim->time + 4) a->cineFx = sim->time + 4;      // 尾跡再拖 4 秒才停
  const Value& after = c.cfg["after"];
  if (ok && after.isArray() && after.size()) {
    Value b = json::Object(); b.at("lines") = after; b.at("pr") = c.cfg["pr"].isNull() ? Value(0) : c.cfg["pr"]; b.at("delay") = num(c.cfg, "afterSec", 3);
    PlayOpt o; o.done = [this] { releaseSplit(); };
    play(&b, o);
  } else releaseSplit();
}
void Director::cerbLines(const Value& list, std::vector<std::string>& ids, std::map<std::string, std::string>& names) {
  const auto u = waveUnits(cerbWave); const Aircraft* c2 = u.size() > 1 ? u[1] : nullptr;
  for (const auto& id : resolve(list)) {
    const bool cb = LINE_WHO(id) == "CB";
    if (cb && !(c2 && c2->active())) continue;
    ids.push_back(id); if (cb) names[id] = c2->callsign;
  }
}
void Director::cineStep() {
  if (!cine) return;
  const double T = sim->time; const auto units = cineUnits(cine->cfg);
  if (!sim->result.empty() || !sim->player->alive || units.empty()) { endCine(false); return; }
  if (sim->cine()) { Sim::Cine c = *sim->cine(); c.target = units; sim->setCine(c); }
  if (cine->phase == "wait") {
    if (T < cine->at) return;
    cine->phase = "lines"; cine->t0 = T;
    if (cineMusic) { const int m = cineMusic; setMusic(m); cineMusic = 0; }      // 登場動畫開始：換配樂
    const Value cfg = cine->cfg; const std::string name = cine->name; const int id = cine->id;
    Sim::Cine c; c.name = name; c.target = units; c.logo = cfg["logo"].truthy() ? cfg["logo"].toString() : ""; c.title = cfg["title"].truthy() ? cfg["title"].toString() : ""; c.t0 = T;
    if (cfg["sub"].isArray()) for (const auto& s : cfg["sub"].asArray()) c.sub.push_back(s.toString());
    sim->setCine(c);
    sim->formUpWingmen();      // 登場演出開始時，僚機在玩家身邊排好隊形
    auto toHold = [this, id](double sec) { if (cine && cine->id == id && cine->phase == "lines") { cine->phase = "hold"; cine->at = sim->time + sec; } };
    const Value& lines = cfg["lines"];
    if (lines.isArray() && lines.size()) {
      SimEvent e = SimEvent::of("scene"); cerbLines(lines, e.ids, e.names);
      const double ret = num(cfg, "returnSec", 2);
      if (!e.ids.empty()) {
        const double sec = name == "cerbCut" ? 5 : ret;      // 地獄犬 2 號講完 5 秒動畫結束
        e.pr = cfg["pr"].isNull() ? 0 : cfg["pr"].toNumber(); e.force = true; e.done = [toHold, sec] { toHold(sec); };
        const double ld = num(cfg, "linesDelay", 0); if (ld > 0) e.delay = ld;      // 切鏡頭後幾秒才開始說
        sim->emit(std::move(e));
      } else toHold(ret);
    } else toHold(num(cfg, "sec", 10));
    return;
  }
  if (cine->phase == "hold" && T >= cine->at) endCine(true);      // 沒有「台詞太久就強制收掉」
}

// ------------------------------------------------------------------ Tyrant 的階段
AIGroup Director::phaseStats(const std::string& name) {
  const Value& P = S["tyrant"][name]; auto& groups = AI_GROUPS();
  const auto it = P["group"].isString() ? groups.find(P["group"].asString()) : groups.end();
  AIGroup g = it != groups.end() ? it->second : groups.at(name == "held" ? "tyrantHeld" : "tyrantFree");
  const Value& s = P["stats"];
  if (s.isObject()) { g.aggression = num(s, "aggression", g.aggression); g.accuracy = num(s, "accuracy", g.accuracy); g.evasion = num(s, "evasion", g.evasion); g.hp = num(s, "hp", g.hp); if (!s["dmgTaken"].isNull()) g.dmgTaken = s["dmgTaken"].toNumber(); }
  return g;
}
double Director::escortsLeftToRelease() const { return num(S["tyrant"]["free"], "releaseWhenEscortsLeft", 0); }
void Director::applyStats(Aircraft& ty, const AIGroup& g, double frac) {
  ty.ai->override = AIGroupPartial{ g.aggression, g.accuracy, g.evasion, g.hp, g.dmgTaken }; ty.ai->applyGroup();
  ty.maxHp = ty.def->maxHP * std::max(0.1, g.hp); ty.hp = ty.maxHp * frac;
}
void Director::restrainTyrant(const std::vector<Aircraft*>& list) {
  Aircraft* ty = nullptr; for (auto* x : list) if (x->pilot == "TYRANT") { ty = x; break; }
  if (!ty || !ty->ai) return;
  if (double(list.size()) - 1 <= escortsLeftToRelease()) { releaseTyrant(*ty, false); return; }      // 隊員本來就沒幾架：一進場就是解放狀態
  applyStats(*ty, phaseStats("held"), 1);
}
void Director::releaseTyrant(Aircraft& ty, bool talk) {
  if (released || !ty.ai) return;
  released = true; ty.plasma = true;
  const Value& P = S["tyrant"]["free"];
  applyStats(ty, phaseStats("free"), ty.maxHp > 0 ? ty.hp / ty.maxHp : 1);      // 已受的損傷比例維持
  if (P["music"].truthy()) setMusic(int(P["music"].toNumber()));
  if (talk && story) play(on(P));
}
double Director::damageMul(const Aircraft& tgt) {
  if (tgt.pilot != "TYRANT" || tgt.faction != "enemy" || cerbWave < 0 || released) return 1;
  if (cerberusAlive() - 1 <= escortsLeftToRelease()) return 1;
  const auto d = phaseStats("held").dmgTaken;
  return d && std::isfinite(*d) ? *d : 0.1;
}
/** Tyrant 援護：「閃開，我只幫這一次」 */
bool Director::assist(Aircraft& member) {
  Aircraft* ty = tyrant();
  if (!ty || !ty->ai || !member.active()) return false;
  Aircraft* foe = member.lastHitBy && member.lastHitBy->active() && member.lastHitBy->faction == "ally" ? member.lastHitBy : nullptr;
  if (!foe) for (auto* a : sim->aircraft) if (a->faction == "ally" && a->active() && a->target == &member && (!foe || a->pos().distanceToSquared(member.pos()) < foe->pos().distanceToSquared(member.pos()))) foe = a;
  if (!foe) return false;
  const double sec = num(pleasCfg(), "assistSec", 20);
  ty->ai->assist = AIController::Assist{ sim->time + sec, &member, foe };
  pref[ty->id] = { foe, sim->time + sec }; ty->ai->retargetTimer = 0;
  return true;
}
double Director::assistChance() const { return num(pleasCfg(), "assistChance", 0.1); }
/** 劇情指定的優先目標（nullptr = 照 AI 自己的判斷） */
Aircraft* Director::preferTarget(const Aircraft& ac) {
  if (const auto it = pref.find(ac.id); it != pref.end()) { if (it->second.until > sim->time && it->second.target->active()) return it->second.target; pref.erase(it); }
  if (!story || ac.faction != "enemy" || ac.wave != cerbWave || !f["cerbSplit"]) return nullptr;
  if (ac.lastHitBy && ac.lastHitBy->active() && sim->time - ac.lastHitTime < 6 && dist(*ac.lastHitBy, ac) < 3500) return nullptr;      // 正被近距離攻擊：先處理眼前的威脅
  const Value& T = S["tyrant"]["targets"];
  const auto u = waveUnits(cerbWave); const int idx = int(std::find(u.begin(), u.end(), &ac) - u.begin());
  auto pick = [&](const Value& slots, size_t from = 0) -> Aircraft* {
    for (size_t i = 0, n = slots.isArray() ? slots.size() : 0; i < n; i++) if (Aircraft* a = slotAc(slots[(i + from) % n].toString())) return a;
    return nullptr;
  };
  Aircraft* tg = ac.pilot == "TYRANT" ? pick(T["tyrant"]) : idx == 1 ? pick(T["c2"]) : idx == 2 ? pick(T["c3"]) : idx == 3 ? pick(T["c4"], size_t(c4Side)) : nullptr;      // 四號：每隔一段時間在兩個目標之間換邊
  return tg && dist(*tg, ac) > num(T, "maxRangeM", 26000) ? nullptr : tg;
}
void Director::prefer(Aircraft* ac, Aircraft* target, double sec) { if (ac && target) { pref[ac->id] = { target, sim->time + sec }; if (ac->ai) ac->ai->retargetTimer = 0; } }

// ------------------------------------------------------------------ 事件
void Director::onDestroyed(Aircraft& victim, Aircraft* killer) {
  if (victim.faction != "enemy") return;
  const Value& TY = S["tyrant"];
  if (victim.wave == cerbWave) {
    const int cur = cerberusAlive(); Aircraft* ty = tyrant();
    const bool rel = ty && !released && cur - 1 <= escortsLeftToRelease();      // 隊員剩到指定數量：解放 Tyrant，換成決鬥的配樂
    if (rel) { muteKill.insert(victim.id); releaseTyrant(*ty, false); }
    if (ty && prevCerb > 2 && cur == 2 && story && once("s0500")) play(on(TY["escortsTwoLeft"]));
    prevCerb = cur;
    if (!story) return;
    if (victim.pilot == "TYRANT") {      // 遺言：擊落後 5 秒才講，訊號很差
      muteKill.insert(victim.id);
      tyrantDiedAt = sim->time;
      setMusic(1);
      PlayOpt o; o.which = killer && killer->isPlayer ? "lines" : "linesAlt"; o.force = true; o.minDelay = 5; o.glitch = true;
      play(on(TY["death"]), o);
      return;
    }
    if (ty) {
      if (rel && once("soloTyrant")) play(on(TY["free"]));
      else if (!rel && once("headFalls")) play(on(TY["escortDown"]));
    }
    return;
  }
  if (!story) return;
  if (victim.wave == 1 && !f.count("w1First")) {      // 第一波：第一架擊墜
    f["w1First"] = true;
    ctx = Ctx(); ctx.killer = killer;
    PlayOpt o; o.which = killer && killer->slot == "wing2" ? "linesAlt" : "lines";
    if (play(beat("w1FirstKill"), o)) muteKill.insert(victim.id);
  }
  if (waveAlive(victim.wave).empty() && victim.wave == sim->wave && sim->wave < int(sim->roster.waves.size())) {      // 一波清空
    muteKill.insert(victim.id);
    waveClearT = sim->time; cruiseAt = sim->time + 20;
    const Value& cfg = waveCfg(victim.wave);
    ctx = Ctx();
    const Value& b = sim->wave + 1 == cerbWave && cfg["onClearBeforeTyrant"].truthy() ? cfg["onClearBeforeTyrant"] : cfg["onClear"];
    play(b.truthy() ? &b : nullptr);
  }
}
void Director::onMissileEnd(Missile& m) {
  if (!story || m.outcome != "decoyed") return;
  const Aircraft* pl = sim->player;
  if (m.owner == pl && once("r02")) play(beat("firstDecoyed"));                                             // 玩家的飛彈第一次被熱焰彈誘開
  else if (m.owner->pilot == "TYRANT" && m.firstTarget == pl && once("r05")) play(beat("dodgedTyrant"));    // 玩家用熱焰彈甩掉 Tyrant 的飛彈
}
void Director::onDamage(Aircraft& target, Aircraft* source) {
  if (!story || !target.alive) return;
  if (target.pilot == "TYRANT" && source == sim->player) {
    if (once("tyFirstHit")) play(beat("tyFirstHit"));
    const Value* h = beat("tyHurt");
    if (h && target.damagePct() >= num(*h, "damagePct", 60) && once("tyHurt2")) play(h);
  }
  if (target.wave == cerbWave && target.pilot != "TYRANT" && tyrant() && source && source->faction == "ally" && target.damagePct() > num(pleasCfg(), "damagePct", 30)) plea(target);      // 隊員求救
}
void Director::plea(Aircraft& member) {
  const Value& P = pleasCfg();
  if (off(P) || pleas >= num(P, "max", 2) || sim->time - lastPlea < num(P, "cooldownSec", 25) || !tyrant() || !member.active()) return;
  const auto u = waveUnits(cerbWave); const bool isC4 = u.size() > 3 && u[3] == &member;
  const bool four = f["plea4"], two = f["plea2"];
  if (four && two) return;
  const bool useC4 = isC4 && !four ? true : two;
  const Value& pair = P[useC4 ? "pairC4" : "pairOther"];
  if (!pair.isArray() || !pair.size()) return;
  f[useC4 ? "plea4" : "plea2"] = true;
  pleas++; lastPlea = sim->time;
  auto ids = lineIds(pair);
  const bool help = mathRandom() < num(P, "assistChance", 0.1) && assist(member);      // Tyrant 出手；其餘照舊冷回
  if (help && P["assistLine"].truthy()) if (const auto l = lineIds(P["assistLine"]); !l.empty()) ids.back() = l[0];
  SimEvent e = SimEvent::of("scene"); e.pr = num(P, "pr", 2); e.names[ids[0]] = member.callsign; e.ids = std::move(ids); e.okFn = [&member] { return member.active(); };
  sim->emit(std::move(e));
  if (!help && useC4) prefer(tyrant(), sim->player, num(P, "baitSec", 20));      // 「把他拖住」：Tyrant 趁機切向玩家
}
void Director::onResult(const std::string& result, const std::string& reason) {
  const Value& R = S["result"];
  setMusic(int(num(R, "music", 5)));
  if (!story) return;
  ctx = Ctx();
  PlayOpt o;      // 戰鬥結束後先安靜 5 秒；Tyrant 剛被擊落：排在遺言之後，不清掉佇列
  if (sim->time - tyrantDiedAt < 1) o.minDelay = 5.4; else { o.clear = true; o.minDelay = 5; }
  play(on(R[result == "victory" ? "victory" : reason.find("脫離") != std::string::npos ? "abort" : "defeat"]), o);
}

// ------------------------------------------------------------------ 每一步
void Director::update(double dt) {
  Aircraft& pl = *sim->player; const double T = sim->time; const int waves = int(sim->roster.waves.size());
  const Value& ms = S["music"]["start"];
  if (music == 0 && T >= num(ms, "delay", 0)) setMusic(int(num(ms, "cue", 1)));
  if (pendMusic && music != 0) {      // 這一波任一架敵機的方框出現在 HUD 上才換成戰鬥曲
    if (anyInHud(pl, pendMusic->list)) setMusic(pendMusic->cue);
    else if (std::none_of(pendMusic->list.begin(), pendMusic->list.end(), [](Aircraft* e) { return e->active(); })) pendMusic.reset();
  }
  if (!sim->result.empty()) return;
  if (cruiseAt > 0 && T >= cruiseAt) setMusic(1);
  if (!story) {      // 一般模式：波次照舊規則，配樂照各波的 music；Tyrant 那一波進場時進入壓抑階段
    for (int w = 2; w <= sim->wave; w++) { const double m = num(waveCfg(w), "music", 0); if (m && once("nsMusic" + std::to_string(w))) setMusic(int(m)); }
    if (cerbWave > 0 && sim->wave >= cerbWave && once("nsCerb")) { prevCerb = cerberusAlive(); restrainTyrant(waveUnits(cerbWave)); }
    return;
  }
  // ================= 開場動畫、演出
  if (introSec() > 0 && once("intro")) {
    const auto lu = cineUnits(*cineCfg("intro"));
    for (auto* a : lu) a->cineFx = 1e9;
    lockFormation(lu, true);
    queueCine("intro");
  }
  cineStep();
  // ================= 時間軸（開場的台詞等）
  const Value& TL = S["timeline"];
  for (size_t i = 0; i < (TL.isArray() ? TL.size() : 0); i++) {
    const Value& e = TL[i]; bool& did = f["tl" + std::to_string(i)];
    if (!e.truthy() || off(e) || did) continue;
    if (sim->wave >= num(e, "beforeWave", INF)) { did = true; continue; }      // 那一波已經進場：錯過時機就不播
    if (T >= num(e, "at", 0) + introSec()) { did = true; ctx = Ctx(); play(&e); }
  }
  // ================= 波次推進：上一波清空後休息；不做「超時接波」
  if (sim->wave == 0) { if (T >= sim->firstWaveDelay) spawn(0); return; }
  if (sim->wave < waves && waveAlive(sim->wave).empty()) {
    if (waveClearT < 0) { waveClearT = T; cruiseAt = T + 20; }
    const Value& R = S["waves"]["rest"];
    const bool fast = waveClearT - waveSpawnT < num(R, "fastIfClearedWithin", 70);
    if (T - waveClearT >= (fast ? num(R, "fast", 6) : num(R, "slow", 9))) spawn(sim->wave);
  }
  auto near = [](const std::vector<Aircraft*>& l, const Aircraft& a) { double m = 1e9; for (auto* h : l) m = std::min(m, dist(*h, a)); return m; };
  std::vector<Aircraft*> allies; for (auto* a : sim->aircraft) if (a->faction == "ally" && a->active()) allies.push_back(a);
  auto need = [&](const Value* b) { return needOk((*b)["need"]); };
  auto with = [](const char* which) { PlayOpt o; o.which = which; return o; };
  auto fresh = [this](int w) { PlayOpt o; o.ok = [this, w] { return !engagedWith(waveAlive(w), 6000); }; return o; };      // 已經接戰就不說／不再說下去
  ctx = Ctx();

  // ================= 第一波
  const auto w1 = waveAlive(1);
  if (!w1.empty() && cerbWave != 1) {
    const double d = near(w1, pl);
    const Value* b = beat("w1Near");
    if (b && d < num(*b, "rangeFt", 38000) * FT && need(b) && once("s0102")) play(b, fresh(1));
    b = beat("w1Hostile");
    if (b) {
      const bool hostile = std::any_of(w1.begin(), w1.end(), [](Aircraft* e) { for (auto& l : e->weapons->locks) if (l.target->faction == "ally") return true; return false; })
        || std::any_of(sim->missiles.begin(), sim->missiles.end(), [](Missile* m) { return m->owner->faction == "enemy"; });
      if ((hostile || d < num(*b, "rangeFt", 30000) * FT) && once("s0103")) play(b, fresh(1));
    }
    b = beat("w1Su35Tail");      // Su-35 咬住任一僚機
    if (b && !f["s0105"] && need(b) && std::any_of(w1.begin(), w1.end(), [&](Aircraft* e) { return e->def->id == "Su-35" && e->target && e->target->faction == "ally" && !e->target->isPlayer && onTail(*e, *e->target, num(*b, "rangeM", 1800)); }) && once("s0105")) play(b);
    b = beat("w1LastOne");
    if (b && w1.size() == 1 && T - waveSpawnT > num(*b, "afterSec", 25) && d < num(*b, "rangeM", 12000) && need(b) && once("s0106")) {
      ctx = Ctx(); ctx.target = w1[0];
      play(b, with(cond("targetSlow") ? "lines" : "linesAlt"));
    }
  }
  // ================= 第二波
  const auto w2 = cerbWave == 2 ? std::vector<Aircraft*>() : waveAlive(2);
  if (!w2.empty()) {
    const double d = near(w2, pl);
    const Value* b = beat("w2Near");
    if (b && d < num(*b, "rangeFt", 60000) * FT && need(b) && once("s0202")) play(b, fresh(2));
    b = beat("w2Engaged");
    if (b && !f["s0203"]) {
      std::set<int> foes; bool any = false;
      for (auto* e : w2) if (e->target && dist(*e, *e->target) < num(*b, "rangeM", 9000)) { any = true; foes.insert(e->target->id); }
      if (any) {
        const double el = hold("w2eng", true, dt);
        if (need(b)) {
          if (foes.size() >= 2 && el > num(*b, "splitSec", 4) && once("s0203")) play(b);
          else if (el > num(*b, "sec", 18) && once("s0203")) play(b, with("linesAlt"));
        }
      }
    }
    b = beat("w2Pincer");      // 玩家同時被兩個方向接戰
    if (b) {
      std::vector<Aircraft*> onPl; for (auto* e : w2) if (e->target == &pl && dist(*e, pl) < num(*b, "rangeM", 5000)) onPl.push_back(e);
      if (onPl.size() >= 2 && need(b) && !f["s0204"]) {
        Vector3 a, c; a.subVectors(onPl[0]->pos(), pl.pos()).normalize(); c.subVectors(onPl[1]->pos(), pl.pos()).normalize();
        if (a.dot(c) < 0.5 && once("s0204")) play(b);
      }
    }
    b = beat("w2VesperPinned");      // Vesper 被逼著一直轉、速度掉下來 → King 去解圍
    Aircraft* vesper = wing("wing3"); Aircraft* king = wing("wing2");
    if (b && vesper && !f["s0205"]) {
      Aircraft* foe = nullptr; for (auto* e : w2) if (e->target == vesper && dist(*e, *vesper) < num(*b, "rangeM", 2200)) { foe = e; break; }
      if (hold("vesTurn", foe && vesper->state.speed < cornerSpeed(*vesper->def) * 0.9, dt) > num(*b, "sec", 12) && once("s0205")) {
        PlayOpt o; if (king) o.extra = (*b)["linesKing"];
        play(b, o);
        if (king && !sim->wingOrdered()) prefer(king, foe, num(*b, "assistSec", 25));
      }
    }
  }
  // ================= Cerberus
  if (cerbWave <= 0 || sim->wave < cerbWave) return;
  Aircraft* ty = tyrant();
  const auto cb = waveAlive(cerbWave);
  double dMin = 1e9; for (auto* e : cb) dMin = std::min(dMin, near(allies, *e));
  // 進入實際交戰距離才開始分工
  if (!f["cerbSplit"] && dMin < num(S["beats"]["cerbSplit"], "rangeFt", 35000) * FT) {
    f["cerbSplit"] = true;
    for (auto* e : cb) if (e->ai) e->ai->retargetTimer = 0;
    if (const Value* bs = beat("cerbSplit"); ty && bs) {
      SimEvent e = SimEvent::of("scene"); cerbLines((*bs)["lines"], e.ids, e.names); e.pr = (*bs)["pr"].isNull() ? 0 : (*bs)["pr"].toNumber();
      if (!e.ids.empty()) { if (holdSplit) pendSplit = std::move(e); else sim->emit(std::move(e)); }
    }
  }
  if (f["cerbSplit"]) {
    c4Flip += dt; if (c4Flip > num(S["tyrant"]["targets"], "c4SwapSec", 14)) { c4Flip = 0; c4Side = 1 - c4Side; }
    const double el = hold("cerbEng", true, dt);
    Aircraft* king = wing("wing2");
    const Value* b = beat("cerbOnKing");
    if (b && king && el > num(*b, "afterSec", 6) && std::any_of(cb.begin(), cb.end(), [&](Aircraft* e) { return e->pilot != "TYRANT" && e->target == king && dist(*e, *king) < num(*b, "rangeM", 8000); }) && once("s0306")) play(b);
    b = beat("cerbOddTarget");      // 某架 Su-47 的目標確實不是離它最近的 Joker 才說
    if (b && el > num(*b, "afterSec", 14) && need(b) && !f["s0307"]) {
      const bool odd = std::any_of(cb.begin(), cb.end(), [&](Aircraft* e) { return e->pilot != "TYRANT" && e->target && e->target->active() && std::any_of(allies.begin(), allies.end(), [&](Aircraft* a) { return a != e->target && dist(*a, *e) < dist(*e->target, *e) * 0.7; }); });
      if (odd && once("s0307")) play(b);
    }
  }
  if (!ty || !pl.alive) return;
  const FlightState& s = pl.state; const double dTy = dist(*ty, pl);
  const Value* bt = beat("tyOnTail"); const Value* bp = beat("plOnTyTail");
  const bool tyOnTail = ty->target == &pl && onTail(*ty, pl, num(S["beats"]["tyOnTail"], "rangeM", 1600));
  const bool plOnTail = onTail(pl, *ty, num(S["beats"]["plOnTyTail"], "rangeM", 1800));
  // Tyrant 咬尾：第一次說 lines，之後每隔 repeatSec 輪流說 linesRepeat
  const double tail = hold("tyTail", tyOnTail, dt);
  if (tyOnTail) t["tyTailAt"] = T;
  if (bt && tail > num(*bt, "sec", 2) && (!t.count("tyLkAt") || T - t["tyLkAt"] > num(*bt, "repeatSec", 100))) {
    if (!f["tyLk"]) play(bt);
    else {
      const Value& rep = (*bt)["linesRepeat"].isArray() && (*bt)["linesRepeat"].size() ? (*bt)["linesRepeat"] : (*bt)["lines"];
      const int n = int(t["tyLkN"] += 1);
      if (rep.size()) { Value b2 = *bt; b2.at("lines") = json::Array{ rep[(n - 1) % int(rep.size())] }; play(&b2); }
    }
    f["tyLk"] = true; t["tyLkAt"] = T;
  }
  const Value* b = beat("tyOnTailLong");
  if (b && tail > num(*b, "sec", 4) && need(b) && once("s0407")) play(b, with(cond("playerSlow") ? "lines" : "linesAlt"));
  b = beat("plHighGBleed");      // 玩家在 Tyrant 附近持續 High-G，速度明顯掉下來
  if (b && s.highG && dTy < num(*b, "rangeM", 2500)) {
    if (!t["hg"]) hgStartSpeed = s.speed;
    if (hold("hg", true, dt) > num(*b, "sec", 1.5) && s.speed < hgStartSpeed * (1 - num(*b, "speedDrop", 0.2)) && once("s0404")) { PlayOpt o; o.mute = "bleed"; play(b, o); }
  } else t["hg"] = 0;
  const bool locked = std::any_of(pl.weapons->locks.begin(), pl.weapons->locks.end(), [&](const LockState& l) { return l.target == ty && l.locked; });
  if (bp && hold("plTail", plOnTail && !locked, dt) > num(*bp, "sec", 3) && once("s0405")) play(bp);      // 咬住 Tyrant 但還沒鎖定
  b = beat("plReversal");      // 短時間內從被咬尾反轉成咬住 Tyrant
  if (b && plOnTail && t.count("tyTailAt") && T - t["tyTailAt"] < num(*b, "withinSec", 5) && T - t["tyTailAt"] > 0.5 && once("s0406")) play(b);
  b = beat("tyAndSu47");      // Tyrant 加一架 Su-47 從不同方向接戰玩家 → Vesper 處理外側那架
  Aircraft* vesper = wing("wing3");
  if (b && vesper && !f["s0408"] && ty->target == &pl && dTy < num(*b, "rangeM", 5000)) {
    Aircraft* other = nullptr; for (auto* e : cb) if (e != ty && e->active() && e->target == &pl && dist(*e, pl) < num(*b, "rangeM", 5000)) { other = e; break; }
    if (other && need(b) && once("s0408")) { play(b); if (!sim->wingOrdered()) prefer(vesper, other, num(*b, "assistSec", 25)); }
  }
  b = beat("tyPSM");      // Tyrant 做出失速後機動，King 看在眼裡
  Aircraft* king = wing("wing2");
  if (b && king && ty->state.psm == PsmPhase::Active && dist(*ty, *king) < num(*b, "rangeM", 6000) && once("s0409")) play(b);
  b = beat("tyPlasma");      // Tyrant 解放後第一次進入電漿匿蹤
  if (b && released && ty->plasmaOn() && once("tyPlasma")) play(b);
  const auto u = waveUnits(cerbWave); Aircraft* c4 = u.size() > 3 ? u[3] : nullptr;      // 四號被玩家鎖住超過一段時間：求救
  if (c4 && c4->active() && hold("c4lock", pl.target == c4 && std::any_of(pl.weapons->locks.begin(), pl.weapons->locks.end(), [&](const LockState& l) { return l.target == c4 && l.locked; }), dt) > num(pleasCfg(), "lockSec", 3)) plea(*c4);
}

} // namespace sim
} // namespace azr
