#pragma once
#include "CoreMinimal.h"
#include "Engine/AssetUserData.h"
#include "AzrSkyInfo.generated.h"

/** 跟著雲圖走的說明，掛在每份天空的 VT_AzrVolS 上（build_sky_set.py 匯入時寫）。沒有掛＝以前匯入的，照原本的高度 */
UCLASS(BlueprintType)
class AZRWEATHER_API UAzrSkyInfo : public UAssetUserData
{
	GENERATED_BODY()
public:
	/** 低雲整片移高了幾公尺（匯入資料夾的 sky_up.txt）。海平線那圈雲、核爆推雲都照這個數字移 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Azr") double LowUpM = 0.0;
};
