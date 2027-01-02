// 島的離線小樣：把 ue/Shaders/AzrIslandReal.ush 的地表函式當 C++ 編譯，畫 island_rock.py 產生的網格，樹照 AzrIslandActor.cpp 的 PlantGroves 種。
//   只用來比較地面與峭壁改前改後；天空、海、光線都是簡單假色，不是 Unreal 的畫面。貼圖層級照 GPU 的做法用相鄰像素算。編譯與用法見 run.py。
#include "../ground_hlsl_shim.h"
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <thread>
#include <vector>
float g_ddx = 0, g_fw = 0;
typedef uint32_t uint;
struct int2 { int x, y; int2(int a, int b) : x(a), y(b) {} explicit int2(float2 v) : x(int(v.x)), y(int(v.y)) {} };
inline int2 operator+(int2 a, int2 b) { return int2(a.x + b.x, a.y + b.y); }
inline float4 operator*(float4 a, float b) { return float4(a.x * b, a.y * b, a.z * b, a.w * b); }
inline float4 operator+(float4 a, float4 b) { return float4(a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w); }
inline float4 lerp(float4 a, float4 b, float t) { return a * (1 - t) + b * t; }
inline float2 lerp(float2 a, float2 b, float t) { return a + (b - a) * t; }
inline float2& operator*=(float2& a, float b) { a.x *= b; a.y *= b; return a; }
inline float3& operator*=(float3& a, float3 b) { a.x *= b.x; a.y *= b.y; a.z *= b.z; return a; }
inline float3& operator-=(float3& a, float3 b) { a.x -= b.x; a.y -= b.y; a.z -= b.z; return a; }
using std::fabs; using std::log2;
inline float3 cross(float3 a, float3 b) { return float3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
struct int3 { int x, y, z; int3(int a, int b, int c) : x(a), y(b), z(c) {} };
struct SamplerState {};
// 一個像素要跑三次：右邊、下面、自己。前兩次記下每次取樣的 uv，第三次用來算貼圖層級
static thread_local int t_pass = 0, t_i = 0;
static thread_local long t_loads = 0; static std::atomic<long> g_loads{0};
static thread_local long t_taps = 0; static std::atomic<long> g_taps{0}, g_px{0}, g_hash{0}; static thread_local long t_hash = 0;      // 平均每像素取樣幾次（估花費）
static thread_local std::vector<float2> t_uv[2];
struct Texture2D {
  struct L { int n, m; std::vector<uint8_t> v; };      // 寬、高（2 的次方）
  std::vector<L> lv;
  bool Load(const char* f, int n, int m = 0) {
    std::vector<uint8_t> v(size_t(n) * (m ? m : n) * 4); FILE* fp = std::fopen(f, "rb"); if (!fp || std::fread(v.data(), 1, v.size(), fp) != v.size()) return false; std::fclose(fp); Set(v, n, m ? m : n); return true;
  }
  void Set(const std::vector<uint8_t>& v, int n, int m) {
    lv.clear(); lv.push_back(L{n, m, v});
    while (std::min(lv.back().n, lv.back().m) > 1) { const L& p = lv.back(); L q; q.n = p.n / 2; q.m = p.m / 2; q.v.resize(size_t(q.n) * q.m * 4); for (int y = 0; y < q.m; y++) for (int x = 0; x < q.n; x++) for (int c = 0; c < 4; c++) { int s = 0; for (int k = 0; k < 4; k++) s += p.v[(size_t(y * 2 + (k >> 1)) * p.n + x * 2 + (k & 1)) * 4 + c]; q.v[(size_t(y) * q.n + x) * 4 + c] = uint8_t((s + 2) / 4); } lv.push_back(q); }
  }
  float4 Load(int3 c) const { const uint8_t* A = &lv[0].v[(size_t(c.y) * lv[0].n + c.x) * 4]; if (t_pass == 2) t_loads++; return float4(A[0] / 255.f, A[1] / 255.f, A[2] / 255.f, A[3] / 255.f); }
  float4 Bi(int l, float2 q) const {
    const L& a = lv[size_t(l)]; const float x = q.x * a.n - 0.5f, y = q.y * a.m - 0.5f; const int i = int(std::floor(x)), j = int(std::floor(y)); const float u = x - i, v = y - j; float r[4]; const int m = a.n - 1, k = a.m - 1;
    const uint8_t *A = &a.v[(size_t(j & k) * a.n + (i & m)) * 4], *B = &a.v[(size_t(j & k) * a.n + ((i + 1) & m)) * 4], *C = &a.v[(size_t((j + 1) & k) * a.n + (i & m)) * 4], *D = &a.v[(size_t((j + 1) & k) * a.n + ((i + 1) & m)) * 4];
    for (int c = 0; c < 4; c++) r[c] = ((A[c] * (1 - u) + B[c] * u) * (1 - v) + (C[c] * (1 - u) + D[c] * u) * v) / 255.f;
    return float4(r[0], r[1], r[2], r[3]);
  }
  float4 SampleLevel(SamplerState, float2 q, float l) const { l = clamp(l, 0.f, float(lv.size() - 1)); const int a = int(l), b = std::min(a + 1, int(lv.size()) - 1); const float t = l - a; return t <= 0.001f ? Bi(a, q) : lerp(Bi(a, q), Bi(b, q), t); }
  // 最多 8 倍非等向過濾
  float4 SampleGrad(SamplerState s, float2 q, float2 dx, float2 dy) const {
    if (t_pass == 2) t_taps++;
    const float2 sz(float(lv[0].n), float(lv[0].m)); float a = length(dx * sz), b = length(dy * sz); float2 ax = a > b ? dx : dy; const float mj = std::max(a, b), mn = std::max(std::min(a, b), mj / 8.f); const int n = std::max(1, std::min(8, int(std::ceil(mj / std::max(mn, 1e-6f)))));
    const float l = std::log2(std::max(mn, 1e-6f)); float4 r; for (int i = 0; i < n; i++) r = r + SampleLevel(s, q + ax * ((i + 0.5f) / n - 0.5f), l); return r * (1.f / n);
  }
  float4 Sample(SamplerState s, float2 q) const {
    const int i = t_i++;
    if (t_pass < 2) { t_uv[t_pass].push_back(q); return SampleLevel(s, q, 2.f); }
    if (size_t(i) >= t_uv[0].size() || size_t(i) >= t_uv[1].size()) return SampleLevel(s, q, 3.f);
    return SampleGrad(s, q, t_uv[0][size_t(i)] - q, t_uv[1][size_t(i)] - q);
  }
};
// 著色器裡自己算 ddx／ddy 的地方：由呼叫端給位置的差
static thread_local float3 t_dx, t_dy;
#define ddx AZR_DDX
#define ddy AZR_DDY
static inline float3 AZR_DDX(float3) { return t_dx; }
static inline float3 AZR_DDY(float3) { return t_dy; }
#include "island_cpu.h"
#include "canopy_cpu.h"

template <class F> static void Par(int n, F f) { const int k = std::max(1u, std::thread::hardware_concurrency()); std::vector<std::thread> t; std::atomic<int> i{0}; for (int a = 0; a < k; a++) t.emplace_back([&] { for (int j; (j = i++) < n;) f(j); }); for (auto& x : t) x.join(); }

struct Mesh { std::vector<float3> p, n; std::vector<int> t; };
struct Ball { float3 c; float r, rnd, v; };
// 近處的樹：直接畫 make_grove_meshes.py 的網格（環境變數 AZR_GROVE＝obj 資料夾，run.py 轉好），1.5 km 外仍用圓球代替
struct GMesh { std::vector<float3> p, n; std::vector<float2> uv; std::vector<int> t; };
struct Inst { float3 o, x, y, z; float s; int k; };
struct NearPix { float3 n; float u, v; };
static std::vector<GMesh> GM; static const float NEAR_M = 1500;
static const int NEAR_ID = -2147483647;
struct Pix { float z = 1e30f; int id = -1; };      // id：0 以上＝三角形、−2 以下＝樹（−2−第幾顆）
static const float CX = 4000, CY = -6000;
static int HN; static float HO[3]; static std::vector<float> HH;
static float RockH(double x, double y) { double u = std::min(std::max((x - HO[0]) / HO[2], 0.0), HN - 1.001), v = std::min(std::max((y - HO[1]) / HO[2], 0.0), HN - 1.001); int i = int(u), j = int(v); const float* d = &HH[size_t(i) * HN + j]; const float a = float(u - i), b = float(v - j); return (d[0] * (1 - a) + d[HN] * a) * (1 - b) + (d[1] * (1 - a) + d[HN + 1] * a) * b; }

struct Cam { float3 o, f, r, u; float k; int W, H; bool ortho; float half; };
static bool Proj(const Cam& c, float3 p, float3& q) { const float3 d = p - c.o; const float z = dot(d, c.f); if (c.ortho) { q = float3((dot(d, c.r) / c.half * 0.5f + 0.5f) * c.W, (0.5f - dot(d, c.u) / c.half * 0.5f) * c.H, z); return true; } if (z < 1) return false; q = float3(c.W * 0.5f + dot(d, c.r) / z * c.k, c.H * 0.5f - dot(d, c.u) / z * c.k, z); return true; }
static void Raster(const Cam& c, const Mesh& m, const std::vector<Ball>& B, std::vector<Pix>& P) {
  P.assign(size_t(c.W) * c.H, Pix()); const int NB = 24; const int bh = (c.H + NB - 1) / NB;
  std::vector<float3> q(m.p.size()); std::vector<uint8_t> ok(m.p.size()); Par(64, [&](int k) { for (size_t i = m.p.size() * k / 64; i < m.p.size() * (k + 1) / 64; i++) ok[i] = Proj(c, m.p[i], q[i]); });
  Par(NB, [&](int b) {
    const int y0 = b * bh, y1 = std::min(c.H, y0 + bh);
    for (size_t t = 0; t < m.t.size(); t += 3) {
      const int i = m.t[t], j = m.t[t + 1], k = m.t[t + 2]; if (!(ok[i] && ok[j] && ok[k])) continue; const float3 &A = q[i], &D = q[j], &E = q[k];
      const float mny = std::min(A.y, std::min(D.y, E.y)), mxy = std::max(A.y, std::max(D.y, E.y)); if (mxy < y0 || mny > y1) continue; const float mnx = std::min(A.x, std::min(D.x, E.x)), mxx = std::max(A.x, std::max(D.x, E.x)); if (mxx < 0 || mnx > c.W) continue;
      const float ar = (D.x - A.x) * (E.y - A.y) - (D.y - A.y) * (E.x - A.x); if (std::fabs(ar) < 1e-9f) continue;
      for (int y = std::max(y0, int(std::ceil(mny - 0.5f))); y < y1 && y + 0.5f <= mxy; y++) for (int x = std::max(0, int(std::ceil(mnx - 0.5f))); x < c.W && x + 0.5f <= mxx; x++) {
        const float X = x + 0.5f, Y = y + 0.5f; const float w1 = ((X - A.x) * (E.y - A.y) - (Y - A.y) * (E.x - A.x)) / ar, w2 = ((D.x - A.x) * (Y - A.y) - (D.y - A.y) * (X - A.x)) / ar, w0 = 1 - w1 - w2; if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const float z = c.ortho ? w0 * A.z + w1 * D.z + w2 * E.z : 1 / (w0 / A.z + w1 / D.z + w2 / E.z); Pix& o = P[size_t(y) * c.W + x]; if (z < o.z) { o.z = z; o.id = int(t / 3); }
      }
    }
    for (size_t n = 0; n < B.size(); n++) {
      float3 s; if (!Proj(c, B[n].c, s)) continue; const float r = c.ortho ? B[n].r / c.half * 0.5f * c.W : B[n].r / s.z * c.k, R = std::max(r, 0.5f); if (s.y + R < y0 || s.y - R > y1 || s.x + R < 0 || s.x - R > c.W) continue;
      for (int y = std::max(y0, int(std::ceil(s.y - R - 0.5f))); y < y1 && y + 0.5f <= s.y + R; y++) for (int x = std::max(0, int(std::ceil(s.x - R - 0.5f))); x < c.W && x + 0.5f <= s.x + R; x++) { const float a = (x + 0.5f - s.x) / R, d = (y + 0.5f - s.y) / R, e = 1 - a * a - d * d; if (e < 0) continue; const float z = s.z - B[n].r * std::sqrt(e); Pix& o = P[size_t(y) * c.W + x]; if (z < o.z) { o.z = z; o.id = -2 - int(n); } }
    }
  });
}
static void RasterNear(const Cam& c, const std::vector<Inst>& I, std::vector<Pix>& P, std::vector<NearPix>* Q) {
  const int NB = 48, bh = (c.H + NB - 1) / NB; std::vector<std::vector<int>> bin(NB); if (Q) Q->resize(P.size());
  for (size_t n = 0; n < I.size(); n++) { float3 s; if (!Proj(c, I[n].o + I[n].z * 6.f, s)) continue; const float r = (c.ortho ? 1 / c.half * 0.5f * c.W : c.k / s.z) * 24 * I[n].s; if (s.x + r < 0 || s.x - r > c.W || s.y + r < 0 || s.y - r > c.H) continue; for (int b = std::max(0, int(s.y - r) / bh); b < NB && b * bh <= s.y + r; b++) bin[b].push_back(int(n)); }
  Par(NB, [&](int b) {
    const int y0 = b * bh, y1 = std::min(c.H, y0 + bh); std::vector<float3> q, w; std::vector<uint8_t> ok;
    for (int n : bin[b]) {
      const Inst& T = I[size_t(n)]; const GMesh& g = GM[size_t(T.k)]; q.resize(g.p.size()); w.resize(g.p.size()); ok.resize(g.p.size());
      for (size_t i = 0; i < g.p.size(); i++) { w[i] = T.o + (T.x * g.p[i].x + T.y * g.p[i].y + T.z * g.p[i].z) * T.s; ok[i] = Proj(c, w[i], q[i]); }
      for (size_t t = 0; t < g.t.size(); t += 3) {
        const int i = g.t[t], j = g.t[t + 1], k = g.t[t + 2]; if (!(ok[i] && ok[j] && ok[k])) continue; const float3 &A = q[i], &D = q[j], &E = q[k]; const float ar = (D.x - A.x) * (E.y - A.y) - (D.y - A.y) * (E.x - A.x); if (std::fabs(ar) < 1e-9f) continue;
        const float mny = std::min(A.y, std::min(D.y, E.y)), mxy = std::max(A.y, std::max(D.y, E.y)), mnx = std::min(A.x, std::min(D.x, E.x)), mxx = std::max(A.x, std::max(D.x, E.x));
        for (int y = std::max(y0, int(std::ceil(mny - 0.5f))); y < y1 && y + 0.5f <= mxy; y++) for (int x = std::max(0, int(std::ceil(mnx - 0.5f))); x < c.W && x + 0.5f <= mxx; x++) {
          const float X = x + 0.5f, Y = y + 0.5f, w1 = ((X - A.x) * (E.y - A.y) - (Y - A.y) * (E.x - A.x)) / ar, w2 = ((D.x - A.x) * (Y - A.y) - (D.y - A.y) * (X - A.x)) / ar, w0 = 1 - w1 - w2; if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const float z = w0 * A.z + w1 * D.z + w2 * E.z; Pix& o = P[size_t(y) * c.W + x]; if (z >= o.z) continue; o.z = z; o.id = NEAR_ID;
          if (Q) { const float3 l = g.n[i] * w0 + g.n[j] * w1 + g.n[k] * w2; (*Q)[size_t(y) * c.W + x] = NearPix{normalize(T.x * l.x + T.y * l.y + T.z * l.z), g.uv[i].x, g.uv[i].y * w0 + g.uv[j].y * w1 + g.uv[k].y * w2}; }
        }
      }
    }
  });
}
// CardI 的 x、y、z＝樹叢自己的軸
struct CardI { float3 o, x, y, z; float s; int k; float ridge; }; static const int CARD_ID = -2147483646;
struct CardPix : AzrCardHit { float3 up; CardPix() {} CardPix(const AzrCardHit& h) : AzrCardHit(h) {} };
// 樹的圖片：一叢一片面向鏡頭的四邊形（AzrCard_At）；淡出用逐像素的亂數，和引擎的抖動淡出同一個意思
static void RasterCards(const Cam& c, const std::vector<CardI>& I, const Texture2D* TC, const Texture2D* TT, std::vector<Pix>& P, std::vector<CardPix>& Q) {
  const int NB = 48, bh = (c.H + NB - 1) / NB; Q.resize(P.size()); SamplerState SS;
  Par(NB, [&](int b) { const int y0 = b * bh, y1 = std::min(c.H, y0 + bh);
    for (const CardI& g : I) {
      const float k = AzrCanopy_CardK(g.o, c.o, g.z, g.ridge); if (k <= 0) continue; const float M = AZR_CARD_M * g.s; const float3 o = g.o + g.z * (AZR_CARD_Z * g.s); float3 s; if (!Proj(c, o, s)) continue; const float r = M * 0.75f / s.z * c.k; if (s.y + r < y0 || s.y - r > y1 || s.x + r < 0 || s.x - r > c.W) continue;
      const float3 to = normalize(c.o - o), rt = AzrCard_Right(to, g.z), up = cross(to, rt), tl(dot(to, g.x), dot(to, g.y), dot(to, g.z)); const float D = length(o - c.o);
      auto Q2 = [&](float X, float Y) { const float3 v = c.f * c.k + c.r * (X - c.W * 0.5f) + c.u * (c.H * 0.5f - Y); const float3 h = v * (D / -dot(v, to)); const float3 d = h + to * D; return float2(dot(d, rt) / M, dot(d, up) / M); };
      for (int y = std::max(y0, int(s.y - r)); y < std::min(y1, int(s.y + r) + 1); y++) for (int x = std::max(0, int(s.x - r)); x < std::min(c.W, int(s.x + r) + 1); x++) {
        const float2 q = Q2(x + 0.5f, y + 0.5f); if (std::fabs(q.x) > 0.49f || std::fabs(q.y) > 0.49f) continue;
        const float3 v = c.f * c.k + c.r * (x + 0.5f - c.W * 0.5f) + c.u * (c.H * 0.5f - y - 0.5f); const float z = D / -dot(v, to) * c.k; Pix& p = P[size_t(y) * c.W + x]; if (z >= p.z) continue;
        AzrCardHit h = AzrCard_At(TC[g.k], SS, TT[g.k], SS, q, Q2(x + 1.5f, y + 0.5f) - q, Q2(x + 0.5f, y + 1.5f) - q, tl); if (h.cov * (k >= 1 ? 1.f : AzrIsland_Hash(int2(x, y)) < k ? 1.f : 0.f) < 0.36f) continue;
        p.z = z; p.id = CARD_ID; Q[size_t(y) * c.W + x] = h; { CardPix& cp = Q[size_t(y) * c.W + x]; cp.n = AzrCard_WorldN(h.n, to, g.z); cp.up = g.z; }
      }
    } });
}
static Cam Look(float3 o, float yaw, float pitch, float vfov, int W, int H) { Cam c; const float a = radians(yaw), b = radians(pitch); c.o = o; c.f = float3(cos(a) * cos(b), sin(a) * cos(b), sin(b)); c.r = float3(-sin(a), cos(a), 0); c.u = float3(-cos(a) * sin(b), -sin(a) * sin(b), cos(b)); c.k = H * 0.5f / std::tan(radians(vfov) * 0.5f); c.W = W; c.H = H; c.ortho = false; c.half = 0; return c; }

// 用法：island_preview <網格資料夾> <T_AzrRealMap.rgba 1024> <輸出.ppm> 北m 東m 高m yaw pitch vfov 太陽方位 太陽仰角 寬 高 [模式：0 完整、1 只有底色、2 不畫樹、3 加山谷水氣]
int main(int argc, char** argv) {
  const float Trim = std::getenv("AZR_TRIM") ? 1.f : 0.f;      // azr.IsleTrim
  if (argc < 14) return 2;
  const std::string D = argv[1]; Texture2D Map; if (!Map.Load(argv[2], 1024)) { std::puts("讀不到貼圖"); return 1; }
#ifdef AZR_ISL_NEAR
  Texture2D NG, NR; const char* nr = std::getenv("AZR_NEAR_RAW"); const bool near = nr && NG.Load((std::string(nr) + "/nearGrass.rgba").c_str(), 512) && NR.Load((std::string(nr) + "/nearRock.rgba").c_str(), 512);
#endif
  auto F = [&](int i) { return float(std::atof(argv[i])); };
  const int W = std::atoi(argv[12]), H = std::atoi(argv[13]), mode = argc > 14 ? std::atoi(argv[14]) : 0; Mesh m;
  for (int k = 0; k < 64; k++) { char f[600]; std::snprintf(f, 600, "%s/tile_%02d.bin", D.c_str(), k); FILE* fp = std::fopen(f, "rb"); if (!fp) continue; int h[2]; if (std::fread(h, 4, 2, fp) != 2) return 1; const size_t b = m.p.size(), t = m.t.size(); m.p.resize(b + h[0]); m.n.resize(b + h[0]); m.t.resize(t + size_t(h[1]) * 3); std::fread(&m.p[b], 12, h[0], fp); std::fread(&m.n[b], 12, h[0], fp); std::fread(&m.t[t], 12, h[1], fp); std::fclose(fp); for (size_t i = b; i < m.p.size(); i++) { m.p[i] = m.p[i] * 0.01f + float3(CX, CY, 0); } for (size_t i = t; i < m.t.size(); i++) m.t[i] += int(b); }
  { FILE* fp = std::fopen((D + "/height.bin").c_str(), "rb"); if (!fp || std::fread(&HN, 4, 1, fp) != 1 || std::fread(HO, 4, 3, fp) != 3) return 1; HH.resize(size_t(HN) * HN); if (std::fread(HH.data(), 4, HH.size(), fp) != HH.size()) return 1; std::fclose(fp); }
  const Cam c = Look(float3(F(4), F(5), F(6)), F(7), F(8), F(9), W, H);
  std::vector<Ball> B; size_t groves = 0; std::vector<Inst> NI;
  if (const char* gd = std::getenv("AZR_GROVE_BIN")) for (char k : std::string("ABCDE")) { FILE* fp = std::fopen((std::string(gd) + "/" + k + ".bin").c_str(), "rb"); if (!fp) break; int h[2]; GMesh g; if (std::fread(h, 4, 2, fp) == 2) { g.p.resize(h[0]); g.n.resize(h[0]); g.uv.resize(h[0]); g.t.resize(size_t(h[1]) * 3); std::fread(g.p.data(), 12, h[0], fp); std::fread(g.n.data(), 12, h[0], fp); std::fread(g.uv.data(), 8, h[0], fp); std::fread(g.t.data(), 4, g.t.size(), fp); GM.push_back(std::move(g)); } std::fclose(fp); }
  // 樹改用貼圖（AZR_CANOPY＝canopy_bake.py 的輸出，run.py 轉成 raw；AZR_CARDS＝再加樹的圖片）
  Texture2D CT[3], Cells, Cov; const char* cn = std::getenv("AZR_CANOPY_RAW"); bool can = cn != nullptr;
  for (int k = 0; k < 3 && can; k++) can = CT[k].Load((std::string(cn) + "/canopy" + "ANH"[k] + ".rgba").c_str(), 2048, 1024);
  const bool cards = can && std::getenv("AZR_CARDS"); std::vector<Texture2D> TC(5), TT(5); std::vector<CardI> CI; std::vector<CardPix> CQ;
  if (cards) for (int k = 0; k < 5; k++) { TC[k].Load((std::string(cn) + "/card_" + "ABCDE"[k] + ".rgba").c_str(), 2048, 2048); TT[k].Load((std::string(cn) + "/cardT_" + "ABCDE"[k] + ".rgba").c_str(), 2048, 2048); }
  std::vector<uint8_t> cells; int cellN = 0; float2 cellO; float cellStep = 0;
  if (mode != 2) {
#include "island_plant.h"
  }
  if (can) { std::vector<uint8_t> cv; const int cn2 = AzrCanopyMaps(cells, cellN, cv); Cells.Set(cells, cellN, cellN); Cov.Set(cv, cn2, cn2); }
  const float az = radians(F(10)), el = radians(F(11)); const float3 S(cos(az) * cos(el), sin(az) * cos(el), sin(el));
  std::vector<Pix> G, SM; Raster(c, m, B, G); Cam s = Look(float3(CX, CY, 0) + S * 40000, F(10) + 180, -F(11), 60, 12288, 12288); s.ortho = true; s.half = 17500; Raster(s, m, B, SM);
  std::vector<NearPix> NQ; std::vector<Pix> SN; Cam sn = Look(c.o + c.f * 500 + S * 6000, F(10) + 180, -F(11), 60, 12288, 12288); sn.ortho = true; sn.half = 900;
  if (!NI.empty()) { RasterNear(c, NI, G, &NQ); Raster(sn, m, B, SN); RasterNear(sn, NI, SN, nullptr); }
  if (!CI.empty()) { t_pass = 0; RasterCards(c, CI, TC.data(), TT.data(), G, CQ); std::printf("樹的圖片 %zu 張\n", CI.size()); }
  auto Shadow = [&](float3 p) { float r = 0;
    if (!SN.empty()) { float3 q; Proj(sn, p, q); if (q.x > 3 && q.y > 3 && q.x < sn.W - 4 && q.y < sn.H - 4) { for (int k = 0; k < 9; k++) r += SN[size_t(int(q.y) + k / 3 - 1) * sn.W + int(q.x) + k % 3 - 1].z > q.z - 0.5f ? 1 : 0; return r / 9; } }
    for (int k = 0; k < 9; k++) { float3 q; Proj(s, p, q); const int x = int(q.x) + k % 3 - 1, y = int(q.y) + k / 3 - 1; if (x < 0 || y < 0 || x >= s.W || y >= s.H) { r += 1; continue; } r += SM[size_t(y) * s.W + x].z > q.z - 7 ? 1 : 0; } return r / 9; };
  Texture2D MG, MB; const char* fs = std::getenv("AZR_FAST_DIR"); const bool fast = fs != nullptr;      // 少讀圖的版本：run.py 給兩張坡度圖的資料夾
  if (fast && (!MG.Load((std::string(fs) + "/slopeG.rgba").c_str(), 1024) || !MB.Load((std::string(fs) + "/slopeB.rgba").c_str(), 1024))) { std::printf("讀不到坡度圖\n"); return 1; }
  auto SURF = [&](const Texture2D& M, SamplerState s, float3 w, float3 n, float3 cam, float sk) { return fast ? AzrIsland_SurfaceFast(M, MG, MB, s, w, n, cam, sk, 1.f) : AzrIsland_Surface(M, s, w, n, cam, sk); };
  std::vector<uint8_t> O(size_t(W) * H * 3); SamplerState SS;
  Par(H, [&](int y) { for (int x = 0; x < W; x++) {
    const float3 v = normalize(c.f * c.k + c.r * (x + 0.5f - W * 0.5f) + c.u * (H * 0.5f - y - 0.5f)); const float zk = dot(v, c.f); const Pix& g = G[size_t(y) * W + x];
    float3 L; const float3 hz(0.42f, 0.56f, 0.74f), sky = lerp(hz * 1.05f, float3(0.09f, 0.20f, 0.45f), saturate(std::pow(std::max(v.z, 0.f), 0.5f) * 1.3f)); float d = 1e9f; const float ts = v.z < 0 ? -c.o.z / v.z : 1e9f; const bool land = g.id != -1 && g.z / zk < ts;
    if (land) {
      d = g.z / zk; float3 p = c.o + v * d, N, A, sub(0, 0, 0), Nb(0, 0, 0);
      if (g.id >= 0) {
        const int* t = &m.t[size_t(g.id) * 3]; const float3 a = m.p[t[0]], e1 = m.p[t[1]] - a, e2 = m.p[t[2]] - a; float3 fn(e1.y * e2.z - e1.z * e2.y, e1.z * e2.x - e1.x * e2.z, e1.x * e2.y - e1.y * e2.x); const float dn = dot(fn, fn) + 1e-12f;
        auto Hit = [&](float px, float py, float3& N0) { const float3 w = normalize(c.f * c.k + c.r * (px - W * 0.5f) + c.u * (H * 0.5f - py)); const float dd = dot(w, fn); const float tt = std::fabs(dd) < 0.03f * std::sqrt(dn) ? d : dot(a - c.o, fn) / dd; const float3 h = c.o + w * clamp(tt, d * 0.9f, d * 1.1f), q = h - a; const float3 c1(e1.y * q.z - e1.z * q.y, e1.z * q.x - e1.x * q.z, e1.x * q.y - e1.y * q.x), c2(q.y * e2.z - q.z * e2.y, q.z * e2.x - q.x * e2.z, q.x * e2.y - q.y * e2.x); const float w2 = saturate(dot(c1, fn) / dn), w1 = saturate(dot(c2, fn) / dn); N0 = normalize(m.n[t[0]] * std::max(0.f, 1 - w1 - w2) + m.n[t[1]] * w1 + m.n[t[2]] * w2); return h; };
        float3 n0, nx, ny; p = Hit(x + 0.5f, y + 0.5f, n0); const float3 px = Hit(x + 1.5f, y + 0.5f, nx), py = Hit(x + 0.5f, y + 1.5f, ny); t_dx = px - p; t_dy = py - p; t_dx *= 100.f; t_dy *= 100.f;
        const float sk = std::getenv("AZR_STEEP_OFF") ? 0.f : AzrIsland_SteepK(p * 100, c.o * 100); t_uv[0].clear(); t_uv[1].clear(); t_pass = 0; t_i = 0; SURF(Map, SS, px * 100, nx, c.o * 100, sk); t_pass = 1; t_i = 0; SURF(Map, SS, py * 100, ny, c.o * 100, sk); t_pass = 2; t_i = 0; Nb = n0; const AzrIslandOut o = SURF(Map, SS, p * 100, n0, c.o * 100, sk); A = o.Base; N = o.N;
#ifdef AZR_ISL_NEAR
        if (near) { const float4 D = AzrIsland_Near(NG, SS, NR, SS, p * 100, n0, c.o * 100, o.Rock); A = AzrIsland_NearBase(A, D); N = AzrIsland_NearN(N, D); }
#endif
        if (can) { AzrCanopyIn ci; ci.o = cellO; ci.step = cellStep; ci.n = float(cellN); AzrIslandOut q = o; q.Base = A; q.N = N; q = AzrCanopy_Apply(q, Cells, Cov, SS, CT[0], SS, CT[1], SS, CT[2], SS, ci, Map, SS, p * 100, n0, c.o * 100, S, 0.f, Trim); A = q.Base; N = q.N; }
        g_px++; g_taps += t_taps; t_taps = 0; g_loads += t_loads; t_loads = 0; g_hash += t_hash; t_hash = 0;
      } else if (g.id == CARD_ID) {
        const CardPix& q = CQ[size_t(y) * W + x]; N = q.n; A = AzrCard_Base(Map, SS, q, N, q.up, p * 100, c.o * 100, S); sub = A * AZR_CARD_TRANS * AzrCard_Thin(q, q.up, p * 100, c.o * 100, S);
      } else if (g.id == NEAR_ID) {
        const NearPix& q = NQ[size_t(y) * W + x]; N = q.n; A = AzrGrove_Far(AzrGrove_Base(p * 100, q.u, AzrGrove_Vis(q.v, p * 100, c.o * 100, S.z)), p * 100, c.o * 100, S.z); sub = A * float3(0.9f, 1.1f, 0.45f);
      } else {
        const Ball& b = B[size_t(-2 - g.id)]; N = normalize(p - b.c); const float n = AzrIsland_Noise(float2(b.c.x, b.c.y) / 90.0f); A = lerp(float3(0.022f, 0.040f, 0.011f), float3(0.058f, 0.078f, 0.020f), saturate(b.rnd * 0.7f + n * 0.5f - 0.1f)); A = lerp(A, float3(0.085f, 0.080f, 0.028f), 0.5f * smoothstep(0.86f, 1.0f, b.rnd)); const float vv = saturate(b.v * (0.75f + 0.35f * N.z)); A *= lerp(0.16f, 1.25f, vv * vv); A = AzrGrove_Far(A, p * 100, c.o * 100, S.z); sub = A * float3(0.9f, 1.1f, 0.45f);
      }
      if (mode == 3) { const float3 pc = p * 100, cc = c.o * 100; const float va = AzrIsland_Vapour(Map, SS, pc, cc, Trim) * AzrIsland_VapourK(S.z) * (g.id >= 0 ? 1.f : AzrIsland_VapourTree(S.z)); A = AzrIsland_VapourBase(A, va, S.z); if (g.id >= 0) N = AzrIsland_VapourN(N, pc, cc, va); }
      static const bool NoSh = std::getenv("AZR_NO_SHADOW") != nullptr; const float sh = NoSh ? 1.f : Shadow(p + N * 2), nl = saturate(dot(N, S)); static const float SunK = std::getenv("AZR_SUNK") ? float(std::atof(std::getenv("AZR_SUNK"))) : 1.f;      // 雲影裡：太陽剩幾成
      { const float fw = saturate(dot(v, S)); L = A * float3(5.4f, 4.7f, 3.8f) * nl * sh * SunK + (A + sub) * lerp(float3(0.10f, 0.12f, 0.15f), float3(0.20f, 0.29f, 0.44f), N.z * 0.5f + 0.5f) + sub * float3(5.4f, 4.7f, 3.8f) * sh * SunK * (0.55f * fw * fw * fw * saturate((0.5f - dot(N, S)) / 1.5f)); }      // 引擎：透光的顏色全算進天光；直射的透光只在看向太陽時 if (mode == 1) L = A * 3;
      static const float FK = std::getenv("AZR_FILL") ? float(std::atof(std::getenv("AZR_FILL"))) * smoothstep(12.f, 18.f, F(11)) : 0.f;      // AzrIsland_DayFill 的近似
      if (g.id < 0) Nb = N;      // 樹的補光拿葉子自己的法線（grove_look）
      if (FK > 0 && (g.id >= 0 || g.id == CARD_ID || g.id == NEAR_ID) && mode != 1) { const float3 am = lerp(float3(0.10f, 0.12f, 0.15f), float3(0.20f, 0.29f, 0.44f), N.z * 0.5f + 0.5f) + float3(0.02f, 0.046f, 0.07f) * (1 - N.z); const float gy = am.x * 0.2126f + am.y * 0.7152f + am.z * 0.0722f, rl = saturate(0.6f + 0.55f * dot(N, normalize(float3(Nb.x, Nb.y, Nb.z + 0.8f)))); L += A * lerp(am, float3(1.06f, 1.f, 0.86f) * gy, 0.55f) * (AZR_FILL_GAIN * FK * lerp(1.f, AZR_FILL_LIT, smoothstep(0.f, 0.35f, dot(Nb, S))) * rl * rl); }
    } else if (v.z < 0) { d = ts; const float3 p = c.o + v * d; const float bed = RockH(p.x, p.y); const float fr = std::pow(1 - std::max(-v.z, 0.f), 5.f); L = lerp(lerp(float3(0.004f, 0.045f, 0.13f), float3(0.02f, 0.26f, 0.27f), smoothstep(-26.f, -1.f, bed)), hz, 0.5f * fr); }
    else L = sky;
    if (d < 1e8f && mode != 1) L = lerp(hz, L, std::exp(-d / 110000));
    float q[3] = {L.x, L.y, L.z}; for (int k = 0; k < 3; k++) { const float e = q[k] * 0.95f; const float f = (e * (2.51f * e + 0.03f)) / (e * (2.43f * e + 0.59f) + 0.14f); O[(size_t(y) * W + x) * 3 + k] = uint8_t(std::pow(saturate(f), 1 / 2.2f) * 255 + 0.5f); }
  } });
  { double q[2][4] = {}; for (size_t i = 0; i < G.size(); i++) { const int k = G[i].id == CARD_ID ? 0 : G[i].id >= 0 && G[i].z < 1500 ? 1 : -1; if (k < 0) continue; for (int j = 0; j < 3; j++) q[k][j] += O[i * 3 + j]; q[k][3]++; }      // 樹的顏色要等於腳下地表的顏色
    std::printf("畫面平均色 樹 %.0f %.0f %.0f、1.5 km 內的地 %.0f %.0f %.0f\n", q[0][0] / std::max(q[0][3], 1.), q[0][1] / std::max(q[0][3], 1.), q[0][2] / std::max(q[0][3], 1.), q[1][0] / std::max(q[1][3], 1.), q[1][1] / std::max(q[1][3], 1.), q[1][2] / std::max(q[1][3], 1.)); }
  FILE* fo = std::fopen(argv[3], "wb"); std::fprintf(fo, "P6\n%d %d\n255\n", W, H); std::fwrite(O.data(), 1, O.size(), fo); std::fclose(fo); std::printf("樹叢 %zu、三角形 %zu、地面每像素平均取樣 %.1f 次、讀格子 %.1f 次、亂數 %.0f 次\n", groves, m.t.size() / 3, double(g_taps) / std::max(1L, long(g_px)), double(g_loads) / std::max(1L, long(g_px)), double(g_hash) / std::max(1L, long(g_px)));
  return 0;
}
