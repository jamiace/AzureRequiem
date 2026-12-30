// Game/AzrWakeCore.h 和網頁版 GroundView.ts 比對：航跡的每一個頂點、濃度、三角形，前 1,500 次水花的全部參數
//   用法：wake_parity_test <export_wake.ts 寫的 wake.txt>
#include "../../../ue/Source/AzureRequiem/Game/AzrWakeCore.h"
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <string>
using namespace azrwake;
static long Bad = 0, All = 0; static double Worst = 0;
static void Same(double a, double b, double Tol, const char* What) { All++; const double d = std::fabs(a - b); Worst = std::max(Worst, d); if (!(d <= Tol) && Bad++ < 10) std::printf("  不符 %s：網頁 %.9g、這裡 %.9g\n", What, a, b); }
int main(int, char** v)
{
	std::ifstream F(v[1]); std::string w; double cx, cz, r, a, dir; int Steps; F >> w >> cx >> cz >> r >> a >> dir >> w >> Steps; if (!F) { std::puts("讀不到參考值"); return 2; }
	uint64_t s = 12345; const auto Rnd = [&] { s = (s * 1664525ull + 1013904223ull) % 4294967296ull; return double(s) / 4294967296.0; };
	std::vector<std::vector<double>> E; Wake W; double T = 0; const double Dt = 1. / 60, Sp = 14; W.Start(cx, cz, r, a, dir, Sp, 0);
	F >> w; int At = 0; F >> At; int Frames = 0;
	for (int i = 1; i <= Steps; i++)
	{
		s = 12345 + uint64_t(i) * 7919; a += Sp / r * Dt * dir; const double x = cx + std::cos(a) * r, z = cz + std::sin(a) * r, tx = -std::sin(a) * dir, tz = std::cos(a) * dir, Yaw = std::atan2(tx, -tz); T += Dt;
		Spray(x, z, Yaw, Rnd, [&](auto... q) { E.push_back({double(q)...}); }); W.Step(T, Dt, true, x, z, Yaw);
		if (i != At) continue;
		size_t nv, ni; F >> nv >> ni; Same(double(nv), double(W.v.size()), 0, "頂點數"); Same(double(ni), double(W.idx.size()), 0, "索引數"); if (nv != W.v.size() || ni != W.idx.size()) return 1; double q; Frames++;
		for (const Vert& p : W.v) for (const float f : {p.x, p.y, p.z}) { F >> q; Same(q, f, .01, "位置"); }
		for (const Vert& p : W.v) { F >> q; Same(q, p.a, 1e-5, "濃度"); } for (const Vert& p : W.v) { F >> q; Same(q, p.s, 0, "哪一邊"); } for (const uint32_t k : W.idx) { F >> q; Same(q, k, 0, "三角形"); }
		F >> w >> At; if (w == "emits") break;
	}
	const size_t N = size_t(At); Same(0, E.size() < N, 0, "水花次數"); double q; for (size_t i = 0; i < N && i < E.size(); i++) for (const double e : E[i]) { F >> q; Same(q, e, 1e-6 * std::max(1., std::fabs(q)), "水花"); }
	std::printf("航跡 %d 次、水花 %zu 次，共 %ld 個值，不符 %ld，最大差 %.2g\n", Frames, N, All, Bad, Worst); return Bad || Frames < 4 || !F;
}
