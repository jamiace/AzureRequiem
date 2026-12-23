# 海面 v2 設計（2026-12-23）

> 狀態：程式與 CPU 測試已完成；**UE 5.9 全部未實測**。開關 `OceanV2`（預設 1【提案】），設 0 回到舊海面（`M_AzrOcean`，一行都沒動）。
> 自己定的數值都標【提案】；導演給的只有「離岸約 100 m 開始由翠綠轉藍」（`OceanV2ShallowM = 100`）。

## 0. 基準參考（先看整體，再看細節）

- **主參考：GTA6 海灣**：`/mnt/project-files/ue_cloud_refs/gta6_clouds.jpg`。
  - 下半張的海，近岸是翠綠色。
  - 往外很快轉成深藍，到海平線是乾淨的深藍。
  - 海面沒有鏡面感，看得到大小兩層起伏。
  - 太陽反光碎成一片亮點，不是一整塊白。
- **外海參考（還沒有，請導演選）**：
  - 候選一：NOAA Photo Library 的外海照片（公有領域）。
  - 候選二：導演自己挑的授權照片，最好一張是從飛機往下看（約 10,000 ft（3,048 m）），一張是低空逆光。
  - 拿到之前，外海的「浪感」只能靠 Tessendorf／JONSWAP 的物理數值，不能當成「好看」的證據。
- 驗收的標準是「並排看會不會讓人想停下來看」，不是數值對。每一輪都和參考圖同構圖並排（見第 6 節）。

## 1. 做法一句話

用離線 FFT（Tessendorf 2004）先算好三層會循環的海浪動畫，存成 Volume Texture（第三軸是時間）。執行時：

- 依天氣的風速、風區（fetch）和湧浪，用 JONSWAP 算每層的強度。
- 用離岸距離場決定水色、淺水衰減和碎浪。

整個海用一個 Single Layer Water 材質畫完。

## 2. 為什麼這樣做（調查結果）

