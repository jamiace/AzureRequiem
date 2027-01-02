// AAzrBoom：爆炸、撞地、撞海、墜毀、受損冒煙、火星、震波的畫面。動作照網頁 Effects.ts（Core/AzrFxCore.h），這裡排成看板。說明 ue/docs/boom.md
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "Core/AzrFxCore.h"
#include "AzrBoom.generated.h"

class UAzrFxMesh;
class UMaterialInstanceDynamic;
class UPointLightComponent;
class UProceduralMeshComponent;
class UTextureRenderTargetCube;

UCLASS()
class AZRWEATHER_API AAzrBoom : public AActor
{
	GENERATED_BODY()

public:
	AAzrBoom();
	/** 載入材質；Env＝飛機四周的實景（煙的天光從這裡來）。缺素材回傳 false，之後什麼都不畫 */
	bool Build(UTextureRenderTargetCube* Env);
	/** 往前 Dt 秒，照鏡頭重排看板。CamM 公尺，White＝畫面剛好白的亮度（AAzrWeatherDirector::DisplayWhite） */
	void Draw(double Dt, const FVector& CamM, const FRotator& Rot, double FovVDeg, double White, bool bNose);
	azrw::fx::Sim Sim;
	/** 鏡頭在雲裡看著爆炸：照雲的那盞光照距離收小，不然鏡頭四周的雲整片爆白【提案】 */
	bool bHush = false;

private:
	UPROPERTY() TObjectPtr<UProceduralMeshComponent> Mesh;
	UPROPERTY() TObjectPtr<UAzrFxMesh> Fast;      // 現在用的；Mesh 是舊的（azr.SmokeFast 0）
	UPROPERTY() TObjectPtr<UPointLightComponent> Flash;
	UPROPERTY() TArray<TObjectPtr<UPointLightComponent>> Motor;      // 飛彈尾焰照到地面、海、機身的光
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> Mat;
	UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> WaveMat;
	double Time = 0, FireTop = 0; bool bDrawn = false, bSlowDrawn = false;      // FireTop：這次爆炸到現在火最多的那一刻有多少（azr.FireSea）
};
