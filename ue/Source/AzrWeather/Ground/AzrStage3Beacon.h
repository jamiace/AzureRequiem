// 第三關高樓樓頂的紅色航空警示燈。規則依「航空障礙物標誌與障礙燈設置標準」第 2、9 條：60 公尺以上要裝、裝在最高處；慢慢明滅的（B 型）和一直亮的（C 型）都有
//   遊戲裡的樓是真實高度的 2 倍，只裝真實 75 公尺以上的，免得滿城都是紅點【提案】。整晚亮、不照一般建築的熄燈時間【提案】
//   一座燈一個發光的小八面體，照距離放大到看得見；不放真的燈、沒有貼圖
#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "Subsystems/WorldSubsystem.h"
#include "AzrStage3Beacon.generated.h"

class UInstancedStaticMeshComponent;

UCLASS(meta = (DisplayName = "Azr 第三關警示燈"))
class AZRWEATHER_API AAzrStage3Beacon : public AActor
{
	GENERATED_BODY()
public:
	AAzrStage3Beacon();
	bool Build();
	virtual void Tick(float DeltaSeconds) override;
private:
	struct FCell { TArray<FVector> At; TArray<int32> Building; FBox Box = FBox(ForceInit); };
	TArray<FCell> Cells;
	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> Lights;
	FVector LastEye = FVector::ZeroVector; int32 Turn = 0;
};

UCLASS()
class AZRWEATHER_API UAzrStage3BeaconSubsystem : public UTickableWorldSubsystem
{
	GENERATED_BODY()
public:
	virtual void Tick(float DeltaTime) override;
	virtual TStatId GetStatId() const override { RETURN_QUICK_DECLARE_CYCLE_STAT(UAzrStage3BeaconSubsystem, STATGROUP_Tickables); }
	virtual bool DoesSupportWorldType(const EWorldType::Type T) const override { return T == EWorldType::Game || T == EWorldType::PIE; }
private:
	bool bTried = false;
};
