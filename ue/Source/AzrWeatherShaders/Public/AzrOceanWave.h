// 海面三層浪的法線貼圖（azr.OceanWave 1）：每格把動畫浪的立體貼圖切成 2D。計算在 ue/Shaders/AzrOceanWave.usf，海面怎麼讀在 AzrOceanV2.ush 的 AzrV2_WvLayer
#pragma once

#include "CoreMinimal.h"

class UTexture;
class UTextureRenderTarget2D;

/** 第 0～5 張：三層 × 兩份；第 6、7 張：第 1 層 0.7 秒前的兩份（泡沫拖尾） */
constexpr int32 kAzrWaveNum = 8;
/** 第 i 張幾像素 */
constexpr int32 AzrWaveSize(int32 i) { return i == 4 || i == 5 ? 128 : 256; }

struct FAzrOceanWaveInput
{
	UTexture* Vol[6] = {};      // A0、B0、A1、B1、A2、B2
	UTextureRenderTarget2D* Out[kAzrWaveNum] = {};      // RGBA16F、有縮小圖、可由運算著色器寫入
	float TimeSec = 0.f;
};

/** 遊戲執行緒每格呼叫一次。回傳這八張是不是已經算過、海面可以讀（剛建好的那一格還不行） */
AZRWEATHERSHADERS_API bool AzrUpdateOceanWave(const FAzrOceanWaveInput& In);
