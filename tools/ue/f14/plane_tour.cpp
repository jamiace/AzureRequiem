// F-14 試飛路線：轉彎、爬升、俯衝拉起、貼著雲飛，最後朝島飛（12-26 評審：錄影 4 分鐘直飛，飛機像貼在畫面上，也沒看到島）
//   動作的順序固定，幅度和起點用亂數找：多數時間離雲面 40～350 m、中間短短擦過雲 2 次以上（每次 2 秒內）、結尾朝島、看島的視線沒有雲擋、不撞地
//   clang++ -O3 -std=c++20 -march=native -ffast-math -w -pthread -I ue/Shaders -I ue/Source/AzrWeather/Public tools/ue/f14/plane_tour.cpp -o /tmp/plane_tour
//   /tmp/plane_tour <雲形資料夾：S.u8 V.u8 D.u8 shape.u8> <輸出.csv> [時刻] [每條執行緒試幾次]
//   輸出 9 欄同 plane_route.cpp（方位＝路線的方位，飛機不看）。雲形換了要重挑
#include "../cloud_vol/tex.h"
#define AZR_CPP
static Vol VS, VV; static Noise SH;
#define AZRV_S(u, l) VS.at(u, l, 0)
#define AZRV_V(u, l) F2(VV.at(u, l, 0), VV.at(u, l, 1))
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_K(u, l) VV.at(u, l, 3)
#define AZRV_N(u, l) SH.at(u, l)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#include "AzrCloudVol.ush"
#include "Core/AzrPlanePath.h"
#include <random>
#include <thread>
#include <mutex>
using namespace azrw::plane;
constexpr double WIND = 7.2, R0 = 0.017453292519943295, END = 78, IslN = 4000, IslE = -6000; constexpr int HZ = 60;
struct Key { double t, pitch, turn, acc; };      // 秒、爬升角、每秒轉幾度（正＝右）、加速（m/s²）
struct Row { double t, yaw, v; V3 p; };
static double S_(V3 p, double t) { return AzrVol_Dist(F3(p.y - WIND * t, p.x, p.z), 40.f, 0); }
static std::vector<Row> Fly(const std::vector<Key>& K, V3 p, double yaw, double v)
{
	std::vector<Row> o; size_t j = 1; for (int i = 0; i <= END * HZ; i++) { const double t = double(i) / HZ; while (j + 1 < K.size() && K[j].t < t) j++; const double k = Smooth(K[j-1].t, K[j].t, t), pi = Mix(K[j-1].pitch, K[j].pitch, k) * R0; o.push_back({t, yaw, v, p});
		p = p + V3{std::cos(yaw)*std::cos(pi), std::sin(yaw)*std::cos(pi), std::sin(pi)} * (v / HZ); v = Clamp(v + Mix(K[j-1].acc, K[j].acc, k) / HZ, 150, 300); yaw += Mix(K[j-1].turn, K[j].turn, k) * R0 / HZ; }
	return o;
}
int main(int c, char** v)
{
	const std::string d = v[1]; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d); const double Hour = c > 3 ? atof(v[3]) : 16.2; const int N = c > 4 ? atoi(v[4]) : 400000;
	double best = -1e9; std::vector<Row> B; double info[6]{}; std::mutex M; std::vector<std::thread> T;
	for (int w = 0; w < 4; w++) T.emplace_back([&, w] { std::mt19937_64 G(11 + w); std::uniform_real_distribution<double> U(0, 1); auto R = [&](double a, double b) { return a + (b - a) * U(G); };
		for (int n = 0; n < N; n++)
		{
			const double m = U(G) < .5 ? 1 : -1, t1 = R(5, 8), t2 = t1 + R(6, 9), t3 = t2 + R(6, 9), t4 = t3 + R(7, 10), t5 = t4 + R(6, 9), t6 = t5 + R(6, 9), a1 = R(7, 11), a2 = R(7, 11), cl = R(18, 30), dv = -R(12, 24), a3 = R(4, 9) * (U(G) < .5 ? 1 : -1);
			const std::vector<Key> K{{0, 0, 0, 0}, {t1, 0, 0, 0}, {t1 + 2.5, 3, m * a1, 2}, {t2, 3, m * a1, 2}, {t2 + 3.6, 2, -m * a2, 0}, {t3, 4, -m * a2, 6}, {t3 + 2.8, cl, 0, 6}, {t4, cl, 0, 0}, {t4 + 3, 4, a3, -3}, {t5, dv, a3, 3}, {t5 + 1.5, dv, 0, 3}, {t6, dv * .6, 0, 2}, {t6 + 2, 6, 0, 0}, {t6 + 5, 0, -a3 * .6, 0}, {t6 + 8, 0, 0, 0}, {t6 + 10.5, 7, m * 5, 3}, {END - 7, 7, m * 5, 3}, {END - 4, 1, 0, 0}, {END, 1, 0, 0}};
			// 先決定結尾在島外哪裡、朝島，再倒推起點
			const auto F0 = Fly(K, {0, 0, 0}, 0, 200); const double al = R(0, 2 * M_PI), dist = R(15000, 21000), hz = R(1500, 2600), off = R(-9, 9) * R0; const V3 e{IslN + std::cos(al) * dist, IslE + std::sin(al) * dist, hz}; const double yaw = al + M_PI + off - F0.back().yaw, cs = std::cos(yaw), sn = std::sin(yaw); const auto Rt = [&](V3 p) { return V3{p.x * cs - p.y * sn, p.x * sn + p.y * cs, p.z}; }; const V3 st = e - Rt(F0.back().p);
			if (st.z < 900 || st.z > 4000) continue; const auto At = [&](double t) { return st + Rt(F0[std::min<size_t>(t * HZ, F0.size() - 1)].p); };
			if (S_(At(0), 0) > -60) continue;
			double near = 0, in = 0, run = 0, worst = 0; int dip = 0; bool ok = true;
			for (double t = 0; t <= END && ok; t += .25) { const V3 p = At(t); const double s = S_(p, t); near += s > -350 && s < -40 ? .25 : 0; if (s > 0) { if (run == 0) dip++; run += .25; in += .25; worst = std::max(worst, run); } else run = 0; ok = worst <= 2.5 && p.z > 700 && (std::hypot(p.x - IslN, p.y - IslE) > 13500 || p.z > 1800) && !(t < 4 && s > -40) && !(t > END - 9 && s > -60); }
			if (!ok || dip < 2) continue;
			double see = 0; for (double t = END - 8; t <= END; t += 2) for (int k = -1; k <= 1; k++) { const V3 a = At(t), g{IslN + k * 4000 * std::sin(al), IslE - k * 4000 * std::cos(al), 700}; double cl2 = 1; for (double q = .03; q < .72; q += .02) if (S_(a + (g - a) * q, t) > 0) { cl2 = 0; break; } see += cl2 / 15; }
			const double s = near / END * 3 + std::min(dip, 4) * .35 + see * 3 - in / END; std::lock_guard<std::mutex> g(M); if (s <= best) continue; best = s; B.clear(); for (const Row& r : F0) B.push_back({r.t, r.yaw + yaw, r.v, st + Rt(r.p)}); info[0] = near; info[1] = in; info[2] = dip; info[3] = see; info[4] = worst; info[5] = m;
		} });
	for (auto& t : T) t.join(); if (B.empty()) { puts("找不到"); return 2; }
	double lo = 1e9, hi = 0, v0 = 1e9, v1 = 0; for (const Row& r : B) { lo = std::min(lo, r.p.z); hi = std::max(hi, r.p.z); v0 = std::min(v0, r.v); v1 = std::max(v1, r.v); }
	printf("分 %.2f 貼著雲 %.0f 秒 在雲裡 %.1f 秒（%.0f 次、最久 %.1f） 看得到島 %.0f%% 高 %.0f～%.0f m 速度 %.0f～%.0f m/s 先往%s轉\n", best, info[0], info[1], info[2], info[4], info[3] * 100, lo, hi, v0, v1, info[5] > 0 ? "右" : "左");
	FILE* f = fopen(v[2], "w"); fprintf(f, "t,x_m,y_m,z_m,yaw,pitch,roll,hour,vfov\n"); for (const Row& r : B) fprintf(f, "%.5f,%.3f,%.3f,%.3f,%.3f,0,0,%.5f,45\n", r.t, r.p.x, r.p.y, r.p.z, std::remainder(r.yaw / R0, 360.), Hour); fclose(f);
}
