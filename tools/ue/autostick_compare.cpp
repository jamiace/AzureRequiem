// 自動推桿新舊比較：同一條航點、同一架 F-14、同一套飛行模型和手把輸入，各飛一遍，用數字比順不順。不需要雲形資料。
//   clang++ -std=c++20 -O2 -w -I ue/Source/AzureRequiem -I ue/Source/AzrWeather/Public tools/ue/autostick_compare.cpp ue/Source/AzureRequiem/Flight/*.cpp ue/Source/AzureRequiem/Input/AzrInputCore.cpp -o <暫存>/cmp
//   <暫存>/cmp                                         內建路線全部跑（1 秒內）；新版沒飛完、比路線最低點低 40 m 以上或掀翻後沒翻回正面就回傳 1
//   <暫存>/cmp <航點檔> <起點 北,東,高,方位>            只跑這個航點檔
//   <暫存>/cmp <flight_path.py 產生的逐格路線 csv> [幾秒取一個航點，預設 8]
//   <暫存>/cmp -many [幾條，預設 300]                亂數路線（300 條約 15 秒），看有沒有哪種路線會壞掉；再跑一次中途掀翻的
//   最後加 -dump <檔>：每 .1 秒存一列（路線、新舊、秒、北、東、高、傾斜、俯仰、滾轉速率、舵）
// 舊＝SeekStick（AzrGunTest.h，原本的 AutoStick，算法沒改），新＝AutoStick
#include "Game/AzrGunTest.h"
#include "Flight/AzrFlightData.generated.h"
#include "Flight/AzrMath.h"
#include "Input/AzrInputCore.h"
#include <cstdio>
#include <cstring>
#include <fstream>
#include <random>
#include <sstream>
#include <string>
using azrjet::WayPoint; using P3 = azrw::plane::V3;
constexpr double H = 1 / 60., Deg = 57.29577951, Settle = 20;
struct Route { std::string name; double n, e, h, az; std::vector<WayPoint> way; bool straight = false; double knock = -1; P3 spin{1, .5, .3}; };      // straight：航點在一條直線上，Settle 秒後量殘餘晃動；knock：第幾秒被震波掀翻
struct Score
{
	double sec = 0, rate = 0, acc = 0, bank = 0, wobble = 0, nod = 0, extra = 0, off = 0, miss = 0, low = 1e9, slip = 0, rud = 0, g = 0, back = -1; int flips = 0; bool done = false;
};
static FILE* Dump = nullptr;
static double YawOf(const azrjet::SeekStick&) { return 0; }
static double YawOf(const azrjet::AutoStick& a) { return a.yaw; }
static void LetGo(azrjet::SeekStick&) {}
static void LetGo(azrjet::AutoStick& a) { a.Release(); }

