// AzrCombatHudCore 實作（數字全部照網頁版，不在這裡調）
#include "AzrCombatHudCore.h"
#include "AzrHudPaint.h"
#include "../Sim/AzrS2State.h"
#include "AzrStage3Hud.h"
#include "AzrPlaneIcons.h"
#include "../Sim/AzrHudRange.h"
#include "../Sim/AzrTerrain.h"

namespace azr {
using namespace hud;
namespace {
// F-14 的俯視外框（機鼻朝上，畫面高 1080 時的點數）：tools/ue/arms/make_hud_icon.py 從遊戲裡的模型投影出來
const std::vector<double> F14Icon{-0.2, -64.6, 2.8, -55.9, 4.9, -44.3, 4.9, -32.7, 5.8, -32.3, 4.9, -30.6, 5.4, -18.9, 6.2, -18.9, 6.2, -22.4, 11.0, -22.4, 11.8, -18.1, 21.3, 6.0, 23.5, 7.7, 30.3, 9.0, 30.8, 9.9, 33.8, 9.9, 37.7, 11.6, 51.0, 14.6, 51.9, 15.5, 60.9, 17.2, 63.1, 18.5, 66.5, 25.4, 66.1, 27.5, 17.9, 28.0, 16.1, 26.3, 15.7, 22.8, 14.8, 34.9, 32.1, 56.4, 33.4, 59.0, 33.4, 61.1, 28.6, 64.6, 15.3, 61.5, 13.6, 57.2, 12.7, 60.3, 11.0, 60.3, 10.1, 62.8, 10.1, 61.1, 9.3, 60.3, 6.2, 60.3, 5.4, 57.7, 4.5, 58.5, 2.4, 58.5, 1.9, 62.4, 1.1, 63.7, -0.2, 63.3, -1.5, 63.7, -2.4, 62.4, -2.4, 59.0, -5.8, 57.7, -6.7, 60.3, -9.7, 60.3, -10.5, 61.1, -10.5, 62.8, -11.0, 60.7, -13.1, 60.3, -14.0, 57.2, -15.7, 61.5, -29.1, 64.6, -33.8, 61.1, -33.8, 59.0, -32.5, 56.4, -15.3, 34.9, -16.1, 22.8, -16.6, 26.3, -18.3, 28.0, -66.9, 27.1, -65.6, 21.9, -63.5, 18.5, -61.3, 17.2, -52.3, 15.5, -51.4, 14.6, -38.1, 11.6, -34.2, 9.9, -31.2, 9.9, -30.8, 9.0, -23.9, 7.7, -21.7, 6.0, -14.0, -13.3, -11.4, -22.4, -6.7, -22.4, -6.7, -18.9, -5.8, -18.9, -5.4, -30.6, -6.2, -32.3, -5.4, -32.7, -5.4, -44.3, -3.2, -55.9};
V3 To(const sim::Vector3& v) { return V3(v.x, v.y, v.z); }
double Dist(const sim::Vector3& a, const sim::Vector3& b) { return std::sqrt(a.distanceToSquared(b)); }
std::string DistText(double d) { const double ft = d * 3.28084; return Num(ft >= 3000 ? Rounded(ft / 10) * 10 : Rounded(ft)); }
std::string Upper(std::string s) { for (char& c : s) if (c >= 'a' && c <= 'z') c -= 32; return s; }
constexpr double CharW = 0.54;      // Share Tech Mono 每個字的寬（字級的幾倍）；只用來估標籤有沒有疊到
double TextW(const std::string& s, double px) { int n = 0; for (unsigned char c : s) if ((c & 0xC0) != 0x80) n++; return n * CharW * px; }
/** 各兵裝的圖示（CombatHUD.ts weaponShape） */
std::vector<double> WeaponShape(const std::string& id) {
  if (id == "QAAM") return {0, -32, 3.5, -22, 3.5, -12, 8, -6, 3.5, -4, 3.5, 22, 9, 32, 9, 38, -9, 38, -9, 32, -3.5, 22, -3.5, -4, -8, -6, -3.5, -12, -3.5, -22};
  if (id == "4AAM") return {0, -18, 5, -8, 5, 24, 10, 32, 10, 38, -10, 38, -10, 32, -5, 24, -5, -8};
  if (id == "HVAA") return {0, -38, 5, -22, 5, 24, 11, 34, 11, 38, -11, 38, -11, 34, -5, 24, -5, -22};
  if (id == "SAAM") return {0, -30, 4, -18, 4, -2, 11, 10, 4, 12, 4, 26, 9, 34, 9, 38, -9, 38, -9, 34, -4, 26, -4, 12, -11, 10, -4, -2, -4, -18};
  if (id == "MSL_HS") return {0, -36, 3.5, -24, 3.5, 26, 7.5, 34, 7.5, 38, -7.5, 38, -7.5, 34, -3.5, 26, -3.5, -24};
  return {0, -30, 4, -18, 4, 22, 9, 32, 9, 38, -9, 38, -9, 32, -4, 22, -4, -18};
}
} // namespace

void TargetLocator::Update(const V3* to, const void* id, const AircraftState& s, bool on, double dt, bool fast) {
  if (!to || last != id) { *this = TargetLocator(); if (!to) return; last = id; }
  const double l = std::sqrt(DotV(*to, *to)); if (l < 1e-3) { alpha = 0; return; }
  const V3 d(to->x / l, to->y / l, to->z / l); const double angle = std::acos(Lim(DotV(d, s.fwd), -1, 1)), x = DotV(d, s.right), y = -DotV(d, s.up);
  auto resp = [&](double r) { return fast ? 1.0 : 1 - std::exp(-r * std::max(0.0, dt)); };
  if (std::hypot(x, y) > 0.02) { const double want = std::atan2(y, x); if (!hasDir) { ang = want; hasDir = true; } else { double da = want - ang; da = std::atan2(std::sin(da), std::cos(da)); ang += da * resp(22); } }
  else hasDir = true;      // 正後方：沿用上一次的方向，沒有就指向上方
  dirX = std::cos(ang); dirY = std::sin(ang);
  double t = Lim((angle - 30 * HudDeg) / (120 * HudDeg), 0, 1); t = t * t * (3 - 2 * t); extension += (24 + 116 * t - extension) * resp(14);
  alpha = Lim(alpha + (on ? -1 : 1) * std::max(0.0, dt) / (on ? 0.10 : 0.06), 0, 1);
}

void CombatHud::Band(const std::string& s, bool ok) { if (!ok && bandOk && bandT > 0) return; band = s; bandOk = ok; bandT = 2.2; }
void CombatHud::Toast(const std::string& s, double sec) { toast = s; toastT = sec; }

void CombatHud::Weapons(Painter& p, sim::Aircraft& pl) {
  sim::WeaponSystem& ws = *pl.weapons; const double k = p.k, xr = p.v.w - 95 * k, xn = xr - 148 * k; double y = p.v.h - 380 * k;
  auto row = [&](const std::string& name, const std::string& count, bool sel, HudColor c) { if (sel) p.Text(">", xn - 24 * k, y, 27, c, -1); p.Text(name, xn, y, 27, c, -1); p.Text(count, xr, y, 27, c, 1); y += 33 * k; };
  auto n = [](double v) { return v > 0 ? Num(Rounded(v)) : std::string("---"); };
  row("GUN", ws.infiniteGun ? "\xE2\x88\x9E" : n(ws.gunAmmo), false, ws.infiniteGun || ws.gunAmmo > 0 ? HudColor::Hud : HudColor::Dim);
  for (const char* kd : {"std", "sp1", "sp2"}) {
    sim::WeaponSlot* sl = ws.slotOf(kd); if (!sl) { row("-----", "---", false, HudColor::Dim); continue; }
    row(sl->def->name, n(sl->ammo), sl == ws.current(), sl->ammo > 0 ? HudColor::Hud : HudColor::Dim);
  }
  row("FLR", Num(Rounded(pl.flares)), false, pl.flares > 0 ? HudColor::Hud : HudColor::Dim);
  const double dmg = pl.damagePct(); const HudColor dc = dmg >= 75 ? HudColor::Alert : dmg >= 45 ? HudColor::Warn : HudColor::Hud; row("DMG", Num(Rounded(dmg)) + "%", false, dc);

  const double ix = p.v.w - 213 * k, iy = p.v.h - 125 * k; auto shape = [&](const std::vector<double>& s, double cx, double cy, double wx) { std::vector<double> o(s); for (size_t i = 0; i < o.size(); i += 2) { o[i] = cx + s[i] * k * wx; o[i + 1] = cy + s[i + 1] * k; } return o; };
  auto outline = [&](const std::vector<double>& s, HudColor c, double lw) { HudLine l; for (size_t i = 0; i < s.size(); i += 2) l.pts.push_back({s[i] + p.ox, s[i + 1] + p.oy}); l.close = true; l.col = c; l.width = std::max(1.0, lw * k); l.alpha = p.alpha; p.out.lines.push_back(std::move(l)); };
  { const auto body = shape(PlaneIcon(pl.def->id, F14Icon), ix, iy + 2 * k, 1); p.Area({body}, dc, dc == HudColor::Hud ? .28 : .3); outline(body, dc, 1.4); }      // 網頁的外框是 3.2 點縮到 .43 倍
  // 兵裝圖示：數量＝掛架數，裝填中由下往上填滿，裝好時亮一下
  sim::WeaponSlot* cur = ws.current(); if (!cur) return; const int nr = int(std::min<size_t>(cur->rails.size(), 8)), per = (nr + 1) / 2;
  for (int i = 0; i < nr; i++) {
    const double sx = i % 2 == 0 ? -1 : 1, mx = ix + sx * (84 + i / 2 * 20) * k, t = cur->rails[i], prog = cur->ammo > 0 ? Lim(1 - t / cur->def->reload, 0, 1) : 0; const bool ready = cur->ammo > 0 && t <= 0;
    const auto sh = shape(WeaponShape(cur->def->id), mx, iy, per > 1 ? .78 : 1); const HudColor c = ready ? HudColor::Hud : HudColor::Dim; const double bot = iy + 38 * k, H = 72 * k;
    if (prog > 0) {
      const double flash = ready ? Lim(1 - (clock - readyAt[i]) / .5, 0, 1) : 0; p.Area({sh}, HudColor::Hud, ready ? .78 * (1 - flash) : .42, bot - H * prog, bot); if (flash > 0) p.Area({sh}, HudColor::White, .98 * flash, bot - H * prog, bot);
      if (!ready) { const double yy = bot - H * prog, a = p.alpha; p.alpha = .9 * a; p.Line({mx - 11 * k, yy, mx + 11 * k, yy}, HudColor::White, 1.6); p.alpha = a; }
    }
    outline(sh, c, 1.6);
    if (ready && railPrev[i] == 0 && railWs == cur) readyAt[i] = clock;
    railPrev[i] = ready;
  }
  if (railWs != cur) { railWs = cur; for (double& r : readyAt) r = -9; }
  double last = -9; for (double r : readyAt) last = std::max(last, r);
  if (const double ra = Lim(1.2 - (clock - last), 0, 1); ra > 0) { p.alpha = ra; p.Text(cur->def->name + " READY", p.v.w / 2, p.v.h / 2 + 100 * k, 22, HudColor::Hud, 0); p.alpha = 1; }
}

void CombatHud::Targets(Painter& p, sim::Sim& sim, sim::Aircraft& pl, const AircraftState& now, double dt) {
  using sim::Aircraft; sim::WeaponSystem& ws = *pl.weapons; const double k = p.k, w = p.v.w, h = p.v.h, cx = w / 2, cy = h / 2, focal = h / 2 / std::tan(p.v.fovDeg * HudDeg / 2);
  const Proj bore = p.Project(MulAdd(now.pos, now.fwd, 4000));
  if (clock - nextAt > .1) { nextAt = clock; next = sim.peekNextTarget(pl); }
  // 匿蹤機：從雷達上消失時，指引和雷達的箭頭淡出；不在中央框裡（或電漿匿蹤）連框也淡出
  for (Aircraft* ac : sim.aircraft) {
    if (!ac->active() || !sim.isStealth(*ac)) { ac->hidden = false; ac->boxA = ac->arrowA = 1; continue; }
    const Proj q = p.Project(To(ac->pos())); const bool in = q.on && q.x > cx - 226 * k && q.x < cx + 226 * k && q.y > cy - 196 * k && q.y < cy + 186 * k; const double f = std::min(1.0, dt / .35);
    ac->hidden = ac->cloakT > 0 && (!in || ac->plasma); auto go = [f](double& v, double to) { v += (to - v) * f; if (v < .02) v = 0; if (v > .98) v = 1; }; go(ac->boxA, ac->hidden ? 0 : 1); go(ac->arrowA, ac->cloakT > 0 ? 0 : 1);
  }
  edgeL.clear(); edgeR.clear(); Aircraft* nxt = next && next->active() ? next : nullptr; const double hudR = sim::hudRangeM(pl);
  struct Ent { Aircraft* ac; Proj p; double d, size, fs, lw; std::vector<std::string> lines; bool show; double r[4]; }; std::vector<Ent> ents; Proj selP; bool bSel = false; double selD = 0;
  for (Aircraft* ac : sim.entities()) {
    if (ac == &pl || !ac->active() || !sim::allyHudVisible(*ac, pl)) continue;
    const Proj q = p.Project(To(ac->pos())); const double d = Dist(ac->pos(), pl.pos()); const bool foe = ac->faction == "enemy", sel = ac == pl.target && d <= hudR && !(ac->hidden && ac->boxA <= 0);
    if (sel) { selP = q; bSel = true; selD = d; }
    if (!q.on) { if (!foe && !ac->ground) EdgeName(p, q, ac->name()); continue; }      // 僚機在畫面外：畫面邊緣的箭頭與名字
    double size = Lim(ac->radius() * 2.4 * focal / std::max(d, 1.0), (foe ? 38 : 30) * k, 120 * k);
    if (ac->bossPart) size = ac->isHull() ? Lim(ac->radius() * 2.4 * focal / std::max(d, 1.0), 60 * k, 260 * k) * .5 : Lim(ac->radius() * 2.2 * focal / std::max(d, 1.0), (ac == pl.target ? 30 : 12) * k, 70 * k);      // ANZU 本體和部件
    if (ac->rangeTarget) size = 2 * std::max(16 * k, std::min(h * .45, ac->radius() * focal / std::max(d, 1.0)));      // 標靶的框照打靶場的畫法：跟著靶面變大（最大的靶直徑 2,960 m，120 點的框會縮在正中央）
    if (foe && d > hudR) continue;
    if (!foe) { p.Box(q.x - size / 2, q.y - size / 2, size, size, HudColor::Friend, 1.6); if (d < 6000 || ac->ground) p.Text(ac->ground ? ac->def->shortName : ac->name(), q.x + size / 2 + 7 * k, q.y - size / 2 + 7 * k, 16, HudColor::Friend, -1); continue; }
    Ent e{ac, q, d, size, sel ? 20. : 16., 0, {}, true, {q.x, q.y, 0, 0}};
    const bool locked = std::any_of(ws.locks.begin(), ws.locks.end(), [&](auto& l) { return l.target == ac && l.locked; });
    if (!(ac->ground && ac != pl.target && ac != nxt && !locked)) {
      e.lines = {DistText(d), Upper(ac->def->shortName)}; if (!ac->pilot.empty()) e.lines.push_back(ac->pilot);
      for (auto& t : e.lines) e.lw = std::max(e.lw, TextW(t, e.fs * k)); e.r[0] = q.x + size / 2 + 4 * k; e.r[1] = q.y - size / 2 - 4 * k; e.r[2] = e.lw + 8 * k; e.r[3] = e.lines.size() * e.fs * .95 * k + 8 * k;
    }
    ents.push_back(e);
  }
  // 標籤疊在一起時，近的優先
  std::stable_sort(ents.begin(), ents.end(), [](const Ent& a, const Ent& b) { return a.d < b.d; });
  auto hit = [](const double* r, const double* q) { return r[0] < q[0] + q[2] && r[0] + r[2] > q[0] && r[1] < q[1] + q[3] && r[1] + r[3] > q[1]; };
  for (size_t i = 0; i < ents.size(); i++) for (size_t j = 0; j < i; j++) { const Ent& n = ents[j]; const double b[4] = {n.p.x - n.size / 2, n.p.y - n.size / 2, n.size, n.size}; if ((n.show && hit(ents[i].r, n.r)) || (!n.ac->rangeTarget && hit(ents[i].r, b))) { ents[i].show = false; break; } }
  auto draw = [&](const Ent& e) {
    Aircraft& ac = *e.ac; const double h2 = e.size / 2, x = e.p.x, y = e.p.y; const bool sel = &ac == pl.target; const sim::LockState* lock = nullptr; for (auto& l : ws.locks) if (l.target == &ac) { lock = &l; break; }
    const bool locked = lock && lock->locked; const HudColor col = locked ? HudColor::Tgt : ac.isHull() ? HudColor::Warn : ac.ground ? HudColor::Gnd : HudColor::Hud;
    const double lw = sel || locked ? 2.6 : 1.8, dash = sim::lineOfSight(pl.pos().x, pl.pos().y, pl.pos().z, ac.pos().x, ac.pos().y, ac.pos().z) && !(ac.bossPart && !ac.isHull() && sim::belowStingray(pl.pos().y)) ? 0 : 6 * k;      // 虛線＝被山擋住，或是從 ANZU 底下看它的部件
    const double A = (sel || locked || &ac == nxt) && !ac.hidden ? 1 : ac.boxA; if (A <= 0) return; p.alpha = A;      // 匿蹤：框淡出
    if (sel && !locked) p.alpha = .62 + .38 * std::cos(clock * 6.283185307 * 1.25);      // 選定：閃爍
    if (ac.ground && !ac.bossPart) { const double hx = h2 * 1.1, hy = h2 * .95 * .87; p.Line({x - hx, y, x - hx / 2, y - hy, x + hx / 2, y - hy, x + hx, y, x + hx / 2, y + hy, x - hx / 2, y + hy}, col, lw, true, dash, dash * 5 / 6); }
    else p.Line({x - h2, y - h2, x + h2, y - h2, x + h2, y + h2, x - h2, y + h2}, col, lw, true, dash, dash * 5 / 6);
    p.alpha = A;
    if (!ws.canTarget(ac)) { const double q = h2 * .92; const HudColor xc = ac.ground ? HudColor::Gnd : HudColor::Hud; p.alpha = .85; p.Line({x - q, y - q, x + q, y + q}, xc, 2); p.Line({x + q, y - q, x - q, y + q}, xc, 2); p.alpha = A; }
    if (sel) { const double ax = x - h2 - 3 * k, ay = y - h2 - 3 * k, L = 15 * k, W = 6 * k; const std::vector<double> t{ax, ay, ax - L + W * .3, ay - L * .45, ax - L * .45, ay - L + W * .3}; p.Area({t}, col, 1); p.Line({t[0], t[1], t[2], t[3], t[4], t[5]}, col, 1.4, true); }
    if (&ac == nxt && !sel) { const double nx = x - h2, ny = y + h2; p.Line({nx, ny, nx - 7 * k, ny + 8 * k}, HudColor::Hud, 1.4); p.Text("NEXT", nx - 9 * k, ny + 11 * k, 15, HudColor::Hud, 1); }
    if (ac.ace) {
      const double q = 9 * k, g = h2 + 5 * k; const HudColor c = ac.boss() ? HudColor::Warn : HudColor::Tgt;
      for (int s = 0; s < 4; s++) { const double sx = s == 0 || s == 3 ? -1 : 1, sy = s < 2 ? -1 : 1; p.Line({x + sx * g, y + sy * (g - q), x + sx * g, y + sy * g, x + sx * (g - q), y + sy * g}, c, 2.6); }
      p.Text("ACE", x - h2 - 11 * k, y - h2 + 8 * k, 19, c, 1); if (ac.tgt) p.Text("TGT", x - h2 - 11 * k, y - h2 + 27 * k, 16, HudColor::Tgt, 1);
    } else if (ac.tgt) p.Text("TGT", x - h2 - 9 * k, y - h2 + 8 * k, 18, HudColor::Tgt, 1);
    if (e.show || sel || locked || &ac == nxt) for (size_t n = 0; n < e.lines.size(); n++) p.Text(e.lines[n], std::min(x + h2 + 7 * k, w - e.r[2] - 5 * k), Lim(y - h2 + 7 * k, e.fs * k, h - e.r[3]) + n * e.fs * .95 * k, e.fs, n == 2 ? (ac.boss() ? HudColor::Warn : HudColor::Tgt) : HudColor::Hud, -1);
    if (lock && bore.front) {      // 飛彈菱形：從機鼻基準移到框裡，鎖定後變紅；裝填中是虛線
      const double f = locked ? 1 : lock->progress, mx = bore.x + (x - bore.x) * f, my = bore.y + (y - bore.y) * f, r = locked ? (ac.rangeTarget ? std::min(h2, 60 * k) : h2) * .72 : 13 * k, da = ws.readyRails() <= 0 ? 4 * k : 0;
      p.Line({mx, my - r, mx + r, my, mx, my + r, mx - r, my}, locked ? HudColor::Tgt : HudColor::Hud, locked ? 2.4 : 1.8, true, da, da);
    }
  };
  const Ent *eSel = nullptr, *eNext = nullptr;
  for (size_t i = ents.size(); i-- > 0;) { if (ents[i].ac == pl.target) eSel = &ents[i]; else if (ents[i].ac == nxt) eNext = &ents[i]; else draw(ents[i]); p.alpha = 1; }
  if (eNext) draw(*eNext); if (eSel) draw(*eSel); p.alpha = 1;      // 選定的在最上層，NEXT 第二

  Aircraft* t = pl.target && pl.target->active() ? pl.target : nullptr; const double tD = t ? Dist(t->pos(), pl.pos()) : 1e18;
  { // 目標指引：目標離開中央範圍才出現
    Aircraft* lt = t && t->arrowA > .01 && tD <= ws.lockRange() ? t : nullptr; V3 to; bool on = false;
    if (lt) { to = V3(lt->pos().x - now.pos.x, lt->pos().y - now.pos.y, lt->pos().z - now.pos.z); const Proj q = p.Project(To(lt->pos())); on = q.front && std::abs(q.x - cx) < 240 * k && std::abs(q.y - cy) < 200 * k; }
    locator.Update(lt ? &to : nullptr, lt, now, on, dt, pl.input.highG || pl.input.psm);
    if (lt && locator.alpha > .01) {
      const double dx = locator.dirX, dy = locator.dirY, r0 = 205 * k, rT = (205 + locator.extension) * k, hw = 6.5 * k, bx = cx + dx * r0, by = cy + dy * r0, tx = cx + dx * rT, ty = cy + dy * rT; p.alpha = locator.alpha * lt->arrowA;
      p.Line({bx - dy * hw, by + dx * hw, tx, ty, bx + dy * hw, by - dx * hw}, HudColor::Hud, 1.8, true);
      p.Text(lt->ace && !lt->pilot.empty() ? lt->pilot : Upper(lt->def->shortName), Lim(tx + dx * 34 * k, 60 * k, w - 60 * k), Lim(ty + dy * 20 * k + 6 * k, 24 * k, h - 20 * k), 20, lt->boss() ? HudColor::Warn : lt->ace ? HudColor::Tgt : HudColor::Hud, 0); p.alpha = 1;
    }
  }
  if (t && !t->ground && ws.hasLock(t) && selD < ws.lockRange() * .85 && selD > 350 && ws.readyRails() > 0) { p.Box(cx - 51 * k, cy + 135 * k, 102 * k, 36 * k, HudColor::Hud, 2); p.Text("SHOOT", cx, cy + 154 * k, 25, HudColor::Hud, 0); }
  if (const auto* cur = ws.current(); cur && cur->def->multiLock > 1) {
    int n = 0; for (auto& l : ws.locks) n += l.locked; auto two = [](int v) { return (v < 10 ? "0" : "") + Num(v); };
    p.Text(cur->def->name + " [" + two(n) + "/" + two(int(cur->def->multiLock)) + "]", cx, cy + 212 * k, 19, n ? HudColor::Tgt : HudColor::Dim, 0);
  }
  // 機砲準星：前置點在機鼻前方的範圍裡才出現，砲彈就往它指的地方去（WeaponSystem.spawnBullet 讀 gunAim）
  const sim::GunDef& G = sim::GUN(); if (!t || tD >= G.range * G.reticleRange || ws.gunAmmo <= 0) return;
  const double r = 22 * k; double px, py; bool inside; const bool inRange = tD < G.range;
  if (t->plasmaOn()) { if (!bore.front) return; p.Ring(bore.x, bore.y, r, HudColor::Hud, 2); return; }
  sim::Vector3 lead; sim::gunSolution(pl, *t, lead); const double tv = std::tan(p.v.fovDeg * HudDeg / 2), half = h / 2, trk = Lim(G.track, 0, 1);
  auto ang = [&](double box) { return std::atan((box * k - r - 14 * k) * trk / half * tv); }; const double hwA = ang(240), upA = ang(205), dnA = ang(195);
  sim::Vector3 v; v.subVectors(lead, pl.pos()); const double lx = v.dot(pl.state.right), ly = v.dot(pl.state.up), lz = v.dot(pl.state.fwd), ax = std::atan2(lx, std::max(1e-3, lz)), ay = std::atan2(ly, std::max(1e-3, lz));
  inside = lz > 0 && ax >= -hwA && ax <= hwA && ay >= -dnA && ay <= upA;
  const double ca = lz > 0 ? Lim(ax, -hwA, hwA) : (lx < 0 ? -hwA : hwA), cb = lz > 0 ? Lim(ay, -dnA, upA) : (ly >= 0 ? upA : -dnA);
  pl.gunAim.local.set(std::tan(ca), std::tan(cb), -1).normalize(); if (!inside) return;
  pl.gunAim.target = t; pl.gunAim.on = true; pl.gunAim.t = sim.time;
  { const auto& L = pl.gunAim.local; const double m = std::max(50.0, std::sqrt(v.lengthSq())); V3 a = MulAdd(now.pos, now.right, L.x * m); a = MulAdd(a, now.up, L.y * m); a = MulAdd(a, now.fwd, -L.z * m); const Proj q = p.Project(a); if (!q.on) return; px = q.x; py = q.y; }
  const HudColor c = inRange ? HudColor::Tgt : HudColor::Dim;
  if (bSel && selP.on && std::hypot(px - selP.x, py - selP.y) > r * 1.3) { p.alpha = .5; p.Line({selP.x, selP.y, px, py}, c, 1.2); p.alpha = 1; }
  p.Ring(px, py, r, c, inRange ? 3 : 2); { std::vector<double> o; for (int i = 0; i < 10; i++) { o.push_back(px + 2.5 * k * std::cos(i * .6283)); o.push_back(py + 2.5 * k * std::sin(i * .6283)); } p.Area({o}, c, 1); }
  for (int i = 0; i < 4; i++) { const double ux = i == 0 ? 1 : i == 1 ? -1 : 0, uy = i == 2 ? 1 : i == 3 ? -1 : 0; p.Line({px + ux * r * .55, py + uy * r * .55, px + ux * r, py + uy * r}, c, 1.8); }
  if (inRange) { p.Ring(px, py, r + 6 * k, c, 2.4, -1.5707963, -1.5707963 + 6.28318 * Lim(tD / G.range, .03, .9999)); p.Text("GUN", px, py + r + 24 * k, 20, HudColor::Tgt, 0); }      // 射程弧：越近越短
}

void CombatHud::Range(Painter& p, const sim::RangeMode& rg) {
  const double k = p.k, w = p.v.w; int i = 0;
  for (const sim::RangeTarget* t : rg.targets) {
    const double d = Dist(t->pos(), sim::Vector3(p.v.pos.x, p.v.pos.y, p.v.pos.z));
    if (!t->spawned) if (const Proj q = p.Project(To(t->pos())); q.on) {      // 倒下的：淡的框，照樣標距離
      const double h2 = std::max(16 * k, std::min(p.v.h * .45, t->R / (d * std::tan(p.v.fovDeg * HudDeg / 2)) * p.v.h * .5)); p.alpha = .7; p.Box(q.x - h2, q.y - h2, h2 * 2, h2 * 2, HudColor::Dim, 1.8);
      p.Text(DistText(d), q.x + h2 + 7 * k, q.y - h2 + 7 * k, 16, HudColor::Dim, -1); p.Text(t->tname, q.x + h2 + 7 * k, q.y - h2 + 22 * k, 16, HudColor::Dim, -1); p.alpha = 1;
    }
    char s[96]; if (t->spawned) std::snprintf(s, sizeof s, "%s  READY  \xC3\x97%d", t->tname.c_str(), t->hits); else std::snprintf(s, sizeof s, "%s  RESET %.1fs  \xC3\x97%d", t->tname.c_str(), std::max(0.0, 5 - t->downT), t->hits);
    p.alpha = .7; p.Text(s, w - 40 * k, (62 + 7.5 + i++ * 20) * k, 15, HudColor::List, 1); p.alpha = 1;
  }
  p.alpha = .9; p.Text("HITS " + Num(rg.totalHits), w - 40 * k, 44 * k, 20, HudColor::Hud, 1); p.alpha = 1;
}

void CombatHud::Build(HudList& out, sim::Sim& sim, const sim::RangeMode* range, const AircraftState& now, const HudView& view, double dt) {
  sim::Aircraft& pl = *sim.player; clock += std::min(.1, std::max(0.0, dt)); pl.gunAim.target = nullptr; pl.gunAim.on = false;
  Painter p{out, view, view.h / 1080}; const double k = p.k, cx = view.w / 2, cy = view.h / 2;
  if (pl.alive) { Targets(p, sim, pl, now, dt); Weapons(p, pl); Incoming(p, pl); Ghosts(p, sim); } if (range) Range(p, *range); Radar(p, sim, pl, now); Status(p, sim, pl); Stage3Hud(p, sim, pl, long(std::floor(clock / .2)) % 2 != 0);
  if (bandT > 0) {
    bandT -= dt; const double a = Lim(bandT * 2.5, 0, 1), y0 = cy - 50 * k, y1 = cy - 12 * k, X[4] = {cx - 228 * k, cx - 173.3 * k, cx + 173.3 * k, cx + 228 * k}, A[4] = {0, .62 * a, .62 * a, 0}; const HudColor c = bandOk ? HudColor::BandOk : HudColor::BandBad;
    for (int i = 0; i < 3; i++) out.quads.push_back({{X[i], y0, X[i + 1], y0, X[i + 1], y1, X[i], y1}, {A[i], A[i + 1]}, c});
    // 橫條上下外面的光：同 textGlow 的模糊寬度，讓它和其他字一樣會發光（網頁版沒有這一圈；導演 12-28「發光質感要加強」）
    constexpr double At[] = {0, 3, 7, 13, 22}, Lit[] = {.72, .42, .2, .07, 0};
    for (int j = 0; j < 4; j++) for (int i = 0; i < 3; i++) { const double n = At[j] * k, f = At[j + 1] * k; out.quads.push_back({{X[i], y0 - f, X[i + 1], y0 - f, X[i + 1], y0 - n, X[i], y0 - n}, {A[i] * Lit[j + 1], A[i + 1] * Lit[j + 1]}, c, {A[i] * Lit[j], A[i + 1] * Lit[j]}}); out.quads.push_back({{X[i], y1 + n, X[i + 1], y1 + n, X[i + 1], y1 + f, X[i], y1 + f}, {A[i] * Lit[j], A[i + 1] * Lit[j]}, c, {A[i] * Lit[j + 1], A[i + 1] * Lit[j + 1]}}); }
    p.alpha = a; p.Text(band, cx, cy - 30 * k, 25, HudColor::BandText, 0); p.alpha = 1;
  }
  End(p, sim);
  if (toastT > 0) { toastT -= dt; p.alpha = Lim(toastT * 2, 0, 1); p.Text(toast, cx, cy - 300 * k, 22, HudColor::White, 0); p.alpha = 1; }
}

} // namespace azr
