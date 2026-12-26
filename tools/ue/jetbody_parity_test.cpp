// F-14 舵面角度、噴口、機翼水氣、後燃器的公式，C++ 版與網頁版比對（參考檔：node tools/ue/run-export-controls.mjs <資料夾> export-jetbody）。
// 編譯：g++ -std=c++20 -O2 -I ue/Source/AzrWeather/Public tools/ue/jetbody_parity_test.cpp -o <暫存>/body && <暫存>/body <資料夾>/jetbody_golden.csv
// 只比數值。畫面上看起來對不對，不在這個測試裡。
#include "Core/AzrPlaneFx.h"
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <string>
#include <vector>
using namespace azrw::plane;
int main(int argc, char** argv)
{
	std::ifstream f(argc > 1 ? argv[1] : ""); std::string line; int n = 0, bad = 0;
	const RigPart P[10] = {{1, -1, 0, -33, 10}, {1, 1, 0, -33, 10}, {2, 1, 1, -20, 35}, {2, 1, 2, -20, 35}, {2, 1, 3, -20, 35}, {3, 1, 1, 0, 17}, {4, 1, 0, -30, 30}, {5, -1, 1, 0, 55}, {5, 1, 4, 0, 55}, {6, 0, 0, 0, 60}};
	const char* Name[25] = {"左平尾", "右平尾", "內襟翼", "中襟翼", "外襟翼", "前緣縫翼", "方向舵", "左擾流板", "右擾流板", "減速板", "噴口收放", "機翼水氣", "火焰長", "火焰寬", "焰心", "外焰", "沒開後燃器的熱氣", "激波亮度", "激波間距", "激波數", "流速", "光暈", "噴口內亮度", "熱浪", "白天亮度"}; double e[25] = {};
	while (std::getline(f, line))
	{
		std::vector<double> v; const char* p = line.c_str(); for (char* q; *p; p = *q ? q + 1 : q) v.push_back(std::strtod(p, &q)); if (v.size() != 39) return 2;
		PlaneState s; s.pitch = v[0]; s.roll = v[1]; s.yaw = v[2]; s.throttle = v[3]; s.ab = v[4]; s.brake = v[5]; s.alphaDeg = v[6]; s.speed = v[8]; s.pos.z = v[9]; s.nG = v[10]; s.highG = v[13]; double g[25]; for (int i = 0; i < 10; i++) g[i] = RigAngleDeg(P[i], s, v[7]);
		const Burner b = BurnerAt(.55, s.throttle, s.ab, s.pos.z, v[11]); g[10] = NozzleClose(s); g[11] = WingVapor(s, v[12]); const double r[13] = {b.len, b.wide, b.core, b.mantle, b.dry, b.diaGain, b.diaSpace, b.diaCount, b.flow, b.halo, b.inner, b.heat, b.gain}; for (int i = 0; i < 13; i++) g[12 + i] = r[i];
		for (int i = 0; i < 25; i++) e[i] = std::max(e[i], std::fabs(g[i] - v[14 + i])); n++;
	}
	if (!n) { std::puts("讀不到參考檔"); return 2; }
	for (int i = 0; i < 25; i++) { const bool ok = e[i] < 1e-6, on = i == 24; printf("%s%s 最大差 %.2g\n", ok ? "  一致：" : on ? "  刻意不同（白天調淡，提案）：" : "  不同：", Name[i], e[i]); bad += !ok && !on; }
	printf("%d 組，%d 項不同\n", n, bad); return bad;
}
