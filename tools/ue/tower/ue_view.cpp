// 把 AzrStorm.ush 原文當 C++ 編譯（clang 的向量型別本來就有 .xyz／.rgb 這種寫法），照 Unreal 體積雲的走法畫小樣。由 shader_view.py 呼叫。
//   和引擎不同的地方：大氣、天光表、Emissive 校正用常數代替；高空薄雲、小雲、島、海浪都沒有。只用來看塔、暗雲帶、雨幕、金邊的相對關係
#include <cmath>
#include <cstdio>
#include <cstring>
#include <vector>
#include <string>
#include <thread>
#include <atomic>
#include <algorithm>
typedef float float2 __attribute__((ext_vector_type(2))); typedef float float3 __attribute__((ext_vector_type(3))); typedef float float4 __attribute__((ext_vector_type(4)));
static inline float2 mk2(float a, float b) { float2 r; r.x = a; r.y = b; return r; } static inline float2 mk2(float2 a) { return a; }
static inline float3 mk3(float a, float b, float c) { float3 r; r.x = a; r.y = b; r.z = c; return r; } static inline float3 mk3(float2 a, float c) { return mk3(a.x, a.y, c); } static inline float3 mk3(float a, float2 b) { return mk3(a, b.x, b.y); } static inline float3 mk3(float3 a) { return a; }
static inline float4 mk4(float a, float b, float c, float d) { float4 r; r.x = a; r.y = b; r.z = c; r.w = d; return r; } static inline float4 mk4(float a, float3 b) { return mk4(a, b.x, b.y, b.z); } static inline float4 mk4(float3 b, float a) { return mk4(b.x, b.y, b.z, a); }
#define FN(R, n, e) static inline R n(R x) { return e; }
static inline float saturate(float x) { return x < 0 ? 0 : x > 1 ? 1 : x; } static inline float smin(float a, float b) { return a < b ? a : b; } static inline float smax(float a, float b) { return a > b ? a : b; }
static inline float clamp(float x, float a, float b) { return smin(smax(x, a), b); } template <class T> static inline T lerp(T a, T b, float t) { return a + (b - a) * t; } static inline float3 lerp(float3 a, float3 b, float3 t) { return a + (b - a) * t; }
static inline float lerp(float a, float b, float t) { return a + (b - a) * t; } static inline float smoothstep(float a, float b, float x) { float t = saturate((x - a) / (b - a)); return t * t * (3 - 2 * t); }
static inline float dot(float3 a, float3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; } static inline float dot(float2 a, float2 b) { return a.x * b.x + a.y * b.y; } template <class T> static inline float length(T a) { return sqrtf(dot(a, a)); } template <class T> static inline T normalize(T a) { return a / length(a); }
static inline void sincos_(float t, float& s, float& c) { s = sinf(t); c = cosf(t); } static inline float radians(float d) { return d * 0.01745329252f; } template <class T> static inline bool any(T v) { return v[0] || v[1] || v[2]; }
template <class F> static void par(int n, F f) { std::atomic<int> i{0}; std::vector<std::thread> t; for (int k = std::thread::hardware_concurrency(); k--;) t.emplace_back([&] { for (int j; (j = i++) < n;) f(j); }); for (auto& q : t) q.join(); }
struct SamplerState {}; static thread_local long ntex = 0, nbk = 0;      // 貼圖取樣次數：比較兩版著色器的花費用
struct Texture3D { std::vector<std::vector<unsigned char>> M; int nx, ny, nz, wrap; float off = 0;
	float4 at(int l, float3 u) const { int X = std::max(nx >> l, 1), Y = std::max(ny >> l, 1), Z = std::max(nz >> l, 1); float x = u.x * X - .5f, y = u.y * Y - .5f, z = u.z * Z - .5f; int i = floorf(x), j = floorf(y), k = floorf(z); float a = x - i, b = y - j, c = z - k; float4 s = mk4(0, 0, 0, 0);
		auto f = [&](int v, int n) { return wrap ? ((v % n) + n) % n : v < 0 ? 0 : v >= n ? n - 1 : v; }; int xi[2] = {f(i, X), f(i + 1, X)}, yi[2] = {f(j, Y), f(j + 1, Y)}, zi[2] = {f(k, Z), f(k + 1, Z)}; const unsigned char* d = M[l].data();
		for (int n = 0; n < 8; n++) { const unsigned char* q = d + (((size_t)zi[n >> 2] * Y + yi[n >> 1 & 1]) * X + xi[n & 1]) * 4; s += mk4(q[0], q[1], q[2], q[3]) * ((n & 1 ? a : 1 - a) * (n >> 1 & 1 ? b : 1 - b) * (n >> 2 ? c : 1 - c)); } return s / 255.f; }
	float4 SampleLevel(SamplerState, float3 u, float m) const { ntex++; m = clamp(m - off, 0, (float)M.size() - 1); int l = (int)m; float t = m - l; float4 a = at(l, u); return t < .01f ? a : lerp(a, at(l + 1, u), t); }
	void load(const char* fn, int x, int y, int z, int w) { nx = x; ny = y; nz = z; wrap = w; M.assign(1, std::vector<unsigned char>((size_t)x * y * z * 4)); FILE* f = fopen(fn, "rb"); if (!f || fread(M[0].data(), 1, M[0].size(), f) != M[0].size()) { printf("讀不到 %s\n", fn); exit(1); } fclose(f);
		while (std::min(nx >> M.size(), std::min(ny >> M.size(), nz >> M.size())) >= 1 && M.size() < 7) { int l = M.size(), X = nx >> l, Y = ny >> l, Z = nz >> l, x0 = X * 2, y0 = Y * 2; std::vector<unsigned char> o((size_t)X * Y * Z * 4); auto& p = M[l - 1];
			par(Z, [&](int k) { for (int j = 0; j < Y; j++) for (int i = 0; i < X; i++) for (int c = 0; c < 4; c++) { int s = 4; for (int n = 0; n < 8; n++) s += p[(((size_t)(2 * k + (n >> 2)) * y0 + 2 * j + (n >> 1 & 1)) * x0 + 2 * i + (n & 1)) * 4 + c]; o[(((size_t)k * Y + j) * X + i) * 4 + c] = s >> 3; } }); M.push_back(o); } } };
