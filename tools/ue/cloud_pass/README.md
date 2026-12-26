# 自己寫的雲繪製步驟（azr.CloudPass）：核對與量速度

程式：`ue/Shaders/AzrCloudPass.usf`、`ue/Source/AzrWeatherShaders/`、導演程式的 `PushCloudPass()`。預設關（0＝引擎原本的畫法）；要 `azr.CloudVol 1`、真的太陽光才生效。C++ 有改，要重編；材質不用重建。

- 拍圖與速度：`-AzrShots=…/tools/ue/cloud_pass/shots_rog.json`（1920×1080）。`*_old` 是原本畫法、`*_new` 是新的，機位、時刻完全一樣；其他尾碼一次只改一個開關。每張的 gpu_ms 在輸出的 json 裡，只有獨占顯示卡時才算數。
- ProfileGPU 看兩段：`AzrCloudLight`（立體陽光資料，每格分批更新）、`AzrCloud`（畫雲）。
- 開關都是 `azr.CloudPass.*`，說明在主控台。`Stats 1` 會把每個像素平均取樣幾次寫進記錄，量速度時要關；`ExactLight 1` 不用立體陽光資料，照原本取 48 點，用來看差在哪。
- 還沒做：雨天、霧天的高度霧沒有接（晴天沒有高度霧）；連續飛行的錄影還沒看過，尤其 `Stride 2`。
