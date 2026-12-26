// AzrHudCore 實作（出處見標頭；數字全部照網頁版，不在這裡調）
#include "AzrHudCore.h"
#include <algorithm>
#include <cmath>

namespace azr {
namespace {
constexpr double HudDeg = 3.14159265358979323846 / 180;
double Lim(double v, double a, double b) { return std::max(a, std::min(b, v)); }
double DotV(const V3& a, const V3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
V3 MulAdd(const V3& a, const V3& d, double t) { return V3(a.x + d.x * t, a.y + d.y * t, a.z + d.z * t); }
V3 CrossV(const V3& a, const V3& b) { return V3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
V3 Unit(const V3& a) { const double l = std::sqrt(DotV(a, a)); return l > 0 ? V3(a.x / l, a.y / l, a.z / l) : a; }
long Rounded(double v) { return long(std::floor(v + 0.5)); }      // 同 JavaScript 的 Math.round
struct Proj { double x = 0, y = 0; bool front = false, on = false; };

struct Painter {
  HudList& out; const HudView& v; double k, ox = 0, oy = 0, alpha = 1; bool clip = false; double c0 = 0, c1 = 0, c2 = 0, c3 = 0;
  Proj Project(const V3& p) const {
    const V3 d(p.x - v.pos.x, p.y - v.pos.y, p.z - v.pos.z); const Q4 q{-v.quat.x, -v.quat.y, -v.quat.z, v.quat.w};
    const double tx = 2 * (q.y * d.z - q.z * d.y), ty = 2 * (q.z * d.x - q.x * d.z), tz = 2 * (q.x * d.y - q.y * d.x);
    const double x = d.x + q.w * tx + q.y * tz - q.z * ty, y = d.y + q.w * ty + q.z * tx - q.x * tz, z = d.z + q.w * tz + q.x * ty - q.y * tx;
    const double f = 1 / std::tan(v.fovDeg * HudDeg / 2), iw = z != 0 ? -1 / z : 0; double sx = x * iw, sy = y * iw;
    if (v.edge > 0.01 && z < 0) EdgeFix(sx, sy, v.w / v.h / f, v.edge);
    Proj o; o.x = (sx * f * v.h / v.w * 0.5 + 0.5) * v.w; o.y = (-sy * f * 0.5 + 0.5) * v.h; o.front = z < 0; o.on = o.front && o.x > 0 && o.x < v.w && o.y > 0 && o.y < v.h; return o;
  }
  void Clip(double x, double y, double w, double h) { clip = true; c0 = x + ox; c1 = y + oy; c2 = c0 + w; c3 = c1 + h; }
  void Line(std::initializer_list<double> p, HudColor col = HudColor::Hud, double lw = 2, bool close = false, double on = 0, double off = 0) {
    HudLine l; for (auto i = p.begin(); i != p.end(); i += 2) l.pts.push_back({i[0] + ox, i[1] + oy});
    l.col = col; l.width = std::max(1.0, lw * k); l.close = close; l.dashOn = on; l.dashOff = off; l.alpha = alpha; l.clip = clip; l.cx0 = c0; l.cy0 = c1; l.cx1 = c2; l.cy1 = c3; out.lines.push_back(std::move(l));
  }
  void Text(const std::string& s, double x, double y, double px, HudColor col, int align) {
    HudText t; t.s = s; t.x = x + ox; t.y = y + oy; t.px = std::max(9.0, double(Rounded(px * k))); t.col = col; t.align = align; t.alpha = alpha; t.clip = clip; t.cx0 = c0; t.cy0 = c1; t.cx1 = c2; t.cy1 = c3; out.texts.push_back(std::move(t));
  }
  void Box(double x, double y, double w, double h, HudColor col, double lw) { Line({x, y, x + w, y, x + w, y + h, x, y + h}, col, lw, true); }
  void Fill(double x, double y, double w, double h, HudColor col) { out.fills.push_back({x + ox, y + oy, w, h, col, alpha}); }
};
std::string Num(long v) { return std::to_string(v); }

/** 速度、高度的五邊形框；dir 1＝左邊（尖端朝右） */
void Pent(Painter& p, double tipX, double y, int dir, const char* label, const std::string& val, HudColor col) {
  const double k = p.k, bw = 82 * k, bh = 31 * k, tip = 15 * k, x0 = tipX - dir * tip, x1 = x0 - dir * bw, y0 = y - bh / 2, y1 = y + bh / 2;
  p.Line({x0, y0, tipX, y, x0, y1, x1, y1, x1, y0}, col, 2, true);
  p.Text(val, dir > 0 ? x0 - 2 * k : x1 - 4 * k, y + 1, 25, col, 1);
  p.Text(label, dir > 0 ? x1 - 4 * k : x0 + 2 * k, y - bh / 2 - 15 * k, 25, col, -1);
}
} // namespace

void EdgeFix(double& x, double& y, double tanX, double d) {
  auto k = [d](double t) { const double c = 1 / std::sqrt(1 + t * t); return c * (d + 1) / (d + c); };      // 斜率 t 那一直行，左右、上下一起縮放幾倍
  const double s = k(x) / k(tanX); x *= s; y *= s;
}

bool GroundDanger(const V3& p, const V3& v, double pullUpAlt, const std::function<double(double, double)>& ground) {
  if (p.y - ground(p.x, p.z) < pullUpAlt) return true;
  for (double t = 0.25; t <= 2.001; t += 0.25) if (p.y + v.y * t - ground(p.x + v.x * t, p.z + v.z * t) < 4) return true;
  return false;
}

void FlightHud::Build(HudList& out, const AircraftState& s, const HudView& view, const HudPlane& pl, bool pullUp, double dt, double clock) {
  out.Clear(); const double k = view.h / 1080, cx = view.w / 2, cy = view.h / 2; Painter p{out, view, k};
  const V3 camF = [&] { const Q4& q = view.quat; return V3(-2 * (q.x * q.z + q.w * q.y), -2 * (q.y * q.z - q.w * q.x), -(1 - 2 * (q.x * q.x + q.y * q.y))); }();
  const double along = DotV(camF, s.fwd); const bool aligned = along > 0.9; const Proj bore = p.Project(MulAdd(s.pos, s.fwd, 4000));
  // 爬升抖動時，抬頭顯示跟著偏一點
  if (aligned && s.speed > 20 && DotV(s.climbVelocityOffset, s.climbVelocityOffset) > 0) {
    const double r = 4000 / s.speed; V3 st = s.vel; const V3 &a = s.climbVelocitySample, &o = s.climbVelocityOffset; if (st.x == a.x && st.y == a.y && st.z == a.z) st = V3(st.x - o.x, st.y - o.y, st.z - o.z);
    const Proj steady = p.Project(MulAdd(s.pos, st, r)), path = p.Project(MulAdd(s.pos, s.vel, r)); if (steady.front && path.front) { p.ox = 0.4 * (path.x - steady.x); p.oy = 0.4 * (path.y - steady.y); }
  }
  const HudColor spCol = s.stalled || s.stallWarn ? HudColor::Alert : HudColor::Hud;
  const long kt = Rounded(s.speed * 1.94384), ft = Rounded(s.pos.y * 3.28084);

  if (aligned && bore.front) {
    // 俯仰刻度：畫在通過機鼻與天頂的垂直面上；機鼻接近垂直時改用機翼方向
    V3 n2(s.right.x, 0, s.right.z); if (DotV(n2, n2) > 1e-8) n2 = Unit(n2);
    V3 n1(-s.fwd.z, 0, s.fwd.x); if (DotV(n1, n1) > 1e-8) n1 = Unit(n1);
    if (DotV(n1, ladN) < 0) n1 = V3(-n1.x, -n1.y, -n1.z);
    if (DotV(n2, ladN) < 0) n2 = V3(-n2.x, -n2.y, -n2.z);
    const double wv = Lim((std::abs(s.fwd.y) - 0.85) / 0.12, 0, 1); n1 = MulAdd(V3(n1.x * (1 - wv), n1.y * (1 - wv), n1.z * (1 - wv)), n2, wv); if (DotV(n1, n1) > 1e-6) ladN = Unit(n1);
    const V3 N = ladN, H = Unit(CrossV(V3(0, 1, 0), N));
    auto dirAt = [&](double th) { const double c = std::cos(th) * 20000, n = std::sin(th) * 20000; return V3(H.x * c + view.pos.x, H.y * c + n + view.pos.y, H.z * c + view.pos.z); };
    const double thNose = std::atan2(s.fwd.y, DotV(s.fwd, H)) / HudDeg;
    p.Clip(cx - 226 * k, cy - 196 * k, 452 * k, 382 * k);
    for (int t = -175; t <= 180 && view.nose; t += 5) {
      double dd = t - thNose; dd -= std::floor(dd / 360 + 0.5) * 360; if (std::abs(dd) > 17) continue;
      const double th = t * HudDeg, sn = std::sin(th), cs = std::cos(th); const long el = Rounded(std::asin(Lim(sn, -1, 1)) / HudDeg);
      const Proj a = p.Project(dirAt(th)); const double step = (sn * cs > 1e-6 ? -0.6 : sn * cs < -1e-6 ? 0.6 : (cs >= 0 ? -0.6 : 0.6)) * HudDeg;
      const Proj b = p.Project(dirAt(th + (std::labs(el) == 90 ? -0.6 * HudDeg : step))); if (!a.front || !b.front) continue;
      double tx = b.x - a.x, ty = b.y - a.y; const double hy = std::hypot(tx, ty), tl = hy > 0 ? hy : 1; tx /= tl; ty /= tl; const double ux = -ty, uy = tx;
      if (el == 0) { for (int d : {-1, 1}) p.Line({a.x + ux * d * 52 * k, a.y + uy * d * 52 * k, a.x + ux * d * 128 * k, a.y + uy * d * 128 * k}, HudColor::White, 2.4); continue; }
      const double tilt = std::labs(el) == 90 ? 0 : (std::labs(el) / 2.0) * HudDeg, ct = std::cos(tilt), st = std::sin(tilt), len = 46 * k;      // 越陡，橫槓越往外斜
      for (int d : {-1, 1}) {
        const double x0 = a.x + ux * d * 50 * k, y0 = a.y + uy * d * 50 * k, x1 = x0 + (ux * d * ct - tx * st) * len, y1 = y0 + (uy * d * ct - ty * st) * len;
        p.Line({x0, y0, x1, y1, x1 + tx * 7 * k, y1 + ty * 7 * k}, HudColor::Hud, 1.8, false, el < 0 ? 7 * k : 0, el < 0 ? 5 * k : 0);
      }
      for (int d : {-1, 1}) { const double lo = (50 + len / k * ct + 20) * k; p.Text(Num(el), a.x + ux * d * lo, a.y + uy * d * lo + 5 * k, 15, HudColor::Hud, 0); }
    }
    p.clip = false;
    { const double x = bore.x, y = bore.y; p.Line({x - 24 * k, y, x - 12 * k, y, x - 6 * k, y + 9 * k, x, y, x + 6 * k, y + 9 * k, x + 12 * k, y, x + 24 * k, y}, HudColor::Hud, 2.2); }      // 機鼻基準
    if (s.speed > 20) {      // 真正飛去的方向
      const Proj f = p.Project(MulAdd(s.pos, s.vel, 4000 / s.speed));
      if (f.front) {
        HudLine c; for (int i = 0; i < 32; i++) c.pts.push_back({f.x + 7 * k * std::cos(i * 11.25 * HudDeg) + p.ox, f.y + 7 * k * std::sin(i * 11.25 * HudDeg) + p.oy}); c.close = true; c.width = std::max(1.0, 2 * k); out.lines.push_back(std::move(c));
        p.Line({f.x - 20 * k, f.y, f.x - 7 * k, f.y}); p.Line({f.x + 7 * k, f.y, f.x + 20 * k, f.y}); p.Line({f.x, f.y - 7 * k, f.x, f.y - 15 * k});
      }
    }
  }

  const double lk = Lim((view.look - 2 * HudDeg) / (4 * HudDeg), 0, 1);
  if (!view.nose) {
    // 機後視角：速度、高度放在翼尖外側，和機鼻基準同高
    const Proj a = p.Project(MulAdd(s.pos, s.right, -pl.halfSpan)), b = p.Project(MulAdd(s.pos, s.right, pl.halfSpan)); double ly = cy + 60 * k, lx = cx - 150 * k, rx = cx + 150 * k;
    if (a.front && b.front) { ly = Lim((a.y + b.y) / 2, cy - 120 * k, cy + 220 * k); lx = Lim(std::min(a.x, b.x) - 40 * k, cx - 420 * k, cx - 120 * k); rx = Lim(std::max(a.x, b.x) + 40 * k, cx + 120 * k, cx + 420 * k); }
    if (lk <= 0 && bore.front) ly = Lim(bore.y, cy - 260 * k, cy + 220 * k); else if (ro) ly = roY;
    if (!ro) { ro = true; roY = ly; roL = lx; roR = rx; }
    const double f = Lim(dt * 6, 0, 1); roY += (ly - roY) * f; roL += (lx - roL) * f; roR += (rx - roR) * f;
    Pent(p, roL, roY, 1, "SPEED", Num(kt), spCol); Pent(p, roR, roY, -1, "ALT", Num(ft), HudColor::Hud);
    if (s.afterburner) { const double x = roL - 97 * k; p.Box(x, roY + 22 * k, 44 * k, 22 * k, HudColor::Warn, 1.6); p.Text("A/B", x + 22 * k, roY + 34 * k, 17, HudColor::Warn, 0); }
  } else if (lk <= 0 || bore.front) {
    // 機鼻視角：中央框。看四周時框留在機頭的方向
    if (lk > 0) { p.ox += (bore.x - cx) * lk; p.oy += (bore.y - cy) * lk; p.alpha = bore.on ? 1 : 0.5; }
    const double fw = 240 * k, top = cy - 205 * k, bot = cy + 195 * k, L = cx - fw, R = cx + fw, H = bot - top;
    p.Line({L + 16 * k, top, L, top, L, bot, L + 16 * k, bot}); p.Line({R - 16 * k, top, R, top, R, bot, R - 16 * k, bot});
    for (double f : {0.25, 0.5, 0.75}) { p.Line({L, top + H * f, L + 13 * k, top + H * f}); p.Line({R, top + H * f, R - 13 * k, top + H * f}); }
    const double tv = s.afterburner ? 1 : pl.highG ? 0.5 : pl.brake > 0.05 && pl.throttle < 0.05 ? 0.5 - 0.5 * pl.brake : 0.5 + 0.42 * Lim(pl.throttle, 0, 1);
    p.Fill(L + 5 * k, bot - H * tv, 5 * k, H * tv, s.afterburner ? HudColor::Warn : HudColor::Hud);
    if (s.afterburner) { p.Box(L + 16 * k, top + 6 * k, 44 * k, 22 * k, HudColor::Warn, 1.6); p.Text("A/B", L + 38 * k, top + 18 * k, 17, HudColor::Warn, 0); }
    double hdg = std::atan2(s.fwd.x, -s.fwd.z) / HudDeg; if (hdg < 0) hdg += 360; const double hy = top - 25 * k, ppd = (120 * k) / 45;
    p.Clip(cx - 150 * k, hy - 22 * k, 300 * k, 46 * k);
    for (double d = std::ceil((hdg - 56) / 11.25) * 11.25; d <= hdg + 56; d += 11.25) { const double x = cx + (d - hdg) * ppd; const bool major = std::abs(d / 45 - std::floor(d / 45 + 0.5)) < 1e-6; p.Line({x, hy + 14 * k, x, hy + (major ? 22 : 18) * k}, HudColor::Hud, 1.6); }
    static const char* Names[8] = {"N", "NE", "E", "SE", "S", "SW", "W", "NW"};
    for (int i = 0; i < 8; i++) { double off = i * 45 - hdg; while (off > 180) off -= 360; while (off < -180) off += 360; if (std::abs(off) > 52 || std::abs(off) < 14) continue; p.Text(Names[i], cx + off * ppd, hy, 25, HudColor::Hud, 0); }
    p.clip = false; p.Text(Num(Rounded(hdg) % 360), cx, hy, 25, HudColor::Hud, 0);
    auto Tape = [&](double x, int dir, long value, double unit) {      // 旁邊捲動的刻度
      const double sp = 7.5 * k, half = 75 * k, off = std::fmod(value / unit, 1.0) * sp; const long base = long(std::floor(value / unit)); p.Clip(x - 20 * k, cy - half, 40 * k, half * 2);
      for (int i = -12; i <= 12; i++) { const long n = base + i; if (n < 0) continue; const double y = cy + off - i * sp; p.Line({x, y, x + dir * (n % 5 == 0 ? 15 : 9) * k, y}, HudColor::Hud, 1.5); }
      p.clip = false; };
    Tape(L - 8 * k, -1, kt, 10); Pent(p, L - 27 * k, cy, 1, "SPEED", Num(kt), spCol); Tape(R + 8 * k, 1, ft, 50); Pent(p, R + 27 * k, cy, -1, "ALT", Num(ft), HudColor::Hud);
  }
  p.ox = p.oy = 0; p.alpha = 1;
  // 警告：PULL UP 在上、STALL 在下，每 .2 秒閃一次
  if (long(std::floor(clock / 0.2)) % 2 == 0) { double y = cy - 150 * k; if (pullUp) { p.Text("PULL UP", cx, y, 30, HudColor::Alert, 0); y += 38 * k; } if (s.stalled || s.stallWarn) p.Text("STALL", cx, y, 30, HudColor::Alert, 0); }
}

} // namespace azr
