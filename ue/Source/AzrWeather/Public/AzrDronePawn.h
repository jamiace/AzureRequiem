// AAzrDronePawn：空拍機（照網頁體積雲預覽器的操作；飛行邏輯在 Core/AzrDroneCore，純 C++ 測過）
//   鍵盤：W／S 前後（沿視線）、A／D 平移、E／Q 升降、滑鼠或方向鍵轉視角、V 切速度段、Shift ×4、
//         1～6 固定機位、F1 參數面板、F9 截圖、H 顯示／隱藏說明。
//   手把：左搖桿前後／平移、右搖桿升降／轉向、L2 抬頭、R2 低頭、L1／R1 平移、L3 加速、View（Back）鍵切速度段。
//   輸入用 PlayerController 直接讀按鍵狀態（IsInputKeyDown 等），不建 Enhanced Input 資產：
//   網頁 FreeCamera 本來就是每格讀按鍵狀態，這樣對照最直接、也不依賴任何 .uasset【提案】。
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Pawn.h"
#include "Core/AzrDroneCore.h"
#include "AzrDronePawn.generated.h"

class UCameraComponent;
class SAzrWeatherPanel;
class SWidget;

UCLASS(Config = Game)
class AZRWEATHER_API AAzrDronePawn : public APawn
{
	GENERATED_BODY()

public:
	AAzrDronePawn();

	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
	virtual void Tick(float DeltaSeconds) override;

	/** 瞬移（公尺，X 北、Y 東、Z 高度；方位、仰俯為度），速度歸零 */
	void Teleport(double XM, double YM, double ZM, double HeadingDeg, double PitchDeg);
	const azrw::DroneState& GetDrone() const { return Drone; }
	/** 截圖存到 Dir（空＝ScreenshotDir），檔名 BaseName.png（空＝AzrShot_日期時間）；回傳完整路徑 */
	FString RequestShot(const FString& Dir, const FString& BaseName);
	void TogglePanel();
	bool IsPanelOpen() const { return PanelHost.IsValid(); }
	/** 自動截圖時關掉玩家輸入 */
	bool bInputLocked = false;
	bool bShowHelp = true;
	/** 左上角的 FPS：讀取、淡入時不顯示，設定頁也可以關 */
	bool bShowFps = true;
	/** 空＝空拍機的說明；有內容就換成這幾行，也不顯示空拍機的速度段 */
	TArray<FString> HelpLines;
	/** HUD 顯示的短訊息（截圖路徑等）與到期時間 */
	FString StatusText;
	double StatusUntil = 0;
	/** 鏡頭左右傾斜（度，往右為正）；只有自動錄飛行用 */
	double RollDeg = 0;

	/** F9 截圖的資料夾（DefaultGame.ini [/Script/AzrWeather.AzrDronePawn] ScreenshotDir=；命令列 -AzrShotDir= 優先） */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FString ScreenshotDir;

	/** 滑鼠每單位轉幾弧度（網頁每像素 0.0023；UE 的滑鼠單位和網頁像素是否相同未實測） */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	float MouseRadPerUnit = 0.0023f;

	/** 網頁 three.js 的垂直視角（度）；UE 相機用水平視角，每格依畫面比例換算 */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	float VerticalFovDeg = 45.f;      // 16:9 時水平 73 度。原本 60（水平 92 度）最左最右放大到中央的 2.05 倍，近雲在畫面邊緣被拉扯；45 度是 1.54 倍。飛機追尾鏡頭要用同一個值【提案】

protected:      // 可操控的 F-14（AzureRequiem/Game/AzrJetPawn）沿用鏡頭、面板、截圖
	void ReadInput(azrw::DroneInput& In, bool& bBookmark, int32& BookmarkIdx);
	void SyncTransform();
	double FloorBelow() const;

	UPROPERTY(VisibleAnywhere, Category = "AzrWeather") TObjectPtr<USceneComponent> Root;
	UPROPERTY(VisibleAnywhere, Category = "AzrWeather") TObjectPtr<UCameraComponent> Camera;

	azrw::DroneState Drone;
	TSharedPtr<SAzrWeatherPanel> Panel;
	TSharedPtr<SWidget> PanelHost;
};
