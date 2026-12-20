// src/game/hudRange.ts：HUD 開始畫框的距離（劇情導演用它判斷「這一波的敵機出現在 HUD 上了」才換配樂）
//   已實作（AzrHudRange.cpp）
#pragma once
#include "AzrSimTypes.h"

namespace azr {
namespace sim {

double hudRangeM(const Aircraft& pl);
bool anyInHud(const Aircraft& pl, const std::vector<Aircraft*>& list);
constexpr double ALLY_HUD_M = 15000 * 0.3048;
/** 玩家小隊（玩家＋3 僚機）：RAVEN 1、特殊兵裝放出的單元、地面單位都不算 */
bool isSquad(const Aircraft& ac);
bool allyHudVisible(const Aircraft& ac, const Aircraft& pl);

} // namespace sim
} // namespace azr
