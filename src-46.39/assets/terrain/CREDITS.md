# 地表貼圖來源

島嶼地表（`src/render/WorldView.ts` 的 `terrainMaterial`）使用的貼圖，建置時內嵌進 `dist/index.html`。
全部來自 Poly Haven（https://polyhaven.com），授權為 **CC0 1.0**（公眾領域，可商用、可修改、不需標示）。
原圖是 1024×1024，這裡縮成 512×512 並重新壓縮成 JPG。

| 檔案 | 用途 | Poly Haven 資產 |
|---|---|---|
| `rock_diff.jpg`、`rock_nor.jpg` | 陡坡與高處的岩石（顏色、法線） | `aerial_rocks_02` — https://polyhaven.com/a/aerial_rocks_02 |
| `grass_diff.jpg`、`grass_nor.jpg` | 草地與林地 | `aerial_grass_rock` — https://polyhaven.com/a/aerial_grass_rock |
| `sand_diff.jpg`、`sand_nor.jpg` | 沙灘 | `aerial_beach_01` — https://polyhaven.com/a/aerial_beach_01 |

法線圖是 OpenGL 慣例（`nor_gl`）。下載日期：2026-11-17。

## 島嶼地形高度資料（第 41.9 版）

`islands.bin` 由 `tools/build_islands.py` 從 AWS Terrain Tiles（Tilezen／Mapzen 的 Terrarium 格式高程圖磚，`s3.amazonaws.com/elevation-tiles-prod`）產生，
取七座真實島嶼的地形，縮放成遊戲的大小（El Hierro、Faial、La Gomera、Fogo、Santorini、Tristan da Cunha、Nevis）。

依資料提供者的要求標示來源（tilezen/joerd docs/attribution.md）：

* Mapzen
* Europe terrain data produced using Copernicus data and information funded by the European Union - EU-DEM layers;
* Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration
* United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.

## 第三關（淡水・八里，第 45.25 版）

* 地形：同上（AWS Terrain Tiles，z12），由 `tools/build_map_d03.py` 放大 2 倍（水平與高度）切成 14.4 km 的方塊。
* 地表分類：**ESA WorldCover 10 m 2021 v200**（CC BY 4.0）。標示：© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium。https://esa-worldcover.org
* 台北港與淡水河口的岸線、港池、防波堤：由 OpenStreetMap 圖磚（z15）的水域顏色抽出。© OpenStreetMap contributors，ODbL 1.0（https://www.openstreetmap.org/copyright）。
* 地表材質（`d03/albedo.jpg`、`d03/normal.jpg`，12 層，`tools/build_d03_textures.py`）：ambientCG（CC0 1.0）— Grass004、Ground037、Ground068、Rock063、Rock051、Ground080、Ground109、Asphalt031、Concrete034、Grass005、Ground106、Gravel043。
* 樹木替身貼圖（`assets/trees/`）：由 Poly Haven（CC0 1.0）的模型 island_tree_01、island_tree_02、tree_small_02、jacaranda_tree、fir_tree_01 烘焙（8 方位 × 3 仰角）；檳榔與竹叢是烘焙頁程序產生的模型（本專案自製）。

## 第三關的真實地理資料（第 45.26 版）

* 衛星底色（`d03/sat.jpg`、遠景 `d03/far_sat.jpg`）：**ESA WorldCover 2021 v200 的 Sentinel-2 RGBNIR 年度無雲合成影像**（10 m；圖磚 N24E120～N26E122），CC BY 4.0。
  標示：© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium。https://esa-worldcover.org
* 地面航照（`photo/p_*.ktx2`，永和、五股）：**內政部國土測繪中心 正射影像（通用版）**，WMTS PHOTO2 z18（約 0.5 m，影像上有原始的「NLSC 2024」標記）。政府資料開放授權條款第 1 版（https://data.gov.tw/license）；來源標示：內政部國土測繪中心。tools/d03_detail/nlsc_photo.py 重新取樣成遊戲座標、只調整整體亮度。
* 大台北盆地串流航照（`photo17/q_<i>_<j>.ktx2`，46.24）：內政部國土測繪中心 正射影像 PHOTO2 z17，政府資料開放授權條款第 1 版，來源標示：內政部國土測繪中心。tools/d03_detail/nlsc_dewm.py（縮放 0.5）去「NLSC 2024」標記，tools/d03_detail/nlsc17_tiles.py 切成 4032 m 一塊（2048²）、低頻色彩校正（對 Sentinel-2）。
* 石門水庫細部區（`shimen/s_*.ktx2`、`lazy/d03_shimen.bin`，46.22）：航照同上（WMTS PHOTO2 z18，tools/d03_detail/nlsc_dewm.py 去除「NLSC 2024」標記後 tools/d03_shimen/photo.py 重新取樣）；高程為**內政部 20 公尺網格數值地形模型 DTM**（TWD97 TM2、TWVD2001），政府資料開放授權條款第 1 版，來源標示：內政部。tools/d03_shimen/ 下 build_dem.py（取樣、湖盆）、shape.py（壩頂、溢洪道、後池堰）、water.py（滿水位湖面）、cover.py（依航照分林地/建成/農地）、pack.py。
  取自 `s3://esa-worldcover-s2/rgbnir/2021/`，由 `tools/build_d03_geo.py`、`tools/build_d03_far.py` 重新取樣、調色。
* 海岸距離場（`d03/coast_sdf.png`、`d03/far_sdf.png`）、岸壁折線（`lazy/d03_coast.bin`）：由上述 WorldCover 地表分類、Sentinel-2 近紅外與 AWS Terrain Tiles 高程推算。
* 遠景地形（`lazy/d03_far.bin`，±194 km）：AWS Terrain Tiles（terrarium z10），標示同上方「島嶼地形高度資料」。
* 建築外形與高度、高架道路與橋梁（`lazy/d03_struct.bin`，`tools/build_d03_struct.py`）：**Overture Maps Foundation**，release 2026-11-18.0（`s3://overturemaps-us-west-2/release/2026-11-18.0/`）
  * transportation／segment：來源 OpenStreetMap，© OpenStreetMap contributors，**ODbL 1.0**（https://www.openstreetmap.org/copyright）。
  * buildings／building：來源 OpenStreetMap（© OpenStreetMap contributors，ODbL 1.0）與 Shi, Q. et al. (2023), *East Asian building footprints and heights*, doi:10.5281/zenodo.8174931（**CC BY 4.0**）。
  * 依 ODbL：由上述資料衍生的 `d03_struct.bin` 同樣以 ODbL 1.0 提供。
* 淡江大橋：外形依公開資料自行建模（主橋 920 m、主跨 450 m、單塔不對稱斜張橋、塔高 211 m、橋面寬 44 m、通航淨高約 20 m；Zaha Hadid Architects 設計的「合十」造型主塔；2026-05-12 通車）。
  事實來源：維基百科「淡江大橋」條目（CC BY-SA 4.0，只引用數據、未複製文字）、Zaha Hadid Architects 專案頁。沒有使用任何第三方的 3D 模型。
