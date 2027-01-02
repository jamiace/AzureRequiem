// AAzrWeatherDirector：持有全部天氣參數（A、B 兩組），每格套到場景裡的天空、日月、天光、霧、體積雲、後製，並寫進 MPC_AzrWeather。
//   關卡裡已經有的 Sky Atmosphere／Directional Light／Sky Light／Exponential Height Fog／Volumetric Cloud／Post Process Volume 會沿用，
//   沒有的自己生成（太陽、月亮兩盞平行光用 Actor 標籤 AzrSun／AzrMoon 認；沒有標籤時第一盞當太陽、第二盞當月亮）。
//   座標：UE +X＝北、+Y＝東、+Z＝上；海平面 Z＝0。
//   大氣（Sky Atmosphere）用「星球中心在元件位置」模式，導演每格把元件放在鏡頭正下方 (鏡頭X, 鏡頭Y, −R)：
//   星球頂端（地面 Z＝0）永遠在鏡頭正下方，飛多遠球殼都不會偏（平面世界放進 UE 球殼大氣的做法，見 README）。
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "UObject/SoftObjectPath.h"
#include "Core/AzrDuskKeys.h"
#include "Core/AzrSkyVariation.h"
#include "Core/AzrSunMoon.h"
#include "Core/AzrWeatherParams.h"
#include "AzrWeatherDirector.generated.h"

class USkyAtmosphereComponent;
class UDirectionalLightComponent;
class USkyLightComponent;
class UExponentialHeightFogComponent;
class UVolumetricCloudComponent;
class APostProcessVolume;
class AExponentialHeightFog;
class UMaterialParameterCollection;
class UMaterialInterface;
class UStaticMeshComponent;

class UTextureRenderTarget2D;
class UMaterialInstanceDynamic;

class UPointLightComponent;

UCLASS(Config = Game)
class AZRWEATHER_API AAzrWeatherDirector : public AActor
{
	GENERATED_BODY()

public:
	float VolShadowUp() const { return float(LowCloudUpM * 1e-5); }      // 加到雲影材質的 VolOn 上（AzrSeaShadow.ush 的 AzrSea_Up）
	/** 畫面裡有飛機：鏡頭附近的雲邊改看大塊雲形（AzrVol_Haze）。鏡頭附近的雲不變淡（導演 12-27） */
	bool bVolJet = false;
	/** 飛機投在雲面上的影子（AzrPlaneShade.ush）：位置（cm）、機鼻、機背、翼尖離中線多遠（m）。AAzrF14 每格擺好就寫，不等下一格 */
	void SetPlaneShade(const FVector& PosCm, const FVector& Fwd, const FVector& Up, double TipM);
	/** 核彈在這裡引爆（引擎座標，cm）：推開固定立體雲、火光照亮雲。同時最多兩顆，再多時最舊的拿掉（同網頁版） */
	void AddCloudNuke(const FVector& PosCm);
	void ClearCloudNukes();
	/** ANZU 的震盪束把雲打穿、往兩側震開（引擎座標，cm；Dir 單位長）。光束亮著的每一格都要叫一次，起點給「現在」的；停止呼叫以後洞留著，約 34 秒慢慢合回來。K＝還剩幾成亮 */
	void CloudBeam(const FVector& FromCm, const FVector& Dir, double LengthM, double K);
	void ClearCloudBeams();
	/** 爆炸、飛彈尾焰照亮附近的雲。亮著的每一格都要呼叫一次（不呼叫＝熄了）；同時很多盞時取離鏡頭最顯眼的 4 盞（同網頁版 SeaLights.ts）
	 *  Rgb＝網頁版的顏色直接除 255（網頁版沒有轉線性）× PointLight 的 intensity（一般爆炸：0xffb060、最亮 2.5e6×大小、.35 秒內照 (1−t)² 熄掉）；RangeM＝網頁版的 distance（0＝沒有上限） */
	void AddCloudLamp(const FVector& PosCm, const FLinearColor& Rgb, double RangeM = 0.0);
	/** 只照海的那一盞：火球還亮著時的光（azr.FireSea，預設開）。亮著的每一格都要呼叫；同一個地方的爆炸閃光比它亮時不換，雲不受影響 */
	void SetSeaFire(const FVector& PosCm, const FLinearColor& Rgb) { SeaFireAt = PosCm; SeaFireRgb = Rgb; }
	/** 上一格最亮的第 I 盞，給海面用：At＝世界座標（公尺）＋照多遠（0＝不限），Rgb＝強度（nits × m²，已乘 uSeaPLGain）。沒有就全 0 */
	void SeaLamp(int32 I, FLinearColor& At, FLinearColor& Rgb) const
	{
		At = Rgb = FLinearColor(0, 0, 0, 0);
		if (BlastRgb.R > 0.f && I == 0) { At = BlastAt; Rgb = BlastRgb; return; }      // 核爆排第一盞：At.A＝-1 叫海用核爆那條式子
		if (BlastRgb.R > 0.f) I--;
		if (I >= 0 && I < SeaN) { At = SeaAt[I]; Rgb = SeaRgb[I]; }
	}
	/** 從鏡頭（m）看過去，後面那一點被蕈狀雲擋住幾成：爆炸、煙是最後才畫的半透明，不問這個就會畫在蕈狀雲前面 */
	double NukeCover(const FVector& CamM, const FVector& AtM) const;
	/** 島的高度圖（北、東中心和邊長在 Box，m）：核爆的光在海上投山影用。沒有就 false */
	bool IsleHeightMap(UTexture2D*& Tex, FLinearColor& Box) const { Tex = IcHeight; Box = FLinearColor(float(IcBox.X), float(IcBox.Y), float(IcBox.Z), 1.f); return IcHeight != nullptr; }
	bool HasNuke() const { return CloudNukes.Num() > 0; }
	void WarmCloudDisturb() { bWarmDisturb = true; }      // 等開場時每格呼叫：先用「雲被核爆推開」那一版著色器畫（推開的量是 0，畫面不變），第一次用到才不會卡
	/** 島的影子裡補多少天空光（0～1）：太陽或月亮越平、越直，補得越少，影子越黑 */
	double IsleShadowFill() const;
	double SunElevationDeg() const { return SunState.elevationDeg; }
	/** 核爆的光蓋住整個場景多少（0＝沒有核爆，一切照舊；1＝全是核爆的光） */
	/** 核爆時海的太陽高度走 17:45 那一套幾成（0＝照舊） */
	double NukeSea() const;
	double NukeLook() const { return 1.0 - double(NukeDimWas.A); }
	/** 現在的曝光下，畫面剛好白的亮度（nits）：2^(EV100 − 曝光補償)。特效的點光源用它把網頁的光強換過來 */
	double DisplayWhite() const;
	AAzrWeatherDirector();

	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

