# 一關好幾座島（2026-12-30）

- 關卡裡只放一個 `AAzrIslandActor`（主島，那一關最大的）；開場建好後由它生出同一關其他的島（`Lead`、`Mates`）。第一關 7 座、第二關 6 座，中心、大小照網頁版 `islandData.ts`、`islandData_d02.ts`（`azr::ground::Islands(關)`）。
- 要島的東西一律問 `AAzrIslandActor::Find(World)`（主島），不要自己 TActorIterator：會拿到別座島。
  - `LandHeightM(北, 東)`：所有島取最大。飛機撞地、敵機、飛彈、雷達、地面砲都走 `AAzrJetPawn::GroundAt` → 這裡，和看到的岩面是同一份高度檔。
  - `UseMap(1／2)`：換關的島（影子、岸邊、倒影、樹都重建），其他數字＝沒有島。要好幾秒，只能在讀取畫面後面叫，叫完等海面和影子圖更新一格再開畫面。`GetSerial()` 變了＝島換過。
- 影子圖、岸邊距離場、倒影山高表：全部的島拼成一張，每座島的大小照「誤差和主島差不多」決定（`kIsleShadowCellM` 等，12/30 起，以前其他島一律縮一半）：影子 La Gomera、Fogo 改 1536，岸邊一格 38.5 m 以內，倒影維持 128（加細到 240 對正解沒有變準）。位置由 `PackIsles` 排，寫在圖裡，著色器照圖上寫的找。第一關：影子 162 MB、岸邊 37、倒影 80【計算，ROG 沒量】。樹冠蓋住圖（CanopyCover）改存 R5G6B5，七座島省約 41 MB。著色器用 `ShoreBox.w`（幾座島）> 1.5 走拼圖。
- 削緩（`soften_islands.py`）：第二關六座和 Santorini 在稜線會少 8 m 以上的地方保持網頁版的高度，只收 68° 以上（`RIDGE`、`restore`）；其他島和主島一樣削到 57° 左右。`island_rock.py` 也把被攤平的山頂補回。最高點（網頁版／現在，陸地墊高約 14 m 已含）：Lord Howe 804／804、Boreray 333／358、Hirta 405／420、Pitcairn 329／343、Malpelo 206／220、Redonda 268／283、Santorini 570／588。
- 核爆、雲影：`AzrIsleCloudMap` 只有一份，跟著離鏡頭（有核爆時離爆心）最近的島。
- 在記憶體裡建圖時名字要唯一（`MakeUniqueObjectName`）：同名的 `CreateTransient` 會蓋掉前一張，12/30 之前七座島都用到最後一座島的樹木分布圖（有樹影沒有樹、樹底下沒有影子，主島也是）。現在共用同一張會記錯誤。
- 正對著陡坡看時樹的圖片會淡掉、改用畫在地面的樹冠。樹冠不能吃 `AzrTree_Long` 的長影子（那是從地面往上找的，樹的正下方一定在影子裡），吃了整棵樹是一塊黑；12/30 改成只落在樹冠蓋不到的地上（`AzrCanopy.ush`）。改這個檔之後島的材質要重建。
- 樹的圖片淡掉時不能照螢幕點排亂數（`InterleavedGradientNoise`）：淡到一半的樹會蓋一片規則細格子（橫 2.2 點、直 3.2 點），抗鋸齒多等幾格也不會消。12/30 改成 `AzrCard_Keep`：葉叢凹處先不見，亂數跟著圖片走。
- 【圖片和地面的樹冠要重疊著換】兩份用同一條曲線交換時，岩壁上兩邊的坡面法線差幾度，圖片已經淡掉、地面那份又先收走，剩下影子沒有樹。地面那份改用 AzrCanopy_GroundK 晚一段收（59 度開始、49 度收完）；再晚（53～43 度）會把近處樹間的影子填平。只改著色器，材質不用重建。
- 樹冠上直排橫排的織布紋（12/30 查圖）：烘圖時葉叢排在 1.9 m 的整齊格子上，從正北、正東看會對齊。不是壓縮、影子、抗鋸齒或讀圖（放大一倍算，紋路一模一樣）。改 `canopy_bake.py` 的 `clump`：格子歪著轉、慢慢扭曲、團心全亂。扭曲量 0.55 會把葉叢拉成斜長條，用 0.18【提案】。五種樹的圖全部要重烘。
- 針葉樹（C 種）以前每層枝葉等距、水平，遠看是一條條等距細紋。12/30 改 `make_grove_meshes.py`：每層間隔、傾斜、每枝高低和長短不一；樹的位置、高度不變，另外四種一個位元都沒變。要重烘 `T_AzrGroveCard_C`、`CardT_C`、`T_AzrCanopyA／N／H`。
- 用簡化岩面（`AZR_ROCK_FB` 小於 1）拍近景，草坡和林子裡會有黑塊沒有樹：是岩面高過高度檔、把樹埋住，不是著色器的錯。
- 已知限制：雲底被島照亮的反光只算主島；`azr.IsleAmbient`（預設關）的圖只有主島。

## 檔案
| 誰 | 岩面 `/Game/AzrWeather/Ground/Rock/` | 高度檔 `Content/AzrWeather/Ground/` |
|---|---|---|
| 第一關主島 | `SM_AzrRock_00` | `rock_height.bin` |
| 其他 | `SM_AzrRock_D01_1_00`～`_6_`、`SM_AzrRock_D02_0_00`～`_5_` | `rock_height_D01_1.bin`… |

第二關原始高度：`islands.bin` 旁邊的 `islands_soft_d02.bin`，沒有才用 `islands_d02.bin`。

## 重做
1. `python3 tools/ue/island_rock.py <輸出>/D01_1 <islands_soft.bin> D01:1`（第二關 `<islands_soft_d02.bin> D02:0`），一座 15 秒～3 分鐘。
2. `AZR_ROCK_DIR=<輸出> AZR_ROCK_LIST=D01:1`，跑 `ue/Scripts/save_rock_tiles.py`。一座一次（記憶體）。
3. 用到 `AzrIsleShadow.ush`、`AzrOceanV2.ush` 的材質要重建：`AZR_GROUND_ONLY=ocean_v2` 的 `build_ground_content.py`、`AZR_ISLE_ONLY=materials` 的 `build_island_real.py`。**沒重建會照舊只認得一座島**。

## 核對
- `sh tools/ue/ocean_perf/isle_atlas_check.sh <暫存> <高度檔> 1`（第二關 `2`）：拼圖和每座島各一張逐點比，約 20 秒。
- 遊戲裡 `azr.IslandCheck`：每座島岩面的每個頂點和 `LandHeightM` 比，寫進記錄；`azr.IslandUse 2`：直接換成第二關的島。
- 雲端沒有 Nanite：匯入時加 `AZR_ROCK_FB=0.1`（替代網格留一成，只給雲端拍圖；全留會吃滿 15 GB，一格要一分鐘），開遊戲加 `azr.Isles=2`、`azr.IsleTreePaint=2`。
