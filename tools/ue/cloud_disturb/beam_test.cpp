// 檢查光束推雲的一格（AzrCloudBeam.ush 的 AzrBm_Cell）：往外走時，讀到的「推開以前的位置」要一路變大、不折回；圓柱裡面的雲不會被推到外面；網格邊界以外不動
// 編譯：clang++ -O2 -std=c++17 -Iue/Shaders -Iue/Source tools/ue/cloud_disturb/beam_test.cpp -o /tmp/beam_test
#define AZR_CPP
#include <cmath>
#include <cstdio>
#include <algorithm>
struct float2 { float x, y; }; struct float3 { float x, y, z; };
static float saturate(float x) { return std::min(std::max(x, 0.f), 1.f); } static float lerp(float a, float b, float t) { return a + (b - a) * t; } static float clamp(float x, float a, float b) { return std::min(std::max(x, a), b); } static float smoothstep(float a, float b, float x) { const float t = saturate((x - a) / (b - a)); return t * t * (3 - 2 * t); }
using std::sqrt; template <class A, class B> static float max(A a, B b) { return float(a) > float(b) ? float(a) : float(b); }
#define AZRP_BEAMGEN 1
template <class A, class B, class C> static float3 F(A a, B b, C c) { return {float(a), float(b), float(c)}; }
#define float3(a, b, c) F(a, b, c)
#include "AzrCloudBeam.ush"
#undef float3
int main()
{
	int bad = 0; for (float s : {0.f, 500.f, 3000.f, 9000.f, 25000.f}) for (float S : {0.f, 400.f})
	{
		const float rho = AzrBm_Rho(s); float was = -1; for (float y = .5f * S; y < .5f * S + AZRB_HALF; y += 5) { const float3 c = AzrBm_Cell(s, y, 0, S, 30480, float2{0, 1}); const float from = y + c.x - .5f * S; if (from < was - .01f) { bad++; printf("折回 s %.0f y %.0f\n", s, y); } if (c.z < 0 && from < rho - .5f) { bad++; printf("圓柱裡的雲跑到外面 s %.0f y %.0f 讀 %.1f\n", s, y, from); } was = from; }
		const float3 e = AzrBm_Cell(s, .5f * S + AZRB_HALF - 1, 0, S, 30480, float2{0, 1}); if (std::fabs(e.x) + std::fabs(e.y) > .5f) { bad++; printf("網格邊還在動 s %.0f：%.2f %.2f\n", s, e.x, e.y); }
	}
	printf(bad ? "沒過：%d\n" : "過\n", bad); return bad != 0;
}
