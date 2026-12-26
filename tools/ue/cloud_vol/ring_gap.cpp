// 海平線一整圈有沒有「沒有雲的空帶」（導演 12-25 09:55 否決過）。直接編譯 ue/Shaders/AzrCloudVol.ush，讀的是遊戲用的同一份雲
// 用法：ring_gap <資料夾（S、V、D、K、shape .u8）> [最遠畫到幾 km，預設 190，要和 azr.CloudPass 的 MaxKm 一樣]。沒過結束碼 1
//   缺口＝海平線上下 1 度內一朵雲都沒有的方向，連續幾度；超過 5 度不過【提案】
//   縫＝最低的雲和海平線之間隔幾度（每個方向取最低那一朵，再取中位數）；超過 0.1 度不過【提案】。只算幾何，沒有算空氣把遠雲洗白多少
#include "tex.h"
#define AZR_CPP
static Vol VS, VV; static Noise SH;
#define AZRV_S(u, l) VS.at(u, l, 0)
#define AZRV_V(u, l) F2(VV.at(u, l, 0), VV.at(u, l, 1))
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_K(u, l) VV.at(u, l, 3)
#define AZRV_N(u, l) SH.at(u, l)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#include "../../../ue/Shaders/AzrCloudVol.ush"
int main(int n, char **v)
{
	std::string d = v[1]; const float Far = (n > 2 ? atof(v[2]) : 190) * 1000, R = 6360000; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d); int bad = 0;
	const float P[][2] = {{5298, -4064}, {33117, 52493}, {-20000, 10000}, {30000, -40000}, {-60000, -30000}};      // 東、北（m）：操控版起點、並排機位、另外三處
	for (auto &p : P) for (float ft : {1000.f, 4921.f, 10000.f, 20000.f})
	{
		const int A = 360, E = 41; std::vector<float> low(A, 9); const float h = ft * .3048f, dip = acosf(R / (R + h));
		par(A, [&](int a) {
			float az = a * M_PI / 180; for (int e = 0; e < E && low[a] > 8; e++)      // 從海平線下 1 度往上找第一朵
			{
				float el = -dip + (e - 20) * .05f * M_PI / 180, t = 300; if (e < 20) continue;      // 海平線以下是海面，被海擋住的雲不算
				while (t < Far) { float z = h + t * sinf(el) + t * t * cosf(el) * cosf(el) / (2 * R); if (z > AZRV_Z0 + AZRV_H && el > 0) break; if (z < AZRV_Z0 || z > AZRV_Z0 + AZRV_H) { t += 200; continue; } float s = AzrVol_Dist(F3(p[0] + t * sinf(az), p[1] + t * cosf(az), z), t * .00074f, 0); if (s > 0) { low[a] = (e - 20) * .05f; break; } t += max(-s * .9f, max(20.f, t * .0007f)); }
			}
		});
		int run = 0, best = 0, at = 0; for (int i = 0; i < 2 * A; i++) { run = low[i % A] > 8 ? run + 1 : 0; if (run > best) { best = run; at = i % A; } } best = std::min(best, A); std::vector<float> q; for (float x : low) if (x < 8) q.push_back(x); std::sort(q.begin(), q.end()); float med = q.empty() ? 9 : q[q.size() / 2]; bool ok = best <= 5 && med <= .1f; bad |= !ok;
		printf("東 %6.0f 北 %6.0f %6.0f ft：最長缺口 %3d 度（到方位 %3d）、雲和海平線的縫中位數 %.2f 度 %s\n", p[0], p[1], ft, best, at, med, ok ? "通過" : "不通過"); fflush(stdout);
	}
	return bad;
}
