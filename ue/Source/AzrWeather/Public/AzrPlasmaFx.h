// AAzrPlasmaFx：第一關暴君座機（Su-57）電漿匿蹤的光：點燃、維持、解除。只管畫，不認識 Sim；什麼時候開、開多久由 Game/AzrCombat 照規則給。說明 ue/docs/plasma.md
//   一個方塊、一個半透明材質，沿視線一步一步取樣（Shaders/AzrPlasma.ush）。素材：tools/ue/plasma/bake.py → ue/Scripts/build_plasma.py
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "AzrPlasmaFx.generated.h"

class UMaterialInstanceDynamic;
class UStaticMeshComponent;

UCLASS()
class AZRWEATHER_API AAzrPlasmaFx : public AActor
{
	GENERATED_BODY()

public:
	AAzrPlasmaFx();
	/** 缺素材回傳 false：一樣能打，只是看不到這層光 */
	bool Build();
	/** 第一關才留著兩張立體圖（共 2.1 MB），其他關放掉（第二關的顯示卡記憶體很緊）。只在讀取畫面後面叫；材質留著，回來不用重編。傳回 true＝有變，放掉的等回收 */
	bool Stock(bool bWant);
	/** 一格一次。Body：機身位置（公尺）、方向，沒有＝暴君不在場，馬上收掉；bOn：匿蹤中；EyeM：鏡頭；MPerPx：離鏡頭 1 公尺的東西，一個像素幾公尺 */
	void Draw(const FTransform* Body, bool bOn, double Dt, const FVector& EyeM, double MPerPx);
	/** 讀取時：在鏡頭前畫一份看不見的 */
	void Warm(const FVector& EyeCm, const FVector& Ahead);

private:
	void Show(const FTransform& Body, double Front, double Burn, double Gone, double Halo, const FVector& EyeM, double MPerPx);
	UPROPERTY() TObjectPtr<UStaticMeshComponent> Box;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> Mat;
	bool bStocked = false;
	double T = 0, Age = -1, Off = -1;      // Age：點燃後幾秒，−1＝沒開；Off：解除後幾秒，−1＝不在解除
	FVector WasAt = FVector::ZeroVector, WasV = FVector::ZeroVector; bool bWas = false; double BendY = 0, BendZ = 0;      // 彗尾怎麼彎
};
