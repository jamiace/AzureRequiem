// 選單：標題、暫停、設定（六個分類）、手把測試、版權。版面、字、顏色、操作全部照網頁版 src/ui/Screens.ts 與 src/styles.css
//   座標是網頁在 1920 × 1080 時每個元素實際的位置（像素），照視窗高度縮放；和網頁版有哪些不同見 ue/docs/menu.md
//   一個元件自己畫、自己管游標：Layout() 每格把這一頁排一次，畫圖時拿去畫、操作時拿它的項目清單，兩邊不會對不上
//   手把：方向鍵或左搖桿移動（找那個方向最近的一個），左右改值，× 確定，○ 返回。鍵盤方向鍵、Enter、Esc 一樣；滑鼠直接點
#pragma once
#include "CoreMinimal.h"
#include "Fonts/SlateFontInfo.h"
#include "Input/AzrInputCore.h"
#include "Input/AzrSticks.h"
#include "Ui/AzrClockField.h"
#include "Ui/AzrMenuSettings.h"
#include "Ui/AzrReplayView.h"
#include "Widgets/SLeafWidget.h"

namespace azr { namespace sim { struct Cheats; } }
enum class EAzrPage : uint8 { None, Loading, Title, Pause, Settings, PadTest, Credits, Debrief, Sortie, Supply, Cheats };

/** 選單要遊戲做的事 */
struct FAzrMenuHost
{
	TFunction<void()> Click, Start, Resume, Restart, ToTitle, Quit, Fullscreen, DebugPanel, Freeze, Elsewhere, Range, Battle, AutoFly, StickWizard, Shot, TakeoffFile, TestRumble, TestTriggers, Again, Sortie, Menu;      // Again、Sortie、Menu：戰果報告的再戰、返回編成、主選單
	TFunction<void(int32 Slot, int32 Dir)> Arm;      // 換標準飛彈（0）、特殊兵裝（1、2）
	TFunction<void(bool bFree)> Go;      // 出擊準備頁按「出擊」或「自由飛行」；選了什麼在 FSettings
	TFunction<void()> Carry;      // 換了兵裝：檢查名字
	TFunction<void(bool bWin)> Next;      // 戰果報告按「繼續」
	TFunction<void()> SupplyDone;      // 補給頁按「返回戰場」；選了什麼在 FAzrSupply
	TFunction<TArray<FString>(int32 Slot)> Choices;      // 這一格可以帶哪些；空字串＝不掛載
	azr::sim::Cheats* Cheats = nullptr; TFunction<void()> ApplyCheats;      // 作弊功能：現在的值，改了叫 ApplyCheats
	TFunction<void()> Changed;      // 設定改了：套用並存檔
	TFunction<void(double Hour, int32 Weather, double SecPerHour, bool bAuto, bool bAutoWeather, bool bRandom)> Atmosphere;
};
/** 畫面上要顯示的現況，遊戲每格填 */
struct FAzrMenuInfo
{
	double Seconds = 0, Score = 0, Hour = 12, SecPerHour = 450; int32 Weather = 0; bool bAutoHour = true, bAutoWeather = false, bChangingWeather = false, bFullscreen = false, bFrozen = false, bRange = false, bBattle = false, bAutoFly = false; FString Gpu, Version, PadProblem;
	FString Op;      // 暫停畫面的任務名稱
	FString Arms[3];      // 現在帶的標準飛彈、特殊兵裝
	double LoadPct = 0; FString Stage; bool bBoot = true;      // 讀取畫面：0～100（只有剛開遊戲那次畫）、關名、是不是剛開遊戲
	azr::ControlInput Input; double LookX = 0, LookY = 0; const std::vector<azr::StickState>* Sticks = nullptr;
};
/** 戰果報告要的數字，打完那一刻填 */
struct FAzrDebrief
{
	FString Mission, Rank = TEXT("—"); bool bWin = false, bNext = false; double Score = 0, Time = 0, MslFired = 0, MslHits = 0, GunFired = 0, GunHits = 0, Damage = 0;
	struct FWing { FString Call, Pilot; bool bAlive = true; int32 Kills = 0; }; TArray<FWing> Wing;
};
/** 第二關飛出戰場的補給頁：可以選的特殊兵裝、有幾格、現在選的（空字串＝不掛載） */
struct FAzrSupply { TArray<FString> Allowed; int32 Slots = 2; FString Sp[2]; };
/** 這一格鍵盤按了什麼；上下左右是按住 */
struct FAzrMenuKeys { bool bUp = false, bDown = false, bLeft = false, bRight = false, bOk = false, bBack = false, bAny = false, bErase = false, bList = false, bPrev = false, bNext = false, bHome = false, bEnd = false; FString Typed, Letters; };      // Typed：這一格打的數字和冒號；Letters：這一格打的英文字母；bList 以後都是剛按下那一格（Tab、PageUp、PageDown、Home、End）

