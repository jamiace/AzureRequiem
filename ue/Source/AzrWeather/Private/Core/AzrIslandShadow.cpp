// 見 AzrIslandShadow.h
#include "Core/AzrIslandShadow.h"

#include <algorithm>
#include <cmath>

namespace azrw {
namespace {
constexpr double kDeg = 3.14159265358979323846 / 180.0;
constexpr double kSeabed = -100.0;

void Sample(const IsleShadowMap& m, const IsleShadowArea& A, double x, double y, double& dark, double& lit) {
  const double dx = x - A.cx, dy = y - A.cy, n = m.n;
  const double u = (dx * m.ux + dy * m.uy) / A.sizeM + 0.5, v = (dy * m.ux - dx * m.uy) / A.sizeM + 0.5;
  const double lo = 0.5 / n, hi = 1.0 - lo, over = std::max(u - hi, 0.0) * A.sizeM;
  if (u < 0.0 || v < 0.0 || v > 1.0) { dark = lit = kIsleShadowBaseM; return; }
  const double fu = std::clamp(u, lo, hi) * n - 0.5, fv = std::clamp(v, lo, hi) * n - 0.5;
  const int i = std::min(int(fu), m.n - 2), j = std::min(int(fv), m.n - 2);
  const double a = fu - i, b = fv - j;
  double r[2];
  for (int c = 0; c < 2; c++) {
    const auto P = [&](int ii, int jj) { return double(m.px[(size_t(jj) * size_t(m.n) + size_t(ii)) * 2 + size_t(c)]); };
    r[c] = ((P(i, j) * (1 - a) + P(i + 1, j) * a) * (1 - b) + (P(i, j + 1) * (1 - a) + P(i + 1, j + 1) * a) * b) / 65535.0 * kIsleShadowRangeM + kIsleShadowBaseM;
  }
  dark = r[0] - over * m.tanDark;
  lit = r[1] - over * m.tanLit;
}
}  // namespace

double IsleHeights::At(double x, double y) const {
  const double u = (x - x0) / cell, v = (y - y0) / cell;
  if (!(u >= 0.0 && v >= 0.0 && u < n - 1 && v < n - 1)) return kSeabed;
  const int i = int(u), j = int(v);
  const double a = u - i, b = v - j;
  const float* p = h.data() + size_t(i) * size_t(n) + size_t(j);
  return (double(p[0]) * (1 - a) + double(p[n]) * a) * (1 - b) + (double(p[1]) * (1 - a) + double(p[n + 1]) * a) * b;
}

IsleShadowArea FitIsleShadow(const IsleHeights& H, bool bSnap) {
  IsleShadowArea A;
  int i0 = H.n, i1 = -1, j0 = H.n, j1 = -1;
  for (int i = 0; i < H.n; i++)
    for (int j = 0; j < H.n; j++)
      if (H.h[size_t(i) * size_t(H.n) + size_t(j)] > 0.f) { i0 = std::min(i0, i); i1 = std::max(i1, i); j0 = std::min(j0, j); j1 = std::max(j1, j); }
  if (i1 < i0) return A;
  const double ci = 0.5 * (i0 + i1), cj = 0.5 * (j0 + j1);
  double r2 = 0;
  for (int i = i0; i <= i1; i++)
    for (int j = j0; j <= j1; j++)
      if (H.h[size_t(i) * size_t(H.n) + size_t(j)] > 0.f) r2 = std::max(r2, (i - ci) * (i - ci) + (j - cj) * (j - cj));
  A.cx = H.x0 + ci * H.cell;
  A.cy = H.y0 + cj * H.cell;
  A.sizeM = 2.0 * (std::sqrt(r2) + 4.0) * H.cell;
  if (bSnap) { A.cx = 2.0 * std::round(0.5 * A.cx); A.cy = 2.0 * std::round(0.5 * A.cy); A.sizeM = 2.0 * std::ceil(0.5 * A.sizeM + 1.0); }
  A.ok = true;
  return A;
}

void BuildIsleShadow(const IsleHeights& H, const IsleShadowArea& A, int n, double azDeg, double elDeg, IsleShadowMap& out) {
  BeginIsleShadow(n, azDeg, elDeg, out);
  BuildIsleShadowRows(H, A, out, 0, n);
}

void BeginIsleShadow(int n, double azDeg, double elDeg, IsleShadowMap& out) {
  out.n = n;
  out.ux = -std::cos(azDeg * kDeg);
  out.uy = -std::sin(azDeg * kDeg);
  out.tanDark = std::tan(std::min(std::max(elDeg + kIsleSunHalfDeg, kIsleMinElDeg), 89.0) * kDeg);
  out.tanLit = std::tan(std::min(std::max(elDeg - kIsleSunHalfDeg, kIsleMinElDeg), 89.0) * kDeg);
  out.px.resize(size_t(n) * size_t(n) * 2);
}

void BuildIsleShadowRows(const IsleHeights& H, const IsleShadowArea& A, IsleShadowMap& out, int j0, int j1) {
  const int n = out.n;
  const double s = A.sizeM / n;
  const float dDark = float(s * out.tanDark), dLit = float(s * out.tanLit), base = float(kIsleShadowBaseM), k = float(65535.0 / kIsleShadowRangeM);
  // 高度格的座標一格走多少：整列直線走，每格只加
  const double du = out.ux * s / H.cell, dv = out.uy * s / H.cell;
  for (int j = j0; j < j1; j++) {
    const double b = (j + 0.5 - 0.5 * n) * s, a = (0.5 - 0.5 * n) * s;
    double gu = (A.cx + a * out.ux - b * out.uy - H.x0) / H.cell, gv = (A.cy + a * out.uy + b * out.ux - H.y0) / H.cell;
    float dark = base, lit = base;
    uint16_t* p = out.px.data() + size_t(j) * size_t(n) * 2;
    for (int i = 0; i < n; i++, gu += du, gv += dv) {
      p[i * 2] = uint16_t(std::clamp((dark - base) * k, 0.f, 65535.f) + .5f * float(dark < 2000.f));
      p[i * 2 + 1] = uint16_t(std::clamp((lit - base) * k, 0.f, 65535.f) + .5f * float(lit < 2000.f));
      float h = float(kSeabed);
      if (gu >= 0.0 && gv >= 0.0 && gu < H.n - 1 && gv < H.n - 1) {
        const int gi = int(gu), gj = int(gv);
        const float fa = float(gu - gi), fb = float(gv - gj);
        const float* q = H.h.data() + size_t(gi) * size_t(H.n) + size_t(gj);
        h = (q[0] * (1 - fa) + q[H.n] * fa) * (1 - fb) + (q[1] * (1 - fa) + q[H.n + 1] * fa) * fb;
      }
      dark = std::max(std::max(dark, h) - dDark, base);
      lit = std::max(std::max(lit, h) - dLit, base);
    }
  }
}

double IsleLit(const IsleShadowMap& a, const IsleShadowMap& b, double mix, const IsleShadowArea& A, double x, double y, double z) {
  double d0, l0, d1, l1;
  Sample(a, A, x, y, d0, l0);
  Sample(b, A, x, y, d1, l1);
  const double dark = d0 + (d1 - d0) * mix, lit = l0 + (l1 - l0) * mix;
  const double t = std::clamp((z + kIsleBiasM - dark) / (lit - dark + kIsleSoftM), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

}  // namespace azrw
