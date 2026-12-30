// 第三關地圖（淡水～三重～板橋）：網頁版的成品地形、建築、高架橋、街道、水面，轉成 Nanite 網格。
//   素材怎麼來：tools/ue/stage3/export.ts 轉出 .s3m → ue/Scripts/build_stage3.py 匯入、建材質、存成 DA_AzrStage3。
//   遊戲開第三關：AAzrStage3Actor::Open(World)（或命令列 -AzrStage3）。第一關的島會拿掉，不佔記憶體。
#pragma once
#include "CoreMinimal.h"
#include "Engine/DataAsset.h"
#include "GameFramework/Actor.h"
#include "Subsystems/WorldSubsystem.h"
#include "AzrStage3Actor.generated.h"

class UMaterialInstanceDynamic;
class UMaterialInterface;
class UMaterialParameterCollection;
class UStaticMesh;
class UStaticMeshComponent;
class UInstancedStaticMeshComponent;
class UTexture2D;

USTRUCT(BlueprintType)
struct FAzrStage3Item
{
	GENERATED_BODY()
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UStaticMesh> Mesh;
	/** 塊的中心（UE 世界座標，公分） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") FVector LocationCm = FVector::ZeroVector;
	/** G 地面、B 建築、V 高架和橋、U 隧道、F 港口、L 吊車燈、R 街道、K 街道的橋、W 內陸水面、A 機場、S 運動場 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") FName Kind;
	/** 多遠以外不畫（公分）；0＝一直畫 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") float CullCm = 0.f;
};

UCLASS(BlueprintType)
class AZRWEATHER_API UAzrStage3Data : public UDataAsset
{
	GENERATED_BODY()
public:
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TArray<FAzrStage3Item> Items;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UMaterialParameterCollection> Params;
	/** 打壞的那一塊才換上的材質（讀狀態貼圖）；完好的塊不讀 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UMaterialInterface> CityBroken;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UMaterialInterface> ViaductBroken;
	/** 編輯器用：讀一個 .s3m，存成靜態網格資產。FallbackPct＝沒有 Nanite 的平台看到的那份留幾成三角形（0～1） */
	UFUNCTION(BlueprintCallable, Category = "Azr") static UStaticMesh* ImportMesh(const FString& File, const FString& AssetPath, UMaterialInterface* Material, float FallbackPct);
};

/** 一棟建築（唯讀） */
struct FAzrS3Building
{
	/** 外形（X＝北、Y＝東，公尺） */
	TArray<FVector2D> Outline;
	/** 底、牆頂的海拔高度，兩個相減是高度（公尺） */
	double BaseM = 0, TopM = 0;
	/** 網頁版 d03 結構檔裡的編號 */
	int32 WebIndex = -1;
};

/** 可以打倒的一區：橋的一段、福容大飯店、龍騰文化 */
struct FAzrS3Region
{
	/** 網頁版的名字：hotel、lungteng、danjiang:起點、guandu:起點 */
	FString Name;
	/** 外框（公尺）、中心、半徑、倒塌基準面、頂 */
	FBox2D BoxNE = FBox2D(ForceInit); FVector2D CenterNE = FVector2D::ZeroVector; double RadiusM = 0, FloorM = 0, TopM = 0;
	/** 幾發飛彈會倒 */
	double Missiles = 0;
	/** 橋倒了整段拿掉碰撞；建築剩瓦礫 */
	bool bBridge = false;
};

