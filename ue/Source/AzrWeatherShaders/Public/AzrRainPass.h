#pragma once
// 第二關陰雨的雨絲，照網頁版 src/render/Rain.ts（ue/Shaders/AzrRainPass.usf）
#include "CoreMinimal.h"
#include "RenderGraphFwd.h"

struct FAzrRain
{
	bool bOn = false;                              // 陰雨那份天空；不是就完全不畫
	float Amount = 0.f;                            // 0～1：11,000 ft 以上沒有雨
	FVector3f BoxM = FVector3f(110.f, 110.f, 80.f), DriftM = FVector3f::ZeroVector, CamM = FVector3f::ZeroVector, TailM = FVector3f(0.f, 0.f, 1.f), Lum = FVector3f::ZeroVector;
};
/** 遊戲執行緒每格呼叫 */
AZRWEATHERSHADERS_API void AzrSetRain(const FAzrRain& In);
/** 繪圖執行緒：雲疊好以後畫 */
void AzrRenderRain(FRDGBuilder& GB, const class FSceneView& View, FRDGTextureRef Color, FRDGTextureRef Depth, const FIntRect& R);
