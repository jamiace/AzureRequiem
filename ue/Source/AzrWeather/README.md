# AzrWeather：雲與天氣模擬系統（UE 5.9 C++ 模組）

2026-12-22 雲端盲寫（雲端沒有 UE、沒有 Windows、沒有顯示卡）。**UE 那一半全部未實測**：要到 ROG 整批編譯、開起來才知道。
不依賴 UE 的純 C++（日月位置、參數、JSON、天氣轉換、空拍機飛行、截圖清單）在雲端用 g++ 測過，結果見最後一節。
架構文件：[ue/docs/weather-system-design.md](../../docs/weather-system-design.md)。

## 模組與檔案

| 位置 | 內容 |
|---|---|
| `ue/Source/AzrWeatherShaders/` | 小模組（LoadingPhase **PostConfigInit**），只做一件事：`AddShaderSourceDirectoryMapping("/Project/AzrWeather", ue/Shaders)`。材質的 Custom 節點用 `#include "/Project/AzrWeather/AzrCloud.ush"` |
| `ue/Source/AzrWeather/` | 本模組（LoadingPhase Default）：導演、空拍機、HUD、面板、自動截圖、GameMode。依賴 Slate、SlateCore、RenderCore、ProceduralMeshComponent（給 `Ground/` 用） |
| `Public/Core/`、`Private/Core/` | 純 C++（不 include 任何 UE 標頭）：`AzrSunMoon`（日月）、`AzrWeatherParamTable.h`（**全部參數的總表**）、`AzrWeatherParams`（預設、夾範圍、內插、JSON、內建預設、時鐘、天氣轉換、雲層上下界）、`AzrWeatherMpc`（MPC 名稱）、`AzrDroneCore`（空拍機）、`AzrShotList`（截圖清單）、`AzrJsonLite`（JSON）、`AzrWebSky`（網頁天空與光照的換算公式：日光顏色、大氣透射、霧、曝光，2026-12-22） |
| `Public/AzrWeatherParamNames.h` | 全部參數與 MPC 參數的 TCHAR 名稱（UE 端）；名稱的唯一來源是上面兩份總表 |
| `ue/Config/AzrWeather_MPC.json` | MPC_AzrWeather 的參數清單檔（由程式產生；`tools/ue/run-weather-tests.sh` 檢查和程式一致） |
| `ue/Config/DefaultEngine.ini`、`DefaultInput.ini`、`DefaultGame.ini` | 預設地圖 `/Game/AzrWeather/Maps/WeatherLab`、GameMode、EV100 曝光範圍、天光即時擷取、F1／F9 不被引擎除錯鍵吃掉、截圖資料夾 |

**和原本計畫不同的地方【提案】**：設計文件寫「AzrWeather 模組 LoadingPhase = PostConfigInit」。我把著色器路徑對應拆成獨立的 `AzrWeatherShaders` 小模組：PostConfigInit 時 Engine 的 UObject 類別還沒載入，放 Actor 類別的模組在這個階段載入有啟動失敗的風險；Epic 自己的外掛也是把著色器路徑放在只依賴 RenderCore 的小模組。如果要合回一個模組，把 `AzrWeatherShaders` 的 StartupModule 搬進 AzrWeather、uproject 改 PostConfigInit 即可（未實測哪一種會出問題）。

## 類別

- **AAzrWeatherDirector**（天氣導演）：持有 A、B 兩組參數；每格：時間流動 → 天氣轉換內插 → 算日月位置 → 套到場景 → 寫 MPC。
  - 找關卡裡現有的 Sky Atmosphere、Directional Light（標籤 `AzrSun`／`AzrMoon`；沒標籤時第一盞當太陽、第二盞當月亮）、Sky Light、Exponential Height Fog、Volumetric Cloud、Post Process Volume（無邊界的那個）；沒有就自己生成。
  - 太陽：Atmosphere Sun Light index 0；月亮：index 1，照度 = 月光照度 × 月亮受光比例。日月在地平線下 10° 以下關燈【提案】（大氣透射本來就是 0，只省陰影計算）。
  - Sky Light 開即時擷取（天空＋雲）。霧含體積霧。體積雲：層的上下界由 `CloudLayerExtent` 算（見參數表下方），取樣品質由面板控制；開「逐樣本大氣透射」（`SetbUsePerSampleAtmosphericLightTransmittance(true)`：雲塔高處與低處照到的太陽顏色不同，斜陽時才對）；地面反照率＝0.3（網頁 `GROUND_ALBEDO`）×`CloudGroundBounce`，以 sRGB 的 FColor 設給雲（`SetGroundAlbedo`）。
  - **平地放在球形大氣裡**：Sky Atmosphere 改成「星球中心在元件位置」（`PlanetCenterAtComponentTransform`），每格把元件放在相機正下方 (相機 X, 相機 Y, −地球半徑)（移動超過 100 cm 才更新）。這樣不管飛多遠，腳下永遠是球頂、天空與地平線和原點一樣，不會飛到幾百公里外看到大氣「斜掉」。
  - 遠景大氣透視：UE `AerialPerspectiveViewDistanceScale`＝`SkyAerial`×0.85。網頁是 mix(1, 透射, g)＋散射×g，g＝aerial×0.85；UE 是把距離乘 s；兩者一階展開相同，s＝g。光學深度大時（遠山、雨天）兩者會分開，要並排校正【提案】。（直接設 1 約是網頁 4 倍的霧，是外觀改動，要導演決定，沒做。）
  - 月亮：太陽仰角 > 0 時月亮不投影（白天月光被日光蓋過，省一盞陰影燈的計算）；日月方向只在有變時才設（時間流動為 0 時不會每格讓虛擬陰影貼圖失效）。
  - 曝光：`PostExposureMode` 固定時，直方圖上下限都設同一個 EV100、適應速度 20（等於鎖死）；自動時照原本範圍。
  - 後製：自動曝光（直方圖，EV100 範圍）或固定 EV100、白平衡、Bloom、鏡頭光暈、暗角、飽和度／對比／Gamma／增益、底片顆粒。
  - 只有參數有變的元件才呼叫設定函式（避免每格重建渲染狀態）；日月方向只在變了才設。
- **AAzrDronePawn**（空拍機）：飛行邏輯逐行移植網頁 `src/render/FreeCamera.ts`（純 C++ `AzrDroneCore`）。高度 0～50,000 ft（15,240 m）；地板 = 腳下地面（往下打一條線，沒打到就是海面 0）＋2 m（網頁也是 +2 m）。相機的水平視角每格由網頁的垂直 60° 依畫面比例換算。
- **AAzrWeatherHUD**：左上文字（Canvas＋Slate 預設字型，含中文後備字型）。開場前 3 格用幾乎透明的字（alpha 0.004）把所有會出現的中文字（`Private/AzrUiText.h`：總表的名稱、單位、網頁對應、分類、選項、預設、天氣，加上面板與 HUD 固定字）在 HUD 與面板用的字級各畫一次，讓字型快取先建好，之後第一次出現的字不會卡一下。另顯示 GPU 時間、整格時間與雲的成本估計；GPU 時間 > 250 ms【提案】或成本估計 > 3【提案】時加一行紅字警告。**只警告，不自動降任何設定**（導演規則：不為效能降畫質）。
- **SAzrWeatherPanel**（F1）：Slate 面板，從總表自動產生（新增參數只要改總表一行）。數值文字有快取（值沒變就不重排字串）；上方一行顯示雲的成本估計，超過警告值變紅。滑桿上限沒動。
  - 成本估計（`CloudCostEstimate`，【提案】）＝畫面取樣倍數 ×（0.5＋0.5×陰影取樣倍數×陰影追蹤 km／50）×√(追蹤最遠 km／300)，預設值＝1。只是相對值，跟 ROG 實際 GPU 時間的關係未實測。
- **AAzrShotRunner**：命令列自動截圖。
- **AAzrWeatherGameMode**：空拍機＋HUD；開始時找或生成天氣導演；有 `-AzrShots` 時生成自動截圖。

## 操作

| 鍵盤 | 手把 | 動作 |
|---|---|---|
| W／S | 左搖桿前後 | 前後（鍵盤沿視線，抬頭往前就往上；手把維持水平，和網頁相同） |
| A／D | 左搖桿左右、L1／R1 | 平移 |
| E／Q | 右搖桿上下 | 升降（速度 0.7 倍，和網頁相同） |
| 滑鼠、← → | 右搖桿左右 | 轉向（方向鍵 75°/秒） |
| 滑鼠、↑ ↓ | L2 抬頭、R2 低頭 | 仰俯（方向鍵 60°/秒，±89.5°） |
| V | View（Back）鍵 | 速度段 ×1 → ×4 → ×20 → ×100 → ×300 → ×1500 → ×1（×1＝時速 20 公里；起始 ×100） |
| Shift | L3 | 速度 ×4 |
| 1～6 | | 固定機位：1 低空 1,000 ft（305 m）近景（往下 35°）、2 低空遠景（地平線）、3 中空 10,000 ft（3,048 m）近景、4 中空遠景、5 高空 30,000 ft（9,144 m）近景、6 高空遠景。位置都在原點上空、朝北【提案】 |
| F1 | | 參數面板開關（開著時滑鼠用來拖滑桿，不轉視角） |
| F9 | | 截圖存到 `D:/Azure_Unreal/ue_shots/AzrShot_日期_時間.png`（`DefaultGame.ini` 的 `ScreenshotDir`，或命令列 `-AzrShotDir=`） |
| H | | 顯示／隱藏說明 |

輸入用 PlayerController 直接讀按鍵狀態（`IsInputKeyDown`、`GetInputAnalogKeyState`、`GetInputMouseDelta`），不建 Enhanced Input 資產：網頁 FreeCamera 本來就是每格讀按鍵狀態，這樣對照最直接、不依賴任何 .uasset【提案】。

### 面板（F1）

- 每個參數一條滑桿：中文名稱、數值、單位（ft 後面括號附公尺）；名稱後面有「＊」的是【提案】預設值；滑鼠停在一列上會顯示識別名與網頁版對應。
- 分類可摺疊（時間、天氣預設展開）。
- 按鈕：**存檔**／**讀檔**（名稱框裡的名字，`Saved/AzrWeatherPresets/<名稱>.json`；讀檔也找 `ue/Config/WeatherPresets/<名稱>.json`）、**A/B 切換**（兩組即時切換；時間與地點兩組共用【提案】，只比較畫面設定）、**複製到另一組**、**重設為預設**、**內建預設**下拉＋套用（平滑轉換）、截圖、關閉。
- 改「天氣」那條滑桿＝換天氣：套該天氣的預設，天氣相關參數在「天氣轉換時間」秒內平滑轉過去（轉換中照樣可以拖其他滑桿）。讀檔、重設、A/B 是立即的。

### 預設檔格式（JSON）

```json
{ "format": "AzrWeatherPreset", "version": 1, "name": "我的晴天",
  "params": { "TimeYear": 2026, "TimeHour": 13, "CloudCoverage": 0.4, "...": 0 } }
```
沒寫到的參數保留目前的值；不認得的鍵、不是數字的值會略過並記在記錄檔；超出範圍會被夾住。也接受直接是 `{ "CloudCoverage": 0.4 }` 的物件。

### 內建預設

- 天氣：`clear` 晴（＝預設值＝網頁雲型 v2 晴天）、`cloudy` 多雲（網頁 cloudy）、`overcast` 陰【提案】、`rain` 雨（網頁 storm）、`thunderstorm` 雷雨【提案】、`fog` 霧【提案】。網頁的「黃昏」是時刻不是天氣，用時間調。
- 網頁的 11 種晴天樣貌（`src/render/skyMood.ts`，數值照抄）：`mood_cumulus`、`mood_towering`、`mood_fair`、`mood_veil`、`mood_cirrus`、`mood_alto`、`mood_clear`、`mood_crisp`、`mood_hazy`、`mood_broken`、`mood_isolated`。
- 內建預設只改天氣相關參數（表裡「天氣」欄打勾的）；時間、地點、取樣品質、調色不動。

## 自動截圖

```
UnrealEditor.exe D:\Azure_Unreal\AzureRequiem\ue\AzureRequiem.uproject /Game/AzrWeather/Maps/WeatherLab -game -windowed -ResX=1920 -ResY=1080 -AzrShots=D:/Azure_Unreal/ue_shots/list.json -AzrShotDir=D:/Azure_Unreal/ue_shots/run1
```
- `-AzrShots=` 給清單檔路徑（相對路徑從 `ue/` 算起），或 `bookmarks`（六個固定機位，晴、13:00），也可以直接給 JSON（命令列裡的引號、空白麻煩，建議用檔案）。
- 清單格式見 `Public/Core/AzrShotList.h` 開頭的註解：每張 `name`、`pos_ft` [X 北, Y 東, 高度]、`yaw`（羅盤方位）、`pitch`（往下為負）、選填 `time`、`date`、`preset`、`cloud_time`、`ocean_time`（海浪時鐘，秒，預設 0）、`settle_frames`、`exposure`（`"fixed"`／`"auto"`）。清單最外層可寫 `"exposure"`（預設 `"fixed"`）與 `"max_wait_seconds"`（預設 600）。
- 每張：套預設（立即）、時間停住、雲的演變時鐘固定在 `cloud_time`、海浪時鐘固定在 `ocean_time`（兩者預設 0，每次拍的雲和浪一樣）、曝光預設固定（`PostExposureMode`＝固定 EV100；自動曝光會因為上一張的亮度而不同，同一機位兩次拍的不一樣）、機位，並在瞬移那一格和第一個等待格各下一次 `SetGameCameraCutThisFrame`（TSR、運動模糊、自動曝光的歷史不帶到下一張）。
- 等待：至少 `settle_frames`（預設 120 格）且 4 秒【提案】，之後還要等「著色器編譯、PSO 預快取、貼圖串流」三項都是 0，再連續 30 格都是 0【提案】才拍；最多等 `max_wait_seconds`，超時照拍但記 `wait_timed_out`。
- 截圖（不含 HUD、面板）→ 檔案大小連續不變、而且 PNG 結尾是 `IEND` 才算寫完（最多 30 秒）→ 下一張。
- 全部拍完寫 `shots_result.json` 並結束程式。每張記：檔名、成功與否、`bytes`、`settle_frames`、`wait_total_s`、`ready_after_s`（三項歸零花了幾秒）、`write_s`、開始等待時的 `pending_shaders`／`pending_pso`／`pending_streaming`、`wait_timed_out`、`exposure_fixed`、`ocean_time`、`cloud_time`。