struct Texture2D { std::vector<std::vector<unsigned char>> M; int n = 0;
	float4 at(int l, float2 u) const { int N = n >> l; float x = (u.x - floorf(u.x)) * N - .5f, y = (u.y - floorf(u.y)) * N - .5f; int i = floorf(x), j = floorf(y); float a = x - i, b = y - j; auto g = [&](int p, int q) { const unsigned char* d = &M[l][(((size_t)((q + N) % N)) * N + (p + N) % N) * 4]; return mk4(d[0], d[1], d[2], d[3]) / 255.f; }; return lerp(lerp(g(i, j), g(i + 1, j), a), lerp(g(i, j + 1), g(i + 1, j + 1), a), b); }
	float4 SampleLevel(SamplerState, float2 u, float m) const { ntex++; if (!n) return mk4(0, 0, 0, 0); m = clamp(m, 0, M.size() - 1); int l = m; float t = m - l; float4 a = at(l, u); return t < .01f ? a : lerp(a, at(l + 1, u), t); }
	void load(const char* fn, int N) { n = N; M.assign(1, std::vector<unsigned char>((size_t)N * N * 4)); FILE* f = fopen(fn, "rb"); fread(M[0].data(), 1, M[0].size(), f); fclose(f); while ((n >> M.size()) >= 1) { int l = M.size(), X = n >> l; std::vector<unsigned char> o((size_t)X * X * 4); auto& p = M[l - 1]; for (int j = 0; j < X; j++) for (int i = 0; i < X; i++) for (int c = 0; c < 4; c++) o[((size_t)j * X + i) * 4 + c] = (p[((size_t)2 * j * 2 * X + 2 * i) * 4 + c] + p[((size_t)2 * j * 2 * X + 2 * i + 1) * 4 + c] + p[((size_t)(2 * j + 1) * 2 * X + 2 * i) * 4 + c] + p[((size_t)(2 * j + 1) * 2 * X + 2 * i + 1) * 4 + c] + 2) >> 2; M.push_back(o); } } };
