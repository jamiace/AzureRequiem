// AAzrPlanes：天上的其他飛機（敵機、僚機）和墜落的殘骸。只管畫：誰在哪裡、哪種機型由 Game/AzrCombat 每格給
//   模型、舵面的轉軸和行程：tools/ue/planes（跑網頁版自己的程式量出來），網格和塗裝圖：ue/Scripts/build_planes.py。僚機的 F-14 和玩家的 F-14 是同一組網格
//   火焰、熱浪、翼尖尾跡、音爆傘和自機同一套（FAzrF14Fx），機身的光也跟自機同一組數字
#pragma once
#include "CoreMinimal.h"
#include "AzrF14.h"
#include "Core/AzrPlanePath.h"
#include "GameFramework/Actor.h"
#include "AzrPlanes.generated.h"

class UMaterialInstanceDynamic;
class UStaticMesh;
class UStaticMeshComponent;

UCLASS()
class AZRWEATHER_API AAzrPlanes : public AActor
{
	GENERATED_BODY()

public:
	AAzrPlanes();
	/** 缺素材回傳 false：一樣能打，只是看不到飛機 */
	bool Build(AAzrF14* InLead);
	/** 先做好 N 架，收著等人用 */
	bool Reserve(const FString& Type, int32 N);
	/** 新的一種＝把已經有的那種放大（第三關的 Hastur＝無人機 × 2.1，網頁版的暫代造型）。NozR：噴口半徑，公尺，還沒放大的。要在 Reserve、Fly 之前叫 */
	bool Scaled(const FString& Type, const FString& From, double Scale, double NozR);
	/** 一格：Begin → 每架 Fly 或 Wreck → End（沒叫到的收起來）。Type 是機種（"Su-30"） */
	void Begin() { Mark++; }
	void Fly(int32 Id, const FString& Type, const azrw::plane::PlanePath& Path, double T, double Dt, const FVector& CamCm, double Night);
	void Wreck(int32 Id, const FString& Type, const FTransform& At);
	void End();
	/** 讀取時：每種先在鏡頭前畫一份看不見的 */
	void Warm(const FVector& EyeCm, const FVector& Ahead);

private:
	struct FJoint { FString Name; int32 Parent; FVector Pos, Axis; FQuat Rest = FQuat::Identity; double Pitch, Push, Roll, Yaw; bool bNozzle, bMesh; int32 Lead = -1; };      // 角度：拉桿到底、推桿到底、右滾到底、右偏航到底。Lead：F-14 可動模型的第幾個節點
	struct FType { TArray<FJoint> Joints; TArray<UStaticMesh*> Meshes; TArray<UMaterialInstanceDynamic*> Mats; TArray<TArray<int32>> Slots; TArray<FAzrF14Fx::FTip> Tips; TArray<FVector3f> Noz; double NozR = .5, Scale = 1; };
	struct FPlane { FString Type; USceneComponent* Root = nullptr; TArray<UStaticMeshComponent*> Parts; TArray<double> Deg; double Tv[3] = {}; FAzrF14Fx Fx; int32 Id = -1; uint32 Seen = 0; };
	FPlane* Take(int32 Id, const FString& Type);
	void Pose(FPlane& P, const FType& T, const azrw::plane::PlaneState& S);
	FVector PointAt(const FPlane& P, const FType& T, const azrw::plane::PlaneState& S, int32 Node, const FVector3f& Web) const;
	static double Deg(const FJoint& J, const azrw::plane::PlaneState& S);
	TMap<FString, FType> Types;
	TArray<TUniquePtr<FPlane>> Planes;
	TArray<AAzrF14::FNode> F14;      // 僚機的 F-14：關節自己留一份，玩家開別架時照樣在
	TWeakObjectPtr<AAzrF14> Lead;
	uint32 Mark = 0;
	UPROPERTY() TArray<TObjectPtr<UObject>> Keep;      // 網格、材質不讓回收掉
};
