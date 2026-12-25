// 見 SAzrMobileHud.h。未實測（雲端沒有 UE）。尺寸單位＝1080 高的畫面（引擎依手機大小縮放）。
#include "SAzrMobileHud.h"

#include "AzrMobileGameMode.h"
#include "Brushes/SlateRoundedBoxBrush.h"
#include "Framework/Application/SlateApplication.h"
#include "Rendering/DrawElements.h"
#include "Styling/CoreStyle.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SSlider.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SSafeZone.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Notifications/SProgressBar.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SLeafWidget.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
	const FLinearColor Ink(1.f, 1.f, 1.f, 0.96f), Dim(1.f, 1.f, 1.f, 0.72f), Glass(0.02f, 0.035f, 0.06f, 0.52f), Accent(1.f, 0.62f, 0.22f, 1.f), DarkInk(0.06f, 0.04f, 0.02f, 1.f);
	constexpr float StickR = 130.f;      // 搖桿推滿的距離【提案】
	FSlateFontInfo Font(int32 Size, bool bBold = false) { return FCoreStyle::GetDefaultFontStyle(bBold ? "Bold" : "Regular", Size); }

	/** 整個畫面的觸控區：左半邊按下＝搖桿、右半邊拖＝轉視角。兩手可以同時用 */
	class SAzrTouchPad : public SLeafWidget
	{
	public:
		SLATE_BEGIN_ARGS(SAzrTouchPad) {}
			SLATE_ARGUMENT(TWeakObjectPtr<AAzrMobileGameMode>, Game)
		SLATE_END_ARGS()
		void Construct(const FArguments& A) { Game = A._Game; Ring = FSlateRoundedBoxBrush(FLinearColor(1, 1, 1, 0.10f), StickR, FLinearColor(1, 1, 1, 0.55f), 3.f); Knob = FSlateRoundedBoxBrush(FLinearColor(1, 1, 1, 0.80f), 52.f); }
		virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D(1920, 1080); }

		virtual FReply OnTouchStarted(const FGeometry& G, const FPointerEvent& E) override { return Down(G, E); }
		virtual FReply OnTouchMoved(const FGeometry& G, const FPointerEvent& E) override { return Move(G, E); }
		virtual FReply OnTouchEnded(const FGeometry& G, const FPointerEvent& E) override { return Up(E.GetPointerIndex()); }
		virtual FReply OnMouseButtonDown(const FGeometry& G, const FPointerEvent& E) override { return Down(G, E); }
		virtual FReply OnMouseButtonDoubleClick(const FGeometry& G, const FPointerEvent& E) override { return Down(G, E); }
		virtual FReply OnMouseMove(const FGeometry& G, const FPointerEvent& E) override { return Move(G, E); }
		virtual FReply OnMouseButtonUp(const FGeometry& G, const FPointerEvent& E) override { return Up(E.GetPointerIndex()); }
		virtual void OnMouseCaptureLost(const FCaptureLostEvent& E) override { Up(E.PointerIndex); }

		virtual int32 OnPaint(const FPaintArgs&, const FGeometry& G, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const override
		{
			const AAzrMobileGameMode* M = Game.Get(); if (!M || M->Phase != EAzrMobilePhase::Fly) return Layer;
			const FVector2D S(G.GetLocalSize());
			// 沒按的時候在左下角畫一個淡淡的圈，讓人知道搖桿在哪
			const FVector2D C = M->Stick.on ? FVector2D(M->Stick.cx, M->Stick.cy) : Home(S);
			const FVector2D K = C + FVector2D(M->Stick.x, -M->Stick.y) * StickR; const float A = M->Stick.on ? 1.f : 0.55f;
			auto Box = [&](const FSlateBrush& B, const FVector2D& At, float R, int32 L) { FSlateDrawElement::MakeBox(Out, L, G.ToPaintGeometry(FVector2f(R * 2, R * 2), FSlateLayoutTransform(FVector2f(At - FVector2D(R, R)))), &B, ESlateDrawEffect::None, B.GetTint(FWidgetStyle()) * FLinearColor(1, 1, 1, A)); };
			Box(Ring, C, StickR, Layer); Box(Knob, K, 52.f, Layer + 1);
			return Layer + 1;
		}

	private:
		static FVector2D Home(const FVector2D& S) { return FVector2D(250.0, S.Y - 410.0); }
		FReply Down(const FGeometry& G, const FPointerEvent& E)
		{
			AAzrMobileGameMode* M = Game.Get(); if (!M || M->Phase != EAzrMobilePhase::Fly) return FReply::Unhandled();
			const FVector2D P(G.AbsoluteToLocal(E.GetScreenSpacePosition())); const int32 I = int32(E.GetPointerIndex());
			if (P.X < G.GetLocalSize().X * 0.42 && StickId == INDEX_NONE) { StickId = I; M->Stick.Down(float(P.X), float(P.Y)); }
			else if (LookId == INDEX_NONE) { LookId = I; Last = P; }
			else return FReply::Handled();
			return FReply::Handled().CaptureMouse(SharedThis(this));
		}
		FReply Move(const FGeometry& G, const FPointerEvent& E)
		{
			AAzrMobileGameMode* M = Game.Get(); if (!M) return FReply::Unhandled();
			const FVector2D P(G.AbsoluteToLocal(E.GetScreenSpacePosition())); const int32 I = int32(E.GetPointerIndex());
			if (I == StickId) M->Stick.Move(float(P.X), float(P.Y), StickR);
			else if (I == LookId) { M->LookDX += P.X - Last.X; M->LookDY += P.Y - Last.Y; Last = P; }
			else return FReply::Unhandled();
			return FReply::Handled();
		}
		FReply Up(int32 I)
		{
			if (I == StickId) { StickId = INDEX_NONE; if (AAzrMobileGameMode* M = Game.Get()) M->Stick.Up(); }
			else if (I == LookId) LookId = INDEX_NONE;
			else return FReply::Unhandled();
			return FReply::Handled().ReleaseMouseCapture();
		}
		TWeakObjectPtr<AAzrMobileGameMode> Game;
		int32 StickId = INDEX_NONE, LookId = INDEX_NONE;
		FVector2D Last = FVector2D::ZeroVector;
		FSlateBrush Ring, Knob;
	};
}

