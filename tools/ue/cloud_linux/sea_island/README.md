# 雲端 Unreal：海、島、樹、光影

接在 `../README.md` 的步驟後面。成品放共用資料夾 `Azure_Requiem/ue_cloud_out/評審/雲端Unreal_工具/海和島/`，解開就能用，不必重跑。

## 從頭做一次（專案在 /opt/azr/proj、資料在 /data）
1. `make_data.sh`：海的浪、島的地形、岩面、樹、貼圖的原始資料。`/data/src` 先放 `islands.bin` 等線上素材。
2. `py.sh … build_sea.py`：匯入 3 張貼圖，再原樣跑 `ue/Scripts/build_ground_content.py`；海和島放進 WeatherLab。
3. `py.sh … ue/Scripts/save_rock_tiles.py`（`AZR_ROCK_DIR`），再 `ue/Scripts/build_island_real.py`（`AZR_GROVE_DIR`、`AZR_ISLE_NEAR_DIR`）。
4. SM5 沒有 Nanite，要多兩步，只改雲端這份 Content，不要拿回導演的電腦：
   - `rock_full_mesh.py`：岩面替代網格由 1% 改 100%。
   - `python3 tools/ue/mobile/make_grove_lods.py <資料夾>`，再 `AZR_GROVE_LOD_DIR=<資料夾> grove_lods.py`：遠看樹用手機版那三層。不做的話 26 萬叢樹每叢畫滿，拍不動。
5. 開 Unreal 時加 `-ini:Engine:[ConsoleVariables]:azr.IslandFile=<路徑>/islands_soft.bin`（程式預設是 Windows 路徑）。

## 黃邊
畫面最下面 7 列藍色變 0，只發生在那裡沒有任何地面或海的時候。同一張 480×270 只換場景：沒有海有黃邊，有海就正常。引擎裡是哪一步沒查。
