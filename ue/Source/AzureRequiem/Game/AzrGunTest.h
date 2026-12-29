// 自動測試用的「會打仗的手」（-AzrGunTest=pad 或 keys）：飛向選定的標靶、鎖定、發射、開砲，出來的是「現在按著哪一個鍵」，後面走的路和人按的一樣。純 C++，不依賴 UE
#pragma once
#include "AzrAutoStick.h"

namespace azrjet
{
/** 追單一目標的手：機頭直接對準 way[next]。舊的自動推桿，錄影改用 AutoStick（跟著曲線飛）後只剩打靶測試用，因為標靶會動、要對得準；算法和常數沒改，autostick_compare.cpp 也拿它當對照 */
struct SeekStick
{
	std::vector<WayPoint> way; size_t next = 0; bool turning = false; double roll = 0, pitch = 0, throttle = 0, sum = 0, inRoll = 0, inPitch = 0;
	bool Done() const { return next >= way.size(); }
	static double Push(double v) { return AutoStick::Push(v); }
	/** 每格叫一次，算出右滾、拉桿（−1～1）和油門 */
	void Step(const azr::AircraftState& s, double dt)
	{
		constexpr double kPi = 3.14159265358979;
		const auto p = N(s.pos), f = N(s.fwd), u = N(s.up);
		while (!Done())      // 靠近或已經飛過就換下一個
		{
			const WayPoint& w = way[next]; const double dn = w.n - p.x, de = w.e - p.y, d = std::hypot(dn, de);
			if (d < 500 || (d < 2500 && dn * f.x + de * f.y < 0)) next++; else break;
		}
		double err = 0, climb = 0;
		if (!Done())
		{
			const WayPoint& w = way[next]; const double dn = w.n - p.x, de = w.e - p.y;
			err = std::remainder(std::atan2(de, dn) - std::atan2(f.y, f.x), 2 * kPi); climb = std::clamp(std::atan2(w.h - p.z, std::max(std::hypot(dn, de), 800.0)), -.45, .6); throttle = w.throttle;
		}
		else throttle = 0;
		const double rx = -std::sin(std::atan2(f.y, f.x)), ry = std::cos(std::atan2(f.y, f.x)), right = u.x * rx + u.y * ry, bank = std::atan2(right, u.z);      // 右傾為正
		// 遊戲的飛行模型沒有重力往下拉機頭：機頭只跟著「拉桿轉多快」走。直的管爬升下降、橫的管轉彎，合起來的方向就是該傾斜多少
		//   轉彎：大傾斜拉桿，轉到對準才停；直飛：擺平，只管高度
		if (std::fabs(err) > .10) turning = true; else if (std::fabs(err) < .02) turning = false;
		const double pit = std::asin(std::clamp(f.z, -1.0, 1.0)), up = std::clamp((climb - pit) * .8, -.10, .2), side = std::copysign(std::clamp(std::fabs(err) * 1.0, .05, .13), err);
		const double want = turning ? std::clamp(std::atan2(side, up), -1.75, 1.75) : std::clamp(err * 2, -.2, .2), rate = turning ? std::hypot(side, up) * std::max(std::cos(std::atan2(side, up) - bank), 0.0) * (std::fabs(bank) > .5) : up * std::cos(bank), r = std::clamp((want - bank) * .8, -.7, .7), k = std::min(dt * 5, 1.0);
		sum = std::clamp(sum + (rate - s.pitchRate) * dt * 1.5, -.3, .4);
		inRoll += (r - inRoll) * k; inPitch += (std::clamp(sum + rate * .7 + (rate - s.pitchRate) * .8, -.6, .9) - inPitch) * k;      // 手推桿不會一下到底
		roll = Push(inRoll); pitch = Push(inPitch);
	}
};

enum class GunKey { None, Fire, Target, Gun, Flare, Weapon, View };
struct GunTest
{
	struct Step1 { GunKey key; double wait, hold; bool lock, aim, seek; };      // 前一步放開後等幾秒、按多久、要不要等鎖定、要不要等對準、要不要一直按到選中大標靶
	// 機砲打第一個、飛彈打第二個、熱焰彈、轉向右前方的大標靶再射一枚、換兵裝、換視角
	static constexpr Step1 List[] = {{GunKey::Gun, 1, 1.1, false, true, false}, {GunKey::Fire, .6, .1, true, false, false}, {GunKey::Flare, 1.2, .1, false, false, false}, {GunKey::Target, .8, .1, false, false, true},
		{GunKey::Fire, .5, .1, true, false, false}, {GunKey::Weapon, 4.5, .1, false, false, false}, {GunKey::View, .8, .1, false, false, false}};
	// -AzrGunTest=arms：朝標靶飛，兩格特殊兵裝各射一次（帶哪兩種由 -AzrArms 決定），拍畫面用
	static constexpr Step1 Arms[] = {{GunKey::Weapon, .5, .1, false, false, false}, {GunKey::Fire, .4, .1, true, false, false}, {GunKey::Weapon, 3, .1, false, false, false}, {GunKey::Fire, .4, .1, true, true, false}};
	bool arms = false; const Step1& At(int i) const { return arms ? Arms[i] : List[i]; }
	SeekStick fly; int step = 0; bool sought = false; double since = 0, held = -1, line = 0; GunKey now = GunKey::None;
	bool Done() const { return step >= int(arms ? sizeof(Arms) / sizeof(Arms[0]) : sizeof(List) / sizeof(List[0])); }
	/** at：選定的目標（沒有就是空的）；locked：鎖定完成；big：選中的是大標靶。回傳 true＝換了一步 */
	bool Step(const azr::AircraftState& s, const azr::V3* at, bool locked, bool big, double dt)
	{
		const auto p = N(s.pos), f = N(s.fwd); bool aimed = false; const bool level = !arms && step < 4;
		if (at) { const auto q = N(*at); const double x = q.x - p.x, y = q.y - p.y, z = q.z - p.z, d = std::sqrt(x * x + y * y + z * z); aimed = (arms || d < 2100) && (x * f.x + y * f.y + z * f.z) / d > (arms ? .9995 : .985); if (!level) { fly.way = {{q.x, q.y, std::max(q.z, 60.0), 0}}; fly.next = 0; } }
		if (level) { if (step == 0 && since == 0) line = p.y; fly.way = {{p.x + 5000, line, 260, 0}}; fly.next = 0; }      // 打前兩個標靶時朝北平飛，第三個才轉過去
		fly.Step(s, dt); now = GunKey::None; since += dt; if (Done()) return false; const Step1& w = At(step);
		if (w.seek && sought && held < 0) { if (since < .4) return false; sought = false; since = 0; if (big) { step++; return false; } held = 0; now = w.key; return true; }      // 放開以後目標才換，等一下再看換到哪一個
		if (held < 0) { if (since < w.wait || (since < 8 && ((w.lock && !locked) || (w.aim && !aimed)))) return false; held = 0; now = w.key; return true; }      // 等 8 秒還不成立也照按，看它怎麼回應
		if ((held += dt) < w.hold) { now = w.key; return false; }
		held = -1; since = 0; if (w.seek) sought = true; else step++; return true;
	}
};
}  // namespace azrjet
