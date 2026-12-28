// 核爆的火球、蕈狀雲、衝擊波、水霧環、凝結環、光暈、整個畫面偏橘。時間曲線在 AzrWeather/Public/Core/AzrNukeShow.h，上色在 ue/Shaders/AzrNukePass.usf
#pragma once

#include "CoreMinimal.h"
#include "RenderGraphDefinitions.h"
#include "SceneTexturesConfig.h"

class FSceneView;

/** 一顆核彈現在的樣子（遊戲執行緒每格送進來） */
struct FAzrNukeShot
{
	FVector PosM = FVector::ZeroVector;      // 爆心：東、北、離海面多高（m，世界座標，含風）
	double Age = 0;      // 引爆後幾秒
	double GroundM = 0;      // 爆心底下的地面高度（海＝0）
	bool bWarm = false;      // 等開場：每一種都畫一次、大小是 0，第一次核爆才不會卡
};

struct FAzrNukeInput
{
	TArray<FAzrNukeShot, TInlineAllocator<3>> Shots;
	FVector SunDir = FVector(0, 0, 1);      // 往太陽（東、北、高）
	FVector3f SmokeSun = FVector3f(0, 0, 0), SmokeAmb = FVector3f(0, 0, 0);      // 煙受的陽光、天光（網頁版 SMOKE_LIGHT）
	FVector3f HazeCol = FVector3f(0, 0, 0);
	FVector2f HazeM = FVector2f(14000.f, 110000.f);      // 遠方霧從哪裡開始、到哪裡全滿（m）
	double Humidity = .8;
};

/** 遊戲執行緒：有核彈（或剛結束）時每格呼叫一次 */
AZRWEATHERSHADERS_API void AzrSetNukes(const FAzrNukeInput& In);

/** 繪圖執行緒：雲合成到畫面之後呼叫。Cloud 的 a＝雲透過幾成、Dist＝雲離鏡頭多遠（m）。沒有核彈時直接返回 */
FRDGTextureRef AzrRenderNukes(FRDGBuilder& GB, const FSceneView& View, const TUniformBufferRef<class FViewUniformShaderParameters>& ViewUB, FRDGTextureRef Color, FRDGTextureRef Depth, FRDGTextureRef Cloud, FRDGTextureRef Dist, const FIntRect& R, const FVector& CamCm, bool bCover);
