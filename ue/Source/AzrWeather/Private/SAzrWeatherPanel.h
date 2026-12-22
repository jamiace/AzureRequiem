// SAzrWeatherPanel：F1 開關的參數面板（Slate）。分類可摺疊；每個參數一條滑桿＋中文標籤＋數值＋單位；
//   上方按鈕：存檔、讀檔、A/B 切換、複製到另一組、重設為預設、內建預設（下拉）。面板由總表（AzrWeatherParamTable.h）自動產生。
#pragma once

#include "CoreMinimal.h"
#include "Widgets/SCompoundWidget.h"

class AAzrWeatherDirector;

class SAzrWeatherPanel : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SAzrWeatherPanel) : _Director(nullptr) {}
	SLATE_ARGUMENT(AAzrWeatherDirector*, Director)
	SLATE_EVENT(FSimpleDelegate, OnClose)
	SLATE_EVENT(FSimpleDelegate, OnScreenshot)
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs);
	virtual FReply OnKeyDown(const FGeometry& MyGeometry, const FKeyEvent& InKeyEvent) override;
	virtual bool SupportsKeyboardFocus() const override { return true; }

private:
	TSharedRef<SWidget> MakeRow(int32 ParamIndex);
	FText ValueText(int32 ParamIndex) const;
	FText FormatValue(int32 ParamIndex, double Value) const;
	AAzrWeatherDirector* Dir() const { return Director.Get(); }

	TWeakObjectPtr<AAzrWeatherDirector> Director;
	FSimpleDelegate OnClose;
	FSimpleDelegate OnScreenshot;
	FString PresetName = TEXT("preset1");
	FString Status;
	TArray<TSharedPtr<FString>> BuiltinKeys;
	/** 每列數值文字的快取：值沒變就不重新組字串（Text_Lambda 每格都會被呼叫） */
	mutable TArray<double> CachedValue;
	mutable TArray<FText> CachedText;
	/** 雲的成本警告文字（成本估計有變才重組） */
	FText CostText() const;
	mutable double CachedCost = -1.0;
	mutable FText CachedCostText;
	TSharedPtr<FString> SelectedBuiltin;
};
