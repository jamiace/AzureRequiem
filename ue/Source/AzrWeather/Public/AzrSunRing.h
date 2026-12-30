// 雲的陽光圖（VT_AzrVolSun）顯示卡裡只留 8 份：一張 512×512×256 的 DXT5 環，太陽往前走時一格補一份（azr.SunRing）。
// 每一份是整張圖裡同一份的 DXT5 區塊原樣切出來（azr.ExportSunSlots），沒有重壓。設計：共用資料夾 Azure_Requiem/省顯存_1230/陽光圖只留八份_設計.md
#pragma once
#include "CoreMinimal.h"
#include "Engine/Texture.h"
#include "UObject/StrongObjectPtr.h"
#include "AzrSunRing.generated.h"

UCLASS(Transient)
class UAzrSunRing : public UTexture
{
	GENERATED_BODY()
public:
	static constexpr int32 kSlots = 8, kW = 512, kH = 512, kD = 32, kAll = 32;      // 環裡 8 份；一份 512×512×32；整張 32 份
	static constexpr int32 kRowBytes = kW / 4 * 16, kSliceBytes = kRowBytes * (kH / 4), kSlotBytes = kSliceBytes * kD;      // DXT5：4×4 一塊 16 位元組，一份 8 MB
	UAzrSunRing();
	virtual FTextureResource* CreateResource() override;
	virtual EMaterialValueType GetMaterialType() const override { return MCT_VolumeTexture; }
	virtual float GetSurfaceWidth() const override { return kW; }
	virtual float GetSurfaceHeight() const override { return kH; }
	virtual float GetSurfaceDepth() const override { return kD * kSlots; }
	virtual uint32 GetSurfaceArraySize() const override { return 0; }
	virtual ETextureClass GetTextureClass() const override { return ETextureClass::Volume; }
	/** 把一份（kSlotBytes，從 Data[At] 起）傳到環的第 Phys 格；遊戲執行緒呼叫，渲染執行緒在下一次畫之前傳完 */
	void Upload(int32 Phys, TArray<uint8>&& Data, int32 At);
};

namespace AzrSunRing
{
	/** 切檔放哪：Content/AzrWeather/SunSlots/<第幾份天空>/<第幾份>.bin */
	FString SlotFile(int32 Sky, int32 Slot);
#if WITH_EDITOR
	/** 從整張 VT_AzrVolSun（1024×512×512 DXT5，左欄 0～15、右欄 16～31）切出 32 個檔。成功回傳份數，失敗回傳 0 並寫 Err */
	int32 ExportSky(UTexture* Full, int32 Sky, FString& Err);
#endif
}

/** 環要補哪幾份、這一格材質讀哪裡。天氣導演每格呼叫一次 */
class FAzrSunRingFeeder
{
public:
	enum class EUse : uint8 { Full, Ring, Hold };      // Full＝照舊讀整張；Ring＝讀環，SunVol.x 換成 OutX；Hold＝要的兩份還沒進來，這一格照用上一格的 SunVol
	/** Sky＝現在第幾份天空；Full＝整張（沒載就空的）；Slot、Gain＝TrueSunVol 的結果 */
	EUse Tick(int32 Sky, UTexture* Full, double Slot, double Gain, double& OutX);
	UTexture* Texture() const { return Ring.Get(); }
	/** 給記錄用：環裡現在有哪幾份 */
	FString Describe() const;
private:
	struct FJob;
	TStrongObjectPtr<UAzrSunRing> Ring;
	TSharedPtr<FJob> Job;
	int32 Sky = -1, Has[UAzrSunRing::kSlots];
	bool bFiles = false, bLive = false;
	void Reset(int32 NewSky, UTexture* Full);
};