class SAzrMenu : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SAzrMenu) {}
	SLATE_END_ARGS()
	void Construct(const FArguments&, azrui::FSettings* InSettings, FAzrMenuHost InHost);

	void Show(EAzrPage P);
	EAzrPage Page() const { return Now; }
	void ShowDebrief(FAzrDebrief R, TSharedPtr<const azr::sim::Recorder> Rec);
	/** 每格叫一次：會自己動的（重播），視窗沒有焦點也走 */
	void Animate(double Dt);
	/** 每格叫一次：手把、鍵盤 */
	void Input(double Dt, const FAzrMenuKeys& K);
	/** 正在等鍵盤按一個鍵（改按鍵）；按了就交給 KeyCaptured */
	bool WantsKey() const { return KeyCapture >= 0; }
	void KeyCaptured(const FString& Code);
	/** 標題畫面停在選單那一步，不從 Press Any Key 開始 */
	bool bTitleMenu = false;
	/** 在戰果報告，或從戰果報告打開的暫停選單 */
	bool bEnded = false;
	FAzrMenuInfo Info; FAzrSupply Supplies;
	void SupplyDone() { Host.SupplyDone(); }

	virtual int32 OnPaint(const FPaintArgs&, const FGeometry& G, const FSlateRect&, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle&, bool) const override;
	virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D(1920, 1080); }
	virtual FReply OnMouseMove(const FGeometry& G, const FPointerEvent& E) override;
	virtual FReply OnMouseButtonDown(const FGeometry& G, const FPointerEvent& E) override;
	virtual FReply OnMouseButtonUp(const FGeometry& G, const FPointerEvent& E) override;
	virtual FReply OnMouseWheel(const FGeometry& G, const FPointerEvent& E) override;

	/** 一個可以選的東西。座標是網頁像素，已經捲動過 */
	struct FItem { FString Id; FBox2f R; TFunction<void()> Act; TFunction<void(int32)> Side; TFunction<void(float)> Drag; bool bPrimary = false, bBody = false, bValue = false, bLeftEnd = false; };      // bValue：左右改值，按確定沒有作用；bLeftEnd：已經在最左邊，再按左是回到分類
	enum class ETab : uint8 { Gfx, Audio, Ctl, Keys, Game, Data };
	ETab Tab = ETab::Gfx; bool bKeyboardTable = false, bAtmosphere = false; float Scroll = 0; FString Focus;      // Focus 空＝還沒用手把或鍵盤選過