## MPC_AzrWeather 參數

資產路徑 `/Game/AzrWeather/MPC_AzrWeather`（`DefaultGame.ini` 的 `WeatherMPCPath`）。完整清單（含預設值）：`ue/Config/AzrWeather_MPC.json`。
導演每格寫入；MPC 資產裡少了哪個名稱會在記錄檔警告一次。

- **純量（總表 MPC 欄打勾的，名稱＝識別名、值＝面板的值、單位照表）**：全部 `Cloud*`（主雲層、高積雲、卷雲、風、演變、種子）與 `Ocean*`。
- **純量（導演算出來的）**：`CloudLayerBottomKm`、`CloudLayerHeightKm`（UE 雲層上下界，km）、`CloudTimeSec`（演變時鐘，秒，已乘 `CloudEvolution`；在演變的週期 12,500 秒繞回）、`CloudWindOffsetXM`／`CloudWindOffsetYM`（風把天氣圖吹走的累積位移，m，X 北 Y 東；不繞回：天氣圖的雜湊週期約 2.8×10¹⁰ m，沒有實用的週期可繞，用 double 累加，float 到 1×10⁷ m 才差 1 m，20 kt 要吹約 6 天）、`CloudNoiseShiftXM`／`CloudNoiseShiftYM`（3D 雜訊貼圖跟風走的位移，m；在雜訊貼圖的週期 5,000 m 繞回，畫面完全相同）、`CloudWindSpeedMS`、`SunElevationDeg`、`SunAzimuthDeg`、`MoonElevationDeg`、`MoonAzimuthDeg`、`MoonIllumination`、`SkyNight`（0 白天～1 太陽在地平線下 12° 以下；沒有材質在用）、`SkyWeatherBlend`（天氣轉換進度）。第七輪（網頁夜空，`M_AzrNightSky`）：`SkyNightWeb`（網頁的夜晚程度 1 − ease((sin 太陽仰角＋0.15)/0.49)）、`SkyNightToLum`（網頁畫面值 → UE 亮度＝2^(EV100 − 曝光補償)）、`SkyNightSpin`（時刻×π/12）、`SkyNightStarK`／`SkyNightGalaxyK`（星星、銀河清晰度 × 暮光）。
- **向量**：`SunDirection`（指向太陽的單位向量 X 北 Y 東 Z 上，W＝仰角）、`MoonDirection`（W＝受光比例）、`CloudWindDirection`（風往哪裡吹的水平單位向量，Z＝風速 m/s）、`OceanDeepColor`、`SunGroundIlluminance`（海平面水平面的日光照度 lux，雲的地面反光用）。第七輪：`MoonCloudLight`（網頁月光照雲 uMoonCol × 太陽照度 ÷ 1.7505，W＝往月亮的步數上限 3）、`CloudNightAmbient`（網頁夜間雲的環境光 (0.012, 0.021, 0.034) × 夜晚程度 × `SkyNightToLum`）。`MoonDirection` 在 `MoonWebSchedule` 開時是網頁的月亮（太陽 11.1 小時後的位置，W＝1）。
- 雲材質（`AzrCloud.ush`）與海面材質（`AzrOcean.ush`）用的名稱由 `ue/Scripts/build_weather_content.py` 建 MPC 時一起加（先加這份清單，再加 `build_ground_content.py` 的 `EXTRA_MPC_SCALARS`／`EXTRA_MPC_VECTORS`，例如海面的 `OceanSnapDeltaCm`）；腳本執行順序見 `ue/Shaders/README.md`。高度一律 ft（…Ft）。
- `Sun*`、`Moon*`、`Sky*`、`Fog*`、`Post*` 的面板參數直接套到 UE 元件，不進 MPC。
- **網頁照搬（2026-12-22）**：天空、日光、雲的天光與地面反光、霧、曝光、色調映射的每一項和網頁版的對照（照搬／換算公式／UE 做不到）見 [ue/docs/web-to-ue-sky-mapping.md](../../docs/web-to-ue-sky-mapping.md)。

## 座標與單位

- UE +X＝北、+Y＝東、+Z＝上；海平面 Z＝0；Sky Atmosphere 的地面在 Z＝0（平的海面、地面、網格；大氣模型本身是球，照設計文件可以用）。
- 方位角從北順時針（0 北、90 東）；風向、浪向是「從哪裡來」。
- 面板的高度一律 ft（括號附公尺）；UE 元件需要的 km／cm 在導演裡換算。

## 日月位置

- 太陽：NOAA Solar Calculator 公式（＝Meeus《Astronomical Algorithms》第 25 章低精度法）＋NOAA 大氣折射。
- 月亮：Meeus 第 47 章（經度、距離、緯度各 60 項）＋第 22 章低精度章動＋第 40 章站心視差；受光比例 Meeus 第 48 章；ΔT 用 Espenak & Meeus 2006 多項式。
- 預設北台灣 25.03N、121.56E、UTC+8；日期預設 3 月 20 日（春分）【提案】：網頁的太陽模型是赤緯 0°（春分），這樣 13:00 的太陽高度最接近網頁。

## 參數表

「天氣」欄打勾＝天氣預設會改、換天氣時平滑轉換；「MPC」欄打勾＝每格寫進 MPC。預設值後面有【提案】的是我定的（網頁沒有對應值，或單位不同無法直接換算），等導演用面板調好再貼回。
此表由 `weather_params_test --dump-md` 從總表產生。

UE 雲層上下界（`CloudLayerExtent`）：下界＝最低雲底（雲最低、一般雲底取低者）往下 1,500 m（4,921 ft），至少 150 m（網頁 `cloudLowerEdge` 同一做法，雲底漸變不會被切平）；上界＝雲塔、高積雲頂（量 > 0）、卷雲頂（量 > 0）取最高，再加 300 m（984 ft）【提案】，再加「平地補償」＝追蹤距離²／(2×地球半徑)（追蹤距離＝`CloudTracingMaxKm` 150 km → 1.77 km；第六輪起鏡頭在一般雲頂以上時用 `CloudTracingHighKm` 300 km → 7.08 km，見 `azrw::CloudTraceHigh`）：Unreal 內建的雲層範圍是球殼，我們的世界是平的；視線往地平線走 300 km 時，球殼比平面低了這麼多，不補的話遠方雲頂會被切掉（網頁是平的，沒有這個問題）。補償隨 `CloudTracingMaxKm` 即時重算（原本寫死 7,100 m）。晴天預設：150 m 到約 18,070 m（約 59,300 ft；其中 1.77 km 是平地補償，補償帶裡沒有雲，只是讓追蹤不被切；高空模式約 23,380 m）。



#### 時間

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `TimeYear` | 年 |  | 整數 | 1900～2100 | 2026 |  |  | 網頁：沒有日期（太陽用春分近似，見 AtmosphereCycle.solarLighting） |
| `TimeMonth` | 月 |  | 整數 | 1～12 | 3【提案】 |  |  | 【提案】3 月 20 日＝春分，和網頁的太陽模型（赤緯 0°）最接近 |
| `TimeDay` | 日 |  | 整數 | 1～31 | 20【提案】 |  |  | 【提案】同上 |
| `TimeHour` | 時刻 | 時 | 連續 | 0～24 | 13 |  |  | 預覽器固定 13:00 |
| `TimeRate` | 時間流速 | 倍 | 連續 | 0～3600 | 0 |  |  | 預覽器 0（時間停住）；遊戲裡 8 倍（導演 12-27：約真實世界的 6～10 倍） |
| `TimeLatitude` | 緯度 | ° | 連續 | -90～90 | 25.03 |  |  | 北台灣（設計文件）；網頁太陽模型用 24° |
| `TimeLongitude` | 經度 | ° | 連續 | -180～180 | 121.56 |  |  | 北台灣（設計文件） |
| `TimeUtcOffset` | 時區 | UTC+時 | 連續 | -12～14 | 8 |  |  | 台灣 UTC+8 |

#### 光照（太陽、月亮）

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `SunIntensity` | 太陽照度（大氣頂） | lux | 連續 | 0～2e+05 | 120000【提案】 |  |  | 網頁不是物理單位（曝光 10 的相對值）；【提案】UE 物理單位 |
| `SunWeatherScale` | 太陽強度倍率（天氣） | 倍 | 連續 | 0～2 | 1 | ✓ |  | 晴天樣貌 sunK（預設 1） |
| `SunDiskAngle` | 太陽視直徑 | ° | 連續 | 0～5 | 1.6071 |  |  | 網頁 aerial.sunAngularRadius＝0.004675×3（半徑，弧度）→ 直徑 1.6071°（40.7 版放大三倍；亮度兩邊都是總照度不變）。UE 這個值同時決定陰影的柔邊寬度 |
| `SunDiskBrightness` | 太陽圓盤亮度倍率 | 倍 | 連續 | 0～1 | 1【提案】 |  |  | 【提案】1＝原樣；只改看得到的圓盤，不改照明。圓盤比天空亮一千倍以上，雲透 1% 也還是全白；調低後薄雲處才會變暗、變柔 |
| `SunWebColor` | 日光顏色用網頁的大氣頂光譜 | 開關 | 開關 | 0～1 | 1 |  |  | 開＝顏色 (1, 0.8939, 0.8777)（three-atmosphere solar_irradiance×SUN_SPECTRAL_RADIANCE_TO_LUMINANCE）、不用色溫；強度÷0.9153（亮度不變）。關＝用下面的日光色溫 |
| `SunCloudShadowStrength` | 地面／海面雲影濃度 | 0～1 | 連續 | 0～1 | 0.78 | ✓ |  | CS_K（WorldView.ts：晴 0.78、多雲 0.4、雨 0.2；沒列的天氣 0.6）× 太陽高度 smoothstep(0.07, 0.3, sin 仰角)（linear.ts cloudShadow）→ UE CloudShadowOnSurfaceStrength |
| `SunCloudShadowOnAtmosphere` | 雲影投在大氣（光束） | 0～1 | 連續 | 0～1 | 0 | ✓ |  | 網頁 lightShafts 關（applyQuality）→ 0；UE 預設 1 |
| `SunCastCloudShadow` | 雲影 | 開關 | 開關 | 0～1 | 1 |  |  | 網頁 SHADOW_DIR.on＝開 |
| `SunManual` | 手動太陽位置 | 開關 | 開關 | 0～1 | 0 |  |  | 網頁沒有；關＝依日期時刻經緯度計算 |
| `SunManualAzimuth` | 手動太陽方位角 | ° | 角度 | 0～360 | 180 |  |  | 0＝北、90＝東 |
| `SunManualElevation` | 手動太陽仰角 | ° | 連續 | -20～90 | 45 |  |  |  |
| `MoonIntensity` | 月光照度（滿月） | lux | 連續 | 0～2 | 0.3【提案】 |  |  | 網頁 MOON_LIGHT.k 0.1 是相對值；【提案】真實滿月約 0.1～0.3 lux，乘上受光比例 |
| `MoonDiskAngle` | 月亮視直徑 | ° | 連續 | 0～5 | 0.52 |  |  | 真實約 0.52° |
| `MoonDiskBrightness` | 月盤亮度倍率 | 倍 | 連續 | 0～20 | 1【提案】 |  |  | 【提案】UE AtmosphereSunDiskColorScale |
| `MoonWebSchedule` | 月亮照網頁（位置、亮度、顏色） | 開關 | 開關 | 0～1 | 1 |  |  | 第七輪：開＝月亮位置＝太陽 11.1 小時後的位置（網頁 uNightMoon＝solarLighting(時刻＋11.1)，整夜都在、不分月相），月光照地面、照雲照網頁的倍率（MoonWebGround、MoonWebCloud），月光顏色 (0.55, 0.68, 1.0)，月光不進 UE 大氣（不把夜空照亮，月盤由夜空球畫）；關＝真實月亮（星曆、月相 × MoonIntensity、色溫 MoonTemperature、進 UE 大氣）＝第六輪 |
| `MoonWebGround` | 月光照地面（網頁倍率） | 倍 | 連續 | 0～2 | 0.24 |  |  | 網頁 MOON_GROUND 0.24（WorldView.ts:72）＝白天直射光（晴天 sunIntensity 1.78）的 0.24 倍 × 月光權重（太陽 −6°～−12°、月亮高度、陰雨 ×(1−0.8×PostWebStorm)，skyLight.ts moonLight）。換成 UE 照度【提案】：× UE 太陽在 25° 的地面照度（azrw::WebMoonGroundLux），太陽 120,000 lux 時約 9,000 lux（真實滿月 0.1～0.3 lux；網頁曝光固定，月光要這麼亮畫面才和網頁一樣） |
| `MoonWebCloud` | 月光照雲（網頁倍率） | 倍 | 連續 | 0～4 | 0.1 |  |  | 網頁 MOON_LIGHT.k 0.1（VolumetricSky.ts:138，上限 4）：雲的月光 uMoonCol＝(0.70, 0.84, 1.15) × k × 權重，UE＝× 太陽照度 ÷ 1.7505（azrw::WebMoonCloudColor）；只在 MoonWebSchedule 開時用（關＝UE 的月光照雲） |
| `MoonCloudShadow` | 月光的雲影（地面、海面） |  | 選項 | 0～1 | 1【提案】 |  | ✓ | 第八輪：網頁 45.24 版夜裡雲影沿月亮方向投影（WorldView.ts:2296 csDir＝月亮、csK＝月光權重 k；linear.ts cloudShadow：1 − CS_K×csK×smoothstep(0.07, 0.3, 月亮 sin 仰角)×(1 − e^(−光學深度))）。UE 的雲影圖只給大氣光源，網頁的月光不進大氣（MoonWebSchedule）→ 改用月光的 Light Function 材質 M_AzrMoonCloudShadow（AzrCloud.ush AzrCloud_UE_MoonShadow：地面點往月亮走 16 步、只取天氣圖粗密度×密度剖面，【提案】網頁是完整介質的雲影圖）。0＝第七輪（沒有月光雲影）；1＝開。MoonWebSchedule 關時不作用。【提案】預設開，ROG 未實測 |

