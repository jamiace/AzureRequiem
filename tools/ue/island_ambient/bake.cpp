// 島的天光遮蔽圖：每一格往四面八方打光線，看哪些方向被島自己擋住，存成四個數（一個平均＋一個方向），材質再用自己的法線換算「看得到幾成天」。
//   出處：Ramamoorthi & Hanrahan, An Efficient Representation for Irradiance Environment Maps（SIGGRAPH 2001）；只留到一次項。
//   算式（四個數的用法同上，數值用最小平方求）：剩幾成 = v0 + 2/3 × dot(v1, 法線)。平地 v0 .5、v1 (0,0,.75)＝剛好 1；四周是海也算看得到（海映的天色，引擎的天光圖裡有）。
// 用法：bake <height.bin> <輸出.rgba> <一邊幾格> [check]。height.bin 檔頭：n、X0、Y0、dx（tools/ue/island_rock.py 產生）
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <random>
#include <thread>
#include <vector>
struct V { float x, y, z; };
static V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static V operator*(V a, float k) { return {a.x * k, a.y * k, a.z * k}; }
static float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static V nrm(V a) { return a * (1 / sqrtf(dot(a, a))); }
static V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }

static int N; static float X0, Y0, D, HM = 0; static std::vector<float> H;
static const int C = 16; static int CN; static std::vector<float> Top;      // 每 16 格一塊的最高點：光線高過這塊就整塊跳過
static float h(float x, float y) { x = (x - X0) / D; y = (y - Y0) / D; if (x < 0 || y < 0 || x >= N - 1 || y >= N - 1) return -50; const int i = int(x), j = int(y); x -= i; y -= j; const float* p = &H[size_t(i) * N + j]; return (p[0] * (1 - y) + p[1] * y) * (1 - x) + (p[N] * (1 - y) + p[N + 1] * y) * x; }      // 檔案一列＝同一個 X（北）
static V hn(float x, float y, float e) { return nrm({h(x - e, y) - h(x + e, y), h(x, y - e) - h(x, y + e), 2 * e}); }
static bool blocked(V o, V d)
{
	float t = 4; const float hd = std::max(sqrtf(d.x * d.x + d.y * d.y), 1e-3f), cell = C * D;
	for (int i = 0; i < 4000; i++)
	{
		const V p = o + d * t; if (p.z > HM && d.z >= 0) return false; if (p.z < 0) return false;
		const float fx = (p.x - X0) / cell, fy = (p.y - Y0) / cell; if (fx < 0 || fy < 0 || fx >= CN || fy >= CN) return false;
		const int cx = int(fx), cy = int(fy); const float top = Top[size_t(cy) * CN + cx];
		if (p.z > top)
		{
			const float ex = d.x > 0 ? (cx + 1 - fx) * cell / d.x : d.x < 0 ? (cx - fx) * cell / d.x : 1e9f, ey = d.y > 0 ? (cy + 1 - fy) * cell / d.y : d.y < 0 ? (cy - fy) * cell / d.y : 1e9f;
			float s = std::min(ex, ey) + .05f / hd; if (d.z < 0) s = std::min(s, (p.z - top) / -d.z + .05f); t += std::max(s, .2f); continue;
		}
		const float g = p.z - h(p.x, p.y); if (g < 0) return true; t += std::max(g * .5f, std::min(4 + t * .02f, D)) ;
	}
	return false;
}
struct Four { float v0; V v1; };
// 不用球諧的投影：山谷裡看得到的天比半球窄，只留一次項會一律偏暗 1～4%。改成對「地面法線附近 50 度以內的 13 個方向」做最小平方，存的一樣是四個數
static Four bake(V o, V n, int R, std::mt19937& g)
{
	std::uniform_real_distribution<float> U(0, 1); const float a = U(g), b = U(g); const V A = nrm(cross(fabsf(n.z) < .9f ? V{0, 0, 1} : V{1, 0, 0}, n)), B = cross(n, A); V L[13]; float on[13] = {}, wn[13] = {};
	for (int i = 0; i < 13; i++) { const float t = i ? (i < 7 ? .44f : .87f) : 0, f = 1.0471976f * i + (i < 7 ? 0 : .52f); L[i] = {sinf(t) * cosf(f), sinf(t) * sinf(f), cosf(t)}; }
	for (int k = 0; k < R; k++) { const float z = 1 - 2 * (k + a) / R, f = 6.2831853f * (k * .61803399f + b), s = sqrtf(std::max(1 - z * z, 0.f)); const V d{s * cosf(f), s * sinf(f), z}, l{dot(d, A), dot(d, B), dot(d, n)}; if (l.z < -.78f) continue; const bool see = !blocked(o, d); for (int i = 0; i < 13; i++) { const float q = dot(l, L[i]); if (q > 0) { wn[i] += q; if (see) on[i] += q; } } }      // 費氏球面：方向分得很勻
	float ma = 0, mc = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sc = 0, scc = 0; for (int i = 0; i < 13; i++) { on[i] /= std::max(wn[i], 1e-3f); ma += on[i] / 13; mc += L[i].z / 13; }
	for (int i = 0; i < 13; i++) { sa += on[i] * L[i].x; saa += L[i].x * L[i].x; sb += on[i] * L[i].y; sbb += L[i].y * L[i].y; sc += (on[i] - ma) * (L[i].z - mc); scc += (L[i].z - mc) * (L[i].z - mc); }
	const float kc = sc / scc; return {ma - kc * mc, (A * (sa / saa) + B * (sb / sbb) + n * kc) * 1.5f};
}
static float left(const Four& f, V n) { return std::min(std::max(f.v0 + dot(f.v1, n) * (2 / 3.f), 0.f), 1.f); }
template<class F> static void par(int n, F f) { std::atomic<int> j{0}; std::vector<std::thread> t; for (unsigned k = 0; k < std::max(1u, std::thread::hardware_concurrency()); k++) t.emplace_back([&] { for (int i; (i = j++) < n;) f(i); }); for (auto& x : t) x.join(); }

