// 手機版空拍機：遊戲模式、鏡頭、場景（天空球、島、讀取流程）。介面在 SAzrMobileHud。
//   bDesktopLook＝true（預設，導演 2026-12-25「畫質不要簡化」）：和電腦版同一張地圖、同一個天氣導演、同樣的雲、光、海、島，走 Vulkan 桌面渲染器。
//     分兩段：開機地圖（MobileFly，空的）下載內容包並掛載 → 開 FlyMap（同一個遊戲模式，網址帶 AzrFull）→ 編譯著色器 → 飛行。
//   在 Windows 上（bPc）：同一套流程與選單，換成鍵盤滑鼠、手把操作；內容整包都在硬碟裡，不下載。命令列 -AzrTouch 可以在電腦上看手機的介面。
//   bDesktopLook＝false：備用的簡化版，天空、雲、海全在 M_AzrMobileSky 裡算（ue/Shaders/AzrMobile.ush）。不會自動切過去。
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "GameFramework/Pawn.h"
#include "AzrMobileCore.h"
#include "Core/AzrDroneCore.h"
#include "AzrMobileGameMode.generated.h"

class FAzrMobileLoader;
class UCameraComponent;
class UStaticMeshComponent;
class UMaterialInstanceDynamic;
class UMaterialInterface;
class UTexture;
class UTexture2D;
class UVolumeTexture;
class AAzrIslandActor;
class AAzrWeatherDirector;
class SAzrMobileHud;

/** 讀取的階段：順序就是畫面上顯示的順序 */
enum class EAzrMobilePhase : uint8 { Download, Build, Shaders, Fly, Failed };
/** 畫質：畫面解析度和雲的步數【提案】 */
enum class EAzrMobileQuality : uint8 { Low, Mid, High, Count };

UCLASS()
class AAzrMobilePawn : public APawn
{
	GENERATED_BODY()
public:
	AAzrMobilePawn();
	UPROPERTY(VisibleAnywhere, Category = "Azr") TObjectPtr<UCameraComponent> Camera;
	/** 簡化版：顏色在材質裡調好了，關掉引擎的曝光與曲線。電腦版畫面不可以呼叫 */
	void UseMaterialColours();
};

UCLASS(Config = Game)
class AAzrMobileGameMode : public AGameModeBase
{
	GENERATED_BODY()
public:
	AAzrMobileGameMode();
	virtual void InitGame(const FString& MapName, const FString& Options, FString& ErrorMessage) override;
	virtual void StartPlay() override;
	virtual void Tick(float DeltaSeconds) override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

	/** 素材放在哪裡（要以 / 結尾）。命令列 -AzrMobileUrl= 可換；-AzrMobileLocal=資料夾 不連網 */
	UPROPERTY(Config) FString AssetBaseUrl = TEXT("https://acehighlander.com/azure_requiem/mobile/");

	/** true＝和電腦版同樣的畫面；命令列 -AzrMobileSimple 改用備用的簡化版 */
	UPROPERTY(Config) bool bDesktopLook = true;
	UPROPERTY(Config) FString FlyMap = TEXT("/Game/AzrWeather/Maps/WeatherLab");

	// ---- 給介面用
	EAzrMobilePhase Phase = EAzrMobilePhase::Download;
	FText PhaseTitle() const, PhaseDetail() const, StatusText(bool bStacked) const;
	/** 0～1；算不出來＝-1（畫面顯示「進行中」，不裝假進度） */
	float PhaseProgress() const;
	void Retry();

	// ---- 電腦版：鍵盤滑鼠、手把
	bool bPc = false;
	/** 選單開著＝有滑鼠游標，按住拖曳轉視角；收起來＝滑鼠直接轉視角 */
	bool bMenu = true;
	void SetMenu(bool bOn);
	void ToggleFullscreen();
	void ExitGame();
	/** 晴天的天空樣式（天空表 AzrSkyTable.h 的編號）；第 0 個＝自動，照時刻換 */
	int32 SkyCount() const;
	FString SkyLabel(int32 I) const;
	bool SkyIsOn(int32 I) const;
	/** 選一種：時刻跳到那片天空拍照時的時刻；之後時間離開太遠就回到自動（別的時刻那組光色不對） */
	void PickSky(int32 I);
	/** 選單收起時短暫顯示的字（剛換的時間、天氣、按鍵提示）；空＝不顯示 */
	FText HintText() const;

	azrm::Stick Stick;
	double LookDX = 0, LookDY = 0;      // 這一格手指拖了多少（介面單位）
	bool bUp = false, bDown = false;
	azrw::DroneState Drone;
	double TestVFovDeg = 0;      // 只給自動走查：照拍照單的垂直視角拍；0＝平常的視角
	void NextSpeed();
	double HourNow = 16.2;
	bool bTimeFlow = false;
	int32 WeatherIndex = azrm::kDefaultWeather;
	int32 WeatherCount() const;
	FString WeatherLabel(int32 I) const;
	FString QualityLabel() const;
	void SetWeather(int32 I);
	EAzrMobileQuality Quality = EAzrMobileQuality::Mid;
	void SetQuality(EAzrMobileQuality Q);

private:
	/** 電腦版畫面：掛載下載好的內容包、開飛行的地圖 */
	void EnterFlyMap();
	/** 引擎實際開的是不是電腦版渲染器；不是就說清楚，不偷偷用比較差的畫面 */
	bool DesktopRendererOn(FString& Why) const;
	void UpdateDirector(bool bForce);
	void ReadKeys(azrw::DroneInput& In, double Dt);
	double HintUntil = 0;
	int32 SkyIndex = 0;
	double FloorBelow() const;
	bool BuildScene();
	void UpdateSky(double Dt);
	void ApplyCamera(const FVector& Loc, const FRotator& Rot);
	void StartFlying();
	/** 記住位置、時間、天氣、畫質：有些手機展開、摺起時會把程式關掉重開，10 分鐘內回來就接著飛【提案】 */
	void SaveState() const;
	void LoadState();
	FVector2D ViewSize() const;
	FDelegateHandle BackgroundHandle;

	TSharedPtr<FAzrMobileLoader> Loader;
	TSharedPtr<SAzrMobileHud> Hud;
	UPROPERTY(Transient) TObjectPtr<UStaticMeshComponent> SkyBall;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> SkyMid;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> IslandMid;
	UPROPERTY(Transient) TObjectPtr<UTexture2D> MapTex;
	UPROPERTY(Transient) TObjectPtr<UVolumeTexture> NoiseTex;
	UPROPERTY(Transient) TObjectPtr<AAzrIslandActor> Island;
	azrm::Weather From = azrm::kWeathers[azrm::kDefaultWeather], Now = From;
	double WeatherT = 1, TimeSec = 0, WindN = 0, WindE = 0, PhaseSec = 0;
	int32 PhaseFrame = 0, PsoTotal = 0, FrameNo = 0;
	FString BuildError;
	bool bFull = false;      // 已經在飛行的地圖裡（電腦版畫面）
	UPROPERTY(Transient) TObjectPtr<AAzrWeatherDirector> Director;
	double SentHour = -1, FrameMs = 0;
	int32 SentWeather = -1;
};
