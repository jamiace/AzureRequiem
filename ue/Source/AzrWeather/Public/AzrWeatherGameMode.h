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
	virtual void StartPlay() override;
	/** 命令列 -AzrJet：換成自己操控的 F-14 */
	virtual UClass* GetDefaultPawnClassForController_Implementation(AController* C) override;
};
