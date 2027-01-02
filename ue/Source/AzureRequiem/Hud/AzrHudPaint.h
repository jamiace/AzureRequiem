// 抬頭顯示共用的小工具：投影、畫線、寫字、塗滿。AzrHudCore.cpp（飛行）和 AzrCombatHudCore.cpp（兵裝、目標）一起用
#pragma once
#include "AzrHudCore.h"
#include <algorithm>
#include <cmath>
#include <initializer_list>

namespace azr {
namespace hud {
constexpr double HudDeg = 3.14159265358979323846 / 180;
inline double Lim(double v, double a, double b) { return std::max(a, std::min(b, v)); }
inline double DotV(const V3& a, const V3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline V3 MulAdd(const V3& a, const V3& d, double t) { return V3(a.x + d.x * t, a.y + d.y * t, a.z + d.z * t); }
inline V3 CrossV(const V3& a, const V3& b) { return V3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
inline V3 Unit(const V3& a) { const double l = std::sqrt(DotV(a, a)); return l > 0 ? V3(a.x / l, a.y / l, a.z / l) : a; }
inline long Rounded(double v) { return long(std::floor(v + 0.5)); }      // 同 JavaScript 的 Math.round
struct Proj { double x = 0, y = 0; bool front = false, on = false; };

struct Painter {
  HudList& out; const HudView& v; double k, ox = 0, oy = 0, alpha = 1; bool plain = false, clip = false; double c0 = 0, c1 = 0, c2 = 0, c3 = 0;
  Proj Project(const V3& p) const {
    const V3 d(p.x - v.pos.x, p.y - v.pos.y, p.z - v.pos.z); const Q4 q{-v.quat.x, -v.quat.y, -v.quat.z, v.quat.w};
    const double tx = 2 * (q.y * d.z - q.z * d.y), ty = 2 * (q.z * d.x - q.x * d.z), tz = 2 * (q.x * d.y - q.y * d.x);
    const double x = d.x + q.w * tx + q.y * tz - q.z * ty, y = d.y + q.w * ty + q.z * tx - q.x * tz, z = d.z + q.w * tz + q.x * ty - q.y * tx;
    const double f = 1 / std::tan(v.fovDeg * HudDeg / 2), iw = z != 0 ? -1 / z : 0;
    Proj o; o.x = (x * f * v.h / v.w * iw * 0.5 + 0.5) * v.w; o.y = (-y * f * iw * 0.5 + 0.5) * v.h; o.front = z < 0; o.on = o.front && o.x > 0 && o.x < v.w && o.y > 0 && o.y < v.h; return o;
  }
  void Clip(double x, double y, double w, double h) { clip = true; c0 = x + ox; c1 = y + oy; c2 = c0 + w; c3 = c1 + h; }
  void Push(HudLine&& l) { l.plain = plain; out.lines.push_back(std::move(l)); }
  void Line(std::initializer_list<double> p, HudColor col = HudColor::Hud, double lw = 2, bool close = false, double on = 0, double off = 0) {
    HudLine l; for (auto i = p.begin(); i != p.end(); i += 2) l.pts.push_back({i[0] + ox, i[1] + oy});
    l.col = col; l.width = std::max(1.0, lw * k); l.close = close; l.dashOn = on; l.dashOff = off; l.alpha = alpha; l.clip = clip; l.cx0 = c0; l.cy0 = c1; l.cx1 = c2; l.cy1 = c3; Push(std::move(l));
  }
  void Text(const std::string& s, double x, double y, double px, HudColor col, int align) {
    HudText t; t.s = s; t.x = x + ox; t.y = y + oy; t.px = std::max(9.0, double(Rounded(px * k))); t.col = col; t.align = align; t.alpha = alpha; t.clip = clip; t.cx0 = c0; t.cy0 = c1; t.cx1 = c2; t.cy1 = c3; out.texts.push_back(std::move(t));
  }
  void Box(double x, double y, double w, double h, HudColor col, double lw) { Line({x, y, x + w, y, x + w, y + h, x, y + h}, col, lw, true); }
  /** 塗滿一塊直邊的面（可以凹、可以很多圈，奇偶規則）：照每個角的高度切成一條條梯形。y0、y1：只塗這一段 */
  void Area(const std::vector<std::vector<double>>& loops, HudColor col, double al, double y0 = -1e9, double y1 = 1e9) {
    std::vector<double> ys{y0, y1}; for (const auto& l : loops) for (size_t i = 1; i < l.size(); i += 2) if (l[i] > y0 && l[i] < y1) ys.push_back(l[i]);
    std::sort(ys.begin(), ys.end());
    for (size_t j = 0; j + 1 < ys.size(); j++) {
      const double a = ys[j], b = ys[j + 1], m = (a + b) / 2; if (b - a < 1e-6) continue;
      struct Cut { double m, a, b; }; std::vector<Cut> cut;
      for (const auto& l : loops) for (size_t i = 0, n = l.size(); i < n; i += 2) {
        const double px = l[i], py = l[i + 1], qx = l[(i + 2) % n], qy = l[(i + 3) % n]; if ((py < m) == (qy < m)) continue;
        auto at = [&](double y) { return px + (qx - px) * (y - py) / (qy - py); }; cut.push_back({at(m), at(a), at(b)}); }
      std::sort(cut.begin(), cut.end(), [](const Cut& p, const Cut& q) { return p.m < q.m; });
      for (size_t i = 0; i + 1 < cut.size(); i += 2) out.quads.push_back({{cut[i].a + ox, a + oy, cut[i + 1].a + ox, a + oy, cut[i + 1].b + ox, b + oy, cut[i].b + ox, b + oy}, {al * alpha, al * alpha}, col});
    }
  }
  void Ring(double x, double y, double r, HudColor col, double lw, double a0 = 0, double a1 = 6.283185307179586) {
    const bool full = a1 - a0 > 6.2831; const int n = std::max(3, int(std::ceil(40 * (a1 - a0) / 6.2832))); HudLine l; for (int i = 0; i <= n - (full ? 1 : 0); i++) { const double t = a0 + (a1 - a0) * i / n; l.pts.push_back({x + std::cos(t) * r + ox, y + std::sin(t) * r + oy}); }
    l.col = col; l.width = std::max(1.0, lw * k); l.close = full; l.alpha = alpha; Push(std::move(l));
  }
  void Fill(double x, double y, double w, double h, HudColor col) { out.fills.push_back({x + ox, y + oy, w, h, col, alpha}); }
};
inline std::string Num(long v) { return std::to_string(v); }
} // namespace hud
} // namespace azr
