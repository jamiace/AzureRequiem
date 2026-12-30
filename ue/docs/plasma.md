# 第一關暴君的電漿匿蹤（畫面）

規則一個字沒動：什麼時候開、開多久、傷害減 90%、鎖定框消失，都在 `Sim/AzrSim.cpp`、`AzrDirector.cpp`、`AzrWeaponSystem.cpp`，照網頁版。這份只講看得到的那層光。

## 樣子
12-30 導演：「電漿匿蹤你可以改得更難看一點沒關係，一點科技感跟軍事感都沒有」（反話）。金色整片的舊外觀作廢，下面是重做的。
機身變暗（通電的地方暗七成），迷彩、面板、編號照樣看得見；放電條只裝在主翼、水平尾翼前緣後面約一公尺內，機鼻、機背、發動機、編號、紅星都不碰（第一版整架都有線，查證說像貼上去的花紋）；迎風的邊緣、進氣口、翼尖最亮，藍白色；背景在機身旁和尾流裡微微晃。
| 段 | 看到什麼 | 秒數【我們訂的】 |
|---|---|---|
| 啟動 | 一片一片從機首往機尾通電，剛通的那幾片閃亮 | 1.0 |
| 維持 | 邊緣的光、短放電條，一道很淡的脈波每 1.4 秒從機首走到機尾，邊緣偶爾有電弧 | 照 Sim |
| 解除 | 一片一片斷電，斷之前閃幾下 | 1.6 |

遠看（50 公尺以外）：邊緣的光至少兩個像素寬，更藍、擋掉多一點背景，白雲前面才認得出來。
依據只有文字，沒看到實拍照片：電極邊緣放電、往下游延伸、推力大時變成亮絲 https://www3.nd.edu/~tcorke/w.ExpFluidsArticle/ExpFluids_plasma_2.pdf ；放電是偏藍的光 https://faculty.eng.ufl.edu/aprg/wp-content/uploads/sites/729/2019/01/AIAA-2006-0369.pdf 。機身變暗、分片通電是【我們訂的】。

給別的機身用：`AzrPl_Skin(P, Edge, Tip, Lead, Px, S)` 只要機體座標和迎風、翼尖、離前緣多近的程度（可從網格法線算），不讀 Su-57 的立體圖。

## 檔案
| 檔案 | 做什麼 |
|---|---|
| `Shaders/AzrPlasma.ush` | 全部的光。沿視線走，最多 40 步；離機身遠的地方一大步跨過去 |
| `Scripts/build_plasma.py` | 匯入兩張小立體圖、建 `/Game/AzrWeather/Plasma/M_AzrPlasma` |
| `Source/AzrWeather/*/AzrPlasmaFx.*` | 一個方塊、三段的時間、預熱（名字「暴君的電漿匿蹤」） |
| `Source/AzureRequiem/Game/AzrCombat.cpp` `Draw()` | 找到暴君、把畫出來的那個姿態給它 |
| `tools/ue/plasma/bake.py` | `su57.bin` → 離機身多遠的立體圖、噪聲圖 |
| `tools/ue/plasma/preview.cpp` | 不開 Unreal 就能看：直接把 `.ush` 編成 C++ 畫圖，幾秒一張 |

貼圖兩張，不壓縮，共約 2.1 MB。熱擾動走引擎的折射那一道（後燃器熱浪本來就在用）。沒有寫自訂深度、沒有頂點位移、沒有投影子。
只有暴君那一架有；一次最多一個方塊，沒開的時候不畫。

## 重做
1. `python3 tools/ue/plasma/bake.py <su57.bin> <輸出>`
2. `AZR_PLASMA_DIR=<輸出>` 跑 `build_plasma.py`。只改 `.ush`：再加 `AZR_PLASMA_STEP=mat`。

## 測試開關
- `azr.Plasma.Gain`、`azr.Plasma.Cover`：多亮、通電的地方機身變暗幾成。
- `azr.Plasma 0`：不畫（改前改後對照、量毫秒）。
- `azr.TyrantEye 前,右,上`：鏡頭掛在暴君旁邊，公尺；給 `秒,前,右,上,秒,前,右,上…` 就照時間走；視角用 `-AzrTestFov=`。
- `-AzrTestTyrant`：第一關只放暴君。`azr.TestTyrantAlt` 定他從多高（公尺）進場，`-AzrNoStory` 就不用等劇情。
- `azr.TestCloak 第幾秒開,開幾秒,隔幾秒`：照固定時刻開關，才能拍同一刻的前後對照。改完數字的頭一兩段還沒通電，先空跑兩段再拍。
