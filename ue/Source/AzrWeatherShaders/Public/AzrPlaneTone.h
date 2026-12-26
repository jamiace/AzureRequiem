// 太陽沒下山前，機身照網頁版的調色顯示：亮的更亮、暗的更暗（azr.F14DayTone）。只動機身的像素（唯一用「亮漆」光照模型的東西），天空、雲、海、島不動
#pragma once

#include "CoreMinimal.h"

struct FAzrPlaneToneInput
{
	float W = 0.f;      // 幾成；0＝完全不畫
	FVector4f I0 = FVector4f(0, 0, 0, 0), I1 = FVector4f(0, 0, 0, 0);      // Unreal 調色曲線的反算表（AzrToneCore.h 的 i）
	FVector4f S = FVector4f(0, 0, 0, 0), H = S, Wb[3] = {S, S, S}, Cc = S, F0 = S, F1 = S;      // Core/AzrPlaneToneCore.h 的 MakePlaneTone
	FVector Center = FVector::ZeroVector;      // 飛機在哪、多大（cm）：只算畫面上這一塊
	float Radius = 1500.f;
	bool bLog = false;      // 印出照到機身的太陽
};

/** 遊戲執行緒每格呼叫 */
AZRWEATHERSHADERS_API void AzrSetPlaneTone(const FAzrPlaneToneInput& In);
/** 引擎的太陽穿過大氣後照到機身多亮、什麼顏色（網頁單位：1＝畫面剛好白），繪圖執行緒上一格量的；還沒量到是 0 */
AZRWEATHERSHADERS_API FVector3f AzrPlaneSun();
/** 繪圖執行緒：自己寫的雲畫上去以前先叫，雲才不會跟著變；同一格只做一次 */
void AzrRenderPlaneTone(class FPostOpaqueRenderParameters& P);
