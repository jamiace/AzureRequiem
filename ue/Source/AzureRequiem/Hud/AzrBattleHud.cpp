// 抬頭顯示的雷達、左上角的時間分數僚機、飛彈來襲箭頭、警告、任務結束的字：移植自 src/ui/CombatHUD.ts 的 drawRadar、drawStatus、drawWarnings、edgeName、drawMissionEnd（數字照網頁版，不在這裡調）
//   第二關專用的在 AzrStage2Hud.cpp。沒有搬：第三關專用的（我方艦艇 ECM 圈、整張地圖的道路地名）
#include "AzrCombatHudCore.h"
#include "AzrHudPaint.h"
#include "AzrStage3Hud.h"
#include "../Sim/AzrHudRange.h"
#include "../Sim/AzrTerrain.h"

namespace azr {
using namespace hud;
namespace {
double Dist(const sim::Vector3& a, const sim::Vector3& b) { return std::sqrt(a.distanceToSquared(b)); }
std::string Upper(std::string s) { for (char& c : s) if (c >= 'a' && c <= 'z') c -= 32; return s; }
std::string Two(int v) { return (v < 10 ? "0" : "") + std::to_string(v); }
/** 朝 a 的實心箭頭（雷達上的飛機；back＝尾端凹進去多少） */
void Dart(Painter& p, double x, double y, double a, double sz, HudColor col, double tail = .75, double half = .7, double back = .3) {
  const double c = std::cos(a), s = std::sin(a); auto at = [&](double u, double v, std::vector<double>& o) { o.push_back(x + u * c - v * s); o.push_back(y + u * s + v * c); };
  std::vector<double> t; at(sz, 0, t); at(-sz * tail, -sz * half, t); at(-sz * back, 0, t); at(-sz * tail, sz * half, t); p.Area({t}, col, 1); p.Line({t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7]}, col, 1, true);
}
} // namespace

void CombatHud::BuildMap() {
  if (map) return; map = std::make_shared<std::vector<Isle>>();
  for (const sim::Island& i : sim::ISLANDS()) {
    Isle s{i.x, i.z, i.r * sim::ISLAND_EXTENT, sim::shownContours(i, 1), sim::shownContours(i, sim::radarContourLevel(i)), {}}; if (s.coast.empty()) continue;
    std::vector<std::vector<double>> loops; for (const auto& l : s.coast) loops.emplace_back(l.begin(), l.end());
    HudList o; HudView v; Painter w{o, v, 1}; w.Area(loops, HudColor::MapLand, 1); s.land = std::move(o.quads); map->push_back(std::move(s));
  }
  if (map->empty()) map.reset();      // 島還沒讀進來：下一格再試
}

std::vector<HudWarn> CombatHud::Warnings(sim::Sim& sim) {
  std::vector<HudWarn> w; const sim::Aircraft& pl = *sim.player; if (!pl.alive) return w;
  const sim::StingrayDirector* s2 = sim.freeFlight ? nullptr : sim.s2.get();
  if (!pl.incoming.empty() || (s2 && !s2->ghosts.empty())) w.push_back({"MISSILE ALERT", HudColor::Alert, 30, true, 1}); else if (s2 && s2->unknownWarn()) w.push_back({"UNKNOWN ALERT", HudColor::Alert, 30, true, 1}); else if (pl.lockedBy > 0) w.push_back({"WARNING", HudColor::Alert, 28, true, 3});
  if (s2) { if (s2->threat.laser > sim.time) w.push_back({"LASER WARNING", HudColor::Alert, 26, true, 3}); else if (s2->threat.aa > sim.time) w.push_back({"AA FIRE", HudColor::Alert, 26, true, 3}); }
  if (pl.damagePct() >= 75) w.push_back({"CRITICAL", HudColor::Alert, 22, true, 6});
  Stage3Warnings(w, sim); if (sim.freeFlight) return w;      // 自由飛行、打靶場不限範圍
  const double r = sim::arenaDist(pl.pos().x, pl.pos().z); const auto lim = sim::arenaLimits(sim.wideArea);
  if (r > lim.hard) w.push_back({"OUT OF AREA  " + std::to_string(std::max(0, int(std::ceil(15 - sim.outOfAreaTimer)))), HudColor::Alert, 24, true, 2});
  else if (r > lim.soft) w.push_back({"RETURN TO COMBAT AREA", HudColor::Warn, 22, false, 4});
  return w;
}

