# Azure Requiem UE5 驗證（2026-12-20 起）

評估文件：https://claude.ai/artifact/5YuXbwwWz3GLoQPH1HqofG

這個資料夾只放 UE 版的**原始碼**（C++、Python、設定檔）。UE 的 Content（.uasset／.umap）、匯入素材、建置輸出一律不進 GitHub，放 `D:\azr_store`。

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
