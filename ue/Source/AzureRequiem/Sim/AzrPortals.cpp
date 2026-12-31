// src/world/guanyinPortals.ts 的實作（逐行對照）
#include "AzrPortals.h"
#include "AzrD03Data.generated.h"
#include <algorithm>
#include <cmath>

namespace azr {
namespace sim {
namespace {
constexpr double P_HW = 18.75, P_H = 22.5, P_KC = 0.6, P_REACH = 1000, P_OUT = 70, P_WALL = 44;
double wide(const D03Portal& p) { return p.north ? 250 : 150; }
struct PLine { const D03Portal* p; std::vector<double> x, z, y, s; double box[4]; };
struct PAt { bool on = false; double d = 0, o = 0, y = 0; };
const std::vector<PLine>& portalLines() {
  static const std::vector<PLine> v = [] {
    std::vector<PLine> out;
    for (const D03Portal& p : D03_PORTALS()) {
      const auto& P = D03_TUNNELS()[size_t(p.bi)].pts; const int m = int(P.size() / 3); PLine L; L.p = &p;
      for (int j = 0; j < m; j++) {
        const size_t k = size_t((p.e ? m - 1 - j : j) * 3); const size_t i = size_t(j);
        L.s.push_back(j ? L.s[i - 1] + hypot2(P[k] - L.x[i - 1], P[k + 1] - L.z[i - 1]) : 0); L.x.push_back(P[k]); L.z.push_back(P[k + 1]); L.y.push_back(P[k + 2]);
        if (L.s[i] > P_REACH) break;
      }
      const double w = wide(p); L.box[0] = *std::min_element(L.x.begin(), L.x.end()) - w; L.box[1] = *std::min_element(L.z.begin(), L.z.end()) - w;
      L.box[2] = *std::max_element(L.x.begin(), L.x.end()) + w; L.box[3] = *std::max_element(L.z.begin(), L.z.end()) + w; out.push_back(std::move(L));
    }
    return out;
  }();
  return v;
}
PAt portalAt(const PLine& L, double x, double z) {
  PAt r; if (x < L.box[0] || z < L.box[1] || x > L.box[2] || z > L.box[3]) return r;
  double bd = 1e18; const size_t n = L.x.size();
  for (size_t k = 0; k + 1 < n; k++) {
    const double dx = L.x[k + 1] - L.x[k], dz = L.z[k + 1] - L.z[k], l = L.s[k + 1] - L.s[k], ux = dx / l, uz = dz / l, rx = x - L.x[k], rz = z - L.z[k];
    const double a = rx * ux + rz * uz, t = std::min(k + 2 == n ? 1e9 : l, std::max(k ? 0.0 : -1e9, a)), ex = rx - ux * t, ez = rz - uz * t, q = ex * ex + ez * ez;
    if (q < bd) { bd = q; r.d = L.s[k] + t; r.o = -rx * uz + rz * ux; r.y = L.y[k] + (L.y[k + 1] - L.y[k]) * std::min(1.0, std::max(0.0, t / l)); }
  }
  r.on = !(bd > wide(*L.p) * wide(*L.p) || r.d < -P_OUT || r.d > P_REACH); return r;
}
double smax(double a, double b, double k) { const double h = std::max(k - std::fabs(a - b), 0.0) / k; return std::max(a, b) + h * h * k * 0.25; }
double bench(double t) { const double c = std::floor(t / 26), f = t - c * 26; return c * 26 + (f < 6 ? f / 6 : 1 + (f - 6) * 1.25); }
double moundUp(const D03Portal& p, double v, double o) {
  const double w = v - (P_H + 2.5) / p.s, x = std::max(0.0, std::fabs(o + 9 * std::sin(v / 41) + 5 * std::sin(v / 17 + 1)) - P_HW - 30), m = p.top - P_H - 2.5, u = w * p.s2;
  return (w > 0 ? m * u / std::sqrt(m * m + u * u * 0.8) : w * p.s) - x * x / (x + 60) * 0.55 - std::max(0.0, v - 170) * 0.04;
}
double ease(double t) { t = std::min(1.0, std::max(0.0, t)); return t * t * (3 - 2 * t); }
double wallTop(double v) { return 20 + 11 * ease((v + 80) / 70) - 30 * (1 - ease((v + 235) / 50)) - 30 * ease((v + 45) / 40); }
double hatchW(const D03Portal& p, double v) {
  if (p.north || p.bi != 1) return 0;
  const auto f = [](double t) { t = std::min(1.0, std::max(0.0, t)); return t * t * (3 - 2 * t); }; return 13 * f((-v - 8) / 60) * (1 - f((-v - 120) / 45));
}
} // namespace

double portalArch(double o) { return P_H - P_HW + std::sqrt(std::max(0.0, P_HW * P_HW - o * o)); }

double portalGrade(double x, double z, double y) {
  const auto& L = portalLines(); PAt A[8]; bool any = false; const size_t n = std::min<size_t>(8, L.size());
  for (size_t i = 0; i < n; i++) { A[i] = portalAt(L[i], x, z); any |= A[i].on; }
  if (!any) return y;
  double g = y;
  for (size_t i = 0; i < n; i++) {
    if (!A[i].on) continue;
    const D03Portal& p = *L[i].p; const double d = A[i].d, dk = A[i].y, v = d - p.F, ao = std::fabs(A[i].o);
    if (v > 0) {      // 蓋住隧道的山坡
      const double c = (P_H + 2.5) / p.s, w = std::max(0.0, v - c), m = p.north ? moundUp(p, v, A[i].o) : 0,
        up = p.north ? P_H + 2.5 + (m > 0 ? bench(m) : m) : (v < c ? v * p.s : P_H + 2.5 + std::min(p.top - P_H - 2.5, w * p.s2)) - std::max(0.0, ao - P_HW - 9) * 0.55 - std::max(0.0, v - 130) * 0.5;
      g = smax(g, dk - 0.6 + up, 5);
    }
    const double o = A[i].o; if (p.north && !p.bi && o > P_WALL + 1 && v < 0) g = std::max(g, dk + wallTop(v) - 0.4 + std::min(45.0, o - P_WALL) * 0.3 - std::max(0.0, o - P_WALL - 45) * 0.4 - std::max(0.0, P_WALL + 3 - o) * 4);      // 右邊的擋土牆，牆後墊高
    if (p.fill < 1e8 && v < 6) g = smax(g, dk - 0.6 - std::max(0.0, ao - P_HW - 5) * 0.55 - std::max(0.0, p.fill - d) * 0.6, 3);      // 洞口外的路堤
  }
  for (size_t i = 0; i < n; i++) {      // 洞口前的路面和兩側的草坡、洞口的坡面
    if (!A[i].on) continue;
    const D03Portal& p = *L[i].p; const double d = A[i].d, o = A[i].o, dk = A[i].y, v = d - p.F;
    if (d < 0 && std::fabs(o) < P_HW + 3) { if (g > dk - 0.6 - d * 0.6) g = dk - 0.6 - d * 0.6; continue; }
    g = -smax(-g, -(dk - 0.6 + std::max(0.0, std::fabs(o) - P_HW - 3 - (o > 0 ? hatchW(p, v) : 0)) * (o > 0 && p.north ? (p.bi ? 1.6 : 1.3) : P_KC) + std::max(0.0, v) * p.s + std::max(0.0, -d) * 0.6), 4);
  }
  for (size_t i = 0; i < n; i++) {      // 旁邊那條路的草坡不可以挖到這一管
    if (!A[i].on) continue;
    const D03Portal& p = *L[i].p; const double dk = A[i].y, v = A[i].d - p.F, ao = std::fabs(A[i].o);
    if (v <= 0 || ao > P_HW + 1.5) continue;
    const double top = std::min(portalArch(std::min(ao, P_HW)) + 1.8, v * p.s - 0.6);
    if (g < dk + top) g = dk + top;
  }
  return g;
}

double abovePortal(int bi, double s, double len, double h) {
  for (const D03Portal& p : D03_PORTALS()) if (p.bi == bi) { const double v = (p.e ? len - s : s) - p.F; if (v < 60) return h - v * p.s; }
  return -1e9;
}

} // namespace sim
} // namespace azr