#### 色溫

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `SunTemperature` | 日光色溫 | K | 連續 | 1700～12000 | 6500【提案】 |  |  | 【提案】6500 K＝中性白，日出日落的紅化交給 UE 大氣（網頁 sunTransmit 也是由大氣算） |
| `MoonTemperature` | 月光色溫 | K | 連續 | 1700～12000 | 4500【提案】 |  |  | 【提案】 |
| `PostWhiteTemp` | 白平衡色溫 | K | 連續 | 1500～15000 | 6500 |  |  | UE 預設 6500 K；網頁沒有白平衡 |
| `PostWhiteTint` | 白平衡色調（綠↔洋紅） |  | 連續 | -1～1 | 0 |  |  | UE 預設 0 |

#### 打光

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `SkyLightIntensity` | 天光強度 | 倍 | 連續 | 0～10 | 1 |  |  | UE 預設 1（即時擷取天空） |
| `SkyLightCaptureClouds` | 天光擷取包含雲 | 開關 | 開關 | 0～1 | 1【提案】 |  |  | 【提案】開（UE 預設，2026-12-22 第四輪改回）：雲的天光已改走網頁天光表（CloudSkyIrradiance 1，不讀 UE 天光），開關不影響雲的光照；開＝海面、地面的天光與反射裡有雲（海面看得到雲的倒影、陰雨天地面被雲擋暗；網頁沒有這兩項＝只會更好）。關＝第三輪的做法（天光是沒有雲的大氣，海面沒有雲的倒影） |
| `SkyLightCubemapRes` | 天光擷取解析度 | px | 整數 | 0～2048 | 0 |  |  | 第五輪 ROG A/B 用（海面倒影的網點紋）：0＝不改（UE 天光元件的 CubemapResolution 預設）；其他值＝每面的像素數（要 2 的次方，例如 128、256、512），改了會重新擷取。網頁沒有（網頁海面不反射雲） |
| `SkyLightCaptureTimeSlice` | 天光即時擷取分格做 |  | 選項 | 0～2 | 0 |  |  | 第五輪 ROG A/B 用：r.SkyLight.RealTimeReflectionCapture.TimeSlice。0＝不改（UE 預設）、1＝關（每格整張重拍）、2＝開；離開 0 時還原成原本的值 |
| `SunIndirect` | 日光間接光倍率 | 倍 | 連續 | 0～10 | 1 |  |  | UE 預設 1 |
| `SunSpecular` | 日光高光倍率 | 倍 | 連續 | 0～5 | 1 |  |  | UE 預設 1 |
| `SunVolumetricScatter` | 日光體積霧散射 | 倍 | 連續 | 0～100 | 1 |  |  | UE 預設 1 |
| `SunCloudLight` | 雲受日光倍率 | 倍 | 連續 | 0～4 | 1 | ✓ |  | cloudSun（晴 1、多雲 0.72、雨 0.5） |
| `SkyGroundNightAmbient` | 網頁夜間環境光（島） | 倍 | 連續 | 0～4 | 1【提案】 |  |  | 第八輪：網頁地形整夜有 HemisphereLight 環境光（skyLight.ts sceneLights：強度 lerp(NIGHT_AMBIENT 0.36, 天氣 ambient, ambDay)×AMB_K 0.8×π，顏色往 NIGHT_TINT 深藍混），UE 夜裡只有很弱的天光擷取 → 島在月光開始前（18:24、18:48、05:42）幾乎全黑。UE 做法：島材質 Emissive 加「網頁天光 ×（1 − ambDay）× 本值」（azrw::WebGroundAmbientLux，白天 ambDay＝1 → 0，太陽 8° 以上和第七輪相同；天光的白天那一份交給 UE 天光擷取【提案】）。換成 UE 照度和月光同一套（÷ 網頁日光 1.78×1.2×π×0.9134 × UE 太陽 25° 的地面照度）。0＝第七輪 |

