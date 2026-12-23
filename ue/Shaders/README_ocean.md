# 海面與參考島（UE 天氣實驗室的地面參考）

2026-12-22 起。**整批都還沒在 ROG 上編譯、執行過（未實測）**；雲端只跑了純 C++ 的單元測試（見最後一節）。

## 做了什麼

| 東西 | 檔案 | 說明 |
|---|---|---|
| 海面著色器 | `ue/Shaders/AzrOcean.ush` | 浪的位移、法線、粗糙度、白浪、海平面網格。材質 `M_AzrOcean` 的每個 Custom 節點只有一行，呼叫這裡的函式 |
| 海面演員 | `ue/Source/AzrWeather/Ground/AzrOceanActor.*` | 一整片**平的**海面（不用球面），鋪到 ±10,000 km；跟著鏡頭水平移動、對齊 8 m 格距；每格寫海面時間、網格原點、打包好的參數 |
| 參考島演員 | `ue/Source/AzrWeather/Ground/AzrIslandActor.*` | 開始時讀 `islands.bin`，建第一關一座島（預設最大的 El Hierro），分塊＋多層精細度＋裙邊 |
| 純 C++ 核心 | `ue/Source/AzrWeather/Ground/AzrGroundCore.*` | 高度取樣（Sim/AzrTerrain.cpp 的最小複本）、島嶼網格、海面網格、海浪表。不依賴 UE，g++ 測過 |
| 資產腳本 | `ue/Scripts/build_ground_content.py` | 建 `M_AzrOcean`、`M_AzrIslandTerrain`，在 `MPC_AzrWeather` 補 Ocean* 參數，關卡 `WeatherLab` 存在時放入島與海 |

### 海面

- **長浪**：網頁版 `WorldView.ts` 41.25 版的 14 道浪（同一份波長比例、方向、相位；浪座標的雜訊扭曲、浪群照網頁版），改成物理量：
  - 振幅依示性波高 Hs 正規化：4·sqrt(Σ A²/2) = Hs（g++ 統計驗證誤差 < 0.5%）；各道浪陡度相同；深水色散 ω² = g·k。
  - 鏡頭附近 ±1,584 m 內用 Gerstner 位移頂點（浪峰尖、浪谷寬）；水平位移比例夾到 Σ Q·k·A ≤ 0.9，面板範圍內最極端的設定也不會翻成迴圈（g++ 驗證 Jacobian > 0.4）。
  - 像素的法線用連鎖律算（含扭曲與浪群），跟頂點位移的高度場一致（g++ 驗證差 < 0.0001）。
- **短波紋**：16 道（10 m～0.5 m，重力–毛細波色散），只影響法線。網頁版用的是一張法線貼圖（`assets/sea/water_normal.jpg`），這裡改成程式產生（不用匯入貼圖）。
- **粗糙度（物理）**：Cox–Munk（1954）海面總斜率變異數 σ² = 0.003 + 0.00512·U（U 風速 m/s）。畫面上看得到的浪扣掉後，剩下「一個像素裡看不到的細浪」轉成 GGX 粗糙度：近處反光銳利、遠處變成一大片光路（網頁版是另外手做一條「光之路」，這裡由物理自然產生）。面板的 `OceanRoughness` 當最小值。
- **頻寬限制**：每道浪依相鄰像素的相位差淡掉（網頁版 41.12 版的做法），遠處、斜看不閃爍、不出摩爾紋。
- **白浪**：網頁版 41.25 版的公式。
- **海水**：預設用 UE 的 **Single Layer Water** 著色模型（水體的散射／吸收、透過淺水看到島的海底、螢幕空間／Lumen 反射）。找不到這個著色模型時腳本會退回 Default Lit，底色用 `OceanDeepColor`。
- **海平面網格**：網頁版 `CloudView.ts` 預覽器的格線（細線 1 km #6f8fa8、粗線 10 km #d8e8f4、約 1.2 像素寬、反鋸齒、遠處格子比像素小時平均成線的顏色）。2026-12-22 第四輪起預設照網頁（MPC `OceanGridWeb`＝1）：網格**只走自發光**，不再改海面的底色與 Opacity；顏色直接用十六進位÷255（#6f8fa8＝0.4353/0.5608/0.6588、#d8e8f4＝0.8471/0.9098/0.9569，在黑底上依線的覆蓋比例混），乘上 EyeAdaptationInverse（網頁的格線顏色是場景值，不受曝光影響），再乘遠景薄霧的衰減。`OceanGridWeb`＝0 退回舊做法（蓋在水面上的比例＝Opacity，外加一點自發光）。網格線的位置用「世界座標 − 網格原點」算，原點是兩種間距公倍數的格子角，所以線一定落在世界座標的整數倍上，原點晚一格也不會讓線移動。

