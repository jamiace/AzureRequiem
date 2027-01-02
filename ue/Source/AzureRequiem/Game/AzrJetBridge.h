// 網頁版飛行模型 → 可動 F-14 的狀態。純 C++，不依賴 UE（tools/ue/jet_test.cpp 會測）
//   網頁座標（x 東、y 上、z 南）→ 錄影用的 x 北、y 東、z 上，公尺
#pragma once
#include "../Flight/AzrFlightCore.h"
#include "Core/AzrPlanePath.h"
#include <cmath>

namespace azrjet
{
inline azrw::plane::V3 N(const azr::V3& v) { return {-v.z, v.x, v.y}; }
inline azr::V3 W(const azrw::plane::V3& v) { return azr::V3(v.y, v.z, -v.x); }
/** fwd、up＝畫面上的機身：實際姿態再加 High-G 多抬的角度（GameView.ts:604，最多 20 度），特效也跟著它；camFwd、camUp＝實際姿態，鏡頭和抬頭顯示用這個（CameraController.ts） */
inline azrw::plane::PlaneState ToPlane(const azr::AircraftState& s)
{
	const double c = std::cos(s.visPitch), n = std::sin(s.visPitch); const azr::V3 F = s.fwd, U = s.up;
	azrw::plane::PlaneState o; o.pos = N(s.pos); o.camFwd = N(F); o.camUp = N(U); o.fwd = N(azr::V3(F.x * c + U.x * n, F.y * c + U.y * n, F.z * c + U.z * n)); o.up = N(azr::V3(U.x * c - F.x * n, U.y * c - F.y * n, U.z * c - F.z * n));
	o.speed = s.speed; o.alphaDeg = s.alpha * 57.29577951308232; o.nG = azr::FeelG(s.g); o.pitch = s.ctlPitch; o.roll = o.rollK = s.ctlRoll; o.yaw = s.ctlYaw;
	o.throttle = s.throttle; o.ab = s.abVis; o.brake = s.airbrake; o.sweep = s.sweep; o.highG = s.highG; return o;
}
}  // namespace azrjet
