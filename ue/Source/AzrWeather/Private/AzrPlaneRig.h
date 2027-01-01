// 每一種飛機的關節、翼尖、噴口（AzrPlaneRig.inc，tools/ue/planes/make_planes.py 產生）。敵機、僚機（AzrPlanes.cpp）和自己開的飛機（AzrF14.cpp）讀同一份
#pragma once
#include "CoreMinimal.h"
#include "Core/AzrPlanePath.h"

namespace azrw
{
struct FRigNode
{
	const char* Name; int32 Parent; float Pos[3], Axis[3], Pitch, Push, Roll, Yaw; bool bNozzle; int32 bMesh;
	// F-22、F-35（導演給的可動模型）才有：靜止姿勢、角色、左右、上片 1／下片 2、行程（度）、當減速板時幾度
	float Rest[4] = {0, 0, 0, 1}; int32 Role = 0, Side = 0, Sub = 0; float Min = 0, Max = 0, Brake = 0;
};
struct FRig { const char *Type, *File; TArray<FRigNode> Nodes; struct FTip { int32 Node; float At[3]; }; TArray<FTip> Tips; struct FNoz { float At[3], R; }; TArray<FNoz> Noz; float Metal, Rough; TArray<float> Mats; };
const TArray<FRig>& Rigs();
inline FVector RigV(const float (&A)[3]) { return FVector(A[0], A[1], A[2]); }
inline FVector3f RigWeb(const float (&A)[3]) { return FVector3f(A[1], A[2], -A[0]); }      // 引擎的軸 → 網頁座標（FAzrF14Fx 用的）

enum ERigRole { RStab = 21, RFlap, RAil, RLef, RRud, RNozzle, RPetal, RBay };
/** F-22、F-35 一片舵面轉幾度（網頁 src/render/aircraftRig.ts 的 RIG_DRIVE、rigAngle）。正方向照模型，夾在模型的行程內。Tvc：慢半拍的俯仰；Bay：彈艙門 0～1 */
inline double RigDeg(const FRigNode& N, const plane::PlaneState& S, bool bF22, double Tvc, double Bay)
{
	const double Least = FMath::Min(-N.Min, N.Max), Sd = N.Side, Br = S.brake; double A = 0;
	switch (N.Role)
	{
	case RStab: A = (S.pitch > 0 ? S.pitch * N.Min : -S.pitch * N.Max) - Sd * S.roll * 8; break;
	case RFlap: A = -Sd * S.roll * (bF22 ? 20 : 25) + (N.Brake != 0 ? N.Brake : bF22 ? 35 : 0) * Br; break;
	case RAil: A = -Sd * S.roll * Least + (bF22 ? -25 : 0) * Br; break;
	case RLef: A = plane::Smooth(4, 14, S.alphaDeg) * N.Max; break;
	case RRud: A = S.yaw * Least + (N.Brake != 0 ? N.Brake : bF22 ? Sd * 25 : 0) * Br; break;
	case RNozzle: A = plane::Clamp(Tvc * 1.5, -1, 1) * Least + (N.Sub == 1 ? 1 : -1) * (bF22 ? 4 : 0) * plane::Clamp(S.ab, 0, 1); break;
	case RPetal: A = plane::NozzleClose(S) * N.Max; break;
	case RBay: A = Bay * N.Max; break;
	default: return 0;
	}
	return plane::Clamp(A, N.Min, N.Max);
}
/** 其他幾架：拉桿、推桿、右滾、右偏航各到底時轉幾度（從網頁版的程式量的），照比例加起來 */
inline double RigLinear(const FRigNode& N, const plane::PlaneState& S) { return (S.pitch >= 0 ? S.pitch * N.Pitch : -S.pitch * N.Push) + S.roll * N.Roll + S.yaw * N.Yaw; }
/** 發射後彈艙門開幾成：.25 秒打開、停 1 秒、.5 秒關上（網頁 bayOpen） */
inline double BayOpen(double T) { return T < 0 || T > 1.75 ? 0 : T < .25 ? plane::Smooth(0, .25, T) : T < 1.25 ? 1 : 1 - plane::Smooth(1.25, 1.75, T); }
}  // namespace azrw