### 參考島

- 高度：跟網頁版（`terrainHeightSigned` → `visualHeight`）逐位元相同（g++ 對 Sim/AzrTerrain.cpp 比對 42 萬點、網格頂點 148 萬個，全部相同）。
- 網格：高度圖每格（約 55 m）再切 2 份（約 27 m；網頁版約 46 m）。10×10 塊，每塊 8 層精細度（每格跨 1、2、4…128 個最細格），**讀取時全部建好**，執行中只切換顯示（不會「第一次出現才建立」）。
- 選層：每塊每層記錄跟最細層的最大高度差，換算到螢幕上 ≤ 0.5 像素才用比較粗的那層（看不出差別；不是降畫質）。往粗換有遲滯，往細換立刻換。
- 接縫：每塊每層四邊有往下垂的裙邊，深度 ≥ 兩邊誤差之和（g++ 對所有相鄰塊 × 所有層的組合驗證，縫全被蓋住）。
- 顏色：網頁版第一、二關的地表上色（沙灘 < 22 m、草地／森林、灌木、陡坡岩石、1,500 m 以上積雪、雜色、凹處遮蔽）烘進頂點色。網頁版另外疊的近距離細節貼圖沒有移植（待辦）。
- 位置：預設放在網頁版的世界位置（El Hierro 中心在網頁版 (−6000, −4000) m → UE (4000 m 北, −6000 m 東)），機位與網格線跟網頁版對得上。

## MPC 參數（`/Game/AzrWeather/MPC_AzrWeather`）

總表 `ue/Source/AzrWeather/Public/Core/AzrWeatherParamTable.h` 是面板參數的唯一來源（預設值在那裡改）；下面「總表」那幾個由導演程式每格寫入。海面演員每格把它們打包成材質用的向量。

