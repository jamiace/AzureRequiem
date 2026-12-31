// 第三關細部：國際會議中心、情人橋（會倒）、所有高架和橋的路燈、建築倒塌的碎片和灰煙。地圖本身在 AzrStage3Actor
//   素材怎麼來：tools/ue/stage3/detail.ts → ue/Scripts/build_stage3_detail.py（DA_AzrStage3Detail）。第三關地圖一開，這個就自己放上去
//   誰被打到、扣多少血在 Sim 算；這裡只管畫面：SetConference、SetLovers 給倒幾成和燒黑幾成，StartCollapse 放碎片和煙塵
#pragma once
#include "CoreMinimal.h"
#include "Core/AzrCollapseCore.h"
#include "Engine/DataAsset.h"
#include "GameFramework/Actor.h"
#include "Subsystems/WorldSubsystem.h"
#include "AzrStage3Detail.generated.h"

class UInstancedStaticMeshComponent;
class UMaterialInstanceDynamic;
class UMaterialParameterCollection;
class UStaticMesh;
class UStaticMeshComponent;

UCLASS(BlueprintType)
class AZRWEATHER_API UAzrStage3DetailData : public UDataAsset
{
	GENERATED_BODY()
public:
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TArray<TObjectPtr<UStaticMesh>> Conference;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UStaticMesh> Lovers;
	/** 燈桿、遠景光點、碎石 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UStaticMesh> Pole;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UStaticMesh> Glow;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UStaticMesh> Chunk;
	/** 燈頭的光暈：一顆加亮的球，中間亮、往外淡 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UStaticMesh> Halo;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") FVector ConferenceCm = FVector::ZeroVector;
	/** 會議中心的冒煙點：北、東、高（公尺，相對中心）、損傷到幾成開始冒 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TArray<FVector4> Fires;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TArray<float> FireSize;
	/** 情人橋的中點、橋的方向（倒的時候繞著它翻） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") FVector LoversCm = FVector::ZeroVector;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") FVector LoversAxis = FVector::ForwardVector;
	/** 情人橋撞得到的方塊（橋面、桅杆；公尺）：北、東、半寬、頂；另一列是底，從底下可以穿過 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TArray<FVector4> LoversBoxes;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TArray<float> LoversBottom;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") TObjectPtr<UMaterialParameterCollection> Params;
};

UCLASS(meta = (DisplayName = "Azr 第三關細部"))
class AZRWEATHER_API AAzrStage3Detail : public AActor
{
	GENERATED_BODY()
public:
	AAzrStage3Detail();
	static AAzrStage3Detail* Find(const UWorld* World);
	bool Build();
	/** 會議中心：倒幾成（0～1，已經是緩動過的 K）、燒黑幾成、任務耐久損失幾成；bGone＝核爆汽化，整棟不畫也不冒煙 */
	void SetConference(double K, double Scorch, double Lost = 0, bool bGone = false);
	void SetLovers(double K, double Scorch, bool bGone = false);
	/** 一棟建築、一段橋開始倒：外形、爆點（公尺，北、東、高）、大小。核爆不要叫這個（導演 12-20：核爆不放倒塌煙塵） */
	void StartCollapse(const azrw::fx::Foot& Foot, const FVector& PosM, double Size, bool bBlast = false);
	/** 一般建築（AAzrStage3Actor 的棟號）、或有名字的（網頁版的名字：center、lovers、hotel、lungteng、danjiang:起點、guandu:起點）：倒幾成、燒黑幾成。每一格呼叫都可以 */
	void SetBuilding(int32 Building, double K, double Scorch);
	void SetNamed(const FString& Name, double K, double Scorch, bool bGone = false);
	/** 那一棟、那一段開始倒的那一下：碎片和煙塵。AtM＝爆點；大小照網頁版自己算。bBlast＝連爆炸和 14 秒灰煙一起放（任務那邊沒有放的時候才要）。核爆不要叫 */
	void FallBuilding(int32 Building, const FVector& AtM, bool bBlast = false);
	void FallNamed(const FString& Name, const FVector& AtM, bool bBlast = false);
	/** 情人橋：UpM 這個高度會撞到的頂（公尺海拔；沒有、已經倒了回傳 0；橋下、鋼索之間穿得過） */
	double LoversTopM(double NorthM, double UpM, double EastM) const;
	virtual void Tick(float DeltaSeconds) override;
private:
	void DrawChunks();
	void StepLamps(bool bWarm);
	void LoadStreet();
	void StepStreet(const FVector& Eye, bool bOn, double PerM);
	/** 路燈：每一盞的燈桿、燈頭位置（公分）；1 公里一批的光點現在多大；每一段橋有哪幾盞、那一段現在倒幾成 */
	struct FLampCell { TArray<int32> Lamps; FBox Box = FBox(ForceInit); double SizeM = 0; bool bOwn = false; };
	TArray<FTransform> LampAt; TArray<FVector> LampHead; TArray<FLampCell> Cells; TArray<TArray<int32>> RegionLamps; TArray<double> RegionK;
	/** 街道的路燈（二十多萬盞）：每盞 8 bytes 放在電腦記憶體，飛近才把那 1 公里的燈桿、燈頭放出來，飛遠就收掉 */
	struct FStreetLamp { uint16 N, E; int16 Z; uint8 Yaw, H; };
	struct FStreetCell { int32 N, E, First, Num; FBox Box; double SizeM = 0; int32 Slot = -1; bool bOwn = false; };
	TArray<FStreetLamp> Street; TArray<FStreetCell> StreetCells; TArray<int32> FreeSlot;
	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> StreetPole;
	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> StreetGlow;
	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> StreetHalo;
	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> Halo;
	UPROPERTY(Transient) TObjectPtr<UAzrStage3DetailData> Data;
	UPROPERTY(Transient) TArray<TObjectPtr<UStaticMeshComponent>> Conf;
	UPROPERTY(Transient) TArray<TObjectPtr<UMaterialInstanceDynamic>> ConfMat;
	UPROPERTY(Transient) TObjectPtr<UStaticMeshComponent> Lovers;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> LoversMat;
	UPROPERTY(Transient) TObjectPtr<UInstancedStaticMeshComponent> Pole;
	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> Glow;
	UPROPERTY(Transient) TObjectPtr<UInstancedStaticMeshComponent> Chunk;
	UPROPERTY(Transient) TObjectPtr<class AAzrBoom> OwnBoom;      // 只有測試錄影用
	azrw::fx::Collapse Fall;
	FVector LastEye = FVector::ZeroVector; bool bJump = false;
	double LoversK = 0, ConfK = 0, ConfDmg = 0; bool bConfGone = false;
	friend struct FAzrS3BreakTest;
	/** 測試用（azr.S3Fall）：假裝被打垮，自己跑 2.5 秒的倒塌進度 */
	struct FTest { FString What; double T = 0; int32 Building = -1; }; TArray<FTest> Tests;
	void StepTests(double Dt);
};

/** 第三關地圖開了就把細部放上去 */
UCLASS()
class AZRWEATHER_API UAzrStage3DetailSubsystem : public UTickableWorldSubsystem
{
	GENERATED_BODY()
public:
	virtual void Tick(float DeltaTime) override;
	virtual TStatId GetStatId() const override { RETURN_QUICK_DECLARE_CYCLE_STAT(UAzrStage3DetailSubsystem, STATGROUP_Tickables); }
	virtual bool DoesSupportWorldType(const EWorldType::Type T) const override { return T == EWorldType::Game || T == EWorldType::PIE; }
private:
	bool bTried = false;
};
