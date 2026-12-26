// 把 AzrHudCore 算好的線和字畫到視窗上（Slate 疊層，不經過後製、不會被雲或抗鋸齒糊掉）。清單以高 1080 為準，照視窗高度縮放
//   發光感：亮的細線、亮的字，外圍一圈越遠越淡的同色光暈。沒有黑框，也不壓暗畫面
//   只用 Slate 本來就有的東西，不多畫一張全螢幕的圖、不用材質：線的光暈是一塊頂點帶顏色漸層的網格（整個畫面合成一次畫），字的光暈是字型外框由大到小疊幾層
//   azr.HudGlow 光暈強度、azr.HudGlowWidth 光暈寬度（1＝預設）
#pragma once

#include "CoreMinimal.h"
#include "AzrHudCore.h"
#include "Fonts/SlateFontInfo.h"
#include "Rendering/RenderingCommon.h"
#include "Widgets/SLeafWidget.h"

class SAzrFlightHud : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SAzrFlightHud) {}
	SLATE_END_ARGS()
	void Construct(const FArguments& Args);
	virtual int32 OnPaint(const FPaintArgs& Args, const FGeometry& G, const FSlateRect& Cull, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle& Style, bool bEnabled) const override;
	virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D(1920, 1080); }

	azr::HudList List;
	bool bWarm = false;      // 等開場時先把會用到的字全部做好，飛行中第一次出現才不會卡一下

private:
	void PaintText(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer, const azr::HudText& T, float K, float Glow, float Wide) const;
	TSharedPtr<const FCompositeFont> Face;
};
