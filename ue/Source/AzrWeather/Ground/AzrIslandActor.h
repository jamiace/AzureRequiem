// 一關的島：關卡裡放一座（主島＝最大的那座），開始時由它把同一關其他的島一起生出來（azr.Isles）。每座島各自分塊＋多層精細度＋裙邊。
//   要地面高度、要島的圖，一律問 Find() 傳回的主島：LandHeightM 是所有島取最大，岸邊距離場和倒影山高表是全部的島拼成一張。
//   換關：主島的 UseMap(1 或 2)；沒有島的關卡 UseMap(其他)。
//   網格的計算全在 AzrGroundCore（純 C++，雲端 g++ 測過）；這裡只把結果交給 UProceduralMeshComponent。
//   選 UProceduralMeshComponent 而不是 UDynamicMeshComponent：
//     - 它在模組清單裡已有（ProceduralMeshComponent），不必多加 GeometryFramework／GeometryCore；
//     - 每個區段（section）可以單獨開關顯示，而且開關只送一個渲染執行緒命令（SetMeshSectionVisible），不重建、不重傳頂點 →
//       全部精細度在讀取時建好、執行中只切換顯示（不會「第一次出現才建立」）；
//     - 每塊一個元件 → 每塊有自己的範圍，視錐剔除照常運作。
//   未實測：整批還沒在 ROG 編譯過。
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "AzrGroundCore.h"
#include "Core/AzrIslandShadow.h"
#include "AzrIslandActor.generated.h"

class UProceduralMeshComponent;
class UInstancedStaticMeshComponent;
class UStaticMesh;
class UMaterialInterface;
class UTexture2D;

UCLASS(meta = (DisplayName = "Azr 參考島（第一關）"))
class AZRWEATHER_API AAzrIslandActor : public AActor
{
	GENERATED_BODY()
public:
	double GetIslandHalfM() const { return IslandHalfM; }      // 島那塊地形的半寬（m），還沒建好是 0
	AAzrIslandActor();
	/** 這個世界的主島；沒有就回傳 nullptr */
	static AAzrIslandActor* Find(const UWorld* World);
	/** 換成第幾關的島（1、2；其他＝沒有島）：讀那一關的高度圖、全部重建，要一兩秒，只能在讀取畫面後面呼叫。成功回傳 true */
	UFUNCTION(BlueprintCallable, Category = "Azr|島")
	bool UseMap(int32 Map);
	int32 CurrentMap() const { return MapNow; }
	/** 每重建一次加 1：用到島的圖、影子的人看這個決定要不要重接 */
	int32 GetSerial() const { return Serial; }
	/** 這一關所有的島，主島在最前面 */
	TArray<const AAzrIslandActor*> AllIsles() const;
	/** 立體島的高度（算影子圖用）；沒有立體島回傳空的 */
	TSharedPtr<const azrw::IsleHeights> GetRockHeights() const { return RockMap; }