	/** 關卡裡的導演；沒有就回傳 nullptr */
	static AAzrWeatherDirector* Find(const UWorld* World);
	/** 找不到就生成一個 */
	static AAzrWeatherDirector* FindOrSpawn(UWorld* World);

	// ---- 參數
	/** 目前這一組（A 或 B）的目標值：面板改的就是它 */
	const azrw::Params& Target() const { return Slots[ActiveSlot]; }
	/** 這一格實際套到畫面上的值（天氣轉換中是內插後的值） */
	const azrw::Params& Applied() const { return AppliedParams; }
	/** 現在畫面用的是哪一套天空（AzrSkyTable.h 的編號、名稱）。只讀，不影響畫面。0＝沒有套天空表。換天空途中回傳正要離開或剛接手的那一套，CurrentSkyMoving() 是 true */
	int32 CurrentSkyId() const { return SkyVar.Current() ? SkyVar.Current()->id : 0; }
	FString CurrentSkyName() const;
	/** 太陽的雲影多濃（0～1）。海面材質也讀這個 */
	float SunCloudShadowK() const { return CloudShadowK; }
	/** 雲影圖現在是不是朝月亮畫的（太陽照不到海面、月亮照得到） */
	bool CloudShadowFromMoon() const;
	/** 海面用：xyz＝指向月亮（X 北、Y 東、Z 上），w＝現在的雲影是不是月亮的 */
	FLinearColor MoonShadowDir() const;
	/** 月光雲影的濃度：和太陽同一個設定，仰角低時由 AzrSun_Vol 收掉 */
	float MoonCloudShadowK() const;
	bool CurrentSkyMoving() const { return SkyVar.Moving(); }
	/** 改一個參數。改 WeatherType 時會套該天氣的預設並開始平滑轉換（WeatherTransitionSec 秒） */
	void SetParam(azrw::P Param, double Value);
	/** 換天氣：bInstant＝true 直接跳過去 */
	void SetWeatherType(int32 Type, bool bInstant = false);
	/** 整組換掉（讀檔、內建預設）；bInstant＝false 時天氣欄位平滑轉換 */
	void SetAllParams(const azrw::Params& NewParams, bool bInstant);
	/** 內建預設鍵（clear、cloudy、mood_towering…）或存檔名稱（Saved/AzrWeatherPresets/、ue/Config/WeatherPresets/） */
	bool ApplyPresetByName(const FString& Name, bool bInstant, FString& OutMessage);
	bool SavePreset(const FString& Name, FString& OutMessage) const;
	bool LoadPreset(const FString& Name, FString& OutMessage);
	TArray<FString> ListSavedPresets() const;
	static FString SavedPresetDir();
	static FString SanitizePresetName(const FString& Name);
	/** 全部回到預設值（立即） */
	void ResetToDefaults();
	/** A／B 切換（立即）；時間與地點兩組共用【提案】，切換時只比較畫面設定 */
	void ToggleAB();
	/** 會變的天空：讀命令列 -AzrSky=auto|off|編號|代號、-AzrSkySeed=；沒寫時照 azrw::kSkyAutoInGame。bShots＝自動截圖，一律不動 */
	void InitSkyVariation(bool bShots);
	/** 目前這一組複製到另一組 */
	void CopyActiveToOther();
	int32 GetActiveSlot() const { return ActiveSlot; }

	// ---- 時鐘
	/** 雲的演變時鐘與風的位移：自動截圖時固定（bFreeze＝true），回到 false 才繼續走 */
	void SetCloudClock(double TimeSec, bool bFreeze);
	/** 遊戲暫停：時刻、天氣、雲飄、海浪都停在原地，畫面照畫。和上面拍圖用的凍住不同，不會把天空輪換、傍晚光色關掉 */
	void SetWorldPaused(bool b) { bWorldPaused = b; }
	bool IsWorldPaused() const { return bWorldPaused; }

