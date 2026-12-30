# Azure Requiem UE5 驗證（2026-12-20 起）

評估文件：https://claude.ai/artifact/5YuXbwwWz3GLoQPH1HqofG

這個資料夾只放 UE 版的**原始碼**（C++、Python、設定檔）。UE 的 Content（.uasset／.umap）、匯入素材、建置輸出一律不進 GitHub，放 `D:\Azure_Unreal\_work`。

## 飛控（Source/AzureRequiem/Flight）

- `AzrFlightCore.h/.cpp`：逐行移植自 `src/flight/FlightPhysics.ts`，純 C++、double 精度、不依賴 UE。
- `AzrFlightData.generated.h`：8 個機種與共通參數，由 `tools/ue/export-flight.ts` 從網頁版**實際生效**的數值（套用 `data/default-tuning.json` 後）產生，不手改。
- 逐格比對（網頁版 stepFlight vs C++）：

```bash
node tools/ue/run-export-flight.mjs <暫存資料夾>      # 也會重新產生 AzrFlightData.generated.h
g++ -std=c++17 -O2 -I ue/Source/AzureRequiem/Flight tools/ue/flight_parity_test.cpp ue/Source/AzureRequiem/Flight/AzrFlightCore.cpp -o <暫存資料夾>/parity
<暫存資料夾>/parity <暫存資料夾>
```

2026-12-20 結果：8 機種 × 9 情境（後燃器平飛、全拉桿、滾轉、High-G、減速板俯衝、爬到升限、低速失速、PSM、自動回正）共 70,080 格全部通過；最大位置差 0.4 µm、速度差 2e-8 m/s。
改飛控先改網頁版，再重跑比對；不在 C++ 這邊自己調手感。

## 遊戲邏輯（Source/AzureRequiem/Sim）

- 網頁版第一、二關的遊戲邏輯（資料表、地形、Aircraft、兵裝、AI、劇情導演、無線電邏輯…）的純 C++17 版，不依賴 UE。
- 計畫、對照表、進度、省略的東西、比對方法：[Sim/PORTING.md](Source/AzureRequiem/Sim/PORTING.md)；亂數的呼叫位置：[Sim/RANDOM_SITES.md](Source/AzureRequiem/Sim/RANDOM_SITES.md)。
- 比對：`sh tools/ue/run-sim-parity.sh <暫存資料夾>`（2026-12-20：資料表、地形、Aircraft、MissionScript 全部通過）。

## 立體雲形（r10，2026-12-23）

以下數值全是【提案】。

- 雲形：`tools/ue/make_cloud_shapes.py` 算出 512×512×96 的立體距離圖（R 到雲面的距離、G 相對高度、B 看得到多少天空），輸出到 `D:/Azure_Unreal/ue_import/clouds_real`，`build_real_cloud.py` 匯入成 `VT_AzrRealVol`。總表 `CloudRealVolKm` 0＝關（回到 r9 的平面圖拉高）。
- 建資產（照順序）：`make_cloud_shapes.py` → `build_weather_content.py` → `build_real_cloud.py` → `build_ground_content.py` → `build_island_real.py`。
- 雲底太平的原因：每朵雲共用同一個底部高度、只往上長（單一改動對照）。
- 海平線黑帶：高度霧造成（`r.Fog 0` 就消失）；寫實外觀除了霧天，高度霧濃度一律 0。
- 鏡頭前的雨：`Shaders/AzrRain.ush`、`M_AzrRainLens`（總表 `PostRealRain`）。
- 傍晚：`PostRealDuskGlow`（雲的餘暉，朝落日看兩段決定亮暗面）、`PostRealDuskEV`。
- 未解：鏡頭在雨雲裡時有一條淡橫線（亮度差約 2～3%）與顆粒，原因不明。已排除：地形陰影圖、海面、雲的高品質大氣透視、光束後製。海上光柱比 r9 弱。
- 效能：沒有變快的證據；量測沒有確認獨占，雜訊很大。陰天高空很可能比 r9 重。
- 拍照清單：`tools/ue/shots/r10.json`。Android 未測。

## 寫實雲與光柱＝遊戲預設（r9，2026-12-23）

以下數值全是【提案】。總表參數 `CloudLook`：1＝寫實（遊戲開場預設，`azrw::GameDefaults`）、0＝原本的網頁雲（切回後每個值和總表預設完全相同，單元測試有查）。

