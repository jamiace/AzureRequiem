// 第三關地圖（淡水～三重～板橋）：網頁版的成品地形、建築、高架橋、街道、水面，轉成 Nanite 網格。
//   素材怎麼來：tools/ue/stage3/export.ts 轉出 .s3m → ue/Scripts/build_stage3.py 匯入、建材質、存成 DA_AzrStage3。
//   遊戲開第三關：AAzrStage3Actor::Open(World)（或命令列 -AzrStage3）。第一關的島會拿掉，不佔記憶體。
#pragma once
#include "CoreMinimal.h"
#include "Engine/DataAsset.h"
#include "GameFramework/Actor.h"
#include "Subsystems/WorldSubsystem.h"
#include "AzrStage3Actor.generated.h"

class UMaterialInterface;
class UMaterialParameterCollection;
class UStaticMesh;
class UStaticMeshComponent;
class UTexture2D;

USTRUCT(BlueprintType)
struct FAzrStage3Item
{
	GENERATED_BODY()
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UStaticMesh> Mesh;
	/** 塊的中心（UE 世界座標，公分） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") FVector LocationCm = FVector::ZeroVector;
	/** G 地面、B 建築、V 高架和橋、F 港口、R 街道、K 街道的橋、W 內陸水面 */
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
	/** 編輯器用：讀一個 .s3m，存成靜態網格資產。FallbackPct＝沒有 Nanite 的平台看到的那份留幾成三角形（0～1） */
	UFUNCTION(BlueprintCallable, Category = "Azr") static UStaticMesh* ImportMesh(const FString& File, const FString& AssetPath, UMaterialInterface* Material, float FallbackPct);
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
	/** 地面高度（公尺；海面以下回傳 0）。NorthM＝UE X、EastM＝UE Y，和 AAzrIslandActor::LandHeightM 一樣；範圍外回傳 0 */
	double LandHeightM(double NorthM, double EastM) const;
	UTexture2D* GetShoreTexture() const { return ShoreTexture; }
	FVector4 GetShoreBoxCm() const { return ShoreBoxCm; }

	virtual void Tick(float DeltaSeconds) override;
protected:
	virtual void BeginPlay() override;
private:
	bool Build();
	bool LoadHeights();
	void BuildShoreTexture();
	UPROPERTY(Transient) TObjectPtr<UAzrStage3Data> Data;
	UPROPERTY(Transient) TArray<TObjectPtr<UStaticMeshComponent>> Parts;
	UPROPERTY(Transient) TObjectPtr<UTexture2D> ShoreTexture;
	FVector4 ShoreBoxCm = FVector4(0, 0, 0, 0);
	/** 高度格：索引 j*NN+i，i 沿北、j 沿東；高度 0.1 m、到岸線的距離 m（水上為正） */
	TArray<int16> HeightDm, ShoreM;
	int32 NN = 0, NE = 0;
	double North0 = 0, East0 = 0, StepM = 1;
};

/** 命令列 -AzrStage3：開場就換成第三關（在第一關的島載入之前） */
UCLASS()
class AZRWEATHER_API UAzrStage3Subsystem : public UWorldSubsystem
{
	GENERATED_BODY()
public:
	virtual void OnWorldBeginPlay(UWorld& World) override;
};
