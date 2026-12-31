// 只看離兩頭 1 公里以上的跨步（出口就是 ANZU 自己、尾端收尖，那裡變得快）。
// 檢查光束打穿雲（AzrCloudBeam.ush）：洞的軸線跟著光束真正的起點、方向；推開的量連續、不折回；跨步的速度夠保守；AzrBm_Span 沒有漏掉
// 編譯：clang++ -O2 -std=c++17 -Iue/Shaders -Iue/Source tools/ue/cloud_disturb/beam_test.cpp -o /tmp/beam_test
#include "../cloud_vol/tex.h"
#define AZR_CPP
#define AZR_DISTURB 3
#define AZRV_ARGS int _
#define AZRV_STATIC static
#include <random>
#include <cstdio>
#include "AzrWeather/Public/Core/AzrCloudBeam.h"
#include "AzrCloudDisturb.ush"
int main()
{
	std::mt19937 R(3); std::uniform_real_distribution<float> U(0, 1); std::normal_distribution<float> G; const float4 z = F4(0, 0, 0, 0); auto f4 = [](const float* q) { return F4(q[0], q[1], q[2], q[3]); }; int bad = 0;
	struct { const char* n; double d[3]; } Way[] = {{"平射", {1, 0, 0}}, {"斜下 20 度", {.66, .67, -.34}}, {"往上 15 度", {-.7, .67, .26}}, {"垂直往下", {0, 0, -1}}};
	for (auto& W : Way) for (float t : {.1f, 1.f, 3.f, 8.f, 20.f, 30.f})
	{
		const double L = sqrt(W.d[0] * W.d[0] + W.d[1] * W.d[1] + W.d[2] * W.d[2]), D[3] = {W.d[0] / L, W.d[1] / L, W.d[2] / L}, A[3] = {3000, -2000, 6096}, held = std::min(t, 6.f), B[3] = {3000 - 150 * held, -2000 + 100 * held, 6096}; azrw::CloudBeam b; if (!azrw::BeamHole(A, B, D, 30480, t, held, 0, b)) continue;
		AzrBm_Set(1, f4(b.a), f4(b.b), f4(b.c), f4(b.d), z, z, z, z); AzrDis_Set(z, z, z, z); const float3 dir = F3(D[0], D[1], D[2]);
		// 軸線上每一點都要在洞裡（合完以前），兩端起點的軸線都算（掃過超過 kBeamLag 的那一段已經放手，不算）
		float in = 1e9, back0 = -1e9; for (int e = 0; e < 2; e++) for (float a = 200; a < 27000; a += 500) { const double n = sqrt((B[0] - A[0]) * (B[0] - A[0]) + (B[1] - A[1]) * (B[1] - A[1])), k = e ? 0.0 : n > azrw::kBeamLag ? azrw::kBeamLag / n : 1.0; const float3 m = F3(B[0] + (A[0] - B[0]) * k, B[1] + (A[1] - B[1]) * k, B[2]) + dir * a; const AzrDisPt o = AzrDis_FindAt(m, false); in = std::min(in, o.hole); } { const float3 m = F3(A[0], A[1], A[2]) + dir * (-1500.f); back0 = AzrDis_FindAt(m, false).hole; }
		double jump = 0, fold = 1e9, spd = 0, miss = 0; float wide = 0;
		for (int i = 0; i < 300000; i++)
		{
			const float a = U(R) * 30000, s = U(R); float3 r = F3(G(R), G(R), G(R)); r = r - dir * dot(r, dir); r = r * (1.f / sqrtf(dot(r, r))); const float d = U(R) * 1900; const float3 m = F3(A[0] + (B[0] - A[0]) * s, A[1] + (B[1] - A[1]) * s, A[2]) + dir * a + r * d;
			const AzrDisPt o = AzrDis_FindAt(m, false); if (o.hole > 0) wide = std::max(wide, d); float3 h = F3(G(R), G(R), G(R)); h = h * (1.f / sqrtf(dot(h, h))); AzrDisDir = h; const float3 n = m + h * 1.f; const AzrDisPt q = AzrDis_FindAt(n, false);
			const float3 dd = q.d - o.d; const double g = sqrt(dot(dd, dd)); if (o.hole < 0) { jump = std::max(jump, g); fold = std::min(fold, 1.0 + dot(dd, h)); }
			const double v = AzrDis_Speed(o); const double real = std::max(sqrt(dot(h + dd, h + dd)) + fabs(q.cut - o.cut), (double)fabs(q.hole - o.hole) * (o.hole > -1e5 && q.hole > -1e5)); if (o.hole > -1e5 && a > 1000 && a < 29000) spd = std::max(spd, real / v);
			if (i % 10 == 0) { const float3 at = m - h * 5000.f; const float2 sp = AzrDis_Span(at, h, 0); if ((o.hole > 0 || dot(o.d, o.d) > 0) && (sp.x > 5000 || sp.y < 5000)) miss++; }
		}
		const bool ok = (t > 25 || in > 40) && back0 < 0 && fold > -0.15 && spd <= 1.05 && miss == 0; bad += !ok;
		printf("%s %4.1f 秒：軸線最淺在洞裡 %.0f m、起點後 1.5 km %.0f m、洞最寬 %.0f m；位移每公尺最多變 %.2f、最少剩 %.2f；跨步比保守值 %.2f；範圍漏掉 %.0f %s\n", W.n, t, in, back0, wide, jump, fold, spd, miss, ok ? "" : "←不對");
	}
	return bad != 0;
}