#### 大氣

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `SkyRayleighScale` | 瑞利散射 | 1/km | 連續 | 0～0.2 | 0.0331 |  |  | ATM_RAY 藍 33.1e-3／km（與 UE 預設相同） |
| `SkyRayleighHeight` | 瑞利高度尺度 | km | 連續 | 0.1～20 | 8 |  |  | 8 km |
| `SkyHaze` | 霾（米氏散射） | 網頁單位 | 連續 | 0～5 | 0.4 | ✓ |  | haze（晴 0.4、多雲 0.6、雨 0.7）；0.4 ＝ UE 預設米氏 0.003996＋吸收 0.000444（＝網頁 ATM_MIE 消光 4.44e-3／km）。網頁的 haze 只進薄霧（takram hazeDensityScale＝3e-5×haze），大氣米氏固定：霧照網頁算（FogFromWebHaze）時 UE 也只拿它算霧、米氏固定；關掉時米氏×haze/0.4【提案】 |
| `SkyMieAnisotropy` | 米氏前向散射 |  | 連續 | 0～0.999 | 0.8 |  |  | UE 預設 0.8 |
| `SkyMieHeight` | 米氏高度尺度 | km | 連續 | 0.1～20 | 1.2 |  |  | 1.2 km |
| `SkyOzone` | 臭氧吸收 | 1/km | 連續 | 0～0.01 | 0.001881 |  |  | ATM_OZ 綠 1.881e-3／km（與 UE 預設相同） |
| `SkyAtmosphereHeight` | 大氣厚度 | km | 連續 | 1～200 | 60 |  |  | 6420−6360＝60 km |
| `SkyMultiScatter` | 多重散射 | 倍 | 連續 | 0～2 | 1 |  |  | UE 預設 1 |
| `SkyAerial` | 遠景大氣透視 | 倍 | 連續 | 0～3 | 0.28 | ✓ |  | aerial（晴 0.28、多雲 0.42、雨 0.6）＝網頁單位。導演程式換算 UE AerialPerspectiveViewDistanceScale＝值×0.85（網頁 aerialGain＝aerial×0.85，一階相同；推導見 README）【提案，未實測，要並排校正】 |
| `SkyAerialMode` | 雲的大氣透視做法 |  | 選項 | 0～2 | 2【提案】 |  |  | 網頁：雲吃整份大氣透視（clouds.frag applyAerialPerspective，不乘 aerialGain），場景只吃 aerial×0.85（VolumetricSky.ts:644、1887；晴 0.238）。UE 的 AerialPerspectiveViewDistanceScale 整個畫面共用：0＝第三輪（雲與場景都 aerial×0.85，雲的大氣透視比網頁少）；1＝模式 A（全畫面 1：雲＝網頁，場景比網頁濃，材質無法扣回）；2＝模式 B【提案】（全畫面 aerial×0.85＝場景照網頁，雲材質自己補上 s·d→d 那一段，見 AzrCloud.ush AzrCloud_UE_AerialSeg；材質接不上大氣透視節點時等於 0） |
| `SkyDistHaze` | 遠景薄霧（場景） | 開關 | 開關 | 0～1 | 1 |  |  | 網頁 DIST_HAZE（VolumetricSky.ts:57–82，第 45.28 版）：k 11.4×haze/0.4、最多 37.5%、飽和度 ×1.9、亮度往天空抬 45%，顏色＝同方位地平線上 2° 的天空色；只畫在海面與島（不畫雲）。UE 做法見 ue/Shaders/AzrHaze.ush（光學厚度用平面大氣解析積分、天空色用 UE 大氣的天空亮度節點，近似見該檔） |
| `SkyNightDome` | 網頁夜空 | 開關 | 開關 | 0～1 | 1 |  |  | 第七輪：網頁 NightSky.ts renderNightSky（夜空漸層、星星、銀河照片、月盤與月暈）照網頁的方式蓋在天空上：天空＝mix(UE 物理天空, 夜空, 夜晚程度)，夜晚程度＝1 − ease((sin 太陽仰角＋0.15)/0.49)（太陽 19.8° 以下開始）。UE 做法：鏡頭外 20,000 km 的夜空球（Is Sky 材質 M_AzrNightSky，ue/Shaders/AzrNight.ush），夜晚程度 0 時隱藏（白天和第六輪相同）；關＝UE 物理天空（夜晚幾乎全黑） |
| `SkyNightStars` | 星星清晰度 | 0～1 | 連續 | 0～1 | 1 | ✓ |  | 網頁 uNightClarity.x（WorldView.ts:2277）：晴 1、多雲 0.24、雨 0；× 暮光 smoothstep(太陽 −3°～−8°)。陰 0、雷雨 0、霧 0.24 是【提案】（網頁沒有這三種天氣） |
| `SkyNightGalaxy` | 銀河清晰度 | 0～1 | 連續 | 0～1 | 1 | ✓ |  | 網頁 uNightClarity.y：晴 1、多雲 0、雨 0；× 暮光 smoothstep(太陽 −12°～−18°)。陰、雷雨、霧 0 是【提案】 |
| `SkyHazeMode` | takram 薄霧的做法 |  | 選項 | 0～1 | 0 |  |  | 網頁 takram approximateHaze（clouds.frag:654、合成 994：mix(color, haze.rgb, haze.a)，haze.rgb 已乘 a → 加上去的光是 a²）。0＝UE 高度霧（FogFromWebHaze，第四輪；加上去的光是 a）；1＝後製材質 M_AzrWebHaze 照網頁算（AzrHaze.ush AzrHaze_UE_TakramPost，UE 高度霧濃度設 0）。第五輪 ROG 實拍：1 讀不到雲的距離，會把海面遠處的霧蓋在雲上、在地平線切出橫線 → 預設 0；高空的淡褐線改由網頁的密度門檻（WebHazeCutoff）解決 |
| `SkyAerialLinearFix` | 場景大氣透視照網頁的線性混合 | 開關 | 開關 | 0～1 | 0【提案】 |  | ✓ | 網頁場景：L·mix(1, T, g)＋S·g（VolumetricSky.ts:644，g＝aerial×0.85）；UE：L·T^s＋S(s)。開＝海面、島材質補償成網頁的式子（AzrHaze.ush AzrHaze_UE_MulFix／AddFix；海水本體的顏色乘不到）。【提案】預設關，等 ROG 確認 |
| `SkySpectralFix` | 天空散射光照網頁的光譜換算 | 開關 | 開關 | 0～1 | 1【提案】 |  |  | 網頁天空與大氣透視的散射光乘 SKY_SPECTRAL_RADIANCE_TO_LUMINANCE、日光乘 SUN_…（three-atmosphere runtime.glsl:424、flatWorld.ts:214）；UE 只有日光色 → 網頁÷UE＝(1.1703, 1.0193, 0.9825)（AzrWebSky.h WebSkySpectralFactor）。開＝SkyAndAerialPerspectiveLuminanceFactor 乘這個（天空、大氣透視、薄霧的天空色一起變）；關＝第五輪。第六輪數值重現（tools/ue/sea_colour_check.py）：黑海偏青綠主要就是這一項。【提案】預設開，ROG 未實測 |
| `SkyHazeDebug` | 薄霧診斷 |  | 選項 | 0～1 | 0 |  | ✓ | 0＝正常；1＝海面、島整片改畫「薄霧用的天空色」（UE Sky Atmosphere View Luminance 節點往地平線上 2° 取樣，Emissive 扣掉 UE 之後會加的大氣透視，畫面上＝節點值）。和同一張圖地平線上 2° 的天空比：一樣＝節點的方向與單位對；偏暗很多＝節點值有預曝光或單位不同。第六輪 ROG 對照用 |
| `SkyHazeSkySource` | 薄霧的天空色來源 |  | 選項 | 0～1 | 1【提案】 |  | ✓ | 第八輪：網頁 DIST_HAZE 的 hzC＝FlatSkyRadiance(鏡頭高度, 地平線上 2.005°)（球面 Bruneton 查表、米氏從 scattering.a 外插，three-atmosphere 執行時的預設）。0＝UE Sky Atmosphere View Luminance 節點（第七輪；ROG 第七輪 SkyHazeDebug：節點值 (237,239,224) 偏黃、網頁天空 (231,244,253) 偏藍）；1＝網頁查表（tools/ue/sky_horizon_check.py 從 assets/*.bin 算好的表 AzrWebSkyHazeTable.inc，導演程式依鏡頭高度、太陽仰角每格算 9 個方位放 MPC SkyHazeWeb0～8，材質依方位內插）。【提案】預設 1，ROG 未實測 |
| `SkyHeightFogContribution` | 高度霧參與大氣 |  | 連續 | 0～1 | 1 |  |  | UE 預設 1 |
| `SkyGroundAlbedo` | 大氣的地面反照率 |  | 連續 | 0～1 | 0.1 |  |  | three-atmosphere ground_albedo 0.1（UE 預設約 0.4） |

#### 霧

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `FogFromWebHaze` | 霧照網頁的薄霧（haze）算 | 開關 | 開關 | 0～1 | 1 | ✓ |  | 開＝濃度、高度衰減、反照率、方向性、入射光都由網頁 takram 的 haze 算式換算（SkyHaze、CloudCoverage、CloudSkyLight，見 AzrWebSky.h），下面幾個霧參數不用；關＝用下面的值 |
| `FogDensity` | 霧濃度 | UE 單位 | 連續 | 0～0.5 | 0.002【提案】 | ✓ |  | （霧照網頁算＝關時才用）網頁沒有高度霧；【提案】 |
| `FogHeightFalloff` | 霧高度衰減 | UE 單位 | 連續 | 0.001～2 | 0.2 | ✓ |  | UE 預設 0.2 |
| `FogBaseFt` | 霧的基準高度 | ft | 連續 | -1000～20000 | 0 | ✓ |  | 海平面 |
| `FogStartDistance` | 霧起始距離 | m | 連續 | 0～1e+05 | 0 |  |  | UE 預設 0 |
| `FogMaxOpacity` | 霧最大不透明度 |  | 連續 | 0～1 | 1 |  |  | UE 預設 1 |
| `FogVolumetric` | 體積霧 | 開關 | 開關 | 0～1 | 1【提案】 |  |  | 【提案】開 |
| `FogVolumetricAlbedo` | 體積霧反照率 |  | 連續 | 0～1 | 1 | ✓ |  | UE 預設白 |
| `FogVolumetricExtinction` | 體積霧消光倍率 | 倍 | 連續 | 0～10 | 1 | ✓ |  | UE 預設 1 |
| `FogVolumetricDistance` | 體積霧範圍 | m | 連續 | 1000～50000 | 6000 | ✓ |  | UE 預設 6000 m |
| `FogScatterDistribution` | 體積霧散射方向性 |  | 連續 | 0～0.9 | 0.2 | ✓ |  | UE 預設 0.2 |
| `FogSkyCutoffKm` | 霧不畫在比這更遠的地方（天空） | km | 連續 | 0～20000 | 0【提案】 | ✓ |  | 第八輪 A/B：UE 高度霧 FogCutoffDistance（屬性名稱照 UE 5.x，5.9 未實測）。0＝不設（UE 預設：天空像素也吃霧）；例如 15000＝天空不吃霧、海面（最遠 14,142 km）照吃。網頁的 takram 薄霧畫在天空上是 a²（clouds.frag:994），UE 高度霧是 a；ROG 第七輪「關雲」對照時網頁沒有薄霧、UE 的霧還在，這個開關拿來拆 |

#### 主雲層

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `CloudCoverage` | 雲量 | 0～1 | 連續 | 0～1 | 0.4 | ✓ | ✓ | coverage（v2 晴 0.40、多雲 0.52、雨 0.78） |
| `CloudDensity` | 雲密度 | 網頁單位 | 連續 | 0～1 | 0.1 | ✓ | ✓ | density（晴 0.1、多雲 0.2、雨 0.43） |
| `CloudLowFt` | 雲最低（低積雲、雲腹） | ft | 連續 | 0～20000 | 3000 | ✓ | ✓ | lowFt（晴 3,000、多雲 2,500） |
| `CloudBaseFt` | 一般雲底 | ft | 連續 | 500～30000 | 9000 | ✓ | ✓ | baseFt（晴 9,000、多雲 5,000、雨 2,700） |
| `CloudTopFt` | 一般雲頂 | ft | 連續 | 1000～45000 | 16000 | ✓ | ✓ | topFt（晴 16,000、多雲 13,000、雨 25,000） |
| `CloudTowerFt` | 雲塔最高 | ft | 連續 | 1000～60000 | 42000 | ✓ | ✓ | towerFt（v2 晴 42,000、多雲 32,000、雨 45,000） |
| `CloudTowerAmount` | 雲塔多寡 | 倍 | 連續 | 0～3 | 1 | ✓ | ✓ | tower（晴天樣貌；預設 1） |
| `CloudTowerActivity` | 雲塔活躍度 |  | 連續 | 0～2 | 0.65 | ✓ | ✓ | towerForm[0]（晴 0.65、多雲 0.94、雨 1.22） |
| `CloudTowerBreadth` | 雲塔寬度 |  | 連續 | 0～2 | 0.8 | ✓ | ✓ | towerForm[1]（晴 0.80、多雲 1.02、雨 1.16） |
| `CloudAnvil` | 砧狀雲頂 |  | 連續 | 0～1 | 0.02 | ✓ | ✓ | towerForm[2]（晴 0.02、多雲 0.16、雨 1.0） |
| `CloudUnderside` | 雲底下垂 |  | 連續 | 0～1.5 | 0.48 | ✓ | ✓ | towerForm[3]（晴 0.48、多雲 0.76、雨 1.0） |
| `CloudBaseRelief` | 雲底立體起伏 | 倍 | 連續 | 0～2 | 1 | ✓ | ✓ | b3（預設 1） |
| `CloudLowCumulus` | 稀疏低積雲比例 | 0～1 | 連續 | 0～0.5 | 0.1【提案】 | ✓ | ✓ | 網頁寫死約一成格子（genus < 0.1） |
| `CloudStratiform` | 雲屬分布（積狀↔層狀） | 0～1 | 連續 | 0～1 | 0【提案】 | ✓ | ✓ | 網頁沒有直接對應；【提案】0＝全積狀、1＝整片層狀 |
| `CloudScale` | 雲的大小 | 倍 | 連續 | 0.25～4 | 1 | ✓ | ✓ | 相對網頁 LW_REPEAT_V2＝70（數字越大每朵越大） |
| `CloudDetailErosion` | 細節侵蝕 |  | 連續 | 0～1 | 0.5 | ✓ | ✓ | DETAIL_V2 0.5 |
| `CloudShapeBias` | 垂直外形（最厚處高低） |  | 連續 | 0～1 | 0.55 | ✓ | ✓ | SHAPE_BIAS_V2 0.55 |
| `CloudTurbulence` | 亂流位移（絲絮邊） | m | 連續 | 0～2000 | 600 | ✓ | ✓ | TURB_V2 600 m |
| `CloudSkyLight` | 雲受天光 | 倍 | 連續 | 0～2 | 0.46 | ✓ | ✓ | skyLight（晴 0.46、多雲 0.75、雨 1.12） |
| `CloudSkyGrey` | 天光去飽和（陰天灰白） | 0～1 | 連續 | 0～1 | 0 | ✓ | ✓ | skyGrey（晴 0、多雲 0.5、雨 0.8） |
| `CloudGroundBounce` | 地面反光 |  | 連續 | 0～1 | 0.45 | ✓ | ✓ | groundBounce 0.45 |
| `CloudPowder` | 邊緣 powder 暗化 |  | 連續 | 0～2 | 0.8 | ✓ | ✓ | powderScale 0.8 |
| `CloudScattering` | 散射係數 | 倍 | 連續 | 0～2 | 1 | ✓ | ✓ | scattering（晴 1、雨 0.2） |
| `CloudAbsorption` | 吸收係數（越大越灰暗） |  | 連續 | 0～1 | 0 | ✓ | ✓ | absorption 0 |
| `CloudExposure` | 雲與天空曝光倍率 | 倍 | 連續 | 0～2 | 1 | ✓ | ✓ | exp（晴 1、雨 0.7）：網頁整個畫面的曝光 EXPOSURE 10×exp → UE 曝光補償 ＋log2(exp) EV |
| `CloudWebAmbient` | 雲的天光與地面反光照網頁算 | 開關 | 開關 | 0～1 | 1 |  | ✓ | 開＝takram clouds.frag 的天光（skyIrradiance/4π×skyGradient×skyLightScale，不夾 1）與地面反光移植成 Emissive，UE 內建天光 AO＝0；關＝UE 內建天光×AO（夾 0～1） |
| `CloudSkyIrradiance` | 雲受的天光來源 |  | 選項 | 0～2 | 1【提案】 |  | ✓ | 0＝UE 天光（Sky Light 球諧往正上方的漫射，每一步都一樣）；1＝網頁算式（three-atmosphere 天光照度表 irradiance.bin 依每一步的高度內插，網頁 accurateSunSkyLight 開＝每一步查表，VolumetricSky.ts PERF_BASE）；2＝takram 省略版（只算雲層底與頂兩點、中間線性內插，網頁沒用）。【提案】預設 1。開關 CloudWebAmbient 關掉時不作用 |
| `CloudDetailDither` | 細節侵蝕分界每像素抖動 | 開關 | 開關 | 0～1 | 1【提案】 |  | ✓ | 網頁 takram 的 jitter 是每像素 STBN（clouds.frag getSTBN），細節侵蝕在約 41～183 km 之間逐像素漸少；UE 原本固定 0.5，約 100 km 切出一圈硬邊（遠雲橫線）。開＝每像素每格的 interleaved gradient noise【提案】；關＝固定 0.5（舊做法） |
| `CloudSkipEmptyLayers` | 濃度 0 的層不取樣（O1） | 開關 | 開關 | 0～1 | 1【提案】 |  | ✓ | 【提案】開：高積雲量／卷雲量（或雲密度）0 的層不取樣，結果逐位元相同（tools/ue/cloud_parity_test O1 段落），晴天主材質要算的點少約三成；關＝第三輪（每層都取樣），A/B 量顯示卡時間用 |
| `CloudMoonMarch` | 月光照雲的光學深度 |  | 選項 | 0～2 | 2【提案】 |  | ✓ | 網頁（VolumetricSky.ts 第 45.20 版）每一步往月亮走 3 步（takram marchOpticalDepth，每步完整介質）。0＝一律 0.5（takram 步數 0 時的固定值，最省）；1＝往月亮 3 步、只取天氣圖粗密度（不取 3D 雜訊）；2＝往月亮 3 步完整介質＝網頁，預設（ROG 第七輪 22:00 晴 10,000 ft：整格 0＝39.4、1＝47.9、2＝49.1 ms，非獨占量測，參考） |
| `CloudPreciseNearKm` | 近處天氣圖全精度距離 | km | 連續 | 0～50 | 4【提案】 |  | ✓ | 【提案】GPU 過濾天氣圖的精度只有 1/256 格，模糊層 1 格 4～9 km → 每階 17～35 m，近看是直條紋。這個距離以內改用全精度內插；0＝關（舊做法） |
| `CloudTopEarlyOut` | 雲頂以上提早結束（E1） | 開關 | 開關 | 0～1 | 1【提案】 |  | ✓ | 【提案】開：沒有雲塔（towerSel＝0）而且高度比例在雲頂上界（單調區間推理，見 AzrCloud.ush）以上時，主雲層一定是 0，保守密度不算完整天氣。tools/ue/cloud_parity_test E1 段落：所有預設天氣＋隨機參數，跳過的點完整計算都是 0、材質輸出逐位元相同；關＝第四輪 |
| `CloudDebugNoiseSwap` | 診斷：3D 雜訊換軸（pos.xzy） | 開關 | 開關 | 0～1 | 0 |  | ✓ | 診斷進雲直條紋用（ue/docs/rog-round4-ab.md）：開＝3D 雜訊的北與上對調；條紋跟著轉＝雜訊造成。平常關 |
| `CloudDebugWeatherOnly` | 診斷：只用天氣圖粗密度 | 開關 | 開關 | 0～1 | 0 |  | ✓ | 診斷進雲直條紋用：開＝消光只用主雲層粗密度（保守密度讀回 CD.y，不經 3D 雜訊）；條紋還在＝天氣圖或引擎的步進造成。平常關 |
| `CloudMsContribution` | 多重散射：每階貢獻 |  | 連續 | 0～1 | 0.53【提案】 |  | ✓ | 【提案】網頁 8 階（各階 ×0.5）的能量曲線用 UE 3 項擬合，照 UE 5.9 VolumetricCloud.usf 的實際算式（第 2 個額外階是 C³、O³；每步積分用該階變小的消光），每步光學厚度 1 時加權 RMS 5%（tools/ue/cloud_ms_fit.py 的 C）。舊值 0.46／0.244 是用 C²、O² 擬合的，在引擎實際算式下誤差約 52% |
| `CloudMsOcclusion` | 多重散射：每階遮蔽 |  | 連續 | 0～1 | 0.386【提案】 |  | ✓ | 【提案】同上擬合；舊值 0.244 |
| `CloudMsEccentricity` | 多重散射：每階相位衰減 |  | 連續 | 0～1 | 0.5 |  | ✓ | 網頁 phase attenuation 0.5（clouds.frag approximateMultipleScattering） |

#### 高積雲與卷雲

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `CloudAltoAmount` | 高積雲量 | 倍 | 連續 | 0～3 | 0 | ✓ | ✓ | alto（v2 晴天關 0、多雲 0.7、雨 0） |
| `CloudAltoBaseFt` | 高積雲底 | ft | 連續 | 5000～45000 | 20900 | ✓ | ✓ | 一般雲頂＋1,500 m（晴 16,000 ft → 約 20,900 ft） |
| `CloudAltoThickFt` | 高積雲厚度 | ft | 連續 | 100～10000 | 3280 | ✓ | ✓ | ALTO_H_V2 1,000 m |
| `CloudCirrusAmount` | 卷雲量 | 倍 | 連續 | 0～10 | 1 | ✓ | ✓ | cirrus（預設 1、雨 0.5、晴天薄紗樣貌 8） |
| `CloudCirrusBaseFt` | 卷雲高度 | ft | 連續 | 10000～70000 | 50200 | ✓ | ✓ | 雲塔最高＋2,500 m（42,000 ft → 約 50,200 ft） |
| `CloudCirrusThickFt` | 卷雲厚度 | ft | 連續 | 100～10000 | 2300 | ✓ | ✓ | 700 m |
| `CloudCirrusSparsity` | 卷雲稀疏度 |  | 連續 | 0.2～5 | 2.2 | ✓ | ✓ | cirrusExp 2.2 |

#### 寫實雲（外觀開關與造形）

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `CloudLook` | 雲與光的外觀 |  | 選項 | 0～1 | 0【提案】 |  |  | 0＝網頁雲、1＝寫實雲與光柱（遊戲預設，見 GameDefaults）。切換時重套目前天氣的整組數值 |
| `CloudRealMapKm` | 雲團分布圖一個週期 | km | 連續 | 5～200 | 40【提案】 | ✓ |  | 【提案】 |
| `CloudRealSlopeKm` | 雲團邊坡（大＝小而陡） | 每 km | 連續 | 0.02～2 | 0.18【提案】 | ✓ |  | 【提案】 |
| `CloudRealCone` | 圓頂高寬比（大＝同樣寬的雲長得高） | 倍 | 連續 | 0～4 | 2【提案】 | ✓ |  | 【提案】 |
| `CloudRealCoverK` | 雲量倍率 | 倍 | 連續 | 0～3 | 1.35【提案】 | ✓ |  | 【提案】 |
| `CloudRealGapK` | 大尺度疏密 | 0～1 | 連續 | 0～1 | 0.9【提案】 | ✓ |  | 【提案】 |
| `CloudRealTopVar` | 雲頂高低差 | 0～1 | 連續 | 0～1 | 0.7【提案】 | ✓ |  | 【提案】 |
| `CloudRealTowerK` | 長成雲塔的比例 | 0～1 | 連續 | 0～1 | 0.3【提案】 | ✓ |  | 【提案】 |
| `CloudRealTowerH` | 雲塔長到幾成高 | 0～1 | 連續 | 0～1 | 0.5【提案】 | ✓ |  | 【提案】 |
| `CloudRealBaseRelief` | 雲底起伏 | m | 連續 | 0～2000 | 250【提案】 | ✓ |  | 【提案】 |
| `CloudRealDeck` | 整片雲層（陰、雨） | 0～1 | 連續 | 0～1 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealLump` | 大泡泡挖深 | 倍 | 連續 | 0～3 | 0.2【提案】 | ✓ |  | 【提案】 |
| `CloudRealBillow` | 中泡泡挖深 | 倍 | 連續 | 0～6 | 1.6【提案】 | ✓ |  | 【提案】 |
| `CloudRealFine` | 小泡泡挖深 | 倍 | 連續 | 0～6 | 3【提案】 | ✓ |  | 【提案】 |
| `CloudRealDens` | 內部消光 | 1/m | 連續 | 0.001～0.3 | 0.05【提案】 | ✓ |  | 【提案】 |
| `CloudRealSoftTopM` | 受光面邊緣厚度 | m | 連續 | 5～1000 | 60【提案】 | ✓ |  | 【提案】 |
| `CloudRealSoftBaseM` | 雲底邊緣厚度 | m | 連續 | 5～2000 | 90【提案】 | ✓ |  | 【提案】 |
| `CloudRealWispM` | 絲狀拉扯 | m | 連續 | 0～1000 | 150【提案】 | ✓ |  | 【提案】 |
| `CloudRealNearM` | 貼近鏡頭時化開的距離 | m | 連續 | 0～8000 | 2500【提案】 | ✓ |  | 【提案】 |
| `CloudRealCavity` | 泡泡之間的溝變暗 | 倍 | 連續 | 0～3 | 0.8【提案】 | ✓ |  | 【提案】 |
| `CloudRealAmbient` | 天光倍率 | 倍 | 連續 | 0～4 | 1.1【提案】 | ✓ |  | 【提案】 |
| `CloudRealAmbDepthM` | 天光往內衰減深度 | m | 連續 | 10～3000 | 400【提案】 | ✓ |  | 【提案】 |
| `CloudRealAmbFloor` | 最深處剩多少天光 | 0～1 | 連續 | 0～1 | 0.45【提案】 | ✓ |  | 【提案】 |
| `CloudRealBounce` | 海面反光 | 倍 | 連續 | 0～4 | 1【提案】 | ✓ |  | 【提案】 |
| `CloudRealGrey` | 天光去藍 | 0～1 | 連續 | -1～1 | 0.25【提案】 | ✓ |  | 【提案】 |
| `CloudRealStratAmt` | 高處長條雲：量 | 0～1 | 連續 | 0～1 | 0.35【提案】 | ✓ |  | 【提案】 |
| `CloudRealStratThickM` | 高處長條雲：厚度 | m | 連續 | 50～3000 | 500【提案】 | ✓ |  | 【提案】 |
| `CloudRealStratStretch` | 高處長條雲：拉長 | 倍 | 連續 | 1～10 | 3【提案】 | ✓ |  | 【提案】 |
| `CloudRealCirAmt` | 卷雲量 | 0～1 | 連續 | 0～1 | 0.42【提案】 | ✓ |  | 【提案】 |
| `CloudRealRainExt` | 雨幕濃度 | 1/m | 連續 | 0～0.01 | 9e-04【提案】 | ✓ |  | 【提案】 |
| `CloudRealRainSlant` | 雨幕傾斜 | m/m | 連續 | 0～2 | 0.35【提案】 | ✓ |  | 【提案】 |
| `CloudRealCeil` | 有破洞的薄雲頂（光柱） | 倍 | 連續 | 0～1.5 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealLesKm` | 物理算出來的雲：一個週期（0＝不用） | km | 連續 | 0～80 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealLesGrow` | 物理雲：整體長胖 | m | 連續 | -400～400 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealLesThin` | 物理雲：薄的地方剩多少濃度 | 0～1 | 連續 | 0～1 | 0.1【提案】 | ✓ |  | 【提案】 |
| `CloudRealLesOffN` | 物理雲：整片往北移 | km | 連續 | -40～40 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealLesOffE` | 物理雲：整片往東移 | km | 連續 | -40～40 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealTorn` | 被風撕開的薄絮 | 0～1 | 連續 | 0～1 | 0.7【提案】 | ✓ |  | 【提案】 |
| `CloudRealWarp` | 雲團外形扭曲 | 圖的幾成 | 連續 | 0～0.1 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealBaseVar` | 每團雲的高低差 | m | 連續 | 0～4000 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealUnderM` | 雲底往下長的深度 | m | 連續 | 0～3000 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealUnderRough` | 雲底的花椰菜 | 0～1 | 連續 | 0～1 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealBandK` | 大片聚集成帶狀 | 0～1 | 連續 | 0～1 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealPuff` | 雲邊的小碎雲 | 0～1 | 連續 | 0～1 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealVolKm` | 立體雲形一個週期（0＝舊雲形） | km | 連續 | 0～200 | 0【提案】 | ✓ |  | 【提案】 |
| `CloudRealVolZ` | 立體雲形高度倍率 | 倍 | 連續 | 0.2～4 | 1【提案】 | ✓ |  | 【提案】 |
| `CloudRealVolGrow` | 立體雲形長胖 | m | 連續 | -600～1000 | 80【提案】 | ✓ |  | 【提案】 |
| `CloudRealVol2` | 第二層雲形（−1000＝沒有） | m | 連續 | -1000～1000 | -1000【提案】 | ✓ |  | 【提案】 |
| `CloudRealMsContribution` | 多重散射：貢獻 | 0～1 | 連續 | 0～1 | 0.6【提案】 | ✓ |  | 【提案】 |
| `CloudRealMsOcclusion` | 多重散射：遮蔽 | 0～1 | 連續 | 0～1 | 0.3【提案】 | ✓ |  | 【提案】 |
| `CloudRealMsEccentricity` | 多重散射：方向性 | 0～1 | 連續 | 0～1 | 0.5【提案】 | ✓ |  | 【提案】 |
| `CloudRealPhaseG` | 向光散射 | -1～1 | 連續 | -0.9～0.95 | 0.8【提案】 | ✓ |  | 【提案】 |
| `CloudRealPhaseG2` | 背光散射 | -1～1 | 連續 | -0.9～0.9 | -0.2【提案】 | ✓ |  | 【提案】 |
| `CloudRealPhaseBlend` | 兩種散射的比例 | 0～1 | 連續 | 0～1 | 0.4【提案】 | ✓ |  | 【提案】 |
| `SkyRealMie` | 空氣中的水氣（米氏散射） | 1/km | 連續 | 0～0.3 | 0.004【提案】 | ✓ |  | 【提案】寫實外觀才用 |
| `SkyRealAerial` | 空氣遠近（大氣透視倍率） | 倍 | 連續 | 0～5 | 0.8【提案】 | ✓ |  | 【提案】寫實外觀才用 |
| `SunRealShaftBloom` | 太陽旁光束柔光 |  | 連續 | 0～1 | 0【提案】 | ✓ |  | 【提案】寫實外觀才用（UE Light Shaft Bloom） |
| `SunRealShadowKm` | 雲影圖範圍（半徑） | km | 連續 | 10～300 | 60【提案】 | ✓ |  | 【提案】寫實外觀才用；UE 預設 150。150 時地面雲影被切成一條直線（2026-12-23 單一改動對照確認） |
| `PostRealDuskEV` | 日落後補曝光 | 倍 | 連續 | 0～3 | 1.35【提案】 | ✓ |  | 【提案】寫實外觀才用；曲線見 RealDuskEV |
| `PostHighDim` | 高空收光 | 級 | 連續 | 0～2 | 0【提案】 | ✓ |  | 【提案】寫實外觀的白天才用；5,000～14,000 呎之間慢慢收光，雲頂才看得出起伏；0＝關，5,000 呎以下永遠不變 |
| `PostDuskHiSoft` | 低太陽旁亮部收色 | 倍 | 連續 | 0～1 | 0【提案】 | ✓ |  | 【提案】寫實外觀才用；太陽旁邊紅、綠到頂、藍是 0 變成一片死黃時，把亮部飽和度收回來。太陽 6 度以下原本就會自己收，兩者取大的；0＝原樣 |
| `PostRealDuskGlow` | 日落餘暉照在雲上 | 倍 | 連續 | 0～5 | 2.2【提案】 | ✓ |  | 【提案】寫實外觀才用 |
| `PostRealRain` | 鏡頭前的雨（雨絲與水滴） | 倍 | 連續 | 0～2 | 1【提案】 | ✓ |  | 【提案】寫實外觀、下雨、鏡頭在雲底以下才有 |
| `OceanRealTint` | 海水碧綠 | 0～1 | 連續 | 0～1 | 0【提案】 | ✓ |  | 【提案】寫實外觀才用：0＝原本的深藍、1＝熱帶淺海的碧綠 |

#### 風與雲的演變

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `CloudWindDir` | 風向（風從哪裡來） | ° | 角度 | 0～360 | 270【提案】 | ✓ | ✓ | 網頁只有固定天氣圖漂移（localWeatherVelocity 0.00002）；【提案】西風 |
| `CloudWindKt` | 風速 | kt | 連續 | 0～200 | 20【提案】 | ✓ | ✓ | 【提案】20 kt |
| `CloudShear` | 風切（雲塔傾斜） | 0～1 | 連續 | 0～1 | 0.2【提案】 | ✓ | ✓ | 網頁雲塔有風切亂數；【提案】 |
| `CloudEvolution` | 雲的變化速度 | 倍 | 連續 | 0～10 | 1【提案】 | ✓ | ✓ | 【提案】1＝真實時間 |
| `CloudSeed` | 雲的亂數種子 |  | 整數 | 0～9999 | 0 |  | ✓ | 回歸機位用固定種子（tools/regress-cams.json） |

#### 雲的取樣品質

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `CloudViewSamples` | 畫面取樣倍率 | 倍 | 連續 | 0.05～32 | 21.35 |  |  | ROG 對照拍攝：引擎步數＝96×本值、上限 2048；2 倍只有 192 步，是雲面保麗龍顆粒的主因。21.35＝用滿 2048 步，再高沒有作用 |
| `CloudShadowSamples` | 雲自身陰影取樣倍率 | 倍 | 連續 | 0.05～64 | 6.4【提案】 |  |  | 【提案】UE 5.9 原始碼確認（VolumetricCloudRendering.cpp:1780）：往太陽的步數＝min(10 × 本值, r.VolumetricCloud.Shadow.ViewRaySampleMaxCount 256)，間距照 x² 分布（近密遠疏）。25.6＝256 步 |
| `CloudShadowMapResolution` | 雲影圖解析度倍率 | 倍 | 連續 | 0.25～8 | 2【提案】 |  |  | 【提案】UE 平行光 CloudShadowMapResolutionScale（預設 1＝1,024？未實測）；2＝2,048（DefaultEngine.ini ShadowMap.MaxResolution 2048 是上限）。網頁雲影圖 128×3 層（shadow.mapSize），UE 是地面／海面的雲影 |
| `CloudShadowMapRaySamples` | 雲影圖取樣倍率 | 倍 | 連續 | 0.25～16 | 4【提案】 |  |  | 【提案】UE 5.9 原始碼確認：基本步數 16（VolumetricCloudRendering.cpp:1897），步數＝16 × 本值，上限 r.VolumetricCloud.ShadowMap.RaySampleMaxCount 256。4＝64 步（要到 256 步得設 16） |
| `CloudReflectionSamples` | 反射取樣倍率 | 倍 | 連續 | 0.05～8 | 1 |  |  | UE 預設 1 |
| `CloudReflectionRayMax` | 反射（天光擷取）光線最多步數 | 步 | 整數 | 0～1024 | 0 |  |  | 第五輪 ROG A/B 用：r.VolumetricCloud.ReflectionRaySampleMaxCount。0＝不改（UE 預設）；離開 0 時還原 |
| `CloudTracingMaxKm` | 最遠追蹤距離 | km | 連續 | 1～1000 | 150 |  |  | ROG 對照拍攝：300 km 時每步太長，地平線高度會切出一條橫線，150 km 消失；網頁 maxRayDistance 300 km |
| `CloudTracingHighKm` | 高空時的最遠追蹤距離 | km | 連續 | 0～1000 | 300【提案】 |  |  | 第六輪：鏡頭在一般雲頂（CloudTopFt）以上 300 m 時，追蹤距離改用這個（0＝不改）。平面世界的雲頂在距離 D 以外畫不到，俯角小於 asin(高差/D) 的地方雲海斷掉（陰 30,000 ft：150 km 斷在水平線下 2.1°、約 38 像素；300 km＝網頁 maxRayDistance，1.05°）。雲頂以下照 CloudTracingMaxKm（低空、中空畫面不變）。步數上限、到滿步數的距離、步數倍率一起乘 D/CloudTracingMaxKm（步長不變粗，長光線較貴）；球殼只在雲海頂放不下時才加厚（雲影圖、雲自身陰影的步長不變）。【提案】ROG 未實測（第二輪低空用 300 km 時地平線有橫線，所以只在雲頂以上用） |
| `CloudTracingStartKm` | 追蹤起點最遠距離 | km | 連續 | 1～1000 | 350 |  |  | UE 預設 350 km |
| `CloudShadowTracingKm` | 雲陰影追蹤距離 | km | 連續 | 1～100 | 50【提案】 |  |  | UE 預設 15 km；【提案】50 km：雲塔厚 12 km，斜陽時往太陽方向要走 40～60 km 才穿出雲層（網頁雲影圖蓋到雲層頂） |

#### 天氣

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `WeatherType` | 天氣 |  | 選項 | 0～5 | 0 |  |  | 網頁 clear／cloudy／storm（＋黃昏是時刻、不是天氣）；陰、雷雨、霧是新的 |
| `WeatherTransitionSec` | 天氣轉換時間 | 秒 | 連續 | 0～1800 | 120 |  |  | 晴天樣貌換場 MOOD_BLEND 120 秒（網頁換天氣 30 秒） |
| `WeatherRain` | 雨量 | 0～1 | 連續 | 0～1 | 0【提案】 | ✓ |  | 【提案】雨的特效之後做（Niagara），目前只傳參數 |
| `WeatherLightning` | 閃電頻率 | 次/分 | 連續 | 0～60 | 0【提案】 | ✓ |  | 【提案】之後做 |

#### 海面

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `OceanWaveHeightM` | 浪高 | m | 連續 | 0～15 | 1【提案】 | ✓ | ✓ | 【提案】 |
| `OceanWaveLengthM` | 最長波的波長 | m | 連續 | 1～500 | 263【提案】 | ✓ | ✓ | 網頁版最長波 263 m |
| `OceanWaveDir` | 浪的方向（從哪裡來） | ° | 角度 | 0～360 | 270【提案】 | ✓ | ✓ | 【提案】同風向 |
| `OceanChoppiness` | 浪的尖銳度 |  | 連續 | 0～2 | 0.6【提案】 | ✓ | ✓ | 【提案】 |
| `OceanRoughness` | 海面粗糙度 |  | 連續 | 0～1 | 0.05【提案】 | ✓ | ✓ | 【提案】 |
| `OceanFoam` | 浪花 | 0～1 | 連續 | 0～1 | 0.2【提案】 | ✓ | ✓ | 【提案】 |
| `OceanDeepR` | 深水顏色 R | 線性 | 連續 | 0～1 | 0.0123 |  | ✓ | 網頁 Water waterColor #1d5682 的線性值（WorldView.ts） |
| `OceanDeepG` | 深水顏色 G | 線性 | 連續 | 0～1 | 0.0931 |  | ✓ | 同上 |
| `OceanDeepB` | 深水顏色 B | 線性 | 連續 | 0～1 | 0.2232 |  | ✓ | 同上 |
| `OceanReflection` | 反光倍率 | 倍 | 連續 | 0～2 | 1 |  | ✓ |  |
| `OceanGrid` | 海平面網格 | 開關 | 開關 | 0～1 | 1 |  | ✓ | 預覽器網格（開） |
| `OceanGridFineKm` | 細格線間距 | km | 連續 | 0.1～10 | 1 |  | ✓ | 1 km |
| `OceanGridCoarseKm` | 粗格線間距 | km | 連續 | 1～100 | 10 |  | ✓ | 10 km |
| `OceanWebPreview` | 海面照網頁雲預覽器（黑海） | 開關 | 開關 | 0～1 | 0 |  | ✓ | 網頁 ?cloudview=1 的海是黑的、只有網格（CloudView.ts gridMat）：開＝海水散射、高光、白浪 0、表層不透明（Opacity 1），只剩網格 Emissive＋遠景薄霧＋大氣透視。和網頁預覽器並排比對用；預設關 |
| `OceanV2` | 新海面（頻譜浪＋岸邊） | 開關 | 開關 | 0～1 | 1【提案】 |  | ✓ | 【提案】1＝新海面（三層 FFT 浪、白浪、岸邊碎浪、離岸轉藍）；0＝舊海面（和 r11 相同） |
| `OceanV2Swell` | 湧浪佔比 | 0～1 | 連續 | 0～1 | 0.5【提案】 | ✓ | ✓ | 【提案】遠方傳來的長湧浪（波長＝最長波的波長）佔浪能的比例；其餘是本地風浪 |
| `OceanV2FetchKm` | 風區長度 | km | 連續 | 1～1000 | 120【提案】 | ✓ | ✓ | 【提案】風吹過多遠的海面（JONSWAP）：越長，風浪越長 |
| `OceanV2Whitecap` | 白浪 | 倍 | 連續 | 0～3 | 1【提案】 | ✓ | ✓ | 【提案】1＝物理覆蓋率（Monahan 1980，隨風速） |
| `OceanV2Surf` | 岸邊碎浪高 | m | 連續 | 0～3 | 0.5【提案】 | ✓ | ✓ | 【提案】 |
| `OceanV2ShoreFoam` | 岸邊泡沫 | 倍 | 連續 | 0～2 | 1【提案】 | ✓ | ✓ | 【提案】 |
| `OceanV2ShallowM` | 離岸幾公尺開始轉藍 | m | 連續 | 0～2000 | 100 |  | ✓ | 導演 2026-12-23：岸邊是碧綠色，約離岸 100 m 開始轉向藍色海水 |
| `OceanV2DeepM` | 離岸幾公尺完全深藍 | m | 連續 | 50～5000 | 700【提案】 |  | ✓ | 【提案】 |
| `OceanV2CrestSSS` | 浪頭透光 | 倍 | 連續 | 0～4 | 1【提案】 | ✓ | ✓ | 【提案】逆光時浪峰薄處透出的碧綠光 |
| `OceanV2MinRough` | 新海面最小粗糙度 |  | 連續 | 0～1 | 0.03【提案】 |  | ✓ | 【提案】新海面的粗糙度由物理算（Cox–Munk 扣掉看得到的浪），這是下限；舊海面的 OceanRoughness 不用 |
| `OceanSea22Sky` | 日落的海：遠海映同方位的天 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】太陽 14° 以下、低空：遠海的倒影換成同一方位、仰角約 7.5° 的天色，天空怎麼變海就跟著變；0＝關 |
| `OceanSea22Spark` | 日落的海：太陽倒影的碎亮片 | 倍 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】越靠近海平線越亮，由很多細碎亮片排成；0＝關 |
| `OceanSea22Trough` | 日落的海：波谷更暗 | 0～1 | 連續 | 0～1 | 0.7【提案】 |  | ✓ | 【提案】朝鏡頭的浪面看進水裡，比較暗；0＝關 |
| `OceanSea22Isle` | 日落的海：島的倒影 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】島逆光時倒影和剪影同色、再暗一點，邊緣跟著波紋碎開；倒影裡不再疊天色；0＝關 |
| `OceanSea22Haze` | 日落的海：霧 | 0～1 | 連續 | 0～1 | 0【提案】 |  | ✓ | 【提案】遠海融進海平線的天色，海天幾乎接在一起；要配合天空的霧才開；0＝關 |
| `OceanSea22Near` | 日落的海：近景暗藍綠 | 0～1 | 連續 | 0～1 | 0.7【提案】 |  | ✓ | 【提案】近處浪面少一點橘、多一點暗藍綠，太陽那一道不變；0＝關 |
| `OceanSea22Line` | 日落的海：海平線壓暗 | 0～1 | 連續 | 0～1 | 0【提案】 |  | ✓ | 【提案】貼海平線的海比天暗一點，留一條乾淨的界線；0＝關 |
| `OceanSea22Fly` | 日落的海：碎亮片換高度不跳格 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】爬升、下降時亮片大小兩級之間漸變；0＝關 |
| `OceanSea22Grad` | 日落的海：遠海上下漸層 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】遠海映的天隨遠近換仰角：海平線映最低的天，往下慢慢映到較高的天；左右照同方位；0＝關 |
| `OceanSea22Ripple` | 日落的海：遠海細浪紋 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】很細的橫向明暗，越遠越密越淡；0＝關 |
| `OceanSea22Night` | 夜晚的海 | 0～1 | 連續 | 0～1 | 0【提案】 |  | ✓ | 【提案】太陽 −4°～−9° 漸入：水色改成很暗的藍黑、映同方位的夜空、月光倒影碎成橫向亮片；0＝關 |
| `OceanSea22Day` | 陰天與霧白天的海 | 0～1 | 連續 | 0～1 | 0【提案】 |  | ✓ | 【提案】白天：天越灰、越白，水色越灰，遠海接到低空的天色；0＝關 |
| `OceanSea22Glow` | 日落日出的海：太陽那側遠海更亮 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】遠海映緊貼海平線、同方位的天，越靠近太陽越亮，往兩側往近處淡掉；太陽在海平線下也有；0＝關 |
| `OceanSea22Rich` | 日落日出的海：遠海顏色 | 0～1 | 連續 | 0～1 | 0【提案】 |  | ✓ | 【提案】遠海顏色濃一點，近太陽亮、兩側暗（要開 Glow）；0＝關 |
| `OceanSea22Shore` | 日落日出的海：水色與逆光 | 0～1 | 連續 | 0～1 | 0【提案】 |  | ✓ | 【提案】島腳不再有純藍邊、太陽 6～18° 的逆光海面不發白；0＝關 |
| `OceanSea22High` | 日落日出的海：高空往下看 | 0～1 | 連續 | 0～1 | 0【提案】 |  | ✓ | 【提案】3,300～8,900 呎漸入：雲塔底下的海是深藍，不是暗紫塊；低空不變；0＝關 |
| `OceanSea22Even` | 日落日出的海：整片同一套波浪 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】亮的一側也看得到浪的明暗；島的倒影柔邊、沒有硬邊黑點；太陽 14° 以上不變；0＝關 |
| `OceanSea22Fan` | 日落日出的海：太陽倒影越近越散 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】從海平線往鏡頭散開成梯形，兩側與近處亮片變疏；要開 Spark；0＝關 |
| `OceanSea22Real` | 日落日出的海：照真實照片重畫 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】整片海同一套橫向細浪和暗谷，海色跟著天空由遠到近漸變，太陽倒影是窄柱、近處拆成短橫亮片；取代 Sky／Glow／Spark／Fan 疊上去的光。這三項全 0 時不作用；0＝關 |
| `OceanSea22Surf` | 岸邊白浪：不均勻的浪線 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】有的岸段空著、有的寬到上百公尺，浪線一道一道往岸推；Sky／Glow／Spark 全 0 時不作用；0＝關 |
| `OceanSea22Occ` | 日落日出的海：太陽被雲擋住時倒影變暗散開 | 0～1 | 連續 | 0～1 | 1【提案】 |  | ✓ | 【提案】照鏡頭往太陽看出去的雲有多厚：露出一兩成以上倒影不變，全被擋才變成一大片柔光；要開 Spark、用會變化的天空；0＝關 |

#### 曝光與調色

| 識別名（JSON／MPC） | 名稱 | 單位 | 種類 | 範圍 | 預設 | 天氣 | MPC | 網頁版對應 |
|---|---|---|---|---|---|---|---|---|
| `PostExposureMode` | 曝光模式 |  | 選項 | 0～2 | 2 |  |  | 0 自動（直方圖）、1 固定 EV100、2 網頁（固定，EV100＝log2(太陽照度÷1.7505÷12)＋log2(CloudExposure)，網頁 EXPOSURE 10×exp，見 AzrWebSky.h） |
| `PostExposureBias` | 曝光補償 | EV | 連續 | -10～10 | 0 | ✓ |  | 網頁 exp 另有雲曝光倍率；UE 預設 0 |
| `PostEVMin` | 自動曝光最低 | EV100 | 連續 | -10～20 | -6【提案】 |  |  | 【提案】夜晚月光約 −2～−3 |
| `PostEVMax` | 自動曝光最高 | EV100 | 連續 | -10～20 | 16【提案】 |  |  | 【提案】晴天正午約 15 |
| `PostManualEV` | 固定曝光 | EV100 | 連續 | -10～20 | 14【提案】 |  |  | 【提案】 |
| `PostAdaptUp` | 變亮適應速度 |  | 連續 | 0.02～20 | 3 |  |  | UE 預設 3 |
| `PostAdaptDown` | 變暗適應速度 |  | 連續 | 0.02～20 | 1 |  |  | UE 預設 1 |
| `PostWebTonemap` | 色調映射照網頁（PBR Neutral） | 開關 | 開關 | 0～1 | 1 |  |  | 網頁 ExposeToneEffect：Khronos PBR Neutral（0.76／0.15）→ sRGB；UE 用後製材質 M_AzrWebTonemap 取代 UE 的色調映射（Bloom、調色、白平衡在取代後不作用）。關＝UE 的 Filmic |
| `PostWebLook` | 網頁的電影調色與暗角 | 開關 | 開關 | 0～1 | 1 |  |  | 網頁 PostFX.ts setLook（main.ts:2540；畫質低以外都開）：色調映射、sRGB 之後做飽和度（白天 1.16）、陰影／亮部分色、對比（1.14，支點 0.42）、暗角（0.22）；依太陽仰角混晨昏、夜晚，依 PostWebStorm 混陰雨。要 PostWebTonemap 開 |
| `PostWebStorm` | 電影調色的陰雨份量 |  | 連續 | 0～1 | 0 |  |  | 網頁 cgStorm（WorldView.ts:2273）：晴 0、多雲 0.45、雨 1；陰 0.7、霧 0.3 是【提案】（網頁沒有這兩種天氣） |
| `PostBloom` | Bloom 強度 |  | 連續 | 0～8 | 0 |  |  | 網頁沒有 bloom → 0（UE 預設 0.675） |
| `PostBloomThreshold` | Bloom 門檻 |  | 連續 | -1～8 | -1 |  |  | UE 預設 −1（不設門檻） |
| `PostLensFlare` | 鏡頭光暈強度 |  | 連續 | 0～8 | 0 |  |  | 網頁沒有鏡頭光暈 → 0（UE 預設 1） |
| `PostLensFlareThreshold` | 鏡頭光暈門檻 |  | 連續 | 0～64 | 8 |  |  | UE 預設 8 |
| `PostVignette` | 暗角 |  | 連續 | 0～1 | 0 |  |  | UE 自己的暗角：0（色調映射換成網頁的之後不作用；網頁的暗角在 PostWebLook） |
| `PostSaturation` | 飽和度 | 倍 | 連續 | 0～2 | 1 | ✓ |  | UE 預設 1 |
| `PostContrast` | 對比 | 倍 | 連續 | 0～2 | 1 | ✓ |  | UE 預設 1 |
| `PostGamma` | Gamma |  | 連續 | 0.2～3 | 1 |  |  | UE 預設 1 |
| `PostGain` | 增益 | 倍 | 連續 | 0～3 | 1 |  |  | UE 預設 1 |
| `PostFilmGrain` | 底片顆粒 |  | 連續 | 0～1 | 0 |  |  | UE 預設 0 |

## 雲端測過的（g++，純 C++）

`sh tools/ue/run-weather-tests.sh <暫存資料夾>`（g++ 13.3、`-std=c++20 -Wall -Wextra -Wshadow -Wfloat-conversion -Werror`）。2026-12-22：

- `weather_sunmoon_test`：52 項全過。對照 Meeus 書上例題（儒略日 7.a、恆星時 12.a/12.b、地平座標 13.b、太陽 25.a、均時差 28.b、月亮 47.a、受光比例 48.a）與 time.now 的台北表（2026-12-01、05-15、12-22 日出日落與正中，誤差 ≤ 0.9 分；日出日落方位誤差 ≤ 0.01°；2026-12-22 月出月落、2026-12-24 滿月、2027-01-08 新月；2024-04-08 日食的朔 18:21 UT 誤差 0.2 分）。
  - 月亮書上例題 47.a：黃經、黃緯誤差 < 1e-6°，距離誤差 0.015 km；視赤經赤緯誤差 < 4e-5°；受光比例 0.67857（書 0.6786）。
  - 不確定：time.now 的月出一律比這裡晚 1～2 分、月落早 1.5～2.5 分（整個 12 月都是，系統性，約月亮 0.3° 的高度差），推測是月出定義不同（月心或月面上緣、折射值），網站沒寫定義，無法確認；測試容許 ±3 分。
- `weather_drone_test`：33 項全過（速度段、沿視線飛、手把水平飛、升降 0.7 倍、Shift ×4、放開懸停、V 只在按下那一刻換段、方向鍵轉向與網頁離散公式誤差 3e-14°、滑鼠係數、地板＋2 m、50,000 ft 上限、死區、視角換算、書籤）。期望值是從網頁公式手算，**沒有和網頁逐格比對**（網頁 FreeCamera 依賴 three 與地形）。
- 第七輪（2026-12-23）：`weather_params_test` 217 項全過（多了網頁夜晚程度、暮光、月亮時刻、月光權重、月光照雲與照地面的換算、畫面值 → 亮度、夜晚參數的天氣預設）；`cloud_parity.py` 多兩項：網頁 `renderNightSky`（NightSky.ts 機械式取出）vs `AzrNight_Sky` 40 萬個方向最大差 2.4e-7、網頁月光照雲（VolumetricSky.ts 兩行＋takram 8 階多重散射）vs `AzrCloud_WebMoonRadiance` 20 萬組 0 不符。往月亮的光學深度步進（`AzrCloud_MoonDepth`）沒有和網頁逐點比（網頁那段是球面座標的 takram marchOpticalDepth），步數公式照抄。
- `weather_params_test`：161 項全過（2026-12-22 網頁照搬：日光顏色、大氣透射、地面日光照度、霧濃度與入射光、固定 EV100、新預設值，期望值用 Python 照網頁原始碼另外算；總表自我檢查、預設＝網頁值、夾範圍、內插含角度最短弧、JSON 往返逐位元相同（含全部 17 個內建預設）、JSON 容錯、內建預設對照網頁數值、只換天氣欄位、時間跨日跨月跨年與閏年、天氣轉換與轉換中改目標、雲層上下界（含平地補償 300²／12,720 km）、雜訊位移與時間的週期繞回、成本估計、MPC 名稱前綴與唯一、`AzrWeather_MPC.json` 和程式一致、截圖清單解析（含 `exposure`、`ocean_time`、`max_wait_seconds`、錯的 `exposure` 會被拒絕））。

## 未實測（全部要到 ROG 驗）

- **整個 UE 模組沒編譯過**（雲端沒有 UE）。下面「要先查的 API」最可能出錯。
- 開起來會不會動：導演找／生成場景物件、日月方向、天光即時擷取、霧、體積雲層上下界、後製、MPC 寫入、面板、HUD 中文字、F1／F9、數字鍵、手把、自動截圖與結束程式。
- 畫面：沒有任何一張 UE 截圖。和網頁版並排比較（只能變好、不能變差）完全沒做。
- 手感：滑鼠每單位轉 0.0023 弧度是網頁「每像素」的值，UE 的滑鼠單位是否等於像素不知道（`DefaultGame.ini` 的 `MouseRadPerUnit` 可調，不改程式）；手把軸方向、View 鍵是不是 PS 觸控板也不知道。
- 單位換算：`SkyAerial`（網頁 aerial）對 UE `AerialPerspectiveViewDistanceScale`、`SkyHaze` 對 UE 米氏散射、`CloudSunLight` 對 `CloudScatteredLuminanceScale`、日光 120,000 lux＋自動曝光，都只是起點，畫面會不會跟網頁同一個感覺未實測。
- 雨、閃電：只有參數，還沒有特效（之後 Niagara）。月相只影響月光強度，月盤本身的盈虧外觀沒做（UE 的大氣日盤是整圓）。
- 預設地圖 `WeatherLab` 和 MPC、雲材質資產由 `ue/Scripts` 產生；資產還沒建時：MPC 找不到會警告、雲用 UE 預設材質。
- 著色器路徑拆成 `AzrWeatherShaders` 小模組是【提案】（理由見上），沒有在 UE 試過兩種做法。
- 這一輪（審查修正）全部未實測：相機下方的星球、平地補償、逐樣本透射、地面反照率、遠景大氣 ×0.85、固定曝光、月亮白天不投影、截圖等待三項歸零與 PNG 完整檢查、HUD／面板的 GPU 警告、中文字預熱、`DefaultEngine.ini` 的 `r.VolumetricCloud.*` 設定（數值都是【提案】）。
- 陰影追蹤 50 km、`ShadowMap.MaxResolution=2048` 等設定會讓雲的 GPU 時間變多多少未實測；照導演規則不降畫質，只在 HUD 警告。
- 第六輪（2026-12-23）ROG 已實測，結果見 `ue/docs/web-to-ue-sky-mapping.md`「第六輪 ROG 實測」。
- 第七輪（夜晚）：ROG 2026-12-23 已實拍晴天 9 個時刻，結果見 `ue/docs/web-to-ue-sky-mapping.md`「第七輪 ROG 實測」。還沒實測：雨、陰、霧、雷雨的夜晚，多雲夜晚和網頁並排，獨占顯示卡的效能。月亮沒有雲影投到地面（UE 的雲影只給大氣光源；網頁 45.24 版有）。月光照地面的 9,000 lux【提案】等導演決定。
- 第八輪（2026-12-22，全部未實測、沒編譯）：薄霧天空色改網頁查表（`SkyHazeSkySource`）、島的網頁夜間環境光（`SkyGroundNightAmbient`）、月光雲影 Light Function（`MoonCloudShadow`、材質 `M_AzrMoonCloudShadow`）、霧不畫天空的 A/B（`FogSkyCutoffKm`）。要拍的見 `ue/docs/rog-round8-ab.md`。

## 下一輪（這一輪刻意沒做）

- **島嶼地形改 Nanite 靜態網格**（現在是 ProceduralMeshComponent）：審查認為 Nanite 的三角形與 LOD 效率會好很多，也能投虛擬陰影貼圖的細節；但要先建一條「產生靜態網格資產」的流程（編輯器腳本把地形存成 .uasset、開 Nanite、重新匯入），改動大、要在 ROG 上做，這一輪不碰。
- **天氣場烘成貼圖**（現在每個取樣點即時算天氣圖，每點約 30 次貼圖讀取）：烘成貼圖能省很多 GPU 時間；但烘了之後面板即時調雲量、雲型、風吹天氣圖就要重烘，解析度與精度（遠方、細碎晴天積雲）也可能變差，可能違反「只能變好」；要先在 ROG 量現在的成本、比較烘前烘後畫面再決定。

## 要先查的 UE API（ROG 編譯時先看這些）

- **2026-12-22 網頁照搬新加的（不確定的都用屬性名稱設值，找不到只在記錄檔警告一次「找不到屬性」，不會編譯失敗）**：
  - 屬性名稱：太陽 `CloudShadowOnSurfaceStrength`、`CloudShadowOnAtmosphereStrength`；大氣 `GroundAlbedo`（FColor）、`SkyAndAerialPerspectiveLuminanceFactor`（或舊名 `SkyLuminanceFactor`）；霧 `FogInscatteringLuminance`（或 `FogInscatteringColor`）、`DirectionalInscatteringLuminance`（或 `…Color`）、`DirectionalInscatteringExponent`、`DirectionalInscatteringStartDistance`、`SkyAtmosphereAmbientContributionColorScale`；體積雲 `bVisibleInRealTimeSkyCaptures`。
  - `ULightComponent::SetLightColor(FLinearColor)`、`SetUseTemperature(bool)`；`FWeightedBlendable(float, UObject*)` 加進 `FPostProcessSettings::WeightedBlendables.Array`。
  - 雲材質：體積雲材質的 Emissive 是否當「每公尺的光源項」積分（這裡照這個假設：Emissive＝消光×反照率×入射亮度）；`MaterialExpressionSkyLightEnvMapSample`（粗糙度 1、方向朝上）在 Volume domain 能不能用、值是不是 E/π。
  - 色調映射材質：`BlendableLocation.BL_REPLACING_TONEMAPPER`、`PostProcessInput0` 在這個位置是否已乘預曝光（材質乘 `View.OneOverPreExposure`）、`EyeAdaptation` 節點、輸出要不要自己做 sRGB（這裡做）。
  - 曝光：直方圖 min＝max 時曝光值是否＝1/(1.2×2^EV100)（`PostExposureMode`＝2 依此算 EV 12.48）。

- 這一輪新加、最可能出錯的：
  - `USkyAtmosphereComponent::TransformMode`（直接改屬性＋`MarkRenderStateDirty`）、每格移動 Sky Atmosphere 元件的成本。
  - `UVolumetricCloudComponent::SetbUsePerSampleAtmosphericLightTransmittance(bool)`、`SetGroundAlbedo(FColor)` 的簽名。
  - `PipelineStateCache::NumActivePrecacheRequests()`、`FShaderPipelineCache::NumPrecompilesRemaining()`、`IStreamingManager::Get().GetNumWantingResources()`、`GShaderCompilingManager->GetNumRemainingJobs()`、`RHIGetGPUFrameCycles()`（Build.cs 已加 RHI）。
  - `APlayerCameraManager::SetGameCameraCutThisFrame()`。
  - `FCanvasTextItem` 預熱是否真的把字放進 Slate 面板用的字型快取（面板的 DPI 縮放後字級可能不同）。
- `UDirectionalLightComponent::bCastCloudShadows`、`CloudScatteredLuminanceScale`：沒有 Blueprint 設定函式，程式直接改屬性再 `MarkRenderStateDirty()`；要確認是 public、而且改了會生效。
- `ASkyAtmosphere` 宣告在 `Components/SkyAtmosphereComponent.h`、`AVolumetricCloud` 宣告在 `Components/VolumetricCloudComponent.h`（以為是，沒查到原始碼）。
- `USkyLightComponent::SetRealTimeCapture(bool)`、`UVolumetricCloudComponent::SetReflectionViewSampleCountScale`、`SetShadowTracingDistance`、`USkyAtmosphereComponent::SetAerialPespectiveViewDistanceScale`（UE 拼字）、`UExponentialHeightFogComponent::SetVolumetricFogScatteringDistribution`：從 UE Python API 文件反推 C++ 名稱（Python 有 `set_…`），C++ 簽名未直接看到。
- `FCanvasTextItem(FVector2D, FText, FSlateFontInfo, FLinearColor)` 建構子（HUD 用 Slate 字型畫中文）。
- `SSlider` 的 `MinValue`／`MaxValue`／`StepSize`、`SComboBox<TSharedPtr<FString>>` 的 `InitiallySelectedItem`、`SExpandableArea` 的 `HeaderContent`／`BodyContent`。
- `FScreenshotRequest::RequestScreenshot(檔名, bShowUI, bAddFilenameSuffix)`、`FScreenshotRequest::IsScreenshotRequested()`；`bShowUI=false` 時 HUD 會不會被拍進去（自動截圖另外把 HUD 關掉了，F9 沒關）。
- `FParse::Value(..., FString&, bShouldStopOnSeparator=false)`、`FPlatformMisc::RequestExit(bool, const TCHAR*)`。
- `APlayerController::GetInputMouseDelta` 在 Enhanced Input 的 PlayerInput 下是否照樣有值；`DefaultInput.ini` 的 `+AxisConfig`（滑鼠 Sensitivity 1）是否對 Enhanced Input 也生效。
- 執行時把關卡裡非 Movable 的燈、霧 `SetMobility(Movable)` 會不會有警告或失效。
- MSVC 編中文字串：UBT 是否用 `/utf-8`（論壇資料顯示 UE 用 UTF-8 原始碼，但沒在 5.9 看到原始碼）；面板、HUD 的中文字串從 UTF-8 轉成 TCHAR。
- `PostConfigInit` 的 `AzrWeatherShaders`：`AddShaderSourceDirectoryMapping` 在 `ShaderCore.h`（RenderCore）。

### r14（2026-12-24）：雲重做、日落、海平線【提案】

- 島上的大積雲不再用模擬雲的碎邊，改由 12 個大小不同的團塊堆成（`AZR_HERO_BODY`）；雲身用 `s >= 0.42 * e` 保證連著，不會散成小碎塊。
- 日落（只在晴天布局天空）：`DuskLift`（太陽 18° 開始、7° 到滿）補曝光 1.45 級、對比降到 1.0、海面反光 ×4.9；空氣改 `DuskRayleigh 0.05`、`DuskOzone 0.0052`。
- 爬升殘影：`MinimumDistanceKmToEnableReprojection` 照鏡頭離雲層的遠近調，`ReprojectionBoxConstraint 1`。
- 第二輪（同日）：天空、海色退回定案值（`SkyRayleighScale`、`SkyMultiScatter` 不再覆寫；天光擷取的雲亮度調回來）。
- 雲糊的原因是材質把近處雲邊放得太軟，不是取樣數、也不是 TSR（開關對照過）。
- 山脊黑色鋸齒的原因是 `r.VolumetricRenderTarget.Mode 2`（引擎說明：不能和不透明物件相交），先改 3（全解析度）但太重，第三輪改用 0（四分之一取樣、一半重建）；山脊放大還剩一兩格小鋸齒。**還沒獨占測速**。
- 海平線：不加任何薄靄（加過，就是導演說的那塊灰藍，r14f 已刪）。
- 日落天光加倍（`DuskSkyLight`），海面反光倍率改 ×3.3。
- 第三輪（同日）：雲面的「布摺」和細直紋，來自粗 mip 的分布圖用雙線性放大，格子交界是直的摺線 → `AzrReal_Soft`（B-spline 四次取樣）。
- 雲不再有「表皮」：外圈由幾種尺度的泡泡侵蝕，濃度從外到內慢慢變濃；太小的孤立雲塊在近處直接不長。
- 海平線：九公里以外的雲底高低不一（只在低空看時），不再排成一條直帶。
- 第四輪（同日）：鏡頭在雲底下時 `r.VolumetricRenderTarget.Mode` 自動用 1（遠處山稜才不會被雲蓋出黑階梯），取樣減半；到雲底附近以上換回 0（`bCloudLowMode`，有緩衝區間）。切換那一刻看不看得出跳動**沒測**。
- 海色：雲變厚後 1,000 呎的海偏暗，白天低空把 `OceanScatteringDeep` 最多補 1.38 倍，600→1,800 呎淡出；比 r13h 定案還暗半成左右。
- 一萬呎右邊雲帶：四座塔（`AzrReal_Dome`），背光面整面收暗；只在鏡頭 900→1,700 公尺以上長出來，低空的雲形不變。不再用雜訊在雲面畫灰塊。
- 海平線深色三角：沿視線把那一段遠雲拿掉（只針對這個位置）。
- 日落 `DuskOzone` 改 0.0061：天空比上一版紫一點點，頭頂那片雲比上一版暗，還要調回。
- 第五輪（同日）：右邊雲帶和中間那朵改成跟島上大積雲同一種做法（`AzrReal_Band`，20 顆大小不同的立體圓團），不再是平面圖往上拉高；各高度都是同一批塔，一千呎那張也換上。取代第四輪的 `AzrReal_Dome`。
- 塔底下和鏡頭右下（兩公里內）那層低雲拿掉。圓團先用沒揉過的球粗算，離雲遠的地方不取圖。
- 日落 `DuskOzone` 退回 0.0054（太陽 4→6 度加到 0.0066），雲底粉橘補回來；海色補到 1.52 倍。
- `-AzrFlyCycles=n`：自動飛行高度來回 n 趟，測穿雲底用。結果：兩個方向換畫法的那一格都看得出來（放大看）：雲底下的畫法雲面有細沙，雲上面的比較柔；往上那一格整張平均差約是平常的 1.6 倍，往下的整張數字看不出來。還沒解決。
- 還沒過：一萬呎拍照約 159 毫秒（非獨占），比第四輪的 100 重；雲面放大有幾塊細沙；日落大雲兩個小破洞；三萬呎；日落 10 的黃；其他天氣、轉場、動態模糊、獨占測速沒測。

### r14f：拿掉海平線那塊灰藍

- 那一塊是 `AzrCloudReal.ush` 裡自己加的「海平線薄靄」（16 km 以外一層平塗的淡藍），整段刪掉，不用別的東西蓋。
- 白天、低空時 17～24 km 以外被壓扁、抹開的低雲不畫；日落保留（09 的天邊低雲）。
- 島四周只有立體的雲塔，不鋪扁平的低雲（`deckR`，照世界位置算，飛近不會冒出來）。
- `AzrOceanV2_WPO` 遠處的海照 d²/2R 彎下去（40→100 km 漸入）：量到的海平線俯角 1.76°／3.05°，地球該有的是 1.77°／3.07°（10,000／30,000 ft）。
- 高空時中層薄雲收掉，不在海面和地平線上抹成長條。數值都是【提案】。

### r14g（2026-12-24）：地平線的米色、立體積雲

- **地平線米白偏粉的原因**（三萬呎、關雲、一次改一項）：米氏散射關到 0 白天完全沒變；臭氧、多重散射、遠景薄霧、高度霧、地面反照率、飽和度、瑞利高度都不能單獨去掉。
  最大的一項是 `SkySpectralFix`（紅 ×1.17），剩下的是貼海面的空氣太厚、瑞利散射飽和。
- **修法** `SkyRealHorizon`（預設 1.8，0＝不改【提案】）：天空亮度的顏色倍率除、瑞利散射係數乘同一個數。頭頂的空氣薄，兩個抵銷，藍色不變；地平線飽和，只剩倍率，變成淡藍白。太陽 15° 以下不套用。沒有加任何一層。
- `SkyRealMie` 設 0 時，日落也真的是 0（以前會偷偷補 0.05）。
- **立體積雲**：`tools/ue/make_cumulus_bake.py`（numpy，自己算的，沒有外部素材）→ `T_AzrRealCum_Atlas.png` → `VT_AzrRealCum`。四朵，每朵 256×256×96 格，R＝到雲面的距離、G＝看得到多少天空、B＝溝、A＝看得到多少海面。
  `AZR_BAKE_AT` 擺位置。光從雲的表面算（不是取樣點），所以沒有細沙。
- 還沒做：換掉其他舊雲、獨占測速、穿雲。

## r14h（進行中，單朵雲還沒過審）

- 海：白天水色乘 (1, 1.22, 0.93)，近處、中間回到定案的漸層；遠處（3～28 km）法線不再往鏡頭傾，多反射天空，海平線那條線變柔（`AzrOceanV2.ush`）【提案】
- 立體積雲改成一朵細格 512×512×192：`tools/ue/sim_cumulus_blender.py`（Blender 煙霧模擬）→ `tools/ue/make_cumulus_hd.py <輸出> --sim <濃度.npy>`；`AZR_CUM=T_AzrRealCumHD` 換成自己排圓頂的那朵比較
- 遠處的新雲先關（`AZR_BAKE_FAR 0`），單朵過審再開
- 排法 `a`（一座高塔、兩側低肩）第 48 格最好，再晚會長成蘑菇雲；轉檔時切掉底部熱氣出口、清碎屑、收圓雲底。`b`、`c` 是另外兩種排法，還沒拍
- 側光暗面黑得像火山煙＝`CloudRealMsOcclusion` 0.85 把多重散射壓掉：白天在材質裡放開到 0.28（正午 0.50），天光加倍偏藍；太陽低時照舊，09 不動
- 天光擷取時立體雲不再加亮，不然海面映出一片片死白
- 側光時懸崖影子落在浪上碎成深色斑點：引擎預設水面不過濾虛擬陰影貼圖 → `r.Water.SingleLayer.(ShadersSupport)VSMFiltering=1`
- 雲疊在島前面的鋸齒：`r.VolumetricRenderTarget.UpsamplingMode` 4 → 2，時間沒增加
- 熱氣的大小決定雲像不像：一大團＝棉花糖、菇傘、捲邊；太小股再加亂流＝碎；r14j 用半徑 0.14～0.40、一陣一陣進氣（`sim_cumulus_blender.py`）
- r14j 三朵不同的雲疊成一份立體貼圖（`make_cumulus_hd.py --pack`）。UE 立體貼圖最多 512 層，超過的會被截掉、整份比例跑掉：每朵只能放 170 層
  第 0 朵＝b 第 39 格、第 1 朵＝a 第 46 格、第 2 朵＝c 第 37 格（c 是前一組參數：半徑 0.13～0.34、22 股、亂流 0.6、vorticity 0.22）

r14k（2026-12-24）
- 更正上面「懸崖影子落在浪上碎成深色斑點」的原因：不是水面沒過濾。分開關樹影和地形影後確認，海上只有一棵棵樹的影子，地形（ProceduralMesh）沒有投影子
- 改法：`AAzrIslandActor::AddShadowTile` 另外做一份 Nanite 地形，沉在地表下 8 m 投影子。一般靜態網格實拍不投，主畫面那一趟關掉也不投（原因未查到）
  還沒做：打包版在讀取時建不出 Nanite，要先存成資產；懸崖面上多出幾條直的暗紋，還沒修
- 三朵雲：第 0 朵＝b 第 40 格（SEED 5）、第 1 朵＝a 第 57 格、第 2 朵＝c 第 39 格（SEED 5）；轉檔時把雲裡的空洞填實（`FILL`＝7，離雲面 4 格內不補）
- 側光遠看偏糊是畫面取樣（`r.VolumetricRenderTarget.Mode` 0 → 3 同一朵就清楚，但很慢，沒有採用）
- 飛近還有：塔上白色顆粒、近看偏糊、在雲裡時高空薄雲邊緣呈方塊

r14l（2026-12-24）
- 雲面白色顆粒＝步長太長（49 m）。白天 CloudViewSamples 43、沒雲的地方一次跳 4 步；日落維持原本步長。高空薄雲改薄三倍、濃三倍，省回時間。
- 近雲＋高空薄雲在同一條視線會變硬邊色塊（引擎把距離平均）：每條視線自己判斷，隔著雲才收薄雲。第一個取樣點從 60 m 開始，不然鏡頭剛好在雲面時整片天空的薄雲都不見。
- 塔邊暗圈、梳紋＝沿用上一格：離三朵雲 7 km 內不沿用。雲的位置在 AzrWeatherDirector.cpp 和 AzrCloudReal.ush（AZR_BAKE_AT）各一份，要一起改。
- 右邊的雲換成 400 格模擬（wa400 第 48 格，圖集 pk_w）；圖集不在 Git。
- 崖影透水色：水色的一半改成不受影子遮的光，只在太陽 10～50 度時用，正午和日落不動。
- 影子地形用 ue/Scripts/save_shadow_tiles.py 存成資產（36 塊），DefaultGame.ini 已設定整個 AzrWeather 資料夾一起打包；還沒實際打包測過。
- -AzrOrbit=北ft,東ft,半徑m,起始角,轉幾度：繞飛錄影（搭配 -AzrFly）。改過著色器後第一次錄會先沒有雲，要重錄一次。