	// ---- 這次起飛的天空（一整份雲：雲形、濃淡、天空光、32 份陽光、上層雲分布）。只在起飛前選，飛行途中不換
	/** 0＝/Game/AzrWeather/Textures/CloudsReal，N＝/Game/AzrWeather/Skies/N（ue/Scripts/build_sky_set.py 建）。那一份缺檔就不換、回傳 false */
	bool ChooseSky(int32 N);
	/** 第 4 份＝導演 12-31 選的日落（日落09）：不是立體雲海，用 AzrCloudKit.usf 那片雲和認可圖當時的光。17:20～18:15 起飛用 */
	static constexpr int32 kKitSky = 4;      // 日落09（17:50）
	static constexpr int32 kKitSky8 = 5;      // 日落08（17:58）：素材跟 4 同一份，只差參數。兩個不可寫在同一行宣告，Windows 編不過（C2487）
	static constexpr bool IsKit(int32 N) { return N == kKitSky || N == kKitSky8; }
	bool KitSky() const { return IsKit(SkySet); }
	static bool HasSky(int32 N);
	/** 目前有的天空裡隨機一種 */
	static int32 RandomSky();
	int32 CurrentSky() const { return SkySet; }
	/** 頭上的灰雲（雷雨那份天空）讓飛機還收到幾成直射陽光；沒有灰雲＝1 */
	float SunUnderGreyLid() const { return GreySunNow; }
	/** 飛機自己的直射陽光還要再乘幾成（SunUnderGreyLid 已經乘在燈上了）：雲底下頭上一樣是整片厚雲，沒收的話機翼一轉向太陽就刺白 */
	float PlaneSunUnderGreyLid() const { return GreyPlaneNow; }
	/** 鏡頭在雲海和灰雲之間幾成（1,300～1,900 m 漸入、9,754～10,054 m 漸出）；沒有灰雲＝0。這裡飛機四周都是亮的雲，收到的散射光比雲底下多 */
	float BetweenGreyLid() const { return GreyBetween; }
	/** 鏡頭在頭上那片灰雲的上面幾成（9,754～10,054 m 漸入）；沒有灰雲＝0。那裡頭上是晴天，機身不該再用下雨天的光 */
	float AboveGreyLid() const { return GreyAbove; }
	/** 最後調色把畫面的飽和度收成幾成（雷雨 .5） */
	float ScreenSaturation() const;
	/** 錄影、拍照開始時叫一次：記錄檔寫出第幾份天空、雲圖檔案多大、陽光幾份。雲或陽光拿錯就傳回 false（呼叫的人不准錄），記錄檔寫要裝哪一包。故意要拍就加 -AzrAnySky。只有測試、錄影會叫，正常遊玩不會 */
	bool RecordingSkyOk() const;
	/** 每換一次加一：海面這種自己拿著材質的演員靠它知道要重接 */
	int32 CurrentSkySerial() const { return SkySerial; }
	/** 把這份天空的貼圖接到材質上（參數名稱＝AzrVolS、AzrVolV、AzrVolG0、AzrVolG1、AzrVolHi、AzrVolSun；材質沒有的就略過） */
	void BindSky(UMaterialInstanceDynamic* Mid) const;
	class UTexture* SkyTexture(const TCHAR* Name) const;
	class UTexture* LoadHi2();
	void RebindHi2(bool bWant);
	void EnsureSkyMat();
	void BindSunRing();
	/** 風把雲吹走的累積距離（m；X＝北、Y＝東），錄飛行時記進 csv 給逐格檢查用 */
	/** 把雲影圖交給用到它的材質（海面、太陽的 Light Function） */
	void ApplyCloudShadowMap(UMaterialInstanceDynamic* Mid) const;
	/** 把島的影子圖交給用到它的材質（AzrIslandShadowMap.cpp）。bForSun＝乘在太陽光上的，月亮當班時是 false */
	void ApplyIsleShadow(UMaterialInstanceDynamic* Mid, bool bForSun) const;
	/** 同上，給島自己的補光用：現在當班的那一張（太陽或月亮） */
	void ApplyIsleShadowNow(UMaterialInstanceDynamic* Mid) const;
	/** 影子圖可以用了：島和樹不必再投引擎的影子 */
	bool IsleShadowReplacesCasters() const;
	/** 這一關的影子只有飛機、船在用嗎（第三關的樓、第二關的 ANZU 還要靠引擎整套的影子） */
	void SetPlaneOwnShadowOk(bool bOk) { bPlaneOwnOk = bOk; }
	/** 從一點往幾點看，隔著低雲各看得到多遠（北、東、高，m）；過幾格才有答案（AzrCloudAsk） */
	void AskCloud(const FVector& From, TConstArrayView<FVector> To) const;
	static bool CloudAnswer(TArray<float>& SeeM);
	FVector2D GetCloudWindOffsetM() const { return FVector2D(WindOffsetXM, WindOffsetYM); }
	/** 雲每個取樣點各自算大氣透射（預設開；自動截圖的對照實驗才會關） */
	void SetCloudPerSampleTransmittance(bool bOn);
	bool IsTransitioning() const { return Blender.Active(); }
	float GetTransitionProgress() const { return static_cast<float>(Blender.Progress()); }

	const azrw::SunState& GetSun() const { return SunState; }
	/** SkyAtmosphere 的星球半徑（km；沒有大氣元件時 6,360） */
	double GetPlanetRadiusKm() const;
	/** 雲的 GPU 成本估計（相對預設值；見 azrw::CloudCostEstimate） */
	double GetCloudCostEstimate() const { return azrw::CloudCostEstimate(AppliedParams); }
	const azrw::MoonState& GetMoon() const { return MoonState; }

	/** MPC 資產路徑（DefaultGame.ini [/Script/AzrWeather.AzrWeatherDirector] WeatherMPCPath=） */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FSoftObjectPath WeatherMPCPath;

