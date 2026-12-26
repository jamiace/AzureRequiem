// 遠處假雲（AzrCloudPass.usf）在海平線上有沒有留縫，照遊戲的算法離線算。要和 AzrP_FarM、AuxCS 一起改
// 用法：far_fake <資料夾（S V D K shape .u8）> <MaxKm> <0 先平均再判斷（舊）｜1 先判斷再平均（新）｜2 逐 60 m 讀原尺寸（標準答案）> <除數：舊 250、新 700> <雲底高度：舊 700、新 2700>
#include "tex.h"
#define AZR_CPP
static Vol VS, VV; static Noise SH;
#define AZRV_S(u, l) VS.at(u, l, 0)
#define AZRV_V(u, l) F2(VV.at(u, l, 0), VV.at(u, l, 1))
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_N(u, l) SH.at(u, l)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#include "../../../ue/Shaders/AzrCloudVol.ush"
int main(int n, char **v)
{
	std::string d = v[1]; const float MaxM = atof(v[2]) * 1000, R = 6360000; const int mode = atoi(v[3]); const float DN = n > 4 ? atof(v[4]) : 250; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d);
	Vol A; A.nx = 1024; A.nz = 32; A.ch = 1;
	for (int M = 0; M < 4; M++) { int s = 1024 >> M, h = 32 >> M; std::vector<uint8_t> b((size_t)s * s * h);
		par(h, [&](int z) { for (int y = 0; y < s; y++) for (int x = 0; x < s; x++) { float a;
			if (mode == 0) { float s_ = VS.at(F3((x + .5f) / s, (y + .5f) / s, (z + .5f) / h), M + 1.f, 0) * 640 - 384; a = smoothstep(-60, 60, s_); }
			else { const int k = std::min(2 << M, 8), K = (2 << M) / k; float q = 0; const uint8_t *S = VS.m[0].data(); for (int c = 0; c < k; c++) for (int e = 0; e < k; e++) for (int f = 0; f < k; f++) q += smoothstep(-60, 60, S[((size_t)((z * k + c) * K + K / 2) * 2048 + (y * k + e) * K + K / 2) * 2048 + (x * k + f) * K + K / 2] * (640.f / 255) - 384); a = q / (k * k * k); }
			b[((size_t)z * s + y) * s + x] = a * 255 + .5f; } });
		double m = 0; for (auto c : b) m += c; printf("  縮小 %d 層：雲佔 %.4f\n", M, m / 255 / b.size()); A.m.push_back(std::move(b)); }
	const float P[][2] = {{5298, -4064}, {33117, 52493}, {-20000, 10000}, {30000, -40000}, {-60000, -30000}};
	for (float ft : {1000.f, 4921.f, 9000.f}) { std::vector<float> q; int none = 0; double av[4] = {0, 0, 0, 0}; const float h = ft * .3048f, dip = acosf(R / (R + h)), Far = std::max(MaxM, sqrtf(12720000.f * h) + sqrtf(12720000.f * (n > 5 ? atof(v[5]) : 700)) + 30000);
		for (auto &p : P) { const int N = 360, E = 21; std::vector<float> low(N, 9), Tm(N * 4, 0);
			par(N, [&](int a) { float az = a * M_PI / 180, sa = sinf(az), ca = cosf(az);
				for (int e = 0; e < E; e++) { float el = -dip + (e * .05f + .01f) * M_PI / 180, t = 300, tau = 0; const float fk = 120000;
					while (t < Far && tau < 6) { float z = h + t * sinf(el) + t * t * cosf(el) * cosf(el) / (2 * R); if (z > 5308 && (el > 0 || t > -2 * R * el)) break; if (z < 700 || z > 5308) { t += 200; continue; }
						if (t > fk && mode == 2) { float tq = t + 30, zq = h + tq * sinf(el) + tq * tq * cosf(el) * cosf(el) / (2 * R); tau += smoothstep(-60, 60, VS.at(AzrVol_Uvw(F3(p[0] + tq * sa, p[1] + tq * ca, zq)), 0, 0) * 640 - 384) * 60 * .02f; t += 60; continue; }
						if (t > fk) { float tq = t + 600, zq = h + tq * sinf(el) + tq * tq * cosf(el) * cosf(el) / (2 * R); tau += A.at(AzrVol_Uvw(F3(p[0] + tq * sa, p[1] + tq * ca, zq)), log2f(std::max(tq * .00074f, 250.f) / (2 * AZRV_VOX)), 0) * 1200 / DN; t += 1200; continue; }
						float s = AzrVol_Dist(F3(p[0] + t * sa, p[1] + t * ca, z), t * .00074f, 0); if (s > 0) { tau = 9; break; } t += std::max(-s * .9f, std::max(20.f, t * .0007f)); }
					if (tau > .7f && low[a] > 8) low[a] = e * .05f; if (e < 16) Tm[a * 4 + e / 4] += expf(-tau) / 4; } });
			for (int a = 0; a < N; a++) { if (low[a] > 8) none++; else q.push_back(low[a]); for (int i = 0; i < 4; i++) av[i] += Tm[a * 4 + i] / N / 5; } }
		std::sort(q.begin(), q.end()); printf("%5.0f ft 畫到 %3.0f km：最低的雲離海平線 中位數 %.2f、最差一成 %.2f 度；一度內沒雲的方向 %.1f%%；透光（0～.2、～.4、～.6、～.8 度）%.2f %.2f %.2f %.2f\n", ft, Far / 1000, q.size() ? q[q.size() / 2] : 9, q.size() ? q[q.size() * 9 / 10] : 9, none / 18.f, av[0], av[1], av[2], av[3]); fflush(stdout); }
}
