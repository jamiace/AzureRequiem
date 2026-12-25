// 遠處下彎（純 C++，不含引擎）：和 ue/Shaders/AzrFarBend.ush 同一條式子、同一組數字（tools/ue/far_bend_check.py 比對）。
//   畫在畫面上的東西靠材質自己下移；這裡給「不是用材質畫」的東西用：準星與目標框、爆炸的點光源、鏡頭要對準的點。
//   物理、碰撞、命中判定不要用這裡的數字。
#pragma once
#include <algorithm>
#include <cmath>

namespace azr { namespace farbend {
constexpr double k2R = 12720000.0, kNearM = 40000.0, kFullM = 100000.0, kCapM = 2000000.0;
/** 材質的 Max World Position Offset Displacement（m）：引擎會把位移夾在這裡，所以物體在 kMaxDistM 以內才貼得住海【提案】 */
constexpr double kMaxWpoM = 4200.0, kMaxDistM = 230000.0;

/** 離鏡頭水平距離 distM（m）的地方，畫面上往下移多少（m） */
inline double DropM(double distM)
{
	const double t = std::min(1.0, std::max(0.0, (distM - kNearM) / (kFullM - kNearM)));
	return std::min(distM * distM / k2R * t * t * (3.0 - 2.0 * t), kCapM);
}
} }
