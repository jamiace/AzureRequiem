// 天氣實驗室的海：一整片平的海面（不用球面），跟著鏡頭水平移動，對齊到中間方格的格距（浪的頂點在世界上固定，不會「游動」）。
//   浪、顏色、粗糙度、白浪、海平面網格都在 ue/Shaders/AzrOcean.ush（M_AzrOcean 材質）；參數走 MPC_AzrWeather 的 Ocean*（見 ue/Shaders/README_ocean.md）。
//   這個演員每格：
//     1. 把海面移到鏡頭正下方（對齊格距）。跳一格時把位移寫進 OceanSnapDeltaCm，材質的 Previous Frame Switch 用它把「上一格的位置」
//        補回來，TSR 看到的速度只剩浪本身的動作，不會整片海面每 8 m 跳一次（未實測：UE 的速度通道是否走 Previous Frame Switch）
//     2. 累加海面時間 OceanTimeSec（× OceanTimeScale；自動截圖可用 SetOceanTime 固定）
//     3. 把面板的純量（OceanWaveHeightM…）打包成材質用的向量（OceanPackWave／OceanPackShape／OceanPackGrid），寫入網格原點 OceanGridOrigin、位移範圍 OceanDisplaceRangeM
//     4. 新海面（總表 OceanV2＝1，ue/docs/ocean-v2-design.md）：換成 M_AzrOceanV2 的動態材質，每格算三層浪的增益、白浪門檻（AzrGroundCore OceanV2Compute），
//        寫進 MPC OceanV2Pack*；找到參考島後把它的岸邊距離場貼圖交給材質（OceanShoreTex）、範圍寫進 OceanShoreBox。OceanV2＝0 換回舊材質（M_AzrOcean，和 r11 相同）
//   未實測：整批還沒在 ROG 編譯過。
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "AzrGroundCore.h"
#include "AzrOceanActor.generated.h"

class UProceduralMeshComponent;
class UMaterialInterface;
class UMaterialParameterCollection;
class UMaterialInstanceDynamic;
class UTextureRenderTarget2D;

UCLASS(meta = (DisplayName = "Azr 海面"))
class AZRWEATHER_API AAzrOceanActor : public AActor
{
	GENERATED_BODY()
public:
	AAzrOceanActor();

	/** 換關前叫：放開上一關的岸邊圖、島倒影表，不然它們會留在顯示卡裡。新地圖好了會自己重接 */
	void DropIsle();

	/** 海面材質（舊海面，只給編輯器比對用；空白 = 用新海面） */
	UPROPERTY(EditAnywhere, Category = "Azr|海", meta = (DisplayName = "材質"))
	TObjectPtr<UMaterialInterface> OceanMaterial;

	/** 新海面材質（空白 = /Game/AzrWeather/Materials/M_AzrOceanV2；找不到就一直用舊材質） */
	UPROPERTY(EditAnywhere, Category = "Azr|海", meta = (DisplayName = "新海面材質（OceanV2）"))
	TObjectPtr<UMaterialInterface> OceanMaterialV2;

	/** 天氣參數集（空白 = /Game/AzrWeather/MPC_AzrWeather） */
	UPROPERTY(EditAnywhere, Category = "Azr|海", meta = (DisplayName = "參數集 MPC"))
	TObjectPtr<UMaterialParameterCollection> WeatherMPC;

	/** 海平面高度（公分） */
	UPROPERTY(EditAnywhere, Category = "Azr|海", meta = (DisplayName = "海平面高度（cm）"))
	float SeaLevelCm = 0.f;

	/** 中間等距方格的半邊長（公尺；這個範圍內才有浪的頂點位移）【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|海", meta = (DisplayName = "有浪的範圍半邊（m）", ClampMin = "200", ClampMax = "10000"))
	float InnerHalfM = 1600.f;

	/** 中間方格的格距（公尺）【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|海", meta = (DisplayName = "格距（m）", ClampMin = "1", ClampMax = "50"))
	float StepM = 8.f;

	/** 外圈每格放大幾倍【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|海", meta = (DisplayName = "外圈放大倍數", ClampMin = "1.01", ClampMax = "1.5"))
	float Growth = 1.08f;

	/** 海面鋪到多遠（公里）【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|海", meta = (DisplayName = "海面半邊（km）", ClampMin = "100", ClampMax = "20000"))
	float OuterHalfKm = 10000.f;

	/** 三角形繞向相反（萬一實機上海面只看得到背面才打開） */
	UPROPERTY(EditAnywhere, Category = "Azr|海", AdvancedDisplay, meta = (DisplayName = "反轉繞向"))
	bool bFlipWinding = false;

	/** 目前的海面時間（秒） */
	UPROPERTY(VisibleInstanceOnly, Category = "Azr|海", meta = (DisplayName = "海面時間（秒）"))
	double OceanTime = 0.0;

	/** 固定海面時間（自動截圖、並排比較用）：bFreeze＝true 時之後不再走，直到再呼叫一次 bFreeze＝false */
	UFUNCTION(BlueprintCallable, Category = "Azr|海")
	void SetOceanTime(double Seconds, bool bFreeze = true) { OceanTime = Seconds; bTimeFrozen = bFreeze; PushParams(0.f); }