UCLASS(meta = (DisplayName = "Azr 第三關地圖"))
class AZRWEATHER_API AAzrStage3Actor : public AActor
{
	GENERATED_BODY()
public:
	AAzrStage3Actor();
	/** 開第三關：拿掉第一關的島、放上第三關地圖。素材不在就回傳 nullptr（錯誤寫在紀錄） */
	static AAzrStage3Actor* Open(UWorld* World);
	static AAzrStage3Actor* Find(const UWorld* World);
	/** 地面高度（公尺；水上回傳 0）。NorthM＝UE X、EastM＝UE Y，和 AAzrIslandActor::LandHeightM 一樣。離中心 58 km 以內都有（有建築的範圍 24 m 一格、外面 72 m） */
	double LandHeightM(double NorthM, double EastM) const;
	/** 到岸線多遠（公尺；水上為正、陸上為負） */
	double ShoreDistM(double NorthM, double EastM) const;
	/** 建築屋頂現在的高度（公尺；倒了會變矮）；這一點上沒有建築回傳 0。OutBuilding：棟號（0～NumBuildings−1） */
	double RoofHeightM(double NorthM, double EastM, int32* OutBuilding = nullptr) const;
	int32 NumBuildings() const { return Roofs.Num(); }
	bool GetBuilding(int32 Building, FAzrS3Building& Out) const;
	/** 外框碰到這個圓的建築 */
	void BuildingsNear(double NorthM, double EastM, double RadiusM, TArray<int32>& Out) const;
	/** 打壞一棟：Fallen＝倒幾成（1＝只剩 12% 高的瓦礫）、Scorch＝燒黑幾成。每一格呼叫都可以，畫面在 Tick 一次更新 */
	void SetBuildingState(int32 Building, float Fallen, float Scorch);
	/** 高架、橋、港口設施、福容、龍騰：UpM 這個高度會撞到的頂（公尺海拔；沒有回傳 0；橋下穿得過）。OutRegion：打到哪一區（−1＝不會倒的） */
	double StructTopM(double NorthM, double UpM, double EastM, int32* OutRegion = nullptr) const;
	const TArray<FAzrS3Region>& GetRegions() const { return Regions; }
	bool InRegion(int32 Region, double NorthM, double EastM) const;      // 這一點在不在這一區的範圍裡，不管它倒了沒（RegionAt 倒了就認不得）
	int32 RegionAt(double NorthM, double UpM, double EastM) const { int32 R = -1; StructTopM(NorthM, UpM, EastM, &R); return R; }
	void SetRegionState(int32 Region, float Fallen, float Scorch);
	/** 這一區現在倒幾成（0～1；路燈跟著掉用） */
	double RegionFallen(int32 Region) const { const int32 S = (1024 * 255 + 768 + Region) * 2; return State.IsValidIndex(S) ? State[S] / 255.0 : 0.0; }
	/** 全部回到完好（重新開始） */
	void ResetDamage();
	UTexture2D* GetShoreTexture() const { return ShoreTexture; }
	FVector4 GetShoreBoxCm() const { return ShoreBoxCm; }
	/** 路燈亮著（晚上六點到早上六點） */
	bool LampsOn() const { return LampNow > .003f; }

