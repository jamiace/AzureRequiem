// 離線核對 azr.CloudPass.HighTab：低雲上面的中層雲、卷雲擋掉幾成陽光，改讀 1024×1024×4 層的圖，和直接算（AzrHi_Through，真正的 AzrCloudVolHigh.ush）差多少。
// 編譯（在 tools/ue/sunlight）：clang++ -DAZR_VOL -pthread -std=c++17 -O3 -march=native -ffast-math -w -I../../../ue/Shaders -I../../../ue/Source -I. ../cloud_pass/high_tab.cpp -o /tmp/high_tab
// 用法：high_tab <有 shape.u8、Hi.u8、Hi2.u8 的資料夾>
#define main old_main
#include "render.cpp"
#undef main
#include <random>
static const float ZR = 1800, SZ = 245760;      // 同 AzrCloudPass.usf 的 AZRP_THRZ、AZRP_THRM
int main(int, char** v)
{
	const std::string A = v[1]; SH.load(A + "/shape.u8", 128); HI.load(A + "/Hi.u8"); HI2.load(A + "/Hi2.u8");
	printf("分布 仰角 | 差：平均、99%%、最大 | 太陽多走 .012 度（一輪 16 格裡最舊的那排，太陽 10 倍速）：平均、99%%\n");
	for (float K : {1.f, 2.f, 3.f}) for (float el : {2.f, 5.f, 10.f, 20.f, 45.f})
	{
		auto dir = [](float el) { float e = el * PI / 180, z = 250 * PI / 180; return float3(cosf(e) * cosf(z), cosf(e) * sinf(z), sinf(e)); };
		const float3 L = dir(el), L1 = dir(el - .012f); std::vector<float> T(size_t(N) * N * 4); std::atomic<int> job{0}; std::vector<std::thread> th;
		for (int t = 0; t < 4; t++) th.emplace_back([&] { for (int y; (y = job++) < N;) for (int k = 0; k < 4; k++) for (int x = 0; x < N; x++) { const float z = 700 + 3800.f / 3 * k, g = (ZR - z) / std::max(L.z, .06f); T[(size_t(k) * N + y) * N + x] = AzrHi_Through(F3((x + .5f) / N * SZ - L.x * g, (y + .5f) / N * SZ - L.y * g, z), L, K); } }); for (auto& t : th) t.join();
		std::mt19937 r(3); std::uniform_real_distribution<float> U(0, 1); std::vector<float> d[2]; double s[2] = {};
		for (int i = 0; i < 40000; i++)
		{
			const float3 m = F3(30000 + U(r) * 180000, 30000 + U(r) * 180000, 150 + 4350 * U(r));
			for (int q = 0; q < 2; q++) { const float3 l = q ? L1 : L; const float g = (ZR - m.z) / std::max(l.z, .06f), x = (m.x + l.x * g) / SZ * N - .5f, y = (m.y + l.y * g) / SZ * N - .5f; const int X = int(floorf(x)), Y = int(floorf(y)); const float a = x - X, b = y - Y; auto t = [&](int i, int j) { const float w = min(max((m.z - 700) / (3800.f / 3), 0.f), 3.f); const int k = std::min(int(w), 2); const size_t o = size_t(j & (N - 1)) * N + (i & (N - 1)); return T[o + size_t(N) * N * k] * (1 - w + k) + T[o + size_t(N) * N * (k + 1)] * (w - k); };
				const float e = std::fabs((t(X, Y) * (1 - a) + t(X + 1, Y) * a) * (1 - b) + (t(X, Y + 1) * (1 - a) + t(X + 1, Y + 1) * a) * b - AzrHi_Through(m, l, K)); d[q].push_back(e); s[q] += e; }
		}
		for (auto& a : d) std::sort(a.begin(), a.end()); const size_t n = d[0].size();
		printf("%3.0f %5.0f | %.4f %.3f %.3f | %.4f %.3f\n", K, el, s[0] / n, d[0][n * 99 / 100], d[0].back(), s[1] / n, d[1][n * 99 / 100]); fflush(stdout);
	}
}
