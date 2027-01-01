// AAzrJetPawn：自己操控的 F-14，在同一片固定立體雲裡自由飛，不限航線。命令列加 -AzrJet 就換成它。
//   飛行、輸入、鏡頭全部是網頁版搬過來的（Flight/、Input/），這裡只接線，不放手感數值
//   飛行模型固定每秒 60 步，畫面在前後兩步之間取中間，所以畫面張數多少手感都一樣
//   -AzrJetStart=北,東,高,方位（公尺、度）指定起點；-AzrJetHour=時刻
#pragma once

#include "AzrFeelLog.h"
#include "CoreMinimal.h"
#include "AzrAutoStick.h"
#include "AzrCombat.h"
#include "AzrGunTest.h"
#include "AzrDronePawn.h"
#include "AzrF14.h"
#include "Flight/AzrCameraCore.h"
#include "Hud/AzrHudCore.h"
#include "Game/AzrFlightAudioCore.h"
#include "Core/AzrTakeoff.h"
#include "Game/AzrLoadCore.h"
#include "Input/AzrInputCore.h"
#include "Input/AzrStickDevices.h"
#include "Ui/AzrMenuSettings.h"
#include "AzrJetPawn.generated.h"

enum class EAzrPage : uint8;

UCLASS()
class AZUREREQUIEM_API AAzrJetPawn : public AAzrDronePawn
{
	GENERATED_BODY()

public:
	AAzrJetPawn();
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
	virtual void Tick(float DeltaSeconds) override;

private:
	void Respawn(bool bRandom);
	/** 進、出打靶場（暫停選單「打靶場」，網頁版 src/game/Range.ts）。出來回到進去之前的位置和彈藥 */
	void ToggleRange();
	void ToggleBattle();
	void CrashNow();
	bool SimOnce();
	void SkipAhead();
	void FeelLog(double Real, double Dt, const azrw::plane::PlaneState& S, const azr::CameraOut& C);
	/** -AzrGunTest：把該按的鍵變成手把報告或鍵盤事件 */
	void GunTestTick(double Dt, uint8* PadReport);
	void ReadKeys(float Dt);
	/** 手把、搖桿：讀全部裝置，套到 Raw；也管設定精靈、拔掉自動暫停、左上角那幾行 */
	void ReadSticks(float Dt, bool bActive);
	/** 震動和扳機阻力，數值同網頁版 */
	void Rumble(bool bFlying);
	/** 選單（Ui/SAzrMenu，照網頁版）：標題、暫停、設定、手把測試、版權 */
	void BuildMenu();
	void ShowMenu(EAzrPage Page);
	void FreeMouse(bool bOn);
	void MenuTick(float Dt);
	/** 突破音速：同一刻做聲音、手把、鏡頭（網頁版 src/main.ts:1959） */
	void SonicBoom(double Dt);
	/** 準備畫面時全黑，好了以後畫面 2.2 秒漸亮、聲音 3 秒漸大（網頁版 src/main.ts:2144～2152）；自動測試不淡入 */
	void FadeIn(double Real);
	void AimCrash();
	void PickCrashEye();
	double DeadWait() const { return Fight == EAzrFight::Battle ? 1e9 : 5; }      // 空戰墜毀＝任務失敗：照網頁版等結尾演完（MissionOver），不在這裡重來
	void ToTitle(EAzrPage To);      // 回標題或出擊準備
	/** 照出擊準備頁選的飛這一趟 */
	void StartSortie(const FAzrSortie& S);
	void MissionOver(); FString NextMission() const; void NextStage(bool bWin);
	void CrashView(azrw::plane::V3& P, azrw::plane::V3& F, azrw::plane::V3& U);
	/** 墜毀後變黑、重飛後亮回來 */
	void FadeDead(double Dt);
	/** 超過 50 毫秒的一格寫進紀錄檔，每分鐘寫一次間隔分布，查卡頓用（網頁版 src/core/StallWatch.ts） */
	void WatchFrames(double Real);
	void SetPaused(bool b);
	void TogglePause(); void OpenSupply(const FAzrCombat::FResupply& R);
	/** 從起點起飛，配樂重頭開始（標題的 START、暫停的重新開始） */
	void Launch(bool bLoaded = false);
	/** 起飛設定檔（AzrTakeoffFile.h） */
	void UseTakeoff(const azrw::Takeoff& T);
	bool ReloadTakeoff();
	/** 任務的天氣和時刻（網頁版 MISSION_ENV）。傳回值同 ReloadTakeoff */
	bool MissionSky(); bool MissionIsland(); int32 MissionMap() const; bool DropMap(bool bStarting = false); void OpenMap(); bool bLaunchLater = false; int32 SwapWait = 0, SwapHold = 0, SwapGap = 0; bool bSwapped = false;      // SwapGap＝舊地圖收掉了，還要等幾格才載新的；bSwapped＝已經收過，接著載
	double SupplyLeft = -1;      // 補給頁：自動飛行再過幾秒自己回戰場；-1＝等玩家按
	int32 MenuSong = -1;      // 標題 7、出擊準備 6；-1＝不歸選單管
	void LiftStart();
	void ShowTakeoffNotes();
	void TakePlane();      // 換成 Settings.aircraft 那一架
	void StartLoad();
	/** 把設定套到操作、手把、鏡頭、聲音、畫面 */
	void ApplySettings();
	void SetAtmosphere(double Hour, int32 Weather, double SecPerHour, bool bAuto, bool bAutoWeather, bool bRandom);
	void ChangeWeather(int32 Type);
	void TurnClock(double Hours);
	void LoadBinds();
	void SaveBinds() const;
	/** 開場等著色器準備好才起飛；回傳 true＝還在等 */
	bool Waiting();
	/** 雲一律算 1080 條線（和錄影同樣多的點），視窗更大時由 TSR 放大到滿 */
	void FitResolution();
	/** 抬頭顯示：算出這一格要畫的線和字，交給疊在視窗上的 SAzrFlightHud */
	void DrawFlightHud(const azr::AircraftState& Now, const azr::CameraOut& C, double Dt, double Frac);
	mutable TWeakObjectPtr<class AAzrIslandActor> Island;
	double GroundAt(double NorthM, double EastM) const;
	bool HitGround(double Dt);

