// 自動測試、錄影用的「會飛的手」：照航點推模擬手把，飛行全部走真的飛行模型，不是照軌跡播放。純 C++，不依賴 UE（tools/ue/jet_route.cpp 會測）
//   航點檔一行一個：北 m,東 m,高 m,油門 0～1（.5 以下巡航、1＝後燃器）；# 開頭是說明
#pragma once
#include "AzrJetBridge.h"
#include <algorithm>
#include <cmath>
#include <vector>

namespace azrjet
{
struct WayPoint { double n = 0, e = 0, h = 0, throttle = 0; };
struct AutoStick
{
	std::vector<WayPoint> way; size_t next = 0; bool turning = false; double roll = 0, pitch = 0, throttle = 0, sum = 0, inRoll = 0, inPitch = 0;
	bool Done() const { return next >= way.size(); }
	/** 想要的桿量 → 手把要推多少：抵銷 AzrInputCore 的死區 .12 和 1.35 次方曲線 */
	static double Push(double v) { return std::fabs(v) < .002 ? 0 : std::copysign(.12 + .88 * std::pow(std::min(std::fabs(v), 1.0), 1 / 1.35), v); }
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
}  // namespace azrjet
