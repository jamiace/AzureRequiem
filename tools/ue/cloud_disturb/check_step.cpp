// 檢查：雲被核彈推開後，在雲外照 AzrVol_Skip 沿著一個方向走，會不會跨過雲（回傳太大就會）。
// 每個雲外的點往 16 個方向走回傳的距離，路上碰到雲（> 門檻）就算錯。沒有事件時先量一次當底：貼圖一格 42 m，本來就有一點誤差。
// 編譯：clang++ -O3 -march=native -ffast-math -std=c++17 -pthread -I../../../ue/Shaders -I../../../ue/Source check_step.cpp -o check_step；用法：check_step <雲>
#include "../cloud_vol/tex.h"
static float step(float a, float x) { return x >= a ? 1.f : 0.f; } template <class A, class B, class C, class = std::enable_if_t<std::is_arithmetic_v<A> && std::is_arithmetic_v<B> && std::is_arithmetic_v<C>>> static float lerp(A a, B b, C t) { return float(a + (b - a) * t); }
static Vol VS, VV; static Noise SH; using std::log2;
#define AZR_CPP
#define AZRV_S(u, l) VS.at(u, l, 0)
#define AZRV_V(u, l) F2(1, 1)
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_K(u, l) VV.at(u, l, 3)
#define AZRV_N(u, l) SH.at(u, l)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#include "AzrCloudVol.ush"
#include "AzrWeather/Public/Core/AzrCloudDisturb.h"
#include <random>
int main(int c, char **v)
{
	const std::string a = v[1]; VS.load(a + "/S.u8", 2048, 64, 1); VV.loadV(a); SH.load(a + "/shape.u8", 128); const float E = -32900, N = -28200;
	for (float t : {-1.f, 1.f, 3.f, 8.f, 11.f, 15.f, 30.f, 45.f, 55.f, 70.f, 90.f, 120.f, 132.f, 300.f})
	{
		azrw::CloudDisturb d{}; if (t >= 0 && !azrw::NukeHole(E, N, 1500, t, d)) continue; { auto f = [](const float *q) { return F4(q[0], q[1], q[2], q[3]); }; const float z[4] = {}; AzrDis_Set(f(d.a), f(d.b), f(z), f(z)); }
		const float R = t < 0 ? 22000 : d.a[2] * AzrDis_Hole(d.b[0]), R2 = t < 0 ? 41000 : d.a[3]; std::atomic<long> n{0}, bad{0}, deep{0}; std::atomic<long> go_{0}; std::atomic<int> worst{0};
		par(64, [&](int j) { std::mt19937 g(j * 97 + 5); std::uniform_real_distribution<float> U(0, 1); for (int i = 0; i < 6000; i++) {
			const float r = R * .5f + (R2 - R * .5f) * U(g), q = 6.2831853f * U(g); float3 m = F3(E + r * cosf(q), N + r * sinf(q), 750 + 4400 * U(g)); const float s = AzrVol_Dist(m, 10, 0); if (s > -45) continue; n++; float w = 0, far = 0;
			for (int k = 0; k < 16; k++) { float z = 1 - (k + .5f) / 8, h = sqrtf(1 - z * z), b = k * 2.399963f; const float3 D = F3(h * cosf(b), h * sinf(b), z); AzrDisDir = D; const float go = min(AzrVol_Skip(AzrVol_Dist(m, 10, 0), 20), 353.f); far += max(go, 0) / 16; for (float f : {.35f, .7f, .92f}) w = max(w, AzrVol_Dist(m + D * (go * f), 10, 0)); } AzrDisDir = F3(0, 0, 0); { long o = go_; while (!go_.compare_exchange_weak(o, o + (long)far)) {} }
			if (w > 5) bad++; if (w > 30) deep++; int W = (int)w, o = worst; while (W > o && !worst.compare_exchange_weak(o, W)) {} } });
		printf("%5.0f 秒：雲外 %ld 點，走進雲裡 5 m 以上 %.2f%%、30 m 以上 %.2f%%，最深 %d m；平均一步 %.0f m\n", t, (long)n, 100. * bad / n, 100. * deep / n, (int)worst, double(go_) / n);
	}
}
