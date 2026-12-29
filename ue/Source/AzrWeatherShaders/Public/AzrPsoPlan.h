// 讀取時要編哪些著色器，由遊戲自己排（12-29：導演的 32 GB 電腦開 0.60.5，引擎一次排 4,000 多個、多吃 12 GB 記憶體，三次都用光退出；
//   導演 12-29 20:46：整個遊戲「不能超過 20GB」）
//
// 引擎預設把全部運算著色器（用不到的功能也算）和引擎預設材質配所有網格種類都編一輪。DefaultEngine.ini 把那兩批關掉，改成這裡：
//   1. 引擎的運算著色器：只編 AzrUsedShaders.inl 名單上的（真的飛過、開火、引爆核彈時用到的）。
//   2. 自己寫的（FAzr 開頭）：全部。
//   3. 引擎預設材質（深度、影子用）：只配遊戲有用到的網格種類。
// 一次只交幾個給顯示卡驅動程式，編好再交下一個，排隊的不先佔記憶體。編好一個，驅動程式就存一個到硬碟；中途關掉，下次很快帶過已經編好的。
//
// 更新名單：開遊戲加 -AzrShaderList=<檔案>，把會用到的都玩過一遍再關，檔案就是用到的名單；合併進 AzrUsedShaders.inl。
//   沒在名單上的還是會動，只是第一次用到才編（記錄寫「玩的時候才建著色器」）。
#pragma once

#include "CoreMinimal.h"

/** 遊戲執行緒：把要編的排好。只有第一次叫有作用 */
AZRWEATHERSHADERS_API void AzrPsoPlanStart();
/** 遊戲執行緒，讀取畫面每格叫：正在編的不夠多就再交幾個 */
AZRWEATHERSHADERS_API void AzrPsoPlanTick();
/** 還沒交出去的有幾個 */
AZRWEATHERSHADERS_API int32 AzrPsoPlanLeft();
/** 有 -AzrShaderList= 才動：把到目前為止真的用到的引擎運算著色器寫成名單 */
AZRWEATHERSHADERS_API void AzrPsoPlanRecord();
/** 進遊戲後每格叫：一次一個，慢慢編名單上那些種類的其他排列。不同顯示卡、解析度會用到名單外的，先補好就不會在用到那一格才編 */
AZRWEATHERSHADERS_API void AzrPsoPlanRest();
/** 玩的時候真的漏編了：寫進 Saved/azr_late_shaders.txt（正式版也寫），下一包把名字補進名單 */
AZRWEATHERSHADERS_API void AzrPsoPlanLate(int32 Num, double Ms, double PlaySec);
