// src/world/guanyinPortals.ts 的 C++ 版：觀音山隧道四個洞口的山坡與圓拱（畫面用同一條公式轉出來，撞到的就是看到的）。改一邊要改兩邊，比對見 tools/ue/s3_parity_test.cpp
#pragma once
#include "AzrSimMath.h"

namespace azr {
namespace sim {

/** 圓拱：離中心線 o 公尺處，拱頂比路面高多少 */
double portalArch(double o);
/** 山坡整理過之後的地面高：y＝原本的地面 */
double portalGrade(double x, double z, double y);
/** 這一點在洞口坡面上方多少公尺；不在洞口附近回傳 -1e9 */
double abovePortal(int bi, double s, double len, double h);

} // namespace sim
} // namespace azr
