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
struct SamplerState {}; struct Texture2D { float4 SampleLevel(SamplerState, float2, float) const { return mk4(0, 0, 0, 0); } };
static thread_local long ntex = 0;      // 貼圖取樣次數：比較兩版著色器的花費用
struct Texture3D { std::vector<std::vector<unsigned char>> M; int nx, ny, nz, wrap; float off = 0;
	float4 at(int l, float3 u) const { int X = std::max(nx >> l, 1), Y = std::max(ny >> l, 1), Z = std::max(nz >> l, 1); float x = u.x * X - .5f, y = u.y * Y - .5f, z = u.z * Z - .5f; int i = floorf(x), j = floorf(y), k = floorf(z); float a = x - i, b = y - j, c = z - k; float4 s = mk4(0, 0, 0, 0);
		auto f = [&](int v, int n) { return wrap ? ((v % n) + n) % n : v < 0 ? 0 : v >= n ? n - 1 : v; }; int xi[2] = {f(i, X), f(i + 1, X)}, yi[2] = {f(j, Y), f(j + 1, Y)}, zi[2] = {f(k, Z), f(k + 1, Z)}; const unsigned char* d = M[l].data();
		for (int n = 0; n < 8; n++) { const unsigned char* q = d + (((size_t)zi[n >> 2] * Y + yi[n >> 1 & 1]) * X + xi[n & 1]) * 4; s += mk4(q[0], q[1], q[2], q[3]) * ((n & 1 ? a : 1 - a) * (n >> 1 & 1 ? b : 1 - b) * (n >> 2 ? c : 1 - c)); } return s / 255.f; }
	float4 SampleLevel(SamplerState, float3 u, float m) const { ntex++; m = clamp(m - off, 0, (float)M.size() - 1); int l = (int)m; float t = m - l; float4 a = at(l, u); return t < .01f ? a : lerp(a, at(l + 1, u), t); }
	void load(const char* fn, int x, int y, int z, int w) { nx = x; ny = y; nz = z; wrap = w; M.assign(1, std::vector<unsigned char>((size_t)x * y * z * 4)); FILE* f = fopen(fn, "rb"); if (!f || fread(M[0].data(), 1, M[0].size(), f) != M[0].size()) { printf("讀不到 %s\n", fn); exit(1); } fclose(f);
		while (std::min(nx >> M.size(), std::min(ny >> M.size(), nz >> M.size())) >= 1 && M.size() < 7) { int l = M.size(), X = nx >> l, Y = ny >> l, Z = nz >> l, x0 = X * 2, y0 = Y * 2; std::vector<unsigned char> o((size_t)X * Y * Z * 4); auto& p = M[l - 1];
			par(Z, [&](int k) { for (int j = 0; j < Y; j++) for (int i = 0; i < X; i++) for (int c = 0; c < 4; c++) { int s = 4; for (int n = 0; n < 8; n++) s += p[(((size_t)(2 * k + (n >> 2)) * y0 + 2 * j + (n >> 1 & 1)) * x0 + 2 * i + (n & 1)) * 4 + c]; o[(((size_t)k * Y + j) * X + i) * 4 + c] = s >> 3; } }); M.push_back(o); } } };
