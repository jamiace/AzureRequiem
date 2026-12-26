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
	virtual void Tick(float DeltaSeconds) override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
	/** 前幾格把介面上全部的字用幾乎透明的顏色畫一次：中日韓後備字型的載入與字形點陣化在開始時做完，第一次開面板不卡（未實測） */
	void PrewarmGlyphs(float K);
	int32 PrewarmFramesLeft = 3;
	FString PrewarmText;
	TArray<FString> LineBuffer;
	/** 把要顯示的每一行寫進 LineBuffer */
	void BuildLines();
	/** 開飛機時的 FPS 和資訊：直接疊在視窗上，不靠畫布 */
	TSharedPtr<class SVerticalBox> JetText;
	TSharedPtr<class STextBlock> FpsBlock, InfoBlock;
	double FpsSince = 0;
	int32 FpsFrames = 0;
};