	/** 體積雲材質（空＝不換，用關卡裡 Volumetric Cloud 的材質）；DefaultGame.ini CloudMaterialPath= */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FSoftObjectPath CloudMaterialPath;

	/** 寫實雲的材質與造形參數（CloudLook 1；ue/Scripts/build_real_cloud.py 建） */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FSoftObjectPath RealCloudMaterialPath;
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FSoftObjectPath RealArtMPCPath;

	/** 網頁色調映射的後製材質（PostWebTonemap 開時加進後製的 Blendables）；DefaultGame.ini WebTonemapMaterialPath= */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FSoftObjectPath WebTonemapMaterialPath;

	/** takram 薄霧的後製材質（SkyHazeMode 1 時加進後製的 Blendables）；DefaultGame.ini WebHazeMaterialPath= */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FSoftObjectPath WebHazeMaterialPath;

	/** 網頁夜空球的材質（第七輪，SkyNightDome 開、夜晚程度 > 0 時顯示）；DefaultGame.ini NightSkyMaterialPath= */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FSoftObjectPath NightSkyMaterialPath;

	/** 第八輪：月光雲影的 Light Function 材質（MoonCloudShadow 開、網頁月光有雲影時掛在月光上）；DefaultGame.ini MoonCloudShadowMaterialPath= */
	UPROPERTY(EditAnywhere, Config, Category = "AzrWeather")
	FSoftObjectPath MoonCloudShadowMaterialPath;

private:
	/** 第七輪：網頁夜空球（跟著鏡頭、Is Sky 材質）。夜晚程度 ≤ 1e-3 或 SkyNightDome 關時隱藏 */
	void UpdateNightDome();
	/** 遠景圖（CloudRealKitPano，ue/Shaders/AzrFarPano.ush）：約 12 km 以外的雲沿方位、仰角算成一圈圖，每格只算一小條，貼在夜空球上 */
	void UpdateFarPano();
	void ResetFarPano();
	struct FAzrFarRound
	{
		FVector Cam = FVector::ZeroVector;            // 在哪裡算的（m，北、東、高）
		FVector2D Wind = FVector2D::ZeroVector;       // 開始算的時候，風已經把雲吹走多少（m，北、東）
		double SunEl = 0.0;
		TArray<uint8> Done;                           // 清楚的一圈，哪幾條算好了
		int32 Low = 0;                                // 低解析度的一圈算好幾條
		bool bStarted = false, bQuick = false;        // bQuick＝只算低解析度的就換上
	};
	void BeginFarRound(int32 Round, const FVector& CamM, bool bQuick);
	void DrawFarRect(int32 Round, const FVector2D& Pos, const FVector2D& Size, const FVector2D& Uv, const FVector2D& UvSize);
	FVector FarRef(int32 Round) const;
	/** 寫實外觀：鏡頭前的雨（M_AzrRainLens）加進／移出後製 */
	void SetRainLens(bool bOn);
	bool bRainLens = false;
	/** 第八輪：月光雲影（Light Function）。MoonCloudShadowK > 0 才掛材質，其他時候拿掉（白天、沒有月光時和第七輪相同） */
	void UpdateMoonCloudShadow(double ShadowK);
	/** 太陽的雲影落在島、樹、飛機：固定立體雲開著時掛 M_AzrSunCloudShadow（和海面同一套算法），並把引擎那張跟著鏡頭跳的雲影圖關到 0 */
	void UpdateSunCloudShadow();
	/** 雲影圖：每格畫一小塊，海面和島每點查一次，不必各自往太陽走（AzrCloudShadowMap.cpp、AzrSeaShadow.ush） */
	void UpdateCloudShadowMap();
	void BeginShadowMapRound(int32 Round);
	/** 島的影子圖：背景算、分很多格傳（azr.IsleShadowMap）；沒照到地面的燈不畫影子（azr.NightShadowSkip） */
	void UpdateIsleShadow(double Dt);
	void EndIsleShadow();
	TSharedPtr<struct FAzrIsleShadowState> IsleSh;
	UPROPERTY(Transient) TArray<TObjectPtr<class UTexture2D>> IsleShTex;
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> IsleMoonMat;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> IsleMoonMid;
	int32 IsleShSerial = 0, IcSerial = 0;      // 影子圖、雲影圖是照第幾次建的島算的（AAzrIslandActor::GetSerial）
	bool bIsleShTried = false, bIsleMoonTried = false, bIsleMoonOn = false;
	/** 引擎的影子圖只管鏡頭附近（azr.SunShadowNear）；原本的圈數記著，關掉時還原 */
	void UpdateSunShadowNear(bool bOn);
	int32 ShadowLevelWas = -1;
	/** 影子只剩飛機、船在用的關：關掉整套虛擬影子圖，改成一架一張小的（azr.PlaneOwnShadow）；關掉時還原 */
	void UpdatePlaneOwnShadow();
	bool bPlaneOwnOk = false, bPlaneOwn = false; int32 VirtualWas = 0; float OwnWas[5] = {}; float SunReachWas = 0.f, MoonReachWas = 0.f;
	/** 山坡雲影圖：高過雲底的山坡，雲影畫成固定在島上的圖（azr.IsleCloudMap，AzrIsleCloudMap.cpp） */
	void UpdateIsleCloudMap();
	float IcOwe = 0.f;      // 山坡雲影圖欠幾塊（azr.SmallDrawPace）
	UPROPERTY(Transient) TArray<TObjectPtr<UTextureRenderTarget2D>> IcRT;            // 三張輪流
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> IcMid;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> BlastShadeMid;      // 核爆點光的山影
	bool bBlastShadeTried = false;
	UPROPERTY(Transient) TObjectPtr<class UTexture2D> IcHeight;
	struct FIcIsle { FVector Box = FVector::ZeroVector; TArray<float> H; };      // 每座高過雲底的島：範圍和 1024² 的高度；圖只有一份，放離鏡頭最近（有核爆時離爆心最近）的那座
	TArray<FIcIsle> IcIsles;
	int32 IcAt = -1;
	void PickIsleCloud();
	FVector IcBox = FVector::ZeroVector;                                              // 中心北、中心東、一邊長（m）
	bool bIcTried = false;
	int32 IcPrev = 0, IcCur = 0, IcBuild = 0, IcHave = 0, IcTile = 0;
	float IcValid = 0.f;
	UPROPERTY(Transient) TArray<TObjectPtr<UTextureRenderTarget2D>> ShRT;            // 三張輪流：上一張、這一張、正在畫的
	UPROPERTY(Transient) TArray<TObjectPtr<UMaterialInstanceDynamic>> ShMid;         // 三張 × 三圈
	UPROPERTY(Transient) TArray<TObjectPtr<class UTexture>> ShVol;                    // 雲形、濃淡：完整載入才開始畫圖
	bool bShVolReady = false;
	bool bShTried = false;
	int32 ShPrev = 0, ShCur = 0, ShBuild = 0, ShHave = 0, ShTile = 0;              // ShHave＝有幾張能用
	float ShOwe = 0.f;                                                                // 照秒數畫時欠了幾塊（azr.CloudShadowSec）
	int32 ShCatch = 0;                                                                // 按住改時間：還要快畫幾張才追得上太陽
	double ShSlow = 1.0;                                                              // 照秒數畫時一張要多幾倍格數
	int32 ShTurn[3] = {};                                                             // 每張圖轉幾度、順光方向幾格（0＝不轉）
	FVector2D ShCenter[3] = {};                                                       // 每張的中心（m，東、北，已扣掉風）
	double ShLastEl = 1e9, ShLastAz = 0.0, ShElRate = 0.0, ShAzRate = 0.0;           // 太陽每格走幾度
	FVector2D ShLastPos = FVector2D::ZeroVector;
	float ShValid = 0.f;                                                              // 圖能用幾成：剛畫好時慢慢換上
	/** 網頁的雲影濃度、霧的入射光（跟著太陽高度變）：值有變才寫進元件 */
	void ApplySunDependent(bool bForce);
	void FindOrCreateSceneActors();
	void UpdateSunMoon();
	void ApplyToScene(bool bForce);
	void PushMPC();
	/** 大氣的星球中心放在鏡頭正下方 R 處（星球頂端＝鏡頭正下方的海平面） */
	void UpdatePlanetUnderCamera();
	bool Changed(std::initializer_list<azrw::P> List) const;

