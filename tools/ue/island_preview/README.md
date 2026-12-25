# 島：峭壁修緩、綠化、打散重複（12-25；只有離線小樣，未在 Unreal 編譯、實拍、計時）
數值全部【提案】。導演 12-25：地面和峭壁看得出貼圖重複、峭壁修緩一些並加綠化帶、只有最近崩落的地方露石頭。

ROG 重跑（依序）：
1. `python tools/ue/soften_islands.py D:/azr_store/assets_source/terrain/islands.bin D:/azr_store/assets_source/terrain/islands_soft.bin`（原檔不動；約 2 秒）
2. `python tools/ue/island_rock.py`（預設就讀 islands_soft.bin；要保留舊的立體島先把 `D:/azr_store/island_rock` 和 `Content/AzrWeather/Ground` 複製一份）
3. 編譯 C++（AzrIslandActor 改了種樹規則、多一個 `SoftIslandsBinPath`）
4. `save_shadow_tiles.py`、`save_rock_tiles.py`、`build_island_real.py`
5. 山谷雲霧要開時：`fog_ground.py` 的輸入改給 islands_soft.bin 重產 T_AzrFogGround

切回舊樣：`SoftIslandsBinPath` 清空、`island_rock.py D:/azr_store/island_rock <islands.bin>` 重跑第 4 步；地表材質退回改之前的 AzrIslandReal.ush。

- 海岸線（高度 0 的格子）和原檔完全相同，岸邊距離場不用重烘。只削低、不墊高，最高點不變。第一關主島：超過 45 度的陸地 6.4% → 4.1%，超過 55 度 2.2% → 0%（55 m 格）。
- 疤（露石頭的地方）三處同一條式子：AzrIsland_Scar、ScarAmount、island_rock.py 的 scar。林地：AzrIsland_Forest、ForestAmount。改一處要一起改。
- 遊戲規則（Sim/AzrTerrain）仍讀原檔，峭壁處和畫面會差最多約 580 m；做關卡時要決定改讀 islands_soft.bin。
- 地面每像素平均取樣：63 次 → 27～52 次（離線數的，不是毫秒）；立體島三角形 1,104 萬 → 590 萬；樹叢 26.1 萬 → 29.8 萬。
- 小樣：`python tools/ue/island_preview/run.py <網格資料夾> <T_AzrRealMap.png> <輸出.png> 北m 東m 高m yaw pitch vfov 太陽方位 太陽仰角`。天空、海、光線是假色。
- 沒看過：Unreal 的光線與陰影、樹在陡坡上會不會懸空、飛行中遠近切換、動態。

## 第二輪（2026-12-25）：高處台地、貼地的雲

