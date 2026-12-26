// 遠處下彎（純 C++，不含引擎）：和 ue/Shaders/AzrFarBend.ush 同一條式子、同一組數字（tools/ue/far_bend_check.py 比對）。
//   畫在畫面上的東西靠材質自己下移；這裡給「不是用材質畫」的東西用：準星與目標框、爆炸的點光源、鏡頭要對準的點。
//   物理、碰撞、命中判定不要用這裡的數字。
#pragma once
#include <algorithm>
#include <cmath>

namespace azr { namespace farbend {
constexpr double k2R = 12720000.0, kNearM = 6000.0, kFullM = 20000.0, kCapM = 2000000.0;
/** 材質的 Max World Position Offset Displacement（m）：引擎會把位移夾在這裡，所以物體在 kMaxDistM 以內才貼得住海【提案】 */
constexpr double kMaxWpoM = 4200.0, kMaxDistM = 230000.0;

/** 離鏡頭水平距離 distM（m）的地方，畫面上往下移多少（m） */
inline double DropM(double distM)
{
	const double t = std::min(1.0, std::max(0.0, (distM - kNearM) / (kFullM - kNearM)));
	return std::min(distM * distM / k2R * t * t * (3.0 - 2.0 * t), kCapM);
}

/** 位移上限分級（m）。Nanite 會把「每一小塊」的剔除範圍往四面八方撐大這麼多：島上 26 萬叢樹全用 4,200 m 時一棵都剔不掉，小塊數爆量，把地面擠掉（2026-12-27 ROG：3,139 萬，上限 419 萬）。
    所以離多遠就用多大：每一級是一個只改上限的材質實例（ue/Scripts/azr_far_bend.py 的 tiers，兩邊的數字由 tools/ue/far_bend_check.py 比對），下移的量完全一樣，換級時畫面不會動 */
constexpr double kTierM[] = {4.0, 10.0, 25.0, 64.0, 160.0, 400.0, 1000.0, kMaxWpoM};      // 【提案】
constexpr int kCaps = int(sizeof(kTierM) / sizeof(kTierM[0]));
/** 最遠一角離鏡頭 farM 時，至少要第幾級 */
inline int NeedCap(double farM)
{
	int k = 0;
	while (k < kCaps - 1 && DropM(farM) > kTierM[k]) k++;
	return k;
}
/** 該換到第幾級。cur＝現在的級（-1＝還沒設過）。bMust＝這一格一定要換：不換就會被夾住、浮起來，或鏡頭一下子跳近、上限大了兩級以上（慢慢縮的話那幾格小塊會爆量）；其餘的提早換或晚點縮，呼叫的人可以分攤到好幾格 */
struct CapPick { int k; bool bMust; };
inline CapPick PickCap(double farM, int cur)
{
	const int need = NeedCap(farM * 1.01 + 50.0), soon = NeedCap(farM * 1.05 + 300.0), late = NeedCap(farM * 1.12 + 900.0);      // 多留一點：這一格的鏡頭可能比材質用的晚一格
	if (cur < need) return {soon, true};
	if (cur < soon) return {soon, false};
	return {cur > late ? late : cur, cur > late + 1};
}
} }
