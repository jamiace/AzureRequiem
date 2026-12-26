// 離線工具共用：讀圖、三線性內插、平行迴圈（bake.cpp、fly.cpp）
#pragma once
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <thread>
#include <atomic>
#include <vector>
#include <algorithm>
typedef float float2 __attribute__((ext_vector_type(2)));
typedef float float3 __attribute__((ext_vector_type(3)));
typedef float float4 __attribute__((ext_vector_type(4)));
#define F2(a, b) ((float2){(float)(a), (float)(b)})
#define F3(a, b, c) ((float3){(float)(a), (float)(b), (float)(c)})
#define F4(a, b, c, d) ((float4){(float)(a), (float)(b), (float)(c), (float)(d)})
static inline float saturate(float x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
static inline float smoothstep(float a, float b, float x) { x = saturate((x - a) / (b - a)); return x * x * (3 - 2 * x); }
template <class T> static inline T lerp(T a, T b, float t) { return a + (b - a) * t; }
static inline float frac(float x) { return x - floorf(x); }
static inline float max(float a, float b) { return a > b ? a : b; }
static inline float min(float a, float b) { return a < b ? a : b; }
static inline float clamp(float x, float a, float b) { return min(max(x, a), b); }
static inline float dot(float2 a, float2 b) { return a.x * b.x + a.y * b.y; }
static inline float dot(float3 a, float3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline float length(float2 a) { return sqrtf(dot(a, a)); }
static inline float length(float3 a) { return sqrtf(dot(a, a)); }
static inline float3 normalize(float3 a) { return a / length(a); }
template <class F> void par(int n, F f) { std::atomic<int> k{0}; std::vector<std::thread> t; int c = std::thread::hardware_concurrency(); for (int i = 0; i < c; i++) t.emplace_back([&] { for (int j; (j = k++) < n;) f(j); }); for (auto &x : t) x.join(); }
template <class T> std::vector<T> rd(const std::string &p) { FILE *f = fopen(p.c_str(), "rb"); if (!f) { fprintf(stderr, "讀不到 %s\n", p.c_str()); exit(1); } fseek(f, 0, 2); size_t n = ftell(f); rewind(f); std::vector<T> v(n / sizeof(T)); if (fread(v.data(), 1, n, f) != n) exit(1); fclose(f); return v; }
template <class T> void wr(const std::string &p, const std::vector<T> &v) { FILE *f = fopen(p.c_str(), "wb"); if (!f || fwrite(v.data(), sizeof(T), v.size(), f) != v.size()) { fprintf(stderr, "寫不了 %s\n", p.c_str()); exit(1); } fclose(f); }
// 四通道立體雜訊（每邊 2 的次方、會重複），縮小層自己算
struct Noise
{
	int n; std::vector<std::vector<uint8_t>> m;
	void load(const std::string &p, int N) { n = N; m.push_back(rd<uint8_t>(p)); for (int s = N / 2; s >= 1; s /= 2) { auto &a = m.back(); std::vector<uint8_t> b(size_t(s) * s * s * 4); int S = s * 2; for (int z = 0; z < s; z++) for (int y = 0; y < s; y++) for (int x = 0; x < s; x++) for (int c = 0; c < 4; c++) { int v = 4; for (int k = 0; k < 8; k++) v += a[(((size_t)(z * 2 + (k >> 2)) * S + y * 2 + ((k >> 1) & 1)) * S + x * 2 + (k & 1)) * 4 + c]; b[(((size_t)z * s + y) * s + x) * 4 + c] = v / 8; } m.push_back(b); } }
	float4 tri(int l, float3 u) const
	{
		int s = n >> l; auto &a = m[l]; u = (u - __builtin_elementwise_floor(u)) * (float)s - 0.5f; float3 f0 = __builtin_elementwise_floor(u), f = u - f0; int x0 = (int)f0.x & (s - 1), y0 = (int)f0.y & (s - 1), z0 = (int)f0.z & (s - 1), x1 = (x0 + 1) & (s - 1), y1 = (y0 + 1) & (s - 1), z1 = (z0 + 1) & (s - 1);
		auto g = [&](int z, int y, int x) { const uint8_t *p = &a[(((size_t)z * s + y) * s + x) * 4]; return F4(p[0], p[1], p[2], p[3]); };
		return lerp(lerp(lerp(g(z0, y0, x0), g(z0, y0, x1), f.x), lerp(g(z0, y1, x0), g(z0, y1, x1), f.x), f.y), lerp(lerp(g(z1, y0, x0), g(z1, y0, x1), f.x), lerp(g(z1, y1, x0), g(z1, y1, x1), f.x), f.y), f.z) * (1.f / 255.f);
	}
	float4 at(float3 u, float l = 0) const { l = clamp(l, 0, m.size() - 1.f); int a = (int)l; float t = l - a; float4 r = tri(a, u); return t > 0.05f ? lerp(r, tri(std::min<int>(a + 1, m.size() - 1), u), t) : r; }
};
static const float VOL_Z0 = 700.f, VOL_H = 4608.f;      // 雲層從多高開始、多厚（m），同 AzrCloudVol.ush 的 AZRV_Z0、AZRV_H（check_vol_const.py 會比）
struct Map2D
{
	int n; std::vector<std::vector<float>> m;
	void load(const std::string &p, int N) { n = N; m.push_back(rd<float>(p)); for (int s = N / 2; s >= 1; s /= 2) { auto &a = m.back(); std::vector<float> b((size_t)s * s); for (int y = 0; y < s; y++) for (int x = 0; x < s; x++) { size_t o = (size_t)y * 2 * s * 2 + x * 2; b[(size_t)y * s + x] = 0.25f * (a[o] + a[o + 1] + a[o + 2 * s] + a[o + 2 * s + 1]); } m.push_back(b); } }
	float bil(int l, float2 u) const { int s = n >> l; auto &a = m[l]; float x = (u.x - floorf(u.x)) * s - 0.5f, y = (u.y - floorf(u.y)) * s - 0.5f; int X = (int)floorf(x), Y = (int)floorf(y); float fx = x - X, fy = y - Y; int x0 = X & (s - 1), y0 = Y & (s - 1), x1 = (X + 1) & (s - 1), y1 = (Y + 1) & (s - 1); return lerp(lerp(a[(size_t)y0 * s + x0], a[(size_t)y0 * s + x1], fx), lerp(a[(size_t)y1 * s + x0], a[(size_t)y1 * s + x1], fx), fy); }
	float at(float2 u, float l = 0) const { l = clamp(l, 0, m.size() - 1.f); int a = (int)l; float t = l - a, r = bil(a, u); return t > 0.01f ? lerp(r, bil(std::min<int>(a + 1, m.size() - 1), u), t) : r; }
};
// 遊戲讀的立體貼圖（ch 個通道、縮小層自己平均）
struct Vol { int nx, nz, ch; std::vector<std::vector<uint8_t>> m;
	const Vol *next = nullptr; float w = 0;      // 雲會慢慢變形時（tools/ue/cloud_evo）：下一個時刻的同一張圖，讀的時候照 w 內插；沒有設就和以前一樣
	void load(const std::string &p, int X, int Z, int C) { nx = X; nz = Z; ch = C; m.push_back(rd<uint8_t>(p)); mips(); }
	// V.u8（天、海）＋選用的 D.u8（多濃，1024×1024×32 單通道；沒有就全部最濃）、K.u8（這一格屬於哪朵雲：厚實排名放第 0～10 層、離中心往東放 11～20、往北放 21～31）
	void loadV(const std::string &in) { nx = 1024; nz = 32; ch = 4; auto v = rd<uint8_t>(in + "/V.u8"); size_t n = v.size() / 2; std::vector<uint8_t> d(n, 255), o(n * 4), k; const size_t M = 1024 * 1024 * 3; if (FILE *f = fopen((in + "/K.u8").c_str(), "rb")) { fclose(f); k = rd<uint8_t>(in + "/K.u8"); if (k.size() != M) exit(1); } if (FILE *f = fopen((in + "/D.u8").c_str(), "rb")) { fclose(f); d = rd<uint8_t>(in + "/D.u8"); if (d.size() != n) exit(1); } for (size_t i = 0; i < n; i++) o[i * 4] = v[i * 2], o[i * 4 + 1] = v[i * 2 + 1], o[i * 4 + 2] = d[i], o[i * 4 + 3] = k.empty() ? 255 : k[i % (M / 3) + M / 3 * (i / (M / 3) < 11 ? 0 : i / (M / 3) < 21 ? 1 : 2)]; m.push_back(std::move(o)); mips(); }
	void mips() { while (nx >> m.size() >= 16) { int l = m.size() - 1, s = nx >> l, h = std::max(nz >> l, 1), s2 = s / 2, h2 = std::max(h / 2, 1); auto &a = m.back(); std::vector<uint8_t> b((size_t)s2 * s2 * h2 * ch); par(h2, [&](int z) { for (int y = 0; y < s2; y++) for (int x = 0; x < s2; x++) for (int c = 0; c < ch; c++) { int v = 4; for (int k = 0; k < 8; k++) v += a[(((size_t)std::min(z * 2 + (k >> 2), h - 1) * s + y * 2 + ((k >> 1) & 1)) * s + x * 2 + (k & 1)) * ch + c]; b[(((size_t)z * s2 + y) * s2 + x) * ch + c] = v / 8; } }); m.push_back(std::move(b)); } }
	float tri(int l, float3 u, int c) const { int s = nx >> l, h = std::max(nz >> l, 1); auto *a = m[l].data(); float x = (u.x - floorf(u.x)) * s - .5f, y = (u.y - floorf(u.y)) * s - .5f, z = clamp(u.z * h - .5f, 0, h - 1.f); int X = (int)floorf(x), Y = (int)floorf(y), Z = (int)z; float fx = x - X, fy = y - Y, fz = z - Z; size_t x0 = X & (s - 1), x1 = (X + 1) & (s - 1), y0 = Y & (s - 1), y1 = (Y + 1) & (s - 1), z0 = Z, z1 = std::min(Z + 1, h - 1);
		auto g = [&](size_t z, size_t y, size_t x) { return (float)a[((z * s + y) * s + x) * ch + c]; };
		return lerp(lerp(lerp(g(z0, y0, x0), g(z0, y0, x1), fx), lerp(g(z0, y1, x0), g(z0, y1, x1), fx), fy), lerp(lerp(g(z1, y0, x0), g(z1, y0, x1), fx), lerp(g(z1, y1, x0), g(z1, y1, x1), fx), fy), fz) * (1.f / 255); }
	float at(float3 u, float l, int c) const { float a = one(u, l, c); return next && w > 0 ? lerp(a, next->one(u, l, c), w) : a; }
	float one(float3 u, float l, int c) const { l = clamp(l, 0, m.size() - 1.f); int a = (int)l; float t = l - a, r = tri(a, u, c); return t > .01f && a + 1 < (int)m.size() ? lerp(r, tri(a + 1, u, c), t) : r; } };
