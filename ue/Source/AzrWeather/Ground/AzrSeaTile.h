// 海面的一塊。引擎拿前幾格「有沒有被擋住」決定這一格畫不畫；鏡頭翻得快時（倒飛俯衝），剛轉進畫面的海面塊會晚幾格才出現，露出底下的淺藍色。
// 海是墊底的一整片，不參加遮擋剔除。引擎沒有給元件用的開關，所以把「拿去問有沒有被擋住」的範圍放大到一定碰到鏡頭，引擎就直接當成看得見。
// 只改這個範圍；「在不在畫面裡」的剔除照舊，背後的海面塊一樣不畫。
#pragma once
#include "ProceduralMeshComponent.h"
#include "AzrSeaTile.generated.h"

UCLASS()
class UAzrSeaTile : public UProceduralMeshComponent
{
	GENERATED_BODY()
protected:
	virtual void CreateRenderState_Concurrent(FRegisterComponentContext* Context) override;
	virtual void SendRenderTransform_Concurrent() override;   // 海面跟著鏡頭移動時，引擎會把範圍算回原本大小，要再放大一次
private:
	void NeverOccluded();
};
