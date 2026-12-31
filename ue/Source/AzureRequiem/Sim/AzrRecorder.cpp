// src/game/Recorder.ts、nukeShape.ts 的 mushroomOutline
#include "AzrRecorder.h"
#include "AzrSim.h"

namespace azr {
namespace sim {

static std::string sideOf(const Aircraft& a) { return a.isPlayer ? "player" : a.faction == "ally" ? "ally" : "enemy"; }
static float R0(double v) { return float(jsRound(v)); }
static float R3(double v) { return float(jsRound(v * 1000) / 1000); }

size_t Recorder::unitOf(Aircraft& a) {
  const auto it = at.find(a.id); if (it != at.end()) return it->second;
  RecUnit u; const GroundUnit* g = a.ground && !a.bossPart ? a.asGround() : nullptr; const bool hull = a.bossPart && a.boss();
  u.id = a.id; u.kind = g ? g->kind : "air"; u.type = a.def->shortName; u.label = g ? u.type : a.name(); u.side = sideOf(a);
  u.ace = a.ace || hull; u.boss = a.boss() || hull; u.tgt = a.tgt; if (hull) { u.span = 990; u.len = 310; }
  units.push_back(std::move(u)); return at[a.id] = units.size() - 1;
}
void Recorder::push(RecUnit& u, double t, const Aircraft& a) {
  const Vector3& P = a.state.pos, &F = a.state.fwd, &U = a.state.up; const size_t n = u.t.size();
  if (n && u.kind == "air" && hypot3(P.x - u.x[n - 1], P.y - u.y[n - 1], P.z - u.z[n - 1]) > 1500 + 2500 * std::max(0.05, t - double(u.t[n - 1]))) u.cut.push_back(int(n));      // 被搬移：重播裡直接跳過去
  u.t.push_back(float(t)); u.x.push_back(R0(P.x)); u.y.push_back(R0(P.y)); u.z.push_back(R0(P.z));
  u.h.push_back(R3(jsm::atan2(F.x, -F.z))); u.p.push_back(R3(jsm::asin(clamp(F.y, -1, 1)))); u.r.push_back(R3(a.state.bank()));
  u.ux.push_back(R3(U.x)); u.uy.push_back(R3(U.y)); u.uz.push_back(R3(U.z));
}
void Recorder::update(Sim& sim) {
  const double t = sim.time;
  if (t >= nextT) {
    nextT = t + DT; std::set<int> seen;
    for (Aircraft* a : sim.entities()) {
      if (!a->active() || !a->alive) continue;
      seen.insert(a->id); if (a->bossPart && !a->boss()) continue;
      RecUnit& u = units[unitOf(*a)]; if (u.kind != "air" && u.kind != "ship" && !u.t.empty()) continue;      // 地面單位不會動：只記第一筆
      push(u, t, *a);
    }
    // 沒經過擊墜就從場上消失的（劇情移除、飛出地圖）：在最後記到的位置結束航跡
    for (RecUnit& u : units) if (std::isinf(u.end) && u.kind == "air" && !u.t.empty() && !seen.count(u.id)) u.end = u.t.back();
    duration = t;
  }
  recBeam(sim, t, false);
  if (t < nextM) return;
  nextM = t + DTM; std::set<int> seen;
  for (Missile* m : sim.missiles) {
    if (!m->alive) continue;
    seen.insert(m->id); RecMissile& r = missiles[m->id]; if (r.t.empty()) r.side = sideOf(*m->owner);
    r.t.push_back(float(t)); r.x.push_back(R0(m->pos.x)); r.y.push_back(R0(m->pos.y)); r.z.push_back(R0(m->pos.z));
  }
  for (int id : liveM) if (!seen.count(id)) { RecMissile& r = missiles[id]; if (std::isinf(r.end)) r.end = t; }
  liveM = std::move(seen);
}
void Recorder::missileEnd(Sim& sim, Missile& m) {
  const auto it = missiles.find(m.id); if (it == missiles.end()) return; RecMissile& r = it->second;
  r.t.push_back(float(sim.time)); r.x.push_back(R0(m.pos.x)); r.y.push_back(R0(m.pos.y)); r.z.push_back(R0(m.pos.z)); r.end = sim.time; r.hit = m.outcome == "hit";
}
void Recorder::gone(Sim& sim, Aircraft& a) {
  const auto it = at.find(a.id); if (it == at.end() || !std::isinf(units[it->second].end)) return;
  push(units[it->second], sim.time, a); units[it->second].end = sim.time;
}
void Recorder::kill(Sim& sim, Aircraft& v, Aircraft* killer, const std::string& cause) {
  const bool hull = v.bossPart && v.boss(), part = v.bossPart && !hull;
  if (!part) { RecUnit& u = units[unitOf(v)]; if (std::isinf(u.end)) { push(u, sim.time, v); u.end = sim.time; } u.killed = true; }
  RecKill k; k.t = sim.time; k.x = v.pos().x; k.y = v.pos().y; k.z = v.pos().z; k.victim = v.id; k.killer = killer ? killer->id : -1; k.victimType = v.def->shortName; k.killerSide = killer ? sideOf(*killer) : "";
  k.value = sim.valueOf(v); k.ace = v.ace || hull; k.boss = v.boss() || hull; k.cause = cause; k.part = part; k.anzu = v.bossPart; k.size = hull ? 495 : v.bossPart ? v.radius() : 0;
  std::string up[2] = { v.pilot, v.callsign }; for (auto& s : up) for (char& c : s) if (c >= 'a' && c <= 'z') c = char(c - 32);
  k.victimLabel = v.ground ? v.def->shortName : v.callsign + (!v.pilot.empty() && up[0] != up[1] ? " \"" + v.pilot + "\"" : "");
  k.killerLabel = killer ? killer->name() : ""; k.victimSide = sideOf(v); k.byPlayer = killer && killer->isPlayer; k.ground = v.ground && !hull;
  kills.push_back(std::move(k));
}
void Recorder::finish(Sim& sim, const std::string& r) { recBeam(sim, sim.time, true); result = r; resultT = sim.time; }
void Recorder::recBeam(Sim& sim, double t, bool final) {
  if (!sim.s2) return;
  const auto& b = sim.s2->beam;
  if (b.firing && (beamCur < 0 || !std::isinf(beams[size_t(beamCur)].end))) { RecBeam n; n.fade = sim.s2->beamFadeSec(); n.dir = b.dir; beams.push_back(std::move(n)); beamCur = int(beams.size()) - 1; }      // 上一發還在淡出又開火：新開一條
  if (beamCur < 0) return;
  RecBeam& c = beams[size_t(beamCur)];
  if (!b.firing && std::isinf(c.end)) c.end = t;
  if (!std::isinf(c.end) && (t - c.end > c.fade || sim.s2->sinking)) { beamCur = -1; return; }
  Vector3 o, d; if (b.firing) { o = b.origin; d = b.dir; } else { d = c.dir; sim.s2->beamShift(o, d); }      // 淡出中方向不變，起點跟著 ANZU
  if (!(c.t.empty() || final || t >= beamNextT)) return;
  beamNextT = t + DT; duration = std::max(duration, t); const double L = 100000 * 0.3048;
  c.t.push_back(float(t)); for (double v : { o.x, o.y, o.z }) c.o.push_back(R0(v)); for (double v : { o.x + d.x * L, o.y + d.y * L, o.z + d.z * L }) c.e.push_back(R0(v));
}

/** t 落在哪兩筆之間：lo、hi、比例 */
static void between(const RecUnit& u, double t, int& lo, int& hi, double& f) {
  lo = 0; hi = int(u.t.size()) - 1; f = 0; if (t >= u.t[size_t(hi)]) { lo = hi; return; }
  while (hi - lo > 1) { const int mid = (lo + hi) >> 1; if (u.t[size_t(mid)] <= t) lo = mid; else hi = mid; }
  f = (t - u.t[size_t(lo)]) / std::max(1e-6, double(u.t[size_t(hi)]) - u.t[size_t(lo)]);
}
bool Recorder::frame(const RecUnit& u, double t, Frame& out) {
  if (u.t.empty() || t < u.t[0] || t > u.end + 0.001) return false;
  int lo, hi; double f; between(u, t, lo, hi, f);
  const auto dir = [&](int i) { const size_t k = size_t(i); const double cp = std::cos(double(u.p[k])); return std::array<double, 6>{ std::sin(double(u.h[k])) * cp, std::sin(double(u.p[k])), -std::cos(double(u.h[k])) * cp, u.ux[k], u.uy[k], u.uz[k] }; };
  const auto A = dir(lo), B = dir(hi); double q[6]; for (size_t i = 0; i < 6; i++) q[i] = A[i] + (B[i] - A[i]) * f;
  const auto unit = [](double x, double y, double z) { double l = std::sqrt(x * x + y * y + z * z); if (l == 0) l = 1; return std::array<double, 3>{ x / l, y / l, z / l }; };
  const auto F = unit(q[0], q[1], q[2]), N = unit(q[3], q[4], q[5]), W = unit(F[1] * N[2] - F[2] * N[1], F[2] * N[0] - F[0] * N[2], F[0] * N[1] - F[1] * N[0]);
  out.f = F; out.w = W; out.n = { W[1] * F[2] - W[2] * F[1], W[2] * F[0] - W[0] * F[2], W[0] * F[1] - W[1] * F[0] }; return true;
}
double Recorder::segStart(const RecUnit& u, double t) {
  double s = u.t.empty() ? 0 : u.t[0]; for (int k : u.cut) if (u.t[size_t(k)] <= t + 1e-6) s = std::max(s, double(u.t[size_t(k)])); return s;
}
bool Recorder::sample(const RecUnit& u, double t, Sample& out) {
  if (u.t.empty() || t < u.t[0] || t > u.end + 0.001) return false;
  int lo, hi; double f; between(u, t, lo, hi, f); int a = std::max(0, lo - 1), d = std::min(int(u.t.size()) - 1, hi + 1);
  const auto cut = [&](int i) { return std::find(u.cut.begin(), u.cut.end(), i) != u.cut.end(); };
  if (!u.cut.empty() && lo != hi) { if (cut(hi)) f = 0; if (cut(lo)) a = lo; if (cut(d)) d = hi; }      // 斷開的地方不內插
  const auto cr = [&](const std::vector<float>& v) { const double p0 = v[size_t(a)], p1 = v[size_t(lo)], p2 = v[size_t(hi)], p3 = v[size_t(d)], f2 = f * f; return lo == hi ? p1 : 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f2 * f); };
  const auto ang = [&](const std::vector<float>& v) { double q = double(v[size_t(hi)]) - v[size_t(lo)]; if (q > kPi) q -= 2 * kPi; else if (q < -kPi) q += 2 * kPi; return v[size_t(lo)] + q * f; };
  out = { cr(u.x), cr(u.y), cr(u.z), ang(u.h), u.p[size_t(lo)] + (double(u.p[size_t(hi)]) - u.p[size_t(lo)]) * f, ang(u.r) }; return true;
}

std::optional<MushroomOutline> mushroomOutline(double cy, double t) {
  if (t < 0.3 || t > 45) return std::nullopt;
  const double H = cy + 300 * std::min(1.0, t / 2) + 8000 * (1 - std::exp(-std::max(0.0, t - 0.8) / 10)), A = 400 + 2600 * (1 - std::exp(-t / 9)), a = 300 + 900 * (1 - std::exp(-t / 8)), grow = std::min(1.0, t / 1.8);
  const double q = clamp((t - 28) / 17, 0, 1), fade = q * q * (3 - 2 * q); MushroomOutline o;
  o.fadeY = fade > 0 ? cy - 1500 + (H + a * 1.6 - cy + 3000) * fade + 600 : -1e9; o.capR = (A + a * 0.95) * grow + a * 0.5; o.capTop = H + (a * 0.65 + a * 0.5) * grow; o.capBot = H - a * 0.85 * grow;
  const double vis = clamp((t - 1.2) / 6, 0, 1);
  if (vis > 0) {
    const double top = H - a * 0.55, y0 = cy * 0.2, yTop = y0 + (top - y0) * vis, k = 1 - std::exp(-t / 10);
    for (int i = 0; i <= 4; i++) { const double y = y0 + (yTop - y0) * i / 4, u = clamp((y - y0) / std::max(1.0, top - y0), 0, 1); o.stem.push_back({ y, ((170 + 330 * k) * 0.8 + (330 + 400 * k) * 0.45) * (1 + 1.6 * u * u * u) }); }
  }
  return o;
}

} // namespace sim
} // namespace azr