| 名稱 | 單位 | 範圍 | 預設 | 誰寫 | 網頁版對應 |
|---|---|---|---|---|---|
| OceanWaveHeightM | m（示性波高 Hs） | 0～15 | 1【提案，總表】 | 總表 | 網頁版沒有物理浪高（只有法線強度 uSwell 0.9～2.0） |
| OceanWaveLengthM | m（最長那道浪的波長，其餘 13 道等比） | 1～500 | 263【提案，總表】 | 總表 | 網頁版最長 263 m（總表已改成 263） |
| OceanWaveDir | °（浪從哪個方位來，北 0、東 90） | 0～360 | 270【提案，總表】 | 總表 | 網頁版浪往東走 ＝ 從 270° 來 |
| OceanChoppiness | 倍（Gerstner 水平位移比例，自動夾到不翻成迴圈） | 0～2 | 0.6【提案，總表】 | 總表 | 無 |
| OceanRoughness | 最小粗糙度 | 0～1 | 0.05【提案，總表】 | 總表 | 無（網頁版是反射率 rf0 0.2） |
| OceanFoam | 白浪量 | 0～1 | 0.2【提案，總表】 | 總表 | uFoam：晴 0.35、多雲 0.55、黃昏 0.3、暴風 1.0 |
| OceanReflection | 倍（Specular = 0.25 × 這個；水的 F0 ≈ 0.02） | 0～2 | 1 | 總表 | 無 |
| OceanGrid | 開關 | 0／1 | 1 | 總表 | 預覽器網格（開）。**工作說明寫 OceanGridOn，總表已經用 OceanGrid，這裡跟總表** |
| OceanGridFineKm／OceanGridCoarseKm | km | 0.1～10／1～100 | 1／10 | 總表 | 1 km／10 km |
| OceanDeepColor（向量） | 線性 RGB | | 總表的 OceanDeepR/G/B | 導演程式 | 網頁版海水色 #1d5682（只有 Default Lit 退路用）。2026-12-22 起總表預設也是 #1d5682 的線性值 (0.0123, 0.0931, 0.2232)（原本 (0.01, 0.04, 0.07) 是【提案】，導演程式每格寫入時會蓋掉腳本的網頁值） |
| CloudWindSpeedMS | m/s | | | 導演程式 | 風速（決定 Cox–Munk 粗糙度與短波紋） |
| OceanTimeScale | 倍 | 0～ | 1 | 面板（總表沒有，待加） | 網頁版 waterSpeed：晴 1.0、多雲 1.25、黃昏 0.9、暴風 2.2 |
| OceanNormalStrength | 倍（1 ＝ 物理） | 0～4 | 1【提案】 | 面板（總表沒有，待加） | 網頁版把長浪法線放大 3 × uSwell 倍（看起來浪比較明顯，但不是物理） |
| OceanGridBrightness | 網格自發光亮度 | 0～ | 1（2026-12-22 起；舊 0.5，建置腳本會把 MPC 裡的舊預設 0.5 改成 1） | 面板（總表沒有，待加） | 網頁版的網格不受光（直接輸出顏色），1＝照網頁 |
| OceanGridWeb | 網格照網頁（只自發光） | 0／1 | 1 | 只在 MPC（不是總表參數） | 0＝舊做法（網格改底色與 Opacity） |
| OceanPhaseG | Single Layer Water 散射的方向性（−1～1，0 等向） | | 0.3【提案】 | 面板（總表沒有，待加） | 無 |
| OceanAbsorption（向量） | 吸收係數 RGB（見下） | | (0.0033, 0.0016, 0.0011)【提案：UE 文件的範例值】 | 面板（待加） | 無 |
| OceanScattering（向量） | 散射係數 RGB（同單位） | | (0.00004, 0.000164, 0.000316)【提案】 | 面板（待加） | 依網頁版海水色反推：散射／(散射＋吸收) ≈ #1d5682 的線性值 |
| OceanFoamColor（向量） | 線性 RGB | | (0.8, 0.84, 0.88)【提案】 | 面板（待加） | uFoamCol |
| OceanTimeSec | 秒 | | | 海面演員 | waterTime |
| OceanDisplaceRangeM | m | | 1,584 | 海面演員 | 無 |
| OceanPackWave／OceanPackShape／OceanPackGrid（向量） | 打包 | | | 海面演員 | 材質只讀這三個，少接很多線 |
| OceanGridOrigin（向量） | cm | | | 海面演員 | 網頁版 uCamMod |
| OceanSnapDeltaCm（向量） | cm（這一格海面跟著鏡頭跳了多少，沒跳＝0） | | 0 | 海面演員 | 無（給 TSR 的速度用，見下） |

吸收／散射的單位：UE 文件寫「倒數公尺」，但範例值 0.0033（紅）若當每公尺，水幾乎是透明的；當每公分則是 0.33/m，跟純水紅光吸收（約 0.34/m）一致。**實際單位不確定，要到 ROG 上看**。

其他【提案】的值（在演員或材質裡，不是 MPC）：海面中間方格半邊 1,600 m、格距 8 m、外圈每格放大 1.08 倍、鋪到 ±10,000 km（50,000 ft 看邊緣在地平線下 0.087°）；短波紋代表 Cox–Munk 斜率變異數的 6 成；島細分 2、每塊 128 格、容許誤差 0.5 像素、遲滯 0.75、裙邊餘量 2 m；地形粗糙度 0.92、Specular 0.35。

