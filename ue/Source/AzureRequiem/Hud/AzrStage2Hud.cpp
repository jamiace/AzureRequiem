// 第二關（ANZU）的抬頭顯示：移植自 src/ui/CombatHUD.ts 的 drawS2、drawShockPanel、drawRebootFx、雷達裡第二關的部分、drawWarnings 的假飛彈
#include "AzrCombatHudCore.h"
#include "AzrHudPaint.h"
#include <algorithm>
#include <cstdio>
#include <random>

namespace azr {
using namespace hud;
namespace {
void Slab(HudList& o, double x, double y, double w, double h, HudColor c, double a = 1) { o.quads.push_back({{x, y, x + w, y, x + w, y + h, x, y + h}, {a, a}, c}); }
double Rnd() { static std::mt19937 g(7); return std::uniform_real_distribution<double>(0, 1)(g); }
double Hash(double v) { const double s = std::sin(v) * 43758.5453; return s - std::floor(s); }
/** 繞著畫面中央的紅箭頭，指向 at */
void Toward(Painter& p, const sim::Vector3& at) {
  const double cx = p.v.w / 2, cy = p.v.h / 2, k = p.k, z = 15 * k; const Proj q = p.Project(V3(at.x, at.y, at.z)); double dx = q.x - cx, dy = q.y - cy; if (!q.front) { dx = -dx; dy = -dy; }
  const double a = std::hypot(dx, dy) < 1e-3 ? 0 : std::atan2(dy, dx), x = cx + std::cos(a) * 300 * k, y = cy + std::sin(a) * 300 * .85 * k, c = std::cos(a), s = std::sin(a);
  auto X = [&](double u, double v) { return x + u * c - v * s; }; auto Y = [&](double u, double v) { return y + u * s + v * c; };
  p.Area({{X(z, 0), Y(z, 0), X(-z * .7, -z * .7), Y(-z * .7, -z * .7), X(-z * .3, 0), Y(-z * .3, 0), X(-z * .7, z * .7), Y(-z * .7, z * .7)}}, HudColor::Alert, 1);
}
/** 整份清單換成一種顏色、往旁邊挪一點 */
void Split(const HudList& src, HudList& to, HudColor col, double dx, double dy, double a) {
  for (HudLine l : src.lines) { for (auto& q : l.pts) { q.first += dx; q.second += dy; } l.col = col; l.alpha *= a; l.plain = true; to.lines.push_back(std::move(l)); }
  for (HudText t : src.texts) { t.x += dx; t.y += dy; t.col = col; t.alpha *= a; to.texts.push_back(std::move(t)); }
}
void Rings(Painter& c, double x, double y, double a, double base) { c.plain = true; c.alpha = .85 * (1 - a); for (const double f : {1., .55}) c.Ring(x, y, (4 + 24 * a) * f * c.k * base, HudColor::Ripple, 1.6); c.plain = false; c.alpha = 1; }
} // namespace

void CombatHud::Ghosts(Painter& p, sim::Sim& sim) {
  if (!sim.s2 || sim.freeFlight) return; const auto& s2 = *sim.s2;
  for (const auto& g : s2.ghosts) Toward(p, g.pos); if (sim.player->incoming.empty() && s2.ghosts.empty() && s2.unknownWarn()) Toward(p, s2.beam.origin);
}

/** 震盪束的射擊軌道：紅線從 ANZU 伸出去，跟著瞄準轉，後面拖一片淡掉的紅光（看得出從哪邊掃過來）；鎖定後停住、一直亮。紅帶就是會被打中的寬度，雷達比例小時至少 10 點寬 */
void CombatHud::BeamSweep(Painter& c, const RadarView& r, const sim::Vector3& o, const sim::Vector3& d, bool locked) {
  constexpr double Trail = .6;      // 【提案】紅光留幾秒
  const auto& B = sim::STINGRAY().beam; const double yaw = std::atan2(d.z, d.x), len = B.range * std::hypot(d.x, d.z); const auto a = r.at(o.x, o.z); auto tip = [&](double h) { return r.at(o.x + std::cos(h) * len, o.z + std::sin(h) * len); };
  beamTrail.erase(std::remove_if(beamTrail.begin(), beamTrail.end(), [&](const auto& q) { return clock - q.first > Trail; }), beamTrail.end()); beamTrail.push_back({clock, yaw});
  for (size_t i = 1; i < beamTrail.size(); i++) {
    const auto p = tip(beamTrail[i - 1].second), q = tip(beamTrail[i].second); auto al = [&](size_t j) { const double f = 1 - (clock - beamTrail[j].first) / Trail; return .4 * f * f; };
    c.out.quads.push_back({{a.first, a.second, a.first, a.second, q.first, q.second, p.first, p.second}, {al(i - 1), al(i)}, HudColor::BeamRay});
  }
  const auto b = tip(yaw); const double lit = locked || long(std::floor(clock / .2)) % 2 == 0 ? 1 : .6;      // 鎖定前一亮一暗（不會整條消失，才看得出在掃），鎖定後一直亮
  c.plain = true; c.alpha = (locked ? .5 : .3) * lit; c.Line({a.first, a.second, b.first, b.second}, HudColor::BeamRay, std::max(10., 2 * B.radius * r.sc / c.k));
  c.plain = false; c.alpha = lit; c.Line({a.first, a.second, b.first, b.second}, HudColor::BeamRay, locked ? 3.6 : 2.8); c.alpha = 1;
}

void CombatHud::Radar2(Painter& c, sim::Sim& sim, const RadarView& r, double rx, double rz, double fx, double fz) {
  const auto& s2 = *sim.s2; const auto& P = sim::STINGRAY(); const double k = c.k; auto in = [&](const std::pair<double, double>& q, double m) { return q.first > r.x0 + m * k && q.first < r.x0 + r.S - m * k && q.second > r.y0 + m * k && q.second < r.y0 + r.S - m * k; };
  for (const auto& g : s2.ghosts) {      // 假飛彈：和追玩家的真飛彈一樣
    const auto q = r.at(g.pos.x, g.pos.z); if (!in(q, 2)) continue; const double dx = g.vel.x * rx + g.vel.z * rz, dy = -(g.vel.x * fx + g.vel.z * fz), l = std::max(1e-9, std::hypot(dx, dy)), t = 13 * k; c.Line({q.first, q.second, q.first - dx / l * t, q.second - dy / l * t}, HudColor::Alert, 2.7);
  }
  if (s2.lostMark && s2.stage == "search") if (const auto q = r.at(s2.lostMark->x, s2.lostMark->z); in(q, 6)) {      // RAVEN 1 失聯的地方
    const double z = 6 * k; c.plain = true; c.Line({q.first - z, q.second - z, q.first + z, q.second + z}, HudColor::Friend, 2); c.Line({q.first + z, q.second - z, q.first - z, q.second + z}, HudColor::Friend, 2); c.plain = false; c.Text("LOST", q.first + 9 * k, q.second - 9 * k, 11, HudColor::Friend, -1);
  }
  for (const auto& w : s2.ripples) { const double a = (sim.time - w.t) / P.search.rippleLife; if (a < 0 || a > 1) continue; if (const auto q = r.at(w.x, w.z); in(q, 4)) Rings(c, q.first, q.second, a, 1); }
  if (s2.beamWarned() && (s2.beam.firing || (s2.countdown && s2.beam.charge > 0))) BeamSweep(c, r, s2.beam.origin, s2.beam.dir, s2.beamLocked()); else beamTrail.clear();
  if (s2.jamming()) {      // 干擾：整張雪花，只有 ANZU 周圍是乾淨的
    const auto e = r.at(s2.pos.x, s2.pos.z); const double er = P.search.eyeR * r.sc, seed = std::floor(clock / .06), z = 1.2 * k;
    for (int i = 0; i < 900; i++) {
      const double x = r.x0 + Hash((i + 1) * 127.1 + seed * 311.7) * r.S, y = r.y0 + Hash((i + 1) * 269.5 + seed * 183.3) * r.S; if ((x - e.first) * (x - e.first) + (y - e.second) * (y - e.second) < er * er) continue;
      Slab(c.out, x, y, z, z, HudColor::Snow, .25 + .45 * Hash((i + 1) * 74.7 + seed * 19.1));
    }
  }
}

bool CombatHud::Contact2(Painter& c, sim::Sim& sim, sim::Aircraft& ac, const RadarView& r, double rx, double rz, double fx, double fz, bool& off) {
  const auto& s2 = *sim.s2; const double k = c.k; const auto q = r.at(ac.pos().x, ac.pos().z); auto in = [&](double m) { return q.first > r.x0 + m * k && q.first < r.x0 + r.S - m * k && q.second > r.y0 + m * k && q.second < r.y0 + r.S - m * k; };
  if (ac.bossPart && (!ac.isHull() || s2.cloaked)) return true;      // 部件不畫；迷彩中看不見
  if (s2.jamming()) {      // 干擾中每個敵人只剩一圈圈的漣漪，大小跟著機體
    if (!in(4)) return true; const double per = 2.4, ph = std::fmod(sim.time + std::fmod(ac.id * .618, 1) * per, per); if (ph > 1.5) return true;
    Rings(c, q.first, q.second, ph / 1.5, ac.isHull() ? std::max(2.4, 990. / 2 * r.sc / (28 * k)) : ac.def->id == "UAV" || ac.callsign == "UAV" ? .55 : ac.boss() || ac.ace ? 1.2 : .9); return true;
  }
  if (!ac.isHull()) return false; if (!in(5)) { off = true; return true; }
  const auto& f = ac.state.fwd; const double a = std::atan2(-(f.x * fx + f.z * fz), f.x * rx + f.z * rz), co = std::cos(a), si = std::sin(a), z = 13 * k, x = q.first, y = q.second;
  auto dart = [&](double s, double al) { auto X = [&](double u, double v) { return x + u * co - v * si; }; auto Y = [&](double u, double v) { return y + u * si + v * co; }; c.Area({{X(s, 0), Y(s, 0), X(-s * .75, -s * .7), Y(-s * .75, -s * .7), X(-s * .3, 0), Y(-s * .3, 0), X(-s * .75, s * .7), Y(-s * .75, s * .7)}}, HudColor::Warn, al); };
  dart(z * 1.7, .24); dart(z, 1); c.Line({x, y - 23 * k, x + 23 * k, y, x, y + 23 * k, x - 23 * k, y}, HudColor::Warn, 1.8, true);
  if (sim.player->target && sim.player->target->bossPart) c.Ring(x, y, 16 * k, HudColor::Warn, 2); return true;
}

void CombatHud::Stage2(HudList& out, sim::Sim& sim, const HudView& view, double dt) {
  if (!sim.s2 || sim.freeFlight) return; const auto& s2 = *sim.s2; Painter p{out, view, view.h / 1080}; const double k = p.k, W = view.w, H = view.h, cx = W / 2, cy = H / 2; const bool blink = long(std::floor(clock / .2)) % 2 != 0, live = s2.stage != "end";
  char s[64];
  if (s2.distKm >= 0 && live) {
    p.Text("ANZU → FIRING POSITION", W - 95 * k, 428 * k, 15, HudColor::Dim, 1); std::snprintf(s, sizeof s, "%.1f KM", s2.distKm); p.Text(s, W - 95 * k, 454 * k, 26, s2.distKm < 20 ? (blink ? HudColor::Alert : HudColor::Warn) : HudColor::Hud, 1);
  }
  if (const double bk = s2.barK(); s2.hull && s2.revealed && live && bk > 0) {      // 耐久條：從左邊長到目前的耐久
    const double bw = 300 * k, bh = 9 * k, x = cx - bw / 2, y = 30 * k, f = std::min(s2.hpFrac(), bk * bk * (3 - 2 * bk)), a = std::min(1., bk * 3); p.alpha = a;
    Slab(out, x - 2 * k, y - 2 * k, bw + 4 * k, bh + 4 * k, HudColor::MapBg, .55 * a); Slab(out, x, y, bw * f, bh, f > .4 ? HudColor::Warn : HudColor::Alert, a); for (const double m : {.8, .4, .2}) Slab(out, x + bw * m - 1, y - 2 * k, 2, bh + 4 * k, HudColor::EndOk, .55 / .82 * a);
    p.Text("ANZU", x, y - 13 * k, 16, HudColor::Warn, -1); p.Text("ENGINES " + Num(s2.enginesLeft()) + "/8" + (s2.hpZero && s2.coreAlive() ? " ・ SHOCK GEN" : ""), x + bw, y - 13 * k, 16, s2.hpZero ? (blink ? HudColor::Alert : HudColor::Warn) : HudColor::Dim, 1);
    if (s2.cloaked) p.Text("OPTICAL CAMOUFLAGE ACTIVE", cx, y + 22 * k, 15, HudColor::Dim, 0); p.alpha = 1;
  }
  if (s2.analyzing() && sim.player->alive) {      // 近距離分析：目標留在圈裡累計 5 秒
    const double r = std::min(H * .36, std::tan(25 * HudDeg) * H / 2 / std::tan(view.fovDeg * HudDeg / 2)), kk = s2.confirmK(); HudLine l; for (int i = 0; i < 96; i++) l.pts.push_back({cx + std::cos(i * 6.283185307 / 96) * r, cy + std::sin(i * 6.283185307 / 96) * r});
    l.close = true; l.col = kk > 0 ? HudColor::Warn : HudColor::Dim; l.width = std::max(1., 1.5 * k); l.dashOn = 6 * k; l.dashOff = 8 * k; p.Push(std::move(l));
    if (kk > 0) { p.Ring(cx, cy, r + 5 * k, HudColor::Warn, 4, -1.5707963, -1.5707963 + 6.28318 * std::min(kk, .9999)); p.Text("ANALYZING " + Num(Rounded(kk * 100)) + "%", cx, cy + r + 22 * k, 15, HudColor::Warn, 0); }
    else p.Text("ANALYZE — CLOSE TO 1,000 FT", cx, cy + r + 22 * k, 15, HudColor::Dim, 0);
  }
  if (s2.countdown) {      // 震盪束警告：畫在目標框上面
    out.over.push_back({{}, 0, 0, W, H}); HudList& o = out.over.back().list; Painter q{o, view, k}; const int n = std::max(0, int(std::ceil(*s2.countdown))); const double pw = 330 * k, ph = 132 * k, x = cx - pw / 2, y = cy - 300 * k; const bool hot = s2.beamLocked() && std::fmod(clock * 8, 2) < 1;
    Slab(o, x, y, pw, ph, hot ? HudColor::ShockHot : HudColor::ShockBg, hot ? .78 : .72); q.plain = true; q.Box(x, y, pw, ph, HudColor::ShockLit, 1.5); q.plain = false;
    const double tx = x + 18 * k, ty = y + 22 * k, ts = 13 * k; q.Area({{tx, ty + ts, tx + ts * 1.15, ty + ts, tx + ts * .575, ty - ts * .1}}, HudColor::Alert, 1); Slab(o, tx + ts * .53, ty + ts * .25, ts * .1, ts * .38, HudColor::Black); Slab(o, tx + ts * .53, ty + ts * .74, ts * .1, ts * .1, HudColor::Black);
    q.Text("SHOCK WARNING", x + 42 * k, y + 28 * k, 19, HudColor::Alert, -1); std::snprintf(s, sizeof s, "00:%02d", n); q.Text(s, cx, y + 66 * k, 40, HudColor::Alert, 0);
    const double gap = 4 * k, bw = (pw - 36 * k - gap * 9) / 10; for (int i = 0; i < 10; i++) Slab(o, x + 18 * k + i * (bw + gap), y + 92 * k, bw, 9 * k, i < n ? HudColor::ShockLit : HudColor::ShockOff, i < n ? 1 : .55);
    q.Text("INCOMING SHOCK WAVE", cx, y + 118 * k, 13, HudColor::Alert, 0);
    if (sim::STINGRAY().beam.modeHint != 0) { const double mx = x + pw + 16 * k; const bool b = s2.beamLead; q.Text(b ? "MODE B" : "MODE A", mx, y + 28 * k, 16, HudColor::Alert, -1); q.Text(b ? "倒數 2 秒鎖定" : "倒數 1 秒鎖定", mx, y + 52 * k, 13, HudColor::Alert, -1); q.Text(b ? "打前置量（預測位置）" : "打你當下的位置", mx, y + 72 * k, 13, HudColor::Alert, -1); }
  }
  if (s2.blackoutUntil < 0) return;
  if (const double e = sim.time - s2.blackoutUntil; e >= 0 && e < 3) {      // 恢復：紅、青兩個色版左右錯開，越來越小；整個畫面紅黑閃。網頁是加上去的光，這裡墊在字的下面【差異】
    const double f = 1 - e / 3, d = std::max(1., std::floor(W * (.004 + .006 * Rnd()) * f + .5)); HudLayer both{{}, 0, 0, W, H};
    for (const double g : {-1., 1.}) { const HudColor c = g < 0 ? HudColor::SplitRed : HudColor::SplitCyan; const double dy = std::floor((Rnd() - .5) * d * .6 + .5); for (const HudLayer& l : out.layers) Split(l.list, both.list, c, g * d, dy, .8 * f); Split(out, both.list, c, g * d, dy, .8 * f); }
    out.layers.insert(out.layers.begin(), std::move(both)); flickT -= dt; if (flickT <= 0) { flickT = .04 + Rnd() * .08; flick = Rnd(); }
    out.over.push_back({{}, 0, 0, W, H}); Slab(out.over.back().list, 0, 0, W, H, flick > .5 ? HudColor::FlickRed : HudColor::Black, std::min(1., f * f * (.25 + .5 * flick)));
  }
  if (const double left = s2.blackoutUntil - sim.time; left > 0) { out.over.push_back({{}, 0, 0, W, H}); HudList& o = out.over.back().list; Slab(o, 0, 0, W, H, HudColor::Black, std::min(1., left * 2.5)); Painter q{o, view, k}; if (blink) q.Text("SYSTEM REBOOT", cx, cy, 30, HudColor::Alert, 0); }
}
} // namespace azr
