#pragma once
#include "CoreMinimal.h"

class UWorld;
class UTexture;

/** 固定立體雲的移動量（AzrCloudMotion.usf）：讓抗鋸齒知道近處的雲上一格在哪裡，移動時才不會抹糊。每格由導演程式更新；貼圖給 nullptr＝關掉。只在 Game 執行緒叫 */
AZRWEATHERSHADERS_API void AzrSetCloudMotion(UWorld* World, UTexture* VolS, UTexture* VolV, UTexture* Shape, FVector2D WindEastNorthM);
