// 中層雲往太陽的遮光：真正的 AzrCloudMidTau.ush 當 C++ 編譯，和 1,200 點的標準答案比。用法見 run.sh
#include "pre.inc"
#include <algorithm>
#include <atomic>
#include <memory>
#include <random>
#define LOOP
static thread_local long g_step = 0;      // 算圖時走了幾步
#define AZRM_COUNT g_step++;
static inline float length(float3 a) { return sqrtf(a.x * a.x + a.y * a.y + a.z * a.z); }
struct MidTex;
static float midTau(const MidTex&, float3);
#define AZRM_ARGS const MidTex& MT, float HiKind
#define AZRM_PASS MT, HiKind
#define AZRM_TAU(u) midTau(MT, u)
#include "AzrCloudMidTau.ush"
// 立體圖：要到才算、算過就記著（整張四百多萬格不用全算）。中心搬到離鏡頭最近的那一圈，和遊戲一樣
struct MidTex { float HiKind; float3 L; float2 Cam; std::vector<std::atomic<float>> v; std::atomic<long> Cells{0}, Gated{0}; int nz;
	MidTex(float K, float3 l, float2 c) : HiKind(K), L(l), Cam(c), v(size_t(512) * 512 * int(AzrMid_Depth(K))), nz(int(AzrMid_Depth(K))) { for (auto& a : v) a = -1; }
	float at(int x, int y, int z) { x &= 511; y &= 511; std::atomic<float>& c = v[(size_t(z) * 512 + y) * 512 + x]; float r = c; if (r >= 0) return r; const int k = AzrMid_Lays(HiKind) > 1 && z >= 28 ? 1 : 0; const AzrMidLay Y = AzrMid_Lay(k, HiKind);
		float2 u{(x + .5f) / 512, (y + .5f) / 512}, uc = AzrMid_ToUv(Cam.x, Cam.y, Y); u.x += roundf(uc.x - u.x); u.y += roundf(uc.y - u.y); r = AzrMid_Bake(k, u, z - Y.z.x + .5f, L, 400, HiKind); c = r; Cells++; Gated += r == 0; return r; } };
