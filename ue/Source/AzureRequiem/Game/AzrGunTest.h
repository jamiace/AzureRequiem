// 自動測試用的「會打仗的手」（-AzrGunTest=pad 或 keys）：飛向選定的標靶、鎖定、發射、開砲，出來的是「現在按著哪一個鍵」，後面走的路和人按的一樣。純 C++，不依賴 UE
#pragma once
#include "AzrAutoStick.h"

namespace azrjet
{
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
	AutoStick fly; int step = 0; bool sought = false; double since = 0, held = -1, line = 0; GunKey now = GunKey::None;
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
