# 防空砲、飛彈車、艦艇（只管畫）

規則在 `Sim/AzrGround`（逐步比對過），這裡只讀它的狀態。哪一關都能用：`AAzrGroundUnits::Begin(Sim)`。

| 檔案 | 做什麼 |
|---|---|
| `Game/AzrGroundUnits.{h,cpp}` | 擺模型、燒毀、黑煙、浪花、航跡、預熱、測試用的主控台指令 |
| `Game/AzrWakeCore.h` | 航跡和浪花的算式（純 C++），`tools/ue/ground_units/run_parity.sh` 和網頁版逐值比對 |
| `Shaders/AzrWake.ush` | 航跡的上色 |
| `Scripts/build_ground_units.py` | 建網格、貼圖、材質；素材由 `tools/ue/ground_units/make_ground_units.py` 從網頁版的三個 .glb 轉 |
| `Game/AzrCombat.cpp` | 接線：Init、Reset、Leave、Step、Draw、Warm。缺素材時島上防空自動不放 |

## 網頁版／現在（`src/render/GroundView.ts`）

| 項目 | 網頁版 | 現在 |
|---|---|---|
| 大小 | 砲、車 ×5，艦艇 250 m | 同 |
| 轉向 | 整台轉向目標；.glb 只有一個網格、沒有關節 | 同。不切網格、不自做樞紐，所以沒有「只有砲塔轉」 |
| 高度 | 地形 − 0.3 m；船 0 − 下沉 | 同 |
| 多遠不畫 | 陸上 25 km、船 60 km | 同 |
| 開火 | 曳光彈、地對空飛彈（彈體 ×1.3） | 同（曳光彈和飛彈是原有的） |
| 被打壞 | 爆炸 1.6 × boomAircraft，換成燒黑的模型，歪 ±.12、±.08 弧度 | 同 |
| 燒黑 | 顏色 ×（.06, .055, .05）、金屬 ×.4、粗糙度至少 .6、反光 ×.3 | 同（反光用 Specular ×.3） |
| 黑煙 | 陸上 180 秒、船 240 秒，最後 15 秒漸弱 | 同 |
| 沉沒 | 只有被核爆震波掀翻的船會沉（.9 m/s、到 30 m）；被飛彈打壞的留在海面燒 | 同 |
| 航跡、浪花 | 三條帶子、每秒重建 20 次 | 同，比對 67,717 個值不符 0 |
| 航跡顏色 | 固定 .93／.97／1，夜裡也一樣白 | **不同**：同一個顏色當反照率，只吃太陽、月亮、天空和雲影（專案規則：不畫固定顏色） |
| 航跡和海浪的前後 | 平海面，深度偏移 | **不同**：海面有起伏，帶子沿視線往鏡頭移到離海 4 m 高【提案】，畫面上的位置不變 |
| 在蕈狀雲後面 | 照畫 | **不同**：被遮住（和原有的煙同一套 NukeCover） |

自由飛和打靶場沒有島上防空（同網頁版 `freeFlight`），船照樣在。

## 測試（主控台，平常都是空的）

`azr.TestGround "sam 0 120 40 15"` 鏡頭盯著第 0 台飛彈車（距離、方位、仰角）；`azr.TestGroundHit "gun 1"` 打壞；`azr.TestGroundNuke "ship 1 1500 300"` 旁邊引爆核彈；`azr.TestGroundFly "gun 0 3000 300 180"` 自機搬到 3 km 外對準它飛。種類是 gun、sam、ship。
