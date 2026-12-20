// src/game/nukeShape.ts：核爆的衝擊波半徑與蕈狀雲的判定形狀（Sim 的核爆傷害、蕈狀雲燒傷用）
//   nukeShockR 已實作（一行）；insideMushroom、mushroomOutline 只有宣告（實作待寫：約 60 行）
#pragma once
#include "AzrSimMath.h"
#include <optional>
#include <vector>

namespace azr {
namespace sim {

inline double nukeShockR(double t) { return t <= 0 ? 0 : 2400 * jsm::pow(t, 0.72); }
bool insideMushroom(double cx, double cy, double cz, double t, double x, double y, double z);
struct MushroomOutline { double capR, capTop, capBot; struct Stem { double y, r; }; std::vector<Stem> stem; double fadeY; };
std::optional<MushroomOutline> mushroomOutline(double cy, double t);

} // namespace sim
} // namespace azr
