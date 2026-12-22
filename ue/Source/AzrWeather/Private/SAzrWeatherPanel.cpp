// SAzrWeatherPanel 實作
#include "SAzrWeatherPanel.h"

#include <cmath>
#include <cstdio>

#include "AzrWeatherDirector.h"
#include "Brushes/SlateColorBrush.h"
#include "Core/AzrWeatherParams.h"
#include "Styling/CoreStyle.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SComboBox.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SSlider.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SExpandableArea.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
FText U8(const char* S) { return FText::FromString(FString(UTF8_TO_TCHAR(S))); }
FText U8(const std::string& S) { return U8(S.c_str()); }
FSlateFontInfo PanelFont(int32 Size = 10) { return FCoreStyle::GetDefaultFontStyle("Regular", Size); }      // 預設字型含中日韓後備字型
const FSlateColorBrush& BackBrush()
{
	static const FSlateColorBrush B(FLinearColor(0.f, 0.f, 0.f, 0.72f));
	return B;
}
/** 依步進決定小數位數 */
std::string FormatNumber(double V, double Step)
{
	int Dec = 0;
	if (Step > 0 && Step < 1) Dec = static_cast<int>(std::ceil(-std::log10(Step) - 1e-9));
	if (Dec > 6) Dec = 6;
	char B[64];
	std::snprintf(B, sizeof B, "%.*f", Dec, V);
	return B;
}
}  // namespace

