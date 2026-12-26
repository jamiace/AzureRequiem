// 把 AzrHudCore 算好的線和字畫到視窗上（Slate 疊層，不經過後製、不會被雲或抗鋸齒糊掉）。清單以高 1080 為準，照視窗高度縮放
#pragma once

#include "CoreMinimal.h"
#include "AzrHudCore.h"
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
};
