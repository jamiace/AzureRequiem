// F-14 示範路線：動作排好（加速、右彎、左彎、開後燃器拉起、翻滾帶過去、收油開減速板），再到固定立體雲裡找一個地方和方位，讓它避開雲、中間只穿一次薄雲
//   clang++ -O3 -std=c++20 -w -pthread -I ue/Shaders -I ue/Source/AzrWeather/Public tools/ue/f14/plane_route.cpp -o /tmp/plane_route
//   /tmp/plane_route <雲形資料夾：S.u8 V.u8 D.u8 shape.u8> <輸出.csv> <時刻> <太陽方位> <太陽仰角>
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
using namespace azrw::plane;
constexpr double WIND = 7.2, VF = 45, R0 = 0.017453292519943295;      // 風：每秒往東幾公尺；VF＝垂直視角
static double Ext(V3 p, double t, float pix = .1f) { const float3 m = F3(p.y - WIND * t, p.x, p.z); const float s = AzrVol_Dist(m, pix, 0); if (s < -60) return 0; const float2 q = AzrVol_FineP(m, s, pix, 0); return AzrVol_Ext(q.x, pix, m.z, AzrVol_Den(m, pix, 0), q.y); }

struct Key { double t, pitch, turn, acc; };      // 俯仰（度）、轉彎（度／秒，右正）、加速度 m/s²；中間用平滑曲線接
static const Key K[] = {{0, 0, 0, 5}, {2, 0, 0, 7.5}, {6, 0, 0, 7.5}, {8, 1, 4.2, 5}, {10.2, 1, 4.2, 2}, {12.2, 1, -4.6, 2}, {15, 1, -4.6, 2}, {16.4, 1, 0, 3}, {21.6, 32, 0, 3}, {25, 32, 0, 1}, {27, 27, -6, 0}, {30, 16, -6, 0}, {32.2, 5, 0, -5}, {33.5, 2, 0, -8}, {36, 2, 0, -8}};
struct Row { double t; V3 p; };
static std::vector<Row> Shape()
{
	std::vector<Row> o; V3 p{0, 0, 420}; double v = 150, yaw = 0; constexpr int HZ = 60; size_t j = 1;
	for (int i = 0; i <= 36 * HZ; i++)
	{
		const double t = double(i) / HZ; while (j + 1 < std::size(K) && K[j].t < t) j++;
		const double k = Smooth(K[j - 1].t, K[j].t, t), pi = Mix(K[j - 1].pitch, K[j].pitch, k) * R0; o.push_back({t, p});
		p = p + V3{std::cos(yaw) * std::cos(pi), std::sin(yaw) * std::cos(pi), std::sin(pi)} * (v / HZ); v += Mix(K[j - 1].acc, K[j].acc, k) / HZ; yaw += Mix(K[j - 1].turn, K[j].turn, k) * R0 / HZ;
	}
	return o;
}
int main(int c, char** v)
{
	if (c < 6) { puts("plane_route <雲形資料夾> <輸出.csv> <時刻> <太陽方位> <太陽仰角>"); return 1; }
	const std::string d = v[1]; VS.load(d + "/S.u8", 2048, 64, 1); SH.load(d + "/shape.u8", 128); VV.loadV(d);
	const double Hour = atof(v[3]), Az = atof(v[4]) * R0, El = atof(v[5]) * R0; const V3 Sun{std::cos(Az) * std::cos(El), std::sin(Az) * std::cos(El), std::sin(El)};
	const std::vector<Row> B = Shape(); std::vector<std::array<double, 4>> Q; for (const Row& r : B) Q.push_back({r.t, r.p.x, r.p.y, r.p.z}); PlanePath P; P.Build(Q);
	struct Smp { double t; V3 p, c, l, r; }; std::vector<Smp> S; PlaneState st;
	for (double t = 0; t <= 36; t += .2) { st = P.At(t); V3 C, L; PlaceCam(st, ForFov(CamByName("chaseL"), VF), C, L); S.push_back({t, st.pos, C, L, Unit(Cross(V3{0, 0, 1}, L))}); }
	for (double t = 0; t <= 36; t += 1.5) { st = P.At(t); printf("%5.1f 秒 高 %5.0f ft 速 %4.0f m/s %.1f g 攻角 %4.1f 桿 %5.2f %5.2f %5.2f 油門 %.2f 後燃 %.2f 減速板 %.2f 後掠 %.0f 度\n", t, st.pos.z / .3048, st.speed, st.nG, st.alphaDeg, st.pitch, st.roll, st.yaw, st.throttle, st.ab, st.brake, 20 + 48 * st.sweep); }
	struct Cand { double s, x, y, a, sky = 0, lit = 0, peak = 0; }; std::vector<Cand> Best; std::mutex M;
	auto Rot = [](V3 p, const Cand& q) { const double cs = std::cos(q.a), sn = std::sin(q.a); return V3{p.x * cs - p.y * sn + q.x, p.x * sn + p.y * cs + q.y, p.z}; };
	auto Tau = [&](const Smp& s, const Cand& q) { const V3 a = Rot(s.c, q), b = Rot(s.p, q); const double D = Len(b - a); double o = 0; for (int k = 0; k < 6; k++) { const double r = (k + .5) / 6; o += Ext(a + (b - a) * r, s.t) * AzrVol_NearFadeD(r * D, 24) * D / 6; } return o; };
	auto March = [&](V3 a, V3 dir, double t, double Far, int N) { double o = 0, p = 0; for (int k = 1; k <= N; k++) { const double r = Far * std::pow(double(k) / N, 1.6); o += Ext(a + dir * ((r + p) / 2), t, .5f) * (r - p); p = r; } return std::exp(-o); };
	std::vector<std::thread> T;
	for (int w = 0; w < 4; w++) T.emplace_back([&, w] {
		std::mt19937_64 G(100 + w); std::uniform_real_distribution<double> U(0, 1);
		for (int n = 0; n < 60000; n++)
		{
			Cand q{0, U(G) * 90000 - 45000, U(G) * 60000 - 5000, U(G) * 6.283185307}; double Out = 0, Peak = 0; int Len_ = 0, Runs = 0; bool In = false;
			for (size_t i = 0; i < S.size() && Out < .6; i++) { const double u = Tau(S[i], q); if (S[i].t < 19 || S[i].t > 29) { Out += u; continue; } Peak = std::max(Peak, u); const bool Now = u > .12; Len_ += Now; Runs += Now && !In; In = Now; }
			if (Out > .15 || Peak < 1.6 || Peak > 4.5 || Runs != 1 || Len_ < 5 || Len_ > 20) continue;
			// 兩側 120 m 內不要貼著厚雲；看得到雲（四到七成視線碰到雲）；大半時間曬得到太陽
			double Sky = 0, Lit = 0; int Ns = 0, Nl = 0;
			for (size_t i = 0; i < S.size(); i += 10) { const V3 a = Rot(S[i].c, q), p = Rot(S[i].p, q); const V3 o = Rot({0, 0, 0}, q); const V3 f = Rot(S[i].l, q) - o; for (double y : {-.6, -.25, .1, .5}) for (double e : {.0, .16}) { V3 r = Unit({f.x * std::cos(y) - f.y * std::sin(y), f.x * std::sin(y) + f.y * std::cos(y), f.z * .6 + e}); Sky += 1 - March(a, r, S[i].t, 9000, 40); Ns++; } Lit += March(p, Sun, S[i].t, 9000, 40); Nl++; }
			Sky /= Ns; Lit /= Nl; const V3 f = Unit(Rot({1, 0, 0}, q) - Rot({0, 0, 0}, q)); const double Side = std::abs(f.x * std::cos(Az) + f.y * std::sin(Az));
			q.sky = Sky; q.lit = Lit; q.peak = Peak; q.s = std::abs(Sky - .55) * 3 + (1 - Lit) * 3 + std::abs(Peak - 2.6) * .4 + Out * 2 + Side * .5; std::lock_guard<std::mutex> g(M); Best.push_back(q);
		}
	});
	for (auto& t : T) t.join(); std::sort(Best.begin(), Best.end(), [](const Cand& a, const Cand& b) { return a.s < b.s; }); printf("合格 %zu 條\n", Best.size()); if (Best.empty()) return 2;
	for (size_t i = 0; i < 5 && i < Best.size(); i++) printf("分數 %.2f 北 %.0f 東 %.0f 方位 %.0f 度 看得到雲 %.2f 曬到 %.2f 穿雲最濃 %.2f\n", Best[i].s, Best[i].x, Best[i].y, Best[i].a / R0, Best[i].sky, Best[i].lit, Best[i].peak); const Cand q = Best[0];
	for (const Smp& s : S) if (std::fmod(s.t + 1e-6, 1.) < .01 || (s.t > 19 && s.t < 29)) printf("%.1f 秒 飛機透光 %.2f 曬到 %.2f\n", s.t, std::exp(-Tau(s, q)), March(Rot(s.p, q), Sun, s.t, 9000, 60));
	FILE* f = fopen(v[2], "w"); fprintf(f, "t,x_m,y_m,z_m,yaw,pitch,roll,hour,vfov\n"); for (const Row& r : B) { const V3 p = Rot(r.p, q); fprintf(f, "%.5f,%.3f,%.3f,%.3f,%.3f,0,0,%.5f,%.0f\n", r.t, p.x, p.y, p.z, q.a / R0, Hour, VF); } fclose(f);
}