AAzrMobileGameMode* SAzrMobileHud::Alive() const { return Game.Get(); }
bool SAzrMobileHud::Flying() const { const AAzrMobileGameMode* G = Alive(); return G && G->Phase == EAzrMobilePhase::Fly; }

TSharedRef<SWidget> SAzrMobileHud::Chip(const FString& Label, TFunction<bool()> On, TFunction<void()> Do, float MinW)
{
	return SNew(SButton).ButtonStyle(&Clear).ContentPadding(FMargin(0)).IsFocusable(false)
		.OnClicked_Lambda([Do]() { Do(); return FReply::Handled(); })
		[
			SNew(SBorder).BorderImage_Lambda([this, On]() -> const FSlateBrush* { return On() ? &ChipOn : &ChipOff; }).Padding(FMargin(26, 0)).HAlign(HAlign_Center).VAlign(VAlign_Center)
			[
				SNew(SBox).MinDesiredWidth(MinW).HeightOverride(84).HAlign(HAlign_Center).VAlign(VAlign_Center)
				[ SNew(STextBlock).Text(FText::FromString(Label)).Font(Font(25)).ColorAndOpacity_Lambda([On]() { return FSlateColor(On() ? DarkInk : Ink); }) ]
			]
		];
}

void SAzrMobileHud::Construct(const FArguments& Args)
{
	Game = Args._Game;
	Panel = FSlateRoundedBoxBrush(Glass, 30.f); ChipOff = FSlateRoundedBoxBrush(FLinearColor(1, 1, 1, 0.11f), 42.f); ChipOn = FSlateRoundedBoxBrush(Accent, 42.f);
	Cover = FSlateRoundedBoxBrush(FLinearColor(0.012f, 0.02f, 0.038f, 1.f), 0.f); BarBack = FSlateRoundedBoxBrush(FLinearColor(1, 1, 1, 0.22f), 7.f); BarFill = FSlateRoundedBoxBrush(Accent, 7.f);
	Thumb = FSlateRoundedBoxBrush(FLinearColor::White, 26.f, FVector2f(52, 52));
	const FSlateNoResource None;
	Clear.SetNormal(None).SetHovered(None).SetPressed(None).SetDisabled(None).SetNormalPadding(0).SetPressedPadding(0);
	TimeStyle.SetNormalBarImage(BarBack).SetHoveredBarImage(BarBack).SetNormalThumbImage(Thumb).SetHoveredThumbImage(Thumb).SetBarThickness(14.f);
	LoadStyle.SetBackgroundImage(BarBack).SetFillImage(BarFill).SetMarqueeImage(BarFill);
	SetVisibility(EVisibility::SelfHitTestInvisible);
	ChildSlot
	[
		SNew(SOverlay)
		+ SOverlay::Slot() [ SNew(SAzrTouchPad).Game(Game) ]
		+ SOverlay::Slot() [ SNew(SSafeZone).IsTitleSafe(true).Padding(FMargin(28, 22)).Visibility_Lambda([this]() { return Flying() ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed; }) [ MakeControls() ] ]
		+ SOverlay::Slot() [ SNew(SBorder).BorderImage(&Cover).Padding(0).Visibility_Lambda([this]() { return Flying() ? EVisibility::Collapsed : EVisibility::Visible; }) [ MakeLoading() ] ]
	];
}