	virtual void Tick(float DeltaSeconds) override;
	/** 在隧道裡離近的洞口幾公尺（不在隧道裡是負的）；隧道的資料在遊戲那一邊，由它給 */
	static double (*TunnelDepth)(const FVector& Cm);
	/** 這一點附近的隧道：O＝中心線上最近的點（路面，cm）、A＝（方向北、東, 沿隧道幾公尺, 全長）、B＝（兩端露天段, 夜裡幾成, 1）；不在隧道附近回傳 false */
	static bool (*TunnelAxis)(const FVector& Cm, FVector& O, FVector4f& A, FVector4f& B);
	/** 眼睛在隧道深處適應暗處，曝光乘幾倍（網頁版 tunnelAdapt.ts：最多 3.2，1.2 秒升、0.8 秒降；夜裡幾乎不變）。天氣導演乘進曝光；隧道燈在畫面上不變，洞口外會過曝 */
	static float EyeGain;
	/** 隧道的燈看起來剩幾成（眼睛還沒適應暗處時是暗的）：牆面和機身共用 */
	static float EyeLit;
protected:
	/** 眼睛進到隧道裡幾成（0 外面、1 裡面） */
	float EyeSeen = 0.f;
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Why) override;
private:
	/** 高度格：索引 j*NN+i，i 沿北、j 沿東；高度 0.1 m、到岸線的距離 m（水上為正） */
	struct FGrid
	{
		int32 NN = 0, NE = 0; double North0 = 0, East0 = 0, StepM = 1; TArray<int16> HeightDm, ShoreM;
		bool Load(const TCHAR* File);
		bool At(const TArray<int16>& V, double NorthM, double EastM, double& Out) const;
	};
	float LampNow = 0.f;
	bool Build();
	bool LoadRoofs();
	bool LoadSolid();
	void BuildShoreTexture();
	void SetState(int32 Slot, float Fallen, float Scorch, UStaticMeshComponent* Part, int32 Base);
	void FlushState();
	UPROPERTY(Transient) TObjectPtr<UAzrStage3Data> Data;
	UPROPERTY(Transient) TArray<TObjectPtr<UStaticMeshComponent>> Parts;
	UPROPERTY(Transient) TObjectPtr<UTexture2D> ShoreTexture;
	FVector4 ShoreBoxCm = FVector4(0, 0, 0, 0);
	FGrid Near, Far;
	struct FRoof { float N0, E0, Base, Top; int32 First; uint16 Num, Id; };
	TArray<FRoof> Roofs; TArray<uint16> RoofPts; TArray<int8> RoofTile; TArray<int32> RoofWeb;
	/** 64 m 一格：這一格碰到哪幾棟（RoofCells[c]～RoofCells[c+1] 是 RoofIdx 的範圍） */
	TArray<int32> RoofCells, RoofIdx; int32 RoofCN = 0, RoofCE = 0;
	struct FSpan { uint16 Col; int16 Bot, Top; uint16 Region; };
	TArray<FSpan> Spans; TArray<int32> SpanRow; double SolidX0 = 0, SolidZ0 = 0, SolidStep = 4; int32 SolidW = 0, SolidH = 0;
	TArray<FAzrS3Region> Regions;
	/** 樹：1,008 m 一塊，鏡頭 7 km 內的塊才建（網頁版 TREE_RANGE_D03；5.5～7 km 漸漸變稀，更遠看航照的樹色）。沿用第一關島上的樹圖片 */
	struct FTree { uint16 East, South; int16 Dm; uint8 Kind, Size; };
	TArray<FTree> Trees; TArray<int32> TreeCells; int32 TreeI0 = 0, TreeJ0 = 0, TreeW = 0, TreeH = 0;
	struct FTreeChunk { TArray<TWeakObjectPtr<UInstancedStaticMeshComponent>> Parts; };
	TMap<int32, FTreeChunk> TreeChunks;
	UPROPERTY(Transient) TObjectPtr<UStaticMesh> TreeMesh;
	UPROPERTY(Transient) TArray<TObjectPtr<UMaterialInterface>> TreeMats;
	/** 走遠的塊拆下來的元件，下一塊再用 */
	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> TreePool;
	bool bTreesFirst = true;
	int32 PoolWas = -1; float PoolWait = 0.f;      // 貼圖池原本多大；幾秒後再算一次
	void FitPhotoPool();
	void LoadTrees();
	/** 每格最多建一塊；bAll＝讀取時一次建完 */
	void UpdateTrees(const FVector& EyeCm, bool bAll);
	void BuildTreeChunk(int32 Cell);
	/** 狀態貼圖（第一次打壞才建）：1024×256，R 倒塌、G 焦黑；前面是建築、最後 256 格是區 */
	UPROPERTY(Transient) TObjectPtr<UTexture2D> StateTexture;
	UPROPERTY(Transient) TMap<TObjectPtr<UStaticMeshComponent>, TObjectPtr<UMaterialInstanceDynamic>> Broken;
	TArray<uint8> State; int32 DirtyLo = MAX_int32, DirtyHi = -1;
	/** 讀取時先把 …Broken 的管線編好，第一次打壞才不會頓 */
	UPROPERTY(Transient) TArray<TObjectPtr<UStaticMeshComponent>> Warm;
	/** 塊號 → 建築那塊網格、這一塊第一棟的棟號 */
	TMap<FIntPoint, TPair<UStaticMeshComponent*, int32>> CityTile;
};

/** 命令列 -AzrStage3：開場就換成第三關（在第一關的島載入之前） */
UCLASS()
class AZRWEATHER_API UAzrStage3Subsystem : public UWorldSubsystem
{
	GENERATED_BODY()
public:
	virtual void OnWorldBeginPlay(UWorld& World) override;
};
