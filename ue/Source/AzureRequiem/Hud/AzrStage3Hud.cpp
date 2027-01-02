// AzrStage3Hud 實作（出處見標頭；數字照網頁版，不在這裡調）
#include "AzrStage3Hud.h"
#include "../Sim/AzrSim.h"
#include "../Sim/AzrHastur.h"
#include <cstdio>
#include <random>

namespace azr {
using namespace hud;
namespace {
const sim::HasturDirector* On(const sim::Sim& s) { return s.freeFlight ? nullptr : s.m3.get(); }
std::string Fixed1(double v) { char b[32]; std::snprintf(b, sizeof b, "%.1f", v); return b; }
std::string Two(long v) { return (v < 10 ? "0" : "") + std::to_string(v); }
constexpr HudColor GOLD = HudColor::Sigh;
}

void Stage3Hud(Painter& p, sim::Sim& sim, const sim::Aircraft& pl, bool blink) {
  const sim::HasturDirector* m = On(sim); if (!m) return; const double k = p.k, W = p.v.w, H = p.v.h, cx = W / 2, t = sim.time, x = W * .892, y = H * .43;
  if (m->ys) {      // 右側、說話的人的頭像下面
    const long n = long(std::max(0.0, std::ceil(m->ys->left))); p.Text("YELLOW SIGH", x, y, 22, GOLD, 0); p.Text(Two(n / 60) + ":" + Two(n % 60), x, y + 34 * k, 36, n <= 5 && !blink ? HudColor::Alert : GOLD, 0);
    if (blink || n > 5) { p.Text(m->ys->target == "player" ? "FRIENDLY FIRE" : "DEFENSES COMPROMISED", x, y + 66 * k, 17, HudColor::Alert, 0); p.Text("IFF UNRELIABLE", x, y + 88 * k, 17, HudColor::Alert, 0); }
  }
  if (m->ffCount > 0) {      // 誤擊友軍，三次任務失敗
    const double q = y + 122 * k; const bool fresh = t - m->ffAt < 3; if (!fresh || blink) p.Text("FRIENDLY HIT " + Num(m->ffCount) + "/3", x, q, 19, HudColor::Alert, 0); if (fresh) p.Text("CHECK FIRE", x, q + 24 * k, 17, HudColor::Alert, 0);
  }
  if (m->chaseRule()) {      // 鑽隧道那一段：要保持在 6,000 ft 內、看得到
    p.Text("KEEP HASTUR IN SIGHT", x, y, 19, GOLD, 0); p.Text("WITHIN 6000 FT", x, y + 22 * k, 16, GOLD, 0);
    if (m->lostT > 0) { const double left = std::max(0.0, 15 - m->lostT); if (blink || left > 5) p.Text("TARGET LOST", x, y + 52 * k, 20, HudColor::Alert, 0); p.Text(Fixed1(left), x, y + 84 * k, 32, HudColor::Alert, 0); }
  }
  if (m->barK > 0) {      // 會議中心、Hastur 的耐久
    const double bk = m->barK, bw = 300 * k, bh = 9 * k, by = 30 * k, ease = bk * bk * (3 - 2 * bk), cf = m->centerFrac(); p.alpha = bk;
    auto bar = [&](double bx, const std::string& name, double f, HudColor c) { p.Line({bx, by, bx + bw, by, bx + bw, by + bh, bx, by + bh}, c, 1.4, true); p.Fill(bx + 2 * k, by + 2 * k, std::max(0.0, (bw - 4 * k) * std::min(f, ease)), bh - 4 * k, c); p.Text(name, bx, by - 13 * k, 16, c, -1); p.Text(Num(Rounded(f * 100)) + "%", bx + bw, by - 13 * k, 16, c, 1); };
    bar(cx - bw - 30 * k, m->evac < 1 ? "CENTER INTEGRITY ・ EVAC " + Num(long(std::floor(m->evac * 100))) + "%" : "CENTER INTEGRITY ・ EVAC DONE", cf, cf < .3 ? (blink ? HudColor::Alert : HudColor::Warn) : HudColor::Friend);
    bar(cx + 30 * k, "HASTUR INTEGRITY", m->hasturFrac(), GOLD); p.alpha = 1;
  }
  if (m->marker && pl.alive) {      // 任務標記：菱形、名稱、距離
    const sim::Vector3& a = m->marker->pos; const Proj q = p.Project(V3(a.x, a.y, a.z)); const double d = a.distanceTo(pl.pos()) / 1000, r = 11 * k;
    const double mx = Lim(q.front ? q.x : (q.x >= cx ? W : 0), 40 * k, W - 40 * k), my = Lim(q.front ? q.y : H / 2, 60 * k, H - 60 * k);
    p.Line({mx, my - r, mx + r, my, mx, my + r, mx - r, my}, GOLD, 1.8, true); p.Text(m->marker->label, mx, my - r - 14 * k, 15, GOLD, 0); p.Text(Fixed1(d) + " KM", mx, my + r + 14 * k, 15, GOLD, 0);
  }
  if (const double fe = t - m->ysFlash; fe >= 0 && fe < 1.6) { p.alpha = .32 * (1 - fe / 1.6); p.Fill(0, 0, W, H, GOLD); p.alpha = 1; }      // Yellow Sigh 發動：金色閃一下
  if (m->fx.blind > t && m->fx.blindWarn <= t && !m->playerInTunnel) p.out.veil = std::max(0.0, std::min({1.0, (m->fx.blind - t) * 2, (t - m->fx.blindWarn) * 3})) * .94;      // 全盲：先有 SENSORY ATTACK 警告，再幾乎全黑
}

void Stage3Warnings(std::vector<HudWarn>& w, const sim::Sim& sim) {
  const sim::HasturDirector* m = On(sim); if (!m) return; const double t = sim.time;
  if (m->fx.blindWarn > t) w.push_back({"SENSORY ATTACK", HudColor::Alert, 28, true, 1});
  if (m->fx.sensor > t) w.push_back({"SENSOR DAMAGE", HudColor::Warn, 24, true, 4});
  if (m->pulseUntil > t) w.push_back({"CONTACT JUMP", HudColor::Warn, 24, true, 4});
}

bool Stage3Radar(Painter& c, sim::Sim& sim, double x0, double y0, double size, const std::function<bool(double, double, double&, double&)>& at, const std::function<void(double, double, double)>& dart) {
  const sim::HasturDirector* m = On(sim); if (!m) return false;
  if (m->fx.sensor > sim.time) {      // 感測器受損：一片黑，只剩雜訊
    static std::mt19937 rng{45}; auto rnd = [] { return std::uniform_real_distribution<double>(0, 1)(rng); };
    auto box = [&](double x, double y, double w, double h, HudColor col, double a) { c.out.quads.push_back({{x, y, x + w, y, x + w, y + h, x, y + h}, {a, a}, col}); };
    box(x0, y0, size, size, HudColor::MapBg, .85); for (int i = 0; i < 160; i++) { const double a = rnd() * .35, x = x0 + rnd() * size, y = y0 + rnd() * size; box(x, y, 2 * c.k, 2 * c.k, HudColor::Hud, a); }
    return true;
  }
  if (m->fx.radar > sim.time && m->hastur && m->hastur->active()) for (const sim::Vector3& o : m->fakes) { double x, y; if (at(m->hastur->pos().x + o.x, m->hastur->pos().z + o.z, x, y)) dart(x, y, -1.5707963267948966 + std::sin(sim.time * 3 + o.x) * .6); }
  return false;
}

void Stage3Gauge(const sim::Sim& sim, double& speedOff, double& altOff) {
  speedOff = altOff = 0; const sim::HasturDirector* m = On(sim); if (!m || m->fx.gauge <= sim.time) return;
  const double w = std::sin(sim.time * .9), left = std::min(1.0, (m->fx.gauge - sim.time) / 1.5); speedOff = m->gaugeOff.spd / 3.6 * left * (.8 + .2 * w); altOff = m->gaugeOff.alt * .3048 * left * (.85 + .15 * w);
}

} // namespace azr