- 高處台地（約 950 m 以上）的疏密在 `AzrIsland_Surface`（青綠、枯黃、石楠灌叢、露土），樹林成叢在 `AzrIsland_Forest` 和 `AzrIslandActor.cpp` 的 `ForestAmount`，兩邊同一條式子；草地上的散樹只在 `PlantGroves` 的 `Scatter`。數值都是【提案】。
- 貼地的雲：低雲雲底（r33_isl_high 是 1,300 m）比台地低，雲切進地面。`AzrSkyKit.ush` 的 `AzrKit_OffGround` 用 `T_AzrFogGround` 的 B 欄（附近 900 m 內最高的地面）把離地太近的低雲削掉，離鏡頭 9～15 km 漸漸關掉。
- 一定要有 B 欄的新圖：`python tools/ue/cumulus_field/fog_ground.py <islands_soft.bin> <AZR_KIT_DIR>`，再跑 `ue/Scripts/build_sky_kit.py`。沒有這張圖時 `GndOn`＝0，雲和以前一樣。
- 切回舊的雲：把 `build_sky_kit.py` 的 `GndOn` 寫成 0 重建材質。
- 離線查過：樹幹底懸空 92 棵／1,645,497 棵（用種樹高度圖算，不是對實際網格）；雲的 05、08、09、400 ft 小積雲、14,000 ft 雲海開關前後逐像素相同。Unreal 還沒編譯、實拍。
- 日落背光的島上有 1～3 像素的亮點（r32、r33）：17:58 那張能反投影到島上的 17 點，全部離 8×8 塊的接縫 12 m 以內（隨機落在 30 m 內只有約 3%）。原始網格焊起來沒有破洞，推測是 Nanite 各塊分開簡化後裂開。`island_rock.py` 的 `SKIRT` 給每塊加往地下折的裙邊；四個離線機位逐像素不變。要重做島的網格才有效，裂縫本身離線重現不了，要看實拍。
- 島腳像積雪（r33 塔群 17:04）：是畫在地面上的「山谷水氣」，不是沙灘或浪花。太陽約 13 度時蓋得最濃，地面換成淺色、樹只蓋六成，變成白地黑樹。`AzrIsland_VapourBase`／`VapourTree` 在太陽低於約 14 度時改用深色、樹和地面蓋一樣多；高於約 23.6 度和以前相同。`island_preview` 模式 3 會加上水氣。改完要重跑 `ue/Scripts/build_island_real.py`。
- 接縫亮點第二次修（r34 加裙邊後 29→28 點，沒有用）：離線把每塊隨機挪 ±5 m 模擬裂縫，照 Unreal 的單面畫法，17:58 機位漏出 19 個天空像素、16:12 機位 45 個；改成雙面都是 0。`M_AzrIslandReal` 因此改雙面。裙邊在離線也有效、在 Unreal 沒有，原因未查到（可能被 Nanite 簡化掉，或那次用的不是新網格）。

## 近看（r34 退件：樹像同一種圓球、草地糊）

- 樹：`make_grove_meshes.py` 改成 A～E 五種（闊葉混合、平頂寬冠、松、灌叢、高矮雜木），葉子是一片片小枝葉；底色搬到 `AzrGrove_Base`；`PlantGroves` 依區域、高度、坡度選種。五個檔要一起匯入，少一個就不種樹。
- 地面：`AzrIsland_Surface` 的「近看的細部」加灌木叢、草叢、岩石裂縫，一個像素大於約 2.2 m 就淡掉。
- 近看小樣：`AZR_GROVE=<obj 資料夾> python3 run.py …`，1.5 km 內畫真的樹叢網格；和 r34 近看實拍同機位（1500 -1500 500 250 -8 55，太陽 113 39）構圖對得上。
- 05、09 機位的島區平均亮度不變（離線，遠處的樹用圓球代替）。未在 Unreal 編譯、實拍，速度未量。

## 岩面裂口與尖刺、遠樹黑點、浪花白線（r37 退件）

- 裂口、尖刺、「兩層殼」、草地上的黑洞：`island_rock.py` 把岩塊沿法線往外推時，相鄰岩塊的高低差一步跳過去、谷底的法線又互相交叉，網格就自己折疊。離線小樣用同一份網格看得到一模一樣的裂口。改法：岩塊之間平滑相接（`FACET_K`）、只有一格寬的深溝收淺（`SLOT`）、最後 `unfold` 檢查每個三角形，從上面看不可以翻面或擠成薄片。折疊的三角形離線由約 12 萬降到約 300。改完要重跑 `island_rock.py`、重匯島的網格，種樹用的 `height.bin` 也會跟著換新。
- 遠樹：`AzrGrove_Far`，1.2 km 外慢慢收成草坡的顏色；太陽低於約 6 度完全不變。
- 浪花：在海面著色器 `AzrOceanV2.ush`（`AzrV2_Surf`、`AzrV2_ShoreFoam`），不是島的材質。遠看時網紋淡掉、只剩門檻，切成實心白條；改成遠看用平均覆蓋率，寬窄沿著浪一直變。
- 樹葉：貼到樹旁 30 m 內是大紙片，`make_grove_meshes.py` 改成一枝 5 片小葉（一叢 3.7～10.1 萬個三角形，靠 Nanite 遠看簡化）。手機沒有 Nanite，要用 `make_grove_meshes.py <資料夾> 1` 產生的省面版（0.8～2.4 萬個）。
- r39 樹變黑圓球（推論，待 ROG 證實）：小葉遠看不到一個像素，Nanite 簡化時全丟掉，只剩葉團裡的暗粗塊；離線只畫粗塊就是同一個樣子。UE 5.7 起 `preserve_area` 改名 `shape_preservation`，原本的腳本設不進去又沒報錯。改成設定後讀回確認、失敗要報；另外 `AzrGrove_Vis` 讓粗塊在 120～500 m 外不再是黑的。

