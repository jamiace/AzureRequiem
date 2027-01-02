// AAzrHasturFx：第三關 Hastur 身上的光（刀翼、核心的亮件，外面的紅光；電漿開著時的光翼、電弧）和視覺干擾時整個畫面偏黃。只管畫，不認識 Sim；機身由 AAzrPlanes 畫（"UFO-NULL"）
//   素材：tools/ue/planes/hastur_boss.py → ue/Scripts/build_planes.py、build_hastur.py。說明 ue/docs/hastur.md
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "AzrHasturFx.generated.h"

class UMaterialInstanceDynamic;
class UPostProcessComponent;
class UStaticMeshComponent;

UCLASS()
class AZRWEATHER_API AAzrHasturFx : public AActor
{
	GENERATED_BODY()

public:
	AAzrHasturFx();
	/** 缺素材回傳 false：一樣能打，只是沒有這層光 */
	bool Build();
	/** Body：機身的位置（公尺）、方向、放大幾倍，沒有＝不在場；K：電漿開幾成；T：秒；EyeM：鏡頭；Yellow：畫面偏黃幾成 */
	void Draw(const FTransform* Body, double K, double T, double Dt, const FVector& EyeM, double Yellow);
	/** 讀取時：各畫一份看不見的 */
	void Warm(const FVector& EyeCm, const FVector& Ahead);

private:
	void Show(const FTransform& Body, double K, double T, const FVector& EyeM);
	UPROPERTY() TObjectPtr<UStaticMeshComponent> Lamp;
	UPROPERTY() TObjectPtr<UStaticMeshComponent> Box;
	UPROPERTY() TObjectPtr<UPostProcessComponent> Post;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> LampMat;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> BoxMat;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> PostMat;
	FVector WasAt = FVector::ZeroVector, WasV = FVector::ZeroVector; bool bWas = false; double BendY = 0, BendZ = 0;      // 光帶怎麼彎
};