| 選項 | 結論 | 出處 |
|---|---|---|
| UE Water 外掛（Water Body Ocean） | 到 5.3 仍標 Experimental；浪只有 Gerstner 加總（預設 16 個波），大範圍會看出重複、沒有 Jacobian 白浪 | [Water Waves 文件](https://dev.epicgames.com/documentation/en-us/unreal-engine/simulating-waves-using-the-water-waves-asset-in-unreal-engine)、[論壇：何時脫離 Experimental](https://forums.unrealengine.com/t/when-the-water-will-stop-being-experimental/1400911) |
| 執行時 GPU FFT（Compute Shader） | 效果最好，但要寫 RDG 外掛，且手機與冷開編譯風險高 | [OceanPro UE5 拆解](https://forums.unrealengine.com/t/oceanpro-nine-weeks-building-an-ocean-simulation-in-ue5-with-technical-breakdown/2838315)（JONSWAP＋3 層 FFT＋Jacobian 泡沫＋Single Layer Water）、[EasyWaterscape](https://digitalproduction.com/2026/07/14/easywaterscape-brings-fft-water-to-ue5/) |
| **離線 FFT 烘成循環動畫（採用）** | 頻譜一樣是 FFT、一樣有 Jacobian；執行時只取樣貼圖，沒有 Compute。雲已經在用「PNG 圖集 → Volume Texture」，流程現成 | [Tessendorf 2004 課程筆記](https://jtessen.people.clemson.edu/reports/papers_files/coursenotes2004.pdf)、[GodotOceanWaves](https://github.com/sebbasim/GodotOceanWaves)（層疊、TMA、Jacobian 泡沫累積） |
| 頻譜與方向分布 | JONSWAP（受風區限制）＋湧浪峰、cos^2s 方向分布 | [Horvath 2015, Empirical Directional Wave Spectra](https://cdn.shopify.com/s/files/1/0134/1131/9867/files/EmpiricalDirectionalWaveSpectra_DigiPro2015_Jun20_2015_Optimized.pdf) |
| 水色 | Single Layer Water 的散射、吸收單位是 1/m；文件範例吸收值是 0.0033／0.0016／0.0011 | [Single Layer Water 文件](https://dev.epicgames.com/documentation/en-us/unreal-engine/single-layer-water-shading-model-in-unreal-engine) |
| 浪峰透光（SSS） | Atlas 的近似式：背光時浪峰透出綠藍光 | [Atlas GDC 2019](https://gpuopen.com/gdc-presentations/2019/gdc-2019-agtd6-interactive-water-simulation-in-atlas.pdf) |
| 淺水與岸邊 | 用深度快取；水深小於約半個波長時，浪開始衰減；岸邊加泡沫 | [Crest：Shallows and shorelines](https://crest.readthedocs.io/en/stable/user/shallows-and-shorelines.html) |
| 遊戲水面的整體觀念 | 層疊、遠處把細浪換成粗糙度、泡沫 | [j111m：Water in modern games](https://j111m.github.io/posts/Ocean) |
| 細分曲面 | UE5 拿掉了 tessellation；Nanite 位移不適合會動的海面，所以沿用現有的 LOD 網格加 WPO | [論壇：UE5 位移與細分](https://forums.unrealengine.com/t/displacement-and-tessellation-in-ue5/271175) |

## 3. 每個目標怎麼做到

1. **長浪、中浪、細紋三層**
   - 三層的尺寸 L 是 2399／199.3／16.73 m，各管約 600–50、50–4.2、4.2–0.7 m 的波長。
   - 層與層之間用 ln k 的分割權重交接，加起來剛好是 1，不會重複也不會缺。
   - 浪峰有水平位移（choppy），所以浪峰尖、浪谷寬。
2. **不像鏡子**
   - 看不到的細浪不會消失，而是用 Cox–Munk 斜率變異量換成 GGX 粗糙度：R = √√(沒解析到的變異量)，最低 `OceanV2MinRough` 0.03【提案】。
   - 這樣太陽反光會碎成一片亮點。
3. **沒有指紋圈、看不出重複**
   - 每層再疊一份縮小成 0.7937 倍的副本，時間乘 √0.7937，符合 Froude 相似。
   - 兩份用 0.55·L 尺度的雜訊混合，並做變異量補償，混合後亮度不會忽明忽暗。
   - 長浪另外乘一個 7.3 km 尺度的浪群起伏。
   - CPU 測試：相隔一個週期的相關係數從 0.87 降到 0.44。
4. **浪峰亮、有透光、有太陽亮點**
   - 法線用位移後曲面的正確公式（M⁻¹∇h）。
   - 浪峰透光用 Atlas 的式子，加在 Emissive；背光是正光的 6 倍，強度 `OceanV2CrestSSS`。
5. **風大有白浪**
   - Jacobian 小於門檻就是白浪。門檻由 Monahan 的覆蓋率公式反推，所以白浪面積和風速相符。
   - 再用晚 0.7 秒的 J 拖出白浪尾巴。遠處換成平均覆蓋率。
6. **岸邊碎浪**
   - 島的 Actor 用精確 EDT 算出有正負號的離岸距離場，解析度 1024，外擴 3,000 m（9,843 ft）。
   - 沿離岸方向加一道往岸推的浪：λ 34 m（112 ft），越靠岸越尖，範圍 1.5–260 m（5–853 ft）。
   - 碎浪帶有泡沫和上沖泡沫，強度 `OceanV2Surf`、`OceanV2ShoreFoam`。
7. **跟著天氣變**
   - 七種天氣各有湧浪比例、風區、碎浪、透光的覆寫值（見 `AzrWeatherParams.cpp`）。
   - 雷雨時風區 300 km、碎浪 1.8、白浪 ×1.3。
   - 霧天浪最小。
   - 舊的「真實外觀 Hs 至少 2 m」限制只在 `OceanV2 = 0` 時生效。
8. **水色：近岸翠綠，約 100 m 起轉藍**
   - 散射和吸收從淺水組（現有的翠綠）過渡到深水組（網頁 Tq = 0 的深藍）。
   - 用 smoothstep，從 `OceanV2ShallowM` = 100 m（328 ft）（導演給的）到 `OceanV2DeepM` = 700 m（2,297 ft）【提案】。
   - 碎浪帶的水比較混濁。
   - 每層浪依水深衰減：smoothstep(0, 0.35·代表波長, 水深)。

## 4. 依高度的 LOD

| 高度 | 看得到什麼 | 做法 |
|---|---|---|
| 1,000 ft（305 m）以下 | 三層浪、白浪、碎浪 | WPO 位移用第 0、1 層；細紋只畫在法線上 |
| 約 10,000 ft（3,048 m） | 長浪紋理、白浪點、岸邊顏色帶 | 依像素大小選 mip；細層換成粗糙度 |
| 約 30,000 ft（9,144 m） | 太陽反光的形狀和大塊色差 | 幾乎只剩粗糙度和水色；白浪換平均覆蓋率 |

WPO 只在距離 `RangeM` 以內做，遠處網格不動。

## 5. 成本估算（未實測）

- 顯示卡記憶體約 155 MB：六張 RGBA16F Volume，含 mip。
- 原始 PNG 共 139 MB，放在 `D:/Azure_Unreal/ue_import/ocean_v2`，**不進 repo**。
- 烘焙約 9 秒（雲端 CPU 量的）。
- 像素著色器每點約 12 次 3D 取樣（3 層 × 2 份 × A、B），外加 1 次岸邊貼圖。
- 頂點著色器約 8 次。
- 估計比舊海面重，實際毫秒數要在 ROG 獨占時量。

## 6. ROG 測試計畫

準備：
1. `python tools/ue/ocean_v2_bake.py D:/Azure_Unreal/ue_import/ocean_v2`，寫出 6 張 PNG 和 `ocean_v2.json`。
2. 在 UE 跑 `ue/Scripts/build_ground_content.py`，會建出 `M_AzrOceanV2`。
3. 看 Output Log：Custom 節點的額外輸出、VS 裡的 Texture Object、`world_position_shader_offset` 屬性名。這三項在雲端都沒驗證過。

拍照（同一機位，每張都和 GTA6 海灣並排，`OceanV2` 0 和 1 各拍一張）：

| # | 機位 | 看什麼 |
|---|---|---|
| 1 | 1,000 ft（305 m）往下 35°，晴天正午 | 三層起伏、沒有鏡面、沒有指紋圈 |
| 2 | 1,000 ft 往海平線，晴天 | 反光碎成亮點、海平線乾淨 |
| 3 | 1,000 ft 對著島，離岸 0–1,000 m（0–3,281 ft） | 翠綠在約 100 m（328 ft）開始轉藍、700 m（2,297 ft）全藍；碎浪不是同心圓 |
| 4 | 低空逆光（太陽 15°） | 浪峰透光、亮點 |
| 5 | 1,000 ft 雷雨 | 白浪多、浪大、碎浪強 |
| 6 | 10,000 ft（3,048 m）往下 35° 與往海平線 | 細紋理、看不出重複 |
| 7 | 30,000 ft（9,144 m）往下 35° 與往海平線 | 反光形狀、沒有格子或重複 |
| 8 | 低空平飛 ≥10 秒錄影 | 浪的循環接縫（5.2／18.0／63.4 秒）、遠處有沒有「呼吸」 |
| 9 | 獨占、全螢幕測速 | V1 與 V2 的毫秒數差 |

畫面關卡、回歸對照照 CLAUDE.md 第 3.6、3.7 條；海面會刻意變，`expected.json` 要列出所有看得到海的機位。

## 7. 已知風險（全部未實測）

- Volume 的 mip 也會把時間平均掉，遠處可能慢慢「呼吸」（第 8 項）。
- 時間是線性內插，細紋的斜率可能有輕微脈動。
- 細紋層 5.2 秒循環，可能看得出來。
- 時間每 4 小時歸零一次，那一瞬間可能跳一下。
- 碎浪是沿離岸方向的單一波，CPU 示意圖在 4 km 外看得到一圈圈的紋，**可能就是導演討厭的「指紋圈」**；要在第 3 項確認，必要時加大相位雜訊或降低 `OceanV2Surf`。
- CPU 示意圖（`tools/ue/ocean_v2_preview.py`）的雷雨白浪在 1,000 ft 看起來偏少；物理覆蓋率 4.45% 是對的，但「好不好看」要在 UE 判斷。
- 示意圖的光照、霧都是簡化的，30,000 ft 那張整片灰，那是示意霧的問題，不代表 UE 的樣子。**示意圖不給導演。**
- Single Layer Water 的 Emissive 單位、透光亮度要在 UE 對照調。
- 離岸距離場用暫時性的 Texture2D 建立，要確認 PIE 和打包後都存在。

## 8. 檔案

- 烘焙：`tools/ue/ocean_v2_bake.py`（`--selftest`、`--check-ush`）
- 著色器：`ue/Shaders/AzrOceanV2.ush`
- 執行時：`AzrGroundCore.*`（JONSWAP、Monahan、EDT 離岸場）、`AzrOceanActor.*`（換材質、寫參數）、`AzrIslandActor.*`（建離岸貼圖）
- 參數：`AzrWeatherParamTable.h`（`OceanV2*`），各天氣在 `AzrWeatherParams.cpp`
- 材質建置：`ue/Scripts/build_ground_content.py`（`build_ocean_v2`）
- 測試：`tools/ue/ocean_v2_test.cpp`、`ocean_v2_shader_test.cpp`、`ocean_v2_shim.h`（由 `ground_run.sh` 執行）
