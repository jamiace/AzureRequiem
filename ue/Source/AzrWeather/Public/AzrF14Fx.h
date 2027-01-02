// FAzrF14Fx：F-14 的後燃器火焰、噴口後的熱浪、翼尖尾跡、機翼水氣、穿音速水氣、音爆傘。每格用路線在這一刻（和前兩秒）的狀態重算整份看板網格，不累積
#pragma once
#include "Core/AzrToneCore.h"
#include "CoreMinimal.h"
#include "AzrFxMesh.h"
#include "Core/AzrPlaneFx.h"

class AActor;
class UMaterialInstanceDynamic;
class UTextureRenderTargetCube;

struct AZRWEATHER_API FAzrF14Fx
{
	/** PointAt(狀態, 節點, 節點座標裡的點（網頁座標，公尺）) → 世界位置（公分） */
	TFunction<FVector(const azrw::plane::PlaneState&, int32, const FVector3f&)> PointAt;
	/** 向量噴嘴：第幾個噴口的位置（公分）和噴流往哪裡（預設往機尾）改成轉過以後的。沒設＝不轉 */
	TFunction<void(const azrw::plane::PlaneState&, int32, FVector&, FVector&)> Aim;
	bool bFlat = false;      // F-22 的扁噴口（網頁 uFlat）
	TArray<int32> Fins;      // 方向舵的節點
	bool Build(AActor* Owner, UTextureRenderTargetCube* Env);
	void SetTone(const azrw::ToneTable& T);      // Unreal 調色曲線的表，火焰用
	void Update(const azrw::plane::PlanePath& Path, double T, const FVector& CamCm, double Night);
	/** 後燃器噴管開口的中心（公分），I＝0 左、1 右 */
	FVector NozzleAt(const azrw::plane::PlaneState& S, int32 I) const;
	/** 噴口（節點 0 的網頁座標，公尺）、半徑、左右翼尖。預設是 F-14；其他飛機（AzrPlanes.cpp）換成自己的，機翼和垂尾的凝結雲只有 F-14 有噴發點，先不畫 */
	struct FTip { int32 Node; FVector3f At; };
	TArray<FVector3f> NozAt{{-1.434f, -.33f, 8.971f}, {1.413f, -.33f, 8.971f}}; TArray<FTip> TipAt; double NozRad = .55; bool bOther = false;      // F-14（TF30）噴流半徑；噴口位置是模型量的（models.json engines）
	void Hide();
	bool bBoomed = false;
	bool bNose = false;      // 機鼻視角：機身、火焰、熱浪不畫；煙 12～30 m 內淡掉（追尾是 2～6 m），網頁 main.ts NEAR_FADE

private:
	// 直接寫進網格的那一段：位置相對 Org（公分）
	struct FBuf { UAzrFxMesh::FPart& To; FVector Org; int32 Vert(const FVector& Pos, const FVector& Nrm, double U, double V, double A, double B, double C, double D) { To.Nrm.Add(FVector3f(Nrm)); To.Uv.Add({{float(U), float(V), float(A), float(B), float(C), float(D), 0.f, 0.f}}); return To.Pos.Add(FVector3f(Pos - Org)); } void Quad(int32 A, int32 B, int32 C, int32 D) { for (const int32 K : {A, B, C, A, C, D}) To.Index.Add(K); } };
	void Flames(const azrw::plane::PlaneState& S, double T, const FVector& Cam, double Night, FBuf& B);
	void Heat(const azrw::plane::PlaneState& S, double T, const FVector& Cam, FBuf& B);
	void Mist(const azrw::plane::PlanePath& Path, const azrw::plane::PlaneState& S, double T, const FVector& Cam, FBuf& B);
	bool bDrawn = false;
	azrw::plane::BoomOnce Boom; azrw::plane::BoomFade Shade; double BoomT = -1;      // 音爆：同聲音那邊的規則
	double FlowT = 0, Flow1 = 0, Flow2 = 0;      // 火焰亂流的相位
	UAzrFxMesh* Mesh = nullptr; UMaterialInstanceDynamic *Flame = nullptr, *MistMat = nullptr, *HeatMat = nullptr;      // 掛在飛機上，跟著飛機一起回收
};
