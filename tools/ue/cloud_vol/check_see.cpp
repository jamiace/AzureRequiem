// 自己的繪製步驟（AzrCloudPass.usf）把「看不出來的小鼓包」整層跳過不讀：量少讀幾成、濃度差多少。用法：check_see <資料夾（要有 S、V、D、K、shape .u8）>
// 差＝同一點兩種算法的濃度差 ÷ 最濃的濃度；門檻 K＝起伏小於雲邊寬度的幾成就不讀。只取雲面附近（真的會取樣的地方）的點
#include "tex.h"
#include <random>
#define AZR_CPP
static Vol VS, VV; static Noise SH; static thread_local int G; static thread_local float SEE;
#define AZRV_S(u, l) VS.at(u, l, 0)
#define AZRV_V(u, l) F2(VV.at(u, l, 0), VV.at(u, l, 1))
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_K(u, l) VV.at(u, l, 3)
#define AZRV_N(u, l) (G++, SH.at(u, l))
#define AZRV_ARGS int _
#define AZRV_PASS 0
#define AZRV_SEE(pix) (SEE * AzrVol_Soft(pix))
static inline float AzrVol_Soft(float pix);
#include "../../../ue/Shaders/AzrCloudVol.ush"
int main(int, char **v)
{
	std::string d = v[1]; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d);
	for (float pix : {1.f, 1.5f, 2.f, 3.f, 4.f, 6.f, 9.f, 14.f, 22.f}) for (float K : {.02f, .05f, .1f, .2f})
	{
		std::mt19937 r(7); std::uniform_real_distribution<float> U(0, 1); double g0 = 0, g1 = 0, e = 0, ep = 0; int n = 0, big = 0; float mx = 0;
		while (n < 40000)
		{
			float3 m = F3(4000 + 30000 * U(r), -40000 + 30000 * U(r), 700 + 4608 * U(r)); float s = AzrVol_Dist(m, pix, 0); if (s < -55 || s > 120) continue; n++;
			float den = AzrVol_Den(m, pix, 0); SEE = 0; G = 0; float2 a = AzrVol_FineP(m, s, pix, 0); g0 += G; SEE = K; G = 0; float2 b = AzrVol_FineP(m, s, pix, 0); g1 += G;
			float q = fabs(AzrVol_Ext(a.x, AzrVol_Soft(pix), m.z, den, a.y) - AzrVol_Ext(b.x, AzrVol_Soft(pix), m.z, den, b.y)) / AZRV_EXT; e += q; mx = max(mx, q); big += q > .05; ep += fabs(a.y - b.y);
		}
		printf("像素 %4.1f m  門檻 %.2f  雜訊 %.2f → %.2f 次  濃度平均差 %.4f  差超過 5%% 的點 %.4f  最大 %.3f  凹縫差 %.2f m\n", pix, K, g0 / n, g1 / n, e / n, double(big) / n, mx, ep / n);
	}
}
