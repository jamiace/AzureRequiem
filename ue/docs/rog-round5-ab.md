# ROG 第五輪 A/B 拍攝清單（2026-12-22）

> **2026-12-23：ROG 已拍完**，結果在 `web-to-ue-sky-mapping.md`「第五輪 ROG 實測」。以下是拍之前的清單，原文保留。

第五輪改的東西全部**未實測**（雲端沒有 UE，連編譯都沒做；C++ 測試只驗了數學）。這份是在 ROG 上要拍、要查的對照組。
規則和前幾輪一樣：固定機位、時間、曝光（`"exposure": "fixed"`），一次只改一項；背景拍、不開視窗搶焦點；不碰導演的 Chrome。
拍法、`params`／`cvars`／`exec` 的寫法見 `rog-round4-ab.md` 第 0 節。

## 0. 先做：可重現的拍攝（P0）

要先確認「同設定拍兩次逐像素相同」，後面的 A/B 差異才有意義（第四輪：跳過空層的差異和同設定重拍的雜訊一樣大，看不出結論）。

- 指令列加固定時間步：`-UseFixedTimeStep -FPS=30`（UE 指令列參數，未實測是否對 `-game` 有效）。
- 每張 JSON 都寫死：`"cloud_time"`、`"ocean_time"`（雲和海的時鐘）、`"exposure": "fixed"`、`"params": { "CloudWindKt": 0, "CloudSeed": 0 }`、`"settle_frames"` 至少 64（細節侵蝕抖動 64 格一循環，`CloudFrameIndex`）。
- TSR 會累積歷史：同一機位先 `settle_frames` 夠長再拍；必要時 `cvars` 加 `r.AntiAliasingMethod` 固定。
- 驗收：同一張 JSON 連拍 3 次，三張圖逐像素相同（或最大差 ≤ 1/255，寫出最大差與不同像素數）。**沒做到這一步，下面 E1 的「畫面不變」不能下結論。**

## 1. 第五輪新開關（預設值）

| 參數 | 預設 | 作用 |
|---|---|---|
| `CloudTopEarlyOut` | 1【提案】 | E1：沒有雲塔、而且在雲頂上界以上的點不算主雲層（材質輸出逐位元相同，C++ 證明，見第 6 節） |
| `SkyHazeMode` | 0【提案】 | 1＝takram 薄霧改用後製 `M_AzrWebHaze`（網頁的 a² 合成），UE 高度霧濃度設 0 |
| `SkyAerialLinearFix` | 0【提案】 | 1＝海面、島補成網頁的 `L·mix(1, T, g)＋S·g` |
| `OceanWebPreview` | 0 | 1＝海面照網頁雲預覽器（黑海、只剩網格） |
| `SkyLightCubemapRes` | 0（不改） | 天光擷取解析度（每面像素） |
| `SkyLightCaptureTimeSlice` | 0（不改） | 1＝`r.SkyLight.RealTimeReflectionCapture.TimeSlice 0`、2＝`1` |
| `CloudReflectionRayMax` | 0（不改） | `r.VolumetricCloud.ReflectionRaySampleMaxCount` |

改過的引擎設定，開關回 0 時會還原原本的值。天氣圖邊長不再寫死 512：`build_weather_content.py` 讀實際大小，不是正方形或 2 的次方會【失敗】。

## 2. 海面倒影的網點紋

機位：晴、多雲 1,000 ft（305 m）往下看海（第四輪 `cmp_` 那兩張）＋晴 10,000 ft 往下。每項一張，和 A（全預設）並排、放大 2 倍看網點。

| 項目 | B | 怎麼設 |
|---|---|---|
| 天光擷取不拍雲 | 關 | `"params": { "SkyLightCaptureClouds": 0 }`（網點消失＝網點來自擷取到的雲） |
| 擷取解析度 | 128、256、512 | `"params": { "SkyLightCubemapRes": 128 }`… |
| 擷取分格 | 關、開 | `"params": { "SkyLightCaptureTimeSlice": 1 }`、`2` |
| 雲反射取樣 | 0.25、4 | `"params": { "CloudReflectionSamples": 4 }` |
| 反射光線步數上限 | 16、256 | `"params": { "CloudReflectionRayMax": 256 }` |
| Lumen 反射關 | 關 | `"cvars": { "r.Lumen.Reflections.Allow": 0 }` |
| 海面法線 0 | 0 | 總表沒有這個參數（`OceanNormalStrength` 只在 MPC，海面演員可能每格寫）：先試 `"params": { "OceanRoughness": 1 }`；要真的法線 0 得暫改 MPC 預設值，拍完改回 |
| 反光 0 | 0 | `"params": { "OceanReflection": 0 }` |

## 3. 地平線的淡褐色細線

機位：晴 1,000 ft、10,000 ft 平視（第四輪看得到線的那幾張），地平線放大 2 倍。

| 項目 | B | 怎麼設 |
|---|---|---|
| 霧關 | 關 | `"exec": ["showflag.fog 0"]`（不會自動還原，下一張要 `showflag.fog 1`） |
| 藏海面（等效） | 黑海、沒網格 | `"params": { "OceanWebPreview": 1, "OceanGrid": 0 }` |
| 遠景薄霧（DIST_HAZE）關 | 關 | `"params": { "SkyDistHaze": 0 }` |
| 大氣透視表深度 | 96（UE 預設）、300 | `"cvars": { "r.SkyAtmosphere.AerialPerspectiveLUT.Depth": 300 }` |
| 海面反光 0 | 0 | `"params": { "OceanReflection": 0 }` |
| 薄霧做法 | 0、1 | `"params": { "SkyHazeMode": 1 }` |
| 大氣透視線性補償 | 0、1 | `"params": { "SkyAerialLinearFix": 1 }` |