	UPROPERTY(Transient) TObjectPtr<USkyAtmosphereComponent> SkyComp;
	UPROPERTY(Transient) TObjectPtr<UDirectionalLightComponent> SunLight;
	UPROPERTY(Transient) TObjectPtr<UDirectionalLightComponent> MoonLight;
	UPROPERTY(Transient) TObjectPtr<UDirectionalLightComponent> MoonGroundLight;      // 夜裡只照地面的月光（AzrTrueSun.h 的 moonGroundLux）
	UPROPERTY(Transient) TObjectPtr<USkyLightComponent> SkyLightComp;
	UPROPERTY(Transient) TObjectPtr<UExponentialHeightFogComponent> FogComp;
	UPROPERTY(Transient) TObjectPtr<AExponentialHeightFog> FogActor;
	UPROPERTY(Transient) TObjectPtr<UVolumetricCloudComponent> CloudComp;
	UPROPERTY(Transient) TObjectPtr<APostProcessVolume> PostVolume;
	UPROPERTY(Transient) TObjectPtr<UMaterialParameterCollection> MPC;
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> WebTonemapMat;
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> WebHazeMat;
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> RainLensMat;
	UPROPERTY(Transient) TObjectPtr<UStaticMeshComponent> NightDome;
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> MoonShadowMat;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> SunShadowMid;
	UPROPERTY(Transient) TArray<TObjectPtr<UTextureRenderTarget2D>> FarRT;             // 3 輪 × 3 張（日光散射、自發光、透過率與距離）
	UPROPERTY(Transient) TArray<TObjectPtr<UMaterialInstanceDynamic>> FarMid;          // 同上，各一個材質實例（同一格連畫三張，不能共用一個實例改參數）
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> NightDomeMid;
	bool bFarTried = false, bFarReady = false;      // bFarReady＝至少低解析度的一圈算好了，體積雲可以只算近處
	bool bFarPending = false, bFarHurry = false;    // 時間、天空剛跳過，要重算一輪；bFarHurry＝這一輪趕著要，每格算兩倍
	double FarStaleSec = 0.0;                       // 跳過之後還沒換上新圖，過了幾秒
	FAzrFarRound FarRounds[3];
	FVector FarLastCam = FVector::ZeroVector;       // 上一格鏡頭對著雲的位置（扣掉風）
	int32 FarPrev = 0, FarFront = 1, FarBack = 2;
	double FarFade = 1.0, FarLastSunEl = 1e9, FarLastYaw = 0.0, FarYawRate = 0.0;
	uint32 FarKey = 0;

	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> WebCloudMat;
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> RealCloudMat;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> SkyMat;      // 這次起飛選的不是第 0 種天空時，VolSunMat 換上那一份雲的實例
	int32 SkySet = 0, SkySerial = 0, SkyFreeIn = 0, SkyCopies = 0; uint32 SkyFreed = 0;      // SkyFreed 第 N 位＝第 N 份的原檔已經從顯示卡拿掉，再用要重新載一份
	UPROPERTY(Transient) TArray<TObjectPtr<UTexture>> SkyNow;      // 現在這份天空的六張雲圖；空的＝還沒換過，用材質原本接的第 0 份
	UPROPERTY(Transient) TArray<TObjectPtr<UTexture>> SkyOld; TArray<int32> SkyOldN;      // 換下來、等著從顯示卡拿掉的，和各是第幾份
	bool LoadSky(int32 N, TArray<TObjectPtr<UTexture>>& Out); void FreeOldSky(); bool DropSky(const TArray<TObjectPtr<UTexture>>& Tex, const TArray<int32>& Set);
	bool bWorldPaused = false;
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> VolSunMat;      // 固定立體雲接真的太陽光（azr.CloudVol 1 且 azr.TrueSun 1；ue/Scripts/build_cloud_vol_sun.py）
	UPROPERTY(Transient) TObjectPtr<UMaterialParameterCollection> SunMPC;      // 六個方向的天空亮度
	UPROPERTY(Transient) TObjectPtr<UTexture> Hi2Tex;      // T_AzrVolHi2：azr.CloudHigh 2、3 時才載（azr.Hi2Lazy）
	bool bHi2Was = false;
	TSharedPtr<class FAzrSunRingFeeder> SunRingFeed;      // 雲的陽光 8 份的環（azr.SunRing）
	bool bSunRingOn = false;      // 這一格雲讀環（不是整張）
	FLinearColor SunRingHeld = FLinearColor::Black;      // 環裡要的兩份還沒進來時照用的上一格 SunVol
	UPROPERTY(Transient) TArray<TObjectPtr<UTexture>> KitTex;      // 認可的那片日落雲：分布圖、大雜訊、細雜訊（azr.CloudKit）
	UPROPERTY(Transient) TArray<TObjectPtr<UTexture>> CloudPassTex;      // 自己的雲繪製步驟（azr.CloudPass）要讀的六張貼圖：S、V、G0、G1、雜訊、上層雲
	UPROPERTY(Transient) TObjectPtr<UTexture> CloudPassSun;
	UPROPERTY(Transient) TObjectPtr<UTexture> GreyLidTex;      // 雷雨那份天空頭上的灰雲：厚薄圖，換進那份天空才載，離開就放掉
	FVector4f GreyLid = FVector4f(0.f, 0.f, 0.f, 0.f); float GreyPassed = 1.f, GreySunNow = 1.f, GreyPlaneNow = 1.f, GreyBetween = 0.f, GreyAbove = 0.f; bool bGreyLidTried = false;
	UPROPERTY(Transient) TArray<TObjectPtr<UTextureRenderTarget2D>> CloudFxRT;      // 半透明特效讀的雲（AzrCloudFx.ush）：顏色和透過率、距離
	UPROPERTY(Transient) TObjectPtr<UTextureRenderTarget2D> CloudHideRT;      // 雲完全擋住海的地方（海的材質讀，AzrCloudPass.cpp 填）
	bool bCloudFxTried = false, bCloudFxOn = false;
	bool bCloudPassSunTried = false, bCloudPassSunCounted = false;
	bool PushKit(struct FAzrCloudPassInput& In);
	void PushCloudPass();
	// 核彈推開雲（AzrCloudNuke.cpp）
	struct FCloudNuke { double East, North, Alt, Age; };      // 世界座標（m）。洞和蕈狀雲都固定在爆心，雲從旁邊飄過去（同網頁版 cloudBlast.ts 的 worldXZ）
	TArray<FCloudNuke, TInlineAllocator<3>> CloudNukes;      // [0]＝最新的
	int32 LowUpOf = -1;      // LowCloudUpM 是替哪一次換天空讀的（SkySerial）
	double LowCloudUpM = 0.0;      // 這份天空的低雲整片移高了幾公尺，要跟 FAzrCloudInputs::LookUp 同一個數字；推雲的高度跟著移（NukeHole 的 up）
	FVector4f DisA[2], DisB[2], DisFireAt, DisFire;
	float BlastDust = 0.f;      // 核爆時空氣裡的塵土把火光散到整片天空多少
	FVector2f BlastEn = FVector2f(0.f, 0.f);      // 火光裡閃光、火球各多少（引擎那盞燈用）
	float DisturbSec = 2.f;      // 有核彈時：雲影、立體陽光、天空拍攝幾秒更新完一輪（洞擴大得快時短一點）
	float SkyFastSec = 0.f;      // 引爆後頭 4 秒：海的倒影裡的雲幾秒更新完一輪（azr.Nuke.SkySec），其他時候 0
	bool bDisturb = false, bDisturbFast = false, bDisturbSent = true, bWarmDisturb = false, bWarmNuke = false;
	/** 讀取時每 8 格輪流：這 8 格把傍晚的調色和夜裡的兩盞月光也用上（月光暗到看不出來）。白天起飛飛到入夜才第一次用到，不先畫就會臨時編 */
	bool WarmNight() const { return bWarmNuke && GFrameCounter / 8 % 2; }
	float NukeHoldWas = -1.f;
	struct FCloudLamp { FVector Pos; FLinearColor Rgb; double Range; };
	TArray<FCloudLamp> CloudLamps;      // 這一格亮著的，算完就清空
	FVector4f LampAt[4], Lamp[4];
	FLinearColor SeaAt[4], SeaRgb[4];
	FLinearColor BlastAt = FLinearColor(0, 0, 0, -1), BlastRgb = FLinearColor(0, 0, 0, 0);      // 核爆的火光（引擎座標 m、nits），照海和天空
	UPROPERTY(Transient) TObjectPtr<UPointLightComponent> BlastPoint;      // 照飛機、島、船（網頁版 WorldView.ts 的 blastPoint）
	void UpdateBlastLight(double Lit);
	int32 LampN = 0, SeaN = 0;
	FVector SeaFireAt = FVector::ZeroVector; FLinearColor SeaFireRgb = FLinearColor(0, 0, 0, 0);
	void UpdateCloudLamps();
	void UpdateCloudDisturb(double Dt);
public:
	/** 正在射的震盪束：起點（世界座標，公分）、方向、多長（公分）、多亮（射出後穩下來＝1）。沒有在射＝傳回 0。機身的光照用（AzrPlaneLight.usf） */
	double BeamNow(FVector& AtCm, FVector3f& Dir, float& LenCm) const;
private:
	static double BeamThin(double K) { const double Past = 8.0 * (1.0 - K); return (.05 + .95 * FMath::Pow(1 - FMath::Clamp(Past / 1.15, 0.0, 1.0), 2.2)) * (1 - FMath::SmoothStep(.9, 1.9, Past)); }      // 跟著看得到的光束變粗變細、一起熄掉（AzrShock.ush 的 AzrSk_Thin、AzrSk_Gone）
	struct FCloudBeam { FVector P0, P1, P, Dir; int32 Slot = 0; double Len = 0, Age = 0, Held = 0, K = 0; int32 Miss = 0; bool bLive = true; };      // 雲的座標（東、北、高，m）
	TArray<FCloudBeam, TInlineAllocator<2>> CloudBeams;      // [0]＝最新的
	int32 BeamN = 0; bool bBeamFast = false; static constexpr int32 kBeams = 12;      // 同 AZRB_MAX
	FVector4f BeamA[kBeams], BeamB[kBeams], BeamC[kBeams], BeamD[kBeams], BeamE[kBeams];
	void UpdateCloudBeams(double Dt);
	void PushNukeShow();
	void UpdateCloudFlow(double Dt);
	double FlowT = 0;      // 雲隨時間變形過了幾秒
	double FlowSent = 0.0;      // 材質（雲影）現在拿到的那個秒數
	bool bFlowJump = false;
	bool bNukeShown = false;
	/** 真的太陽光（Core/AzrTrueSun.h）：太陽、月亮、大氣、曝光一整組，只由太陽、月亮在哪決定。開著時舊的日落染色、夜空球、曝光各段都不跑 */
	bool TrueSun() const;
	void KitLook(azrw::Params& A) const;
	void KitOn(bool bOn);
	int32 KitCVar[3] = {-1, -1, -1};      // 進這片天空以前的開關
	static bool OldCloudWanted();
	void LoadOldClouds();
	bool bOldClouds = false;      // 舊的雲載進來了（只有對照用）
	void ApplyTrueSun(bool bFirst);
	float FireWhite() const;      // 夜裡曝光開多大，雲裡的火光就縮多小；日落以上＝1
	FLinearColor NukeDimNow() const;      // 核爆時太陽、天空光每個顏色剩幾成；A＝還剩幾成是原本的時刻
	FLinearColor NukeMoonNow() const;      // 核爆時月光的紅、綠、藍剩幾成
	FLinearColor NukeMoonWas = FLinearColor::White;
	FLinearColor NukeDimWas = FLinearColor::White;
	void EndTrueSun();
	bool bTrueSunWas = false, bOldGrey = false;      // bOldGrey＝這一格用的是照原樣搬回來的舊陰雨天（第 3 份起）
	double OldSunLux() const;
	float LastSunSurf = -1.f, LastMoonSurf = -1.f, TrueSunOnSea = 1.f;
	int32 LastSunByHeight = -1;
	float LastMoonSpec = -1.f;
	FLinearColor TrueSunBand[9] = {};      // 天空切成高、中、低（azrw::TrueSunLight::band）；第一個的 A＝換過去幾成
	double SeaMidNow = 0.0;      // 白天的海調藍現在用幾成（azr.SeaMid，換天氣時慢慢變）
	double LastTrueSunHaze = -1.0, LastTrueSunDayHaze = -1.0, LastTrueSunClear = -1.0, LastTrueSunTwilight = -1.0, LastTrueSunOzone = -1.0, LastTrueSunSet = -1.0, LastTrueSunSetViolet = -1.0, LastTrueSunDisc = -1.0;
	float LastAirShadow = -1.f;
	FLinearColor TrueSunLid[6] = {};      // 只給低雲的光（azrw::TrueSunLight::lid）
	FLinearColor TrueSunSkyE = FLinearColor::Black;      // 天空照在水平面上的照度（lux）
	int32 OrigMsHQ = -1, OrigMsSamples = -1;
	FLinearColor LastSunCloudK = FLinearColor(-1, -1, -1), LastMoonCloudK = FLinearColor(-1, -1, -1);
	bool bCloudThickWas = false;      // 雲影圖的取樣數現在是不是照加厚的雲層（azr.CloudHigh）
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> VolCloudMat;      // 固定在世界座標的立體雲（azr.CloudVol＝1）
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> KitCloudMat;      // 會變化的天空（CloudRealKit＝1；ue/Scripts/build_sky_kit.py）
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> KitDeckMat;      // 同上的精簡版（azr.KitLite）：層雲
	UPROPERTY(Transient) TObjectPtr<UMaterialInterface> KitSeaMat;      // 精簡版：雲海
	UMaterialInterface* KitMaterial() const;
	UPROPERTY(Transient) TObjectPtr<UMaterialParameterCollection> ArtMPC;
	TArray<float> ArtValues;
	bool bArtPushed = false;
	double LastLowSun = -1.0;
	double LastDuskGlow = 0.0;      // 上一格套用的 SkyDuskGlow（含太陽高度的收放）
	double AerialCamM = 0.0;      // 鏡頭高度（m），給高空的空氣遠近用
	double LastRealAerial = -1.0, LastDuskLift = -1.0, LastOzone = -1.0, LastHorizonK = 1.0;
	int32 LastLightRate = 0;      // azr.LightRate 上次套用的值
	float LastDusk = 0.f, LastDuskGrow = -1.f;

