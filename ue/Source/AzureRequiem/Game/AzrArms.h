// AAzrArms：飛在空中的飛彈和打靶場的 5 個標靶（只管畫，位置由 Game/AzrCombat 每格給）。素材由 ue/Scripts/build_arms.py 做
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "AzrArms.generated.h"

class UStaticMeshComponent;
class UStaticMesh;
class UMaterialInterface;

UCLASS()
class AZUREREQUIEM_API AAzrArms : public AActor
{
	GENERATED_BODY()

public:
	AAzrArms();
	/** 缺素材回傳 false：一樣能打，只是看不到彈體和標靶 */
	bool Build();
	/** 這一格要畫的飛彈（位置公尺、方向），多的收起來 */
	void Missiles(const TArray<FTransform>& At);
	void Boards(const TArray<FTransform>& At);
	/** 等開場時在鏡頭前畫一份看不見的（一公分以內） */
	void Warm(const FVector& EyeCm, const FVector& Ahead);

private:
	void Place(TArray<TObjectPtr<UStaticMeshComponent>>& Pool, UStaticMesh* Mesh, UMaterialInterface* Mat, const TArray<FTransform>& At);
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Shots;
	UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Targets;
	UPROPERTY() TObjectPtr<UStaticMesh> ShotMesh; UPROPERTY() TObjectPtr<UStaticMesh> TargetMesh;
	UPROPERTY() TObjectPtr<UMaterialInterface> ShotMat; UPROPERTY() TObjectPtr<UMaterialInterface> TargetMat;
};
