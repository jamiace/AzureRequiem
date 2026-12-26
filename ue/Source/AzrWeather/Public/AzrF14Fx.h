// FAzrF14Fx：F-14 的後燃器火焰、噴口後的熱浪、翼尖尾跡、機翼水氣、穿音速水氣、音爆傘。每格用路線在這一刻（和前兩秒）的狀態重算整份看板網格，不累積
#pragma once
#include "CoreMinimal.h"
#include "Core/AzrPlaneFx.h"

class AActor;
class UMaterialInstanceDynamic;
class UProceduralMeshComponent;
class UTextureRenderTargetCube;

struct AZRWEATHER_API FAzrF14Fx
{
	/** PointAt(狀態, 節點, 節點座標裡的點（網頁座標，公尺）) → 世界位置（公分） */
	TFunction<FVector(const azrw::plane::PlaneState&, int32, const FVector3f&)> PointAt;
	TArray<int32> Fins;      // 方向舵的節點
	bool Build(AActor* Owner, UTextureRenderTargetCube* Env);
	void Update(const azrw::plane::PlanePath& Path, double T, const FVector& CamCm, double Night);

private:
	struct FBuf { TArray<FVector> P; TArray<int32> I; TArray<FVector> N; TArray<FVector2D> U0, U1, U2; int32 Vert(const FVector& Pos, const FVector& Nrm, double U, double V, double A, double B, double C, double D) { P.Add(Pos); N.Add(Nrm); U0.Add({U, V}); U1.Add({A, B}); return U2.Add({C, D}); } void Quad(int32 A, int32 B, int32 C, int32 D) { I.Append({A, B, C, A, C, D}); } };
	void Flames(const azrw::plane::PlaneState& S, double T, const FVector& Cam, double Night, FBuf& B);
	void Heat(const azrw::plane::PlaneState& S, double T, const FVector& Cam, FBuf& B);
	void Mist(const azrw::plane::PlanePath& Path, const azrw::plane::PlaneState& S, double T, const FVector& Cam, FBuf& B);
	void Put(int32 Section, FBuf& B, const FVector& Org);
	double FlowT = 0, Flow1 = 0, Flow2 = 0;      // 火焰亂流的相位
	UProceduralMeshComponent* Mesh = nullptr; UMaterialInstanceDynamic *Flame = nullptr, *MistMat = nullptr, *HeatMat = nullptr;      // 掛在飛機上，跟著飛機一起回收
};
