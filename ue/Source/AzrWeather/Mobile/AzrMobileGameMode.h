// 手機版空拍機：遊戲模式、鏡頭、場景（天空球、島、讀取流程）。介面在 SAzrMobileHud。
//   和電腦版（AzrWeatherGameMode、AzrWeatherDirector）完全分開：手機渲染器沒有體積雲，天空、雲、海全在 M_AzrMobileSky 裡算（ue/Shaders/AzrMobile.ush）。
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
};

UCLASS(Config = Game)
class AAzrMobileGameMode : public AGameModeBase
{
	GENERATED_BODY()
public:
	AAzrMobileGameMode();
	virtual void StartPlay() override;
	virtual void Tick(float DeltaSeconds) override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

	/** 素材放在哪裡（要以 / 結尾）。命令列 -AzrMobileUrl= 可換；-AzrMobileLocal=資料夾 不連網 */
	UPROPERTY(Config) FString AssetBaseUrl = TEXT("https://acehighlander.com/azure_requiem/mobile/");

	// ---- 給介面用
	EAzrMobilePhase Phase = EAzrMobilePhase::Download;
	FText PhaseTitle() const, PhaseDetail() const, StatusText(bool bStacked) const;
	/** 0～1；算不出來＝-1（畫面顯示「進行中」，不裝假進度） */
	float PhaseProgress() const;
	void Retry();

	azrm::Stick Stick;
	double LookDX = 0, LookDY = 0;      // 這一格手指拖了多少（介面單位）
	bool bUp = false, bDown = false;
	azrw::DroneState Drone;
	void NextSpeed();
	double HourNow = 16.2;
	bool bTimeFlow = false;
	int32 WeatherIndex = azrm::kDefaultWeather;
	void SetWeather(int32 I);
	EAzrMobileQuality Quality = EAzrMobileQuality::Mid;
	void SetQuality(EAzrMobileQuality Q);

private:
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
};