### 跳格與 TSR 的速度（審查修正，未實測）

- 海面演員跟著鏡頭以 8 m 為單位跳格。跳的那一格，引擎會以為整片海往回移了 8 m，TSR／運動模糊會在海面上拖出殘影。`ResetSceneVelocity` 在同一格移動時沒用（UE 論壇），所以改在材質裡處理：
  - 演員在 `FollowCamera` 算出這一格的跳格位移 `SnapDeltaCm`（只有真的跳才移動演員），每格寫進 MPC `OceanSnapDeltaCm`。
  - 世界位置位移（WPO）經過 **Previous Frame Switch**：「這一格」接原本的 WPO；「上一格」接第二個 WPO 節點，用（世界位置＋跳格位移、鏡頭相對位置＋跳格位移）算，再加上跳格位移。結果是上一格的頂點位置＝這一格同一點的位置，只剩浪本身的動作進速度。
  - 找不到 `MaterialExpressionPreviousFrameSwitch` 或接腳名稱（`CurrentFrame`／`PreviousFrame`，各試兩種寫法）時印【失敗】，退回直接接 WPO（跳格那一格會有一格殘影）。
- **海浪時鐘固定**：`AAzrOceanActor::SetOceanTime(秒, bFreeze=true)`，自動截圖用清單的 `ocean_time`（預設 0）把浪停在同一個時刻，同一機位每次拍都一樣。
- **海浪時鐘折回**（2026-12-22）：`OceanTime` 每 4 小時（`azr::ground::kOceanTimeWrapSec` 14,400 s【提案】）折回 0，寫進 MPC 的 float 精度保持 ≤ 0.001 s。浪的頻率沒有公倍數，折回那一格浪的樣子會換一次（每 4 小時一次，未實測看不看得出來）；網頁 `waterTime` 不折回。
- **LWC**：`CamRelCm`（頂點相對鏡頭）在材質圖裡用 LWC 精度相減後才送進 Custom 節點；`PosCm` 刻意用絕對世界座標（浪的相位要跟世界固定，不能跟鏡頭走），float 在 1,000 km 外約 8 cm 精度，對 1 m 以上的浪看不出來，但在幾千公里外短波紋（0.5 m）的相位會開始不準【未實測】。

## 執行順序

①編譯模組 → ②`build_weather_content.py`（建 MPC 時就把這個腳本的 `EXTRA_MPC_SCALARS`／`EXTRA_MPC_VECTORS`，含 `OceanSnapDeltaCm`，一起加進去）→ ③`build_ground_content.py`（海面、島材質，放進 WeatherLab）。新增海面要的 MPC 參數時，加在這個腳本的 EXTRA 清單，再重跑 ②。

## 未實測（全部要到 ROG 才知道）

- 整批 C++ 在 UE 5.9 + MSVC 14.50 能不能編譯；`AzrGroundCore.cpp` 用相對路徑 include `../../AzureRequiem/Sim/AzrIslandData.generated.h`（另一個模組的資料檔）在 UBT 下是否沒問題。
- `.ush` 在 GPU 上能不能編譯：雲端沒有 HLSL 編譯器，只用 g++ 加替身標頭（`tools/ue/ground_hlsl_shim.h`）把它當 C++ 編譯、測數學。HLSL 專屬的錯誤（型別隱含轉換、頂點著色器裡有用到 ddx 的函式雖然沒被呼叫、Custom 節點的參數名稱跟引擎巨集撞名）都可能出現。
- 多個 Custom 節點呼叫同一個 `AzrOcean_Surface`：預期 HLSL 編譯器會合併重複的運算，沒合併的話像素著色器會算 4 次浪（變慢，不影響畫面）。
- Custom 節點收到 LWC（大世界座標）的輸入時是否自動轉成 float（UE5 文件說會；腳本先在 LWC 精度下相減再傳入）。
- 三角形繞向（依引擎 `GenerateBoxMesh` 的寫法推的；萬一相反，兩個演員都有「反轉繞向」）。
- Single Layer Water：Opacity／Base Color 當「表層」（白浪、網格）的效果、吸收與散射係數的單位與預設值的實際顏色、是否支援 Emissive。
- `EyeAdaptationInverse` 節點的輸入名稱（腳本試三種寫法，都接不上就直接接 Emissive）。
- 粗糙度用物理值（0.35～0.6）時的觀感：可能比網頁版霧、反光散；面板的 `OceanNormalStrength`、`OceanRoughness` 可以調。
- 島的建置時間（雲端 g++ -O2 只算網格約 1 秒；加上交給 UE、建區段的時間在 ROG 上未量）、顯示卡記憶體（全部層共約 220 萬頂點、410 萬三角形）、換層時有沒有看得到的跳動。
- 腳本在 `-run=pythonscript` 無介面模式下能不能載入、存關卡（失敗會印「【失敗】」，請改在編輯器的 Python 主控台跑）。
- 和網頁版並排比較（同機位、同時刻）。