TSharedRef<SWidget> SAzrMobileHud::MakeControls()
{
	auto Shown = [this]() { return bHidden ? EVisibility::Collapsed : EVisibility::SelfHitTestInvisible; };
	auto Hour = [this](const TCHAR* L, double H) { return Chip(L, [this, H]() { const AAzrMobileGameMode* G = Alive(); return G && FMath::Abs(G->HourNow - H) < 0.05; }, [this, H]() { if (AAzrMobileGameMode* G = Alive()) G->HourNow = H; }, 76); };
	// 按住就一直升／降
	auto Hold = [this](const TCHAR* L, bool AAzrMobileGameMode::* F)
	{
		return SNew(SButton).ButtonStyle(&Clear).ContentPadding(FMargin(0)).IsFocusable(false).ClickMethod(EButtonClickMethod::DownAndUp)
			.OnPressed_Lambda([this, F]() { if (AAzrMobileGameMode* G = Alive()) G->*F = true; }).OnReleased_Lambda([this, F]() { if (AAzrMobileGameMode* G = Alive()) G->*F = false; })
			[ SNew(SBorder).BorderImage_Lambda([this, F]() -> const FSlateBrush* { const AAzrMobileGameMode* G = Alive(); return G && G->*F ? &ChipOn : &Panel; }).HAlign(HAlign_Center).VAlign(VAlign_Center)
				[ SNew(SBox).WidthOverride(132).HeightOverride(124).HAlign(HAlign_Center).VAlign(VAlign_Center) [ SNew(STextBlock).Text(FText::FromString(L)).Font(Font(30, true)).ColorAndOpacity(Ink) ] ] ];
	};

	const TSharedRef<SHorizontalBox> Weather = SNew(SHorizontalBox);
	for (int32 I = 0; I < azrm::kWeatherCount; I++)
		Weather->AddSlot().AutoWidth().Padding(0, 0, 12, 0) [ Chip(UTF8_TO_TCHAR(azrm::kWeathers[I].label), [this, I]() { const AAzrMobileGameMode* G = Alive(); return G && G->WeatherIndex == I; }, [this, I]() { if (AAzrMobileGameMode* G = Alive()) G->SetWeather(I); }, 76) ];

	return SNew(SOverlay)
		// 左上：高度、速度
		+ SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Top)
		[
			SNew(SBorder).BorderImage(&Panel).Padding(FMargin(28, 14)).Visibility_Lambda([this]() { return bHidden ? EVisibility::Collapsed : EVisibility::HitTestInvisible; })
			[ SNew(STextBlock).Font(Font(24)).ColorAndOpacity(Ink).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G ? G->StatusText() : FText::GetEmpty(); }) ]
		]
		// 右上：畫質、收起介面
		+ SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Top)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 12, 0)
			[
				SNew(SButton).ButtonStyle(&Clear).ContentPadding(FMargin(0)).IsFocusable(false).Visibility_Lambda([this]() { return bHidden ? EVisibility::Collapsed : EVisibility::Visible; })
				.OnClicked_Lambda([this]() { if (AAzrMobileGameMode* G = Alive()) G->SetQuality(EAzrMobileQuality((int32(G->Quality) + 1) % int32(EAzrMobileQuality::Count))); return FReply::Handled(); })
				[ SNew(SBorder).BorderImage(&Panel).Padding(FMargin(28, 18)) [ SNew(STextBlock).Font(Font(24)).ColorAndOpacity(Ink).Text_Lambda([this]() { static const TCHAR* N[] = {TEXT("畫質 低"), TEXT("畫質 中"), TEXT("畫質 高")}; const AAzrMobileGameMode* G = Alive(); return FText::FromString(N[G ? int32(G->Quality) : 1]); }) ] ]
			]
			+ SHorizontalBox::Slot().AutoWidth()
			[
				SNew(SButton).ButtonStyle(&Clear).ContentPadding(FMargin(0)).IsFocusable(false).OnClicked_Lambda([this]() { bHidden = !bHidden; return FReply::Handled(); })
				[ SNew(SBorder).BorderImage(&Panel).Padding(FMargin(28, 18)) [ SNew(STextBlock).Font(Font(24)).ColorAndOpacity_Lambda([this]() { return FSlateColor(bHidden ? Dim : Ink); }).Text_Lambda([this]() { return FText::FromString(bHidden ? TEXT("顯示") : TEXT("收起")); }) ] ]
			]
		]
		// 右邊：升、降、速度
		+ SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Center)
		[
			SNew(SVerticalBox).Visibility_Lambda(Shown)
			+ SVerticalBox::Slot().AutoHeight() [ Hold(TEXT("升"), &AAzrMobileGameMode::bUp) ]
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 16) [ Hold(TEXT("降"), &AAzrMobileGameMode::bDown) ]
			+ SVerticalBox::Slot().AutoHeight()
			[
				SNew(SButton).ButtonStyle(&Clear).ContentPadding(FMargin(0)).IsFocusable(false).OnClicked_Lambda([this]() { if (AAzrMobileGameMode* G = Alive()) G->NextSpeed(); return FReply::Handled(); })
				[ SNew(SBorder).BorderImage(&Panel).HAlign(HAlign_Center).VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(132).HeightOverride(124).HAlign(HAlign_Center).VAlign(VAlign_Center)
					[ SNew(STextBlock).Justification(ETextJustify::Center).Font(Font(25)).ColorAndOpacity(Ink).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return FText::FromString(FString::Printf(TEXT("速度\n×%d"), G ? int32(azrw::kSpeedSteps[G->Drone.step]) : 1)); }) ] ] ]
			]
		]
		// 下面：時間一排、天氣一排
		+ SOverlay::Slot().HAlign(HAlign_Fill).VAlign(VAlign_Bottom)
		[
			SNew(SBorder).BorderImage(&Panel).Padding(FMargin(26, 16)).Visibility_Lambda([this]() { return bHidden ? EVisibility::Collapsed : EVisibility::Visible; })
			[
				SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(SHorizontalBox)
					+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(128) [ SNew(STextBlock).Font(Font(34, true)).ColorAndOpacity(Ink).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return FText::FromString(UTF8_TO_TCHAR(azrm::HourText(G ? G->HourNow : 0).c_str())); }) ] ]
					+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(8, 0, 24, 0)
					[
						SNew(SBox).HeightOverride(84) [ SNew(SSlider).Style(&TimeStyle).IsFocusable(false).IndentHandle(true).PreventThrottling(true)
							.Value_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G ? float(azrm::HourToSlider(G->HourNow)) : 0.f; })
							.OnValueChanged_Lambda([this](float V) { if (AAzrMobileGameMode* G = Alive()) G->HourNow = azrm::SliderToHour(V); }) ]
					]
					// 快捷時刻：3 月 20 日台北，日出約 06:01、日落約 18:09【提案】
					+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 12, 0) [ Hour(TEXT("日出"), 6.25) ]
					+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 12, 0) [ Hour(TEXT("正午"), 12.0) ]
					+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 12, 0) [ Hour(TEXT("日落"), 17.75) ]
					+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 12, 0) [ Hour(TEXT("夜晚"), 22.0) ]
					+ SHorizontalBox::Slot().AutoWidth() [ Chip(TEXT("時間流動"), [this]() { const AAzrMobileGameMode* G = Alive(); return G && G->bTimeFlow; }, [this]() { if (AAzrMobileGameMode* G = Alive()) G->bTimeFlow = !G->bTimeFlow; }, 120) ]
				]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 14, 0, 0) [ SNew(SScrollBox).Orientation(Orient_Horizontal).ScrollBarVisibility(EVisibility::Collapsed) + SScrollBox::Slot() [ Weather ] ]
			]
		];
}

