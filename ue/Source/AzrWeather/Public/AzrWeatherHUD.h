// AAzrWeatherHUD：畫面左上的文字（高度 ft／m、速度 km/h／kt、速度段、時刻、天氣、日月），用 Canvas＋Slate 字型（含中文後備字型）
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/HUD.h"
#include "AzrWeatherHUD.generated.h"

UCLASS()
class AZRWEATHER_API AAzrWeatherHUD : public AHUD
{
	GENERATED_BODY()

public:
	virtual void DrawHUD() override;
};
