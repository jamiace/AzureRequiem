// F-14 主秀路線（導演 12-26：「F14的光線質感也看不出來」「找個厚一點的雲層去穿」）：側光慢慢看機身 → 滾轉 → 後燃器加速、機翼後掠 → 穿一大片厚雲 10 秒以上 → 急拉 → 減速板
//   雲裡不准一直平灰（12-26 ROG 錄到舊路線雲裡幾乎整段一樣灰）：每 .25 秒算一次背景明暗起伏，平灰最長 3.5 秒、包在雲裡至少 7 秒、
//   中間至少有一次看得到外面，300 m 外要真的敞開（7 成以上）、開 .75 秒以上，前後都還要再包在雲裡 3 秒以上（只在出雲時閃一下不算；只要求 3 成時，Unreal 拍出來還是一片灰白）。印出的「鏡像 -1」＝太陽在左邊，鏡頭方位全部要變號
//   動作固定，到固定立體雲裡找一個地方和方位：進雲前和傍晚都曬得到太陽、鏡頭附近沒有雲、雲裡最久最厚
//   clang++ -O3 -std=c++20 -march=native -ffast-math -w -pthread -I ue/Shaders -I ue/Source/AzrWeather/Public tools/ue/f14/plane_route.cpp -o /tmp/plane_route
//   /tmp/plane_route <雲形資料夾：S.u8 V.u8 D.u8 shape.u8> <輸出.csv> <傍晚太陽方位> <傍晚太陽仰角> [第幾名] [亂數種子]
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
static double Lit(V3 a, V3 d, double t, int N = 60) { double o = 0, p = 0; for (int k = 1; k <= N; k++) { const double r = 60000 * std::pow(double(k)/N, 2.2); V3 q = a + d * ((r+p)/2); if (q.z > 5308) break; o += Ext(q, t, 5.f) * (r-p); p = r; if (o > 6) break; } return std::exp(-o); }
static V3 Dir(double az, double el) { az *= R0; el *= R0; return {std::cos(az)*std::cos(el), std::sin(az)*std::cos(el), std::sin(el)}; }
// 雲裡背景好不好看：一格往 15 個方向看，回平均亮度、起伏、看得到 300 m 外的比例（12-26：只算飛機露出幾成，錄出來 14 秒背景一片平灰）。打光是粗略的，只拿來比起伏
struct BG { double mean, sd, open; float L[15]; };
static float gs_, gd_;
static float ext_(V3 q, double t, float pix, float plane) { const float3 m = F3(q.y - 7.2 * t, q.x, q.z); AzrVolPlane = plane; const float s = AzrVol_Dist(m, pix, 0); if (s < -100) return 0; const float2 f = AzrVol_FineP(m, s, pix, 0); const float g = AzrVol_Den(m, pix, 0); AzrVolHaze = plane > 0 ? AzrVol_Haze(m, 0) : 0; return AzrVol_Ext(f.x, pix, m.z, g, f.y); }
static float sunOD(V3 a, V3 S, double t) { float o = 0; double p = 0; for (int k = 1; k <= 14; k++) { const double r = 6000 * std::pow(k / 14., 2.); V3 q = a + S * ((r + p) / 2); if (q.z > 5308) break; o += ext_(q, t, 6.f, 0) * (r - p); p = r; } return o; }
static BG Back(const PlaneState& s, const PlaneCam& cam, double vf, double t, V3 S)
{
	V3 C, L; PlaceCam(s, cam, C, L); const V3 F = Unit(L - C), R = Unit(V3{-F.y, F.x, 0}), U{F.y*R.z - F.z*R.y, F.z*R.x - F.x*R.z, F.x*R.y - F.y*R.x}; const V3 Up = U.z < 0 ? U * -1. : U; const double h = std::tan(vf * .00872665);
	BG o{}; int i = 0;
	for (int y = -1; y <= 1; y++) for (int x = -2; x <= 2; x++, i++)
	{
		const V3 d = Unit(F + R * (x * .42 * h * 1.777) + Up * (y * .62 * h)); double T = 1, r = 2, Lm = 0; float src = -1; double acc = 1;
		while (r < 9000 && T > .02) { const double ds = std::max(8., r * .05); const V3 q = C + d * (r + ds / 2); if (q.z < 0 || q.z > 5308) break; const float e = ext_(q, t, r * .00107 * vf / 45, r < 130 ? 1 : 0); if (e > 1e-4) { const double a = std::exp(-e * ds); if (src < 0 || T < acc * .7) { const float od = sunOD(q, S, t); src = .22 + .5 * std::exp(-.03 * od) + .28 * std::exp(-od); acc = T; } Lm += T * (1 - a) * src; T *= a; } if (r > 300 && r - ds <= 300) o.open += T / 15; r += ds; }
		o.L[i] = Lm + T * (d.z > 0 ? .45 : .15); o.mean += o.L[i] / 15;
	}
	for (float l : o.L) o.sd += (l - o.mean) * (l - o.mean) / 15; o.sd = std::sqrt(o.sd); return o;
}
int main(int c, char** v)
{
	const std::string d = v[1]; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d); const double DuskAz = atof(v[3]), DuskEl = atof(v[4]); const V3 SN = Dir(258.3, 24.6), SD = Dir(DuskAz, DuskEl);
	struct Cand { double s, x, y, z, a, mir, len, lit, litn, side, dep, gap; int seen; }; std::vector<Cand> Best; std::mutex M; std::vector<Row> B[2] = {Shape(1), Shape(-1)}; const int H = 60;
	auto At = [&](const Cand& q, double t) { V3 p = B[q.mir < 0][std::min(size_t(t * H), B[0].size() - 1)].p; const double cs = std::cos(q.a), sn = std::sin(q.a); return V3{p.x*cs - p.y*sn + q.x, p.x*sn + p.y*cs + q.y, p.z + q.z}; };
	const int Seed = c > 6 ? atoi(v[6]) : 0; std::vector<std::thread> T; std::atomic<long> c1{0}, c2{0};
	for (int w = 0; w < 4; w++) T.emplace_back([&, w] { std::mt19937_64 G(7 + w + 100 * Seed); std::uniform_real_distribution<double> U(0, 1);
		for (int n = 0; n < 9000000; n++) {
			Cand q{0, U(G)*110000 - 55000, U(G)*100000 - 25000, 1300 + U(G)*1300, U(G)*6.283185307, U(G) < .5 ? 1. : -1.};
			// 太陽在側後方（和機頭差 110～132 度），往太陽那邊滾
			const double rel = std::remainder(258.3 - q.a / R0, 360.0); if (std::abs(rel) < 110 || std::abs(rel) > 132) continue; q.mir = rel > 0 ? 1 : -1;
			// 雲裡忽厚忽薄：38～54 秒裡四成到八成五在雲中，中間至少兩個缺口
			if (S_(At(q, 40), 40) < -40 && S_(At(q, 42), 42) < -40) continue;
			{ int in = 0, hole = 0; bool was = false; for (double t = 38; t <= 54; t += .4) { const bool i = S_(At(q, t), t) > 0; in += i; if (was && !i) hole++; was = i; } if (in < 17 || in > 36 || hole < 2) continue; }
			bool ok = true; for (double t = 0; t <= 37 && ok; t += 1) ok = S_(At(q, t), t) < -90; if (!ok) continue; c1++;
			for (double t = 55; t <= END && ok; t += .5) ok = S_(At(q, t), t) < -60; if (!ok) continue;
			double len = 0, dep = 0, gap = 0, a0 = 99, a1 = 0; for (double t = 36; t <= 56; t += .1) { const double s = S_(At(q, t), t); if (s > 0) { len += .1; dep += .1 * std::min(s, 200.); a0 = std::min(a0, t); a1 = t; } } gap = (a1 - a0) - len; if (len < 7 || gap > 5) continue; dep /= len; c2++;
			double l = 0, ln = 0; int k = 0; for (double t = 0; t <= 38; t += 1.5) { l += Lit(At(q, t), SD, t); ln += Lit(At(q, t), SN, t); k++; } l /= k; ln /= k; if (ln < .8) continue;
			if (l < .75) continue;
			// 鏡頭真的看到什麼：平灰連續多久、有幾次看得到遠處、被雲包住多久
			std::vector<std::array<double,4>> P; for (double t = 30; t <= 60; t += .1) { const V3 p = At(q, t); P.push_back({t - 30, p.x, p.y + 7.2 * 0, p.z}); } PlanePath pp; pp.Build(P); PlaneCam cam = ForFov(CamParse("150/9/27/.9/4"), 45); cam.az *= q.mir;      // 太陽在左邊的候選，整串鏡頭左右對調
			//   缺口要前後都還在雲裡才算（只在進出口閃一下不算），所以先記下來再數
			double flat = 0, worst = 0, wrap = 0, tot = 0; std::vector<int> St; for (double t = 37; t <= 55.5; t += .25) { const BG g = Back(pp.At(t - 30), cam, 45, t, SN); const bool f = g.sd < .02 && g.open < .05; flat = f ? flat + .25 : 0; worst = std::max(worst, flat); tot += f ? .25 : 0; wrap += g.open < .4 ? .25 : 0; St.push_back(g.open < .15 ? 0 : g.sd > .08 && g.open > .7 ? 2 : 1); }
			int seen = 0; for (size_t i = 0; i < St.size();) { if (St[i] != 2) { i++; continue; } size_t e = i; int op = 0; while (e < St.size() && St[e] != 0) op += St[e++] == 2; int bf = 0, af = 0; for (size_t k = 0; k < i; k++) bf += !St[k]; for (size_t k = e; k < St.size(); k++) af += !St[k]; if (op >= 3 && bf >= 12 && af >= 12 && e - i <= 14) seen++; i = e; }
			if (wrap < 7 || seen < 1 || worst > 3.5) continue; c2++;
			q.len = wrap; q.dep = tot; q.gap = worst; q.seen = seen; q.lit = l; q.litn = ln; q.side = rel; q.s = worst + tot * .5 - std::min(wrap, 13.) * .35 - std::min(seen, 3) * 4. + (1 - l) * 6 + (1 - ln) * 6; std::lock_guard<std::mutex> g(M); Best.push_back(q);
		} });
	for (auto& t : T) t.join(); std::sort(Best.begin(), Best.end(), [](auto& a, auto& b) { return a.s < b.s; }); printf("前段空 %ld 過長度 %ld 合格 %zu\n", c1.load(), c2.load(), Best.size());
	for (size_t i = 0; i < 14 && i < Best.size(); i++) { auto& q = Best[i]; printf("%zu 分 %.2f 被雲包住 %.1f 秒 鏡像 %.0f 平灰共 %.1f 最長 %.1f 看到外面 %d 次 傍晚曬 %.2f 下午曬 %.2f 高 %.0f 向 %.0f 北%.0f 東%.0f\n", i, q.s, q.len, q.mir, q.dep, q.gap, q.seen, q.lit, q.litn, q.z, q.a / R0, q.x, q.y); }
	const int pick = c > 5 ? atoi(v[5]) : 0; if (Best.size() <= size_t(pick)) return 2; const Cand q = Best[pick];
	FILE* f = fopen(v[2], "w"); fprintf(f, "t,x_m,y_m,z_m,yaw,pitch,roll,hour,vfov\n"); for (const Row& r : B[0]) { const V3 p = At(q, r.t); fprintf(f, "%.5f,%.3f,%.3f,%.3f,%.3f,0,0,%.5f,%.0f\n", r.t, p.x, p.y, p.z, q.a / R0, 16.2, r.t < 28.5 ? 20. : 20. + 25. * Smooth(28.5, 34, r.t)); } fclose(f);
}
