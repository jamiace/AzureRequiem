// 離線算光。同一片固定的雲，兩種算法：
//   ue   照 UE 5.9 體積雲的打光（視線步進、往太陽平方分布取樣、兩階多重散射）＋ AzrSunLight.ush 原文的天空光
//   pt   逐顆光子追蹤，當標準答案
// 編譯：g++ -std=c++17 -O3 -march=native -ffast-math -fopenmp -I../../../ue/Shaders render.cpp -o render
// 用法：render <雲>，由 light.py 啟動，一行一格
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>
struct float2 { float x, y; };
struct float3 { float x, y, z; float3() : x(0), y(0), z(0) {} float3(float a, float b, float c) : x(a), y(b), z(c) {} };
struct float4 { float x, y, z, w; };
static inline float3 operator+(float3 a, float3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline float3 operator-(float3 a, float3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline float3 operator*(float3 a, float3 b) { return {a.x * b.x, a.y * b.y, a.z * b.z}; }
static inline float3 operator*(float3 a, float b) { return {a.x * b, a.y * b, a.z * b}; }
static inline float3 operator/(float3 a, float b) { return a * (1.f / b); }
static inline float dot(float3 a, float3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline float3 norm(float3 a) { return a / std::sqrt(dot(a, a)); }
using std::exp; using std::max; using std::min;
static inline float max(float a, double b) { return std::max(a, (float)b); }
static float ESC = .884f;
#define AZR_SL_ESC ESC
#include "AzrSunLight.ush"
#ifdef AZR_VOL      // 固定立體雲：直接編譯遊戲用的 AzrCloudVol.ush、AzrCloudVolSun.ush。要用 clang++ 加 -DAZR_VOL -pthread，<雲> 改成放 S.u8、G0.u8、G1.u8、shape.u8 的資料夾
#include <atomic>
#include <string>
#include <thread>
namespace tx {
#include "../cloud_vol/tex.h"
}
#undef F2
#undef F3
#define F2(a, b) (float2{(float)(a), (float)(b)})
#define F3(a, b, c) (float3((float)(a), (float)(b), (float)(c)))
using tx::smoothstep; using tx::lerp; using tx::saturate; static inline float min(double a, double b) { return a < b ? a : b; } using std::log2;
static tx::Vol VS, VV, VG0, VG1, NS, NV, NG0, NG1; static tx::Noise SH;
static inline tx::float3 T3(float3 a) { return (tx::float3){a.x, a.y, a.z}; }
static inline float4 rgba(const tx::Vol& V, float3 u, float l) { return {V.at(T3(u), l, 0), V.at(T3(u), l, 1), V.at(T3(u), l, 2), V.at(T3(u), l, 3)}; }
static inline float4 noise4(float3 u, float l) { auto a = SH.at(T3(u), l); return {a.x, a.y, a.z, a.w}; }
#define AZR_CPP
static inline float3 WZ(float3 a) { a.z -= std::floor(a.z); return a; }      // 上下也頭尾相接，同遊戲的取樣方式：讀超過頂端會讀到最底下的雲
#define AZRV_S(u, l) VS.at(T3(WZ(u)), l, 0)
#define AZRV_V(u, l) F2(1, 1)
#define AZRV_D(u, l) VV.at(T3(WZ(u)), l, 2)
#define AZRV_N(u, l) noise4(u, l)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#define AZRS_G0(u, l) rgba(VG0, u, l)
#define AZRS_G1(u, l) rgba(VG1, u, l)
#define AZRS_ARGS int _
#include "AzrCloudVol.ush"
#define AZRH_T(uv, l) hi4(uv, l)
#define AZRH_N(u, l) noise4(u, l)
#define AZRH_T2(uv, l) hi4(uv, l, HI2)
#define AZRH_ARGS float HiKind
#define AZRH_PASS HiKind
using std::abs; using std::floor;
struct Hi { std::vector<std::vector<uint8_t>> m; void load(const std::string& p) { m.push_back(tx::rd<uint8_t>(p)); for (int s = 2048; s >= 16; s /= 2) { auto& a = m.back(); std::vector<uint8_t> b((size_t)s * s * 4); tx::par(s, [&](int y) { for (int x = 0; x < s; x++) for (int c = 0; c < 4; c++) { size_t o = ((size_t)y * 2 * s * 2 + x * 2) * 4 + c, w = (size_t)s * 8; b[((size_t)y * s + x) * 4 + c] = (a[o] + a[o + 4] + a[o + w] + a[o + w + 4] + 2) / 4; } }); m.push_back(std::move(b)); } }
	float4 bil(int l, float2 u) const { int s = 4096 >> l; auto* a = m[l].data(); float x = (u.x - floorf(u.x)) * s - .5f, y = (u.y - floorf(u.y)) * s - .5f; int X = (int)floorf(x), Y = (int)floorf(y); x -= X; y -= Y; int x0 = X & (s - 1), x1 = (X + 1) & (s - 1), y0 = Y & (s - 1), y1 = (Y + 1) & (s - 1); float o[4]; for (int c = 0; c < 4; c++) { auto g = [&](int j, int i) { return (float)a[((size_t)j * s + i) * 4 + c]; }; o[c] = ((g(y0, x0) * (1 - x) + g(y0, x1) * x) * (1 - y) + (g(y1, x0) * (1 - x) + g(y1, x1) * x) * y) / 255; } return {o[0], o[1], o[2], o[3]}; } } HI, HI2;
static inline float4 hi4(float2 u, float l, const Hi& HI = ::HI) { l = min(max(l, 0.f), HI.m.size() - 1.001f); int a = (int)l; float t = l - a; float4 p = HI.bil(a, u); if (t < .01f) return p; float4 q = HI.bil(a + 1, u); return {p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, p.z + (q.z - p.z) * t, p.w + (q.w - p.w) * t}; }
#include "AzrCloudVolHigh.ush"
#include "AzrCloudVolSun.ush"
#include "AzrWeather/Public/Core/AzrCloudDisturb.h"
static int DisN = 0; static azrw::CloudDisturb Dis[AZRD_MAX];      // 遊戲事件（核彈推開雲），見 setdis
static void setdis(const float* q) { DisN = 0; for (int k = 0; k < AZRD_MAX; k++, q += 5) if (q[3] > 0) if (azrw::NukeDisturb(q[0], q[1], q[2], 1100, q[3], Dis[DisN])) { if (q[4] > 0) Dis[DisN].b[2] *= -1; DisN++; } auto f = [](int k, const float* v) { return k < DisN ? float4{v[0], v[1], v[2], v[3]} : float4{0, 0, 0, 0}; }; { float z, c[3], at[2] = {}, best = 0; AzrDis_SetFire(float3(), float3()); for (int k = 0; k < AZRD_MAX; k++) { const float* p = q - 5 * AZRD_MAX + 5 * k; if (p[3] > 0 && azrw::NukeFire(p[2], p[3], z, c) && c[0] > best) { best = c[0]; AzrDis_SetFire(float3(p[0], p[1], z), float3(c[0], c[1], c[2])); } } }
	AzrDis_Set(f(0, Dis[0].a), f(0, Dis[0].b), f(1, Dis[1].a), f(1, Dis[1].b)); }      // q：每顆 5 個數＝東、北、高（m）、引爆後幾秒、往外推幾成；算圖的執行緒還沒開始時呼叫
typedef unsigned uint;      // Windows 沒有這個名字
#include "AzrSunScatter.ush"
#endif

const int N = 1024, NZ = 160, B = 8; const float DX = 31.25f, PI = 3.14159265f, R = 6360000.f;
std::vector<uint8_t> F, M, C; std::vector<float> Nz;      // 雲、8³ 一塊的最大值、4³ 平均（天空光用的粗雲）
static inline int wr(int a, int n) { a %= n; return a < 0 ? a + n : a; }
static inline float cell(const std::vector<uint8_t>& V, int n, int nz, float dx, float3 p)
{
	float x = p.x / dx - .5f, y = p.y / dx - .5f, z = p.z / dx - .5f; int i = (int)floorf(x), j = (int)floorf(y), k = (int)floorf(z); x -= i; y -= j; z -= k;
	if (k < -1 || k >= nz) return 0; int i0 = wr(i, n), i1 = wr(i + 1, n), j0 = wr(j, n), j1 = wr(j + 1, n); float v[2] = {0, 0};
	for (int c = 0; c < 2; c++) { int kk = k + c; if (kk < 0 || kk >= nz) continue; const uint8_t* q = &V[(size_t)kk * n * n]; v[c] = (q[j0 * n + i0] * (1 - x) + q[j0 * n + i1] * x) * (1 - y) + (q[j1 * n + i0] * (1 - x) + q[j1 * n + i1] * x) * y; }
	return (v[0] * (1 - z) + v[1] * z) / 255.f;
}
static inline float noise(float3 p, float s) { const int n = 64; float x = p.x * s, y = p.y * s, z = p.z * s; int i = (int)floorf(x), j = (int)floorf(y), k = (int)floorf(z); x -= i; y -= j; z -= k; float r = 0; for (int c = 0; c < 8; c++) r += Nz[(((k + (c >> 2)) & 63) * n + ((j + (c >> 1 & 1)) & 63)) * n + ((i + (c & 1)) & 63)] * ((c & 1) ? x : 1 - x) * ((c & 2) ? y : 1 - y) * ((c & 4) ? z : 1 - z); return r; }
float EXT = .05f, EROD = .55f;
static inline float bmax(float3 p) { int k = (int)floorf(p.z / (DX * B)); if (k < 0 || k >= NZ / B) return 0; int n = N / B; return M[((size_t)k * n + wr((int)floorf(p.y / (DX * B)), n)) * n + wr((int)floorf(p.x / (DX * B)), n)] / 255.f; }
static inline float ext(float3 p)      // 世界座標 → 消光（1/m）；雲形的介面就這一個
{
	float v = cell(F, N, NZ, DX, p); if (v <= .01f) return 0; if (v < .995f || true) { float n = .55f * noise(p, 1 / 38.f) + .30f * noise(p, 1 / 15.f) + .15f * noise(p, 1 / 6.f), e = EROD * (1 - v * v * .8f); v = (v - e * n) / (1 - e * .75f); }
	return v <= 0 ? 0 : v >= 1 ? EXT : v * EXT;
}
static inline float3 bend(float3 p) { p.z += (p.x * p.x + p.y * p.y) / (2 * R); return p; }      // 地球彎：高度照離原點（鏡頭附近）的距離補
static inline float exts(float3 p) { return ext(bend(p)); }

float J[4096]; float3 sun, moon; float TL[64 * 128 * 3];
// 0–2 鏡頭、3–5 太陽方向、6 寬、7 高、8–16 鏡頭三軸（右、上、前，已含視野）、17 最遠 km、18–20 C O E、21–23 g1 g2 混合、24 亮度倍率、25 往太陽最遠 km、26 取樣數、27 步長 m、28–45 六向天空、46 消光、47 侵蝕、48 太陽照度、49–51 第二盞光方向、52 第二盞照度、53 天空倍率；100 起：透射表 [高度 64][太陽仰角 128][3]
static float3 light(float3 p, float3 s, float E)      // 逐點大氣透射：高度、當地太陽仰角（地球是彎的，遠處的太陽角度不同）
{
	if (E <= 0) return {}; float h = max(0.f, p.z + (p.x * p.x + p.y * p.y) / (2 * R)); float3 up = norm(float3(p.x, p.y, R + p.z)); float mu = dot(up, s);
	float a = min(sqrtf(h / 16000.f), 1.f) * 63, b = min(max((mu < 0 ? -1 : 1) * sqrtf(fabsf(mu)) * .5f + .5f, 0.f), 1.f) * 127; int i = min((int)a, 62), j = min((int)b, 126); a -= i; b -= j; float o[3];
	for (int c = 0; c < 3; c++) { auto g = [&](int y, int x) { return TL[(y * 128 + x) * 3 + c]; }; o[c] = ((g(i, j) * (1 - b) + g(i, j + 1) * b) * (1 - a) + (g(i + 1, j) * (1 - b) + g(i + 1, j + 1) * b) * a) * E; }
	return {o[0], o[1], o[2]};
}
static float3 tint(float3 l, int k) { return k ? l * float3(J[56], J[57], J[58]) : l; }
static inline float hg(float g, float c) { float d = 1 + g * g - 2 * g * c; return (1 - g * g) / (4 * PI * d * sqrtf(d)); }
static float shade(float3 p, float3 s, float D, int n) { float od = 0; for (int i = 0; i < n; i++) { float a = float(i) / n, b = float(i + 1) / n, t0 = a * a * D, t1 = b * b * D; od += exts(p + s * ((t0 + t1) * .5f)) * (t1 - t0); if (od > 400) break; } return od; }
// 天空光用的六向光學厚度：讀粗的雲（125 m 一格），每方向 4 點；雲裡雲外同一套
static void six(float3 p, float4& a, float2& b, const float3* ax) { float o[6]; const float t[5] = {0, 160, 480, 1200, 2800}; for (int k = 0; k < 6; k++) { o[k] = 0; for (int i = 0; i < 4; i++) { float3 q = bend(p + ax[k] * ((t[i] + t[i + 1]) * .5f)); o[k] += cell(C, N / 4, NZ / 4, DX * 4, q) * EXT * (t[i + 1] - t[i]); } } a = {o[0], o[1], o[2], o[3]}; b = {o[4], o[5]}; }

#ifdef AZR_VOL
// 引擎的步數是整數：每條視線實際每步＝路長 ÷ 無條件捨去的步數，比 StepM 長一點點，而且每條視線不同（J[66]＝1 時照做）
static float engstep(float3 c, float3 d, float ztop, float dt) { const float R = 6360000.f, b = (R + c.z) * d.z, q = (R + ztop) * (R + ztop) - (R + c.z) * (R + c.z); float D = min(-b + sqrtf(b * b + q), J[17] * 1000); return D / (max(floorf(D / dt), 1.f) * dt); }
static inline float3 wpos(float3 p) { p.z += (p.x * p.x + p.y * p.y) / 12720000.f; p.x += J[59]; p.y += J[60]; return p; }
static inline float vext(float3 m, float pix) { float s = AzrVol_Dist(m, pix, 0); if (s < -90 - pix) return 0; if (AzrVol_Mix(m)) return AzrVol_ExtMix(m, pix, pix, 0).x; float2 f = AzrVol_FineP(m, s, pix, 0); return AzrVol_Ext(f.x, pix, m.z, AzrVol_Den(m, pix, 0), f.y); }
static float vshade(float3 p, float3 s, float D, int n, float pix)
{
	float od = 0;
	for (int i = 0; i < n; i++)
	{
		float a = float(i) / n, b = float(i + 1) / n, t0 = a * a * D, t1 = b * b * D, h = (t0 + t1) * .5f; float3 m = wpos(p + s * h); if (m.z > AZRV_Z0 + AZRV_H && s.z >= 0) break;
		od += (J[63] > 0 ? vext(m, max(pix, h * .35f)) : AzrVol_LightExt(m + AzrVol_Cone(s, h, D), s, t1 - t0, max(pix, min(h * .03f, AZRV_VOX)), 0)) * (t1 - t0); if (od > 400) break;      // J[63]＝1：f693d83 以前 Unreal 的讀法（越遠越糊，太陽低時多出假霧），只拿來比
	}
	return od;
}
#endif
struct Rng { uint64_t s; float f() { s ^= s >> 12; s ^= s << 25; s ^= s >> 27; return (uint32_t)((s * 2685821657736338717ull) >> 32) * 2.3283064e-10f; } };
// 下一個碰撞點（逐塊最大值的 Woodcock 追蹤）；沒有碰到回 false。trans＝true 時只問有沒有被擋
static bool hit(float3& p, float3 d, float tmax, Rng& g)
{
#ifdef AZR_VOL      // 固定立體雲：空的地方照離雲面的距離跳，靠近雲才逐點丟骰子
	static const bool Mid = getenv("AZR_PTMID") != nullptr;      // 只追中層雲（低雲、高空薄雲當沒有）：核對 AzrVolSun_High 用
	if (Mid)
	{
		const float K = J[64], lo = AzrHi_Lo(K), hi = AzrHi_Hi(K), XM = .03f; float3 o = p; float t = 0;
		while (t < tmax)
		{
			float3 m = wpos(o + d * t); const float vz = d.z + t / 6360000.f; if (m.z < 0 || (m.z > hi && vz >= 0)) return false;
			if (m.z > hi + 1) { t += max((m.z - hi) / max(-vz, 2e-3f) * .5f, 5.f); continue; } if (m.z < lo - 1) { t += max((vz > 0 ? lo - m.z : m.z) / max(fabsf(vz), 2e-3f) * .5f, 5.f); continue; }
			t -= logf(max(g.f(), 1e-9f)) / XM; if (t >= tmax) return false; float3 r = o + d * t; if (g.f() * XM < AzrHi_MidExt(wpos(r), 40.f, 0.f, K)) { p = r; return true; }
		}
		return false;
	}
	float3 o0 = p; float t0 = 0; const float PX = J[61] > 0 ? J[61] : 10.f, XM = AZRV_EXT * 1.95f;      // J[61]：光子看到的細節（一個像素幾公尺）；1.95＝AzrVol_Ext 最濃的倍率
	while (t0 < tmax)
	{
		float3 m = wpos(o0 + d * t0); if (m.z < 0 || (m.z > AZRV_Z0 + AZRV_H && d.z >= 0)) return false;
		if (m.z > AZRV_Z0 + AZRV_H + 1) { t0 += max((m.z - AZRV_Z0 - AZRV_H) / max(-d.z, 1e-3f) * .5f, 5.f); continue; }
		float s = AzrVol_Dist(m, 10, 0); if (s < -90) { t0 += (-s - 60) * .8f; continue; }
		t0 -= logf(max(g.f(), 1e-9f)) / XM; if (t0 >= tmax) return false; float3 r = o0 + d * t0; if (g.f() * XM < vext(wpos(r), PX)) { p = r; return true; }
	}
	return false;
#endif
	float t = 0; const float S = DX * B; float3 o = p;
	while (t < tmax)
	{
		float3 q = bend(o + d * t); if (d.z >= 0 && q.z > NZ * DX) return false; if (q.z < 0) return false;
		if (q.z > NZ * DX) { t += max((q.z - NZ * DX) / max(-d.z, 1e-3f) * .5f, 30.f); continue; }
		float dz = d.z + (o.x * d.x + o.y * d.y + t) / R, st = 1e9; auto ed = [&](float x, float v) { float f = x / S; f -= floorf(f); if (v > 1e-6f) st = min(st, (1 - f) * S / v); else if (v < -1e-6f) st = min(st, f * S / -v); }; ed(q.x, d.x); ed(q.y, d.y); ed(q.z, dz); st += .05f;
		float m = bmax(q) > 0 ? EXT : 0; if (m <= 0) { t += st; continue; }
		float te = t + st; for (;;) { t -= logf(max(g.f(), 1e-9f)) / m; if (t >= te) { t = te; break; } if (t >= tmax) return false; float3 r = o + d * t; if (g.f() * m < exts(r)) { p = r; return true; } }
	}
	return false;
}
static float PG[3] = {.88f, -.25f, .94f};      // 標準答案用的雲滴相位：兩個 HG，平均前向 0.81
static inline float ph(float c) { return PG[2] * hg(PG[0], c) + (1 - PG[2]) * hg(PG[1], c); }
static float3 turn(float3 d, Rng& r) { float g = r.f() < PG[2] ? PG[0] : PG[1], u = r.f(), q = (1 - g * g) / (1 - g + 2 * g * u), c = (1 + g * g - q * q) / (2 * g), s = sqrtf(max(0.f, 1 - c * c)), f = 2 * PI * r.f(); float3 a = fabsf(d.z) < .9f ? norm(float3(-d.y, d.x, 0)) : norm(float3(0, -d.z, d.y)), b(d.y * a.z - d.z * a.y, d.z * a.x - d.x * a.z, d.x * a.y - d.y * a.x); return norm(d * c + a * (s * cosf(f)) + b * (s * sinf(f))); }

#ifdef AZR_VOL
// ---------------------------------------------------------------- 陽光在雲裡散開之後的樣子，先算好存成立體圖（VolSun）
// 每一格（512×512×32，範圍同 VolS）存：fi＝散射兩次以上的光有多亮（以曬進來的陽光＝1）、dx dy dz＝這些光平均往哪走（除以 fi）。
// 一顆一顆光子算：在雲裡隨機挑一點，看得到太陽才出發，之後每撞一次就記在那一格。和鏡頭無關。光線照地球的弧度走。被地平線擋住幾成不算在裡面，遊戲裡逐點乘（AzrVolSun_Limb）
static tx::Vol SunV[2]; static float SunMix = 0; static std::string SunVName, SunVFile[2];
static inline float4 sunv(float3 u) { float4 a = rgba(SunV[0], u, 0), b = rgba(SunV[1], u, 0); a.x += (b.x - a.x) * SunMix; a.y += (b.y - a.y) * SunMix; a.z += (b.z - a.z) * SunMix; a.w += (b.w - a.w) * SunMix; return a; }
static float3 bakepos(float3 u) { float a = (u.x - .5f - 2) * AZRV_L, b = (u.y - .8f) * AZRV_L; return float3(a * -.907044f + b * .421036f + 30000, a * .421036f + b * .907044f + 14000, u.z * AZRV_H + AZRV_Z0); }      // AzrVol_Uvw 反過來；往東移兩格，離開雲區西緣
static bool bakehit(float3& o, float3 d, float tmax, float PX, Rng& g)      // 世界座標；z 照地球的弧度抬高
{
	const float XM = AZRV_EXT * 1.95f, c = (1 - d.z * d.z) / 12720000.f; float t = 0;
	while (t < tmax)
	{
		float3 m = o + d * t; m.z += c * t * t; float vz = d.z + 2 * c * t; if (m.z < 0) return false; if (m.z > AZRV_Z0 + AZRV_H && vz >= 0) return false; if (m.z < AZRV_Z0 && vz <= 0 && c < 1e-9f) return false;
		if (m.z > AZRV_Z0 + AZRV_H + 1) { t += max((m.z - AZRV_Z0 - AZRV_H) / max(-vz, 2e-3f) * .5f, 5.f); continue; } if (m.z < AZRV_Z0 - 1) { t += max((vz > 0 ? AZRV_Z0 - m.z : m.z) / max(fabsf(vz), 2e-3f) * .5f, 5.f); continue; }
		float s = AzrVol_Dist(m, PX, 0); if (s < -90) { t += (-s - 60) * .8f; continue; }
		t -= logf(max(g.f(), 1e-9f)) / XM; if (t >= tmax) return false; float3 r = o + d * t; r.z += c * t * t; if (g.f() * XM < vext(r, PX)) { o = r; return true; }
	}
	return false;
}
// 每一格的平均消光，只和雲有關，存成 <雲>/E.f32 重複用
static std::vector<float> meanext(const std::string& vol)
{
	const int A = 512, Z = 32; const float PX = 25; const size_t N = (size_t)A * A * Z; FILE* f; std::vector<float> E(N, 0); std::string en = vol + "/E.f32"; if ((f = fopen(en.c_str(), "rb"))) { if (fread(E.data(), 4, N, f) != N) exit(1); fclose(f); }
	else { tx::par(A, [&](int y) { Rng g{(uint64_t)(y + 1) * 0x9E3779B97F4A7C15ull}; for (int i = 0; i < 8; i++) g.f(); for (int z = 0; z < Z; z++) for (int x = 0; x < A; x++) { float s = 0; for (int k = 0; k < 24; k++) s += vext(bakepos(float3((x + g.f()) / A, (y + g.f()) / A, (z + (k + g.f()) / 24) / Z)), PX); E[((size_t)z * A + y) * A + x] = s / 24; } }); f = fopen(en.c_str(), "wb"); fwrite(E.data(), 4, N, f); fclose(f); }
	return E;
}
static float3 nearev(float3 u) { if (!AzrDisN) return u; const float3 c = AzrVol_Uvw0(float3(AzrDisA[0].x, AzrDisA[0].y, 700)); return float3(u.x + 2 + roundf(c.x - u.x), u.y + roundf(c.y - u.y), u.z); }      // 貼圖會重複：取離爆心最近的那一圈
// 遊戲事件推開雲之後，只重算碰到的格子（位置取離爆心最近的那一圈）
static void redo(std::vector<float>& E)
{
	const int A = 512, Z = 32; const float PX = 25; tx::par(A, [&](int y) { Rng g{(uint64_t)(y + 1) * 0x9E3779B97F4A7C15ull}; for (int i = 0; i < 8; i++) g.f(); for (int x = 0; x < A; x++) { float3 o = bakepos(nearev(float3((x + .5f) / A, (y + .5f) / A, 0))); bool in = AzrVolT > 0; for (int k = 0; k < AzrDisN; k++) { float dx = o.x - AzrDisA[k].x, dy = o.y - AzrDisA[k].y; in |= dx * dx + dy * dy < (AzrDisA[k].w + 200) * (AzrDisA[k].w + 200); } if (!in) continue;
		for (int z = 0; z < Z; z++) { float s = 0; for (int k = 0; k < 24; k++) s += vext(bakepos(nearev(float3((x + g.f()) / A, (y + g.f()) / A, (z + (k + g.f()) / 24) / Z))), PX); E[((size_t)z * A + y) * A + x] = s / 24; } } });
}
// 每格現算的那一份（AzrSunScatter.ush，和遊戲同一份式子），存法和 bake 一樣。n＝從零開始跑幾輪；遊戲裡接著上一格算，不用每次跑這麼多
static void solve(const char* job, const char* out, int n, const std::string& vol)
{
	float q[16] = {}; FILE* f = fopen(job, "rb"); if (fread(q, 4, 15, f) < 3) exit(1); fclose(f); const float3 L(q[0], q[1], q[2]), CS(87100.f / 512, 87100.f / 512, 144.f); const int A = 512, Z = 32; const size_t N = (size_t)A * A * Z; AzrDisN = 0; AzrVolT = 0; std::vector<float> E = meanext(vol), X(N, 0); std::vector<float2> C(N); setdis(q + 4); AzrVolT = q[14]; if (AzrDisN || AzrVolT > 0) redo(E);
	auto id = [&](int x, int y, int z) { return ((size_t)z * A + (y & (A - 1))) * A + (x & (A - 1)); };
	const float3 u(L.x * -0.907044f + L.y * 0.421036f, L.x * 0.421036f + L.y * 0.907044f, L.z);      // 貼圖軸
	tx::par(A, [&](int y) { for (int z = 0; z < Z; z++) for (int x = 0; x < A; x++) {      // 往太陽累積，一步 60 m
		float od = 0; const float st = 60; for (float t = st / 2; ; t += st) { const float a = x + u.x * t / CS.x, b = y + u.y * t / CS.y, c = z + u.z * t / CS.z; if (c >= Z - 1 || c < 0 || t > 90000 || od > 60) break; const int X0 = (int)floorf(a), Y0 = (int)floorf(b), Z0 = (int)c; const float fx = a - X0, fy = b - Y0, fz = c - Z0; float e = 0;
			for (int k = 0; k < 8; k++) e += E[id(X0 + (k & 1), Y0 + (k >> 1 & 1), Z0 + (k >> 2))] * (k & 1 ? fx : 1 - fx) * (k & 2 ? fy : 1 - fy) * (k & 4 ? fz : 1 - fz); od += e * st; }
		C[id(x, y, z)] = {E[id(x, y, z)], od}; } });
	auto up = [&](int z) { return min(z + 1, Z - 1); }; auto dn = [&](int z) { return std::max(z - 1, 0); };
	for (int it = 0; it < n * 2; it++) tx::par(A / 2, [&](int h) { for (int y = h * 2; y < h * 2 + 2; y++) for (int z = 0; z < Z; z++) for (int x = (y + z + it) & 1; x < A; x += 2) { const size_t i = id(x, y, z), a = id(x - 1, y, z), b = id(x + 1, y, z), c = id(x, y - 1, z), d = id(x, y + 1, z), e = id(x, y, dn(z)), g = id(x, y, up(z)); X[i] = AzrScat_Relax(C[i], X[i], z, E[a], E[b], E[c], E[d], E[e], E[g], X[a], X[b], X[c], X[d], X[e], X[g]); } });
	std::vector<uint8_t> U(N * 4); tx::par(A, [&](int y) { for (int z = 0; z < Z; z++) for (int x = 0; x < A; x++) { const size_t i = id(x, y, z); const float4 o = AzrScat_Pack(C[i], X[i], F3((X[id(x + 1, y, z)] - X[id(x - 1, y, z)]) / (2 * CS.x), (X[id(x, y + 1, z)] - X[id(x, y - 1, z)]) / (2 * CS.y), (X[id(x, y, up(z))] - X[id(x, y, dn(z))]) / (CS.z * (up(z) - dn(z)))), L);
		const float v[4] = {o.x, o.y, o.z, o.w}; for (int k = 0; k < 4; k++) U[i * 4 + k] = (uint8_t)(saturate(v[k]) * 255 + .5f); } });
	f = fopen(out, "wb"); fwrite(U.data(), 1, U.size(), f); fclose(f);
}
// 工作檔＝太陽的方向（3 個 float）；n＝每格平均出發幾次。
static void bake(const char* job, const char* out, int n, const std::string& vol)
{
	float q[16] = {}; FILE* f = fopen(job, "rb"); if (fread(q, 4, 15, f) < 3) exit(1); fclose(f); const float3 sd(q[0], q[1], q[2]); const int A = 512, Z = 32, NT = std::thread::hardware_concurrency(); const float PX = 25; const size_t N = (size_t)A * A * Z; AzrVolK = 1e-3f;
	AzrDisN = 0; AzrVolT = 0; std::vector<float> E = meanext(vol); setdis(q + 4); AzrVolT = q[14]; if (AzrDisN || AzrVolT > 0) redo(E);
	std::vector<std::vector<float>> T(NT, std::vector<float>(N * 4, 0)); std::atomic<int> job_{0}; std::atomic<long long> hits{0}; std::vector<std::thread> th;
	for (int c = 0; c < NT; c++) th.emplace_back([&, c] { auto& t = T[c]; long long h = 0; for (int y; (y = job_++) < A;) { Rng g{(uint64_t)(y + 77) * 0xD1342543DE82EF95ull}; for (int i = 0; i < 8; i++) g.f(); for (int z = 0; z < Z; z++) for (int x = 0; x < A; x++) if (E[((size_t)z * A + y) * A + x] > 1e-5f) for (int k = 0; k < n; k++)
	{
		float3 p = bakepos(nearev(float3((x + g.f()) / A, (y + g.f()) / A, (z + g.f()) / Z))); float w = vext(p, PX) / n; if (w <= 0) continue; float3 v = p; if (bakehit(v, sd, 400000.f, PX, g)) continue;
		float3 d = turn(sd * -1.f, g); for (int b = 0; b < 4000; b++) { if (!bakehit(p, d, 60000.f, PX, g)) break; float3 u = AzrVol_Uvw0(F3(p.x, p.y, p.z)); int X = (int)floorf(u.x * A) & (A - 1), Y = (int)floorf(u.y * A) & (A - 1), K = std::min(std::max((int)(u.z * Z), 0), Z - 1); float* o = &t[(((size_t)K * A + Y) * A + X) * 4]; o[0] += w; o[1] += w * d.x; o[2] += w * d.y; o[3] += w * d.z; h++; d = turn(d, g); }
	} } hits += h; }); for (auto& t : th) t.join();
	for (int c = 1; c < NT; c++) for (size_t i = 0; i < N * 4; i++) T[0][i] += T[c][i]; auto& R = T[0];
	// 沒有雲的格子用旁邊的補（遊戲讀的時候會內插到），同時抹掉雜點：分子、分母各自模糊再相除，不會把雲外的 0 混進來
	std::vector<float> O(N * 4, 0), D(N); for (size_t i = 0; i < N; i++) D[i] = E[i]; auto blur = [&](std::vector<float>& a, int ch) { std::vector<float> b(a.size()); for (int ax = 0; ax < 3; ax++) { tx::par(Z, [&](int z) { for (int y = 0; y < A; y++) for (int x = 0; x < A; x++) for (int c = 0; c < ch; c++) { auto g = [&](int k) { int X = x, Y = y, K = z; if (ax == 0) X = (x + k) & (A - 1); else if (ax == 1) Y = (y + k) & (A - 1); else K = std::min(std::max(z + k, 0), Z - 1); return a[(((size_t)K * A + Y) * A + X) * ch + c]; }; b[(((size_t)z * A + y) * A + x) * ch + c] = g(0) * .5f + (g(-1) + g(1)) * .25f; } }); a.swap(b); } };
	std::vector<uint8_t> done(N, 0); for (int it = 0; it < 7; it++) { blur(R, 4); blur(D, 1); for (size_t i = 0; i < N; i++) if (!done[i] && D[i] > (it ? 2e-4f : 1e-3f)) { done[i] = 1; for (int c = 0; c < 4; c++) O[i * 4 + c] = R[i * 4 + c] / D[i]; } }
	for (size_t i = 0; i < N; i++) { float v = max(O[i * 4], 1e-6f); for (int c = 1; c < 4; c++) O[i * 4 + c] = O[i * 4] > 0 ? O[i * 4 + c] / v : 0; } std::vector<uint8_t> U8(N * 4); auto q8 = [](float v) { return (uint8_t)min(max(v * 255 + .5f, 0.f), 255.f); }; for (size_t i = 0; i < N * 4; i++) U8[i] = i % 4 < 3 ? q8(O[i + 1] * .5f + .5f) : q8(sqrtf(O[i - 3] / AZRS_SUN_MAX)); f = fopen(out, "wb"); fwrite(U8.data(), 1, U8.size(), f); fclose(f); fprintf(stderr, "撞擊 %.0f 百萬\n", hits / 1e6);
}
#endif

static std::atomic<long long> GLit{0};      // 真的要算光的步數總和。設 AZR_COUNT 就印出來：同一個畫面比舊版多太多，Unreal 會一格畫太久，顯示卡會重置（金光 82.7 秒）
// 光子飛出雲之後看到的天空：AZR_SKYMAP 指到檔案時查整張天空圖（方位 72 格、仰角 64 格，越靠地平線越密，見 light.py 的 skymap），沒有就用六個方向的平均
static std::vector<float> SkyM;
static float3 skym(float3 d)
{
	const float a = atan2f(d.x, d.y) / 6.2831853f * 72 - .5f, e = asinf(min(max(d.z, -1.f), 1.f)) / 1.5707963f, r = 32 + (e < 0 ? -1 : 1) * sqrtf(fabsf(e)) * 32 - .5f; const int i = (int)floorf(a), k = min(max((int)floorf(r), 0), 62); const float u = a - i, v = min(max(r - k, 0.f), 1.f);
	const auto g = [&](int x, int y) { const float* q = &SkyM[(y * 72 + (x % 72 + 72) % 72) * 3]; return float3(q[0], q[1], q[2]); }; return (g(i, k) * (1 - u) + g(i + 1, k) * u) * (1 - v) + (g(i, k + 1) * (1 - u) + g(i + 1, k + 1) * u) * v;
}

static void frame(const char* job, const char* out, bool pt, int spp)
{
	SkyM.clear(); if (const char* sm = getenv("AZR_SKYMAP")) if (FILE* q = pt ? fopen(sm, "rb") : nullptr) { SkyM.resize(72 * 64 * 3); if (fread(SkyM.data(), 4, SkyM.size(), q) != SkyM.size()) SkyM.clear(); fclose(q); }
	FILE* f = fopen(job, "rb"); size_t got = fread(J, 4, 152, f); got += fread(TL, 4, 64 * 128 * 3, f); fclose(f);
#ifdef AZR_VOL
	setdis(J + 100); AzrVolT = J[113]; VS.w = VV.w = VG0.w = VG1.w = J[111];      // J[100～109]：遊戲事件；J[110]＝1：陽光那份是照被推開的雲現算的，不用換座標；J[112]＝1：不算核爆火光；J[70]：畫面裡有飛機；J[113]：雲隨時間變形過了幾秒；J[111]：兩份雲之間內插（tools/ue/cloud_evo）
#endif
	ESC = J[54]; EXT = J[46]; EROD = J[47]; sun = {J[3], J[4], J[5]}; moon = {J[49], J[50], J[51]}; int W = J[6], H = J[7]; float3 cam(J[0], J[1], J[2]);
	AzrSkySix S; float3* sp[6] = {&S.Up, &S.Down, &S.Sun, &S.Anti, &S.Left, &S.Right}; for (int k = 0; k < 6; k++) *sp[k] = float3(J[28 + k * 3], J[29 + k * 3], J[30 + k * 3]) * J[53];
	float3 hs = norm(float3(sun.x, sun.y, 0)), hl(-hs.y, hs.x, 0), ax[6] = {float3(0, 0, 1), float3(0, 0, -1), hs, hs * -1.f, hl, hl * -1.f}; std::vector<float> O((size_t)W * H * 8);
	{ float3 l = J[48] > 0 ? sun : moon, A[6]; for (int k = 0; k < 6; k++) A[k] = ax[k];
#ifdef AZR_VOL
	A[2] = float3(-.907044f, .421036f, 0); A[3] = A[2] * -1.f; A[5] = float3(.421036f, .907044f, 0); A[4] = A[5] * -1.f;
#endif
	float w[6]; for (int k = 0; k < 6; k++) { w[k] = max(-dot(l, A[k]), 0.f); w[k] *= w[k]; } S.AwayA = {w[0], w[1], w[2], w[3]}; S.AwayB = {w[4], w[5]}; }
#ifdef AZR_VOL
	for (int k = 0; k < 9; k++) AzrBand[k] = float3(J[71 + k * 3], J[72 + k * 3], J[73 + k * 3]) * J[53]; AzrBandK = J[98]; for (int k = 0; k < 6; k++) { const float3 v = float3(J[128 + k * 3], J[129 + k * 3], J[130 + k * 3]) * J[53]; AzrLid[k] = {v.x, v.y, v.z, J[146]}; if (pt && k != 1) *sp[k] = *sp[k] + v; } AzrIsle = {J[147], J[148], J[149], 0};
#endif
	const int OCT = 2;      // 原光＋一階多重散射，同 build_cloud_vol_sun.py 的 octave_count 1
	const float sg[3] = {1, J[19], J[19] * J[19] * J[19]}, sc[3] = {1, J[18], J[18] * J[18] * J[18]}, se[3] = {1, J[20], J[20] * J[20] * J[20]};
	auto row = [&](int y) { for (int x = 0; x < W; x++)
	{
		Rng g{(uint64_t)(y * W + x + 1) * 0x9E3779B97F4A7C15ull}; for (int i = 0; i < 8; i++) g.f(); float* o = &O[((size_t)y * W + x) * 8];
		auto ray = [&](float jx, float jy) { float a = (x + jx) / W * 2 - 1, b = 1 - (y + jy) / H * 2; return norm(float3(J[8], J[9], J[10]) * a + float3(J[11], J[12], J[13]) * b + float3(J[14], J[15], J[16])); };
		if (pt)
		{
			float3 Ls, Le; float al = 0, dm = 0;
			for (int s = 0; s < spp; s++)
			{
				float3 d = ray(g.f(), g.f()), p = cam; bool first = true;
				for (int b = 0; b < 3000; b++)
				{
					if (!hit(p, d, first ? J[17] * 1000 : 60000.f, g)) { if (!first && !SkyM.empty()) Le = Le + skym(d); else if (!first) { float3 q = d * d; Le = Le + *sp[d.z > 0 ? 0 : 1] * q.z + *sp[dot(d, hs) > 0 ? 2 : 3] * (dot(d, hs) * dot(d, hs)) + *sp[dot(d, hl) > 0 ? 4 : 5] * (dot(d, hl) * dot(d, hl)); } break; }
					if (first) { al += 1; dm += sqrtf(dot(p - cam, p - cam)); } first = false;
					for (int k = 0; k < 2; k++) { float3 u = k ? moon : sun; float E = k ? J[52] : J[48]; if (E <= 0) continue; float3 l = tint(light(p, u, E), k); if (l.x + l.y + l.z <= 0) continue; float3 q = p; if (!hit(q, u, 60000.f, g)) Ls = Ls + l * ph(dot(d, u)); }
					d = turn(d, g);
				}
			}
			Ls = Ls / spp; Le = Le / spp; o[0] = Ls.x; o[1] = Ls.y; o[2] = Ls.z; o[3] = 1 - al / spp; o[4] = Le.x; o[5] = Le.y; o[6] = Le.z; o[7] = al > 0 ? dm / al : 0; continue;
		}
		float3 d = ray(.5f, .5f), Ls, Le; float T = 1, t = 5 + g.f() * J[27], dm = 0, dw = 0; float phs[2][3]; for (int k = 0; k < 2; k++) for (int m = 0; m < OCT; m++) { float cs = dot(d, k ? moon : sun); phs[k][m] = hg(J[21] * se[m], cs) * (1 - J[23]) + hg(J[22] * se[m], cs) * J[23]; }
#ifdef AZR_VOL      // 走法同 cloud_vol/fly.cpp：離雲面多遠就跳多遠；取樣點固定在每條視線自己的格子上
		{
			const bool hiOn = J[64] > 0; const float HiKind = J[64]; const float ztop = hiOn ? AZRH_CI1 + 200 : AZRV_Z0 + AZRV_H;      // J[64]＝1：上層雲（AzrCloudVolHigh.ush）
			const float pw = 2 * sqrtf(J[8] * J[8] + J[9] * J[9] + J[10] * J[10]) / W, jit = J[65] > 0 ? J[65] : g.f() /* J[65]：整張用同一個起點，量「換起點會差多少」 */; AzrVolK = pw * min(max(dot(d, norm(float3(J[14], J[15], J[16]))), .6f), 1.f) /* 同 AzrVol_Pt */; float3 Q[3], E; float pw_ = 0; t = 0; Q[0] = Q[1] = Q[2] = E;
			for (int it = 0; it < 20000 && t < J[17] * 1000 && T > .005f; it++)
			{
				float3 p = cam + d * t, m = wpos(p); if (m.z > ztop && d.z >= 0) break; if (m.z < 0) break;
				// 在雲底下往下看：碰得到海就結束；碰不到（擦過海平線）就跳到地球彎回雲底的地方。以前一往下看就結束，海平線上面那一度永遠少掉遠方的雲
				if (const float sl = d.z + t / 6360000.f; m.z < AZRV_Z0 && sl <= 0 && t > 1) { const float q = sl * sl * 6360000.f; if (m.z - q * .5f <= 0) break; t += (-sl + sqrtf(sl * sl + 2 * (AZRV_Z0 - m.z) / 6360000.f)) * 6360000.f; continue; }
				// 走法照 Unreal 那邊（CloudStepM）：每步固定 25 m、起點每條視線錯開，一步裡平均取四點，打光算在步子中間
				const float dt = J[27]; static const float SK0 = getenv("AZR_STEPK") ? atof(getenv("AZR_STEPK")) : 1.f; const float SK = J[66] > 0 ? engstep(cam, d, ztop, dt) : SK0;      /* 引擎每步實際長度 ÷ StepM */ if (it == 0) { t += jit * dt * SK; continue; } float pix = t * AzrVolK, s = AzrVol_Dist(m, pix, 0); const float skip = hiOn ? AzrHi_SkipSteps(dt) : floorf(100.f / dt);
				if (hiOn && m.z > AZRH_Z0)
				{
					if (AzrHi_Near(m, t, d.z, dt, HiKind) <= 0) { t += dt * skip * SK; continue; } AzrHiSeg g = AzrHi_Seg(m, d, t, pix, AzrHi_SegAt(t, dt), dt, HiKind); if (g.Ext <= 0) { t += dt * SK; continue; } GLit++;
					AzrVolSunPt o = AzrVolSun_High(g, d, dot(d, J[48] > 0 ? sun : moon), (J[48] > 0 ? sun : moon).z, S); Q[0] = Q[1] = Q[2] = float3(); const float e = g.Ext, th = AzrHi_Through(m, J[48] > 0 ? sun : moon, HiKind);
					for (int k = 0; k < 2; k++) { float3 u = k ? moon : sun; float I = k ? J[52] : J[48]; if (I <= 0) continue; float3 l = tint(light(p, u, I), k); if (l.x + l.y + l.z <= 0) continue; float od = 0; const int n = (int)J[26]; const float D = J[25] * 1000; if (m.z < AzrHi_Hi(HiKind)) for (int i = 0; i < n; i++) { float a = float(i) / n, b = float(i + 1) / n, t0 = a * a * D, t1 = b * b * D, h = (t0 + t1) * .5f; float3 q = wpos(p + u * h); if (AzrHi_NearLight(q.z, q.z - u.z * h, HiKind) > 0) od += AzrHi_LightExt(q + AzrVol_Cone(u, h, D), u, t1 - t0, pix, HiKind) * (t1 - t0); else if (q.z > AzrHi_Hi(HiKind)) break; } const float mk = g.Thin < .5f ? AzrBandK : 0.f; if (mk > 0) Q[0] = Q[0] + l * (mk * th * AzrVolSun_MidLit(dot(d, u), phs[k][0], od, u.z, d.z)); const float md = g.Thin < .5f && !k ? AzrVolSun_MidDayK(dot(d, u)) : 0.f; if (md > 0) Q[0] = Q[0] + l * (md * th * AzrVolSun_MidDay(dot(d, u), phs[k][0], od)); for (int j = 0; j < OCT; j++) Q[j] = Q[j] + l * ((1 - mk - md) * J[24] * o.Alb * th * sc[j] * phs[k][j] * exp(-od * sg[j])); }
					float tr = exp(-e * dt); Le = Le + o.Sky * (AZR_SL_ALBEDO * (1 - tr) * T); for (int k = 0; k < OCT; k++) Ls = Ls + Q[k] * ((1 - exp(-e * sg[k] * dt)) / sg[k] * T); dm += t * (1 - tr) * T; dw += (1 - tr) * T; T *= tr; t += dt * SK; continue;
				}
				if (s < -150 - pix || J[67] > 0) { t += dt * skip * SK; continue; }
				const float2 rg = AzrVol_StepRange(t, dt); const int K = t < (dt > 15 ? 200.f : 2 * dt) ? 12 : 4; const float len = rg.y - rg.x, wk = len / dt / K;      // 和 AzrVol_StepExt 一樣
				AzrVolPlane = J[70] > 0 ? 1 : 0;      // J[70]：畫面裡有飛機（同 AwayB.w），看雲裡面用
				float den = AzrVol_Den(m, pix, 0), e = 0, pit = 0; for (int k = 0; k < K; k++) { float tq = rg.x + (k + .5f) / K * len; float3 q = wpos(cam + d * tq); const float sq = AzrVol_Dist(q, pix, 0); float2 f = AzrVol_FineP(q, sq, pix, 0); if (AzrVolPlane > 0) { if (tq < 160) AzrVolHaze = AzrVol_Haze(q, 0); AzrVolIn = tq < 600 ? lerp(AzrVol_In(q, sq, 0), 1.f, smoothstep(400, 600, tq)) : 1; } float x = AzrVol_Ext(f.x, pix, q.z, den, f.y); if (AzrVol_Mix(q)) { f = AzrVol_ExtMix(q, pix, pix, 0); x = f.x; } e += x * wk; pit += x * wk * f.y; } if (e <= 1e-6f) { t += dt * SK; continue; }
				const float inl = AzrVolPlane > 0 && t < 600 ? lerp(AzrVol_InLight(m, AzrVol_Dist(m, pix, 0), J[48] > 0 ? sun : moon, 0), 1.f, smoothstep(400, 600, t)) : 1; AzrVolPlane = 0; AzrVolIn = 1; GLit++; float tr = exp(-e * dt); { const float4 sv = SunVName.empty() ? float4{0, 0, 0, 0} : sunv(J[110] > 0 ? AzrVol_Uvw0(m) : AzrVol_Uvw(m)); const float3 fc = AzrVolSun_Facing(m, J[48] > 0 ? sun : moon, 0); AzrVolSunPt o = AzrVolSun_At(m, pix, pit / e, S, F2(fc.x, fc.y), (J[48] > 0 ? sun : moon).z, 0); if (hiOn) o.Alb *= AzrHi_Through(m, J[48] > 0 ? sun : moon, HiKind); E = o.Sky; if (AzrDisFire.x > 0 && J[112] <= 0) E = E + AzrVol_Fire(m, d, 0) * (1 / AZR_SL_ALBEDO); Q[0] = Q[1] = Q[2] = float3();
					for (int k = 0; k < 2; k++) { float3 u = k ? moon : sun; float I = k ? J[52] : J[48]; if (I <= 0) continue; float3 l = tint(light(p, u, I), k); if (l.x + l.y + l.z <= 0) continue; float od = vshade(p, u, J[25] * 1000, (int)J[26], pix);
						if (!SunVName.empty() && k == (J[48] > 0 ? 0 : 1))      // 陽光：直射一次照引擎算，散射兩次以上讀預先算好的立體圖。平均往哪走的那一份讓朝太陽看比較亮
						{
							static const float FwdK = getenv("AZR_FWD") ? atof(getenv("AZR_FWD")) : 1.f; Q[0] = Q[0] + l * (J[68] * (phs[k][0] * exp(-od) + FwdK * AzrVolSun_Fwd(dot(d, u), .75f * od, pix))); E = E + l * (J[68] * AzrVolSun_Baked(sv, d, J[69] * AzrVolSun_Detail(pit / e, fc.y), (J[48] > 0 ? sun : moon).z) * AzrVolSun_Side(fc)); continue;
						}
						for (int m = 0; m < OCT; m++) Q[m] = Q[m] + l * (J[24] * o.Alb * sc[m] * phs[k][m] * exp(-od * sg[m])); } }
				Le = Le + E * (AZR_SL_ALBEDO * inl * (1 - tr) * T); for (int k = 0; k < OCT; k++) Ls = Ls + Q[k] * ((1 - exp(-e * sg[k] * dt)) / sg[k] * T);
				dm += t * (1 - tr) * T; pw_ += pit / e * (1 - tr) * T; dw += (1 - tr) * T; T *= tr; t += dt * SK;
			}
			if (J[62] > 0) Le.x = dw > 0 ? pw_ / dw : 0;      // 只量凹凸
			if (T <= .005f) T = 0;      // 透光剩 0.5% 就當全擋（引擎預設的停止門檻），不然極亮的太陽盤會從厚雲透出一個白點
			o[0] = Ls.x; o[1] = Ls.y; o[2] = Ls.z; o[3] = T; o[4] = Le.x; o[5] = Le.y; o[6] = Le.z; o[7] = dw > 0 ? dm / dw : 0; continue;
		}
#endif
		float last = -1; float4 t0 = {}; float2 t1 = {};
		while (t < J[17] * 1000 && T > .003f)
		{
			float3 p = cam + d * t, q = bend(p); if (q.z < 0) break; if (q.z > NZ * DX) { if (d.z >= 0) break; t += max((q.z - NZ * DX) / -d.z * .5f, 30.f); continue; }
			float dt = J[27] * (1 + t / 12000.f); if (bmax(q) <= 0) { t += min(max(dt, 60.f), 200.f); continue; }
			float e = ext(q); if (e > 0)
			{
				float tr = exp(-e * dt); if (t - last > 60) { six(p, t0, t1, ax); last = t; }
				float I0 = (1 - tr) / e * T; Le = Le + AzrSunLight_Sky(S, t0, t1) * (AZR_SL_ALBEDO * e * I0);
				for (int k = 0; k < 2; k++) { float3 u = k ? moon : sun; float E = k ? J[52] : J[48]; if (E <= 0) continue; float3 l = tint(light(p, u, E), k); if (l.x + l.y + l.z <= 0) continue; float alb = AzrSunLight_Albedo(S, t0, t1), od = shade(p, u, J[25] * 1000, (int)J[26]);
					for (int m = 0; m < OCT; m++) { float x2 = e * sg[m], I = (1 - exp(-x2 * dt)) / x2 * T; Ls = Ls + l * (J[24] * alb * e * sc[m] * phs[k][m] * exp(-od * sg[m]) * I); } }
				dm += t * (1 - tr) * T; dw += (1 - tr) * T; T *= tr;
			}
			t += dt;
		}
		o[0] = Ls.x; o[1] = Ls.y; o[2] = Ls.z; o[3] = T; o[4] = Le.x; o[5] = Le.y; o[6] = Le.z; o[7] = dw > 0 ? dm / dw : 0;
	} };
#ifdef AZR_VOL
	tx::par(H, row);
#else
	#pragma omp parallel for schedule(dynamic, 1)
	for (int y = 0; y < H; y++) row(y);
#endif
	f = fopen(out, "wb"); fwrite(O.data(), 4, O.size(), f); fclose(f);
}

#ifdef AZR_VOL
template<class A, class B, class C> static inline float clamp(A a, B b, C c) { return a < b ? b : a > c ? c : a; }
#include "AzrSeaShadow.ush"
// 雲影圖（同遊戲的 AzrSM_Draw）：工作檔 7 個 float＝往太陽的方向（東北上）、中心東、中心北、邊長 m、含不含上層雲；n＝幾格見方。每格＝陽光穿過 AZRSM_ZA 高度那一點剩幾成
static void shadowmap(const char* in, const char* out, int n)
{
	float q[7]; FILE* f = fopen(in, "rb"); if (!f || fread(q, 4, 7, f) != 7) exit(3); fclose(f);
	std::vector<float> o((size_t)n * n); float3 L(q[0], q[1], q[2]); float k = 1300.f / L.z, HiKind = 0;
	tx::par(n, [&](int y) { for (int x = 0; x < n; x++) { float3 M = F3(q[3] + ((x + .5f) / n - .5f) * q[5] - L.x * k, q[4] + ((y + .5f) / n - .5f) * q[5] - L.y * k, 0); float v = AzrSea_Through(AzrSea_Tau(M, L, 0), L.z); if (q[6] > 0) v *= AzrHi_Through(M, L, HiKind); o[(size_t)y * n + x] = v; } });
	f = fopen(out, "wb"); fwrite(o.data(), 4, o.size(), f); fclose(f);
}
// 雲底下的空氣曬得到幾成太陽（同 AzrCloudPass.usf 的 LitCS）：工作檔 3 個 float＝往太陽的方向；輸出 9 個 float（第九個＝雲打散後漏到雲底下的光）
static void litmean(const char* in, const char* out)
{
	float q[3], o[10] = {}; FILE* f = fopen(in, "rb"); if (!f || fread(q, 4, 3, f) != 3) exit(3); fclose(f); std::vector<float> r(8 * 144), up(144); int c[8] = {};      // 只算不在雲裡的點（r＝−1 是雲裡）
	tx::par(8 * 144, [&](int i) { auto M = F3((i % 12 + .5f) / 12 * AZRV_L, (i / 12 % 12 + .5f) / 12 * AZRV_L, i / 144 * 700.f); r[i] = AzrVol_Dist(M, 2 * AZRV_VOX, 0) > 0 ? -1.f : AzrSea_TauN(M, F3(q[0], q[1], q[2]), 600, 0); if (i < 144) up[i] = AzrSea_TauN(M, F3(0, 0, 1), 200, 0); });
	for (int i = 0; i < 8 * 144; i++) if (r[i] >= 0) { const float d = exp(-r[i]); o[i / 144] += d; c[i / 144]++; if (i < 144) o[8] += 16.94f * q[2] * (1 / (1 + 1.447f * r[i] * pow(std::max(q[2], .001f), .268f)) - d) / 144; } for (int j = 0; j < 8; j++) o[j] = c[j] ? o[j] / c[j] : 1; o[8] = std::max(o[8], 0.f); for (float t : up) o[9] += 1 / (1 + .12f * t) / 144;
	f = fopen(out, "wb"); fwrite(o, 4, 10, f); fclose(f);
}
#endif
int main(int argc, char** v)      // 雲只讀一次，之後每行一格：工作檔 輸出 ue|pt 光子數
{
	FILE* f; 
#ifdef AZR_VOL
	{ std::string a = v[1]; VS.load(a + "/S.u8", 2048, 64, 1); VV.loadV(a); VG0.load(a + "/G0.u8", 512, 32, 4); VG1.load(a + "/G1.u8", 512, 32, 4); SH.load(a + "/shape.u8", 128); FILE* q = fopen((a + "/Hi.u8").c_str(), "rb"); if (q) { fclose(q); HI.load(a + "/Hi.u8"); } q = fopen((a + "/Hi2.u8").c_str(), "rb"); if (q) { fclose(q); HI2.load(a + "/Hi2.u8"); }
	  if (argc > 2) { a = v[2]; NS.load(a + "/S.u8", 2048, 64, 1); NV.loadV(a); NG0.load(a + "/G0.u8", 512, 32, 4); NG1.load(a + "/G1.u8", 512, 32, 4); VS.next = &NS; VV.next = &NV; VG0.next = &NG0; VG1.next = &NG1; } }      // 第二個資料夾＝下一個時刻的雲（tools/ue/cloud_evo）
#else
	F.resize((size_t)N * N * NZ); f = fopen(v[1], "rb"); if (fread(F.data(), 1, F.size(), f) != F.size()) return 1; fclose(f);
	int n = N / B; std::vector<uint8_t> m0((size_t)n * n * (NZ / B)); M.resize(m0.size()); C.resize((size_t)(N / 4) * (N / 4) * (NZ / 4));
	#pragma omp parallel for
	for (int k = 0; k < NZ / B; k++) for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) { int m = 0; for (int z = max(k * B - 1, 0); z <= min(k * B + B, NZ - 1); z++) for (int y = -1; y <= B; y++) for (int x = -1; x <= B; x++) m = max(m, (int)F[((size_t)z * N + wr(j * B + y, N)) * N + wr(i * B + x, N)]); M[((size_t)k * n + j) * n + i] = m; }
	#pragma omp parallel for
	for (int k = 0; k < NZ / 4; k++) for (int j = 0; j < N / 4; j++) for (int i = 0; i < N / 4; i++) { int m = 0; for (int z = 0; z < 4; z++) for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) m += F[((size_t)(k * 4 + z) * N + j * 4 + y) * N + i * 4 + x]; C[((size_t)k * (N / 4) + j) * (N / 4) + i] = m / 64; }
	{ Nz.resize(64 * 64 * 64); Rng g{88172645463325252ull}; std::vector<float> a(64 * 64 * 64); for (auto& q : a) q = g.f(); for (int i = 0; i < 64 * 64 * 64; i++) { int x = i & 63, y = i >> 6 & 63, z = i >> 12; float s = 0; for (int k = 0; k < 27; k++) s += a[(((z + k / 9 - 1) & 63) * 64 + ((y + k / 3 % 3 - 1) & 63)) * 64 + ((x + k % 3 - 1) & 63)] * ((k / 9 == 1 ? 2 : 1) * (k / 3 % 3 == 1 ? 2 : 1) * (k % 3 == 1 ? 2 : 1)); s /= 64; Nz[i] = min(max((s - .5f) * 2.6f + .5f, 0.f), 1.f); } }
#endif
	char a[512], b[512], md[32]; int spp; while (scanf("%511s %511s %31s %d", a, b, md, &spp) == 4) { GLit = 0;
#ifdef AZR_VOL
		if (md[0] == 's') { solve(a, b, spp, v[1]); puts("ok"); fflush(stdout); continue; }
		if (md[0] == 'l') { litmean(a, b); puts("ok"); fflush(stdout); continue; }
		if (md[0] == 'm') { shadowmap(a, b, spp); puts("ok"); fflush(stdout); continue; }
		if (md[0] == 'b') { bake(a, b, spp, v[1]); puts("ok"); fflush(stdout); continue; }
#endif
		{      // 模式 ue:<時刻 A>:<時刻 B>:<混多少>＝讀預先算好的陽光
			char x[2][8]; SunVName.clear(); if (sscanf(md, "ue:%4s:%4s:%f", x[0], x[1], &SunMix) == 3) { SunVName = md; for (int k = 0; k < 2; k++) { std::string q = std::string(v[1]) + "/Sun_" + x[k] + ".u8"; if (q != SunVFile[k]) { SunVFile[k] = q; SunV[k].m.clear(); SunV[k].load(q, 512, 32, 4); } } }
		}
		frame(a, b, md[0] == 'p', spp); if (getenv("AZR_COUNT")) fprintf(stderr, "算光步數 %.2f 百萬\n", GLit / 1e6); puts("ok"); fflush(stdout); }
}
