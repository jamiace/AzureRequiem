// 每架飛機轉一圈幾秒：筋斗、急轉筋斗、滾轉、水平盤旋。從 DualSense 位元組開始，每秒 60 格，走遊戲同一套手把和飛行程式
//   g++ -std=c++20 -O2 -I ue/Source/AzureRequiem tools/ue/turn_times.cpp ue/Source/AzureRequiem/Flight/*.cpp ue/Source/AzureRequiem/Input/{AzrInputCore,AzrSticks,AzrDualSense}.cpp -o turn_times；加參數 web＝網頁版的轉法，fit 第幾架（0～7）＝照下面的範圍重新湊 AzrFlightCore.cpp 那張表
#include "../../ue/Source/AzureRequiem/Flight/AzrFlightData.generated.h"
#include "../../ue/Source/AzureRequiem/Flight/AzrFlightCore.h"
#include "../../ue/Source/AzureRequiem/Input/AzrDualSense.h"
#include "../../ue/Source/AzureRequiem/Input/AzrInputCore.h"
#include "../../ue/Source/AzureRequiem/Input/AzrSticks.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
using namespace azr;
struct Out { double sec = -1, kt = 0, minKt = 1e9, g = 0, up = 0; };
static const double D = 57.29577951308232, KT = 1.94384, H = 1 / 60.;
static double Dot(const V3& a, const V3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static uint8_t Byte(double v) { return uint8_t(std::clamp(std::lround(127.5 + v * 127.5), 0l, 255l)); }
/** kind：0 筋斗、1 滾轉、2 水平盤旋（自動壓坡度保持高度，桿一直拉到底；穩定後的平均）、3 水平盤旋的第一圈。r2、l2：扳機位元組 */
static Out Run(const AircraftDef& Def, int kind, double kt, int r2, int l2, double ft)
{
	const FlightCommon C = MakeFlightCommon(); AircraftState A; A.pos = V3(0, ft * .3048, 0); A.SetHeading(0); A.UpdateAxes(); const double v = kt / KT; A.speed = v; A.vel = V3(A.fwd.x * v, A.fwd.y * v, A.fwd.z * v);
	if (Def.variableSweep) A.sweep = std::clamp((v * 3.6 - 520) / 730, 0., 1.);
	FlightInputProcessor In; StickMapper Map; Out O; double turned = 0, was = 0, hold = 0; V3 f0 = A.fwd;
	for (double t = 0; t < 90; t += H)
	{
		double lx = 0, ly = 0;
		if (kind == 0) ly = 1; else if (kind == 1) lx = 1;
		else {      // 先滾到坡度再拉；爬就多壓、掉就少壓
			const double n = std::max(1.3, std::fabs(A.pathRate) * A.speed / 9.81), want = std::clamp(std::acos(std::min(1., 1 / n)) * D + std::clamp((A.pos.y - ft * .3048) * .08 + A.vel.y * .5, -45., 35.), 20., 110.);
			lx = std::clamp((want - std::atan2(-A.right.y, A.up.y) * D) * .05 - A.rollRate * .25, -1., 1.); if (std::fabs(lx) > .01) lx = std::copysign(.12 + .88 * std::fabs(lx), lx); ly = t > .6 ? 1 : 0;
		}
		uint8_t B[64] = {1, Byte(lx), Byte(ly), 128, 128, uint8_t(l2), uint8_t(r2), 0, 8}; StickState S; bool Simple = false; S.id = "T"; ParseDualSense(B, 64, false, S, Simple); const StickOut o = Map.Map({S});
		RawFlightInput R; R.hasPad = true; R.padPitch = o.pitch; R.padRoll = o.roll; R.padYaw = o.yaw; R.padThrottle = o.throttle; R.padBrake = o.brake;
		StepFlight(A, Def, C, kHardCeilingFt, In.Poll(R, H), H);
		if (kind == 0) { turned += std::acos(std::clamp(Dot(f0, A.fwd), -1., 1.)) * D; f0 = A.fwd; }
		else if (kind == 1) turned += std::fabs(A.rollRate) * H * D;
		else { const double h = std::atan2(A.vel.x, -A.vel.z); double d = h - was; if (d > 3.14159265) d -= 6.2831853; if (d < -3.14159265) d += 6.2831853; turned += std::fabs(d) * D; was = h; if (t > 30) { if (hold == 0) hold = turned; O.kt += A.speed * KT * H / 60; } }
		O.minKt = std::min(O.minKt, A.speed * KT); O.g = std::max(O.g, A.g); O.up = std::max(O.up, A.pos.y / .3048 - ft);
		if (kind == 3 && t < .6) turned = 0;      // 從開始拉桿算
		if (kind != 2 && turned >= 360) { O.sec = t + H - (kind == 3 ? .6 : 0); O.kt = A.speed * KT; return O; }
	}
	if (kind == 2) O.sec = 360 / std::max(.01, (turned - hold) / 60);      // 30 秒後速度穩了，再量 60 秒的平均
	return O;
}
/** 導演 2027-01-02 給的範圍（秒）：筋斗（400～450 節進入）、滾轉、水平盤旋（後燃器持續）。平常拉到底落在筋斗的慢端，急轉再快 25% */
//   corner、hold：他寫的特性換成的數字【提案】：拉得滿的最低速度（低速俐落的低）、後燃器一直轉想穩在幾節（能量保持好的高、掉速多的低）
struct Want { const char* id; double loop[2], roll[2], turn[2], corner, hold; };
//   2027-01-02 後來的要求蓋過這張：俯仰快 50%（筋斗、盤旋秒數除以 1.5）、滾轉降到 75%（秒數除以 .75），fit 時照這兩個換算
static const Want Base[] = { {"F-14", {22, 26}, {1.5, 3.6}, {24, 27}, 330, 265}, {"F/A-18", {18, 22}, {1.6, 2.2}, {19, 22}, 260, 265}, {"F-35", {19, 23}, {1.8, 2.4}, {21, 24}, 280, 280}, {"F-22", {13, 16}, {1.3, 1.6}, {14, 17}, 280, 320},
	{"Su-30", {16, 19}, {1.6, 2.0}, {16, 18}, 260, 300}, {"Su-35", {13, 16}, {1.3, 1.6}, {14, 16}, 290, 330}, {"Su-47", {16, 20}, {1.5, 1.9}, {16, 19}, 260, 255}, {"Su-57", {11, 14}, {1.2, 1.5}, {12, 15}, 300, 260} };
static Want Now(const char* id) { const Want* b = Base; while (strcmp(id, b->id)) b++; Want w = *b; for (int k : {0, 1}) { w.loop[k] /= 1.5; w.turn[k] /= 1.5; w.roll[k] /= .75; } return w; }
/** 筋斗（400、450 節 × 後燃器、油門一半）離目標多遠 */
static double LoopErr(const AircraftDef& d, const Want& w)
{
	const double q = w.loop[1] - w.loop[0], mid = w.loop[1] - q * .2; double e = 0;
	for (double k : {400., 450.}) for (int r : {255, 128}) { const double s = Run(d, 0, k, r, 0, 8200).sec, x = (s - mid) / q; e += x * x + (s < w.loop[0] || s > w.loop[1] || s < 0 ? 20 : 0); }
	return e;
}
/** 湊平常幾 G、掉速、滾轉；印出來的數字填回 AzrFlightCore.cpp 的 TurnTable */
static void Fit(int i)
{
	int n = 0; TurnSpec* t = TurnSpecs(n); const AircraftDef d = MakeAircraft(i); while (d.id != t->id) t++; const Want Ww = Now(t->id), *w = &Ww; TurnSpec B = *t; double best = 1e9;
	for (double l = 4.5; l < 8.8; l += .1) for (double k = .0006; k < .02; k *= 1.1)
	{
		t->corner = w->corner; t->load = l; t->loss = k; double e = LoopErr(d, *w); if (e > best) continue;
		const Out o = Run(d, 2, 425, 255, 0, 8200); const double s = o.sec, q = w->turn[1] - w->turn[0]; e += std::pow((s - (w->turn[0] + w->turn[1]) / 2) / q * .7, 2) + std::pow((o.kt - w->hold) / 60, 2) + (s < w->turn[0] || s > w->turn[1] ? 20 : 0); if (e < best) best = e, B = *t;
	}
	*t = B;
	const double q = w->roll[1] - w->roll[0], slow = w->roll[1] - q * .12, fast = w->roll[0] + q * .12;      // 250 節滾一圈落在慢端、650 節落在快端
	for (int k = 0; k < 12; k++) { t->rollSlow *= slow / Run(d, 1, 250, 128, 0, 8200).sec; t->rollFast *= fast / Run(d, 1, 650, 128, 0, 8200).sec; }
	printf("{ \"%s\", %.2f, %.0f, %.5f, %.2f, %.2f }  差 %.2f\n", B.id, B.load, B.corner, B.loss, t->rollSlow, t->rollFast, best);
}
int main(int argc, char** argv)
{
	if (argc > 1 && !strcmp(argv[1], "fit")) { Fit(argc > 2 ? atoi(argv[2]) : 3); return 0; }
	if (argc > 1 && !strcmp(argv[1], "web")) RealTurn() = false; const double ft = 8200; printf("高度 %.0f ft；秒（最低節、最高 G）\n", ft);
	printf("機型    | 筋斗 400節後燃 450節後燃 400節半油門 450節半油門 | 急轉筋斗 425節 平常÷急轉 最快（進入節） | 盤旋後燃 穩定後（節） 急轉（節） | 盤旋第一圈 425節 平常 急轉 | 滾轉 250 425 650節 | 最高G 平常 急轉\n");
	for (int i = 0; i < AircraftCount(); i++)
	{
		const AircraftDef d = MakeAircraft(i); double best = 99, bk = 0, g = 0, hg = 0; for (double k = 220; k <= 900; k += 15) { const Out o = Run(d, 0, k, 255, 255, ft); const bool Flip = d.supportsPSM && k / KT < d.psmMaxEntrySpeed + 5; if (Flip) continue; hg = std::max(hg, o.g); if (o.sec > 0 && o.sec < best) { best = o.sec; bk = k; } g = std::max(g, Run(d, 0, k, 255, 0, ft).g); }      // Flip＝低速按急轉是過失速機動，不算筋斗
		const auto T = [&](int kind, double k, int r2, int l2) { return Run(d, kind, k, r2, l2, ft); }; const double n = T(0, 425, 255, 0).sec, h = T(0, 425, 255, 255).sec; const Out a = T(2, 425, 255, 0), b = T(2, 425, 255, 255);
		printf("%-7s | %.1f %.1f %.1f %.1f | %.1f %.2f %.1f(%.0f) | %.1f(%.0f) %.1f(%.0f) | %.1f %.1f | %.2f %.2f %.2f | %.1f %.1f\n", d.id.c_str(), T(0, 400, 255, 0).sec, T(0, 450, 255, 0).sec, T(0, 400, 128, 0).sec, T(0, 450, 128, 0).sec, h, n / h, best, bk, a.sec, a.kt, b.sec, b.kt, T(3, 425, 255, 0).sec, T(3, 425, 255, 255).sec, T(1, 250, 128, 0).sec, T(1, 425, 128, 0).sec, T(1, 650, 128, 0).sec, g, hg);
	}
	for (double k : {300., 600., 850.}) { const AircraftDef d = MakeAircraft(3); printf("%s %.0f 節進筋斗 %.1f 秒、多高 %.0f ft、最慢 %.0f 節；急轉 %.1f\n", d.id.c_str(), k, Run(d, 0, k, 255, 0, ft).sec, Run(d, 0, k, 255, 0, ft).up, Run(d, 0, k, 255, 0, ft).minKt, Run(d, 0, k, 255, 255, ft).sec); }
}
