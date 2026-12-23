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

## 寫實雲與光柱小樣（r8_proto，2026-12-23）

方向：不再逐項追平網頁版的雲，改以 GTA6 那種雲與雲縫光柱為目標。以下數值全是【提案】，導演還沒定案；遊戲預設仍是原本的雲材質。

- 小樣 A（體積雲）：`Shaders/AzrCloudReal.ush`、`Scripts/build_real_cloud.py`、`tools/ue/make_real_cloud_textures.py` → `M_AzrCloudReal`、`MPC_AzrCloudArt`。密度＝大尺度覆蓋圖決定雲團 → 低頻 Perlin-Worley 決定形狀 → 高頻只咬邊緣，再加高度剖面與捲曲擾動；卷雲另外畫在平面上。
- 小樣 B（SVT 雲）：`tools/ue/make_cumulus_vdb.py`（用 Blender 內附的 Python 與 openvdb 產生 .vdb）、`Scripts/build_vdb_cloud.py` → `SVT_AzrCumulus`、`M_AzrSvtCloud`。引擎預設只追 300 m，要設 `r.HeterogeneousVolumes.MaxTraceDistance 3000000`、`MaxShadowTraceDistance 1000000`、`MaxStepCount 1024` 才看得到。
- 拍照清單：`tools/ue/shots/r8_proto.json`，內含每一張實際用的全部數值。清單的新欄位：`cloud_material`、`art`（雲的造形參數）、`props`（元件屬性）、`hv`／`hv_material`（SVT 雲）；每張拍完自動還原。
- 真正在空氣中的光柱需要四樣一起開：`SunCloudShadowOnAtmosphere 1`、`SunCloudShadowStrength 1`、體積霧（取樣雲影圖）、`r.SkyAtmosphere.FastSkyLUT 0`＋`FastApplyOnOpaque 0`。雲底要高（這次 8,500 ft），光束才拉得長；雲底 1 km 左右時光束只剩海平線上一小條。
- `r.VolumetricRenderTarget.Mode 0` 會讓新雲出現雜點，小樣用 1。
- 未解：陰天蓋不滿、海平線暗帶、雨雲像一整塊、沒有雨幕、沒有飛行中的動態檢查、沒有獨占顯示卡的效能數據、Android 未測。