## 裸岩像梯田（12/25，r40 實拍看到）
- 原因：`island_rock.py` 的岩階固定每 62 m 一階、整片崖同一個高度，新崩塌的疤（正好是裸岩）又加得最重；`place()` 的 27 m、9.5 m 岩層和 `AzrIslandReal.ush` 的橫層也都是一條線拉到底。用同一個機位分別關掉比過，62 m 那個是主因。
- 改法：`beds()` 每層厚 15～80 m、硬度各自不同，沿著崖面斷成一段一段、高低錯開；`place()` 的岩層約 85 m、25 m 換一段；著色器只在裸岩上用 `seg` 把橫層斷開，草坡不變。數值都是【提案】。
- 要重跑 `island_rock.py` 並重新匯入島的網格、`height.bin`（種樹用），只換著色器沒有用。
- 還沒和真實海崖照片並排（雲端連不到照片網站），也未在 Unreal 實拍。

## 顏色與樹的位置（12/25，對照真實的濱海峭壁照片）
- 地面：裸岩由粉白改灰褐、海拔 200 m 以下的陡坡帶一片片紅土、草偏橄欖黃褐。開關 `AzrIslandReal.ush` 的 `AZR_ISL_EARTH`（0＝原樣）。
- 樹：離開陡坡，集中到谷底和緩坡。谷底＝比四周 75 m 外四個點的平均低 1.5～9 m（`ValleyAmount`，只有 C++ 有；地面的深綠只照坡度，差別被樹蓋住）。開關 `AzrIslandActor.cpp` 的 `IslandValleyTrees`（0＝原樣）。兩個開關要一起改。
- 樹叢 30.8 萬 → 26.0 萬（island5）。第一版只剩 20.9 萬、草也偏枯，照 r43 的實拍（比離線小樣暗、對比強）收回一部分。數值都是【提案】。檢查：`python tools/ue/island_preview/trees_check.py <height.bin>`。未在 Unreal 編譯、實拍。

## 大溝與修緩（12/25，island9）
- 導演：峭壁修緩、加綠化帶。`island_rock.py` 第 0 步照水流匯集最多的路找大溝（`stems`，間距 260～1000 m、多半是小的），往兩側收成 V 字（`carve`），脊用約 20 m 平滑收圓。
- 挖完再走一次沖溝；陡過約 41 度的面慢慢攤平（`LIM`、`LIM_N`），攤掉的細溝再補回去。陡於 45 度 7.4%、陡於 55 度 0.5%。
- 崖段（`BLUFF`，約一成的陡坡）：不修緩，溝挖深、壁更陡，崖面露暗紅褐岩。110 m 的大岩階拿掉了（遠看疊成梯田）。只長在高差 330 m 以上的面。`BLUFF_AT`＝一定要有的地方（cliff1），`BLUFF_NO`＝不要的地方（isl_high 右側岸邊的矮丘，背光會像黑坑；導演圈的那片右上）。
- 岸邊（25 m 以下）、最高點、認可基準 09 的崖頂直接接回沒挖溝的那一版：岸邊本來會差 30 m，是因為挖溝後水改道，海崖腳原本沖出來的小溝不見了。
- 順序不能換：大溝和崖段 → 裸岩補沖細溝 → `cone()` 限最陡 57 度 → 推岩塊。`cone()` 放在前面，陡崖會變成一格掉下去的直面，推不出岩塊、貼圖拉成直條。
- 斜對鏡頭的草坡，溝紋和色斑收淡（著色器 `AZR_ISL_STRETCH`，0＝原樣），才不會壓成順坡的長條。
- `AZR_ROCK_GULLY=0` 關掉大溝和崖段（細溝和 57 度限制還在）。溝壁岩石的顏色在 `AzrIslandReal.ush`（cu56、cu58，跟著 `AZR_ISL_EARTH` 開關）。