	/** 海面時間是否停住 */
	UPROPERTY(VisibleInstanceOnly, Category = "Azr|海", meta = (DisplayName = "海面時間停住"))
	bool bTimeFrozen = false;

	/** 重建海面網格 */
	UFUNCTION(BlueprintCallable, Category = "Azr|海")
	void RebuildOcean();

	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

private:
	UPROPERTY(VisibleAnywhere, Category = "Azr|海")
	TObjectPtr<UProceduralMeshComponent> Mesh;      // 只當根；海面在 Tiles
	UPROPERTY(Transient)
	TArray<TObjectPtr<UProceduralMeshComponent>> Tiles;

	int32 BuiltMesh = -1;      // 現在的網格是哪一種（azr.OceanMesh；-1＝還沒建）
	void FollowCamera();
	void PushParams(float DeltaSeconds);
	float GetScalar(FName Name, float Fallback) const;
	void SetScalar(FName Name, float Value) const;
	void SetVector(FName Name, const FLinearColor& Value) const;
	UPROPERTY(Transient)
	TObjectPtr<UMaterialInterface> MaterialV1;      // 舊海面；平常是空的，切過去才載
	TSoftObjectPtr<UMaterialInterface> OldOcean;
	void LoadOldOcean();
	UPROPERTY(Transient)
	TObjectPtr<UMaterialInstanceDynamic> MaterialV2;
	int32 AppliedV2 = -1;          // 目前用的是哪一個（-1＝還沒設）
	UPROPERTY(Transient)
	TObjectPtr<UMaterialInstanceDynamic> SunVisMat;      // 太陽看得到幾成（M_AzrSunVis）      //occ
	UPROPERTY(Transient)
	TObjectPtr<UTextureRenderTarget2D> SunVisRT;      // 4×4      //occ
	UPROPERTY(Transient)
	TObjectPtr<UTextureRenderTarget2D> SkyTabRT;      // 128×32，左右平均過的天空（azr.OceanSkyTab）
	UPROPERTY(Transient)
	TObjectPtr<class UTexture2D> NoiseTab;      // 289×289，浪紋雜訊的亂數（azr.OceanNoise）
	UPROPERTY(Transient)
	TArray<TObjectPtr<UTextureRenderTarget2D>> WaveRT;      // 三層浪的法線貼圖八張（azr.OceanWave）
	UPROPERTY(Transient)
	TArray<TObjectPtr<UTexture>> WaveVol;      // 動畫浪的立體貼圖 A0、B0、A1、B1、A2、B2
	/** 每格把立體的浪切成平的法線貼圖，算好了才讓海面換過去讀 */
	void UpdateWave();
	/** 六張浪的立體貼圖都真的載好了沒（一開始就載，好了就不再查） */
	bool WaveVolReady();
	bool bWaveVolReady = false;
	bool bSunVisVol = false;      // 現在這張看的是固定立體雲（M_AzrCloudVolVis）還是舊的雲（M_AzrSunVis）
	bool bSunVisTried = false, bSunVisOn = false;
	FVector SunVisCam = FVector::ZeroVector;
	int32 SunVisFrame = 0; float SunVisDt = 0.f;      // SunVisDt＝上次畫到現在幾秒
	int32 SkyBound = -1;      // 接的是第幾次選的天空（AAzrWeatherDirector::CurrentSkySerial）
	int32 SunVisWarm = 0;      // 開場先畫幾格
	/** 每格把「太陽從鏡頭看得到幾成」畫進 4×4 小圖，約 0.6 秒平滑（OceanSea22Occ） */
	void UpdateSunVis(float DeltaSeconds);
	bool bIsleTab = false;      // 島倒影的山高表交給材質了沒
	bool bStage3Sea = false;      // 現在接的是第三關那份（有河）
	/** 建新海面的動態材質，所有貼圖和開關從頭接 */
	void MakeV2Material();
	FLinearColor BlastBox = FLinearColor(0, 0, 0, 0);      // 交給材質的是哪一塊的高度圖（核爆的山影；飛到別的島附近會換）
	int32 ShoreSerial = 0;
	bool bShoreBound = false;      // 岸邊距離場交給材質了沒
	int32 ShoreRetry = 0;
	FVector4 ShoreBox = FVector4(0, 0, 0, 0), IsleDisc = FVector4(0, 0, 1e9, 1e9);
	azr::ground::OceanV2Inputs V2LastIn;       // 上一次算增益的輸入（沒變就不重算）
	azr::ground::OceanV2State V2LastSt;
	bool bV2Have = false;
	/** 依 OceanV2 換材質；找參考島的岸邊距離場；算三層浪的增益寫進 MPC */
	void UpdateV2();
	/** 這一格海面跳了多少（cm；沒跳＝0），給材質的 Previous Frame Switch */
	FVector SnapDeltaCm = FVector::ZeroVector;
};