## 4. 30,000 ft 往下看，海和島太亮、偏藍

機位：晴、多雲 30,000 ft（9,144 m）往下 35°；網頁預覽器同機位一張（Claude 自己的瀏覽器，不動導演的 Chrome）。

| 項目 | B | 怎麼設 |
|---|---|---|
| 海面照網頁預覽器 | 1 | `"params": { "OceanWebPreview": 1 }`（和網頁 `?cloudview=1` 比，兩邊都是黑海＋網格） |
| 體積霧關 | 關 | `"cvars": { "r.VolumetricFog": 0 }` |
| 霧關 | 關 | `"exec": ["showflag.fog 0"]` |
| 島的天光 | 0、0.5 | `"params": { "SkyLightIntensity": 0 }`（天光是藍色主要來源；只看島的變化） |
| 大氣透視線性補償 | 1 | `"params": { "SkyAerialLinearFix": 1 }`（理論上遠處地面變亮、散射光變少；C++ 合成大氣測試：允許負 Emissive 時和網頁式子相差 1.6e-6，不允許時最多差 2.8 倍 → 先看記錄檔有沒有「沒有允許負的 Emissive 屬性」的【失敗】） |
| 薄霧做法 | 1 | `"params": { "SkyHazeMode": 1 }` |

## 5. 近處全精度的 4 km 邊界

`CloudPreciseNearKm` 4（預設）、8、50，飛進雲（`seq_frames` 120、`seq_speed` 250）。看 4 km 處有沒有一圈明暗交界或條紋重新出現；50＝全部高精度（最慢，當參考）。同時記 `stat gpu` 的雲時間。
另外在 `SkyAerialMode` 2 下拍雲的高品質大氣透視 `"cvars": { "r.VolumetricCloud.HighQualityAerialPerspective": 0 }` 與 `1` 各一張（晴 30,000 ft 平視看遠雲；CVar 名稱照 UE 5 的寫法，5.9 是否同名未實測，記錄檔若沒有這個 CVar 就寫「未實測」）。

## 6. E1（雲頂提早結束）：畫面不變＋時間

C++（`tools/ue/cloud_parity_test.cpp` E1 段落，7 種預設天氣格點 813,967 點＋120 組隨機天氣 240 萬點）：上界從沒低於實際雲頂（最小餘裕 −8.5e-8，是 float 進位，遠小於 0.002 的餘裕）；跳過的點完整計算主雲層全是 0；沒跳過的點、材質輸出 55 萬次和關掉時逐位元相同。

保守密度要算的點裡，提早結束的比例（C++ 估計，不是 GPU 時間）：

| 天氣 | 視線 10,000 ft | 視線 30,000 ft | 往太陽 65° | 垂直 |
|---|---|---|---|---|
| 晴 積雲 | 0.0% | 15.0% | 21.2% | 15.4% |
| 晴 雲塔 | 0.0% | 0.3% | 0.0% | 0.0% |
| 晴 好天 | 0.1% | 94.7% | 83.2% | 60.9% |
| 晴 零星 | 0.0% | 52.7% | 50.8% | 36.0% |
| 多雲 | 2.3% | 15.8% | 20.6% | 14.7% |
| 暴雨 | 0.0% | 10.3% | 17.0% | 11.3% |
| 晴 有風 | 0.0% | 15.5% | 20.5% | 13.8% |

→ 10,000 ft 平視幾乎沒有幫助；高空往下、雲影圖（往太陽）才可能省時間。

ROG 要做：
1. 先做第 0 節。
2. 畫面：12 個機位 `CloudTopEarlyOut` 0／1 各一張，要逐像素相同（GPU 的 smoothstep、exp 和 C++ 不一定一樣，所以這一步一定要拍）。不同就把預設改回 0 並回報。
3. 時間：晴 30,000 ft 俯視、晴 10,000 ft 平視，A→B→A→B 三輪（共 12 次），每次 `"exec": ["stat gpu"]` 記雲與雲影圖的毫秒數，取中位數。單一測試獨占電腦時才算數。
4. `profilegpu` 拆解：同機位 A、B 各一次，看 `VolumetricCloud`、`CloudShadow`、`EmptySpaceSkipping` 各自的時間。

## 7. 要在 UE 5.9 原始碼確認的（雲端沒有原始碼）

- `ShouldUseComputeCloudEmptySpaceSkipping`（VolumetricCloudRendering.cpp）：開啟條件是什麼（CVar `r.VolumetricCloud.EmptySpaceSkipping`、材質要不要有保守密度輸出、哪些平台），我們的材質有接保守密度，看它在我們的設定下到底有沒有開。
- 雲影圖與雲自身陰影的迴圈（VolumetricCloud.usf）：每一步是不是先讀保守密度、是 0 就跳過主材質。是的話 E1 對雲影圖也有效；不是的話 E1 只對主視線有效。
- `PostProcessMaterial.usf`：Scene Color After DOF 位置的 `PostProcessInput0` 是否已除 PreExposure、Emissive 輸出是否要自己乘回 `View.PreExposure`（`M_AzrWebHaze` 目前是「輸入已除、輸出乘回」，照 `M_AzrWebTonemap` 的經驗推的）。錯了整片會亮或暗一個曝光倍率。
- Surface 材質的 `bAllowNegativeEmissiveColor`（Python 名稱 `allow_negative_emissive_color`）存不存在、對 Opaque 有沒有效。

## 8. 回報要寫

每項：A／B 檔名、看到什麼（放大 2 倍的地平線、網點）、`stat gpu` 毫秒數與條件（是否獨占）、哪些沒拍到（寫「未實測」）。E1 不是逐像素相同就直接回報、預設改 0。
