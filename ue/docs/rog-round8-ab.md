# ROG 第八輪 A/B 拍攝清單（2026-12-22，黑海的顏色、暮光的島、月光雲影）

第八輪改的東西全部**未實測**（雲端沒有 UE，連編譯都沒做；C++、Python 只驗了數學，著色器的算式用 g++ 當 C++ 編譯後比對過）。
拍法、`params`／`cvars`／`exec` 的寫法見 `rog-round4-ab.md` 第 0 節；可重現拍攝照第五輪（`-AzrAlign=192`、固定時間步、風 0、`"exposure": "fixed"`）。
一次只改一項、背景拍、不碰導演的 Chrome。`MoonWebGround`（月光照地面，約 9,000 lux）**沒有改**，等導演決定。

## 0. 先跑

1. 編譯 AzrWeather。新檔：`Private/Core/AzrWebSkyHazeTable.inc`（網頁 hzC 查表，約 310 KB，`tools/ue/sky_horizon_check.py --export` 產生）。
2. 重跑 `build_weather_content.py`：MPC 多 1 個純量（`MoonCloudShadowK`）、11 個向量（`SkyHazeWeb0`～`8`、`GroundWebAmbientSky`、`GroundWebAmbientGround`），新材質 `M_AzrMoonCloudShadow`（Light Function）。
   記錄檔要看「月光雲影材質」那一行；有【失敗】要回報（特別是「找不到 MaterialDomain.MD_LIGHT_FUNCTION」「月光雲影材質編譯錯誤」）。
3. 重跑 `build_ground_content.py`：海面、島材質的薄霧多一個「天空色（網頁查表／UE 節點）」節點；島材質多「網頁夜間環境光」（Emissive）。
4. 要先查的 UE API：`ULightComponent::SetLightFunctionMaterial`、`SetLightFunctionFadeDistance`、`SetLightFunctionDisabledBrightness`；
   高度霧屬性 `FogCutoffDistance`（找不到只警告一次）；Light Function 材質裡 `World Position`、`Camera Position` 節點可不可以用。

## 1. 第八輪新開關

| 參數 | 預設 | 作用 |
|---|---|---|
| `SkyHazeSkySource` | 1【提案】 | 薄霧（網頁 DIST_HAZE）的天空色 hzC：1＝網頁查表（和網頁同一套 Bruneton 表、同一個角度：地平線上 2.0045°，依鏡頭高度、太陽仰角、和太陽的水平夾角內插）；0＝UE「Sky Atmosphere View Luminance」節點（＝第七輪） |
| `FogSkyCutoffKm` | 0（關） | A/B 用：UE 高度霧不畫在比這更遠的地方（`FogCutoffDistance`）。天空像素深度是無限遠 → 設 15,000 時天空不吃霧、地面海面照舊 |
| `SkyGroundNightAmbient` | 1【提案】 | 網頁黃昏到夜裡的半球環境光（skyLight.ts sceneLights 的 HemisphereLight）加在島上（Emissive）。白天＝0（UE 天光已經有）；乘 1 − ambDay，ambDay＝smoothstep(−6°, 8°, 太陽仰角)。0＝第七輪 |
| `MoonCloudShadow` | 1 | 月光的雲影（網頁 45.24 版有）：Light Function 掛在月光上，亮度 × (1 − K × smoothstep(0.07, 0.3, sin 月亮仰角) × (1 − e^(−光學深度)))，K＝雲影濃度 `SunCloudShadowStrength` × 月光權重。光學深度＝往月亮每步 ≤ 200 m、最多 64 步、只取天氣圖粗密度【提案】。0＝第七輪（拿掉 Light Function） |

## 2. 黑海偏暗（1,000 ft，UE (0,3,13)、網頁 (0,13,39)）

**雲端數字確認的（`tools/ue/sky_horizon_check.py`）**
- 網頁天空（Bruneton 表）和 UE 天空（Hillaire 2020 照我們給 UE 的大氣參數用 Python 重做）在 1,000 ft、地平線上 2° 幾乎一樣：網頁 (236,249,255)，UE 模擬 (239,250,254)；UE 亮度 ×0.95、B/R ×0.96。5°～60° 也只差 1～5%。
- 排除：網頁米氏外插（影響 < 1%）、HG 對 Cornette–Shanks 相位（< 1%）、光譜補正（方向對）。
- 所以**大氣參數不是原因**。實拍 UE 天空 (255,255,244)、節點值 (237,239,224) 偏黃，比模擬黃很多 → 差的是模擬裡沒有的東西。

**懷疑、沒有證明的**（按可能性）
1. UE 天空 LUT 的解析度在地平線附近不夠（`SkyViewLut` 192×104，地平線那一帶內插到地面那一側）。
2. 高度霧蓋在天空像素上（網頁的薄霧在天空不畫；UE 霧是 ·a、網頁 takram 是 ·a²）。
3. 曝光或色調映射在接近白色處把藍色壓掉（255 已經飽和）。