private:
	struct FPainter; struct FFace;
	void Layout(FPainter& P, TArray<FItem>& Items) const;
	void Loading(FPainter& P) const;
	void Title(FPainter& P, TArray<FItem>& Items) const;
	void Pause(FPainter& P, TArray<FItem>& Items) const;
	void Settings(FPainter& P, TArray<FItem>& Items) const;
	void Cheats(FPainter& P, TArray<FItem>& Items) const;
	void PadTest(FPainter& P, TArray<FItem>& Items) const;
	void Credits(FPainter& P, TArray<FItem>& Items) const;
	void Debrief(FPainter& P, TArray<FItem>& Items) const; void Rank(FPainter& P, const FString& Id, float X, float Y, float W, float H, float Alpha) const; FBox2f MapRect() const;
	/** 出擊準備（Ui/AzrSortiePage.cpp）：機體、兵裝、任務三步；bPick 時上面蓋著兵裝清單 */
	void Sortie(FPainter& P, TArray<FItem>& Items) const; void PickList(FPainter& P, TArray<FItem>& Items) const;
	void SortieMove(int32 Dx, int32 Dy); void SortieOk(); void SortieBack(); void SortieKeys(const FAzrMenuKeys& K); void SortieReset(); void SortieHover();
	void SortieStep(int32 To, int32 ToRow); void SortieChange(int32 D); void SortieTool(int32 I); void SortieGo(bool bFree); void PickOpen(int32 Slot); void PickTake(int32 I); void PickTo(int32 I);
	void Supply(FPainter& P, TArray<FItem>& Items) const; FString& Arm(int32 Slot) const;      // Arm：兵裝清單現在改的是哪一份，出擊準備改設定，補給頁改 Supplies
	struct FPickItem { FString Id, Label, Sub, Group, Desc; FBox2f R; }; TArray<FPickItem> PickItems(int32 Slot, float* Top = nullptr, float* Height = nullptr) const;
	int32 SStep = 0, SRow = 0, STool = 0, PickAt = 0; bool bPick = false, bMoreWas[3] = {true, true, true};
	FAzrReplayView Replay; FAzrDebrief Report; bool bReportOpen = false;
	/** 按鈕、開關、滑桿……：畫出來並登記成可以選的項目 */
	void Button(FPainter& P, TArray<FItem>& Items, const FString& Id, float X, float Y, float W, float H, const FString& Text, float Px, int32 Look, TFunction<void()> Act, bool bPrimary = false) const;
	void Ring(FPainter& P, const FBox2f& R, const FString& Id) const;

	TArray<FItem> Current() const;
	void Move(const TCHAR* Dir, bool bRepeat = false); bool bLanded = false;      // 這次按著左右不放時才移過來的
	void Confirm(); void Back(); void Press(const FItem& I);
	void Reveal(); void ToBody(const FItem& I);
	void Say(const FString& S, bool bErr = false) const { Status = S; bStatusErr = bErr; }
	const TCHAR* PadDir(double Dt); bool PadButton(int32 B) const; bool PadAny();
	void CapturePad(double Dt);
	FVector2f Local(const FGeometry& G, const FPointerEvent& E) const;
	float ViewW() const { return Wide; }

	azrui::FSettings* Opt = nullptr; FAzrMenuHost Host; TSharedPtr<FFace> Face;
	EAzrPage Now = EAzrPage::None, SettingsBack = EAzrPage::Title, CreditsBack = EAzrPage::Title;
	int32 TitleSel = 0; float TitleRow = 0; double Opened = 0, Revealed = -1, Armed = -1, Hold = 0; mutable float Wide = 1920, BodyH = 0;
	FString Held; bool bOkWas = true, bBackWas = true, bAnyWas = true; double LastOk = -9, LastBack = -9;
	struct FArm { bool bOk = false; double T = 0; }; TMap<FString, FArm> Arms;
	int32 PadCapture = -1, KeyCapture = -1; double CaptureT = 0; bool bBase = false; azr::StickState Base; FString BaseId;
	mutable FString Status; mutable bool bStatusErr = false;
	FString Dragging; FVector2f Mouse = FVector2f(-1, -1);
	mutable double AtHour = 12, AtSpeed = 450; mutable int32 AtWeather = 0; mutable bool bAtAuto = true, bAtRandom = false; mutable azrui::ClockField Clock; double TrackT = 0;
};
