// 見 SAzrMobileHud.h。未實測（雲端沒有 UE）。尺寸單位見 azrm::UiShortUnits：細長螢幕短邊 672、接近正方形 1330。
//   每一格都照當時的螢幕重排：摺疊機展開、摺起、直拿、橫拿都用同一套介面。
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
#include "Widgets/Layout/SDPIScaler.h"
#include "Widgets/Layout/SWrapBox.h"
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
			SLATE_ATTRIBUTE(float, BottomInset)
		SLATE_END_ARGS()
		void Construct(const FArguments& A) { Game = A._Game; Inset = A._BottomInset; Ring = FSlateRoundedBoxBrush(FLinearColor(1, 1, 1, 0.10f), StickR, FLinearColor(1, 1, 1, 0.55f), 3.f); Knob = FSlateRoundedBoxBrush(FLinearColor(1, 1, 1, 0.80f), 52.f); }
		virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D(1920, 1080); }

		virtual void Tick(const FGeometry& G, const double, const float) override
		{
			// 展開、摺起、轉向：手指的座標全變了，先當作都放開，不然會一直往舊的方向飛
			const FVector2D S(G.GetLocalSize()); if (S.Equals(Size, 1.0)) return;
			Size = S; StickId = LookId = INDEX_NONE;
			if (AAzrMobileGameMode* M = Game.Get()) { M->Stick.Up(); M->LookDX = M->LookDY = 0; M->bUp = M->bDown = false; }
		}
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
			const AAzrMobileGameMode* M = Game.Get(); if (!M || M->bPc || M->Phase != EAzrMobilePhase::Fly) return Layer;
			const FVector2D S(G.GetLocalSize());
			// 沒按的時候在左下角畫一個淡淡的圈，讓人知道搖桿在哪
			const FVector2D C = M->Stick.on ? FVector2D(M->Stick.cx, M->Stick.cy) : Home(S);
			const FVector2D K = C + FVector2D(M->Stick.x, -M->Stick.y) * StickR; const float A = M->Stick.on ? 1.f : 0.55f;
			auto Box = [&](const FSlateBrush& B, const FVector2D& At, float R, int32 L) { FSlateDrawElement::MakeBox(Out, L, G.ToPaintGeometry(FVector2f(R * 2, R * 2), FSlateLayoutTransform(FVector2f(At - FVector2D(R, R)))), &B, ESlateDrawEffect::None, B.GetTint(FWidgetStyle()) * FLinearColor(1, 1, 1, A)); };
			Box(Ring, C, StickR, Layer); Box(Knob, K, 52.f, Layer + 1);
			return Layer + 1;
		}

	private:
		FVector2D Home(const FVector2D& S) const { return FVector2D(210.0, S.Y - Inset.Get(0.f) - 22.0 - StickR - 24.0); }
		FReply Down(const FGeometry& G, const FPointerEvent& E)
		{
			AAzrMobileGameMode* M = Game.Get(); if (!M || M->Phase != EAzrMobilePhase::Fly) return FReply::Unhandled();
			const FVector2D P(G.AbsoluteToLocal(E.GetScreenSpacePosition())); const int32 I = int32(E.GetPointerIndex());
			if (!M->bPc && P.X < G.GetLocalSize().X * 0.42 && StickId == INDEX_NONE) { StickId = I; M->Stick.Down(float(P.X), float(P.Y)); }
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
		FVector2D Last = FVector2D::ZeroVector, Size = FVector2D::ZeroVector;
		TAttribute<float> Inset;
		FSlateBrush Ring, Knob;
	};
}

AAzrMobileGameMode* SAzrMobileHud::Alive() const { return Game.Get(); }
bool SAzrMobileHud::Flying() const { const AAzrMobileGameMode* G = Alive(); return G && G->Phase == EAzrMobilePhase::Fly; }

bool SAzrMobileHud::Pc() const { const AAzrMobileGameMode* G = Alive(); return G && G->bPc; }
bool SAzrMobileHud::Hidden() const { const AAzrMobileGameMode* G = Alive(); return G && G->bPc ? !G->bMenu : bHidden; }

