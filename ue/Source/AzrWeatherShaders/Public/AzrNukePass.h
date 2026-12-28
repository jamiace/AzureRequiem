// 核爆的火球、蕈狀雲、衝擊波、水霧環、閃光、縮光圈。時間曲線在 AzrWeather/Public/Core/AzrNukeShow.h，上色在 ue/Shaders/AzrNukePass.usf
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
	FVector3f HazeCol = FVector3f(0, 0, 0);
	FVector2f HazeM = FVector2f(14000.f, 110000.f);      // 遠方霧從哪裡開始、到哪裡全滿（m）
	double Humidity = .8;
	FVector2D Wind = FVector2D(1, 0);      // 風往哪裡吹（東、北，長度 1）：散掉時往這邊歪，和雲飄的方向一樣
};

/** 遊戲執行緒：有核彈（或剛結束）時每格呼叫一次 */
AZRWEATHERSHADERS_API void AzrSetNukes(const FAzrNukeInput& In);

/** 繪圖執行緒：雲走步之前呼叫。先畫蕈狀雲的立體煙，傳回G32R32F：x＝煙最前面離鏡頭多遠（m，沿視線；沒有煙＝1e9）、y＝這條視線的煙共透過幾成（沒有煙＝1）（畫面的一半寬高，左上角對齊 R）。沒有核爆時傳回 nullptr */
FRDGTextureRef AzrNukeFront(FRDGBuilder& GB, const FSceneView& View, const TUniformBufferRef<class FViewUniformShaderParameters>& ViewUB, FRDGTextureRef Depth, const FIntRect& R, const FVector& CamCm);

/** 繪圖執行緒：雲合成到畫面之後呼叫。Cloud 的 a＝雲透過幾成、Dist＝雲離鏡頭多遠（m）。CloudFront：只算到煙前面為止的雲（同 Cloud 的大小和單位），有給就照它分前後。沒有核彈時直接返回 */
FRDGTextureRef AzrRenderNukes(FRDGBuilder& GB, const FSceneView& View, const TUniformBufferRef<class FViewUniformShaderParameters>& ViewUB, FRDGTextureRef Color, FRDGTextureRef Depth, FRDGTextureRef Cloud, FRDGTextureRef Dist, const FIntRect& R, const FVector& CamCm, bool bCover, FRDGTextureRef CloudFront = nullptr);
