// src/world/tunnel.ts、src/game/m3Geo.ts 的實作（逐行對照，比對見 tools/ue/s3_parity_test.cpp）
#include "AzrM3Geo.h"
#include "AzrD03Data.generated.h"
#include "AzrPortals.h"
#include <map>
#include <set>
#include <unordered_map>

namespace azr {
namespace sim {

static double orOne(double v) { return v == 0 ? 1 : v; }

// ------------------------------------------------------------------ 隧道
TunnelOpen tunnelOpenLen(int bi) {
  static std::map<int, TunnelOpen> cache;
  const auto it = cache.find(bi); if (it != cache.end()) return it->second;
  const D03Tunnel& T = D03_TUNNELS()[size_t(bi)]; const auto& P = T.pts; const int n = int(P.size() / 3);
  std::vector<double> S{0};
  for (int k = 1; k < n; k++) S.push_back(S[size_t(k) - 1] + hypot2(P[size_t(k * 3)] - P[size_t(k * 3 - 3)], P[size_t(k * 3 + 1)] - P[size_t(k * 3 - 2)]));
  const double len = S[size_t(n) - 1], m = bi < 2 ? 20 : 0;
  double o0 = std::max(0.0, T.cut0 - m), o1 = std::max(0.0, T.cut1 - m);
  const double room = len - 80; if (o0 + o1 > room) { const double f = std::max(0.0, room) / (o0 + o1); o0 *= f; o1 *= f; }
  int k0 = 0; while (k0 < n - 1 && S[size_t(k0)] < o0 - 5) k0++;
  int k1 = n - 1; while (k1 > k0 + 1 && len - S[size_t(k1)] < o1 - 5) k1--;
  return cache[bi] = { S[size_t(k0)], len - S[size_t(k1)] };
}
static TunnelHit& markOpen(TunnelHit& h) { const TunnelOpen o = tunnelOpenLen(h.bore); h.open = h.out <= 0 && (h.s < o.a || h.len - h.s < o.b); return h; }
double tunnelCeil(const TunnelHit& h, double lat) { if (h.bore < 2) return h.deck + portalArch(std::min(h.hw, std::fabs(lat))); const double q = std::min(1.0, std::fabs(lat) / h.hw); return h.ceil - tunnelArch(h.ceil - h.deck) * q * q; }

namespace {
constexpr double CELL = 64;
struct Seg { int bore, k; };
struct TunnelIndex { std::unordered_map<int64_t, std::vector<int>> cells; std::vector<Seg> seg; std::vector<std::vector<float>> cum; };
int64_t cellKey(double a, double b) { return int64_t(a) * 65536 + int64_t(b); }
const TunnelIndex& tunnelIndex() {
  static const TunnelIndex I = [] {
    TunnelIndex q; int bi = 0;
    for (const D03Tunnel& t : D03_TUNNELS()) {
      const auto& P = t.pts; const int n = int(P.size() / 3); std::vector<float> c(size_t(n), 0.f);
      for (int k = 1; k < n; k++) c[size_t(k)] = float(double(c[size_t(k) - 1]) + hypot2(P[size_t(k * 3)] - P[size_t(k * 3 - 3)], P[size_t(k * 3 + 1)] - P[size_t(k * 3 - 2)]));
      q.cum.push_back(c);
      for (int k = 0; k < n - 1; k++) {
        const int si = int(q.seg.size()); q.seg.push_back({ bi, k });
        const double* p = &P[size_t(k * 3)]; const double ax = p[0], az = p[1], bx = p[3], bz = p[4], m = t.w / 2 + 8;
        for (double a = std::floor((std::min(ax, bx) - m) / CELL); a <= std::floor((std::max(ax, bx) + m) / CELL); a++)
          for (double b = std::floor((std::min(az, bz) - m) / CELL); b <= std::floor((std::max(az, bz) + m) / CELL); b++) q.cells[cellKey(a, b)].push_back(si);
      }
      bi++;
    }
    return q;
  }();
  return I;
}
} // namespace

std::optional<TunnelHit> tunnelAt(double x, double z, bool on, double margin, double ext) {
  if (!on) return std::nullopt;
  const TunnelIndex& I = tunnelIndex(); const auto it = I.cells.find(cellKey(std::floor(x / CELL), std::floor(z / CELL)));
  if (it == I.cells.end()) return std::nullopt;
  std::optional<TunnelHit> best; double bd = 1e9;
  // 先看這一點在不在兩個洞口的平面之間（洞口外面只有兩端的段能算）
  std::map<int, bool> outside;
  for (int si : it->second) {
    const int bi = I.seg[size_t(si)].bore; if (outside.count(bi)) continue;
    const auto& P = D03_TUNNELS()[size_t(bi)].pts; const size_t n = P.size() / 3;
    const double d0x = P[3] - P[0], d0z = P[4] - P[1], d1x = P[n * 3 - 3] - P[n * 3 - 6], d1z = P[n * 3 - 2] - P[n * 3 - 5];
    const double o0 = -((x - P[0]) * d0x + (z - P[1]) * d0z) / orOne(hypot2(d0x, d0z)), o1 = ((x - P[n * 3 - 3]) * d1x + (z - P[n * 3 - 2]) * d1z) / orOne(hypot2(d1x, d1z));
    outside[bi] = o0 > 0.01 || o1 > 0.01;
  }
  for (int si : it->second) {
    const int bi = I.seg[size_t(si)].bore, k = I.seg[size_t(si)].k; const D03Tunnel& T = D03_TUNNELS()[size_t(bi)]; const auto& P = T.pts;
    const double* p = &P[size_t(k * 3)]; const double ax = p[0], az = p[1], bx = p[3], bz = p[4], ux = bx - ax, uz = bz - az, L = orOne(hypot2(ux, uz));
    const double tt = ((x - ax) * ux + (z - az) * uz) / (L * L); const int n = int(P.size() / 3);
    const double t = std::max(0.0, std::min(1.0, tt)), cx = ax + ux * t, cz = az + uz * t, dx = ux / L, dz = uz / L;
    const bool endOut = (tt < 0 && k == 0) || (tt > 1 && k == n - 2);
    if (!endOut && outside[bi] && (tt < 0 || tt > 1)) continue;
    double lat = (x - cx) * -dz + (z - cz) * dx;
    const double along = endOut ? (x - cx) * dx + (z - cz) * dz : 0, out = std::max(0.0, std::fabs(along) - 0.01);
    if (out > ext) continue;
    const double hw = T.w / 2, d = endOut ? std::fabs(lat) : hypot2(x - cx, z - cz);
    if (d > hw + margin || d >= bd) continue;
    if (!endOut) lat = (lat < 0 ? -1 : 1) * d;
    bd = d;
    const double deck = p[2] + (p[5] - p[2]) * t;
    best = TunnelHit{ deck, deck + T.h, cx, cz, dx, dz, lat, hw, bi, double(I.cum[size_t(bi)][size_t(k)]) + L * t, double(I.cum[size_t(bi)][size_t(n) - 1]), out };
  }
  if (best) markOpen(*best);
  return best;
}

std::optional<TunnelHit> tunnelOnBore(double x, double z, int bore) {
  if (bore < 0 || size_t(bore) >= D03_TUNNELS().size()) return std::nullopt;
  const TunnelIndex& I = tunnelIndex(); const D03Tunnel& T = D03_TUNNELS()[size_t(bore)]; const auto& P = T.pts; const int n = int(P.size() / 3); const double hw = T.w / 2;
  std::optional<TunnelHit> best; double bd = 1e18;
  for (int k = 0; k < n - 1; k++) {
    const double* p = &P[size_t(k * 3)]; const double ax = p[0], az = p[1], bx = p[3], bz = p[4], ux = bx - ax, uz = bz - az, L = orOne(hypot2(ux, uz));
    const double tt = ((x - ax) * ux + (z - az) * uz) / (L * L), t = std::max(0.0, std::min(1.0, tt)), cx = ax + ux * t, cz = az + uz * t;
    const double d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
    if (d2 >= bd) continue;
    bd = d2;
    const double dx = ux / L, dz = uz / L, lat = (x - cx) * -dz + (z - cz) * dx, along = (x - cx) * dx + (z - cz) * dz;
    const double out = (k == 0 && tt < 0) || (k == n - 2 && tt > 1) ? std::fabs(along) : 0, deck = p[2] + (p[5] - p[2]) * t;
    best = TunnelHit{ deck, deck + T.h, cx, cz, dx, dz, lat, hw, bore, double(I.cum[size_t(bore)][size_t(k)]) + L * t, double(I.cum[size_t(bore)][size_t(n) - 1]), out };
  }
  if (best) markOpen(*best);
  return best;
}

std::optional<TunnelHit> tunnelInside(double x, double y, double z, bool on, double margin) {
  auto t = tunnelAt(x, z, on, margin, 0);
  if (t && t->out <= 0 && !t->open && y > t->deck - 3 - margin && y < tunnelCeil(*t) + margin) return t;
  return std::nullopt;
}
double tunnelBlastDist(const Vector3& a, const Vector3& b, bool on) {
  const double d = hypot3(b.x - a.x, b.y - a.y, b.z - a.z);
  if (!on) return d;
  const auto A = tunnelInside(a.x, a.y, a.z, true, 1), B = tunnelInside(b.x, b.y, b.z, true, 1);
  if (!A && !B) return d;
  if (A && B && A->bore == B->bore) return d;
  auto viaPortal = [](const TunnelHit& h, const Vector3& p) {
    const auto& P = D03_TUNNELS()[size_t(h.bore)].pts; const size_t n = P.size() / 3; double best = 1e18;
    for (size_t k : { size_t(0), n - 1 }) best = std::min(best, (k ? h.len - h.s : h.s) + hypot3(p.x - P[k * 3], p.y - P[k * 3 + 2] - 10, p.z - P[k * 3 + 1]));
    return best;
  };
  if (A && B) return std::min(viaPortal(*A, b), viaPortal(*B, a));
  return A ? viaPortal(*A, b) : viaPortal(*B, a);
}
bool tunnelSight(const Vector3& a, const Vector3& b, bool on) {
  if (!on) return true;
  const auto A = tunnelInside(a.x, a.y, a.z, true, 1), B = tunnelInside(b.x, b.y, b.z, true, 1);
  if (!A && !B) return true;
  if (A && B) return A->bore == B->bore;
  const Vector3 &p = A ? a : b, &q = A ? b : a; const int bore = A ? A->bore : B->bore;
  const int n = int(std::ceil(hypot3(q.x - p.x, q.y - p.y, q.z - p.z) / 20));
  for (int i = 1; i <= n; i++) {
    const double t = double(i) / n, x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t, z = p.z + (q.z - p.z) * t;
    const auto h = tunnelOnBore(x, z, bore);
    if (!h) return false;
    if (h->out > 0) return true;      // 走出洞口了
    if (std::fabs(h->lat) > h->hw + 0.5 || y < h->deck - 1 || y > tunnelCeil(*h, std::max(-h->hw, std::min(h->hw, h->lat))) + 0.5) return false;
  }
  return true;
}
/** 每幀先算好「從 a 看得到哪幾個洞口」，之後每個目標很便宜 */
std::function<bool(const Vector3&)> tunnelViewer(const Vector3& a, bool on) {
  if (!on) return [](const Vector3&) { return true; };
  const auto A = tunnelInside(a.x, a.y, a.z, true, 1);
  if (!A) return [a](const Vector3& b) { return !tunnelInside(b.x, b.y, b.z, true, 1) || tunnelSight(a, b, true); };
  struct Port { double px, pz, deck, ox, oz; };
  const D03Tunnel& T = D03_TUNNELS()[size_t(A->bore)]; const auto& P = T.pts; const size_t n = P.size() / 3; std::vector<Port> ports;
  for (int e : { 0, 1 }) {
    const size_t k = e ? n - 1 : 0, j = e ? n - 2 : 1; const double ox0 = P[k * 3] - P[j * 3], oz0 = P[k * 3 + 1] - P[j * 3 + 1], L = orOne(hypot2(ox0, oz0)), ox = ox0 / L, oz = oz0 / L;
    const double px = P[k * 3], pz = P[k * 3 + 1], deck = P[k * 3 + 2];
    if (tunnelSight(a, Vector3(px + ox * 3, deck + T.h * 0.4, pz + oz * 3), true)) ports.push_back({ px, pz, deck, ox, oz });      // 彎道會擋住
  }
  const int bore = A->bore; const double w = T.w, h = T.h;
  return [a, ports, bore, w, h](const Vector3& b) {
    if (const auto B = tunnelInside(b.x, b.y, b.z, true, 1)) return B->bore == bore;
    for (const Port& q : ports) {
      const double sa = (a.x - q.px) * q.ox + (a.z - q.pz) * q.oz, sb = (b.x - q.px) * q.ox + (b.z - q.pz) * q.oz;
      if (sa >= 0 || sb <= 0) continue;
      const double t = sa / (sa - sb), x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      const double lat = (x - q.px) * -q.oz + (z - q.pz) * q.ox;
      if (std::fabs(lat) < w / 2 + 1 && y > q.deck - 2 && y < q.deck + h + 1) return true;
    }
    return false;
  };
}
/** 觀音山隧道（terrain.ts 的 portalTop）：洞口照坡面斜切，露天段只有路面和護欄 */
static std::optional<double> portalTop(const TunnelHit& t, double y, double g) {
  const double al = std::fabs(t.lat);
  if (t.open || t.out > 0) {
    if (y > t.deck - 2.2 && y < t.ceil + 3.5) { if (al < t.hw - 1.5) return std::max(g, t.deck); if (al < t.hw) return std::max(g, t.deck + 2.4); return std::nullopt; }
    if (y <= t.deck - 2.2 && g < t.deck - 4 && al < t.hw && std::fabs(jsMod(jsMod(t.s, 40) + 40, 40) - 20) < 2.5 && std::fabs(al - t.hw * 0.45) < 3) return t.deck - 2.2;
    return std::nullopt;
  }
  const double up = abovePortal(t.bore, t.s, t.len, y - t.deck);
  if (up > 0.5 && up < 4 && al < t.hw - 1 && y > t.deck - 2 && y < tunnelCeil(t) - 1.2) return t.deck;      // 剛好穿過洞口那個開口：撞地會多算 2 m，不這樣寫，從洞裡飛出來會撞到看不見的坡
  if (up > 0.5) return std::nullopt;      // 洞口坡面的外面：照整理過的山坡
  if (y > t.deck - 2 && y < t.ceil + 3.5) return al < t.hw - 1 && y < tunnelCeil(t) - 1.2 ? t.deck : y + 3;
  return std::nullopt;
}
std::optional<double> tunnelTop(double x, double y, double z, double g) {
  const auto t = tunnelAt(x, z, true, 4.5, 2.5);
  if (!t) return std::nullopt;
  if (t->bore < 2) return portalTop(*t, y, g);
  const double al = std::fabs(t->lat);
  if (t->open) {      // 露天段：路面、擋土牆或護欄；路面底下只有橋墩（每 40 m 一對）會撞；洞門那一側開口以外都會撞
    const TunnelOpen o = tunnelOpenLen(t->bore); const double pd = std::min(std::fabs(t->s - o.a), std::fabs(t->len - o.b - t->s));
    if (pd < 2.5 && y > t->deck - 2 && y < t->ceil + 3.5 && (al > t->hw - 1 || y > tunnelCeil(*t) - 1.2)) return y + 3;
    if (y > t->deck - 2 && y < t->ceil + 3.5) {
      if (al < t->hw - 1) return t->deck;
      if (al < t->hw + 1.2) return std::max(std::min(g + 0.6, t->ceil + 3), t->deck + 1.2);
    }
    if (y <= t->deck - 2 && g < t->deck - 2 && al < t->hw && std::fabs(jsMod(jsMod(t->s, 40) + 40, 40) - 20) < 2.5 && std::fabs(al - t->hw * 0.55) < 2.5) return t->deck - 2;
    return std::nullopt;
  }
  if (y > t->deck - 2 && y < t->ceil + 3.5) return al < t->hw - 1 && y < tunnelCeil(*t) - 1.2 ? t->deck : y + 3;      // 路面；牆、拱頂、洞門
  if (y <= t->deck - 2 && g < t->deck - 2 && al < t->hw + (t->out > 0 ? 4.25 : 1)) return t->deck;      // 路面高出地面的那一頭：底下是混凝土箱涵
  return std::nullopt;
}

// ------------------------------------------------------------------ 觀音山隧道、會議中心（m3Geo.ts）
const std::vector<Vector3>& M3_TUNNEL() {
  static const std::vector<Vector3> v = [] {
    const auto& P = D03_TUNNELS()[0].pts; const size_t n = P.size() / 3; std::vector<Vector3> out;
    for (size_t k = 0; k < n; k += 10) out.emplace_back(P[k * 3], P[k * 3 + 2], P[k * 3 + 1]);
    if ((n - 1) % 10) out.emplace_back(P[(n - 1) * 3], P[(n - 1) * 3 + 2], P[(n - 1) * 3 + 1]);
    return out;
  }();
  return v;
}
std::optional<double> m3TunnelInside(const Vector3& p) {
  const auto& T = M3_TUNNEL(); const size_t L = T.size(); const Vector3 &a0 = T[0], &b0 = T[L - 1];
  if (p.x < std::min(a0.x, b0.x) - 60 || p.x > std::max(a0.x, b0.x) + 60 || p.z < std::min(a0.z, b0.z) - 60 || p.z > std::max(a0.z, b0.z) + 60) return std::nullopt;
  const double halfW = D03_TUNNELS()[0].w / 2, H = D03_TUNNELS()[0].h;
  double acc = 0, total = 0;
  for (size_t i = 0; i + 1 < L; i++) total += T[i].distanceTo(T[i + 1]);
  for (size_t i = 0; i + 1 < L; i++) {
    const Vector3 &a = T[i], &b = T[i + 1]; Vector3 ab, ap;
    ab.subVectors(b, a); const double len = ab.length();
    ab.y = 0; const double lh = orOne(ab.length()); ab.multiplyScalar(1 / lh);
    ap.subVectors(p, a); const double s = ap.x * ab.x + ap.z * ab.z;
    if (s >= -1 && s <= lh + 1) {
      const double lat = std::fabs(ap.x * ab.z - ap.z * ab.x), road = a.y + (b.y - a.y) * (s / lh);
      if (lat <= halfW + 2 && p.y >= road - 2 && p.y <= road + H + 2) return (acc + std::max(0.0, s)) / total;
    }
    acc += len;
  }
  return std::nullopt;
}

namespace {
struct Wing { double cx, cz, ax, azN, azS; char tip; double taper; double (*top)(double, double); };
double sq(double v) { return v * v; }
double pos0(double v) { return std::max(0.0, v); }
const Wing WINGS[] = {
  { 18, 2, 68, 80, 56, 'n', 0.42, [](double nx, double nz) { const double f = pos0(-nz), b = pos0(nz); return 44 + 22 * f * f * f + 8 * f - 9 * nx * nx * (1 - 0.45 * f) - 9 * b * b; } },
  { -60, 10, 58, 50, 52, 'w', 0.45, [](double nx, double nz) { const double o = pos0(-nx); return 28 + 11 * o * o + 4 * sq(pos0(-nz)) - 4 * sq(pos0(nz)) - 6 * sq(pos0(nx)); } },
  { 86, 16, 38, 42, 44, 'e', 0.45, [](double nx, double nz) { const double o = pos0(nx); return 27 + 10 * o * o + 4 * sq(pos0(-nz)) - 4 * sq(pos0(nz)); } },
  { -34, -52, 54, 24, 16, 'w', 0.5, [](double nx, double nz) { return 21 + 6 * sq(pos0(-nx)) + 3 * sq(pos0(-nz)); } },
};
bool inPodium(double lx, double lz) {
  constexpr double W = 236, D = 160, R = 22; const double ex = std::fabs(lx) - (W / 2 - R), ez = std::fabs(lz) - (D / 2 - R);
  return !(ex > R || ez > R) && (ex <= 0 || ez <= 0 || ex * ex + ez * ez <= R * R);
}
} // namespace
double m3CenterTop(double x, double z, double ground) {
  const double lx = x - M3_CENTER_X, lz = z - M3_CENTER_Z;      // 建築朝北，不轉
  if (lx * lx + lz * lz > 200 * 200) return -INF;
  double top = inPodium(lx, lz) ? ground + 12 * BLD_HK : -INF;
  for (const Wing& w : WINGS) {
    double nx = (lx - w.cx) / w.ax; const double dz = lz - w.cz; double nz = dz / (dz < 0 ? w.azN : w.azS);
    const auto taper = [&](double along) { return 1 - w.taper * sq(pos0(along)); };
    if (w.tip == 'n') nx /= taper(-nz); else nz /= taper(w.tip == 'w' ? -nx : nx);
    if (hypot2(nx, nz) <= 1) top = std::max(top, ground + w.top(nx, nz) * BLD_HK);
  }
  return top;
}

} // namespace sim
} // namespace azr
