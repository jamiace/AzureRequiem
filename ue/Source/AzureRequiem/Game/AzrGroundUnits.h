// AAzrGroundUnits：島上的防空砲、飛彈車、海上的 DDG-1000（只管畫，規則在 Sim/AzrGround，這裡只讀）。照網頁版 src/render/GroundView.ts
//   模型和網頁版同一份 glb，每台只有一個網格、沒有關節：整台轉向目標。素材由 ue/Scripts/build_ground_units.py 做。對照表 ue/docs/ground-units.md
//   哪一關都能用：Begin 給它那一關的 Sim 就好
#pragma once
#include "CoreMinimal.h"
#include "Game/AzrWakeCore.h"
#include "GameFramework/Actor.h"
#include "AzrGroundUnits.generated.h"

class AAzrBoom;
class UMaterialInstanceDynamic;
class UProceduralMeshComponent;
class UStaticMesh;
class UStaticMeshComponent;
class UTextureRenderTargetCube;
namespace azr::sim { class Sim; class GroundUnit; }

UCLASS()
class AZUREREQUIEM_API AAzrGroundUnits : public AActor
{
	GENERATED_BODY()

public:
	AAzrGroundUnits();
	/** 缺素材回傳 false：防空要跟著關掉，不能被看不見的東西打 */
	bool Build(UTextureRenderTargetCube* Env);
	/** 新的一場：照 Sim.ground 排好。Sim 刪掉之前要先換一場或 Clear */
	void Begin(azr::sim::Sim& Sim);
	void Clear();
	/** 暫時去打靶場：這一場的先收起來；Resume 換回來（燒了多久、航跡都還在） */
	void Stash();
	void Resume();
	/** Sim 走完一步（1/60 秒）以後：燒毀、黑煙、浪花、航跡 */
	void Step(const azr::sim::Sim& Sim, double Dt, AAzrBoom* Boom);
	/** 每格擺位置。Back：這一格比 Sim 的現在早幾秒（負的） */
	void Draw(double Back, const FVector& EyeM, double MPerPx);
	/** 讀取時在鏡頭前畫一份（完好、燒黑、航跡） */
	void Warm(const FVector& EyeCm, const FVector& Ahead);
	FString Report() const;      // 測試紀錄用
	/** 測試、錄影用（主控台 azr.TestGround*，說明在 .cpp）：鏡頭盯著某一台；打壞、掀翻某一台；把自機搬到某一台前面 */
	bool TestLook(FVector& EyeM, FRotator& Rot) const;
	bool TestStep(azr::sim::Sim& Sim, FVector& PosM, double& HeadingDeg);

private:
	struct FUnit { azr::sim::GroundUnit* G = nullptr; int32 Kind = 0; double LandZ = 0, DeadAt = 0, LeanX = 0, LeanZ = 0; bool bDead = false, bPlaced = false, bShown = false, bFar = false; FTransform At; int32 Wake = INDEX_NONE; double Sea[5] = {}, Heave = 0, Pitch = 0, Roll = 0; };      // Sea：船底下從船尾到船頭五點的海面高度；Heave、Pitch、Roll：船跟著浪抬多高、前後和左右斜多少
	struct FBlast { double X, Z, Age; };      // 核爆的底浪：掃過的海面沒有航跡
	/** 船跟著浪走：問海面高度、把上一次的答案套到船上（AzrShipSea.h）。沒有船也沒關係 */
	void Ride(const FVector& EyeM, bool bWarm);
	static double SeaAt(const FUnit& U, double North, double East);
	double SeaLead = 0; float SeaDone = -1.f; uint32 SeaKey = 1;
	UPROPERTY() TArray<TObjectPtr<class UTexture>> SeaVol;
	TWeakObjectPtr<class AAzrOceanActor> Ocean;
	bool Swept(double X, double Z) const;
	TArray<FBlast> Blasts;
	struct FWake { azrwake::Wake W; bool bFresh = false; double Keep = 1; };      // Keep：航跡還剩幾成（翻了、毀了以後慢慢散掉）
	void Paint(int32 I, bool bBurnt); void Ready(); void HideWarm(); FQuat Pose(const FUnit& U) const;
	UStaticMeshComponent* NewUnit(); UProceduralMeshComponent* NewWake(); void Upload(int32 I, const FVector& EyeM, double MPerPx);
	TArray<FUnit> Units, SavedUnits; TArray<TUniquePtr<FWake>> Wakes, SavedWakes; FVector Eye = FVector::ZeroVector; double PixelM = 0;      // PixelM：離鏡頭 1 公尺處一個像素幾公尺
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Pool;
	UPROPERTY() TArray<TObjectPtr<UProceduralMeshComponent>> WakePool;
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> WarmUnits;
	UPROPERTY() TObjectPtr<UProceduralMeshComponent> WarmWake;
	UPROPERTY() TArray<TObjectPtr<UStaticMesh>> Meshes;
	UPROPERTY() TArray<TObjectPtr<UMaterialInstanceDynamic>> Mats;      // 種類 × 2 ＋（0 完好、1 燒黑）
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> WakeMat;
};