TSharedRef<SWidget> SAzrMobileHud::MakeLoading()
{
	auto Failed = [this]() { const AAzrMobileGameMode* G = Alive(); return G && G->Phase == EAzrMobilePhase::Failed; };
	return SNew(SBox).HAlign(HAlign_Center).VAlign(VAlign_Center)
	[
		SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ SNew(STextBlock).Text(FText::FromString(TEXT("蒼藍鎮魂曲　空拍機"))).Font(Font(46, true)).ColorAndOpacity(Ink) ]
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 70, 0, 0) [ SNew(STextBlock).Font(Font(30)).ColorAndOpacity(Ink).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G ? G->PhaseTitle() : FText::GetEmpty(); }) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 26, 0, 0)
		[
			SNew(SBox).WidthOverride(900).HeightOverride(14).Visibility_Lambda([Failed]() { return Failed() ? EVisibility::Hidden : EVisibility::HitTestInvisible; })
			[ SNew(SProgressBar).Style(&LoadStyle).FillColorAndOpacity(FLinearColor::White).Percent_Lambda([this]() -> TOptional<float> { const AAzrMobileGameMode* G = Alive(); const float P = G ? G->PhaseProgress() : -1.f; return P < 0 ? TOptional<float>() : TOptional<float>(P); }) ]
		]
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 22, 0, 0) [ SNew(SBox).MaxDesiredWidth(1300) [ SNew(STextBlock).Font(Font(24)).ColorAndOpacity(Dim).AutoWrapText(true).Justification(ETextJustify::Center).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G ? G->PhaseDetail() : FText::GetEmpty(); }) ] ]
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 44, 0, 0)
		[ SNew(SBox).Visibility_Lambda([Failed]() { return Failed() ? EVisibility::Visible : EVisibility::Hidden; }) [ Chip(TEXT("再試一次"), []() { return true; }, [this]() { if (AAzrMobileGameMode* G = Alive()) G->Retry(); }, 200) ] ]
	];
}
