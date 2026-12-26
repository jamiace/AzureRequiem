// 離線核對 azr.CloudShadowAlong：雲影圖順光方向少畫格子，查出來和每點自己往太陽走差多少，並和原本的圖比。
//   編同一份 ue/Shaders/AzrSeaShadow.ush（AzrSea_Tau、AzrSM_At、AzrSM_Rot）；只算低雲，不含中層雲、卷雲。
// 編譯（在 tools/ue/sunlight）：clang++ -DAZR_VOL -pthread -std=c++17 -O3 -march=native -ffast-math -I../../../ue/Shaders -I../../../ue/Source -I. ../cloud_pass/shadow_along.cpp -o /tmp/shadow_along
// 用法：shadow_along <有 S.u8、V.u8、D.u8、K.u8、shape.u8 的資料夾> [幾點] [順光方向多畫幾倍，遊戲用 2]
#define main old_main
#include "render.cpp"
#undef main
template <class A, class B, class C> float clamp(A a, B b, C c) { return a < b ? b : a > c ? c : a; }
#include "AzrSeaShadow.ush"
#include <random>
static float Lit(float3 M, float3 L) { return AzrSea_Through(AzrSea_Tau(M, L, 0), L.z); }
// 查一點：畫出旁邊四格再內插（同貼圖的雙線性）
static float Map(float2 p, float3 L, float S, int Nx, int Ny, float Turn)
{
	float2 q = AzrSM_Rot(p, Turn); float x = (q.x / S + .5f) * Nx - .5f, y = (q.y / S + .5f) * Ny - .5f, i = std::floor(x), j = std::floor(y), v = 0; float4 Sq = {0, 0, S, Turn};
	for (int k = 0; k < 4; k++) { float a = i + (k & 1), b = j + (k >> 1); v += Lit(AzrSM_At(F2((a + .5f) / Nx, (b + .5f) / Ny), Sq, L), L) * (1 - std::fabs(x - a)) * (1 - std::fabs(y - b)); }
	return v;
}
int main(int c, char** v)
{
	std::string a = v[1]; const int n = c > 2 ? atoi(v[2]) : 60000; const float Over = c > 3 ? atof(v[3]) : 2; VS.load(a + "/S.u8", 2048, 64, 1); VV.loadV(a); SH.load(a + "/shape.u8", 128);
	const float Sz[3] = {AZRSM_S0, AZRSM_S1, AZRSM_S2}; const int Px[3] = {4096, 2048, 2048};
	printf("仰角 方位 圈 | 格數剩 | 和逐步走差（平均、99%%、最大）原本 → 省格\n");
	for (float el : {2.f, 5.f, 10.f, 15.f, 30.f, 50.f}) for (float az : {20.f, 250.f}) for (int l = 0; l < 3; l++)
	{
		const float e = el * PI / 180, z = az * PI / 180; const float3 L = float3(cosf(e) * cosf(z), cosf(e) * sinf(z), sinf(e));      // 東、北、上
		const int A = std::min(64, std::max(10, int(std::ceil(L.z * 64 * Over)))), Q = int(std::lround(z / 6.2831853f * 4096)) & 4095; const float Turn = A < 64 ? A + 128 * Q : 0;
		std::vector<float> d0(n), d1(n);
		tx::par(64, [&](int t) { std::mt19937 r(t * 7 + l); std::uniform_real_distribution<float> U(-.42f, .42f);
			for (int k = t; k < n; k += 64) { float2 p = F2(U(r) * Sz[l], U(r) * Sz[l]); const float h = AZRSM_ZA / L.z, w = Lit(F3(p.x - L.x * h, p.y - L.y * h, 0), L);
				d0[k] = std::fabs(Map(p, L, Sz[l], Px[l], Px[l], 0) - w); d1[k] = std::fabs(Map(p, L, Sz[l], Px[l] * A / 64, Px[l], Turn) - w); } });
		auto st = [&](std::vector<float>& d) { double m = 0; for (float x : d) m += x; std::sort(d.begin(), d.end()); printf(" %.4f %.3f %.3f", m / n, d[size_t(n * .99)], d.back()); };
		printf("%4.0f %4.0f  %d | %.3f |", el, az, l, A / 64.f); st(d0); printf("  →"); st(d1); printf("\n"); fflush(stdout);
	}
}
