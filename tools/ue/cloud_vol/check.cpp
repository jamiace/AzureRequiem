// 同一塊天空從不同高度看，是不是同一片雲。量法和審查的「雲換掉檢查_原型.py」一樣：固定地面一塊 8×16 km，每一柱雲的透光，和 400 ft 看到的比。
// 用法：check <資料夾>。直接編譯 ue/Shaders/AzrCloudVol.ush。相關低於 .95 或對調超過 2% 結束碼 1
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
int main(int, char **v)
{
	std::string d = v[1]; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d); const int W = 256, H = 128; const float ft[] = {400, 3000, 5000, 7000, 10000, 20000, 30000}; std::vector<double> T0; int bad = 0;
	for (float f : ft)
	{
		std::vector<double> T(W * H); float3 cam = F3(10000, -30000, f * .3048f); par(H, [&](int y) { for (int x = 0; x < W; x++) { double od = 0; for (float z = AZRV_Z0; z < AZRV_Z0 + AZRV_H; z += 16) { float3 m = F3(2000 + 16000.f * x / W, -26000 + 8000.f * y / H, z); float pix = length(m - cam) * tanf(25 * M_PI / 180) * 2 / 1080; float2 q = AzrVol_FineP(m, AzrVol_Dist(m, pix, 0), pix, 0); od += AzrVol_Ext(q.x, pix, m.z, AzrVol_Den(m, pix, 0), q.y) * 16; } T[y * W + x] = exp(-od); } });
		if (T0.empty()) T0 = T; double a = 0, b = 0, aa = 0, bb = 0, ab = 0, fl = 0, cl = 0; int n = W * H; for (int i = 0; i < n; i++) { a += T0[i]; b += T[i]; aa += T0[i] * T0[i]; bb += T[i] * T[i]; ab += T0[i] * T[i]; fl += fabs(T0[i] - T[i]) > .5; cl += T[i] < .5; }
		double c = (ab / n - a / n * b / n) / sqrt((aa / n - a / n * a / n) * (bb / n - b / n * b / n)); printf("%6.0f ft  有雲 %.3f  對調 %.4f  相關 %.4f\n", f, cl / n, fl / n, c); if (c < .95 || fl / n > .02) bad = 1;
	}
	return bad;
}