- 各天氣的寫實數值在 `AzrWeatherParams.cpp` 的 `RealOverrides`／`RealGlobals`；雲的造形參數是總表的 `CloudReal*`，導演程式每格寫進 `MPC_AzrCloudArt`（名稱去掉 `CloudReal`）。
- 建資產（照順序）：`build_weather_content.py` → `build_real_cloud.py` → `python tools/ue/make_grove_meshes.py D:/Azure_Unreal/ue_data/grove` → `build_island_real.py`。缺資產時自動退回網頁雲、舊的島。
- 光柱：雲影投進大氣（`SunCloudShadowOnAtmosphere 1`）＋水氣（`SkyRealMie`）。不用高度霧：海平線暗帶是高度霧造成的（單一改動對照：霧關掉暗帶消失、光柱還在）。
- 陰天破洞：原因是大泡泡把薄雲層挖穿；`CloudRealDeck` 1＝整片雲層，挖得再深也留底。
- 地面雲影被切成直線：雲影圖範圍 150 km 造成，寫實外觀用 60（`SunRealShadowKm`）。
- 飛進雲裡的橫線與細顆粒：往天空和往海面的視線步長差好幾倍造成；寫實外觀讓 `DistanceToSampleMaxCount`＝追蹤距離（100 km），步長一致。
- 雨幕：雲材質直接在雲底到海面之間畫一束一束的雨（`WeatherRain`、`CloudRealRainExt`）。沒有用 Niagara，鏡頭前沒有雨滴。
- 島：`Shaders/AzrIslandReal.ush`＋`M_AzrIslandReal`；樹是自己算的網格（Nanite），沒有用外部素材。`AzrIsland_Forest` 和 `AzrIslandActor.cpp` 的 `ForestAmount` 是同一條式子，要一起改。
- 拍照清單：`tools/ue/shots/r9.json`。`r8_proto.json` 是在預設還是網頁雲時拍的，重拍要在每張的 `params` 最前面加 `"CloudLook": 0`。
- 未測：Android（這些設定在手機上幾乎一定太重）、正式的獨占效能量測。

## 寫實雲與光柱小樣（r8_proto，2026-12-23）

方向：不再逐項追平網頁版的雲，改以 GTA6 那種雲與雲縫光柱為目標。以下數值全是【提案】；當時遊戲預設還是原本的雲材質（r9 起改成寫實雲，見上一節）。

- 小樣 A（體積雲）：`Shaders/AzrCloudReal.ush`、`Scripts/build_real_cloud.py`、`tools/ue/make_real_cloud_textures.py` → `M_AzrCloudReal`、`MPC_AzrCloudArt`。密度＝大尺度覆蓋圖決定雲團 → 低頻 Perlin-Worley 決定形狀 → 高頻只咬邊緣，再加高度剖面與捲曲擾動；卷雲另外畫在平面上。
- 小樣 B（SVT 雲）：`tools/ue/make_cumulus_vdb.py`（用 Blender 內附的 Python 與 openvdb 產生 .vdb）、`Scripts/build_vdb_cloud.py` → `SVT_AzrCumulus`、`M_AzrSvtCloud`。引擎預設只追 300 m，要設 `r.HeterogeneousVolumes.MaxTraceDistance 3000000`、`MaxShadowTraceDistance 1000000`、`MaxStepCount 1024` 才看得到。
- 拍照清單：`tools/ue/shots/r8_proto.json`，內含每一張實際用的全部數值。清單的新欄位：`cloud_material`、`art`（雲的造形參數）、`props`（元件屬性）、`hv`／`hv_material`（SVT 雲）；每張拍完自動還原。
- 真正在空氣中的光柱需要四樣一起開：`SunCloudShadowOnAtmosphere 1`、`SunCloudShadowStrength 1`、體積霧（取樣雲影圖）、`r.SkyAtmosphere.FastSkyLUT 0`＋`FastApplyOnOpaque 0`。雲底要高（這次 8,500 ft），光束才拉得長；雲底 1 km 左右時光束只剩海平線上一小條。
- `r.VolumetricRenderTarget.Mode 0` 會讓新雲出現雜點，小樣用 1。
- 未解：陰天蓋不滿、海平線暗帶、雨雲像一整塊、沒有雨幕、沒有飛行中的動態檢查、沒有獨占顯示卡的效能數據、Android 未測。

## 物理算出來的雲（r11，2026-12-23）

以下數值全是【提案】。只做了晴天；多雲、陰、雨、雷雨仍是 r10 的雲形。

- `tools/ue/cloud_les.py`：小型大氣模擬（海面加熱、上升、凝結放熱、混進乾空氣消散）。先 256² × 48 格（100 m）算 80 分鐘的天氣，再 512² × 96 格（50 m）算 8 分鐘。參數 `wide`＝較矮較寬的雲（現用）。
- `tools/ue/bake_cloud_les.py`：烤成 512×512×96 的 `T_AzrRealLes_Atlas.png`（R 到雲面的距離、G 雲水量、B 看得到多少天空），`build_real_cloud.py` 匯入成 `VT_AzrRealLes`。
- 用法：
  1. `python tools/ue/cloud_les.py D:/Azure_Unreal/ue_data/les/w.npz 80 8 wide`（只用處理器，約 25～30 分鐘）
  2. `python tools/ue/bake_cloud_les.py D:/Azure_Unreal/ue_data/les/w.npz D:/Azure_Unreal/ue_import/clouds_real`
  3. `build_real_cloud.py` → `build_ground_content.py`