/** 每枚來襲飛彈的方向：繞著畫面中央的紅箭頭 */
void CombatHud::Incoming(Painter& p, sim::Aircraft& pl) {
  const double cx = p.v.w / 2, cy = p.v.h / 2, k = p.k;
  for (const sim::Missile* m : pl.incoming) {
    const Proj q = p.Project(V3(m->pos.x, m->pos.y, m->pos.z)); double dx = q.x - cx, dy = q.y - cy; if (!q.front) { dx = -dx; dy = -dy; }      // 在背後：投影會左右上下顛倒，轉回來
    const double a = std::hypot(dx, dy) < 1e-3 ? 0 : std::atan2(dy, dx); Dart(p, cx + std::cos(a) * 300 * k, cy + std::sin(a) * 300 * .85 * k, a, 15 * k, HudColor::Alert, .7, .7, .3);
  }
}

/** 僚機在畫面外：畫面邊緣的箭頭與名字，同一邊同一列有名字就往上下找空的 */
void CombatHud::EdgeName(Painter& p, const Proj& q, const std::string& name) {
  const double k = p.k, row = 22 * k; const bool left = (q.x < p.v.w / 2) == q.front; const double x = left ? 52 * k : p.v.w - 52 * k;
  double y = q.front ? Lim(q.y, p.v.h * .4, p.v.h * .62) : p.v.h * .52; y = Rounded(y / row) * row; auto& used = left ? edgeL : edgeR;
  for (int n = 1; n < 8 && std::any_of(used.begin(), used.end(), [&](double u) { return std::abs(u - y) < row * .5; }); n++) y += (n % 2 ? n : -n) * row;
  used.push_back(y); const double s = left ? -1 : 1;
  p.Line({x + s * 10 * k, y, x - s * 2 * k, y - 13 * k, x - s * 2 * k, y + 13 * k}, HudColor::Friend, 1.6, true); p.Text(name, x - s * 12 * k, y + 1, 16, HudColor::Friend, left ? -1 : 1);
}