**這一輪的修正**：`SkyHazeSkySource` 1 讓海面、島的薄霧直接用網頁的天空色（照網頁算出來的，和 UE 天空無關），黑海的色相應該回到網頁的 220° 左右。
**還是要講清楚**：第七輪拍到 UE 的海和天空的比例（線性）大約只有網頁的 1/4.5，和天空色無關；`sea_colour_check.py` 的模型裡兩條管線只差 1%，所以「海整體偏暗」的原因還沒找到，換天空色**不一定**會變亮。

| 拍 | 看什麼 |
|---|---|
| 晴 13:00、1,000 ft、往下 35° 與平視，`SkyHazeSkySource` 0／1 | 黑海中央與地平線下 1° 那一列的 RGB、色相（網頁 (0,13,39)、220°）。只改這一項時天空、雲不應該變（差 0） |
| 同機位 `SkyHazeDebug` 1，`SkyHazeSkySource` 0／1 | 1＝海面顯示網頁天空色，應接近 (231,244,253)；0＝UE 節點 (237,239,224) |
| 關雲、平視，`FogSkyCutoffKm` 0／15000 | 天空地平線上 2° 的 RGB：15000 變藍＝懷疑 2 成立 |
| 關雲、平視，`cvars` `r.SkyAtmosphere.FastSkyLUT 0`（名稱未確認，找不到就跳過） | 天空不經過 LUT：變藍＝懷疑 1 成立 |
| 同機位，`cvars` `r.SkyAtmosphere.SkyViewLUT.Height 512` 之類（名稱未確認） | 同上，LUT 解析度 |

## 3. 日落後到月光開始前島全黑（18:24、18:48、05:42）

**雲端確認的**：網頁這段時間地形靠半球環境光（HemisphereLight）照亮，強度 0.36 × 0.8 × π（夜晚值）× 天氣、顏色往夜色 0x192a46（天空）／0x142437（海）混。
UE 這段時間天光只有很暗的夜空（第七輪：島 (1,32,24)→(4,36,30)），所以全黑。換成 UE 照度約 307 lux（＝月光照地面 9,000 lux 的 3.4%）；黃昏時乘 1 − ambDay，太陽 8° 以上是 0。

**發現（沒有搬）**：網頁在平面地形另乘一個補償 gk（WorldView.ts:2348，晴天基準 1.408）：夜裡約 ×1.5、白天約 ×0.69。UE 沒有這一項，白天也沒有。要不要搬需要和網頁實際地形並排看。

| 拍 | 看什麼 |
|---|---|
| 晴，18:24、18:48、05:42、22:00，往下 35° 島中央，`SkyGroundNightAmbient` 0／1 | 0＝第七輪全黑；1＝看得到山形、偏藍。22:00 月光已經開始，1 只加一點 |
| 晴 17:12、13:00，`SkyGroundNightAmbient` 0／1 | 13:00 必須差 0（白天 MPC 是 0）；17:12（太陽約 10°）也應該差 0 |
| 18:00～19:00 每 6 分鐘一張（`SkyGroundNightAmbient` 1） | 島的亮度要連續，不能某一格跳 |

## 4. 月光雲影（網頁 45.24 有，UE 第七輪沒有）

**雲端確認的**（`cloud_parity_test` 第 7 項）：K 0、月亮太低（sin 仰角 < 0.07）、點在雲頂以上都＝1；結果在 [1 − K, 1]；
和同一個粗密度 512 步細算比：平均差 0.0073、99% 的點差 ≤ 0.153、最大差 0.66（2,800 點；雲邊擦過的少數光線）。
沒有用 3D 雜訊（和 `CloudMoonMarch` 1 同一種近似）【提案】：影子位置跟雲的大塊分布一致，邊緣比網頁圓、可能略濃。

| 拍 | 看什麼 |
|---|---|
| 多雲 22:00、10,000 ft 往下 35°，`MoonCloudShadow` 0／1 | 1＝島和海上有雲影、位置在雲往月亮反方向的投影；0＝第七輪 |
| 晴 22:00 同機位 0／1 | 晴天積雲少，影子小塊 |
| 13:00 同機位 0／1 | 必須差 0（白天沒有掛 Light Function） |
| 多雲 22:00，`stat gpu` 0／1 | Light Function（Lights）多幾 ms（每個被月光照的像素最多 64 次天氣圖取樣；不是獨占量測要註明）。太貴的話可以改步數（`AZR_MOON_SHADOW_STEP_M`、`AZR_MOON_SHADOW_MAX_STEPS`） |

## 5. 不要做

- 不改 `MoonWebGround`、`SunIntensity`、曝光的預設值（導演決定）。
- 效能數字不是獨占量測時，只能寫「參考」。
