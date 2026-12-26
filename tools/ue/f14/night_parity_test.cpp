// 只照飛機的夜間月光和網頁版逐項比：g++ -O2 -std=c++17 -I ue/Source/AzrWeather/Public night_parity_test.cpp && ./a.out golden.csv
//   golden.csv 由網頁的 aircraftNight 算（每列：太陽 xyz、月亮 xyz、方向 xyz、顏色 rgb、amb、dirK；網頁座標 x 東、y 上、−z 北）
#include "Core/AzrPlaneFx.h"
#include <fstream>
#include <sstream>
int main(int, char** a)
{
	std::ifstream f(a[1]); std::string l; int n = 0; double worst[4] = {0, 0, 0, 0};
	while (std::getline(f, l)) { std::stringstream s(l); double v[14]; char c; for (double& x : v) { s >> x; s >> c; }
		const auto r = azrw::plane::AircraftNight({-v[2], v[0], v[1]}, {-v[5], v[3], v[4]}); n++;
		worst[0] = std::max({worst[0], std::fabs(r.dir.x + v[8]), std::fabs(r.dir.y - v[6]), std::fabs(r.dir.z - v[7])}); worst[1] = std::max({worst[1], std::fabs(r.col.x - v[9]), std::fabs(r.col.y - v[10]), std::fabs(r.col.z - v[11])});
		worst[2] = std::max(worst[2], std::fabs(r.amb - v[12])); worst[3] = std::max(worst[3], std::fabs(r.dirK - v[13])); }
	std::printf("%d 組，最大差：方向 %.6f、顏色 %.6f、四周倍率 %.6f、直射倍率 %.6f\n", n, worst[0], worst[1], worst[2], worst[3]); return worst[0] > 1e-3 || worst[1] > .05 || worst[2] > 1e-6 || worst[3] > 1e-6;
}
