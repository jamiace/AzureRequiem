// 自動測試、錄影用的「會飛的手」：照航點推模擬手把和方向舵，飛行全部走真的飛行模型，不是照軌跡播放。純 C++，不依賴 UE（tools/ue/jet_route.cpp、autostick_compare.cpp 會測）
//   航點檔一行一個：北 m,東 m,高 m,油門 0～1（.5 以下巡航、1＝後燃器）；# 開頭是說明
//   做法：航點先串成一條平滑曲線，每格看曲線前方約 Look 秒的那一點，算出要轉多快、爬多快，再換成傾斜、拉桿、方向舵。
//   飛行模型沒有重力往下拉機頭，傾斜著不推桿機頭也不會掉；真飛機協調轉彎「傾斜多少就轉多快」的關係要自己補，見 Lift
#pragma once
#include "AzrJetBridge.h"
#include <algorithm>
#include <cmath>
#include <vector>

namespace azrjet
{
struct WayPoint { double n = 0, e = 0, h = 0, throttle = 0; };

/** 航點串成的曲線，每 Gap 公尺一點。水平：曲率連續的三次曲線（進出彎才不會一下子要滾轉）；高度：不會衝過頭的三次曲線（不會比相鄰兩個航點更低或更高） */
struct SmoothPath
{
	static constexpr double Gap = 25;
	struct Pt { double n, e, h; int way; };      // way：正要去的航點
	std::vector<Pt> pt;
	bool Empty() const { return pt.empty(); }
	/** (n0,e0,h0) 起點、hdg 機頭方位（弧度）、slope 現在爬升的斜率；first 之前的航點不要 */
	void Build(double n0, double e0, double h0, double hdg, double slope, const std::vector<WayPoint>& way, size_t first)
	{
		pt.clear(); std::vector<double> X{n0}, Y{e0}, Z{h0}, U{0}; std::vector<int> id{int(first)};
		for (size_t i = first; i < way.size(); i++)
		{
			const double d = std::hypot(way[i].n - X.back(), way[i].e - Y.back());
			if (d < 50) { if (X.size() > 1) Z.back() = way[i].h; continue; }      // 幾乎疊在一起的航點併成一個
			X.push_back(way[i].n); Y.push_back(way[i].e); Z.push_back(way[i].h); U.push_back(U.back() + std::pow(d, Alpha)); id.push_back(int(i));
		}
		const int n = int(X.size()); double end = hdg;
		pt.push_back({n0, e0, h0, int(first)});
		if (n > 1)
		{
			const double c0 = std::hypot(X[1] - X[0], Y[1] - Y[0]) / U[1];
			const std::vector<double> dx = Tangent(U, X, std::cos(hdg) * c0), dy = Tangent(U, Y, std::sin(hdg) * c0);
			std::vector<std::vector<Pt>> seg(n - 1); std::vector<double> len(n - 1);
			for (int i = 0; i + 1 < n; i++)
			{
				const double w = U[i + 1] - U[i]; const int m = std::max(8, int(std::hypot(X[i + 1] - X[i], Y[i + 1] - Y[i]) / 5)); double px = X[i], py = Y[i], run = 0;
				for (int k = 1; k <= m; k++)      // 5 m 一點，照走過的長度每 Gap 存一點；h 先放走了多遠
				{
					const double t = double(k) / m, x = Herm(X[i], X[i + 1], dx[i] * w, dx[i + 1] * w, t), y = Herm(Y[i], Y[i + 1], dy[i] * w, dy[i + 1] * w, t);
					run += std::hypot(x - px, y - py); px = x; py = y; if (k == m || run - (seg[i].empty() ? 0 : seg[i].back().h) >= Gap) seg[i].push_back({x, y, run, id[i + 1]});
				}
				len[i] = run;
			}
			std::vector<double> g(n - 1), dz(n, 0.0); for (int i = 0; i + 1 < n; i++) g[i] = (Z[i + 1] - Z[i]) / len[i];
			dz[0] = g[0] * slope > 0 ? std::copysign(std::min(std::fabs(slope), 3 * std::fabs(g[0])), g[0]) : 0;      // 最後一點改平（斜率 0）
			for (int i = 1; i + 1 < n; i++) if (g[i - 1] * g[i] > 0) { const double a = 2 * len[i] + len[i - 1], b = len[i] + 2 * len[i - 1]; dz[i] = (a + b) / (a / g[i - 1] + b / g[i]); }
			for (int i = 0; i + 1 < n; i++) for (Pt p : seg[i]) { p.h = Herm(Z[i], Z[i + 1], dz[i] * len[i], dz[i + 1] * len[i], p.h / len[i]); pt.push_back(p); }
			end = std::atan2(dy[n - 1], dx[n - 1]);
		}
		for (int pass = 0; pass < 2 && pt.size() > 2; pass++)      // 高度前後各 Soft 公尺平均兩次：爬升、改平時機頭慢慢轉，不是在航點上突然轉
		{
			const int m = int(pt.size()), w = int(Soft / Gap); std::vector<double> sum(m + 1, 0.0), h(m); for (int i = 0; i < m; i++) sum[i + 1] = sum[i] + pt[i].h;
			for (int i = 0; i < m; i++) { const int r = std::min({w, i, m - 1 - i}); h[i] = (sum[i + r + 1] - sum[i - r]) / (2 * r + 1); } for (int i = 0; i < m; i++) pt[i].h = h[i];
		}
		const Pt last = pt.back(); for (int k = 1; k <= 8000; k++) pt.push_back({last.n + std::cos(end) * Gap * k, last.e + std::sin(end) * Gap * k, last.h, int(way.size())});      // 飛完：照最後的方向一直平飛
	}
private:
	static constexpr double Soft = 900;      // 越大機頭轉得越慢，但越會從航點的高度旁邊切過去【提案】
	static constexpr double Alpha = .7;      // 參數間隔＝距離的幾次方：1 會在急彎前先往外甩，.5 會在長短段交接處轉太急【提案】
	static double Herm(double a, double b, double da, double db, double t) { const double t2 = t * t, t3 = t2 * t; return a * (2 * t3 - 3 * t2 + 1) + da * (t3 - 2 * t2 + t) + b * (3 * t2 - 2 * t3) + db * (t3 - t2); }
	/** 曲率連續的三次曲線在每一點的切線；頭照機頭方向，尾不彎 */
	static std::vector<double> Tangent(const std::vector<double>& u, const std::vector<double>& p, double d0)
	{
		const int n = int(u.size()); std::vector<double> d(n), c(n, 0.0); d[0] = d0;
		for (int i = 1; i < n; i++)
		{
			const double h = u[i] - u[i - 1], s = (p[i] - p[i - 1]) / h; double A = 1 / h, B = 2 / h, C = 0, R = 3 * s / h;
			if (i + 1 < n) { const double k = u[i + 1] - u[i]; B += 2 / k; C = 1 / k; R += 3 * (p[i + 1] - p[i]) / (k * k); }
			const double m = B - A * c[i - 1]; c[i] = C / m; d[i] = (R - A * d[i - 1]) / m;
		}
		for (int i = n - 2; i >= 1; i--) d[i] -= c[i] * d[i + 1];
		return d;
	}
};

struct AutoStick
{
	std::vector<WayPoint> way; size_t next = 0; double roll = 0, pitch = 0, yaw = 0, throttle = 0; SmoothPath path;
	bool Done() const { return next >= way.size(); }
	/** 想要的桿量 → 手把要推多少：抵銷 AzrInputCore 的死區 .12 和 1.35 次方曲線 */
	static double Push(double v) { return std::fabs(v) < .002 ? 0 : std::copysign(.12 + .88 * std::pow(std::min(std::fabs(v), 1.0), 1 / 1.35), v); }

