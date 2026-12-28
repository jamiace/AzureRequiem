// 核對「碰不到核彈的那一段照平常省著算」：AzrDis_Span 說碰不到的地方，換座標、削、加濃都要剛好是「沒有事件」。
//   編譯：clang++ -O2 -std=c++17 -I../../../ue/Shaders span_test.cpp -o span_test；不用雲的資料。印出「不符 0」才算過
#include "../cloud_vol/tex.h"
using std::log2;
#define AZR_CPP
#define AZRV_S(u, l) 0.0f
#define AZRV_V(u, l) F2(1, 1)
#define AZRV_D(u, l) 0.0f
#define AZRV_K(u, l) 0.0f
#define AZRV_N(u, l) F4(0, 0, 0, 0)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#include "AzrCloudVol.ush"
#include <cstdio>
#include <random>
int main()
{
	std::mt19937 g(7); auto U = [&](double a, double b) { return float(a + (b - a) * (g() / 4294967296.0)); }; long bad = 0, n = 0, out = 0; double most = 1e9;
	for (int i = 0; i < 40000; i++)
	{
		float4 a[2], b[2]; const int N = 1 + (g() & 1);
		for (int k = 0; k < 2; k++) { const float R = U(50, 22500); a[k] = k < N ? F4(U(-9e4, 9e4), U(-9e4, 9e4), R, 0) : F4(0, 0, 0, 0); b[k] = F4(i % 5 ? U(0.01, 1) : 0.0f, 0.7f, U(300, 9000), i % 3 ? 1.0f : U(1, 2)); if (k < N) { b[k].z = min(b[k].z * 2.5f, 22500.0f); a[k].w = 1.8f * max(R, b[k].z) + 1500; } }
		AzrDis_Set(a[0], b[0], a[1], b[1]);
		const float3 o = F3(U(-6e4, 6e4), U(-6e4, 6e4), U(0, 12000)); float3 d = F3(U(-1, 1), U(-1, 1), U(-1, 1)); if (i % 50 == 0) { d.x = d.y = 0; } const float l = sqrt(d.x * d.x + d.y * d.y + d.z * d.z); d = d * (1 / l); const float2 s = AzrDis_Span(o, d, 1500);
		for (int j = 0; j < 64; j++) { const float t = U(0, 2e5); n++; if (t >= s.x && t <= s.y) continue; out++; const float3 m = o + d * t; const AzrDisPt e = AzrDis_Sum(m); if (e.rest != 0 || e.d.x != 0 || e.d.y != 0 || e.d.z != 0 || e.cut != 0 || e.gain != 1 || e.far != 0 || e.slip != 0) bad++; for (int k = 0; k < N; k++) most = std::min(most, std::hypot(double(m.x) - a[k].x, double(m.y) - a[k].y) - a[k].w); }
	}
	printf("%ld 點，其中 %ld 點說碰不到，不符 %ld；碰不到的點離圓最近 %.0f m（該有 1500 左右）\n", n, out, bad, most); return bad != 0;
}
