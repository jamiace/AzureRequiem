# 各種天空的光線與顏色：離線試算（全部是【提案】）

不開 Unreal，先用公開的大氣模型算出天空、海平線、雲、海大概是什麼顏色，淘汰不行的。**這是預測，最後以 Unreal 實拍為準。**

- `recipes/*.json`：每種天空選中的一組參數。
- 並排圖（參考圖、預測、色塊、四種手段）在共用資料夾 `Azure_Requiem/ue_cloud_out/天空光色/`，不放 repo。
- `ue_sky.py` 模型；`skies.py` 每種天空想要的顏色；`fit.py` 找參數；`export.py` 出 json、並排圖、過渡檢查；`pick.json` 留哪一組。
- 重跑：`NUMBA_NUM_THREADS=1 python fit.py <代號> <暫存夾>`，再 `python export.py <暫存夾> <輸出夾>`（要 numpy、numba、scipy、pillow）。

## json 怎麼套

`SkyAtmosphere`、`DirectionalLight`、`PostProcess` 底下就是 UE 元件的屬性名稱，寫的是**元件最後拿到的值**。套用時要先跳過 `AzrWeatherDirector.cpp` 依太陽高度另外改的那幾項，不然會改兩次：
`DuskLift`（曝光、對比、瑞利）、`SkyOzoneAt`、`RealMie`、`SkyHorizonK`、`RealAerialK`、`LowSun`（日光顏色、雲的日光、飽和度、亮部飽和度、ExpandGamut）、`RealDuskEV`、`SkySpectralFix`、高空收曝光。

| json | 專案裡對應 |
|---|---|
| RayleighScattering × Scale | 顏色和倍率分開設（白天的 `SkyRealHorizon`、`SkySpectralFix` 已經乘進去） |
| MieAbsorptionScale | 現在寫死是 `SkyRealMie ÷ 9`，要能分開設；MieScattering 的顏色也要能設 |
| OtherAbsorptionScale | `SkyOzone` |
| GroundAlbedoLinear | `SkyGroundAlbedo`（線性值；元件要 sRGB） |
| DirectionalLight.Intensity／LightColor | 現行 120,000 lux 與網頁日光色，沒有改 |
| CloudScatteredLuminanceScale | `SunCloudLight` 乘上顏色。**絕對值不能照抄**，見下面 |
| FixedEV100、AutoExposureBias | 固定曝光 12.743（和現行相同），bias 是總和 |
| ColorGainShadows／ColorSaturationHighlights 等 | 同名的 UE 後製屬性；純數字＝三色同值 |
| Material.CloudAmbient、CloudAmbientColor | 雲暗面吃到的天光倍率與顏色，在雲材質乘。只給方向和比例 |
| Material.OceanReflection | 同名參數。現行 0.4 是日落海面發黑的原因之一，日落要到 0.9 以上 |

沒寫到的用 UE 預設。高度霧維持關閉，沒有加任何一層霧或薄靄。

## 可信度

和現有 Unreal 截圖對過兩張（用當時大致的參數；截圖的確切版本參數沒有紀錄可對，所以是粗略對照）：

| 位置 | 截圖 | 試算 |
|---|---|---|
| 正午 1,000 ft，海平線的米灰 | (230,230,225) | (229,230,232) |
| 正午，天空上段 | (69,133,195) | (79,153,217) |
| 日落，太陽旁海平線的死黃 | (254,222,41) | (248,197,0) |
| 日落，天空上段 | (54,74,109) | (66,75,112) |

- 天空、海平線：可以拿來淘汰。天空上段算出來比截圖亮約一成。
- 雲：只有粗估，沒有算雲的形狀和內部散射。只看冷暖和明暗順序，倍率一定要在 Unreal 裡再調。
- 海：外海深水的粗估，沒有波浪、太陽倒影光帶、近岸翠綠。
- 沒有算泛光、暗角、雲影、光柱。米氏濃的那幾組，光柱會比較明顯，畫面也可能比預測灰。
- 大氣模型是照公開論文重寫，沒有和引擎原始碼逐行對過；色調映射是照引擎的公式重寫。
