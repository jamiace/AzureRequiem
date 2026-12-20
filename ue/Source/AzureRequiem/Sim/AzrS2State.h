// src/game/s2state.ts：第二關 Stingray 的共用狀態（避免 WeaponSystem ↔ Stingray 互相 include）＋ PilotGoal（在 AzrSimTypes.h）
#pragma once
#include "AzrSimTypes.h"

namespace azr {
namespace sim {

/** 本體中心的高度：所有部件都在機背與尾部，在它下方選不到、鎖不到任何部位 */
struct S2StateT { double hullY = -1e9; };
inline S2StateT& S2STATE() { static S2StateT s; return s; }
inline bool belowStingray(double y) { return y < S2STATE().hullY; }

} // namespace sim
} // namespace azr