## 測試（雲端，g++）

```bash
sh tools/ue/ground_run.sh <暫存資料夾>      # 在 repo 根目錄；用完刪暫存資料夾
```

- `tools/ue/ground_test.cpp`：取樣與原版逐位元相同、網格無縫（最細層每條內部邊剛好兩個三角形、方向一致）、所有相鄰塊 × 層組合的縫被裙邊蓋住、繞向、裙邊朝外、法線（傾斜平面的解析解）、頂點色、選層、海面網格、Hs 統計、不翻成迴圈、`.ush` 的浪表與 C++ 逐項相同。
- `tools/ue/ground_shader_test.cpp`：把 `.ush` 當 C++ 編譯，測著色器本身：位移範圍、Jacobian、法線＝位移高度場的梯度、粗糙度、網格線位置、白浪。
- 真的 `islands.bin` 不在雲端：測試用 `tools/ue/synthBin.js` 的 C++ 版（同一個亂數）與幾種平滑的合成島。

## 遠景薄霧（2026-12-22 第四輪）

網頁 `DIST_HAZE`（地面、海面在遠處淡進天空色）搬進海面與島嶼材質，總表 `SkyDistHaze` 預設開（1）。著色器在 `ue/Shaders/AzrHaze.ush`，替代做法寫在檔頭：
- 光學深度：用平坦大氣的指數積分（Rayleigh、Mie 係數換成 UE 天空同等值；臭氧不算）。
- 網頁是「混進天空色」，這裡拆成「底色 × m」＋「加在 Emissive 的量」，在 UE 大氣透視之前加；灰色時和網頁完全相同，有顏色時最大差約 20%（g++ 測 < 25%）。
- 天空色用 View 的天空亮度節點（找不到時退回球諧天光）。
- 海面的 Single Layer Water 水體本身不能乘 m，只有表層（底色、反光、網格）乘到。
未實測：兩個節點在 UE 5.9 能不能用、接腳名稱、亮度有沒有乘預曝光。


## 海面 v2（2026-12-23）

設計、出處與 ROG 測試計畫見 `ue/docs/ocean-v2-design.md`。摘要：
- 總表 `OceanV2`（預設 1【提案】）切換 `M_AzrOceanV2`；設 0 用上面的舊海面，舊材質沒改。
- 離線 FFT 三層循環浪（`tools/ue/ocean_v2_bake.py` → `D:/Azure_Unreal/ue_import/ocean_v2`，PNG 不進 repo）＋ JONSWAP 執行時強度＋Jacobian 白浪＋離岸距離場（翠綠 → 約 100 m（328 ft）起轉藍，700 m（2,297 ft）全藍【提案】）。
- 著色器 `AzrOceanV2.ush`，CPU 測試 `ocean_v2_test.cpp`、`ocean_v2_shader_test.cpp`（`ground_run.sh` 會跑）。
- UE 5.9 全部未實測。
