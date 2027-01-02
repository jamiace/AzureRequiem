// UAzrFxMesh：每格都整個換掉的網格（煙、火、曳光彈）。畫出來和 UProceduralMeshComponent 一樣（同一種頂點、同樣的精度），差在交給顯示卡的方式：
// 顯示卡那邊的緩衝區一直留著重複寫，不每格拆掉重建，也不做碰撞；交出去的陣列輪流用，不每格配置、釋放幾 MB（1/2：空戰煙多時主執行緒的大宗）
#pragma once
#include "CoreMinimal.h"
#include "Components/MeshComponent.h"
#include "AzrFxMesh.generated.h"

UCLASS()
class AZRWEATHER_API UAzrFxMesh : public UMeshComponent
{
	GENERATED_BODY()

public:
	static constexpr int32 Sections = 3;
	int32 Used = 2;      // 用前幾段（掛上去以前設）
	/** 一個頂點的四組貼圖座標，照靜態模型的半精度存 */
	struct FUv { FFloat16 V[8]; };
	struct FPart { TArray<FVector3f> Pos, Nrm; TArray<FUv> Uv; TArray<uint32> Index; void Reset() { Pos.Reset(); Nrm.Reset(); Uv.Reset(); Index.Reset(); } };      // Nrm：每個頂點自己的法線；空的＝整片用 FFrame::Normal
	struct FFrame { FPart Part[Sections]; FVector3f Normal = FVector3f(0, 0, 1); void Reset() { for (FPart& P : Part) P.Reset(); } };
	/** 這一格要畫的，直接寫進來（公分，相對元件位置），寫好叫 Commit */
	FFrame& Begin();
	void Commit();

	virtual FPrimitiveSceneProxy* CreateSceneProxy() override;
	virtual FBoxSphereBounds CalcBounds(const FTransform& LocalToWorld) const override;
	virtual int32 GetNumMaterials() const override { return Used; }

protected:
	virtual void CreateRenderState_Concurrent(FRegisterComponentContext* Context) override;
	virtual void SendRenderDynamicData_Concurrent() override;

private:
	TSharedPtr<FFrame, ESPMode::ThreadSafe> Now; TArray<TSharedPtr<FFrame, ESPMode::ThreadSafe>> Pool; FBoxSphereBounds Local = FBoxSphereBounds(ForceInit);
};