void SAzrWeatherPanel::Construct(const FArguments& InArgs)
{
	Director = InArgs._Director;
	OnClose = InArgs._OnClose;
	OnScreenshot = InArgs._OnScreenshot;
	for (const std::string& K : azrw::BuiltinPresetKeys()) BuiltinKeys.Add(MakeShared<FString>(UTF8_TO_TCHAR(K.c_str())));
	SelectedBuiltin = BuiltinKeys.Num() ? BuiltinKeys[0] : nullptr;
	CachedValue.Init(TNumericLimits<double>::Max(), azrw::kParamCount);
	CachedText.SetNum(azrw::kParamCount);

	// ---- 分類（照總表順序）
	TSharedRef<SVerticalBox> Cats = SNew(SVerticalBox);
	for (int32 C = 0; C < static_cast<int32>(azrw::ECat::Count); C++)
	{
		TSharedRef<SVerticalBox> Body = SNew(SVerticalBox);
		for (int32 I = 0; I < azrw::kParamCount; I++)
			if (static_cast<int32>(azrw::DescAt(I).cat) == C) Body->AddSlot().AutoHeight().Padding(2.f, 1.f)[MakeRow(I)];
		Cats->AddSlot().AutoHeight().Padding(0.f, 2.f)
		    [SNew(SExpandableArea)
		         .InitiallyCollapsed(C != static_cast<int32>(azrw::ECat::Time) && C != static_cast<int32>(azrw::ECat::Weather))
		         .HeaderContent()[SNew(STextBlock).Font(PanelFont(11)).Text(U8(azrw::CategoryLabel(static_cast<azrw::ECat>(C))))]
		         .BodyContent()[Body]];
	}

	auto Btn = [](const char* Label, TFunction<void()> Fn)
	{
		return SNew(SButton).OnClicked_Lambda([Fn]() { Fn(); return FReply::Handled(); })[SNew(STextBlock).Font(PanelFont()).Text(U8(Label))];
	};

	TSharedRef<SHorizontalBox> Row1 = SNew(SHorizontalBox);
	Row1->AddSlot().FillWidth(1.f).Padding(2.f)
	    [SNew(SEditableTextBox).Font(PanelFont()).Text_Lambda([this]() { return FText::FromString(PresetName); })
	         .OnTextChanged_Lambda([this](const FText& T) { PresetName = T.ToString(); })];
	Row1->AddSlot().AutoWidth().Padding(2.f)[Btn("存檔", [this]() { if (Dir()) Dir()->SavePreset(PresetName, Status); })];
	Row1->AddSlot().AutoWidth().Padding(2.f)[Btn("讀檔", [this]() { if (Dir()) Dir()->LoadPreset(PresetName, Status); })];

	TSharedRef<SHorizontalBox> Row2 = SNew(SHorizontalBox);
	Row2->AddSlot().AutoWidth().Padding(2.f)
	    [SNew(SButton)
	         .OnClicked_Lambda([this]() {
		         if (Dir()) { Dir()->ToggleAB(); Status = Dir()->GetActiveSlot() ? TEXT("目前：B 組") : TEXT("目前：A 組"); }
		         return FReply::Handled();
	         })[SNew(STextBlock).Font(PanelFont()).Text_Lambda([this]() {
		         return FText::FromString(Dir() && Dir()->GetActiveSlot() ? TEXT("A/B 切換（目前 B）") : TEXT("A/B 切換（目前 A）"));
	         })]];
	Row2->AddSlot().AutoWidth().Padding(2.f)[Btn("複製到另一組", [this]() { if (Dir()) { Dir()->CopyActiveToOther(); Status = TEXT("已複製到另一組"); } })];
	Row2->AddSlot().AutoWidth().Padding(2.f)[Btn("重設為預設", [this]() { if (Dir()) { Dir()->ResetToDefaults(); Status = TEXT("已重設為預設值"); } })];
	Row2->AddSlot().AutoWidth().Padding(2.f)[Btn("截圖 F9", [this]() { OnScreenshot.ExecuteIfBound(); })];
	Row2->AddSlot().AutoWidth().Padding(2.f)[Btn("關閉 F1", [this]() { OnClose.ExecuteIfBound(); })];

	TSharedRef<SHorizontalBox> Row3 = SNew(SHorizontalBox);
	Row3->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(2.f)[SNew(STextBlock).Font(PanelFont()).Text(U8("內建預設"))];
	Row3->AddSlot().FillWidth(1.f).Padding(2.f)
	    [SNew(SComboBox<TSharedPtr<FString>>)
	         .OptionsSource(&BuiltinKeys)
	         .InitiallySelectedItem(SelectedBuiltin)
	         .OnGenerateWidget_Lambda([](TSharedPtr<FString> Item) {
		         return SNew(STextBlock).Font(PanelFont()).Text(U8(azrw::BuiltinPresetLabel(TCHAR_TO_UTF8(**Item))));
	         })
	         .OnSelectionChanged_Lambda([this](TSharedPtr<FString> Item, ESelectInfo::Type) { SelectedBuiltin = Item; })
	             [SNew(STextBlock).Font(PanelFont()).Text_Lambda([this]() {
		             return SelectedBuiltin.IsValid() ? U8(azrw::BuiltinPresetLabel(TCHAR_TO_UTF8(**SelectedBuiltin))) : FText::GetEmpty();
	             })]];
	Row3->AddSlot().AutoWidth().Padding(2.f)[Btn("套用（平滑轉換）", [this]() {
		if (Dir() && SelectedBuiltin.IsValid()) Dir()->ApplyPresetByName(*SelectedBuiltin, false, Status);
	})];

	ChildSlot
	    [SNew(SBox).HAlign(HAlign_Right).VAlign(VAlign_Fill).Padding(FMargin(0.f, 10.f, 10.f, 10.f))
	         [SNew(SBox).WidthOverride(680.f)
	              [SNew(SBorder).BorderImage(&BackBrush()).Padding(8.f)
	                   [SNew(SVerticalBox)
	                    + SVerticalBox::Slot().AutoHeight()[SNew(STextBlock).Font(PanelFont(12)).Text(U8("雲與天氣參數（F1 關閉；拖滑桿即時生效）"))]
	                    + SVerticalBox::Slot().AutoHeight()[Row1]
	                    + SVerticalBox::Slot().AutoHeight()[Row2]
	                    + SVerticalBox::Slot().AutoHeight()[Row3]
	                    + SVerticalBox::Slot().AutoHeight().Padding(2.f, 4.f)
	                          [SNew(STextBlock).Font(PanelFont(9)).AutoWrapText(true).Text_Lambda([this]() { return FText::FromString(Status); })]
	                    // 成本警告：滑桿上限不改、也不自動降任何設定，只提醒（極端值可能讓顯示卡逾時、驅動重啟）
	                    + SVerticalBox::Slot().AutoHeight().Padding(2.f, 2.f)
	                          [SNew(STextBlock).Font(PanelFont(9)).AutoWrapText(true)
	                               .ColorAndOpacity_Lambda([this]() { return FSlateColor(Dir() && Dir()->GetCloudCostEstimate() > azrw::kCloudCostWarn ? FLinearColor(1.f, 0.35f, 0.25f) : FLinearColor(0.7f, 0.7f, 0.7f)); })
	                               .Text_Lambda([this]() { return CostText(); })]
	                    + SVerticalBox::Slot().FillHeight(1.f)[SNew(SScrollBox) + SScrollBox::Slot()[Cats]]]]]];
}