template <class Stick> Score Fly(const Route& R, const char* tag)
{
	using namespace azr; static const AircraftDef D = [] { AircraftDef d; for (int i = 0; i < AircraftCount(); i++) if (MakeAircraft(i).id == "F-14") d = MakeAircraft(i); return d; }(); static const FlightCommon C = MakeFlightCommon();
	AircraftState s; s.pos = V3(R.e, R.h, -R.n); s.SetHeading(R.az); s.UpdateAxes(); s.speed = D.cruiseSpeed; s.vel = V3(s.fwd.x * s.speed, s.fwd.y * s.speed, s.fwd.z * s.speed);
	Stick A; A.way = R.way; FlightInputProcessor in; RawFlightInput r; r.hasPad = true; Score o;
	azrjet::SmoothPath path; path.Build(R.n, R.e, R.h, R.az / Deg, 0, R.way, 0); size_t at = 0;      // 新舊都拿這條曲線當「路徑」
	std::vector<double> near(R.way.size(), 1e9); double b0 = 1e9, b1 = -1e9, p0 = 1e9, p1 = -1e9, last = 0, sign = 0, peak = 0, prev = R.h, tum = 0, calm = 0, free = 0, plan = 0, h = R.h; V3 axis;
	for (const WayPoint& w : R.way) { plan += std::fabs(w.h - h); h = w.h; }
	int i = 0; for (; i < 600 * 60 && !A.Done(); i++)
	{
		const double t = i * H; if (R.knock >= 0 && i == int(R.knock * 60)) { tum = 6; axis = m::normalize(m::add(m::add(m::scale(s.fwd, R.spin.x), m::scale(s.right, R.spin.y)), m::scale(s.up, R.spin.z))); }      // 和 AzrSimNuke.cpp 一樣：轉速每秒乘 e^-.9
		const bool letGo = tum * tum > .0025;      // FAzrCombat::Tumbling
		A.Step(s, H); if (letGo) LetGo(A); r.padRoll = letGo ? 0 : A.roll; r.padPitch = letGo ? 0 : A.pitch; r.padYaw = letGo ? 0 : YawOf(A); r.padThrottle = A.throttle;
		const ControlInput c = in.Poll(r, H); if (tum >= .02) s.quat = m::qnormalize(m::mul(m::axisAngle(axis, tum * H), s.quat)); StepFlight(s, D, C, kHardCeilingFt, c, H); if (tum >= .02) tum *= std::exp(-H * .9); else tum = 0;
		const P3 p = azrjet::N(s.pos); const double bank = s.Bank() * Deg, pit = s.PitchAngle() * Deg, rate = s.rollRate * Deg, v = std::max(m::len(s.vel), 1.0);
		for (size_t k = 0; k < near.size(); k++) near[k] = std::min(near[k], std::sqrt(std::pow(R.way[k].n - p.x, 2) + std::pow(R.way[k].e - p.y, 2) + std::pow(R.way[k].h - p.z, 2)));
		double best = 1e9; size_t to = at; for (size_t k = at; k < std::min(at + 60, path.pt.size()); k++) { const auto& q = path.pt[k]; const double d = std::sqrt(std::pow(q.n - p.x, 2) + std::pow(q.e - p.y, 2) + std::pow(q.h - p.z, 2)); if (d < best) best = d, to = k; } at = to; o.off = std::max(o.off, best);
		o.rate = std::max(o.rate, std::fabs(rate)); if (i) o.acc = std::max(o.acc, std::fabs(rate - last) / H); last = rate; o.bank = std::max(o.bank, std::fabs(bank)); o.low = std::min(o.low, p.z); o.extra += std::fabs(p.z - prev); prev = p.z; o.g = std::max(o.g, s.g);
		if (std::fabs(rate) > 2 && rate * sign <= 0) { if (sign) o.flips++; sign = rate; }      // 滾轉方向反過來一次（每秒 2 度以下不算）
		o.slip = std::max(o.slip, std::fabs(std::atan2(m::dot(s.vel, s.right) / v, m::dot(s.vel, s.fwd) / v)) * Deg); o.rud = std::max(o.rud, std::fabs(c.yaw));
		if (R.straight && t > Settle) { b0 = std::min(b0, bank); b1 = std::max(b1, bank); p0 = std::min(p0, pit); p1 = std::max(p1, pit); }
		if (R.knock >= 0 && t > R.knock && !letGo && o.back < 0) { if (!free) free = t; calm = std::fabs(bank) < 100 ? calm + H : 0; if (calm > 1) o.back = t - free - 1; }      // 接手後幾秒翻回正面（傾斜 100 度內滿 1 秒；還在轉彎的不必擺平）
		if (Dump && i % 6 == 0) fprintf(Dump, "%s,%s,%.1f,%.0f,%.0f,%.1f,%.2f,%.2f,%.2f,%.3f,%.3f,%.3f\n", R.name.c_str(), tag, t, p.x, p.y, p.z, bank, pit, rate, c.roll, c.pitch, c.yaw);
	}
	o.sec = i * H; o.done = A.Done(); if (b1 > b0) { o.wobble = b1 - b0; o.nod = p1 - p0; } o.extra = std::max(0.0, o.extra - plan); for (double d : near) o.miss = std::max(o.miss, d); return o;
}

