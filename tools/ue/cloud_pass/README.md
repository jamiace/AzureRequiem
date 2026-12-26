# 自己寫的雲繪製步驟（azr.CloudPass）：核對與量速度

程式：`ue/Shaders/AzrCloudPass.usf`、`ue/Source/AzrWeatherShaders/`、導演程式的 `PushCloudPass()`。預設關（0＝引擎原本的畫法）；要 `azr.CloudVol 1`、真的太陽光才生效。C++ 有改，要重編；材質不用重建。

- 拍圖與速度：`-AzrShots=…/tools/ue/cloud_pass/shots_rog.json`（1920×1080、r.ScreenPercentage 100）。同一機位、時刻：`_old` 原本畫法、`_new` 每個像素都算、`_new_stride2` 每格算四分之一其餘沿用、`_nodetail` 不加小鼓包（只給量時間：和 `_stride2` 相減＝小鼓包花的時間，不是要換上去的樣子）、`_exact`／`_fast` 查差在哪。gpu_ms 在輸出的 json，只有獨占顯示卡時才算數。
- ProfileGPU 看兩段：`AzrCloudLight`（立體陽光資料，每格分批更新）、`AzrCloud`（畫雲）。
- 開關都是 `azr.CloudPass.*`，說明在主控台。`Stats 1` 會把每個像素平均取樣幾次寫進記錄，量速度時要關；`ExactLight 1` 不用立體陽光資料，照原本取 48 點，用來看差在哪。
- 陽光：直射一次的現場算（真的影子），散射兩次以上的讀 `VT_AzrVolSun`，式子同 `AzrVolSun_Media`（`SunVol.z`＝0 或沒有貼圖時退回兩階近似）。雲端試拍只裝幾份時設 `azr.CloudPass.SunFirst`。
- 天空拍攝（海面倒影、天光）的雲自己存六面，分 `SkyFrames`（64）格慢慢更新，引擎輪到雲時只疊上去；F-14 四周實景（`azr.F14Env`）的雲也由這裡畫，借用同一份陽光資料。`SkyCapture 0`＝天空拍攝改回引擎畫，`ShowSky 1`＝把六面圖鋪滿畫面來看。
- 遠處起伏小於雲邊寬度一成的小鼓包不讀（`AZRV_SEE`），差多少用 `tools/ue/cloud_vol/check_see.cpp` 量。
- `Stride` 預設 2（每格算四分之一，其餘沿用）。雲端連飛 45 格（640×360，邊轉邊滾）和全算的每格平均差約 1.2／255，沒看到拖影；1080p、進出雲、有飛機時還沒看過。
- 還沒做：雨天、霧天的高度霧沒有接（晴天沒有高度霧）。
- `Fast`（預設 1）：①雲面往外要細走的範圍照實際量到的縮小；②空的、很薄的地方走大步，一碰到濃的就收回來；③很薄的地方隔遠一點才算一次陽光（原本每 12 m 一次，雲底下每像素平均 80 次）。離線模擬（march.cpp，1080p 像素大小）透光平均差萬分之六以內；雲底下那格實拍（640×360）平均差 1.36／255、最大 20，差在雲邊一條細線。`Fast 0`＝原本密密地走，核對畫質用。
- `shots_fast.json`：`_fast`／`_slow` 對照、`_nodetail` 看小鼓包花多少、`under_fast_*km` 看縮短距離省多少（模擬 190→120 km 只省約 5～10% 的步數）。
- 雲會被核爆等事件改變（導演 12-26）：雲形只從 `AzrVol_Dist`、濃度只從 `AzrP_Den` 進來，局部改變時要一起重算 Aux、那一塊的立體陽光資料，並讓 `ReconCS` 放棄那一塊的上一格。
