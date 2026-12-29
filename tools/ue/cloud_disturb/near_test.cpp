// 檢查 AzrDis_Beside：離算過的那一點 200 m（AZRD_NEAR）以內用推的，和整支重算差多少。
// 編譯：clang++ -O2 -std=c++17 -Iue/Shaders -Iue/Source tools/ue/cloud_disturb/near_test.cpp -o /tmp/near_test
#include "../cloud_vol/tex.h"
#define AZR_CPP
#define AZRV_ARGS int _
#define AZRV_STATIC static
#include <random>
#include <cstdio>
#include "AzrWeather/Public/Core/AzrCloudDisturb.h"
#include "AzrCloudDisturb.ush"
int main()
{
	std::mt19937 R(1); std::uniform_real_distribution<float> U(0, 1); auto f4 = [](const float* q) { return F4(q[0], q[1], q[2], q[3]); }; const float z4[4] = {};
	for (bool bEdge : {false, true}) for (float t : {1.f, 3.f, 5.f, 10.f, 20.f, 45.f, 100.f, 200.f})
	{
		azrw::CloudDisturb d{}; if (!azrw::NukeHole(0, 0, 1500, t, d)) continue; AzrDis_Set(f4(d.a), f4(d.b), f4(z4), f4(z4));
		long n = 0, all = 0; double cs = 0, sum = 0, big = 0, cut = 0, gain = 0;
		for (int i = 0; i < 600000; i++)
		{
			const float r = sqrtf(U(R)) * d.a[3], q = U(R) * 6.2832f, a = U(R) * 6.2832f, u = U(R), z = U(R) < .7f ? 1000 + U(R) * 4000 : 5400 + U(R) * 3000; const float3 m = F3(r * cosf(q), r * sinf(q), z);
			AzrDisPt o = AzrDis_One(AzrDisA[0], AzrDisB[0], F2(m.x, m.y), z > AZRD_HIGH); all++; if (o.calm <= 0) continue; if ((o.calm < 1) != bEdge) continue; const float l = u * AZRD_NEAR * o.calm; const float3 p = F3(m.x + l * cosf(a), m.y + l * sinf(a), z); const AzrDisPt x = AzrDis_One(AzrDisA[0], AzrDisB[0], F2(p.x, p.y), z > AZRD_HIGH); const float e = sqrtf(o.d.x * o.d.x + o.d.y * o.d.y) / r;
			const AzrDisPt b = AzrDis_Beside(o, F2(p.x - m.x, p.y - m.y), F2(cosf(q), sinf(q)), e); const double k = sqrt(pow(b.d.x - x.d.x, 2) + pow(b.d.y - x.d.y, 2) + pow(b.d.z - x.d.z, 2)); n++; sum += k; big = std::max(big, k); cs += fabsf(b.cut - x.cut); cut = std::max(cut, (double)fabsf(b.cut - x.cut)); gain = std::max(gain, (double)fabsf(b.gain - x.gain));
		}
		cs /= std::max(n, 1L); printf("%s%4.0f 秒：圈裡 %2.0f%% 用得上；位移差 平均 %.2f m、最大 %.1f m；削的深度最多差 %.2f m；濃度最多差 %.3f 倍；削的深度平均差 %.1f m\n", bEdge ? "上層雲洞邊" : "", t, 100. * n / all, sum / std::max(n, 1L), big, cut, gain, cs);
	}
}