	UPROPERTY() TObjectPtr<AAzrF14> Jet;
	UPROPERTY() TObjectPtr<class AAzrBoom> Boom;      // 撞地、墜毀的爆炸、受損冒煙、震波
	FVector CrashAt = FVector::ZeroVector; TArray<FVector> CrashTo; double CrashMove = -1;      // 火球中間、可以退去的地方、第幾秒開始退（-1＝還在等顯示卡回答）
	FVector CrashEye = FVector::ZeroVector;      // 墜毀後鏡頭要退到的地方（北、東、上，公尺）
	TArray<FVector> ScoutAt; int32 ScoutNow = 0, ScoutWait = -1, ScoutPick = 0; double ScoutBest = -1; void ScoutBegin(); bool Scouting();      // 空戰開打前找沒有雲的高度：可以去的地方（北、東、高）、正在問第幾個、等了幾格（-1＝還沒問）、目前最好的
	int32 SkySettle = 0; void SettleSky(bool bJump, double Real = 0);      // 換位置後還要幾格，海面反射的天空才換成新地方的
	double Revive = 0; bool bBlack = false; TSharedPtr<class SImage> Curtain;      // 重飛後還要幾秒才全亮；現在蓋著黑幕
	double DeadFor = -1, SmokeAcc = 0;      // DeadFor：墜毀後過了幾秒（−1＝還在飛）
	UPROPERTY() TObjectPtr<class UAzrFlightSound> Sound;
	TSharedPtr<class SAzrJetOverlay> Overlay;      // 速度線、大過載時四周變暗
	azr::AircraftState Air;
	azr::AircraftDef BaseDef, Def;      // BaseDef：這架原本的數字；Def：套過作弊的機動、速度倍率，飛行用的
	void ApplyCheats();
	azr::FlightCommon Common;
	azr::CameraDef CamDef;
	azr::ChaseCamera Chase;
	azr::FlightInputProcessor Input;
	azr::RawFlightInput Raw;
	TUniquePtr<FAzrStickDevices> Devices;
	std::vector<azr::StickState> Sticks;
	azr::StickMapper Mapper;
	azr::StickWizard Wizard;
	azr::RumbleMix Shake;
	azrsnd::BoomWatch MachWatch;
	bool bWasCine = false;
	double Intro = -1;      // 淡入走了幾秒，−1＝還沒開始
	TArray<float> FrameMs;
	azr::StickOut Was, PadNow;
	FAzrCombat Combat; azr::CombatKeys Trigger;      // 機砲、飛彈、鎖定、標靶
	struct FAway { azr::AircraftState Air; double Hull; FVector4d Start; EAzrFight Fight; }; TOptional<FAway> Away; double DeadAcc = 0;      // Away：進打靶場之前的飛機
	azrjet::GunTest Gunner; int32 GunMode = 0; EAzrFight Fight = EAzrFight::Free; bool bAutoFly = false; FKey GunHeld;      // GunMode：1 手把、2 鍵盤
	TArray<FString> BaseHelp; bool bHelpPinned = false;
	azrjet::AutoStick Auto;      // -AzrAutoStick
	double PadLost = 0, KeyLookX = 0, KeyLookY = 0, TestAt = -1;
	bool bTestEye = FParse::Param(FCommandLine::Get(), TEXT("AzrTestEye")); TOptional<FTransform> TestEyeAt;      // 測試用的固定鏡頭
	bool bHadPad = false, bWasActive = true, bUnfocusedOk = false;
	azrw::plane::PlanePath Path;
	FVector4d Start = FVector4d(21000.0, 1000.0, 700.0, 195.0);      // 北、東、高（m）、方位【提案】。晴天那份雲前方 12 公里、左右 40 度低雲 0%，6 公里內沒有 200 m 以上的地，正面看得到島（原本的 −4064、5298 朝東有 85%，看起來像陰天）。700＝在雲底下；1,500 時晴天那份雲一開始就在雲裡（12-28 ROG 試玩）
	FAzrFeelLog Feel;
	int32 StepsRun = 0; double StepsMs = 0;      // 這一格算了幾步、花幾毫秒
	double Acc = 0, LookX = 0, LookY = 0, Hull = 1, BumpCd = 0;      // Hull 耐久 0～1、BumpCd 撞擊後幾秒內不重複扣
	azr::FlightHud Hud;
	azr::ControlInput LastInput;
	TSharedPtr<class SAzrFlightHud> HudView;
	double DragX = 0, DragY = 0;
	static constexpr double SunSpeed = 8; static constexpr double SunSpeedMin = 6; static constexpr double SunSpeedMax = 10;      // 太陽比真實世界快幾倍：導演 12-27「大約只比真實世界快6~10倍」（8 是中間值【提案】）
	int32 ClockCut = 0; double ClockRate = SunSpeed, ClockNow = -1;      // 時間流速；-AzrHoldTime＝停在起始時刻、-AzrSunSpeed=N＝6～10 倍，兩個都是拍照、量測用
	azrui::FSettings Settings; TSharedPtr<class SAzrMenu> Menu;
	azr::FlightInputProcessor TestInput;      // 手把測試頁：和飛行用同一套解析，但不影響飛機
	bool bBooted = false, bTitle = false, bAutoHour = true, bAutoWeather = false, bWizardFromMenu = false;
	double FlySeconds = 0, WeatherNext = 0, SongAt = -1, RumbleTest = -1, WallUntil = 0;      // 秒；負的＝沒有在做
	int32 SongNow = -1; double SongLevel = 1;      // 飛行中正在放第幾號、音量幾倍；−1＝標題，不跟著戰況換
	bool bPullUp = false, bHud = true;
	bool bPaused = false, bReady = false;
	azrload::Bar Load; double LoadStart = 0, LoadLast = 0, LoadWorst = 0; bool bLoadStuck = false;      // 讀取的進度
	double BoomClock = 0;
	azrw::Takeoff TakeoffDone; TArray<FString> TakeoffNotes; bool bFileStart = false, bLaunchNext = false, bMenuSky = false, bFlyNext = false;      // 上次用的內容、還沒給玩家看的話；bFileStart＝起點是檔案給的；bLaunchNext＝讀取畫面走完直接起飛；bMenuSky＝在選單調過時間、天氣，檔案再改過才照檔案
	FIntPoint LastView = FIntPoint(0, 0);
};