- 總表：`CloudRealLesKm`（0＝關）、`LesGrow`、`LesThin`、`LesOffN／LesOffE`（整片平移）。`CloudRealCeil`（有破洞的薄雲頂）已接好、還沒有天氣在用。
- 海面：`AzrOcean_BodyVar` 讓海水有深淺與細紋，份量跟著 `OceanRealTint`。
- 修正：`PostExposureBias`、`PostSaturation`、`PostContrast`、`OceanRoughness` 以前不算天氣欄位，寫在各天氣裡的值不會生效；現在寫實外觀會套用。雷雨原本寫著卻沒生效的 −1.2 已拿掉，畫面維持不變。
- 海上光柱比 r9 弱的原因（單一改動對照）：r9 是有破洞的整片雲頂；r10 是分開的雲，光從旁邊漏掉。尚未修。
- 未解：10,000 ft 那朵雲中間有圓洞；傍晚偏粉紫；近處海面細紋；每 60 km 重複。這輪未正式測速、未拍飛行連拍。
- 拍照清單：`tools/ue/shots/r11.json`。

## 畫好的天空分布圖（r12，2026-12-23）

做法換成「先擺對整片天空，再談細節」。`tools/ue/make_sky_layout.py` 把照底稿手畫的雲區（畫面座標）投到雲底平面，做成一張 102.4 km 的分布圖；畫的範圍以外由程式補。

- `T_AzrSkyLow`：離雲邊的距離、團塊、厚度、雲底起伏；`T_AzrSkyHigh`：中層薄幕、卷雲、波紋。`build_real_cloud.py` 匯入。
- `CloudRealSky 1` 才會用（預設 0，各天氣目前都不用；等導演看過再換）。相關參數：`SkyThick`、`SkyMid`、`SkyCir`。定稿用的整組數值在 `tools/ue/shots/r12.json`。
- 太薄的雲不挖凹凸，只留濃淡，才有透光的薄紗。
- 海水：`tools/ue/make_shore_map.py` 產生離岸距離圖 `T_AzrShore`；離岸 100 m 內維持翠綠，100～700 m 轉成藍【提案】。圖只涵蓋參考島。
- 海面細波改用貼圖（`make_ocean_slopes.py`），取代原本 16 道正弦波（會出現指紋狀的圈）。
- 拍照清單多了 `vfov`（垂直視角，度）。
- 先跑 `build_real_cloud.py`，再跑 `build_ground_content.py`（海面材質要用 `T_AzrShore`）。

## 海面倒影、起伏與主角大積雲（r13，2026-12-23）

拍攝清單 `tools/ue/shots/r13.json`。數值全部【提案】。

- **倒影**：天空和雲＝天光即時擷取，擷取點每格放在鏡頭在海面下的鏡像點（平海面的倒影方向才對；原本固定在地圖原點）。水面不走 Lumen 反射（`r.Water.SingleLayer.Reflection=2`），不然會有顆粒。
- **島的倒影**：`AzrV2_IslandReflect` 沿反射方向走岸邊貼圖（G 在陸上存負的高度），打中後取畫面上那一點的顏色。打中時鏡面反射關成 0，引擎會把水裡的光整份放出來，所以散射要自己扣掉反射那一份。
- **漸層變髒的原因**：倒影太強、抖動太大，白雲被抹成一層灰白。`OceanReflection` 0.85 → 0.4、`AZR_V2_REFL_CALM` 0.32。水色參數沒有動。
- **起伏**：`AZR_V2_FACE` 依浪面朝向調海水散射的濃淡（同一個海色）；`OceanV2CrestSSS` 是總開關。
- **主角大積雲**：`AzrReal_Hero`（`CloudRealSky` 1 且 `CloudRealLesKm` > 0 才有），取 r11 大氣模擬雲的一塊，不重複；背光面補光借用 `CloudRealLesMix`。布局圖左邊的薄雲不畫（`make_sky_layout.py` 的 `HERO`）。
- **高空收光**：布局天空白天 8,000 → 28,000 呎收 0.6 級。
- 布局天空 r13h 起是晴天的遊戲預設；海的新數值也是。
- 未測：獨占速度、`tools/ue/ground_run.sh`（這台沒有 g++）。已知：日落後海平線有一條細黑線（舊海面也有）。

## 雲頂高度、同一套暗面、海面湧浪（r13c，2026-12-23）

拍攝清單 `tools/ue/shots/r13c.json`。數值全部【提案】。改完要先跑 `make_sky_layout.py`，再跑 `build_real_cloud.py`、`build_ground_content.py`。

