// 查路線有沒有「停一格、跳兩倍」：錄影每秒 30 格，看留在空中的一點（1/30～.3 秒前從機翼噴出來的水氣）相對飛機每格移多少。
// g++ -O2 -std=c++20 -I ue/Source/AzrWeather/Public tools/ue/f14/path_smooth_test.cpp -o /tmp/pst && /tmp/pst tools/ue/f14/f14_hero.csv
#include <cstdio>
#include <vector>
#include <array>
#include "Core/AzrPlanePath.h"
using namespace azrw::plane;
int main(int c, char** v)
{
	std::vector<std::array<double, 4>> P; char L[512]; FILE* f = fopen(v[1], "r"); if (!f || !fgets(L, 512, f)) return 2;
	while (fgets(L, 512, f)) { std::array<double, 4> r; if (sscanf(L, "%lf,%lf,%lf,%lf", &r[0], &r[1], &r[2], &r[3]) == 4) P.push_back(r); }
	fclose(f); PlanePath Q; Q.Build(P); double wJ = 0, at = 0, geo = 0; int bad = 0; const double T0 = P[0][0], T1 = P.back()[0];
	for (double t = T0 + 1; t < T1 - 1; t += 1 / 30.)
	{
		const auto Step = [&](double u) { return Len(Q.At(u).pos - Q.At(u - 1 / 30.).pos); }; const double a = Step(t), m = .5 * (Step(t - 1 / 30.) + Step(t + 1 / 30.)), e = std::abs(a - m); if (e > wJ) wJ = e, at = t; bad += e > .5;
		double g = 1e9; const V3 p = Q.At(t).pos; for (size_t i = 1; i < P.size(); i++) if (std::abs(P[i][0] - t) < .3) { const V3 A{P[i-1][1], P[i-1][2], P[i-1][3]}, B{P[i][1], P[i][2], P[i][3]}, D = B - A; const double k = Clamp(Dot(p - A, D) / std::max(Dot(D, D), 1e-9), 0, 1); g = std::min(g, Len(p - A - D * k)); } geo = std::max(geo, g);
	}
	printf("%s：最大一格突跳 %.3f m（第 %.2f 秒），突跳超過 .5 m 的有 %d 格；離原路線最遠 %.3f m\n", v[1], wJ, at, bad, geo); return bad > 0;
}