void CombatHud::Radar(Painter& mp, sim::Sim& sim, sim::Aircraft& pl, const AircraftState& now) {
  using sim::Aircraft; const sim::CommonParams& C = sim::COMMON(); const double k = mp.k, S = std::min(303 * k * (radar == 0 ? 1 : radar == 1 ? 1.3 : 2), mp.v.h * .66), x0 = 97 * k, y0 = mp.v.h - 53 * k - S; const bool full = radar == 2;
  const double AH = sim::arenaLimits(sim.wideArea).soft, ox = x0 + S / 2, oy = full ? y0 + S / 2 : y0 + S * .68, ft = radar == 0 ? C.radarScaleS : C.radarScaleM, sc = full ? S * .5 * .9 / AH : S * .5 / (ft * .3048);
  double nx = now.fwd.x, nz = now.fwd.z, nl = std::hypot(nx, nz); if (nl < 1e-2) { nx = -now.up.x; nz = -now.up.z; nl = std::max(1e-9, std::hypot(nx, nz)); } nx /= nl; nz /= nl;
  const double fx = full ? 0 : nx, fz = full ? -1 : nz, rx = -fz, rz = fx, px = full ? 0 : now.pos.x, pz = full ? 0 : now.pos.z;      // 平常機首朝上；整個戰場北方朝上
  struct XY { double x, y; }; auto at = [&](double x, double z) { return XY{ox + sc * (rx * (x - px) + rz * (z - pz)), oy - sc * (fx * (x - px) + fz * (z - pz))}; };
  auto inside = [&](const XY& q, double m) { return q.x > x0 + m * k && q.x < x0 + S - m * k && q.y > y0 + m * k && q.y < y0 + S - m * k; };
  mp.out.layers.resize(2); for (HudLayer& l : mp.out.layers) { l.list.Clear(); l.x0 = x0; l.y0 = y0; l.x1 = x0 + S; l.y1 = y0 + S; }
  Painter p{mp.out.layers[0].list, mp.v, k}; auto box = [&](Painter& q, double x, double y, double w, double h, HudColor c, double a) { q.out.quads.push_back({{x, y, x + w, y, x + w, y + h, x, y + h}, {a, a}, c}); };
  box(p, x0, y0, S, S, HudColor::MapBg, .65); p.plain = true;
  if (radar > 0 && map) for (const Isle& i : *map) {
    const XY m = at(i.x, i.z); const double rr = i.r * 1.42 * sc; if (m.x + rr < x0 || m.x - rr > x0 + S || m.y + rr < y0 || m.y - rr > y0 + S) continue;
    for (const HudQuad& q : i.land) { HudQuad o{{}, {.13, .13}, HudColor::MapLand}; for (int j = 0; j < 4; j++) { const XY w = at(q.p[j * 2], q.p[j * 2 + 1]); o.p[j * 2] = w.x; o.p[j * 2 + 1] = w.y; } p.out.quads.push_back(o); }
    auto loops = [&](const std::vector<std::vector<float>>& L, double al, double w) { for (const auto& l : L) { HudLine o; for (size_t j = 0; j + 1 < l.size(); j += 2) { const XY q = at(l[j], l[j + 1]); o.pts.push_back({q.x, q.y}); } o.close = true; o.col = HudColor::MapLine; o.width = std::max(1.0, w * k); o.alpha = al; p.Push(std::move(o)); } };
    loops(i.coast, .55, 1.2); loops(i.inner, .3, 1);
  }
  if (!sim.freeFlight) {      // 作戰區邊界：紅色虛線，外面畫斜線
    const XY c[4] = {at(-AH, -AH), at(AH, -AH), at(AH, AH), at(-AH, AH)}; bool out = full; for (const double u : {0., 1.}) for (const double v : {0., 1.}) { const double sx = (x0 + u * S - ox) / sc, sy = (oy - y0 - v * S) / sc; out |= std::max(std::abs(px + rx * sx + fx * sy), std::abs(pz + rz * sx + fz * sy)) > AH; }
    if (out) {
      p.alpha = .3; const double step = 9 * k;
      for (double t = -S; t < S * 2; t += step) {      // 一條斜線切成小段，只留作戰區外面的
        const int n = 48; double from = -1; for (int j = 0; j <= n; j++) { const double u = double(j) / n, sx = (x0 + t - S * u - ox) / sc, sy = (oy - y0 - S * u) / sc; const bool o = j < n && std::max(std::abs(px + rx * sx + fx * sy), std::abs(pz + rz * sx + fz * sy)) > AH;
          if (o && from < 0) from = u; else if (!o && from >= 0) { p.Line({x0 + t - S * from, y0 + S * from, x0 + t - S * u, y0 + S * u}, HudColor::Border, 1.1); from = -1; } }
      }
      p.alpha = .95; p.Line({c[0].x, c[0].y, c[1].x, c[1].y, c[2].x, c[2].y, c[3].x, c[3].y}, HudColor::Border, 2, true, 9 * k, 7 * k); p.alpha = 1;
    }
  }
  if (full) { p.alpha = .28; for (double g = -std::floor(AH / 10000) * 10000; g <= AH + 1; g += 10000) { const XY a = at(g, -AH), b = at(g, AH), d = at(-AH, g), e = at(AH, g); p.Line({a.x, a.y, b.x, b.y}, HudColor::MapGrid, 1); p.Line({d.x, d.y, e.x, e.y}, HudColor::MapGrid, 1); } p.alpha = 1; }
  else {      // 距離圈三圈、十字線、朝前方兩個上角的斜線
    p.plain = false; p.alpha = .9; for (const double f : {.125, .25, .5}) p.Ring(ox, oy, S * f, HudColor::MapGrid, 1.5);
    p.Line({x0, oy, x0 + S, oy}, HudColor::MapGrid, 1.5); p.Line({ox, y0, ox, y0 + S}, HudColor::MapGrid, 1.5); p.Line({ox, oy, x0, y0}, HudColor::MapGrid, 1.5); p.Line({ox, oy, x0 + S, y0}, HudColor::MapGrid, 1.5); p.alpha = 1;
  }
  Painter c{mp.out.layers[1].list, mp.v, k}; const double hd = std::atan2(fx, -fz);
  for (int i = 0; i < 4; i++) { const double a = i * 90 * HudDeg - hd, r = full ? S * .5 - 15 * k : S * .5; const XY q{ox + std::sin(a) * r, oy - std::cos(a) * r}; if (inside(q, 13)) c.Text(std::string(1, "NESW"[i]), q.x, q.y + 1, 22, HudColor::Hud, 0); }
  const bool lost = Stage3Radar(c, sim, x0, y0, S, [&](double wx, double wz, double& ox2, double& oy2) { const XY q = at(wx, wz); ox2 = q.x; oy2 = q.y; return inside(q, 5); }, [&](double qx, double qy, double a) { Dart(c, qx, qy, a, 9 * k, HudColor::Warn); });      // 第三關：假回波、雷達壞掉
  if (!lost) for (const sim::Missile* m : sim.missiles) {      // 飛彈：沿飛行方向的細線，追玩家的是紅色、粗一點
    const XY q = at(m->pos.x, m->pos.z); if (!inside(q, 2)) continue; const bool me = m->target == &pl; const double dx = m->dir.x * rx + m->dir.z * rz, dy = -(m->dir.x * fx + m->dir.z * fz), l = std::max(1e-9, std::hypot(dx, dy)), t = 13 * k;
    c.Line({q.x, q.y, q.x - dx / l * t, q.y - dy / l * t}, me ? HudColor::Alert : m->owner->faction == "ally" ? HudColor::Friend : HudColor::White, me ? 2.7 : 1.8);
  }
  const RadarView view2{x0, y0, S, sc, [&](double x, double z) { const XY q = at(x, z); return std::pair<double, double>(q.x, q.y); }}; const bool two = sim.s2 && !sim.freeFlight; if (two) Radar2(c, sim, view2, rx, rz, fx, fz);
  const double detect = full ? 1e18 : (radar == 0 ? C.radarDetectS : C.radarDetectM) * .3048; const bool blink = long(std::floor(clock / .2)) % 2 != 0; struct Edge { XY q; HudColor c; bool ace, sel; }; std::vector<Edge> edge;
  const sim::WeaponSlot* cur = pl.weapons ? pl.weapons->current() : nullptr; const double seen = std::max(C.hudRangeFt * .3048, cur ? cur->def->lockRange * 1.1 : 0);
  for (Aircraft* ac : sim.entities()) {
    if (lost || ac == &pl || !(ac->active() || (two && ac->isHull() && ac->alive)) || ac->arrowA <= 0) continue; const bool foe = ac->faction == "enemy"; const double d = Dist(ac->pos(), pl.pos()); if (foe && d > detect) continue;
    XY q = at(ac->pos().x, ac->pos().z); if (two && foe) if (bool off = false; Contact2(c, sim, *ac, view2, rx, rz, fx, fz, off)) { if (off && !full) edge.push_back({q, HudColor::Warn, true, pl.target && pl.target->bossPart}); continue; }
    const bool sel = ac == pl.target && d <= seen; const auto& f = ac->state.fwd;
    if (ac->ground) {      // 地面目標：白色小方塊
      if (!inside(q, 5)) continue; const double z = 4.5 * k; if (!(sel && !blink)) { box(c, q.x - z * 1.6, q.y - z * 1.6, z * 3.2, z * 3.2, HudColor::White, .22); box(c, q.x - z, q.y - z, z * 2, z * 2, HudColor::White, 1); }
      if (ac == pl.target) c.Ring(q.x, q.y, 14 * k, HudColor::White, 2); continue;
    }
    const HudColor col = foe ? (ac->boss() ? HudColor::Warn : ac->tgt || ac->ace ? HudColor::Alert : HudColor::White) : HudColor::Friend;
    if (!inside(q, 5)) { if (foe && !full) edge.push_back({q, col, ac->ace, sel}); continue; }
    if (!foe) {      // 緊密編隊：僚機至少離自機 17 點，不會被自機的箭頭蓋住
      const XY me = full ? at(now.pos.x, now.pos.z) : XY{ox, oy}; const double r = 17 * k;
      if (std::hypot(q.x - me.x, q.y - me.y) < r) { const double wx = ac->pos().x - pl.pos().x, wz = ac->pos().z - pl.pos().z; double ux = wx * rx + wz * rz, uy = -(wx * fx + wz * fz); const double l = std::hypot(ux, uy); if (l > 1e-6) { ux /= l; uy /= l; } else { ux = 0; uy = 1; } q = {me.x + ux * r, me.y + uy * r}; }
    }
    c.alpha = ac->arrowA; if (!(sel && !blink)) Dart(c, q.x, q.y, std::atan2(-(f.x * fx + f.z * fz), f.x * rx + f.z * rz), (foe && ac->ace ? 12 : 9) * k, col); if (sel) c.Ring(q.x, q.y, 16 * k, col, 2.2); c.alpha = 1;
  }
  for (const Edge& e : edge) {      // 超出雷達畫面、但探測得到的敵機：邊框內側朝外的小三角形
    if (e.sel && !blink) continue; const double dx = e.q.x - ox, dy = e.q.y - oy, m = 9 * k; double f = 1e9;
    if (dx > 0) f = std::min(f, (x0 + S - m - ox) / dx); else if (dx < 0) f = std::min(f, (x0 + m - ox) / dx); if (dy > 0) f = std::min(f, (y0 + S - m - oy) / dy); else if (dy < 0) f = std::min(f, (y0 + m - oy) / dy);
    if (f < 1e8) Dart(c, ox + dx * f, oy + dy * f, std::atan2(dy, dx), (e.ace ? 9 : 6.5) * k, e.c, .7, .8, .7);
  }
  XY me{ox, oy}; if (full) { me = at(now.pos.x, now.pos.z); me.x = Lim(me.x, x0 + 6 * k, x0 + S - 6 * k); me.y = Lim(me.y, y0 + 6 * k, y0 + S - 6 * k); } const double a = full ? std::atan2(now.fwd.z, now.fwd.x) : -1.5707963267948966, sz = 9 * k;
  if (radar > 0) {      // 自機的視野扇形：接在箭頭尖端往前，只有外框
    const double tx = me.x + std::cos(a) * sz, ty = me.y + std::sin(a) * sz, r = sz * 1.75 * 1.5; HudLine l; l.pts.push_back({tx, ty}); for (int i = 0; i <= 10; i++) { const double t = a + (i / 5. - 1) * 33 * HudDeg; l.pts.push_back({tx + std::cos(t) * r, ty + std::sin(t) * r}); }
    l.close = true; l.width = std::max(1.0, 1.5 * k); c.Push(std::move(l));
  }
  Dart(c, me.x, me.y, a, sz, HudColor::Hud);
  mp.Box(x0, y0, S, S, HudColor::Hud, 2.2); mp.Text(full ? "AREA MAP" : Num(long(ft)), x0 + S, y0 - 14 * k, 18, HudColor::Dim, 1);
  if (!sim.wingmen().empty()) {      // 方向鍵圖示與目前的僚機命令
    const double dx = x0 + S + 24 * k, dy = y0 + S - 22 * k, i = 7 * k, o = 16 * k; const std::string ord = sim.wingOrder.value_or("");
    auto arm = [&](double ux, double uy, bool on) { const std::vector<double> t{dx + ux * i - uy * i, dy + uy * i + ux * i, dx + ux * o - uy * i, dy + uy * o + ux * i, dx + ux * o + uy * i, dy + uy * o - ux * i, dx + ux * i + uy * i, dy + uy * i - ux * i}; if (on) mp.Area({t}, HudColor::Hud, 1); mp.Line({t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7]}, HudColor::Hud, 1.5); };
    arm(0, -1, ord == "attack"); arm(0, 1, ord == "cover"); arm(-1, 0, ord == "free"); arm(1, 0, sim.wingSpecial);
    if (sim.wingSpecial) mp.Text("SP WEAPON", dx + 24 * k, dy - 11 * k, 18, HudColor::Hud, -1);
    mp.Text(ord == "attack" ? "ATTACK" : ord == "cover" ? "COVER" : ord == "free" ? "DISPERSE" : ord == "formation" ? "FORMATION" : "STANDBY", dx + 24 * k, dy + 11 * k, 18, HudColor::Hud, -1);
  }
  if (!sky.empty()) { const int m = int(std::floor(std::fmod(std::fmod(skyHour, 24) + 24, 24) * 60 + 1e-6)) % 1440; mp.Text(sky + "  " + Two(m / 60) + ":" + Two(m % 60), x0 + 4 * k, std::min(mp.v.h - 14 * k, y0 + S + 30 * k), 18, HudColor::Hud, -1); }
}