## 繞島一圈（12/25，r44 之後的候選，cu60）
- 離線繞島 48 張（貼海、山腰、山頂每 30 度一張，加 12 張離壁約 380 m）。階梯：沒看到。以下只改著色器，不用重跑網格。
- 背光的深溝死黑：總表 `SkyIslandFill` 預設 0（沒開）。而且 `AZR_FILL_LIT` 0.25 會把「朝著太陽、但被對面山擋住」的溝壁當成曬得到，開了也補不滿，改 0.70。實拍若是黑的，把 `SkyIslandFill` 設 1。離線看法：環境變數 `AZR_FILL=1`（近似，只補地面、不補樹）。
- 紅土坡像魚鱗：近看的草叢圓拱被染成紅色，紅土上收掉 85%。
- 陡岸鑲一條白沙邊：約 17～28 度起換成深色濕岩石，平緩的沙灘不變。開關 `AZR_ISL_SHORE`（0＝原樣）。數值都是【提案】。
- 試過不採用：岩面用多邊形裂塊加稜角（三版），沒有明顯比原本好，又多花運算。
- 比近景一定要給 `AZR_ISLE_NEAR_DIR`（`make_island_detail.py` 的輸出）；沒給時 2 km 內的岩面會像抹開的泥，和 Unreal 不一樣。
- 05、09 和改前比：平均差 0.002，最差小塊 0.5、0.9；05 開 `SkyIslandFill`＝1 時 0.034、4.8。都未在 Unreal 編譯、實拍。

## 近看岩面（12/25，r44 之後的候選，cu62；取代 cu61 的硬層軟層）
- cu61 把坡分成硬層、軟層，圈內那片遠看仍有短橫紋，像梯田，所以整套拿掉。寧可少一點岩層，也不要有橫線。
- 形狀（`island_rock.py`）：`block()` 是朝向各自不同的大岩塊（`BLOCK` 72 m、`BLOCK_K` 0.55，皆【提案】），面是平的、交界是一條折線。頂面一定歪 27～53 度：水平的頂面切過坡面就是一條橫線。不再另外切細（`EDGE_ROCK` 9.5）。
- 顏色（`AzrIslandReal.ush`）：`AZR_ISL_BED` 0＝岩面不畫橫的岩層；`AZR_ISL_STRAW` 1＝崖上的草往枯黃，0＝原樣；`mass` 讓石頭和草各自連成 100～200 m 的大片，交界用細雜訊打碎，不然亮面會像豹紋。皆【提案】。
- 大小：三角形 4,777,284（r44 是 4,886,556）；tile_00.bin 114.8 MB（r44 是 117.4）。Nanite 資產、包好的大小、毫秒都沒量。
- 檢查：翻面 0 個；height.bin 海岸線 5,861,241 格裡 56 格不同，最高點不變。離線和 2d081d2 比（平均差／最差小塊，0～255）：05 是 0.025／6.7，09 是 0.010／1.8。
- 看圖：圈內望遠（原尺寸，溝底要放大）＋繞島 12 面。近景貼圖和 `AZR_FILL=1` 一定要設，不然岩面像泥、溝底死黑。
- 還差照片：石頭的稜角仍偏圓、草仍偏綠。
- 淘汰：長而平行的岩層（梯田）；折角處把法線拆開（碎紙片）；裂塊錯開太多（方形小洞）。
- 要重跑 `island_rock.py`，重新匯入網格和 `height.bin`，再重建材質。未在 Unreal 編譯、實拍。
