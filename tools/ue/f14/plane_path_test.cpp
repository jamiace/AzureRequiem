// 飛機姿態計算檢查：g++ -std=c++20 -O2 -I ue/Source/AzrWeather/Public/Core tools/ue/f14/plane_path_test.cpp -o /tmp/pp && /tmp/pp [路線.csv…]
//   沒給路線：用寫死的平飛、右轉、爬升、收油減速四段，檢查傾斜方向、舵面方向；給路線：印出整段的範圍和最大的一格變化（找跳動）
#include "AzrPlanePath.h"
#include <cstdio>
#include <functional>
using namespace azrw::plane;
static int Bad = 0;
static void Ok(bool b, const char* s) { std::printf("  %s：%s\n", b ? "通過" : "失敗", s); Bad += !b; }
static PlanePath Fly(std::function<V3(double)> f, double T = 20) { std::vector<std::array<double, 4>> P; for (int i = 0; i <= T * 60; i++) { V3 p = f(i / 60.0); P.push_back({i / 60.0, p.x, p.y, p.z}); } PlanePath r; r.Build(P); return r; }
static double A(int role, int side, int idx, const PlaneState& s) { const double R[7][2] = {{0, 0}, {-33, 10}, {-20, 35}, {0, 17}, {-30, 30}, {0, 55}, {0, 60}}; return RigAngleDeg({role, side, idx, R[role][0], R[role][1]}, s, s.sweep * 51.75); }
int main(int c, char** v)
{
	{ PlaneState s = Fly([](double t) { return V3{200 * t, 0, 3000}; }).At(10); Ok(s.up.z > .99 && std::fabs(s.roll) < .01 && std::fabs(s.pitch) < .01 && s.brake < .01 && s.ab < .01, "平飛：機背朝上、舵面回中、沒有後燃器"); Ok(s.fwd.z > .02 && s.fwd.z < .1, "平飛：機鼻微微抬高（攻角）"); }
	{ auto P = Fly([](double t) { const double R = 200 * 200 / (9.81 * 1.732), w = 200 / R, u = std::max(t - 5, 0.0); return V3{t < 5 ? 200 * t : 1000 + R * std::sin(w * u), t < 5 ? 0 : R * (1 - std::cos(w * u)), 3000}; });
	  PlaneState s = P.At(12), e = P.At(4.9); const V3 r = Cross(s.up, s.fwd); Ok(std::fabs(std::asin(-r.z) * 57.3 - 60) < 4, "右轉 2 g：往右傾斜 60 度"); Ok(e.roll > .3 && A(5, 1, 1, e) > 10 && A(5, -1, 1, e) == 0, "進右轉：右翼擾流板打開、左翼不開"); Ok(A(1, 1, 0, e) < A(1, -1, 0, e), "進右轉：左右平尾差動"); Ok(s.pitch > .3 && A(1, 1, 0, s) < -5, "轉彎中：拉桿、平尾前緣往下"); }
	{ PlaneState s = Fly([](double t) { return V3{180 * t, 0, 1000 + 130 * t}; }).At(10); Ok(s.ab > .3 && NozzleClose(s) < .8, "陡爬升：後燃器點燃、噴口張開"); }
	{ PlaneState s = Fly([](double t) { return V3{260 * t - 2.2 * t * t, 0, 3000}; }).At(10); Ok(s.brake > .3 && s.throttle < .2, "減速：收油門、開減速板"); }
	for (int f = 1; f < c; f++)
	{
		std::vector<std::array<double, 4>> P; FILE* h = std::fopen(v[f], "r"); char b[512]; while (h && std::fgets(b, 512, h)) { double t, x, y, z; if (std::sscanf(b, "%lf,%lf,%lf,%lf", &t, &x, &y, &z) == 4) P.push_back({t, x, y, z}); } if (h) std::fclose(h);
		PlanePath Q; if (!Q.Build(P)) { Ok(false, v[f]); continue; } double bank = 0, pr = 0, nose = 0, ab = 0, br = 0, n0 = 9, n1 = 0, r1 = 0, p1 = 0, st = 0, cam = 0, sw0 = 1, sw1 = 0, sp0 = 9999, sp1 = 0; int inv = 0, N = 0, nb = 0;
		for (double t = P[0][0]; t < Q.End(); t += 1 / 60.0) { PlaneState a = Q.At(t), d = Q.At(t + 1 / 60.0); N++; const V3 r = Cross(a.up, a.fwd); bank = std::max(bank, std::fabs(std::asin(Clamp(r.z, -1, 1))) * 57.3); inv += a.up.z < 0; nose = std::max(nose, std::acos(Clamp(Dot(a.fwd, d.fwd), -1, 1)) * 57.3); pr = std::max(pr, std::acos(Clamp(Dot(a.up, d.up), -1, 1)) * 57.3); nb += a.ab > .1; ab = std::max(ab, a.ab); br = std::max(br, a.brake); n0 = std::min(n0, a.nG); n1 = std::max(n1, a.nG); r1 = std::max(r1, std::fabs(a.roll)); p1 = std::max(p1, std::fabs(a.pitch)); st = std::max(st, std::fabs(A(1, 1, 0, a) - A(1, 1, 0, d))); cam = std::max(cam, std::acos(Clamp(Dot(a.camFwd, d.camFwd), -1, 1)) * 57.3); sw0 = std::min(sw0, a.sweep); sw1 = std::max(sw1, a.sweep); sp0 = std::min(sp0, a.speed); sp1 = std::max(sp1, a.speed); }
		std::printf("%s：最大傾斜 %.0f 度，翻肚子 %d 格，一格最多轉：機鼻 %.2f、滾轉 %.2f、平尾 %.2f、鏡頭 %.2f 度；速度 %.0f～%.0f m/s，%.2f～%.2f g，桿量 滾 %.2f 俯仰 %.2f，後燃器 %.2f（%.0f%% 時間）減速板 %.2f，掠角 %.2f～%.2f\n", v[f], bank, inv, nose, pr, st, cam, sp0, sp1, n0, n1, r1, p1, ab, 100. * nb / N, br, sw0, sw1); Ok(nose < 1.2 && pr < 2.5, "一格一格的姿態連續");
	}
	return Bad;
}
