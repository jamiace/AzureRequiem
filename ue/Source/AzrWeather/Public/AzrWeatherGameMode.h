// AAzrWeatherGameMode：雲與天氣實驗室用的遊戲模式（空拍機 Pawn＋HUD；開始時找或生成天氣導演；有 -AzrShots 時生成自動截圖）
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "AzrWeatherGameMode.generated.h"

UCLASS()
class AZRWEATHER_API AAzrWeatherGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	AAzrWeatherGameMode();
	virtual void InitGame(const FString& MapName, const FString& Options, FString& ErrorMessage) override;
	virtual void StartPlay() override;
	/** 自己操控的 F-14：命令列 -AzrJet；安裝版（沒有編輯器）不用加，除非是自動拍照、錄影或 -AzrDrone（空拍機） */
	static bool JetMode();
	/** 操控版的天空、雲參數（FlightLook）；-AzrPerf 量測也用同一份 */
	static void ApplyFlightLook(class AAzrWeatherDirector& Director);
	/** 照時刻選這次飛的雲：8～17 時晴天那份，其他雲海那份。只在起飛、重飛時叫，飛行途中不換 */
	static void PickSky(class AAzrWeatherDirector& Director, double Hour);
	/** 命令列 -AzrJet：換成自己操控的 F-14 */
	virtual UClass* GetDefaultPawnClassForController_Implementation(AController* C) override;
};
