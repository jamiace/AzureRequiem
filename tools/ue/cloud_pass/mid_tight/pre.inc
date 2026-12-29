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
#include "../../cloud_vol/tex.h"
}
#undef F2
#undef F3
#define F2(a, b) (float2{(float)(a), (float)(b)})
#define F3(a, b, c) (float3((float)(a), (float)(b), (float)(c)))
using tx::smoothstep; using tx::lerp; using tx::saturate; static inline float min(double a, double b) { return a < b ? a : b; } using std::log2;
static tx::Vol VS, VV, VG0, VG1, NS, NV, NG0, NG1; static tx::Noise SH;
static inline tx::float3 T3(float3 a) { return (tx::float3){a.x, a.y, a.z}; }
static inline float4 rgba(const tx::Vol& V, float3 u, float l) { return {V.at(T3(u), l, 0), V.at(T3(u), l, 1), V.at(T3(u), l, 2), V.at(T3(u), l, 3)}; }
static thread_local long RN = 0;
static inline float4 noise4(float3 u, float l) { RN++; auto a = SH.at(T3(u), l); return {a.x, a.y, a.z, a.w}; }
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
static inline float length(float3 a) { return std::sqrt(dot(a, a)); }
#include "AzrCloudVol.ush"
#define AZRH_T(uv, l) hi4(uv, l)
#define AZRH_N(u, l) noise4(u, l)
#define AZRH_T2(uv, l) hi4(uv, l, HI2)
#define AZRH_ARGS float HiKind
#define AZRH_PASS HiKind
using std::abs; using std::floor;
struct Hi { std::vector<std::vector<uint8_t>> m; void load(const std::string& p) { m.push_back(tx::rd<uint8_t>(p)); for (int s = 2048; s >= 16; s /= 2) { auto& a = m.back(); std::vector<uint8_t> b((size_t)s * s * 4); tx::par(s, [&](int y) { for (int x = 0; x < s; x++) for (int c = 0; c < 4; c++) { size_t o = ((size_t)y * 2 * s * 2 + x * 2) * 4 + c, w = (size_t)s * 8; b[((size_t)y * s + x) * 4 + c] = (a[o] + a[o + 4] + a[o + w] + a[o + w + 4] + 2) / 4; } }); m.push_back(std::move(b)); } }
	float4 bil(int l, float2 u) const { int s = 4096 >> l; auto* a = m[l].data(); float x = (u.x - floorf(u.x)) * s - .5f, y = (u.y - floorf(u.y)) * s - .5f; int X = (int)floorf(x), Y = (int)floorf(y); x -= X; y -= Y; int x0 = X & (s - 1), x1 = (X + 1) & (s - 1), y0 = Y & (s - 1), y1 = (Y + 1) & (s - 1); float o[4]; for (int c = 0; c < 4; c++) { auto g = [&](int j, int i) { return (float)a[((size_t)j * s + i) * 4 + c]; }; o[c] = ((g(y0, x0) * (1 - x) + g(y0, x1) * x) * (1 - y) + (g(y1, x0) * (1 - x) + g(y1, x1) * x) * y) / 255; } return {o[0], o[1], o[2], o[3]}; } } HI, HI2;
static inline float4 hi4(float2 u, float l, const Hi& HI = ::HI) { RN++; l = min(max(l, 0.f), HI.m.size() - 1.001f); int a = (int)l; float t = l - a; float4 p = HI.bil(a, u); if (t < .01f) return p; float4 q = HI.bil(a + 1, u); return {p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, p.z + (q.z - p.z) * t, p.w + (q.w - p.w) * t}; }
#include "AzrCloudVolHigh.ush"
#include "AzrCloudVolSun.ush"
#include "AzrWeather/Public/Core/AzrCloudDisturb.h"
static int DisN = 0; static azrw::CloudDisturb Dis[AZRD_MAX];      // 遊戲事件（核彈推開雲），見 setdis
static void setdis(const float* q) { DisN = 0; for (int k = 0; k < AZRD_MAX; k++, q += 5) if (q[3] > 0) if (azrw::NukeHole(q[0], q[1], q[2], q[3], Dis[DisN])) { if (q[4] > 0) Dis[DisN].b[2] *= -1; DisN++; } auto f = [](int k, const float* v) { return k < DisN ? float4{v[0], v[1], v[2], v[3]} : float4{0, 0, 0, 0}; }; { float z, c[3], at[2] = {}, best = 0; AzrDis_SetFire(float3(), float3()); for (int k = 0; k < AZRD_MAX; k++) { const float* p = q - 5 * AZRD_MAX + 5 * k; if (p[3] > 0 && azrw::NukeFire(p[2], p[3], z, c) && c[0] > best) { best = c[0]; AzrDis_SetFire(float3(p[0], p[1], z), float3(c[0], c[1], c[2])); } } }
	AzrDis_Set(f(0, Dis[0].a), f(0, Dis[0].b), f(1, Dis[1].a), f(1, Dis[1].b)); }      // q：每顆 5 個數＝東、北、高（m）、引爆後幾秒、往外推幾成；算圖的執行緒還沒開始時呼叫
typedef unsigned uint;      // Windows 沒有這個名字
#include "AzrSunScatter.ush"
#endif

