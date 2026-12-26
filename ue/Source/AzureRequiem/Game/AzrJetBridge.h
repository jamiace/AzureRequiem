// 網頁版飛行模型 → 可動 F-14 的狀態。純 C++，不依賴 UE（tools/ue/jet_test.cpp 會測）
//   網頁座標（x 東、y 上、z 南）→ 錄影用的 x 北、y 東、z 上，公尺
#pragma once
#include "../Flight/AzrFlightCore.h"
#include "Core/AzrPlanePath.h"

namespace azrjet
{
inline azrw::plane::V3 N(const azr::V3& v) { return {-v.z, v.x, v.y}; }
inline azr::V3 W(const azrw::plane::V3& v) { return azr::V3(v.y, v.z, -v.x); }
inline azrw::plane::PlaneState ToPlane(const azr::AircraftState& s)
{
	azrw::plane::PlaneState o; o.pos = N(s.pos); o.fwd = N(s.fwd); o.up = N(s.up); o.camFwd = o.fwd; o.camUp = o.up;
	o.speed = s.speed; o.alphaDeg = s.alpha * 57.29577951308232; o.nG = s.g; o.pitch = s.ctlPitch; o.roll = o.rollK = s.ctlRoll; o.yaw = s.ctlYaw;
	o.throttle = s.throttle; o.ab = s.abVis; o.brake = s.airbrake; o.sweep = s.sweep; o.highG = s.highG; return o;
}
}  // namespace azrjet
