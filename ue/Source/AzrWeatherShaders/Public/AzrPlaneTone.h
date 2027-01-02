// 太陽沒下山前，機身照網頁版的調色顯示：亮的更亮、暗的更暗（azr.F14DayTone）。只動機身的像素（唯一用「亮漆」光照模型的東西），天空、雲、海、島不動
#pragma once

#include "CoreMinimal.h"

struct FAzrPlaneToneInput
{
	float W = 0.f;      // 幾成；0＝完全不畫
	FVector4f I0 = FVector4f(0, 0, 0, 0), I1 = FVector4f(0, 0, 0, 0);      // Unreal 調色曲線的反算表（AzrToneCore.h 的 i）
	FVector4f S = FVector4f(0, 0, 0, 0), H = S, Wb[3] = {S, S, S}, Cc = S, F0 = S, F1 = S;      // Core/AzrPlaneToneCore.h 的 MakePlaneTone
	FVector2f Kp = FVector2f(1, .4f);      // 光影對比：幾倍、以機身受光的中間值為準
	FVector3f SunInv = FVector3f(1, 1, 1);      // 1 ÷（引擎燈光倍率 × 太陽換色）：求塗裝原色用
	FVector Center = FVector::ZeroVector;      // 飛機在哪、多大（cm）：只算畫面上這一塊
	float Radius = 1500.f;
	TArray<FVector3f> Pts;      // 每個零件的長方盒八個角（離 Center 多遠，世界方向，cm），每格照舵面、機翼現在的位置：只算畫面上貼著飛機的那一塊。空的就用上面的球
	// 機身光影隔點算（AzrPlaneLight.usf）：和材質參數同一組數字
	float Dusk = 0;      // 傍晚用幾成真正的天空（azr.F14DuskReal）
	bool bQuarter = false; int32 Show = 0;
	FVector4f V[16]; class UTextureRenderTargetCube* Env = nullptr;
	FVector Noz[2] = {FVector::ZeroVector, FVector::ZeroVector}, NozAft = FVector::ZeroVector; float NozRad = 0.f, NozDeep = 0.f;      // 後燃器噴管的開口（世界，cm）、朝機尾、半徑、多深；深 0＝不管
	FVector BmAt = FVector::ZeroVector; FVector3f BmDir = FVector3f(1, 0, 0); float BmLen = 0.f, BmK = 0.f, BmGain = 0.f;      // ANZU 的震盪束照在機身上：起點（世界座標，公分）、方向、多長（公分）、多亮（nits；0＝沒有）
	FVector TunO = FVector::ZeroVector; FVector4f TunA = FVector4f(0, 0, 0, 0), TunB = TunA; float TunEye = 1.f;      // 第三關隧道裡的燈（AAzrStage3Actor::TunnelAxis）；TunB.w＝0 不在隧道附近
	bool bLog = false;      // 印出照到機身的太陽
};

/** 這台能不能隔點算（遊戲執行緒；第一次叫時掛上去） */
AZRWEATHERSHADERS_API bool AzrPlaneQuarterReady();
/** 遊戲執行緒每格呼叫 */
AZRWEATHERSHADERS_API void AzrSetPlaneTone(const FAzrPlaneToneInput& In);
/** 遊戲執行緒：光束這一格的位置和亮度（K 還沒乘 BmGain）。F-14 比 ANZU 早算，不補這一下會比光束晚一格才亮 */
AZRWEATHERSHADERS_API void AzrSetPlaneBeam(const FVector& AtCm, const FVector3f& Dir, float LenCm, float K);
/** 引擎的太陽穿過大氣後照到機身多亮、什麼顏色（網頁單位：1＝畫面剛好白），繪圖執行緒上一格量的；還沒量到是 0 */
AZRWEATHERSHADERS_API FVector3f AzrPlaneSun();
/** 繪圖執行緒：自己寫的雲畫上去以前先叫，雲才不會跟著變；同一格只做一次 */
void AzrRenderPlaneTone(class FPostOpaqueRenderParameters& P);