static Route FromFly(const char* file, double every)      // flight_path.py、錄影用的逐格路線：t,x_m,y_m,z_m,yaw,…
{
	Route R; R.name = std::strrchr(file, '/') ? std::strrchr(file, '/') + 1 : file; std::ifstream F(file); std::string L; double mark = every, t, n, e, h, az; bool any = false;
	while (std::getline(F, L)) if (sscanf(L.c_str(), "%lf,%lf,%lf,%lf,%lf", &t, &n, &e, &h, &az) == 5) { if (!any) { R.n = n; R.e = e; R.h = h; R.az = az; any = true; } else if (t >= mark) { R.way.push_back({n, e, h, 0}); mark += every; } } return R;
}
static std::vector<WayPoint> Load(const char* file)
{
	std::vector<WayPoint> way; std::ifstream F(file); std::string L; while (std::getline(F, L)) { WayPoint w; if (!L.empty() && L[0] != '#' && sscanf(L.c_str(), "%lf,%lf,%lf,%lf", &w.n, &w.e, &w.h, &w.throttle) >= 3) way.push_back(w); } return way;
}
static std::vector<Route> BuiltIn()
{
	std::vector<Route> L;      // 自己寫的，專門找毛病用，不是展示路線
	L.push_back({"展示路線", -3559, -3161, 800, 317.4, {{1316, -7683, 800, 0}, {4857, -9553, 800, 0}, {8546, -6277, 900, 0}, {7068, -1911, 1400, 1}, {2419, 2012, 3200, 1}, {-4783, 1635, 3600, 0}, {-8236, 6592, 3300, 0}}});      // tools/ue/f14/island_tour.csv
	L.push_back({"直線平飛", 0, 0, 1500, 0, {{5000, 0, 1500, 0}, {10000, 0, 1500, 0}, {15000, 0, 1500, 0}, {20000, 0, 1500, 0}}, true});
	L.push_back({"直線_頭歪4度偏150m", 0, 150, 1500, 4, {{5000, 0, 1500, 0}, {10000, 0, 1500, 0}, {15000, 0, 1500, 0}, {20000, 0, 1500, 0}}, true});
	L.push_back({"直線爬升9度_後燃", 0, 0, 800, 0, {{6000, 0, 1750, 1}, {12000, 0, 2700, 1}, {18000, 0, 3650, 1}, {24000, 0, 4600, 1}, {30000, 0, 5550, 1}}, true});
	L.push_back({"小S_雲邊穿梭", 0, 0, 1800, 0, {{3000, 600, 1900, 0}, {6000, -600, 2000, 0}, {9000, 600, 1900, 0}, {12000, -600, 1800, 0}, {15000, 0, 1800, 0}}});
	L.push_back({"直角彎", 0, 0, 1500, 0, {{6000, 0, 1500, 0}, {6000, 6000, 1500, 0}, {12000, 6000, 1500, 0}, {12000, 0, 1500, 0}}});
	L.push_back({"髮夾彎", 0, 0, 2000, 0, {{6000, 0, 2000, 0}, {7500, 2500, 2000, 0}, {0, 3500, 2000, 0}}});
	L.push_back({"第一點在背後", 0, 0, 2000, 0, {{-6000, 300, 2000, 0}, {-12000, 0, 2000, 0}}});
	L.push_back({"急爬升_後燃", 0, 0, 500, 0, {{3000, 0, 500, 1}, {7000, 0, 3000, 1}, {11000, 0, 3000, 1}, {16000, 0, 3000, 0}}});
	L.push_back({"俯衝到200m改平", 0, 0, 3500, 0, {{4000, 0, 3500, 0}, {11000, 0, 200, 0}, {16000, 0, 200, 0}, {21000, 0, 200, 0}}});
	L.push_back({"邊轉邊俯衝再爬", 0, 0, 3000, 0, {{4000, 0, 3000, 0}, {8000, 3000, 1000, 0}, {6000, 8000, 400, 1}, {0, 9000, 2500, 1}, {-6000, 6000, 3000, 0}}});
	L.push_back({"大S_掠過雲頂", 0, 0, 2500, 0, {{5000, 2500, 3000, 0}, {10000, -1000, 2600, 0}, {15000, 3000, 3200, 0}, {21000, 0, 2800, 0}}});
	L.push_back({"平飛被掀翻", 0, 0, 3000, 0, {{8000, 0, 3000, 0}, {16000, 0, 3000, 0}, {24000, 0, 3000, 0}}, false, 15});
	return L;
}
/** 亂數路線：每段 3～8 km、每次轉 ±110 度以內、坡度 ±20 度以內、高 300～6,000 m、油門有開有關。knock＝中途掀翻一次，翻的方向也是亂數 */
static int Many(int count, bool knock)
{
	std::mt19937 g(1229); const auto U = [&](double a, double b) { return a + (b - a) * (g() / 4294967296.0); }; const char* const Name[] = {"滾轉反向次數", "滾轉峰值 度/秒", "滾轉變化 度/秒²", "最大傾斜 度", "多餘高度起伏 m", "離曲線最遠 m", "離航點最遠 m", "比路線最低點低 m", "側滑 度", "掀翻後接手到翻回正面 秒"};
	constexpr int K = 10; std::vector<double> v[2][K]; int more[K] = {}, stuck[2] = {}, sea[2] = {};
	for (int r = 0; r < count; r++)
	{
		Route R{"亂數" + std::to_string(r), 0, 0, U(800, 4000), 0}; double n = 0, e = 0, h = R.h, a = 0, floor = R.h; const int legs = 4 + int(U(0, 4)); for (int i = 0; i < legs; i++) { const double d = U(3000, 8000); a += i ? U(-1.92, 1.92) : U(-.5, .5); n += std::cos(a) * d; e += std::sin(a) * d; h = std::clamp(h + d * std::tan(U(-.35, .35)), 300.0, 6000.0); R.way.push_back({n, e, h, U(0, 1) < .3 ? 1.0 : 0.0}); floor = std::min(floor, h); }
		if (knock) { R.knock = U(12, 40); R.spin = {U(-1, 1), U(-1, 1), U(-1, 1)}; }
		const Score S[2] = {Fly<azrjet::SeekStick>(R, "舊"), Fly<azrjet::AutoStick>(R, "新")}; double x[2][K];
		for (int k = 0; k < 2; k++) { const Score& o = S[k]; const double y[K] = {double(o.flips), o.rate, o.acc, o.bank, o.extra, o.off, o.miss, std::max(0.0, floor - o.low), o.slip, o.back < 0 ? 99 : o.back}; for (int j = 0; j < K; j++) v[k][j].push_back(x[k][j] = y[j]); stuck[k] += !o.done; sea[k] += o.low < 50; }
		for (int j = 0; j < K; j++) more[j] += x[1][j] > x[0][j] * 1.02 + .05;
	}
	printf("亂數路線 %d 條%s\n項目｜舊 中位數／第 95 百分位／最大｜新 中位數／第 95 百分位／最大｜新版比較差的條數\n", count, knock ? "，每條中途掀翻一次" : "");
	for (int j = 0; j < K - !knock; j++) { printf("%s", Name[j]); for (int k = 0; k < 2; k++) { auto& a = v[k][j]; std::sort(a.begin(), a.end()); printf("｜%.1f／%.1f／%.1f", a[a.size() / 2], a[a.size() * 95 / 100], a.back()); } printf("｜%d\n", more[j]); }
	printf("沒飛完（10 分鐘內）：舊 %d、新 %d。低過 50 m：舊 %d、新 %d\n", stuck[0], stuck[1], sea[0], sea[1]); return stuck[1] || sea[1] > sea[0];
}
int main(int c, char** v)
{
	if (c > 2 && !std::strcmp(v[c - 2], "-dump")) { Dump = fopen(v[c - 1], "w"); if (!Dump) return 2; fprintf(Dump, "route,stick,t,n,e,h,bank,pitch,rollrate,roll,pull,yaw\n"); c -= 2; }
	if (c > 1 && !std::strcmp(v[1], "-many")) { const int k = c > 2 ? atoi(v[2]) : 300; return Many(k, false) | Many(k, true); }
	std::vector<Route> L; double n, e, h, az;
	if (c < 2) L = BuiltIn(); else if (c > 2 && sscanf(v[2], "%lf,%lf,%lf,%lf", &n, &e, &h, &az) == 4) L.push_back({v[1], n, e, h, az, Load(v[1])}); else L.push_back(FromFly(v[1], c > 2 ? atof(v[2]) : 8));
	if (L[0].way.empty()) { fprintf(stderr, "讀不到航點\n"); return 2; }
	printf("路線｜版本｜秒｜滾轉反向次數｜滾轉峰值 度/秒｜滾轉變化 度/秒²｜最大傾斜 度｜直線晃動 左右/上下 度｜多餘高度起伏 m｜離曲線最遠 m｜離航點最遠 m｜最低 m｜側滑 度｜方向舵｜G\n"); int bad = 0;
	for (const Route& R : L)
	{
		const Score S[2] = {Fly<azrjet::SeekStick>(R, "舊"), Fly<azrjet::AutoStick>(R, "新")}; double floor = R.h; for (const WayPoint& w : R.way) floor = std::min(floor, w.h);
		for (int k = 0; k < 2; k++) { const Score& o = S[k]; printf("%s｜%s｜%.0f%s｜%d｜%.0f｜%.0f｜%.0f｜", R.name.c_str(), k ? "新" : "舊", o.sec, o.done ? "" : "(沒飛完)", o.flips, o.rate, o.acc, o.bank); if (R.straight) printf("%.2f/%.2f｜", o.wobble, o.nod); else printf("－｜"); printf("%.0f｜%.0f｜%.0f｜%.0f｜%.1f｜%.2f｜%.1f", o.extra, o.off, o.miss, o.low, o.slip, o.rud, o.g); if (R.knock >= 0) printf("｜接手後 %.1f 秒翻回正面", o.back); printf("\n"); }
		std::string why; const Score &O = S[0], &W = S[1]; const auto Worse = [&](bool b, const char* what) { if (b) why += std::string(why.empty() ? "" : "、") + what; };
		Worse(!W.done, "沒飛完"); Worse(W.flips > O.flips, "滾轉反向變多"); Worse(W.rate > O.rate + .5, "滾轉峰值變大"); Worse(W.acc > O.acc + 1, "滾轉變化變大"); Worse(W.wobble > O.wobble + .05 || W.nod > O.nod + .05, "直線晃動變大"); Worse(W.extra > O.extra + 5, "高度起伏變大"); Worse(W.off > O.off + 5, "離曲線變遠"); Worse(W.miss > O.miss + 5, "離航點變遠"); Worse(W.low < O.low - 5, "最低點變低"); Worse(R.knock >= 0 && (W.back < 0 || W.back > O.back + .5), "掀翻後翻回正面變慢");
		if (!why.empty()) printf("   ↑ 新版變差：%s\n", why.c_str());
		if (!W.done || W.low < floor - 40 || (R.knock >= 0 && W.back < 0)) { bad++; printf("   ✗ 不合格：沒飛完、比路線最低點低 40 m 以上，或掀翻後沒翻回正面\n"); }
	}
	if (Dump) fclose(Dump); return bad ? 1 : 0;
}