FVector2D SAzrMobileHud::Pixels() const { const FVector2D S(GetTickSpaceGeometry().GetLocalSize()); return S.X > 1 && S.Y > 1 ? S : FVector2D(1920, 1080); }
bool SAzrMobileHud::Narrow() const { const FVector2D S = Pixels(); return azrm::UiNarrow(S.X, S.Y); }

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
	const TSharedRef<SWidget> Controls = MakeControls();
	ChildSlot
	[
		SNew(SDPIScaler).DPIScale_Lambda([this]() { const FVector2D S = Pixels(); return Pc() ? float(S.Y / 1400.0) : float(FMath::Min(S.X, S.Y) / azrm::UiShortUnits(S.X, S.Y)); })
		[
		SNew(SOverlay)
		+ SOverlay::Slot() [ SNew(SAzrTouchPad).Game(Game).Visibility_Lambda([this]() { return Pc() && Hidden() ? EVisibility::HitTestInvisible : EVisibility::Visible; }).BottomInset_Lambda([this]() { return Bottom.IsValid() && !Hidden() ? float(Bottom->GetDesiredSize().Y) : 0.f; }) ]
		+ SOverlay::Slot() [ SNew(SSafeZone).IsTitleSafe(true).Padding(FMargin(28, 22)).Visibility_Lambda([this]() { return Flying() ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed; }) [ Controls ] ]
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Bottom).Padding(0, 0, 0, 40)
		[
			SNew(SBorder).BorderImage(&Panel).Padding(FMargin(26, 14)).Visibility_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G && !G->HintText().IsEmpty() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
			[ SNew(STextBlock).Font(Font(24)).ColorAndOpacity(Ink).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G ? G->HintText() : FText::GetEmpty(); }) ]
		]
		+ SOverlay::Slot() [ SNew(SBorder).BorderImage(&Cover).Padding(0).Visibility_Lambda([this]() { return Flying() ? EVisibility::Collapsed : EVisibility::Visible; }) [ MakeLoading() ] ]
		]
	];
}

