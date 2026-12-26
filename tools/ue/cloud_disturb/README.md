# 遊戲事件（核彈…）推開固定立體雲

導演 12-26 22:46：「雲會受到核彈等影響去改變，你可以參考網頁版本的程式碼／你現在做的雲，將來都要受到這些遊戲互動」。

狀態：離線原型。`AzrCloudVol.ush`＋`AzrCloudDisturb.ush` 用 slang 編過；**沒在 Unreal 編過、沒在遊戲裡飛過、顯示卡多花多少時間沒量**。

## 做法
烤好的雲（S、V、D、G0、G1）不改。讀雲之前先把座標換成「被推開以前在哪裡」，再把洞裡的雲面往裡削。
- `ue/Shaders/AzrCloudDisturb.ush`：換座標、削、雲環。只看「現在」的四個向量，沒有時間、不看鏡頭、不記上一格。
- `ue/Source/AzrWeather/Public/Core/AzrCloudDisturb.h`：時間曲線（遊戲和離線同一份）。`NukeDisturb()`＝洞、`NukeFire()`＝火光。
- 接在 `AzrCloudVol.ush` 的 `AzrVol_Uvw`、`AzrVol_Dist`、`AzrVol_Den`、`AzrVol_FineP`、`AzrVol_Haze`。雲、往太陽取樣、雲影圖、海面、機身霧、進雲判定都經過這幾個函式，所以看到同一個洞。
- 沒有事件（`AzrDisN`＝0）時算式和以前一樣，只多判斷。

## 接進 Unreal 要做的
1. 每支讀雲的著色器、材質節點一開始呼叫 `AzrDis_Set(A0, B0, A1, B1)`；有火光時再 `AzrDis_SetFire(位置, 顏色)`，打光時把 `AzrVol_Fire(m)` 加到 `o.Sky`。
2. 導演程式放事件清單（最多兩顆，最新的放 [0]）。爆心存「世界位置 − 引爆那一刻的風位移」，洞才跟著雲飄。
3. 烤好的圖用 `AzrVol_Uvw`；每格現算的格子（Tau0、Tau1、現算的 VolSun）用 `AzrVol_Uvw0`，它們算的時候雲已經被推開，再換一次會重複。
4. 事件頭 36 秒，現算的格子和雲影圖要先更新洞邊；沿用上一格畫面的地方，洞邊不要沿用。
5. 沒有立體資料的雲（地平線假雲、上層雲）乘 `AzrDis_Keep(東, 北)`。
6. 不可以直接讀 S 判斷附近有沒有雲，要用 `AzrVol_Dist`。

## 網頁版有的雲互動（main f641988，47.22）和 Unreal 的對應
| 網頁版 | 數值 | 程式 | Unreal |
|---|---|---|---|
| 核彈推開雲 | 洞半徑 R＝22,500·tanh(1.1·√(衝擊波² − 雲底高差²)/22,500) m，衝擊波＝2,400·t^0.72 m；外緣 1.8R＋1,500 m | `NukeFX.ts` `hole()`、`cloudBlast.ts` | 同式子 |
| 恢復 | 36 秒開始、63.8 秒完成，原來的雲淡入 | `NukeFX.ts` | 時間相同，改成從每朵中心長回來；推開的位移再用 600 秒慢慢回去【提案】 |
| 雲環 | 加濃 0.7·e^(−t/20)＋0.3；抬高最多 850 m | `cloudBlast.ts` | 數值相同，兩端夾在雲層內 |
| 往外推 | 全部讀回爆心（推 1.0） | `cloudBlast.ts` | 推 0.35【提案】，不然洞邊的雲被橫著拉長 |
| 最多兩顆 | 雲洞取最新兩顆，火光取最強一顆 | `main.ts` `updateNuke` | 相同 |
| 雲影、往太陽取樣 | 用同一個洞 | `VolumetricSky.ts`、`linear.ts` `uCsNk` | 自動 |
| 火光照亮雲 | 閃光 e^(−t/.76)、餘光到約 45 秒；距離 19.5 km 剩一半 | `NukeFX.ts`、`BlastLight.ts`、`VolumetricSky.ts` | `NukeFire`、`AzrVol_Fire` |
| 機身雲霧在洞裡消失 | 同一個洞 | `VolumetricSky.ts` 位置探針 | `AzrVol_Haze` 自動 |
| 畫面沿用上一格 | 洞在擴大時（45 秒內）少沿用 | `fastChange` | 要接，見上面第 4 點 |
| 核爆整個畫面偏橘 | 調色，照火光強弱 | `post.setGrade` | 還沒做（不是雲的事） |
| 爆炸、飛彈尾焰照亮雲 | 1.2 km 內，只加光、不推雲 | `VolumetricSky.ts` `uCloudPLGain` | 還沒做。可以走同一個「加到 Sky」的地方 |
| MPBM | 只有火球和光，**網頁版沒有推開雲** | `Effects.ts` `mpbm` | 照網頁版不推；要推只要多放一個小的事件 |
| ANZU 雲頂 V 形尾流 | 長 30.5 km、起點半寬 495 m；一條貼在雲頂的帶子，不改雲 | `StingrayView.ts` `CloudWake` | 還沒做。高度固定 20,000 ft，現在的雲層頂只到 5,308 m（17,400 ft），要先有那一關的雲 |
| ANZU 現身前推開雲 | 只剩訊號，42.12 起畫面和聲音都拿掉了 | `Stingray.ts` `s2push` | 不用做 |

## 工具
- `still.py`：畫一格。`python3 still.py <雲> <輸出> w30k 15 --light live`
- `check_step.cpp`：跨步會不會跨過被推開的雲。