static float midTau(const MidTex& C, float3 u) { MidTex& T = const_cast<MidTex&>(C); float x = (u.x - floorf(u.x)) * 512 - .5f, y = (u.y - floorf(u.y)) * 512 - .5f, z = u.z * T.nz - .5f; int X = floorf(x), Y = floorf(y), Z = floorf(z); float r = 0; for (int c = 0; c < 8; c++) { int i = c & 1, j = c >> 1 & 1, k = c >> 2; float w = (i ? x - X : 1 - x + X) * (j ? y - Y : 1 - y + Y) * (k ? z - Z : 1 - z + Z); if (w > 1e-4f) r += w * T.at(X + i, Y + j, std::min(std::max(Z + k, 0), T.nz - 1)); } return r; }
static float R_(float3 m, float3 L, float K) { return L.z < 0 ? min(AzrMid_D(L), (m.z - AzrHi_Lo(K)) / -L.z) : min(AzrMid_D(L), (AzrHi_Hi(K) - m.z) / max(L.z, .005f)); }
static float Ref(float3 m, float3 L, float K) { const float R = R_(m, L, K); float e = 0; for (int i = 0; i < 1200; i++) { const float h = R * (i + .5f) / 1200; const float px = max(15.f, min(h * .03f, (float)AZRV_VOX)); e += AzrHi_MidExt(m + L * h, 40 + 4 * AzrHi_Vp(px), 2 * AzrHi_Vp(px), K); } return e * R / 1200; }
static float Old(float3 m, float3 L, float K) { const float D = AzrMid_D(L), R = min(D, (AzrHi_Hi(K) - m.z) / max(L.z, .005f)); float e = 0; for (int i = 0; i < 16; i++) { const float a = i / 16.f, b = (i + 1) / 16.f, h = R * .5f * (a * a + b * b), run = R * (b * b - a * a); const float3 q = m + L * h + AzrVol_Cone(L, h, D); if (q.z > AzrHi_Hi(K) || q.z < AzrHi_Lo(K) - 200) break; e += AzrHi_LightExt(q, L, run, max(15.f, min(h * .03f, (float)AZRV_VOX)), K) * run; } return e; }
int main(int, char** v) {
	const std::string A = v[1]; SH.load(A + "/shape.u8", 128); HI.load(A + "/Hi.u8"); HI2.load(A + "/Hi2.u8"); const float K = atof(v[2]); const float els[] = {45, 20, 10, 5, 2, .5f, 0, -1}; std::string out[8]; const int N = 800;
	tx::par(8, [&](int q) { std::mt19937 g(5 + q); std::uniform_real_distribution<float> U(0, 1); const float el = els[q], az0 = U(g) * 6.2832f; char s[600];
		auto l = [&](float el) { const float e = el * .0174533f; return float3(cosf(e) * cosf(az0), cosf(e) * sinf(az0), sinf(e)); }; const float3 L = l(el), L2 = l(el + .042f);      // .042 度＝太陽每分鐘 2.5 度、64 格一輪走的角度
		// 看得見的雲面：鏡頭 1,000 m 高往上看，沿視線累積到 .1～1 光學厚度的那一點。仰角 2～30 度，偏低
		std::vector<float3> P; std::vector<char> far; const float2 C{U(g) * 90000, U(g) * 90000};
		while (P.size() < N) { const float az = U(g) * 6.2832f, e = (2 + 28 * U(g) * U(g)) * .0174533f; const float3 c(C.x + U(g) * 3e4f, C.y + U(g) * 3e4f, 1000), d(cosf(e) * cosf(az), cosf(e) * sinf(az), sinf(e)); float t = (AzrHi_Lo(K) - 1000) / d.z, t1 = (AzrHi_Hi(K) - 1000) / d.z, st = (t1 - t) / 400, tau = 0, want = .1f + .9f * U(g); for (; t < t1; t += st) { const float3 m = c + d * t; tau += AzrHi_MidExt(m, 40, 0, K) * st; if (tau > want) { P.push_back(m); far.push_back(t > 40000); break; } } }
		auto T0 = std::make_unique<MidTex>(K, L, C), T1 = std::make_unique<MidTex>(K, L2, C); std::vector<float> r, o, n, n1; for (auto& m : P) { r.push_back(exp(-Ref(m, L, K))); o.push_back(exp(-Old(m, L, K))); const float3 rel(15, 0, 0); n.push_back(exp(-AzrMid_Tau(m, rel * 1e6f, 1e-6f, L, false, *T0, K))); n1.push_back(exp(-AzrMid_Tau(m, rel * 1e6f, 1e-6f, L, false, *T1, K))); }
		auto say = [&](const char* nm, const std::vector<float>& x, int only) { std::vector<float> E; double e = 0, b = 0; int a[4] = {}; for (int i = 0; i < N; i++) { if (only >= 0 && far[i] != only) continue; const float d = x[i] - r[i]; E.push_back(fabsf(d)); e += fabsf(d); b += d; a[0] += r[i] < .2f; a[1] += x[i] < .2f; a[2] += r[i] > .8f; a[3] += x[i] > .8f; } const int M = E.size(); if (!M) return; std::sort(E.begin(), E.end()); snprintf(s, 600, "  %-20s 平均差 %.3f 偏 %+.3f 最差 5%% 從 %.3f 起｜剩不到 2 成 標準 %.1f%% 這個 %.1f%%｜超過 8 成 標準 %.1f%% 這個 %.1f%%\n", nm, e / M, b / M, E[M * 95 / 100], 100. * a[0] / M, 100. * a[1] / M, 100. * a[2] / M, 100. * a[3] / M); out[q] += s; };
		snprintf(s, 600, "分布 %.0f 太陽 %.1f 度\n", K, el); out[q] = s; say("原本", o, -1); say("改讀立體圖", n, -1); say("原本（40 km 外）", o, 1); say("改讀（40 km 外）", n, 1);
		std::vector<float> E; double e = 0; for (int i = 0; i < N; i++) { E.push_back(fabsf(n[i] - n1[i])); e += E.back(); } std::sort(E.begin(), E.end()); snprintf(s, 600, "  一輪更新跳多少：平均 %.4f、最多的 5%% 從 %.3f 起、最多 %.3f\n", e / N, E[N * 95 / 100], E[N - 1]); out[q] += s; });
	for (auto& o : out) printf("%s", o.c_str());
	// 算一格平均走幾步（一步 1～4 次讀分布圖，有雲再加兩次雜訊）。沒有雲的格子讀一次就跳過
	for (float el : {45.f, 10.f, 2.f}) { std::mt19937 g(1); std::uniform_real_distribution<float> U(0, 1); const float3 L(cosf(el * .0174533f), 0, sinf(el * .0174533f)); const int M = 20000; std::vector<float3> P; for (int i = 0; i < M; i++) P.push_back(float3(U(g), U(g), U(g))); std::atomic<long> st{0}, z{0};
		tx::par(M, [&](int i) { const int d = int(P[i].z * AzrMid_Depth(K)), k = AzrMid_Lays(K) > 1 && d >= 28; g_step = 0; AzrMid_Bake(k, float2{P[i].x, P[i].y}, d - AzrMid_Lay(k, K).z.x + .5f, L, 40, K); st += g_step; z += g_step == 0; }); const double cells = 512. * 512 * AzrMid_Depth(K) / 64; printf("分布 %.0f 太陽 %2.0f 度：%.0f%% 的格子不用算，平均一格 %.1f 步；一格畫面更新 %.0f 千格，共 %.1f 百萬步\n", K, el, 100. * z / M, double(st) / M, cells / 1e3, cells * st / M / 1e6); }
}
