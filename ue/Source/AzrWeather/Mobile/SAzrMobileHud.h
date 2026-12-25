// 手機版的介面（Slate）：左手搖桿飛、右手拖畫面看、右邊升降與速度；上面一排時間滑桿和快捷、天氣點選；讀取畫面也在這裡。
//   全部用點、拖，沒有任何打字的地方（導演 2026-12-25：「可以讓我選擇時間與天氣，時間不要用打字喔」）。
#pragma once
#include "CoreMinimal.h"
#include "Styling/SlateBrush.h"
#include "Styling/SlateTypes.h"
#include "Widgets/SCompoundWidget.h"

class AAzrMobileGameMode;

class SAzrMobileHud : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SAzrMobileHud) {}
		SLATE_ARGUMENT(AAzrMobileGameMode*, Game)
	SLATE_END_ARGS()
	void Construct(const FArguments& Args);
	void Detach() { Game = nullptr; }

private:
	AAzrMobileGameMode* Alive() const;
	bool Flying() const;
	/** 電腦版（鍵盤滑鼠）；選單收起來了沒 */
	bool Pc() const, Hidden() const;
	/** 直拿或太窄：時間和快捷分兩排、左上的數字疊三行 */
	bool Narrow() const;
	FVector2D Pixels() const;
	/** 圓角按鈕；On＝現在是不是選中 */
	TSharedRef<SWidget> Chip(const FString& Label, TFunction<bool()> On, TFunction<void()> Do, float MinW);
	TSharedRef<SWidget> MakeControls();
	TSharedRef<SWidget> MakeLoading();

	TWeakObjectPtr<AAzrMobileGameMode> Game;
	TSharedPtr<SWidget> Bottom;      // 下面那塊面板，搖桿的提示圈要畫在它上面
	bool bHidden = false;      // 收起介面（只剩一顆「顯示」）
	FSlateBrush Panel, ChipOff, ChipOn, Cover, BarBack, BarFill, Thumb;
	FButtonStyle Clear;
	FSliderStyle TimeStyle;
	FProgressBarStyle LoadStyle;
};