void CombatHud::Status(Painter& p, sim::Sim& sim, sim::Aircraft& pl) {
  const double k = p.k, x = 97 * k, t = sim.time; p.Text("TIME: " + Two(int(t / 60)) + ":" + Two(int(std::fmod(t, 60))) + ":" + Two(int(std::fmod(t * 100, 100))), x, 63 * k, 26, HudColor::Hud, -1);
  p.Text("SCORE: " + Num(long(sim.score)), x, 98 * k, 26, HudColor::Hud, -1);
  if (const sim::Aircraft* a = pl.target; pl.alive && a && a->active()) p.Text("TARGET: " + Upper(a->def->shortName) + (a->pilot.empty() ? "" : " <" + a->pilot + ">") + " +" + Num(long(sim.valueOf(*a))), x, 133 * k, 26, a->boss() ? HudColor::Warn : a->ace ? HudColor::Tgt : HudColor::Hud, -1);
  double y = 232 * k;
  for (const sim::Aircraft* w : sim.wingmen()) {      // 僚機：滿格＝完好，隨損傷縮短並變色
    const double d = w->damagePct(); const HudColor c = !w->alive ? HudColor::Lost : d >= 75 ? HudColor::Alert : d >= 45 ? HudColor::Warn : HudColor::Friend;
    p.Text(w->callsign, x, y, 20, c, -1); p.Text(w->name(), x + 98 * k, y, 20, c, -1);
    if (!w->alive) p.Text("LOST", x + 300 * k, y, 20, c, 1);
    else { const double bx = x + 196 * k, bw = 62 * k, bh = 9 * k; p.plain = true; p.Box(bx, y - bh / 2, bw, bh, c, 1.2); p.plain = false; p.Fill(bx, y - bh / 2, bw * (1 - d / 100), bh, c); p.Text(Num(long(d)) + "%", x + 300 * k, y, 18, c, 1); }
    y += 27 * k;
  }
}

