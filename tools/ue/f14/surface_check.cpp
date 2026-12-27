// 照路線印出每一秒舵面的角度：g++ -O2 -std=c++17 -I ue/Source/AzrWeather/Public tools/ue/f14/surface_check.cpp && ./a.out tools/ue/f14/f14_surface.csv
#include <cstdio>
#include "Core/AzrPlanePath.h"
int main(int, char** v)
{
	using namespace azrw::plane; std::vector<std::array<double, 4>> P; FILE* f = std::fopen(v[1], "r"); char L[512]; if (!f || !std::fgets(L, 512, f)) return 1;
	while (std::fgets(L, 512, f)) { std::array<double, 4> a; if (std::sscanf(L, "%lf,%lf,%lf,%lf", &a[0], &a[1], &a[2], &a[3]) == 4) P.push_back(a); }
	PlanePath R; if (!R.Build(P)) return 1; std::printf("秒 速度 G 攻角 | 滾 拉 舵 減速 掠角 | 右平尾 左平尾 襟翼內 中 外 縫翼 方向舵 右擾流 左擾流 減速板\n");
	for (double t = 0; t <= P.back()[0]; t += .5)
	{
		const PlaneState s = R.At(t); const double w = s.sweep * 51.75; const auto A = [&](int r, int sd, int i) { return RigAngleDeg({r, sd, i, -90, 90}, s, w); };
		std::printf("%4.1f %3.0f %4.1f %4.1f | %5.2f %5.2f %5.2f %4.2f %4.1f | %5.1f %5.1f %5.1f %5.1f %5.1f %5.1f %5.1f %5.1f %5.1f %5.1f\n", t, s.speed, s.nG, s.alphaDeg, s.roll, s.pitch, s.yaw, s.brake, w + 16.25, A(1, 1, 0), A(1, -1, 0), A(2, 1, 1), A(2, 1, 2), A(2, 1, 3), A(3, 1, 0), A(4, 0, 0), A(5, 1, 0), A(5, -1, 0), A(6, 0, 0));
	}
}