- **暗面同一套**：主角大積雲和旁邊的雲帶共用 `AzrCloudReal.ush` 的同一段受光（`AZR_KEY_WHITE`、`AZR_SHADE_TINT`）；r13b 主角雲有自己的補光，所以顏色不同。
- **雲頂有高低**：`make_sky_layout.py` 把雲頂高度畫進布局圖 B 色版（16 位元；8 位元會出現等高線）。側面推太多會刷成斜紋，指數太大會像雪山，都實拍過。
- **從高空看**：`above`（鏡頭高過雲底）另外收光、壓暗雲谷，薄雲也有自己的頂。
- **近岸翠綠**：r13b 的浪面明暗在近岸收小（`O.Deep`）。
- **湧浪**：`AzrV2_Swell`，解析式，頂點和法線同一條公式。
- **遠處海面**：1.5 公里外沒有真的起伏，貼著海看會變一條灰帶；`AZR_V2_FARTILT` 把遠處法線往鏡頭傾。海島倒影改用沒傾的 `NormalIsl`，不然島會從倒影裡消失。
- **海平線**：海是平的，海平線永遠在平視線上（導演 2026-12-27 拿掉地球曲率）；怎麼跟天空接見 `docs/flat-world.md`。
- 參考：shader-skills（MIT）的做法重寫成 HLSL，沒有照貼；高空對照用 wordpress.org 的 CC0 照片，不進 repo。
- 未測：獨占速度、`tools/ue/ground_run.sh`（這台沒有 g++）。日落的小雲邊緣有鋸齒，還沒修。

## 海面倒影柔邊、浪打散、岸邊泡沫（r13d，2026-12-23）

數值全部【提案】。材質節點有改：要重跑 `build_ground_content.py`。白天的海已在 UE 裡拍過、看過；移動中會不會閃還沒測。

- **灰褐色硬邊塊**：原因是島倒影「打中／沒打中」一刀切，加上近處浪面是乾淨的鏡子。改成比較反射仰角和島稜線仰角，`AzrV2_IslandReflect` 回傳 0～1 的覆蓋；近處（900 → 3,000 m 漸變）倒影用的浪坡收小、顏色往水色靠。遠處照舊。
- **湧浪**：六列波長 64～241 m、方向 −41°～＋33°，另一列從側面 107° 交叉；每列有自己的浪群和相位飄移。長湧浪 ×0.85，FFT 第 0 層 ×1.3（`AZR_V2_LONG`）。
- **貼圖重複**：兩份貼圖各轉不同角度，座標加低頻扭曲（`AzrV2_WarpP`，微分有算進法線），第 1、2 層乘陣風起伏，從高處看時第 1 層坡度收小。
- **岸邊泡沫**：網狀破碎紋理 `AzrV2_Lace`，沖刷線沿岸連續。

## 每個高度同一批雲、天空成為遊戲預設（r13h，2026-12-23）

數值全部【提案】。

- **天空＝遊戲預設**：晴天的布局天空整組數值在 `RealSkyOverrides()`（`AzrWeatherParams.cpp`），開遊戲就是這套；海面測試格線預設關。其他天氣和天空心情（`mood_*`，積雲晴天除外）仍用原本的雲。
- **`CloudRealSky` 選雲形**：1＝一萬呎那套用在所有高度（預設）、2＝三萬呎那套、3＝原本低空那套、4＝照鏡頭高度換（r13f 以前，爬升時雲會冒出來、塔會變矮）、0＝不用布局天空。
- **大團塊雲形**：`AzrReal_Edge` 的 `hi2` 區塊；`hz3`（6,000～8,500 m）只換深淺和細節。擺位的補丁是寫死的座標，換地圖或換分布要重擺。
- **海色**：天光即時擷取會拍到頭頂的亮雲，把海照得又亮又綠；`AzrReal_Media` 只在擷取時（`RealTimeReflectionCapture`）把頭頂的雲收暗。
- **日落**：逆光的雲加天光、表面放軟。以前日落拍的是舊天空，那時的結論不要再用。
- **動態模糊預設關**（`r.DefaultFeature.MotionBlur=False`），主控台可再打開。
- **海**：鏡頭 800～2,500 m 之間湧浪明暗淡出、高空粗糙度加倍，波紋和直條光柱才不會出現。
- **日落**：`RealAerialK` 讓大氣透視隨太陽高度變小（4 度以下 0.15，35 度以上 1），遠雲不會變成黃色剪影；太陽附近的雲心收暗；海的底色往深藍收。
- **測過**：300 呎連續飛行 10 秒、1,000→30,000 呎 40 秒連續爬升（每格縮圖差異沒有突然的跳動）。
- **已知問題**：爬升穿過 5,000～6,750 呎時，近處的雲有拖影和鋸齒邊。
- **還沒測**：獨占測速。