int main(int c, char** v)
{
	if (c < 4) return 2;
	FILE* f = fopen(v[1], "rb"); float q[3]; if (!f || fread(&N, 4, 1, f) != 1 || fread(q, 4, 3, f) != 3) return 1; X0 = q[0]; Y0 = q[1]; D = q[2]; H.resize(size_t(N) * N); if (fread(H.data(), 4, H.size(), f) != H.size()) return 1; fclose(f);
	CN = (N + C - 2) / C; Top.assign(size_t(CN) * CN, 0); for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) { const float a = H[size_t(x) * N + y]; HM = std::max(HM, a); for (int j = std::max(y - 1, 0) / C; j <= std::min(y / C, CN - 1); j++) for (int i = std::max(x - 1, 0) / C; i <= std::min(x / C, CN - 1); i++) { float& t = Top[size_t(j) * CN + i]; t = std::max(t, a); } }
	const int M = atoi(v[3]); const float S = D * (N - 1), P = S / M; std::vector<uint8_t> O(size_t(M) * M * 4); std::atomic<long> land{0};
	par(M, [&](int y) { std::mt19937 g(y); for (int x = 0; x < M; x++) { const float X = X0 + (x + .5f) * P, Y = Y0 + (y + .5f) * P, z = h(X, Y); Four r{1, {0, 0, 0}}; if (z > -8) { land++; const V n = hn(X, Y, D); r = bake(V{X, Y, std::max(z, 0.f)} + n * 3, n, 384, g); }
		const float e[4] = {r.v1.x * .5f + .5f, r.v1.y * .5f + .5f, r.v1.z * .5f + .5f, r.v0}; for (int k = 0; k < 4; k++) O[(size_t(y) * M + x) * 4 + k] = uint8_t(std::min(std::max(e[k], 0.f), 1.f) * 255 + .5f); } });
	f = fopen(v[2], "wb"); fwrite(O.data(), 1, O.size(), f); fclose(f); printf("X0 %.2f Y0 %.2f 一邊 %.2f m，%d 格，一格 %.1f m，陸地 %.0f%%\n", X0, Y0, S, M, P, 100. * land / (double(M) * M));
	if (c < 5) return 0;
	// 核對：隨機 8,000 個地面點，貼著地面直接打 1,024 條光線，法線歪約 27 度（岩縫、草叢）；和讀圖比
	const int K = 8000; std::vector<V> A; { std::mt19937 g(3); std::uniform_real_distribution<float> U(0, 1); while (int(A.size()) < K) { const float x = X0 + U(g) * S, y = Y0 + U(g) * S, z = h(x, y); if (z > 4) A.push_back({x, y, z}); } }
	struct E { float t, r, none, nz; }; std::vector<E> e(K);
	par(K, [&](int i) { std::mt19937 g(900 + i); std::uniform_real_distribution<float> U(0, 1); const V p = A[i], n = hn(p.x, p.y, D), a = nrm(cross(fabsf(n.z) < .9f ? V{0, 0, 1} : V{1, 0, 0}, n)), b = cross(n, a); const float w = 6.2831853f * U(g); const V m = nrm(n + a * (.5f * cosf(w)) + b * (.5f * sinf(w))); float on = 0, wn = 0;
		for (int k = 0; k < 1024; k++) { const float z = 1 - 2 * (k + .5f) / 1024, ph = 6.2831853f * k * .61803399f, s = sqrtf(1 - z * z); const V d{s * cosf(ph), s * sinf(ph), z}; const float q = dot(d, m); if (q <= 0) continue; wn += q; if (!blocked(p + n * 3, d)) on += q; }
		const float x = (p.x - X0) / P - .5f, y = (p.y - Y0) / P - .5f; const int X = int(floorf(x)), Y = int(floorf(y)); float r[4] = {}; for (int j = 0; j < 2; j++) for (int k = 0; k < 2; k++) { const float W = (k ? x - X : 1 - x + X) * (j ? y - Y : 1 - y + Y); const uint8_t* o = &O[(size_t(std::clamp(Y + j, 0, M - 1)) * M + std::clamp(X + k, 0, M - 1)) * 4]; for (int l = 0; l < 4; l++) r[l] += W * o[l] / 255; }
		e[i] = {on / wn, left({r[3], {r[0] * 2 - 1, r[1] * 2 - 1, r[2] * 2 - 1}}, m), 1, n.z}; });
	for (int s = 0; s < 3; s++) { const float lo = s == 0 ? .85f : s == 1 ? .6f : 0, hi = s == 0 ? 2 : s == 1 ? .85f : .6f; std::vector<float> d; double a = 0, b = 0, m = 0; for (auto& x : e) if (x.nz >= lo && x.nz < hi) { d.push_back(fabsf(x.r - x.t)); a += d.back(); b += 1 - x.t; m += x.r - x.t; } std::sort(d.begin(), d.end()); const size_t n = d.size(); if (n) printf("%s %5zu 點：不算遮蔽平均差 %.3f；讀圖平均差 %.3f、偏 %+.3f、最差 5%% 從 %.3f 起\n", s == 0 ? "緩坡（32 度以下）" : s == 1 ? "陡坡（32～53 度）" : "崖壁（53 度以上）", n, b / n, a / n, m / n, d[n * 95 / 100]); }
	return 0;
}