	azrw::Params Slots[2], GreySaved; int32 GreyLook = 0, GreyWeather = 0, OrigCloudHigh = -1;      // 以前的陰雨天：現在套的是第幾份的參數（0＝沒有）、換進來以前的參數
	int32 ActiveSlot = 0;
	azrw::Params AppliedParams;
	azrw::Params BaseApplied;          // 還沒蓋上會變的天空的值（換天氣從這裡開始內插，不從天空表的走向開始轉）
	azrw::SkyVariation SkyVar;
	int32 LoggedSkyId = 0;
	azrw::DuskKeys DuskKeys;      // 日落到入夜的光色關鍵點（ue/Config/AzrDuskKeys.json）；開關 azr.DuskKeys，遊戲預設開；拍圖要設 2 才套
	void BeginBlend(double Seconds) { BlendFromType = AppliedParams.I(azrw::P::WeatherType); Blender.Begin(SkyVar.Active() ? BaseApplied : AppliedParams, Seconds); }
	azrw::Params LastApplied;
	bool bHaveLastApplied = false;
	azrw::WeatherBlender Blender;
	int32 BlendFromType = 0;      // 換天氣前是哪一種（核爆的煙照網頁版在兩種天氣之間慢慢換）
	azrw::SunState SunState;
	azrw::MoonState MoonState;
	double CloudTimeSec = 0;
	double WindOffsetXM = 0, WindOffsetYM = 0;      // 天氣圖的風位移（m，不折回；見 README「風」）
	double NoiseShiftXM = 0, NoiseShiftYM = 0;      // 同一段位移，以 3D 雜訊週期 5,000 m 折回
	FRotator LastSunRot = FRotator(1e9, 0, 0), LastMoonRot = FRotator(1e9, 0, 0);      // 方向沒變就不呼叫 SetWorldRotation（時間停住時不讓陰影快取失效）
	TArray<float> MpcValues;          // PushMPC 每格重用（不每格配置）
	bool bCloudClockFrozen = false;
	int32 CloudFrameIndex = 0;        // 0～63，每格 +1（MPC CloudFrameIndex：雲的細節侵蝕每像素抖動）
	TArray<FName> ScalarNames;        // MPC 純量（總表 FM 參數＋算出來的）
	TArray<float> LastScalarValues;
	TSet<FName> MissingMpcNames;      // MPC 資產裡沒有的名稱（只記錄一次）
	bool bLoggedNoMpc = false;
	float LastCloudShadowOnSurface = -1.f, CloudShadowK = 0.f;
	bool bSunShadowOn = false, bSunShadowTried = false;
	double FogAnchorM = -1.0;         // 網頁霧的基準高度（m，跟著鏡頭換；−1＝要重算）
	double FogCutK = -1.0;      // 網頁薄霧門檻的淡出（azrw::WebHazeCutoff）
	FLinearColor LastFogIso = FLinearColor(-1, -1, -1, -1), LastFogDir = FLinearColor(-1, -1, -1, -1);
	bool bTonemapApplied = false;
	bool bWebHazeApplied = false;
	// 第五輪 A/B 開關改過的引擎設定：第一次改之前記下原本的值（−1＝沒改過），開關回 0 時還原
	int32 OrigCubemapRes = -1;
	int32 OrigTimeSlice = -1;
	int32 OrigReflRayMax = -1;
	// 第六輪：高空追蹤距離（azrw::CloudTraceHigh）。換模式時改的兩個 CVar 原本的值（−1＝沒改過）
	bool bCloudTraceHigh = false;
	bool bCloudLowMode = false;
	bool bCloudDuskSteps = false;      // 日落：雲用原本的步長（白天的立體雲才用細步）
	bool bHaveCloudTraceMode = false;
	int32 OrigViewRayMax = -1;
	float OrigDistToSampleMax = -1.f;
	// 第七輪：網頁夜空與月亮
	bool bNightDomeTried = false; int32 NightDomeWarm = 0;     // 夜空球建過了（建不出來也只試一次）
	int32 MoonModeApplied = -1;       // 月光目前的做法（0 真實、1 網頁；−1＝還沒設）
	// 第八輪
	bool bMoonShadowTried = false;    // 月光雲影材質載過了（找不到也只試一次、只警告一次）
	bool bMoonShadowOn = false;       // 月光上目前掛著雲影材質
	float OrigFogCutoff = -1.f;       // FogSkyCutoffKm 改之前的 FogCutoffDistance（−1＝沒改過）
};