	// 以下數字都是【提案】，用 tools/ue/autostick_compare.cpp 調的
	static constexpr double Look = 5;             // 往前看幾秒
	static constexpr double Early = .9;           // 爬升、下降提早幾秒動作（抵掉拉桿到機頭轉過去的時間）
	static constexpr double Chase = .5;           // 機頭和該有的坡度差 1 度，每秒補半度
	static constexpr double LiftK = 3;            // 傾斜跟著爬升、下降調整的快慢（每秒）
	static constexpr double Over = .3;            // 急彎裡機頭要往下時可以多斜多少
	static constexpr double Lift = .03;           // 平飛時機翼托著的份量，換成轉彎速率（弧度/秒）。tan(傾斜)＝轉彎速率 ÷ Lift：每秒 1.7 度斜 45 度
	static constexpr double BankMax = 1.66;       // 最多斜 95 度；平飛轉彎受 TurnMax 限制，最多約 78 度
	static constexpr double TurnMax = .14;        // 轉彎最快每秒 8 度
	static constexpr double BankSpeed = .7;       // 滾轉最快每秒 40 度
	static constexpr double BankAccel = .9;       // 滾轉加快、放慢每秒 52 度/秒
	static constexpr double Nudge = .006;         // 每秒 .34 度以內的小偏差只用方向舵，不傾斜
	static constexpr double SlowFrom = 170, SlowSpan = 30;      // 低於每秒 170 公尺開始補油門，140 全補；110 以下爬升放平
	static constexpr double UpMax = .2, DownMax = .08;      // 機頭往上、往下最快幾弧度/秒（舊版 .2、.1）
	/** 這一格手放開了（被震波掀翻）：接手時從當時的姿勢、桿子在中間重新開始，不要一放手完就突然打滿 */
	void Release() { loose = true; }
	/** 每格叫一次，算出右滾、拉桿、右舵（−1～1）和油門 */
	void Step(const azr::AircraftState& s, double dt)
	{
		const auto p = N(s.pos), f = N(s.fwd), u = N(s.up); const double az = std::atan2(f.y, f.x), pit = std::asin(std::clamp(f.z, -1.0, 1.0));
		if (path.Empty() || planned != way.size()) Plan(p, az, pit);
		const size_t was = at; Follow(p); since = at > was && Off(p, at) < 2500 ? 0 : since + dt;
		if (since > 5)      // 五秒沒往前走，或離曲線太遠（太快彎不過去、被掀走、重新起飛）：從現在的位置重排剩下的航點，不要一直繞圈追
		{
			const double r = std::max(s.speed, 60.0) / TurnMax; const auto Inside = [&](const WayPoint& w) { for (const double k : {-r, r}) if (std::hypot(w.n - p.x + std::sin(az) * k, w.e - p.y - std::cos(az) * k) < r * .95) return true; return false; };
			while (!Done() && Inside(way[next])) next++;      // 在迴轉圈裡面，怎麼轉都到不了：跳過
			Plan(p, az, pit);
		}
		throttle = Done() ? 0 : way[next].throttle;
		// 一直爬升會把速度爬光、失速往下掉幾百公尺：慢下來就自己補油門，再慢就把爬升放平。平飛、轉彎的速度到不了這裡，油門照航點檔
		const double slow = std::clamp((SlowFrom - s.speed) / SlowSpan, 0.0, 1.0), gentle = std::clamp((s.speed - SlowFrom + 2 * SlowSpan) / SlowSpan, .1, 1.0); throttle = std::max(throttle, slow);

		// 前方那一點在左右幾度、上下幾度 → 沿圓弧過去要轉多快、爬多快
		const double v = std::max(s.speed, 60.0); const SmoothPath::Pt q = At(v * Look);
		const double dn = q.n - p.x, de = q.e - p.y, d = std::max(std::hypot(dn, de), v * Look * .5); double off = std::remainder(std::atan2(de, dn) - az, 2 * kPi);
		if (std::fabs(off) > 2.6 && off * side < 0) off = side; side = off;      // 幾乎在正後方：認定一邊轉，不要左右換
		const double turn = std::clamp(2 * v / d * (std::fabs(off) < kPi / 2 ? std::sin(off) : std::copysign(1.0, off)), -TurnMax, TurnMax);
		// 高度：機頭照曲線前面一點的坡度，加上把高度差慢慢收回來
		const double miss = At(0).h - p.z, slope0 = Slope(v * Early), slope1 = Slope(v * (Early + 1)), climb = std::clamp(slope0 + std::clamp(miss / (v * 4), -.15, .15), -.6, .6 * gentle), rise = std::clamp((slope1 - slope0) + (climb - pit) * Chase, -DownMax, UpMax);
		up += (rise - up) * std::min(dt * 4, 1.0); lift += (up - lift) * std::min(dt * LiftK, 1.0);

		// 該斜多少：平飛的份量加上爬升、轉彎要的，合起來的方向
		const double slight = std::clamp(turn, -Nudge, Nudge), wantBank = std::clamp(std::atan2(turn - slight, std::max(Lift + lift, Lift - Over * std::fabs(turn))), -BankMax, BankMax);      // 急彎裡機頭還要往下：多斜一點（最多 95 度）讓轉彎自己把機頭帶下來，不推桿
		const double rx = -std::sin(az), ry = std::cos(az), now = std::atan2(u.x * rx + u.y * ry, u.z);      // 現在的傾斜，右為正
		if (std::fabs(std::remainder(now - bank, 2 * kPi)) > .6 || first || loose) { bank = now; bankRate = first ? 0 : s.rollRate; hurry = !first; hand = first ? 1 : 0; first = loose = false; }      // 剛起飛、被掀過：從現在的姿勢接起
		const double left = wantBank - bank, fast = hurry ? 2 : 1, go = std::copysign(std::min({BankSpeed * fast, std::fabs(left) * 1.6, std::sqrt(1.4 * BankAccel * fast * std::fabs(left))}), left);      // 被掀過、還沒擺回來：手腳快一倍
		if (std::fabs(left) < .15) hurry = false; hand = std::min(hand + dt * 2, 1.0);
		bankRate += std::clamp((go - bankRate) * 5, -BankAccel * fast, BankAccel * fast) * dt; bank += bankRate * dt;

		// 照「現在真的斜多少」拉桿：高度照要的走，轉彎只來自傾斜；方向舵補協調轉彎要的偏航，加上小偏差
		const double sb = std::sin(now), cb = std::cos(now), rud = Lift * sb + slight * std::max(cb, 0.0), steep = std::clamp((.6 - cb) / .35, 0.0, 1.0);
		const double hold = (up + rud * sb) / std::max(cb, .25), around = turn * sb + up * cb, pull = std::clamp(hold + (around - hold) * steep, -DownMax * std::max(cb, 0.0), .3) * std::clamp((cb + .5) / .5, 0.0, 1.0);      // 小傾斜守高度，大傾斜照要的轉彎拉
		roll = Push(hand * std::clamp(bankRate / 2.18 + (bank - now) * 1.2, -.7, .7));      // 2.18、.89、.115：滿桿每秒滾 125 度、機頭 51 度、偏航 6.6 度（F-14）
		const double pp = pull / .89 + (pull - s.pitchRate) * .5; pitch = Push(hand * std::clamp(pp < 0 ? pp / .55 : pp, -.6, .9)); yaw = Push(hand * std::clamp(rud / .115, -.5, .5));
	}
private:
	static constexpr double kPi = 3.14159265358979;
	size_t at = 0, planned = 0; double part = 0, since = 0, side = 0, up = 0, lift = 0, bank = 0, bankRate = 0, hand = 1; bool first = true, hurry = false, loose = false;
	double Off(const azrw::plane::V3& p, size_t i) const { return std::hypot(path.pt[i].n - p.x, path.pt[i].e - p.y); }
	/** 曲線前方 m 公尺處的坡度（弧度，前後各看 250 m） */
	double Slope(double m) const { return std::atan((At(m + 250).h - At(m - 250).h) / 500); }
	/** 曲線上，從現在的位置往前 m 公尺（兩點之間內插，不會一格一格跳） */
	SmoothPath::Pt At(double m) const
	{
		const double x = std::clamp(at + part + m / SmoothPath::Gap, 0.0, path.pt.size() - 1.001); const size_t i = size_t(x); const double k = x - i; const SmoothPath::Pt &a = path.pt[i], &b = path.pt[i + 1];
		return {a.n + (b.n - a.n) * k, a.e + (b.e - a.e) * k, a.h + (b.h - a.h) * k, a.way};
	}
	void Plan(const azrw::plane::V3& p, double az, double pit) { path.Build(p.x, p.y, p.z, az, std::tan(std::clamp(pit, -.45, .6)), way, next); planned = way.size(); at = 0; part = since = 0; }
	/** 走到曲線上最近的一點，只往前不往後；一次最多往前找 1.5 km，路線自己交叉也不會跳過去 */
	void Follow(const azrw::plane::V3& p)
	{
		size_t best = at; double low = Off(p, at); for (size_t i = at + 1; i < std::min(at + 60, path.pt.size()); i++) if (const double d = Off(p, i); d < low) { low = d; best = i; }
		at = best; const auto &a = path.pt[at > 0 ? at - 1 : 0], &b = path.pt[std::min(at + 1, path.pt.size() - 1)]; const double l = std::max(std::hypot(b.n - a.n, b.e - a.e), 1.0);
		part = std::clamp(((p.x - path.pt[at].n) * (b.n - a.n) + (p.y - path.pt[at].e) * (b.e - a.e)) / (l * SmoothPath::Gap), -.5, .5); next = std::max(next, size_t(path.pt[at].way));
	}
};
}  // namespace azrjet
