// AAzrHasturFx：第三關 Hastur 身上的光（電漿殼、機身金光）和視覺干擾時整個畫面偏黃。只管畫，不認識 Sim；機身由 AAzrPlanes 畫（無人機 × 2.1）
//   素材：tools/ue/planes/export-hastur-shell.ts → ue/Scripts/build_hastur.py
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
	/** Body：機身的位置（公尺）、方向、放大幾倍；Shell：電漿開幾成；T：殼的時間（秒）；Glow：機身多亮；Yellow：畫面偏黃幾成 */
	void Draw(const FTransform& Body, double Shell, double T, double Glow, double Yellow);
	/** 讀取時：各畫一份看不見的 */
	void Warm(const FVector& EyeCm, const FVector& Ahead);

private:
	UPROPERTY() TObjectPtr<UStaticMeshComponent> Hull;
	UPROPERTY() TObjectPtr<UStaticMeshComponent> Skin;
	UPROPERTY() TObjectPtr<UStaticMeshComponent> Front;
	UPROPERTY() TObjectPtr<UPostProcessComponent> Post;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> HullMat;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> SkinMat;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> PostMat;
	bool bWebShell = false;      // 現在放的是網頁版原樣那份殼（azr.HasturShellWeb）
};
