// F-14 主秀路線（導演 12-26：「F14的光線質感也看不出來」「找個厚一點的雲層去穿」）：側光慢慢看機身 → 滾轉 → 後燃器加速、機翼後掠 → 穿一大片厚雲 10 秒以上 → 急拉 → 減速板
//   動作固定，到固定立體雲裡找一個地方和方位：進雲前和傍晚都曬得到太陽、鏡頭附近沒有雲、雲裡最久最厚
//   clang++ -O3 -std=c++20 -march=native -ffast-math -w -pthread -I ue/Shaders -I ue/Source/AzrWeather/Public tools/ue/f14/plane_route.cpp -o /tmp/plane_route
//   /tmp/plane_route <雲形資料夾：S.u8 V.u8 D.u8 shape.u8> <輸出.csv> <傍晚太陽方位> <傍晚太陽仰角> [第幾名]
//   輸出 9 欄：秒、北 m、東 m、高 m、方位、俯仰、傾斜（後三欄飛機不看）、時刻、垂直視角。雲形或風改了要重排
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
constexpr double WIND = 7.2, VF = 45, R0 = 0.017453292519943295, END = 69;
struct Key { double t, pitch, turn, acc; };
static const Key K[] = {{0,0,0,0},{21.3,0,0,0},{23.2,0,6.4,0},{26.6,0,6.4,0},{28.4,0,0,2},{30.5,0,0,10},{36,0,0,10},{38.5,0,0,0},{41,0,2.2,0},{44,1.5,2.2,0},{47,1.5,-2.2,0},{50,0,-2.2,0},{52.5,0,0,1},{54,3,0,4},{58,30,-3,2},{61,30,-6,0},{63.5,12,-6,-3},{66,3,0,-9},{69,2,0,-9}};
struct Row { double t; V3 p; };
static std::vector<Row> Shape(double mir)
{
	std::vector<Row> o; V3 p{}; double v = 155, yaw = 0; constexpr int HZ = 60; size_t j = 1;
	for (int i = 0; i <= END * HZ; i++) { const double t = double(i) / HZ; while (j + 1 < std::size(K) && K[j].t < t) j++; const double k = Smooth(K[j-1].t, K[j].t, t), pi = Mix(K[j-1].pitch, K[j].pitch, k) * R0; o.push_back({t, p});
		p = p + V3{std::cos(yaw)*std::cos(pi), std::sin(yaw)*std::cos(pi), std::sin(pi)} * (v / HZ); v += Mix(K[j-1].acc, K[j].acc, k) / HZ; yaw += mir * Mix(K[j-1].turn, K[j].turn, k) * R0 / HZ; }
	return o;
}
static double S_(V3 p, double t) { return AzrVol_Dist(F3(p.y - WIND * t, p.x, p.z), 40.f, 0); }
static double Ext(V3 p, double t, float pix) { const float3 m = F3(p.y - WIND*t, p.x, p.z); const float s = AzrVol_Dist(m, pix, 0); if (s < -60) return 0; const float2 q = AzrVol_FineP(m, s, pix, 0); return AzrVol_Ext(q.x, pix, m.z, AzrVol_Den(m, pix, 0), q.y); }
static double Lit(V3 a, V3 d, double t, int N = 60) { double o = 0, p = 0; for (int k = 1; k <= N; k++) { const double r = 60000 * std::pow(double(k)/N, 2.2); V3 q = a + d * ((r+p)/2); if (q.z > 2800) break; o += Ext(q, t, 5.f) * (r-p); p = r; if (o > 6) break; } return std::exp(-o); }
static V3 Dir(double az, double el) { az *= R0; el *= R0; return {std::cos(az)*std::cos(el), std::sin(az)*std::cos(el), std::sin(el)}; }
int main(int c, char** v)
{
	const std::string d = v[1]; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d); const double DuskAz = atof(v[3]), DuskEl = atof(v[4]); const V3 SN = Dir(258.3, 24.6), SD = Dir(DuskAz, DuskEl);
	struct Cand { double s, x, y, z, a, mir, len, lit, litn, side, dep; }; std::vector<Cand> Best; std::mutex M; std::vector<Row> B[2] = {Shape(1), Shape(-1)}; const int H = 60;
	auto At = [&](const Cand& q, double t) { V3 p = B[q.mir < 0][std::min(size_t(t * H), B[0].size() - 1)].p; const double cs = std::cos(q.a), sn = std::sin(q.a); return V3{p.x*cs - p.y*sn + q.x, p.x*sn + p.y*cs + q.y, p.z + q.z}; };
	std::vector<std::thread> T; std::atomic<long> c1{0}, c2{0};
	for (int w = 0; w < 4; w++) T.emplace_back([&, w] { std::mt19937_64 G(7 + w); std::uniform_real_distribution<double> U(0, 1);
		for (int n = 0; n < 25000000; n++) {
			Cand q{0, U(G)*110000 - 55000, U(G)*100000 - 25000, 1280 + U(G)*500, U(G)*6.283185307, U(G) < .5 ? 1. : -1.};
			// 太陽在側後方（和機頭差 110～132 度），往太陽那邊滾
			const double rel = std::remainder(258.3 - q.a / R0, 360.0); if (std::abs(rel) < 110 || std::abs(rel) > 132) continue; q.mir = rel > 0 ? 1 : -1;
			if (S_(At(q, 45), 45) < 40 || S_(At(q, 41.5), 41.5) < 20 || S_(At(q, 48.5), 48.5) < 20) continue;
			bool ok = true; for (double t = 0; t <= 37 && ok; t += 1) ok = S_(At(q, t), t) < -90; if (!ok) continue; c1++;
			for (double t = 55; t <= END && ok; t += .5) ok = S_(At(q, t), t) < -60; if (!ok) continue;
			double len = 0, dep = 0, gap = 0, a0 = 99, a1 = 0; for (double t = 36; t <= 56; t += .1) { const double s = S_(At(q, t), t); if (s > 0) { len += .1; dep += .1 * std::min(s, 200.); a0 = std::min(a0, t); a1 = t; } } gap = (a1 - a0) - len; if (len < 9.5 || gap > 1.2) continue; dep /= len; c2++;
			double l = 0, ln = 0; int k = 0; for (double t = 0; t <= 38; t += 1.5) { l += Lit(At(q, t), SD, t); ln += Lit(At(q, t), SN, t); k++; } l /= k; ln /= k; if (ln < .8) continue;
			q.len = len; q.dep = dep; q.lit = l; q.litn = ln; q.side = rel; q.s = -len * .25 + (1 - l) * 6 + (1 - ln) * 6 + gap - dep * .008; std::lock_guard<std::mutex> g(M); Best.push_back(q);
		} });
	for (auto& t : T) t.join(); std::sort(Best.begin(), Best.end(), [](auto& a, auto& b) { return a.s < b.s; }); printf("前段空 %ld 過長度 %ld 合格 %zu\n", c1.load(), c2.load(), Best.size());
	for (size_t i = 0; i < 14 && i < Best.size(); i++) { auto& q = Best[i]; printf("%zu 分 %.2f 雲裡 %.1f 秒 平均深 %.0f 傍晚曬 %.2f 下午曬 %.2f 下午太陽在 %.0f 度 高 %.0f 向 %.0f 鏡像 %.0f 北%.0f 東%.0f\n", i, q.s, q.len, q.dep, q.lit, q.litn, q.side, q.z, q.a / R0, q.mir, q.x, q.y); }
	const int pick = c > 5 ? atoi(v[5]) : 0; if (Best.size() <= size_t(pick)) return 2; const Cand q = Best[pick];
	FILE* f = fopen(v[2], "w"); fprintf(f, "t,x_m,y_m,z_m,yaw,pitch,roll,hour,vfov\n"); for (const Row& r : B[0]) { const V3 p = At(q, r.t); fprintf(f, "%.5f,%.3f,%.3f,%.3f,%.3f,0,0,%.5f,%.0f\n", r.t, p.x, p.y, p.z, q.a / R0, 16.2, r.t < 28.5 ? 20. : 20. + 25. * Smooth(28.5, 34, r.t)); } fclose(f);
}
