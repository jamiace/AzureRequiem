// 把 AzrHudCore 算好的線和字畫到視窗上（Slate 疊層，不經過後製、不會被雲或抗鋸齒糊掉）。清單以高 1080 為準，照視窗高度縮放
//   顏色、光暈、線寬、字、整個畫面壓暗兩成，全部照抄網頁版 src/ui/CombatHUD.ts（line、strokeGlow、text、draw），沒有黑框
//   線的發光：網頁版 textGlow() 的同色模糊（寬 9 和 4 兩層）。字的發光：AzrGlyphGlow.h，從筆畫邊緣往外很快變淡、不填滿筆畫的縫
//   只用 Slate 本來就有的東西，不多畫一張全螢幕的圖、不用材質：線和它的光暈是一塊頂點帶顏色的網格，所有字的光暈是另一塊，各一次畫完
#pragma once

#include "CoreMinimal.h"
#include "AzrGlyphGlow.h"
#include "AzrHudCore.h"
#include "Engine/Texture2D.h"
#include "Fonts/SlateFontInfo.h"
#include "Rendering/RenderingCommon.h"
#include "Styling/SlateBrush.h"
#include "UObject/StrongObjectPtr.h"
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
	double Dim0 = 1, Shade = 1;      // Dim0：沒有核爆時的幾成；Shade：真正畫的。字後面那層壓暗出來幾成。開場鏡頭滑回機後時慢慢出來，不然交還操控那一格畫面會突然暗兩成
	double Bleach = 0;      // 核爆閃光還剩幾成（全白時字後面不壓暗）
	double Bright = 0;      // 核爆的火光：字後面不壓暗的那段時間有幾成。火和字一樣白，字的光暈換成貼著筆畫的深色柔影（不是框）
	double Danger = 0, Flash = 0, Hit = 0;      // 墊在字下面的一層：邊上發紅發暗、爆炸的白光（PostFX.ts uCgV）
	void WarmText(const FString& Text) { if (GlyphGlow.IsValid()) GlyphGlow->Later(Text); }      // 字幕、任務文字會用到的字
	bool bWarm = false;      // 等開場時先把會用到的字全部做好，飛行中第一次出現才不會卡一下

private:
	int32 PaintList(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer, const azr::HudList& Src, float K) const;
	void PaintImages(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer, const azr::HudList& Src, float K) const;
	void PaintFeel(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer) const;
	void PaintText(const FGeometry& G, FSlateWindowElementList& Out, int32 Layer, const azr::HudText& T, float K, struct FGlowMesh& Glow) const;
	void PaintGlow(FSlateWindowElementList& Out, int32 Layer, struct FGlowMesh& Glow) const;
	TSharedPtr<const FCompositeFont> Face, Serif; mutable TUniquePtr<FAzrGlyphGlow> GlyphGlow;
	/** 頭像、隊徽、隊名、雜訊：建立時就讀好，第一次說話才不會卡 */
	struct FPic { TStrongObjectPtr<UTexture2D> Tex; FSlateBrush Brush; }; TMap<FString, TSharedPtr<FPic>> Pics; void LoadPics();
};
