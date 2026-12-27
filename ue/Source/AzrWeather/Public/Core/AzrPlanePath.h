// AzrPlanePath：從路線（每列 8 個數字，AzrShotRunner 的 FlyPath）算出飛機每一刻的姿態、桿量、推力、掠角和攝影機。純 C++，g++ 測得到（tools/ue/f14/plane_path_test.cpp）
//   飛機照路線的位置飛，姿態由飛行軌跡決定：轉彎要多少升力就傾斜多少，機鼻在速度方向上面一點（攻角）。路線檔裡的方位、俯仰、傾斜是空拍鏡頭用的，這裡不看。
//   座標：北 x、東 y、上 z（公尺）。桿量定義同網頁 src/render/aircraftRig.ts：pitch 正＝拉桿、roll 正＝右滾、yaw 正＝右舵。
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

namespace azrw::plane
{
struct V3 { double x = 0, y = 0, z = 0; };
inline V3 operator+(V3 a, V3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline V3 operator-(V3 a, V3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline V3 operator*(V3 a, double k) { return {a.x * k, a.y * k, a.z * k}; }
inline double Dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline V3 Cross(V3 a, V3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline double Len(V3 a) { return std::sqrt(Dot(a, a)); }
inline V3 Unit(V3 a) { const double n = Len(a); return n > 1e-9 ? a * (1.0 / n) : V3{1, 0, 0}; }
inline double Clamp(double v, double a, double b) { return v < a ? a : v > b ? b : v; }
inline double Smooth(double a, double b, double x) { const double t = Clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
inline double Mix(double a, double b, double t) { return a + (b - a) * t; }

struct PlaneState
{
	V3 pos, fwd{1, 0, 0}, up{0, 0, 1};      // 機鼻方向、機背方向
	V3 camFwd{1, 0, 0}, camUp{0, 0, 1};      // 追尾鏡頭用：慢半拍的飛行方向和傾斜
	V3 camDrift;      // 飛機比鏡頭快半拍、竄出去多少（m，鏡頭離 40 m 時）：拉機頭往上竄、轉彎往內側帶、加速往前衝
	double speed = 0, alphaDeg = 0, nG = 1, pitch = 0, roll = 0, yaw = 0, throttle = .5, ab = 0, brake = 0, sweep = 0, highG = 0, land = 0, rollK = 0;      // 桿量 −1～1、其他 0～1；highG、land（正下方是陸地）只有自己開飛機時有；rollK＝滾轉桿的真實比例（滿桿 125 度／秒），翼尖尾跡用
};

// 模型一片舵面要轉幾度（同網頁 rigAngle 的 F-14 那幾格）。Role：1 平尾 2 襟翼 3 前緣縫翼 4 方向舵 5 擾流板 6 減速板
struct RigPart { int role = 0, side = 0, idx = 0; double min = 0, max = 0; };
inline double RigAngleDeg(const RigPart& p, const PlaneState& s, double sweepDeg)
{
	const double man = Smooth(4, 14, s.alphaDeg), low = 1 - Smooth(70, 100, s.speed); double a = 0;
	static const double Free[4] = {0, 0, 8.89, 31.1}, Lock[4] = {0, .09, 11.39, 36.61};      // 後掠後襟翼會卡到機身：模型量出來的（rig_from_glb.mjs）
	switch (p.role)
	{
	case 1: a = (s.pitch > 0 ? -s.pitch * 33 : -s.pitch * 10) - p.side * s.roll * 7; break;
	case 2: { const int i = std::min(std::max(p.idx, 0), 3); a = std::max(man * 10, low * 35) * (sweepDeg <= Free[i] ? 1 : sweepDeg >= Lock[i] ? 0 : 1 - Smooth(Free[i], Lock[i], sweepDeg)); break; }
	case 3: a = std::max(man * 7, low * 17); break;
	case 4: a = s.yaw * 30; break;
	case 5: a = std::max(0.0, p.side * s.roll) * 55 * (1 - Smooth(38, 42, sweepDeg)); break;
	case 6: a = s.brake * 60; break;
	default: break;
	}
	return Clamp(a, p.min, p.max);
}
inline double NozzleClose(const PlaneState& s) { return Smooth(.25, .85, s.throttle) * (1 - Clamp(s.ab, 0, 1)); }

class PlanePath
{
public:
	static constexpr double Hz = 60;
	bool Build(const std::vector<std::array<double, 4>>& P)      // 秒、北、東、高
	{
		S.clear(); if (P.size() < 2 || P.back()[0] <= P[0][0]) return false;
		const int n = int((P.back()[0] - P[0][0]) * Hz) + 1; T0 = P[0][0]; S.resize(n); std::vector<V3> v(n), a(n); size_t j = 1;
		for (int i = 0; i < n; i++)
		{
			const double t = T0 + i / Hz; while (j + 1 < P.size() && P[j][0] < t) j++;
			const double k = Clamp((t - P[j - 1][0]) / std::max(P[j][0] - P[j - 1][0], 1e-9), 0, 1);
			S[i].pos = {Mix(P[j - 1][1], P[j][1], k), Mix(P[j - 1][2], P[j][2], k), Mix(P[j - 1][3], P[j][3], k)};
		}
		Unstall();
		for (int i = 0; i < n; i++) { const int l = std::max(i - 1, 0), h = std::min(i + 1, n - 1); v[i] = (S[h].pos - S[l].pos) * (Hz / std::max(h - l, 1)); }
		Blur(v, .30);
		for (int i = 0; i < n; i++) { const int l = std::max(i - 1, 0), h = std::min(i + 1, n - 1); a[i] = (v[h] - v[l]) * (Hz / std::max(h - l, 1)); }
		Blur(a, .35);
		std::vector<V3> up(n), fw(n); const double g = 9.81;
		for (int i = 0; i < n; i++)
		{
			PlaneState& s = S[i]; s.speed = Len(v[i]); const V3 f = Unit(v[i]);
			V3 L = a[i] + V3{0, 0, g}; L = L - f * Dot(L, f);      // 升力＝垂直於速度的加速度＋撐住重量
			V3 w = V3{0, 0, 1} - f * f.z; const double wl = Len(w); w = Unit(w);
			// 路線檔推頭時會要求負升力；真的飛機不會因此翻肚子。向上的那一份最少留 0.45 g【提案】
			const double lift = Dot(L, w); if (wl > .1 && lift < .45 * g) L = L + w * (.45 * g - lift);
			s.nG = Len(L) / g; up[i] = Unit(L); fw[i] = f;
		}
		Blur(up, .30);
		for (int i = 0; i < n; i++)
		{
			PlaneState& s = S[i]; s.up = Unit(up[i] - fw[i] * Dot(up[i], fw[i]));
			s.alphaDeg = Clamp(3.2 * s.nG * std::pow(210 / std::max(s.speed, 60.0), 2), 0, 16);      // 210 m/s 平飛約 3 度【提案】
			const double r = s.alphaDeg * 0.017453292519943295; const V3 f = fw[i] * std::cos(r) + s.up * std::sin(r); s.up = Unit(s.up * std::cos(r) - fw[i] * std::sin(r)); s.fwd = Unit(f);
		}
		// 桿量：機身實際轉多快 ÷ 參考轉速。路線轉得很緩，照網頁的滿桿轉速（俯仰 40.7、滾轉 125 度／秒）舵面幾乎不動，所以參考值改小【提案】
		std::vector<double> p(n), q(n), y(n), th(n), ab(n), br(n), sw(n); const double Rp = 60, Rq = 14, Ry = 7;
		for (int i = 0; i < n; i++)
		{
			const PlaneState &A = S[std::max(i - 3, 0)], &B = S[std::min(i + 3, n - 1)]; const double dt = (std::min(i + 3, n - 1) - std::max(i - 3, 0)) / Hz, D = 57.29577951308232 / std::max(dt, 1e-6);
			const PlaneState& s = S[i]; const V3 rt = Cross(s.up, s.fwd), df = B.fwd - A.fwd, du = B.up - A.up;      // 北東上是左手系：上 × 前＝右
			q[i] = Clamp(Dot(df, s.up) * D / Rq, -1, 1); p[i] = Clamp(Dot(du, rt) * D / Rp, -1, 1);
			const double yr = Dot(df, rt) * D; y[i] = Clamp(yr / Ry + .35 * p[i], -1, 1);      // 進出彎時方向舵跟著副翼踩一點
			// 推力：加速＋爬升＋阻力（以重量為單位）；大於 .62 要開後燃器，小於 0 才開減速板【提案】
			const double need = Dot(a[i], fw[i]) / 9.81 + fw[i].z + .10 + .025 * s.nG * s.nG;
			// 油門只管看得到的東西（噴口開合、淡藍熱氣、噴口裡的光），照網頁版 FlightPhysics.ts：推力 ÷ 軍用推力 × .8，後燃器＝1。F-14 的阻力約 1.09e-5 v²、軍用推力約 .86 g × e^(−高度/15400)（用網頁的 dragAt、milThrustAt 算出來擬合，平飛 216 m/s 是 .41）
			const double hold = (need - .10 - .025 * s.nG * s.nG) / (.86 * std::exp(-std::max(0.0, s.pos.z) / 15400)) + 1.09e-5 * s.speed * s.speed;
			ab[i] = Clamp((need - .62) / .25, 0, 1); th[i] = std::max(.08, .8 * Clamp(hold, 0, 1) * (1 - ab[i]) + ab[i]); br[i] = Clamp((-need - .02) / .22, 0, 1);
			sw[i] = Clamp((s.speed * 3.6 - 520) / (1250 - 520), 0, 1);
		}
		Lag(p, 14); Lag(q, 12); Lag(y, 12); Lag(th, 5); Lag(ab, 2.5); Lag(br, 4); Lag(sw, .8);      // 同網頁的跟隨速度；後燃器、減速板慢一點【提案】
		V3 cf = fw[0], cu = S[0].up, dr{};
		for (int i = 0; i < n; i++)
		{
			PlaneState& s = S[i]; s.roll = p[i]; s.rollK = p[i] * Rp / 125; s.pitch = q[i]; s.yaw = y[i]; s.throttle = th[i]; s.ab = ab[i]; s.brake = br[i]; s.sweep = sw[i];
			const double kf = 1 - std::exp(-3.2 / Hz), ku = 1 - std::exp(-1.8 / Hz); cf = Unit(cf + (fw[i] - cf) * kf);
			cu = Unit(cu + (Unit(V3{0, 0, 1} * .55 + s.up * .45) - cu) * ku); s.camFwd = cf; s.camUp = Unit(cu - cf * Dot(cu, cf));      // 鏡頭跟著傾斜約一半，看得出飛機在滾【提案】
			// 鏡頭像用彈簧拖在飛機後面：飛機受多大加速度，就先竄出去一點，約半秒後鏡頭才跟上；飛機不會一直釘在畫面正中央（攝影審片 12-26）。最多約 6 m【提案】
			V3 want = a[i] * .16; const double wl = Len(want); if (wl > 1e-6) want = want * (6 * std::tanh(wl / 6) / wl); dr = dr + (want - dr) * (1 - std::exp(-2.2 / Hz)); s.camDrift = dr;
		}
		return true;
	}
	PlaneState At(double t) const
	{
		if (S.empty()) return {};
		const double x = Clamp((t - T0) * Hz, 0, double(S.size() - 1)); const int i = std::min(int(x), int(S.size()) - 2 < 0 ? 0 : int(S.size()) - 2); const PlaneState &A = S[i], &B = S[std::min(i + 1, int(S.size()) - 1)]; const double k = x - i; PlaneState o;
		const auto M = [k](V3 a, V3 b) { return a + (b - a) * k; };
		o.pos = M(A.pos, B.pos); o.fwd = Unit(M(A.fwd, B.fwd)); o.up = Unit(M(A.up, B.up)); o.camFwd = Unit(M(A.camFwd, B.camFwd)); o.camUp = Unit(M(A.camUp, B.camUp)); o.camDrift = M(A.camDrift, B.camDrift);
		for (double PlaneState::*m : {&PlaneState::speed, &PlaneState::alphaDeg, &PlaneState::nG, &PlaneState::pitch, &PlaneState::roll, &PlaneState::yaw, &PlaneState::throttle, &PlaneState::ab, &PlaneState::brake, &PlaneState::sweep, &PlaneState::highG, &PlaneState::land, &PlaneState::rollK}) o.*m = Mix(A.*m, B.*m, k);
		return o;
	}
	bool Valid() const { return !S.empty(); }
	// 即時操控用：每 1/60 秒接一筆，只留最近 40 秒（翼尖尾跡要往回看）。錄影仍用 Build 一次算完整條
	void Push(const PlaneState& s) { S.push_back(s); if (S.size() > 60 * 60) { S.erase(S.begin(), S.begin() + 20 * 60); T0 += 20.0; } }
	void Clear() { S.clear(); T0 = 0; }
	double End() const { return T0 + (double(S.size()) - 1) / Hz; }

private:
	std::vector<PlaneState> S; double T0 = 0;
	static void Blur(std::vector<V3>& a, double sec)      // 高斯平滑，前後對稱，不會慢半拍
	{
		const int n = int(a.size()), R = int(sec * Hz * 2.5); std::vector<double> w(R + 1); for (int i = 0; i <= R; i++) w[i] = std::exp(-.5 * std::pow(i / (sec * Hz), 2));
		std::vector<V3> o(n); for (int i = 0; i < n; i++) { V3 s; double t = 0; for (int k = -R; k <= R; k++) { const int j = std::min(std::max(i + k, 0), n - 1); s = s + a[j] * w[std::abs(k)]; t += w[std::abs(k)]; } o[i] = s * (1 / t); } a.swap(o);
	}
	// 路線檔有「停一格、下一格跳兩倍」的地方（f14_hero 每半秒一次）：飛機連鏡頭在那一格退回約 4 m，留在空中的水氣、尾跡看起來就忽然往機頭衝。
	// 走過的線不變，只把「第幾秒走到哪」抹順（標準差 .25 秒）。沒有這種格子的路線一個數字都不改
	void Unstall()
	{
		const int n = int(S.size()); if (n < 8) return; std::vector<double> d(n, 0); for (int i = 1; i < n; i++) d[i] = d[i - 1] + Len(S[i].pos - S[i - 1].pos);
		bool bad = false; for (int i = 2; i + 1 < n && !bad; i++) bad = d[i] - d[i - 1] < .1 * std::min(d[i - 1] - d[i - 2] + d[i + 1] - d[i], 20.0) && d[i + 1] - d[i] > .5; if (!bad) return;
		const int R = int(.25 * Hz * 3); std::vector<double> w(R + 1); for (int i = 0; i <= R; i++) w[i] = std::exp(-.5 * std::pow(i / (.25 * Hz), 2));
		const auto G = [&](int i) { return i < 0 ? 2 * d[0] - d[std::min(-i, n - 1)] : i >= n ? 2 * d[n - 1] - d[std::max(2 * (n - 1) - i, 0)] : d[i]; };      // 頭尾照原速往外延伸，不會變慢
		std::vector<V3> o(n); int j = 1;
		for (int i = 0; i < n; i++)
		{
			double q = 0, t = 0; for (int k = -R; k <= R; k++) { q += G(i + k) * w[std::abs(k)]; t += w[std::abs(k)]; } q = Clamp(q / t, 0, d[n - 1]);
			while (j + 1 < n && d[j] < q) j++; const double k = Clamp((q - d[j - 1]) / std::max(d[j] - d[j - 1], 1e-9), 0, 1); o[i] = S[j - 1].pos + (S[j].pos - S[j - 1].pos) * k;
		}
		for (int i = 0; i < n; i++) S[i].pos = o[i];
	}
	static void Lag(std::vector<double>& a, double k) { double v = a.empty() ? 0 : a[0]; for (double& x : a) { v += (x - v) * (1 - std::exp(-k / Hz)); x = v; } }
};

// 攝影機：繞著飛機的位置。az 180＝正後方、90＝右側、0＝正前方；el 往上；aim＝看飛機上方多少公尺（追尾時機身才落在畫面下三分之一）；fore＝看飛機中心前面多少公尺
struct PlaneCam { double az = 152, el = 8.5, dist = 29, aim = .9, fore = 5; };      // fore 5：畫面往機頭前面讓一點空間，飛機落在中央旁邊
inline PlaneCam CamByName(const std::string& n)      // 追尾：拉到 4.4 g、後燃器全開時火焰最長（噴口後約 12 m），噴口、火焰、翼尖都要在畫面內，所以比網頁（後 15.7 m、上 3.6 m）退遠；偏右 28 度，才看得到座艙罩和機身側面（攝影審片 12-26）。太陽在左邊時用 chaseL【提案】
{
	if (n == "chaseL") return {-152, 8.5, 29, .9, 5};
	if (n == "rear") return {180, 9, 30, 0};
	if (n == "side") return {95, 6, 23, 0};
	if (n == "left") return {-95, 6, 23, 0};
	if (n == "front") return {28, 9, 20, 0};
	if (n == "top") return {150, 48, 21, .3};
	if (n == "belly") return {140, -22, 20, 0};
	if (n == "canopy") return {52, 20, 8, .9, 5.2};
	if (n == "tail") return {160, 8, 13, .5};
	if (n == "far") return {160, 11, 46, 2, 8};
	return {};
}
// 也可以直接寫數字：az/el/dist/aim/fore（後兩個可省），例如 60/14/27/.5/4
inline PlaneCam CamParse(const std::string& n)
{
	PlaneCam c{0, 0, 0, .9, 5}; return std::sscanf(n.c_str(), "%lf/%lf/%lf/%lf/%lf", &c.az, &c.el, &c.dist, &c.aim, &c.fore) >= 3 ? c : CamByName(n);
}
struct CamKey { double t = 0; PlaneCam c; double move = 0; };      // move：這一段花幾秒轉過去，0＝用預設
// "0:chase;5+10:60/14/27;18:side"＝第 5 秒起花 10 秒繞到右前方，第 18 秒起用預設的秒數轉到側面
inline std::vector<CamKey> CamScript(const std::string& s)
{
	std::vector<CamKey> K; size_t i = 0;
	while (i < s.size())
	{
		const size_t e = std::min(s.find(';', i), s.size()), m = s.find(':', i);
		if (m != std::string::npos && m < e) { CamKey k; std::sscanf(s.substr(i, m - i).c_str(), "%lf+%lf", &k.t, &k.move); k.c = CamParse(s.substr(m + 1, e - m - 1)); K.push_back(k); }
		i = e + 1;
	}
	return K;
}
inline PlaneCam CamAt(const std::vector<CamKey>& K, double t, double Move = 4.0)      // 每一段開始後 4 秒內慢慢轉過去
{
	if (K.empty()) return {};
	PlaneCam c = K[0].c;
	for (size_t i = 1; i < K.size(); i++) { const double k = Smooth(0, 1, (t - K[i].t) / (K[i].move > 0 ? K[i].move : Move)); const double d = std::remainder(K[i].c.az - c.az, 360.0); c = {c.az + d * k, Mix(c.el, K[i].c.el, k), Mix(c.dist, K[i].c.dist, k), Mix(c.aim, K[i].c.aim, k), Mix(c.fore, K[i].c.fore, k)}; }
	return c;
}
// 視角變窄就照比例退遠，飛機在畫面上一樣大（60 度＝CamByName 的距離）
inline PlaneCam ForFov(PlaneCam c, double VFovDeg) { if (VFovDeg > 1) c.dist *= 0.5773502691896258 / std::tan(Clamp(VFovDeg, 10, 90) * 0.008726646259971648); return c; }
inline void PlaceCam(const PlaneState& s, const PlaneCam& c, V3& Pos, V3& Look)
{
	const double r = 0.017453292519943295; const V3 rt = Cross(s.camUp, s.camFwd);
	const V3 d = (s.camFwd * std::cos(c.az * r) + rt * std::sin(c.az * r)) * std::cos(c.el * r) + s.camUp * std::sin(c.el * r), o = s.pos + s.fwd * c.fore - s.camDrift * (c.dist / 40);
	Pos = o + d * (c.dist * (1 + .10 * s.ab + .08 * Smooth(2, 5, s.nG)));      // 開後燃器、拉高 G 時鏡頭被甩開一點，同網頁版
	Look = Unit(o + s.camUp * c.aim - Pos);
}
}  // namespace azrw::plane
