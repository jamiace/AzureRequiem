// SAzrJetOverlay：蓋在畫面上的速度線，和過載太大時四周變暗。公式照搬網頁 PostFX.ts（速度線）、main.ts 的 fxT、CombatHUD.ts 的 gVis
//   網頁版速度線同時會把畫面邊緣往外模糊，這裡沒有搬（要另外做一層後製）
#pragma once
#include "CoreMinimal.h"
#include "Flight/AzrFlightCore.h"
#include "Widgets/SLeafWidget.h"

class SAzrJetOverlay : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SAzrJetOverlay) {}
	SLATE_END_ARGS()
	void Construct(const FArguments&) { SetVisibility(EVisibility::HitTestInvisible); SetCanTick(false); }
	/** 每格叫一次。Travel＝飛行方向在鏡頭座標裡（右、上、前），TanHalf＝直向視角一半的正切 */
	void Fly(const azr::AircraftState& Air, const azr::AircraftDef& Def, const FVector& Travel, double TanHalf, double Dt);
	virtual int32 OnPaint(const FPaintArgs&, const FGeometry& G, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const override;
	virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D(1, 1); }

private:
	double Strength = 0, TravelK = 1, Dark = 0, Time = 0, Flow = 1; FVector2D Center = FVector2D::ZeroVector;      // Center：消失點離畫面中央多遠（畫面高＝1，上為正）
};
