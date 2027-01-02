// 演出的鏡頭（開場的 Lumen 編隊、地獄犬登場）：移植自 src/main.ts 的 cineCamera、frameSubject。純 C++，不依賴 UE
//   演出開始那一刻記下方向、編隊的中心和大小，之後鏡頭只看過了幾秒，跟著帶頭那架平移
//   第二關的 anzu（登場）、repair（奈米修復）繞著 ANZU 轉；墜機那一段在 AzrCrashCam.h
#pragma once
#include "../Flight/AzrCameraCore.h"
#include "../Sim/AzrSim.h"
#include "../Sim/AzrStingray.h"
#include "../Sim/AzrTerrain.h"

namespace azrcine
{
using azr::sim::Vector3;
inline double Smooth(double x, double a, double b) { x = std::min(1., std::max(0., (x - a) / (b - a))); return x * x * (3 - 2 * x); }
inline double L(double a, double b, double u) { return a + (b - a) * u; }

/** 看著 target，再把鏡頭轉開，讓它落在畫面的 (sx, sy)（−1～1，右和上是正） */
inline void Look(azr::CameraOut& o, const Vector3& at, const Vector3& target, double aspect, double sx, double sy)
{
	const double vt = std::tan(o.fovDeg * 3.14159265358979323846 / 360), yaw = std::atan(sx * vt * aspect), pitch = -std::atan(sy * vt);
	Vector3 b(at.x - target.x, at.y - target.y, at.z - target.z); b.normalize(); Vector3 r(b.z, 0, -b.x); r.normalize(); Vector3 u(b.y * r.z - b.z * r.y, b.z * r.x - b.x * r.z, b.x * r.y - b.y * r.x);      // r＝上 × b，u＝b × r
	const auto turn = [](Vector3& p, Vector3& q, double a) { const double c = std::cos(a), s = std::sin(a); const Vector3 P(p.x * c + q.x * s, p.y * c + q.y * s, p.z * c + q.z * s), Q(q.x * c - p.x * s, q.y * c - p.y * s, q.z * c - p.z * s); p = P; q = Q; };
	turn(b, r, yaw); turn(u, b, pitch);      // 繞自己的 y 軸，再繞自己的 x 軸
	const double t = r.x + u.y + b.z; azr::Q4& q = o.quat; o.pos = azr::V3(at.x, at.y, at.z);
	if (t > 0) { const double s = .5 / std::sqrt(t + 1); q.w = .25 / s; q.x = (u.z - b.y) * s; q.y = (b.x - r.z) * s; q.z = (r.y - u.x) * s; }
	else if (r.x > u.y && r.x > b.z) { const double s = 2 * std::sqrt(1 + r.x - u.y - b.z); q.w = (u.z - b.y) / s; q.x = .25 * s; q.y = (u.x + r.y) / s; q.z = (b.x + r.z) / s; }
	else if (u.y > b.z) { const double s = 2 * std::sqrt(1 + u.y - r.x - b.z); q.w = (b.x - r.z) / s; q.x = (u.x + r.y) / s; q.y = .25 * s; q.z = (b.y + u.z) / s; }
	else { const double s = 2 * std::sqrt(1 + b.z - r.x - u.y); q.w = (r.y - u.x) / s; q.x = (b.x + r.z) / s; q.y = (b.y + u.z) / s; q.z = .25 * s; }
}

/**
 * 一個鏡頭：都是「跟著帶頭那架平移」的座標（右、上、前，公尺），所以帶頭那架畫在哪裡，鏡頭就跟到哪裡，不會抖。
 *   at0→at1：鏡頭的位置；to0→to1：看哪裡；fov：直向視角；sx、sy：看的那一點落在畫面哪裡（−1～1，右和上是正，黑邊在 ±.6 以外）
 *   bow、bowTo：中途往外彎多少（公尺，加在鏡頭、看的那一點；正中間最多），用來繞拍時中途靠近再拉開
 *   ease：0＝等速（飛機從停在空中的鏡頭旁邊衝過去，要等速才像），1＝起步和停下都慢。hand：手持的晃動（畫面高度的千分之幾）
 */
struct Shot { double t0, t1; Vector3 at0, at1, to0, to1; double fov0, fov1, sx0, sy0, sx1, sy1, ease, hand; Vector3 bow = Vector3(0, 0, 0), bowTo = Vector3(0, 0, 0); };

/** 登場三段的分鏡【提案】。長度、台詞、配樂的時間都是 Sim 定的（網頁版原樣），這裡只決定怎麼拍。最後一個鏡頭撐到演出結束，t1 之後慢慢滑，不會停死 */
inline const std::vector<Shot>& Shots(const std::string& name)
{
	// 導演 2027-01-02（玩 0.61.3）：「lumen跟地獄犬的出場鏡頭，都pan的太快了」。改到每秒最多 3.6 度又被說「你一定要這麼極端啊?」。所以取中間：繞著飛機轉，飛機留在畫面裡、背景掃過去，主要的鏡頭每秒約 7～15 度、最快不超過 20 度，起停要緩，隊名出來時慢【協調者訂的】。用 tools/ue/cine/cine_speed.py 量
	// 開場（10 秒，朝東飛、太陽在右前方）：從自機左側繞到左前方，中途靠近到機身佔畫面寬六成，再拉開 → 接著不切鏡，慢慢靠近，隊名在左下角出來，不蓋到飛機 → 隊名收掉後切到自機後面，追上去停進遊戲的追尾視角
	static const std::vector<Shot> Intro = {
		{0, 5.7, {-43, 1, 7}, {-20, 7, 41}, {2, 0, -1}, {10, 0, -8}, 35, 34, .05, .1, .1, .27, .6, .6, {9, -.5, -8.5}, {-7.5, 1.7, 5}},
		{5.7, 8.85, {-20, 7, 41}, {-14, 6, 34}, {10, 0, -8}, {9, 0, -7}, 34, 34, .1, .27, .1, .27, 1, .6},
		{8.85, 10, {5, 8, -29}, {2, 6.8, -21}, {0, 1, 8}, {0, 2, 20}, 56, 62, 0, -.06, 0, -.1, 1, .4}};
	// 地獄犬（約 19 秒，朝西飛、太陽在背後）：正面壓過來，越近越快、鏡頭往旁邊讓 → 從暴君左前方繞到座艙旁（5 秒開口）→ 繞過二號機後面，暴君從它後面露出來（二號機回話）→ 全隊和隊名
	static const std::vector<Shot> Cerb = {
		{0, 4.85, {-12, -58, 460}, {28, -17, 82}, {0, -6, -30}, {0, -3, -12}, 13, 26, 0, 0, .05, .1, .35, .6},
		{4.85, 8.9, {-8, 2, 23.5}, {-19.5, 1.9, 11.5}, {0, .9, 2}, {0, 1, 2.5}, 31, 32, -.15, -.06, -.2, -.07, 1, .5},
		{8.9, 14.95, {-80, -3, -50}, {-46, 1.5, -86}, {-26, -3, -18}, {-18, -3, 0}, 36, 34, -.42, -.13, 0, .06, 1, .5},
		{14.95, 19.2, {-98, -22, 88}, {-74, -7, 104}, {0, -5, -30}, {0, -5, -30}, 28, 28, .03, .25, .05, .26, 1, .4}};
	// 【固定，不准再改】導演 12-31 說好的就是這三個鏡頭（影片 第二關_ANZU登場_1230，提交 bce39620），連視角怎麼變都要一樣（Swell）
	// ANZU（15 秒）：右前上方貼近看現形，機身佔滿大半個畫面，邊拍邊退（0.4～3.4 秒從機首掃到機尾）→ 從頭頂壓過去、看不到盡頭的機腹 → 繞到正後方，跟玩家回來時看的是同一個方向
	static const std::vector<Shot> Anzu = {
		{0, 5.8, {190, 270, 560}, {380, 260, 600}, {0, 0, 40}, {0, 0, 0}, 40, 42, .06, .02, -.06, -.04, 1, .3},
		{5.8, 9.8, {90, -120, 660}, {60, -90, 215}, {0, 0, 60}, {-20, 0, 60}, 36, 58, 0, .05, 0, .1, 0, .7},
		{9.8, 15, {-560, 175, -760}, {-20, 115, -1090}, {0, 0, 0}, {0, 0, 0}, 42, 40, .08, .3, .06, .28, 1, .3}};
	static const std::vector<Shot> None; return name == "intro" ? Intro : name == "cerbCut" ? Cerb : name == "anzu" ? Anzu : None;
}

/** 左下角的隊徽和隊名什麼時候出來（演出第幾秒，再過 .1 秒才看得到，要在切鏡之後）、什麼時候收：放在看得到全隊的那個鏡頭，前面的近景不擋。0＝不收，留到演出結束【提案】 */
struct CardTime { double in = .5, out = 0; double bars = 0; };      // bars：第幾秒起把上下黑邊收掉（0＝不收，跟著演出一起消失）
inline CardTime Card(const std::string& name) { return name == "intro" ? CardTime{5.85, 8.35, 9.25} : name == "cerbCut" ? CardTime{14.85, 0, 0} : name == "anzu" ? CardTime{9.7, 0, 0} : CardTime(); }

/** 演出第幾秒以後才放無線電的頭像框（字幕、語音照常）：ANZU 的六角片全部關好以前，畫面上只有牠【提案】 */
inline double FaceFrom(const std::string& name) { return name == "anzu" ? 4 : 0; }

/** 開場時僚機在編隊裡輕輕浮動（公尺：右、上），看起來是人在飛，不是釘在一起。只改畫出來的位置，頭尾是 0，交還操控時就在規則算的位置上。地獄犬刻意不動：台詞說他們的間隔一直沒變【提案】 */
struct Bob { double right, up; };
inline Bob Float(double t, int who) { const double k = Smooth(t, 0, 1) * (1 - Smooth(t, 7.5, 9.5)), a = who * 2.4; return {k * (.55 * std::sin(t * .9 + a) + .25 * std::sin(t * 1.7 + a * 2)), k * (.8 * std::sin(t * 1.1 + a * 1.6) + .3 * std::sin(t * 2.3 + a))}; }

/** 演出第一格鏡頭會在哪裡：帶頭那架在 p、朝 f 飛（同 Camera::Frame 的算法，不含手持的晃動） */
inline Vector3 FirstAt(const std::string& name, const Vector3& p, const Vector3& f)
{
	const auto& list = Shots(name); if (list.empty()) return p; Vector3 fw(f.x, 0, f.z); if (fw.lengthSq() < 1e-6) fw.set(1, 0, 0); fw.normalize(); const Vector3& a = list[0].at0;
	return Vector3(p.x - fw.z * a.x + fw.x * a.z, p.y + a.y, p.z + fw.x * a.x + fw.z * a.z);
}

class Camera
{
public:
	void Reset() { bOn = false; bCut = false; bHome = false; }
	/** 上一格的鏡頭已經滑到遊戲原本的位置：演出結束不是換鏡頭，不用清掉前幾格 */
	bool Home() const { return bHome; }
	/** 剛剛換了一個鏡頭：前幾格留下來的光（TSR、雲、反射）不能用。問一次就清掉 */
	bool TookCut() { const bool b = bCut; bCut = false; return b; }
	/** back：畫的這一格比模擬慢幾秒（負的）。out 進來時是遊戲原本的鏡頭（開場最後要滑回它）。沒有演出、或對象都不在了回傳 false，用原本的鏡頭 */
	bool Frame(const azr::sim::Sim& sim, double back, double aspect, azr::CameraOut& out)
	{
		if (!sim.cine()) { bOn = false; return false; }
		bHome = false; const auto& c = *sim.cine(); if (sim.s2 && c.name == "repair") { Boss(*sim.s2, c.name, c.t0, sim.time + back, back, aspect, out); return true; }
		Vector3 p, v, f;
		if (sim.s2 && c.name == "anzu") { p = sim.s2->pos; v = sim.s2->vel; f = sim.s2->fwd; }
		else
		{
			const azr::sim::Aircraft* lead = nullptr; for (const auto* a : c.target) if (a->active() && (!lead || a->isPlayer || a->pilot == "TYRANT")) lead = a;
			if (!lead) return false;
			p = lead->pos(); v = lead->vel(); f = lead->state.fwd;
		}
		if (!bOn || Name != c.name || T0 != c.t0) { bOn = true; Name = c.name; T0 = c.t0; Fw = Vector3(f.x, 0, f.z); if (Fw.lengthSq() < 1e-6) Fw.set(1, 0, 0); Fw.normalize(); Rt = Vector3(-Fw.z, 0, Fw.x); Now = -1; Hw = std::atan2(f.x, f.z); Ht = sim.time; Hr = 0; }
		if (c.name == "anzu") Follow(std::atan2(f.x, f.z), sim.time, back, sim.time + back - c.t0);
		const std::vector<Shot>& list = Shots(c.name); if (list.empty()) return false; const double t = std::max(0., sim.time + back - c.t0);
		int k = 0; while (k + 1 < int(list.size()) && t >= list[k].t1) k++; if (k != Now) { bCut = Now >= 0 && (/* 接著同一個位置拍的不算換鏡頭 */ list[k].at0.x != list[k - 1].at1.x || list[k].at0.z != list[k - 1].at1.z); Now = k; }
		const Shot& s = list[k]; const double len = s.t1 - s.t0, x = (t - s.t0) / len; double u = x;
		if (s.ease > 0) u = x < 1 ? x + (x * x * (3 - 2 * x) - x) * s.ease * .85 : 1 + (x - 1) * (1 - s.ease * .85);      // 兩頭留一點速度，超過 t1 也照同樣的速度接下去
		const Vector3 lead(p.x + v.x * back, p.y + v.y * back, p.z + v.z * back); const double arc = u < 1 ? 4 * u * (1 - u) : 0; const auto put = [&](const Vector3& a, const Vector3& b, const Vector3& m) { const double r = L(a.x, b.x, u) + m.x * arc, h = L(a.y, b.y, u) + m.y * arc, g = L(a.z, b.z, u) + m.z * arc; return Vector3(lead.x + Rt.x * r + Fw.x * g, lead.y + h, lead.z + Rt.z * r + Fw.z * g); };
		Vector3 at = put(s.at0, s.at1, s.bow), to = put(s.to0, s.to1, s.bowTo); at.y = std::max(at.y, azr::sim::terrainHeight(at.x, at.z) + 30);
		const azr::CameraOut home = out; const bool bAnzu = Name == "anzu"; const double w = s.ease > 0 ? std::min(1., std::max(0., u)) : bAnzu ? Swell(s, lead, at) : 0; out.fovDeg = s.ease > 0 || bAnzu ? L(s.fov0, s.fov1, w) : Zoom(s, lead, at);
		const auto sway = [&](double a) { return s.hand * .001 * (std::sin(t * 2.1 + a) + .6 * std::sin(t * 3.7 + a * 2.3) + .35 * std::sin(t * 6.1 + a * 4.1)) * 2; };      // 只看第幾秒，每次都一樣
		Look(out, at, to, aspect, L(s.sx0, s.sx1, w) + sway(0), L(s.sy0, s.sy1, w) + sway(1.7));
		// 開場最後慢慢停進遊戲的追尾視角：交還操控那一格，鏡頭已經在原位
		if (Name == "intro") if (const double b = Smooth(t, list.back().t0, list.back().t1 - .05); b > 0) { Blend(out, home, b); bHome = b > .97; }
		return true;
	}

private:
	/** 鏡頭只看過了幾秒，方向在開始那一刻記下，不跟著 ANZU 的航向晃 */
	void Boss(const azr::sim::StingrayDirector& b, const std::string& name, double t0, double now, double back, double aspect, azr::CameraOut& out)
	{
		if (!bOn || Name != name || T0 != t0) { bOn = true; Name = name; T0 = t0; Fw = Vector3(b.fwd.x, 0, b.fwd.z); if (Fw.lengthSq() < 1e-6) Fw.set(1, 0, 0); Fw.normalize(); Rt = Vector3(-Fw.z, 0, Fw.x); }
		const double e = now - t0, u = Smooth(e, 0, 30), ang = .7 + .12 * std::max(0., e - 1.5 * (1 - std::exp(-e / 1.5))), D = L(850, 650, u);
		const double el = L(24, 16, Smooth(e, 0, 60)) * 3.14159265358979323846 / 180, f = std::cos(ang) * D * std::cos(el), s = std::sin(ang) * D * std::cos(el); const Vector3 c(b.pos.x + b.vel.x * back, b.pos.y + b.vel.y * back, b.pos.z + b.vel.z * back);
		out.fovDeg = 50; const Vector3 at(c.x + Fw.x * f + Rt.x * s, c.y + D * std::sin(el), c.z + Fw.z * f + Rt.z * s); Look(out, at, Vector3(c.x, c.y + 30, c.z), aspect, 0, .04);
	}
	/**
	 * ANZU 登場時往左轉還是往右轉是亂數（規則，和網頁版一樣，不動）。鏡頭方向如果只記開始那一刻，機腹那個鏡頭有時從正面、有時偏 17 度從側面拍。
	 * 導演說好的那支是「一直往航向角變小的方向轉」，所以：基準方向＝牠現在的航向，扣掉那支影片同一秒轉過的角度。轉同一邊時和那支逐格相同，轉另一邊時看到的也一樣
	 */
	void Follow(double h, double now, double back, double t)
	{
		const auto wrap = [](double a) { return std::remainder(a, 2 * 3.14159265358979323846); };
		if (now > Ht) { Hr = wrap(h - Hw) / (now - Ht); Hw = h; Ht = now; }
		const double a = h + Hr * back + azr::sim::STINGRAY().speed / azr::sim::stingray_detail::WANDER.R * std::max(0., t); Fw = Vector3(std::sin(a), 0, std::cos(a)); Rt = Vector3(-Fw.z, 0, Fw.x);
	}
	/** ANZU 從頭頂壓過去那個鏡頭的視角（0～1），照距離算。導演說好的那支就是這樣，不和 Zoom 合併 */
	static double Swell(const Shot& s, const Vector3& lead, const Vector3& at)
	{
		const auto len = [](const Vector3& a) { return std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }; const double far = len(s.at0), near = std::max(60., len(s.at1)), d = std::sqrt((at.x - lead.x) * (at.x - lead.x) + (at.y - lead.y) * (at.y - lead.y) + (at.z - lead.z) * (at.z - lead.z));
		const double q = std::min(1., std::max(0., std::log(far / std::max(d, near)) / std::log(far / near))); return q * q * (3 - 2 * q);
	}
	/** 衝過鏡頭的那種：遠的時候用長鏡頭，越近越廣。算的是「飛機那個距離的畫面有幾公尺高」，從頭到尾只會變小，所以飛機在畫面上只會越來越大，不會先縮小；60 公尺以內鏡頭不再變，讓它衝過去。照距離算，不照秒數 */
	static double Zoom(const Shot& s, const Vector3& lead, const Vector3& at)
	{
		const auto len = [](const Vector3& a) { return std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }; const double far = len(s.at0), near = std::max(60., len(s.at1)), d = std::sqrt((at.x - lead.x) * (at.x - lead.x) + (at.y - lead.y) * (at.y - lead.y) + (at.z - lead.z) * (at.z - lead.z));
		const auto tall = [](double m, double fov) { return 2 * m * std::tan(fov * 3.14159265358979323846 / 360); }; const double h0 = tall(far, s.fov0), h1 = tall(near, s.fov1), D = std::min(far, std::max(d, near)), q = far > near * 1.01 ? (far - D) / (far - near) : 1;
		return 2 * std::atan(h0 * std::pow(h1 / h0, q) / (2 * D)) * 180 / 3.14159265358979323846;
	}
	static void Blend(azr::CameraOut& o, const azr::CameraOut& to, double k)
	{
		o.pos.x += (to.pos.x - o.pos.x) * k; o.pos.y += (to.pos.y - o.pos.y) * k; o.pos.z += (to.pos.z - o.pos.z) * k; o.fovDeg += (to.fovDeg - o.fovDeg) * k; azr::Q4& a = o.quat; const azr::Q4& b = to.quat;
		const double g = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -k : k; a.x = a.x * (1 - k) + b.x * g; a.y = a.y * (1 - k) + b.y * g; a.z = a.z * (1 - k) + b.z * g; a.w = a.w * (1 - k) + b.w * g; const double n = std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z + a.w * a.w); a.x /= n; a.y /= n; a.z /= n; a.w /= n;
	}
	bool bOn = false, bCut = false, bHome = false; int Now = -1; std::string Name; double T0 = 0, Hw = 0, Ht = 0, Hr = 0; Vector3 Fw, Rt;      // Hw、Ht、Hr：ANZU 上一步的航向、時刻、每秒轉多少
};
}  // namespace azrcine