	/** 高度圖資料檔（網頁版 assets/terrain/islands.bin）；相對路徑以專案資料夾為準 */
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "高度圖檔"))
	FString IslandsBinPath = TEXT("D:/Azure_Unreal/ue_import/terrain/islands.bin");
	/** 峭壁削緩過的高度圖（tools/ue/soften_islands.py 產生，格式相同、海岸線相同）；清空或檔案不在＝用上面的原檔 */
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "削緩過的高度圖檔"))
	FString SoftIslandsBinPath = TEXT("D:/Azure_Unreal/ue_import/terrain/islands_soft.bin");

	/** 第幾關的島（azr.IslandMap 大於 0 時以它為準） */
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "第幾關"))
	int32 IslandMap = 1;
	/** 第一關第幾座島（0 El Hierro、1 Faial、2 La Gomera、3 Fogo、4 Santorini、5 Tristan da Cunha、6 Nevis）；-1 = 最大的那座 */
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "島嶼編號", ClampMin = "-1", ClampMax = "6"))
	int32 IslandIndex = -1;

	/** 取樣時所有島取最大（網頁版 terrainHeightSigned；範圍邊緣可能切到半座鄰島）。關閉 = 只取這一座【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "包含鄰島"))
	bool bAllIslandsInBox = false;

	/** 放在網頁版的世界位置（El Hierro 中心在網頁版 (-6000, -4000) m）：機位、網格線和網頁版對得上。關閉 = 放在演員所在位置【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "用網頁版位置"))
	bool bUseWebWorldPosition = true;

	/** 每個高度圖格子再切幾份（高度圖約 55 m 一格；2 → 約 27 m，網頁版約 46 m）【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|網格", meta = (DisplayName = "細分", ClampMin = "1", ClampMax = "4"))
	int32 Subdivide = 2;

	/** 一塊幾格（2 的次方）【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|網格", meta = (DisplayName = "每塊格數", ClampMin = "16", ClampMax = "512"))
	int32 TileCells = 128;

	/** 換粗一層的條件：跟最細層的高度差投影到螢幕上不超過幾像素（0.5 = 看不出差別）【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|網格", meta = (DisplayName = "容許誤差（像素）", ClampMin = "0.05", ClampMax = "8"))
	float MaxPixelError = 0.5f;

	/** 往粗換要更嚴格（× 這個倍數）才換，避免在門檻上來回跳【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|網格", meta = (DisplayName = "遲滯", ClampMin = "0.1", ClampMax = "1"))
	float LodHysteresis = 0.75f;

	/** 三角形繞向相反（萬一實機上地面只看得到背面才打開；正常不用） */
	UPROPERTY(EditAnywhere, Category = "Azr|網格", AdvancedDisplay, meta = (DisplayName = "反轉繞向"))
	bool bFlipWinding = false;

	/** 建碰撞（用最細層；空拍機不需要，預設關）【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|網格", AdvancedDisplay, meta = (DisplayName = "建碰撞"))
	bool bCreateCollision = false;

	/** 地形材質（空白 = /Game/AzrWeather/Materials/M_AzrIslandTerrain） */
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "材質"))
	TObjectPtr<UMaterialInterface> TerrainMaterial;

	/** 寫實外觀（天氣參數 CloudLook 1）的地表材質與樹叢（ue/Scripts/build_island_real.py 建；找不到就維持原本的島） */
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "寫實材質"))
	FSoftObjectPath RealTerrainMaterial;
	UPROPERTY(EditAnywhere, Category = "Azr|島", meta = (DisplayName = "樹叢間距（公尺）", ClampMin = "10", ClampMax = "200"))
	float GroveSpacingM = 21.f;

	/** 新海面（OceanV2）的岸邊距離場貼圖每邊幾格（讀取時建好；AzrGroundCore BuildShoreField）【提案】 */
	UPROPERTY(EditAnywhere, Category = "Azr|島", AdvancedDisplay, meta = (DisplayName = "岸邊距離場解析度", ClampMin = "64", ClampMax = "4096"))
	int32 ShoreFieldRes = 1024;

	/** 拼了幾座島（1＝沒有拼，整張就是主島） */
	int32 GetIsleCount() const { return AtlasCount; }
	/** 岸邊距離場（R＝離岸距離 m、G＝水深 m、BA＝離岸方向；海面演員把它交給 M_AzrOceanV2）。還沒建好回傳 nullptr */
	UTexture2D* GetShoreTexture() const { return ShoreTexture; }
	/** 島倒影的山高表（azr.OceanIsleTab；AzrGroundCore BuildIsleTabDir） */
	class UVolumeTexture* GetIsleTab() const { return IsleTab; }
	/** 岸邊距離場的範圍（UE 世界座標，公分）：(左下角 X, 左下角 Y, 邊長, 1)；沒有時 w＝0 */
	FVector4 GetShoreBoxCm() const { return ShoreBoxCm; }
	/** 包住整座島的圓（UE 世界座標，m：中心 X、Y、半徑）和最高點（m） */
	FVector4 GetIsleDiscM() const { return IsleDiscM; }

	/** 建好之後的統計（唯讀） */
	UPROPERTY(VisibleInstanceOnly, Category = "Azr|島", meta = (DisplayName = "建置結果"))
	FString BuildReport;

	/** 重新讀檔、重建（會花幾百毫秒到一兩秒，未實測） */
	UFUNCTION(BlueprintCallable, Category = "Azr|島")
	bool RebuildIsland();

	/** 編輯器用：重建島，並把投影子的地形存成 /Game/AzrWeather/Ground/Shadow 底下的資產（打包版只能讀資產）。傳回存了幾塊 */
	UFUNCTION(BlueprintCallable, Category = "Azr|島")
	int32 SaveShadowTiles();

	/** 編輯器用：把離線算好的真立體島（tools/ue/island_rock.py 的 tile_*.bin）存成 Nanite 資產 /Game/AzrWeather/Ground/Rock。傳回存了幾塊 */
	UFUNCTION(BlueprintCallable, Category = "Azr|島")
	int32 SaveRockTiles(const FString& Folder);

	/** 這一點（UE 世界座標，公分）的地表高度（公分，含海面下；網頁版 visualHeight）。沒建好回傳 0 */
	UFUNCTION(BlueprintPure, Category = "Azr|島")
	float GroundHeightAt(const FVector& WorldCm) const;
	/** 遊戲用的地面高度（m）：這一點畫出來的地表，海面＝0。有立體島讀立體島的高度，沒有就讀高度圖。島沒有碰撞面，射線打不到，要地面高度一律問這裡 */
	double LandHeightM(double NorthM, double EastM) const;
	/** 只看這一座島 */
	double OwnHeightM(double NorthM, double EastM) const;

	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
	struct FTileState { int32 Current = -1; TArray<double> LodErrM; FBox LocalBox; };

	UPROPERTY(Transient)
	TArray<TObjectPtr<UProceduralMeshComponent>> TileComponents;
	TArray<FTileState> TileStates;
	TSharedPtr<azr::ground::Heightfield> Heights;      // 解碼後的高度圖（GroundHeightAt 用）
	int32 BuiltIsland = -1;
	int32 SampleOnly = -1;
	double CenterX = 0, CenterZ = 0;

	UPROPERTY(Transient)
	TArray<TObjectPtr<UInstancedStaticMeshComponent>> Groves;
	/** 只投影子、畫面上看不到的地形（ProceduralMesh 進不了虛擬陰影貼圖，懸崖在海上沒有影子） */
	UPROPERTY(Transient)
	TArray<TObjectPtr<class UStaticMeshComponent>> ShadowTiles;
	UPROPERTY(Transient)
	TObjectPtr<UTexture2D> ShoreTexture;
	UPROPERTY(Transient)
	TObjectPtr<class UVolumeTexture> IsleTab;
	FVector4 ShoreBoxCm = FVector4(0, 0, 0, 0), IsleDiscM = FVector4(0, 0, 0, 0);
	/** 真立體的島（Nanite；自己投影子）：有這組資產而且是寫實外觀時，取代 TileComponents 和 ShadowTiles */
	UPROPERTY(Transient)
	TArray<TObjectPtr<class UStaticMeshComponent>> RockTiles;
	TSharedPtr<azrw::IsleHeights> RockMap;      // 畫面上這座島的高度（m）：種樹、撞地、影子圖都讀這一份
	/** 同一關其他的島（只有主島有）；Lead＝我是別人生出來的，主島是它 */
	UPROPERTY(Transient)
	TArray<TObjectPtr<AAzrIslandActor>> Mates;
	TWeakObjectPtr<AAzrIslandActor> Lead;
	int32 Serial = 0, MapNow = 1, AtlasCount = 0;
	bool bBuilt = false;
	void SpawnMates();
	void DropMates();
	FString HeightFile() const;
	void AddRockTiles();
	FString RockName(int32 K) const;
	FString RockHeightPath() const;
	double RockHeight(double Xm, double Ym) const;
	void BuildShoreTexture();
	/** 樹改用貼圖（azr.IsleTreePaint 1）：畫在地面上的樹冠要的兩張圖、換上這兩張圖的地面材質，和 4.8 km 內的樹圖片（一叢一片四邊形） */
	UPROPERTY(Transient)
	TObjectPtr<UTexture2D> CanopyCells;
	UPROPERTY(Transient)
	TObjectPtr<UTexture2D> CanopyCover;
	UPROPERTY(Transient)
	TArray<TObjectPtr<UInstancedStaticMeshComponent>> Cards;
	FLinearColor CanopyGrid = FLinearColor(0, 0, 21, 0);
	bool bPainted = false;
	/** 每格要接山影圖的材質：地面一份、樹的圖片每種一份（補光要知道這一點是不是真的在影子裡） */
	UPROPERTY(Transient)
	TObjectPtr<class UMaterialInstanceDynamic> GroundMid;
	UPROPERTY(Transient)
	TArray<TObjectPtr<class UMaterialInstanceDynamic>> CardMids;

	/** 讀取時在鏡頭前面擺每種樹各一片，畫過就拿掉 */
	void WarmCards();
	UPROPERTY(Transient)
	TArray<TObjectPtr<UInstancedStaticMeshComponent>> CardWarm;
	class UMaterialInstanceDynamic* WithCanopy(UMaterialInterface* M, bool bTreesOn);
	void ClearGroves();
	class UMaterialInstanceDynamic* CardMid(int32 G, UMaterialInterface* M);
	int32 LookApplied = -1;
	FIntVector4 SwitchApplied = FIntVector4(8, 0, 0, 127);      // 上次套用的量測開關（分塊、樹網格、地面材質、畫不畫）
	double IslandHalfM = 0;
	/** 外觀換了（天氣參數 CloudLook）就換地表材質、顯示或藏起樹 */
	void UpdateLook();
	void PlantGroves();
	void AddShadowTile(const TArray<FVector>& V, const TArray<FVector>& N, const TArray<int32>& Idx, const FString& Name);
	void ClearTiles();
	void UpdateLods(bool bForce);
};