TSharedRef<SWidget> SAzrWeatherPanel::MakeRow(int32 I)
{
	const azrw::ParamDesc& D = azrw::DescAt(I);
	const azrw::P Param = static_cast<azrw::P>(I);
	FString Tip = FString(UTF8_TO_TCHAR(D.key));
	if (D.web[0]) Tip += TEXT("\n網頁版：") + FString(UTF8_TO_TCHAR(D.web));
	if (D.flags & azrw::FP) Tip += TEXT("\n預設值是【提案】");
	return SNew(SHorizontalBox).ToolTipText(FText::FromString(Tip))
	       + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
	             [SNew(SBox).WidthOverride(200.f)[SNew(STextBlock).Font(PanelFont()).Text(U8(std::string(D.label) + ((D.flags & azrw::FP) ? "＊" : "")))]]
	       + SHorizontalBox::Slot().FillWidth(1.f).VAlign(VAlign_Center).Padding(4.f, 0.f)
	             [SNew(SSlider)
	                  .MinValue(static_cast<float>(D.minV))
	                  .MaxValue(static_cast<float>(D.maxV))
	                  .StepSize(static_cast<float>(D.step))
	                  .Value_Lambda([this, I]() { return Dir() ? static_cast<float>(Dir()->Target().v[I]) : 0.f; })
	                  .OnValueChanged_Lambda([this, Param](float V) { if (Dir()) Dir()->SetParam(Param, V); })]
	       + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
	             [SNew(SBox).WidthOverride(180.f)[SNew(STextBlock).Font(PanelFont()).Text_Lambda([this, I]() { return ValueText(I); })]];
}

FText SAzrWeatherPanel::CostText() const
{
	if (!Dir()) return FText::GetEmpty();
	const double C = Dir()->GetCloudCostEstimate();
	if (C == CachedCost) return CachedCostText;
	CachedCost = C;
	FString S = FString::Printf(TEXT("雲的成本估計為預設的 %.1f 倍"), C);
	if (C > azrw::kCloudCostWarn) S += TEXT("，警告：可能讓顯示卡逾時（不會自動降低設定，請自行調低取樣倍率或追蹤距離）");
	CachedCostText = FText::FromString(S);
	return CachedCostText;
}

FText SAzrWeatherPanel::ValueText(int32 I) const
{
	if (!Dir()) return FText::GetEmpty();
	const double V = Dir()->Target().v[I];
	if (CachedValue.IsValidIndex(I) && CachedValue[I] == V) return CachedText[I];
	const FText T = FormatValue(I, V);
	if (CachedValue.IsValidIndex(I)) { CachedValue[I] = V; CachedText[I] = T; }
	return T;
}

FText SAzrWeatherPanel::FormatValue(int32 I, double V) const
{
	const azrw::ParamDesc& D = azrw::DescAt(I);
	if (D.kind == azrw::EKind::Enum)
	{
		const std::vector<const char*> L = azrw::EnumLabels(static_cast<azrw::P>(I));
		const int Idx = static_cast<int>(std::lround(V));
		return U8(Idx >= 0 && Idx < static_cast<int>(L.size()) ? L[Idx] : "?");
	}
	if (D.kind == azrw::EKind::Bool) return U8(V >= 0.5 ? "開" : "關");
	std::string S = FormatNumber(V, D.step);
	if (D.unit[0]) S += std::string(" ") + D.unit;
	if (std::string(D.unit) == "ft") S += "（" + FormatNumber(V * 0.3048, 1) + " m）";      // 導演規則：ft 後面括號附公尺
	return U8(S);
}

FReply SAzrWeatherPanel::OnKeyDown(const FGeometry& MyGeometry, const FKeyEvent& InKeyEvent)
{
	if (InKeyEvent.GetKey() == EKeys::F1) { OnClose.ExecuteIfBound(); return FReply::Handled(); }
	if (InKeyEvent.GetKey() == EKeys::F9) { OnScreenshot.ExecuteIfBound(); return FReply::Handled(); }
	return SCompoundWidget::OnKeyDown(MyGeometry, InKeyEvent);
}
