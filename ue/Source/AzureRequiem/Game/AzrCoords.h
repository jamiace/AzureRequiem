// 網頁版座標（x 東、y 上、z 南，公尺；機鼻 -Z）↔ UE 座標（X 北、Y 東、Z 上，公分）
// 只換軸與單位，不改任何數值；姿態用「機鼻方向＋機頂方向」換，避開左右手座標系的四元數問題
#pragma once
#include "CoreMinimal.h"
#include "Flight/AzrFlightCore.h"

namespace AzrCoords
{
	constexpr double MToCm = 100.0;
	inline FVector ToUE(const azr::V3& v) { return FVector(-v.z * MToCm, v.x * MToCm, v.y * MToCm); }
	inline FVector DirToUE(const azr::V3& v) { return FVector(-v.z, v.x, v.y); }
	inline azr::V3 FromUE(const FVector& v) { return azr::V3(v.Y / MToCm, v.Z / MToCm, -v.X / MToCm); }
	inline FQuat RotToUE(const azr::AircraftState& s) { return FRotationMatrix::MakeFromXZ(DirToUE(s.fwd), DirToUE(s.up)).ToQuat(); }
}