struct AzrCloudParams { float3 SkyUp, SunGround, NightAmb, MoonCol, MoonDir; float AerialExtra; float4 ApNear; }; struct AzrRealArt { Texture3D& StormTex; SamplerState LowS; Texture2D SoftM4, SoftM5; float Storm; };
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
	AzrCloudParams P; memset(&P, 0, sizeof P); P.SkyUp = mk3(a[11], a[12], a[13]); SamplerState s; AzrRealArt A = {T, s, {}, {}, 1};
	auto dir = [](float yaw, float el) { yaw = radians(yaw); el = radians(el); return mk3(sinf(yaw) * cosf(el), cosf(yaw) * cosf(el), sinf(el)); };      // 盒子座標
	auto world = [](float3 q) { float s, c; sincos_(radians(AZR_STORM_YAW), s, c); return mk3(q.x * c + q.y * s, -q.x * s + q.y * c, q.z); };      // 盒子 → 東、北、上（只轉方向）
	float3 cam = mk3(a[0], a[1], a[2]), F = dir(a[3], a[4]), R = normalize(mk3(F.y, -F.x, 0)), U = mk3(R.y * F.z - R.z * F.y, R.z * F.x - R.x * F.z, R.x * F.y - R.y * F.x), sq = dir(a[6], a[7]), sw = world(sq), sun = mk3(sw.y, sw.x, sw.z), sc = mk3(a[8], a[9], a[10]); float tf = tanf(radians(a[5] / 2));
	P.SunGround = sc * sq.z; float3 cw = world(cam); cw.x += AZR_STORM_AT.x; cw.y += AZR_STORM_AT.y; float3 CamCm = mk3(cw.y, cw.x, cw.z) * 100.f; std::vector<float> out((size_t)W * H * 4), amb((size_t)W * H * 3);      // amb＝只有天光（Emissive）的部分：對實拍校正顏色用
	 std::atomic<long> nm{0}, nt{0};
	const int NS = getenv("AZR_NS") ? atoi(getenv("AZR_NS")) : 16;      // 往太陽看幾點：Unreal 日落 4、白天 2，數花費時用同樣的數
	// 多重散射遮蔽：和 build_real_cloud.py 接在材質上的那條式子一樣（晴天參數 0.85，太陽超過約 9～17 度慢慢放開）。以前寫死 0.3：太陽低時暗面會比 Unreal 亮。設 AZR_OCC 可以換
	const float OCC = getenv("AZR_OCC") ? atof(getenv("AZR_OCC")) : .85f * lerp(1.f, lerp(.47f, .65f, smoothstep(.45f, .80f, sq.z)), smoothstep(.15f, .30f, sq.z));
	auto cd = [&](float3 q) { float4 st = AzrStorm_Tex(A, q, 0); float e = st.x; if (e > 0) return mk3(e * .001f, st.z, 7);
#ifdef HAS_RAIN
		float r = std::min(AzrStorm_Rain(q), 40.f); if (r > e) { e = r; if (r > 0) return mk3(r * .001f, .5f, 8); }
#endif
		return mk3(e, 0, 0); };
	// AZR_UE＝步長（m）：照 Unreal 的走法（固定步長，沒有雲的地方一次跳 AZR_UE_SKIP 步），分開數每一段的花費。沒設＝沿雲面跳，畫起來快、看形狀用
	const float US = getenv("AZR_UE") ? atof(getenv("AZR_UE")) : 0, SK = getenv("AZR_UE_SKIP") ? atof(getenv("AZR_UE_SKIP")) : 4, FAR = 1e5f; std::atomic<long> cEmpty{0}, cThin{0}, cIn{0}, tView{0}, tSh{0}, cSh{0}; std::vector<unsigned short> cost(US > 0 ? (size_t)W * H : 0);
	par(H, [&](int y) { long n0 = ntex; for (int x = 0; x < W; x++)
	{ const long nPix = ntex;
		float3 d = normalize(F + R * ((2 * (x + .5f) / W - 1) * tf * W / H) + U * ((1 - 2 * (y + .5f) / H) * tf)), w = world(d), du = mk3(w.y, w.x, w.z); float t0 = 0, t1 = 9e4f; if (d.z < 0) t1 = std::min(t1, -cam.z / d.z);
		float lo[3] = {-24000, -12000, 0}, hi[3] = {24000, 12000, 13500}; for (int i = 0; i < 3; i++) { float e = fabsf(d[i]) < 1e-6f ? 1e-6f : d[i], p = (lo[i] - cam[i]) / e, q = (hi[i] - cam[i]) / e; t0 = std::max(t0, std::min(p, q)); t1 = std::min(t1, std::max(p, q)); }
		if (US > 0) { t0 = d.z > 1e-6f ? std::max(0.f, (900 - cam.z) / d.z) : d.z < -1e-6f ? std::max(0.f, (13500 - cam.z) / d.z) : 0; t1 = std::min(FAR, d.z > 1e-6f ? (13500 - cam.z) / d.z : d.z < -1e-6f ? -cam.z / d.z : FAR); }      // 引擎從雲層殼的入口走到出口，不知道盒子在哪
		float mu = dot(d, sq), Tr = 1; float3 L = mk3(0, 0, 0), Le = L; float t = t0 + (US > 0 ? US : 24) * fmodf(x * .7548777f + y * .5698403f, 1);
		while (t < t1 && Tr > .01f)
		{
			float3 q = cam + d * t, c = cd(q); if (c.z < 6.5f) { if (US > 0) { cEmpty++; t += US * SK; continue; } t += std::max(24.f, std::min(-c.x * .8f, 500.f)); continue; }
			float st = US > 0 ? US : c.z > 7.5f ? 60.f : 24.f; const long nA = ntex; AzrCloudUEOut o = AzrStorm_Media(P, A, du * (t * 100), CamCm, S, s, D, s, 0, sun, c, 0); nm++; const long nB = ntex; tView += nB - nA; if (o.Extinction <= 0) { cThin++; t += st; continue; } cIn++;
			float od = 0; if (Tr > .02f) for (int i = 0; i < NS; i++) { float u0 = i / (float)NS, u1 = (i + 1) / (float)NS, m = (i + .5f) / NS; m = m * m * 9000; float3 q2 = q + sq * m, c2 = cd(q2); if (c2.z < 6.5f) continue; float3 r2 = world(q2 - cam); od += AzrStorm_Media(P, A, mk3(r2.y, r2.x, r2.z) * 100.f, CamCm, S, s, D, s, m, sun, c2, 0).Extinction * (u1 * u1 - u0 * u0) * 9000; }
			tSh += ntex - nB; float ph = 0, C = 1, E = 1, G = 1; float3 al = mk3(clamp(o.AlbedoRGB.x, 0, 1), clamp(o.AlbedoRGB.y, 0, 1), clamp(o.AlbedoRGB.z, 0, 1)), ap = mk3(1, 1, 1), I = mk3(0, 0, 0);
			for (int m = 0; m < 3; m++) { ph = lerp(hg(mu, .8f * G), hg(mu, -.2f * G), .4f); I += al * C * ph * expf(-od * E); C *= .6f; E *= OCC; G *= .5f; }
			float ab = 1 - expf(-o.Extinction * st); L += (I * sc + o.Emissive / o.Extinction) * (Tr * ab); Le += o.Emissive / o.Extinction * (Tr * ab); Tr *= 1 - ab; t += st;
		}
		float* p = &out[(y * W + x) * 4]; p[0] = L.x; p[1] = L.y; p[2] = L.z; p[3] = Tr; for (int k = 0; k < 3; k++) amb[(y * W + x) * 3 + k] = Le[k]; if (US > 0) cost[y * W + x] = std::min(ntex - nPix, 65535l);
	}  nt += ntex - n0; });
	FILE* f = fopen(v[4], "wb"); fwrite(out.data(), 4, out.size(), f); fclose(f); f = fopen((std::string(v[4]) + ".amb").c_str(), "wb"); fwrite(amb.data(), 4, amb.size(), f); fclose(f); printf("每個像素平均算 %.1f 次材質、%.0f 次貼圖取樣（不含找雲面以外的雲）\n", nm.load() / float(W * H), nt.load() / float(W * H)); 
	if (US > 0) { float n = W * H; f = fopen((std::string(v[4]) + ".cost").c_str(), "wb"); fwrite(cost.data(), 2, cost.size(), f); fclose(f); printf("照引擎走法（每像素）：空的 %.1f 步、問到有雲但其實沒有 %.1f 步、雲裡 %.1f 步；貼圖取樣：畫面 %.0f、往太陽 %.0f、找雲 %.0f\n", cEmpty / n, cThin / n, cIn / n, tView / n, tSh / n, (nt - tView - tSh) / n); }
	return 0;
}