/** 任務結束：畫面中央偏上一條兩端淡出的亮帶，.3 秒由中央往兩側展開 */
void CombatHud::End(Painter& p, sim::Sim& sim) {
  if (sim.result.empty() || endAt < 0) return; const double e = sim.time - sim.resultTime - endAt; if (e < 0) return;
  auto ease = [](double v) { return 1 - std::pow(1 - Lim(v, 0, 1), 3); }; const double k = p.k, cx = p.v.w / 2, cy = p.v.h / 2 - 62 * k, W = 430 * k * (.15 + .85 * ease(e / .3)), H = 30 * k, A = Lim(sim::COMMON().bannerAlpha, 0, 1) ; const bool ok = sim.result == "victory"; const HudColor c = ok ? HudColor::EndOk : HudColor::EndBad;
  auto strip = [&](double w, double h, std::initializer_list<std::pair<double, double>> st, HudColor col) { const auto* b = st.begin(); for (size_t i = 0; i + 1 < st.size(); i++) { const double l = cx - w / 2 + w * b[i].first, r = cx - w / 2 + w * b[i + 1].first; p.out.quads.push_back({{l, cy - h / 2, r, cy - h / 2, r, cy + h / 2, l, cy + h / 2}, {b[i].second * A, b[i + 1].second * A}, col}); } };
  strip(W * 1.24, H * 1.9, {{0, 0}, {.2, .22}, {.8, .22}, {1, 0}}, c); strip(W, H, {{0, 0}, {.12, .85}, {.5, .95}, {.88, .85}, {1, 0}}, c);
  p.alpha = Lim((e - .22) / .3, 0, 1) * std::min(1.0, A + .15); p.Text(ok ? "MISSION ACCOMPLISHED" : "MISSION FAILED", cx, cy + 1 * k, 25, HudColor::White, 0); p.alpha = 1;
}

} // namespace azr
