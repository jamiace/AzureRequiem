// 飛機四周實景（六面圖）：把剛拍好的一面抄進去、重做模糊層；可以先抄一半（和上一次的那一面混合），反光才不會跳
#pragma once

#include "CoreMinimal.h"
#include "RendererInterface.h"

class FRHICommandListImmediate;
class FRHITexture;

/** 每一面上一次拍到的樣子（只在繪圖執行緒讀寫） */
struct FAzrEnvHistory { TRefCountPtr<IPooledRenderTarget> Face[6]; };

/** 繪圖執行緒呼叫。Src：剛拍的一面；Dst：六面圖；Mix：新的占幾成（1＝全部換新）；bKeep：把這一張記下來，下次混合用 */
AZRWEATHERSHADERS_API void AzrPutEnvFace(FRHICommandListImmediate& RHICmdList, FRHITexture* Src, FRHITexture* Dst, int32 Face, float Mix, bool bKeep, bool bBlur, FAzrEnvHistory& History);