struct AzrCloudParams { float AltoBaseFt, CirrusBaseFt; float3 SkyUp, SunGround, NightAmb, MoonCol, MoonDir; float AerialExtra; float4 ApNear; }; struct AzrRealArt { Texture3D& StormTex; SamplerState LowS, HighS; Texture2D& HighTex; float Storm, SkyMid, SkyCir; };
struct AzrCloudUEOut { float Extinction, Albedo, AO; float3 Emissive, AlbedoRGB; }; struct AzrCloudAerial { float3 S, T; }; struct AzrCloudLayers {};
#define AZR_PI 3.14159265f
static float3 AzrCloud_WorldM(float3 p) { return mk3(p.y, p.x, p.z) * .01f; } static float3 AzrCloud_SkyERow(const AzrCloudParams& P, float) { return P.SkyUp; } static AzrCloudLayers AzrCloud_Layers(const AzrCloudParams&) { return {}; } static float AzrCloud_UE_EmissiveFix(const AzrCloudParams&, AzrCloudLayers, float3, float, float) { return 1; }
static AzrCloudAerial AzrCloud_UE_AerialSegRGB(float4, float) { return {mk3(0, 0, 0), mk3(1, 1, 1)}; } static float3 AzrCloud_WebMoonRadiance(float3, float, float, float) { return mk3(0, 0, 0); }
// 著色器是傳值；貼圖改成參照，其餘照抄
#define Texture3D Texture3D&
#define AzrCloudParams const AzrCloudParams&
#define AzrRealArt const AzrRealArt&
#define float2(...) mk2(__VA_ARGS__)
#define float3(...) mk3(__VA_ARGS__)
#define float4(...) mk4(__VA_ARGS__)
#define sincos sincos_
#define min smin
#define max smax
#include "shader.inc"
#define AZR_FT 0.3048f
#define AZR_SHELL_M 110.0f
static float AzrReal_Bake(AzrRealArt A, float2 p, float z, float mip, float4& T, float& H) { if (z < -300 || z > 4200) return -1e4f; ntex++; nbk++; return -1e4f; }
static bool AzrReal_BakeNear(AzrRealArt A, float2 p, float2 d) { ntex += 4; return false; }
#include "edge.inc"
#undef min
#undef max
#undef Texture3D
#undef AzrCloudParams
#undef AzrRealArt
static float hg(float c, float g) { return (1 - g * g) / powf(1 + g * g - 2 * g * c, 1.5f) / (4 * AZR_PI); }
int main(int argc, char** v)
{
	// 用法：貼圖 雜訊大 雜訊小 輸出 寬 高 鏡頭xyz 朝向 俯仰 視角 太陽方位 仰角 日光rgb 天光rgb
	static Texture3D T, S, D; int N = atoi(v[21]); T.load(v[1], N, N / 2, N / 2, 0); T.off = log2f(1024.f / N); S.load(v[2], 128, 128, 128, 1); D.load(v[3], 64, 64, 64, 1); float a[17]; int W = atoi(v[5]), H = atoi(v[6]); for (int i = 0; i < 14; i++) a[i] = atof(v[7 + i]);
	AzrCloudParams P; memset(&P, 0, sizeof P); P.SkyUp = mk3(a[11], a[12], a[13]); SamplerState s; static Texture2D HT; HT.load(getenv("AZR_HIGH"), 2048); AzrRealArt A = {T, s, s, HT, 1, 1, 1}; P.AltoBaseFt = getenv("AZR_ALTO") ? atof(getenv("AZR_ALTO")) : 20900; P.CirrusBaseFt = 50200;
	auto dir = [](float yaw, float el) { yaw = radians(yaw); el = radians(el); return mk3(sinf(yaw) * cosf(el), cosf(yaw) * cosf(el), sinf(el)); };      // 盒子座標
	auto world = [](float3 q) { float s, c; sincos_(radians(AZR_STORM_YAW), s, c); return mk3(q.x * c + q.y * s, -q.x * s + q.y * c, q.z); };      // 盒子 → 東、北、上（只轉方向）
	float3 cam = mk3(a[0], a[1], a[2]), F = dir(a[3], a[4]), R = normalize(mk3(F.y, -F.x, 0)), U = mk3(R.y * F.z - R.z * F.y, R.z * F.x - R.x * F.z, R.x * F.y - R.y * F.x), sq = dir(a[6], a[7]), sw = world(sq), sun = mk3(sw.y, sw.x, sw.z), sc = mk3(a[8], a[9], a[10]); float tf = tanf(radians(a[5] / 2));
	P.SunGround = sc * sq.z; float3 cw = world(cam); cw.x += AZR_STORM_AT.x; cw.y += AZR_STORM_AT.y; float3 CamCm = mk3(cw.y, cw.x, cw.z) * 100.f; std::vector<float> out((size_t)W * H * 4), amb((size_t)W * H * 3); std::atomic<long> nm{0}, nt{0};
	const int NS = getenv("AZR_NS") ? atoi(getenv("AZR_NS")) : 16;      // 往太陽看幾點：Unreal 日落 4、白天 2，數花費時用同樣的數
	auto cd = [&](float3 q) { float4 st = AzrStorm_Tex(A, q, 0); float e = st.x; if (e > 0) return mk3(e * .001f, st.z, 7);
#ifdef HAS_RAIN
		float r = std::min(AzrStorm_Rain(q), 40.f); if (r > e) { e = r; if (r > 0) return mk3(r * .001f, .5f, 8); }
#endif
		return mk3(e, 0, 0); };
	float cap = 768, dkm = 64, tkm = 100, SK = 4; if (getenv("AZR_UE")) sscanf(getenv("AZR_UE"), "%f,%f,%f,%f", &cap, &dkm, &tkm, &SK); const float US = 1; std::atomic<long> cEmpty{0}, cShell{0}, cThin{0}, cIn{0}, cHi{0}, tView{0}, tSh{0}, tFind{0}; std::vector<unsigned short> cost((size_t)W * H);
	const float WX = 0, WY = 0, BASE = 9000 * .3048f;
	auto CD = [&](float3 q, float3 camM) { float3 w = world(q); w.x += AZR_STORM_AT.x; w.y += AZR_STORM_AT.y; float3 e = Edge_Storm(P, A, w, camM, mk2(WX, WY), BASE, 0); if (e.x > 0) return mk3(e.z > 5.5f ? e.x * .001f : std::min(e.x, 2.f), e.y, e.z); return e.x > -AZR_SHELL_M ? mk3(1e-5f, 0, 1) : mk3(0, 0, 0); };
	par(H, [&](int y) { long n0 = ntex; for (int x = 0; x < W; x++)
	{ const long nPix = ntex;
		float3 d = normalize(F + R * ((2 * (x + .5f) / W - 1) * tf * W / H) + U * ((1 - 2 * (y + .5f) / H) * tf)), w = world(d), du = mk3(w.y, w.x, w.z); float t0 = 0, t1 = 9e4f; if (d.z < 0) t1 = std::min(t1, -cam.z / d.z);
		if (US > 0) { t0 = d.z > 1e-6f ? std::max(0.f, (150 - cam.z) / d.z) : d.z < -1e-6f ? std::max(0.f, (13600 - cam.z) / d.z) : 0; t1 = std::min(tkm * 1000, d.z > 1e-6f ? (13600 - cam.z) / d.z : d.z < -1e-6f ? -cam.z / d.z : 1e9f); t1 = std::min(t1, t0 + tkm * 1000); }      // 引擎從雲層殼的入口走到出口，不知道盒子在哪
		float mu = dot(d, sq), Tr = 1; float3 L = mk3(0, 0, 0), Le = L; const float L0 = std::max(t1 - t0, 1.f), dt = L0 / std::max(2.f, floorf(cap * saturate(L0 / (dkm * 1000)))); float t = t0 + dt * fmodf(x * .7548777f + y * .5698403f, 1);
		while (t < t1 && Tr > .01f)
		{
			const long nF = ntex; float3 q = cam + d * t, c = CD(q, cw); tFind += ntex - nF; if (c.x <= 0) { cEmpty++; t += dt * SK; continue; } if (c.x <= 1.5e-5f) { cShell++; t += dt; continue; }
			float st = dt; const long nA = ntex; if (c.z < 5.5f) { cHi++; float od = 0; for (int i = 0; i < NS; i++) { float m = (i + .5f) / NS; m = m * m * 8000; CD(q + sq * m, cw); } tSh += ntex - nA; float ab = 1 - expf(-c.x * .0006f * st); L += mk3(1, 1, 1) * (Tr * ab * .8f); Tr *= 1 - ab; t += st; continue; }
			AzrCloudUEOut o = AzrStorm_Media(P, A, du * (t * 100), CamCm, S, s, D, s, 0, sun, c, 0); nm++; const long nB = ntex; tView += nB - nA; if (o.Extinction <= 0) { cThin++; t += st; continue; } cIn++;
			float od = 0; if (Tr > .02f) for (int i = 0; i < NS; i++) { float u0 = i / (float)NS, u1 = (i + 1) / (float)NS, m = (i + .5f) / NS; m = m * m * 8000; float3 q2 = q + sq * m, c2 = CD(q2, cw); if (c2.z < 6.5f) continue; float3 r2 = world(q2 - cam); od += AzrStorm_Media(P, A, mk3(r2.y, r2.x, r2.z) * 100.f, CamCm, S, s, D, s, m, sun, c2, 0).Extinction * (u1 * u1 - u0 * u0) * 8000; }
			tSh += ntex - nB; float ph = 0, C = 1, E = 1, G = 1; float3 al = mk3(clamp(o.AlbedoRGB.x, 0, 1), clamp(o.AlbedoRGB.y, 0, 1), clamp(o.AlbedoRGB.z, 0, 1)), ap = mk3(1, 1, 1), I = mk3(0, 0, 0);
			for (int m = 0; m < 3; m++) { ph = lerp(hg(mu, .8f * G), hg(mu, -.2f * G), .4f); I += al * C * ph * expf(-od * E); C *= .6f; E *= .3f; G *= .5f; }
			float ab = 1 - expf(-o.Extinction * st); L += (I * sc + o.Emissive / o.Extinction) * (Tr * ab); Le += o.Emissive / o.Extinction * (Tr * ab); Tr *= 1 - ab; t += st;
		}
		float* p = &out[(y * W + x) * 4]; p[0] = L.x; p[1] = L.y; p[2] = L.z; p[3] = Tr; for (int k = 0; k < 3; k++) amb[(y * W + x) * 3 + k] = Le[k]; if (US > 0) cost[y * W + x] = std::min(ntex - nPix, 65535l);
	}  nt += ntex - n0; });
	FILE* f = fopen(v[4], "wb"); fwrite(out.data(), 4, out.size(), f); fclose(f); f = fopen((std::string(v[4]) + ".amb").c_str(), "wb"); fwrite(amb.data(), 4, amb.size(), f); fclose(f); printf("每個像素平均算 %.1f 次材質、%.0f 次貼圖取樣（不含找雲面以外的雲）\n", nm.load() / float(W * H), nt.load() / float(W * H)); 
	{ float n = W * H; f = fopen((std::string(v[4]) + ".cost").c_str(), "wb"); fwrite(cost.data(), 2, cost.size(), f); fclose(f); printf("每像素：空 %.1f 步、「附近有雲」空跑 %.1f 步、高空薄雲 %.1f 步、塔裡 %.1f＋%.1f 步；取樣：找雲 %.0f、塔畫面 %.0f、往太陽 %.0f\n", cEmpty / n, cShell / n, cHi / n, cIn / n, cThin / n, tFind / n, tView / n, tSh / n); }
	return 0;
}
