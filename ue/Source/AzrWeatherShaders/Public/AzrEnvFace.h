// 飛機四周實景（六面圖）：把剛拍好的一面抄進去、重做模糊層；可以先抄一半（和上一次的那一面混合），反光才不會跳
#pragma once

#include "CoreMinimal.h"
#include "RendererInterface.h"

#include <atomic>

class FRHICommandListImmediate;
class FRHIGPUBufferReadback;
class FRHITexture;

/** 每一面上一次拍到的樣子（只在繪圖執行緒讀寫） */
struct AZRWEATHERSHADERS_API FAzrEnvHistory
{
	TRefCountPtr<IPooledRenderTarget> Face[6];
	TUniquePtr<FRHIGPUBufferReadback> Read;      // 正在從顯示卡讀回的「差多少」
	bool bReading = false;
	std::atomic<float> Change{0.f};              // 最近讀回來的：新拍的一面和同一面上一次差幾成；遊戲執行緒讀完歸零
	FAzrEnvHistory(); ~FAzrEnvHistory();
};

/** 繪圖執行緒呼叫。Src：剛拍的一面；Dst：六面圖；Mix：新的占幾成（1＝全部換新）；bKeep：把這一張記下來，下次混合用；bMeasure：量它和上一次那一面差多少（結果晚幾格才到 History.Change） */
AZRWEATHERSHADERS_API void AzrPutEnvFace(FRHICommandListImmediate& RHICmdList, FRHITexture* Src, FRHITexture* Dst, int32 Face, float Mix, bool bKeep, bool bBlur, bool bMeasure, FAzrEnvHistory& History);
/** 遊戲執行緒：要拍機身反光以前叫。azr.F14EnvSky 開著時，準備好「拍小圖用小張天空表」 */
AZRWEATHERSHADERS_API void AzrEnvSkyReady();
