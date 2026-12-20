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
