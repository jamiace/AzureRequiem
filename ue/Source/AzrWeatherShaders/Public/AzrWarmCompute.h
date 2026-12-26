// 讀取時把自己寫的運算著色器逐個真的建好（AzrPrewarm.h 用）
#pragma once

#include "CoreMinimal.h"

/** 遊戲執行緒：所有名字是 FAzr 開頭的運算著色器，每一種排列一項 */
AZRWEATHERSHADERS_API int32 AzrWarmComputeNum();
/** 遊戲執行緒：把第 Index 項交給繪圖執行緒建好。會等到顯示卡驅動程式編完，只准在讀取畫面用 */
AZRWEATHERSHADERS_API void AzrWarmComputeOne(int32 Index);
/** 已經建好幾項 */
AZRWEATHERSHADERS_API int32 AzrWarmComputeDone();