TSharedRef<SWidget> SAzrMobileHud::MakeControls()
{
	auto Shown = [this]() { return Hidden() ? EVisibility::Collapsed : EVisibility::SelfHitTestInvisible; };
	auto Hour = [this](const TCHAR* L, double H) { return Chip(L, [this, H]() { const AAzrMobileGameMode* G = Alive(); return G && FMath::Abs(G->HourNow - H) < 0.05; }, [this, H]() { if (AAzrMobileGameMode* G = Alive()) G->HourNow = H; }, 76); };
	// 按住就一直升／降
	auto Hold = [this](const TCHAR* L, bool AAzrMobileGameMode::* F)
	{
		return SNew(SButton).ButtonStyle(&Clear).ContentPadding(FMargin(0)).IsFocusable(false).ClickMethod(EButtonClickMethod::DownAndUp)
			.OnPressed_Lambda([this, F]() { if (AAzrMobileGameMode* G = Alive()) G->*F = true; }).OnReleased_Lambda([this, F]() { if (AAzrMobileGameMode* G = Alive()) G->*F = false; })
			[ SNew(SBorder).BorderImage_Lambda([this, F]() -> const FSlateBrush* { const AAzrMobileGameMode* G = Alive(); return G && G->*F ? &ChipOn : &Panel; }).HAlign(HAlign_Center).VAlign(VAlign_Center)
				[ SNew(SBox).WidthOverride(132).HeightOverride(124).HAlign(HAlign_Center).VAlign(VAlign_Center) [ SNew(STextBlock).Text(FText::FromString(L)).Font(Font(30, true)).ColorAndOpacity(Ink) ] ] ];
	};

	const TSharedRef<SWrapBox> Weather = SNew(SWrapBox).UseAllottedSize(true).InnerSlotPadding(FVector2D(12, 12));
	for (int32 I = 0; I < (Alive() ? Alive()->WeatherCount() : 0); I++)
		Weather->AddSlot() [ Chip(*Alive()->WeatherLabel(I), [this, I]() { const AAzrMobileGameMode* G = Alive(); return G && G->WeatherIndex == I; }, [this, I]() { if (AAzrMobileGameMode* G = Alive()) G->SetWeather(I); }, 76) ];

	// 電腦版：晴天的天空樣式
	const TSharedRef<SWrapBox> Sky = SNew(SWrapBox).UseAllottedSize(true).InnerSlotPadding(FVector2D(12, 12));
	for (int32 I = 0; I < (Alive() ? Alive()->SkyCount() : 0); I++)
		if (const FString L = Alive()->SkyLabel(I); !L.IsEmpty()) Sky->AddSlot() [ Chip(I == 0 ? FString(TEXT("天空 自動")) : L, [this, I]() { const AAzrMobileGameMode* G = Alive(); return G && G->SkyIsOn(I); }, [this, I]() { if (AAzrMobileGameMode* G = Alive()) G->PickSky(I); }, 60) ];

	// 快捷時刻：3 月 20 日台北，日出約 06:01、日落約 18:09【提案】。橫的接在滑桿右邊，直的自己一排
	auto Quick = [this, Hour](bool bNarrowOne)
	{
		const TSharedRef<SWrapBox> B = SNew(SWrapBox).UseAllottedSize(bNarrowOne).PreferredSize(2000).InnerSlotPadding(FVector2D(12, 12)).Visibility_Lambda([this, bNarrowOne]() { return Narrow() == bNarrowOne ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed; });
		B->AddSlot() [ Hour(TEXT("日出"), 6.25) ]; B->AddSlot() [ Hour(TEXT("正午"), 12.0) ]; B->AddSlot() [ Hour(TEXT("日落"), 17.75) ]; B->AddSlot() [ Hour(TEXT("夜晚"), 22.0) ];
		B->AddSlot() [ Chip(TEXT("時間流動"), [this]() { const AAzrMobileGameMode* G = Alive(); return G && G->bTimeFlow; }, [this]() { if (AAzrMobileGameMode* G = Alive()) G->bTimeFlow = !G->bTimeFlow; }, 120) ];
		return B;
	};
	auto Small = [this](TFunction<FText()> Label, TFunction<void()> Do)
	{
		return SNew(SButton).ButtonStyle(&Clear).ContentPadding(FMargin(0)).IsFocusable(false).OnClicked_Lambda([Do]() { Do(); return FReply::Handled(); })
			[ SNew(SBorder).BorderImage(&Panel).Padding(FMargin(26, 18)) [ SNew(STextBlock).Font(Font(24)).ColorAndOpacity(Ink).Text_Lambda([Label]() { return Label(); }) ] ];
	};
	const TSharedRef<SWidget> Quality = Small([this]() { const AAzrMobileGameMode* G = Alive(); return G ? FText::FromString(G->QualityLabel()) : FText::GetEmpty(); },
		[this]() { if (AAzrMobileGameMode* G = Alive()) G->SetQuality(EAzrMobileQuality((int32(G->Quality) + 1) % int32(EAzrMobileQuality::Count))); });
	Quality->SetVisibility(TAttribute<EVisibility>::CreateLambda([this]() { return Hidden() ? EVisibility::Collapsed : EVisibility::Visible; }));

	const EVisibility PcOnly = Pc() ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed;
	SAssignNew(Bottom, SBorder).BorderImage(&Panel).Padding(FMargin(26, 16)).Visibility_Lambda([this]() { return Hidden() ? EVisibility::Collapsed : EVisibility::Visible; })
	[
		SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(128) [ SNew(STextBlock).Font(Font(34, true)).ColorAndOpacity(Ink).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return FText::FromString(UTF8_TO_TCHAR(azrm::HourText(G ? G->HourNow : 0).c_str())); }) ] ]
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(8, 0, 20, 0)
			[
				SNew(SBox).HeightOverride(84) [ SNew(SSlider).Style(&TimeStyle).IsFocusable(false).IndentHandle(true).PreventThrottling(true)
					.Value_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G ? float(azrm::HourToSlider(G->HourNow)) : 0.f; })
					.OnValueChanged_Lambda([this](float V) { if (AAzrMobileGameMode* G = Alive()) G->HourNow = azrm::SliderToHour(V); }) ]
			]
			+ SHorizontalBox::Slot().AutoWidth() [ Quick(false) ]
		]
		+ SVerticalBox::Slot().AutoHeight() [ Quick(true) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 14, 0, 0) [ Weather ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, Pc() ? 14 : 0, 0, 0) [ Sky ]
		+ SVerticalBox::Slot().AutoHeight().Padding(4, 14, 0, 0)
		[
			SNew(STextBlock).Visibility(Pc() ? EVisibility::HitTestInvisible : EVisibility::Collapsed).Font(Font(18)).ColorAndOpacity(Dim).AutoWrapText(true)
				.Text(FText::FromString(TEXT("鍵盤：W A S D 飛、E Q 升降、V 換速度、Shift 再快 4 倍、1～6 固定位置；按住滑鼠拖曳轉視角，收起選單後滑鼠直接轉視角\n手把：左搖桿飛、右搖桿左右轉和升降、LT RT 抬頭低頭、View 換速度、十字鍵左右換時間、上下換天氣、Start 開關選單\\n雲海要從上面看：選了以後按 6 直接到 30,000 ft（9,144 公尺）")))
		]
	];

	// 由上到下：數字與小按鈕、中間（升降、速度靠右下）、下面的面板。中間自己伸縮，兩塊不會疊在一起
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SHorizontalBox).Visibility_Lambda([this]() { return Pc() && Hidden() ? EVisibility::Collapsed : EVisibility::SelfHitTestInvisible; })
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top)
			[
				SNew(SBorder).BorderImage(&Panel).Padding(FMargin(26, 14)).Visibility_Lambda([this]() { return Hidden() ? EVisibility::Collapsed : EVisibility::HitTestInvisible; })
				[ SNew(STextBlock).Font(Font(24)).ColorAndOpacity(Ink).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G ? G->StatusText(Narrow()) : FText::GetEmpty(); }) ]
			]
			+ SHorizontalBox::Slot().FillWidth(1) [ SNullWidget::NullWidget ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top).Padding(0, 0, 12, 0) [ Quality ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top) [ Small([this]() { return FText::FromString(Pc() ? TEXT("收起選單 Tab") : bHidden ? TEXT("顯示") : TEXT("收起")); }, [this]() { AAzrMobileGameMode* G = Alive(); if (G && G->bPc) G->SetMenu(!G->bMenu); else bHidden = !bHidden; }) ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top).Padding(12, 0, 0, 0) [ SNew(SBox).Visibility(PcOnly) [ Small([]() { return FText::FromString(TEXT("全螢幕／視窗 F11")); }, [this]() { if (AAzrMobileGameMode* G = Alive()) G->ToggleFullscreen(); }) ] ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top).Padding(12, 0, 0, 0) [ SNew(SBox).Visibility(PcOnly) [ Small([]() { return FText::FromString(TEXT("離開")); }, [this]() { if (AAzrMobileGameMode* G = Alive()) G->ExitGame(); }) ] ]
		]
		+ SVerticalBox::Slot().FillHeight(1).HAlign(HAlign_Right).VAlign(VAlign_Bottom).Padding(0, 0, 0, 18)
		[
			SNew(SHorizontalBox).Visibility_Lambda(Shown)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Bottom).Padding(0, 0, 16, 0)
			[
				SNew(SButton).ButtonStyle(&Clear).ContentPadding(FMargin(0)).IsFocusable(false).OnClicked_Lambda([this]() { if (AAzrMobileGameMode* G = Alive()) G->NextSpeed(); return FReply::Handled(); })
				[ SNew(SBorder).BorderImage(&Panel).HAlign(HAlign_Center).VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(132).HeightOverride(124).HAlign(HAlign_Center).VAlign(VAlign_Center)
					[ SNew(STextBlock).Justification(ETextJustify::Center).Font(Font(25)).ColorAndOpacity(Ink).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return FText::FromString(FString::Printf(TEXT("速度\n×%d"), G ? int32(azrw::kSpeedSteps[G->Drone.step]) : 1)); }) ] ] ]
			]
			+ SHorizontalBox::Slot().AutoWidth()
			[
				SNew(SVerticalBox).Visibility(Pc() ? EVisibility::Collapsed : EVisibility::SelfHitTestInvisible)      // 電腦用 E、Q
				+ SVerticalBox::Slot().AutoHeight() [ Hold(TEXT("升"), &AAzrMobileGameMode::bUp) ]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 16, 0, 0) [ Hold(TEXT("降"), &AAzrMobileGameMode::bDown) ]
			]
		]
		+ SVerticalBox::Slot().AutoHeight() [ Bottom.ToSharedRef() ];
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
			SNew(SBox).WidthOverride(560).HeightOverride(14).Visibility_Lambda([Failed]() { return Failed() ? EVisibility::Hidden : EVisibility::HitTestInvisible; })
			[ SNew(SProgressBar).Style(&LoadStyle).FillColorAndOpacity(FLinearColor::White).Percent_Lambda([this]() -> TOptional<float> { const AAzrMobileGameMode* G = Alive(); const float P = G ? G->PhaseProgress() : -1.f; return P < 0 ? TOptional<float>() : TOptional<float>(P); }) ]
		]
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 22, 0, 0) [ SNew(SBox).MaxDesiredWidth(600) [ SNew(STextBlock).Font(Font(24)).ColorAndOpacity(Dim).AutoWrapText(true).Justification(ETextJustify::Center).Text_Lambda([this]() { const AAzrMobileGameMode* G = Alive(); return G ? G->PhaseDetail() : FText::GetEmpty(); }) ] ]
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 44, 0, 0)
		[ SNew(SBox).Visibility_Lambda([Failed]() { return Failed() ? EVisibility::Visible : EVisibility::Hidden; }) [ Chip(TEXT("再試一次"), []() { return true; }, [this]() { if (AAzrMobileGameMode* G = Alive()) G->Retry(); }, 200) ] ]
	];
}
