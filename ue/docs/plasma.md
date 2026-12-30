# 第一關暴君的電漿匿蹤（畫面）

規則一個字沒動：什麼時候開、開多久、傷害減 90%、鎖定框消失，都在 `Sim/AzrSim.cpp`、`AzrDirector.cpp`、`AzrWeaponSystem.cpp`，照網頁版。這份只講看得到的那層光。

## 樣子
機身本身不變，外面多一層貼著機身流的游離氣體，沒有透明、沒有折射（那是 ANZU 的）。
| 段 | 看到什麼 | 秒數【我們訂的】 |
|---|---|---|
| 點燃 | 一道亮前緣從機鼻掃到機尾，掃過的地方留下殼 | .7 |
| 維持 | 金白色的氣沿著機身往後拉成長絲，外緣一點紫，機身表面偶爾爬過電弧 | 照 Sim |
| 熄滅 | 氣從絲和絲之間先斷開，一縷一縷往後吹散 | 1.6 |

遠看：一個像素比殼還寬時殼會加厚、柔光放大，不會變成閃爍的點。
顏色的主調沿用網頁版的金色（`GameView.ts` 318～430），外緣的紫和絲狀放電參考電漿致動器的實驗描述（空氣放電是藍紫色；推力最大時從均勻變成亮絲）：https://www3.nd.edu/~tcorke/w.ExpFluidsArticle/ExpFluids_plasma_2.pdf 、https://www.pbs.org/wgbh/nova/next/space/plasma-air-control/

## 檔案
| 檔案 | 做什麼 |
|---|---|
| `Shaders/AzrPlasma.ush` | 全部的光。沿視線走，最多 40 步；離機身遠的地方一大步跨過去 |
| `Scripts/build_plasma.py` | 匯入兩張小立體圖、建 `/Game/AzrWeather/Plasma/M_AzrPlasma` |
| `Source/AzrWeather/*/AzrPlasmaFx.*` | 一個方塊、三段的時間、預熱（名字「暴君的電漿匿蹤」） |
| `Source/AzureRequiem/Game/AzrCombat.cpp` `Draw()` | 找到暴君、把畫出來的那個姿態給它 |
| `tools/ue/plasma/bake.py` | `su57.bin` → 離機身多遠的立體圖、噪聲圖 |
| `tools/ue/plasma/preview.cpp` | 不開 Unreal 就能看：直接把 `.ush` 編成 C++ 畫圖，幾秒一張 |

貼圖兩張，不壓縮，共約 2.1 MB。沒有寫自訂深度、沒有頂點位移、沒有投影子。
只有暴君那一架有；一次最多一個方塊，沒開的時候不畫。

## 重做
1. `python3 tools/ue/plasma/bake.py <su57.bin> <輸出>`
2. `AZR_PLASMA_DIR=<輸出>` 跑 `build_plasma.py`。只改 `.ush`：再加 `AZR_PLASMA_STEP=mat`。

## 測試開關
- `azr.Plasma.Gain`、`azr.Plasma.Cover`：多亮、最濃處擋掉背景幾成。
- `azr.Plasma 0`：不畫（改前改後對照、量毫秒）。
- `azr.TyrantEye 前,右,上`：鏡頭掛在暴君旁邊，公尺；給 `秒,前,右,上,秒,前,右,上…` 就照時間走；視角用 `-AzrTestFov=`。
- `-AzrTestTyrant`：第一關只放暴君。`azr.TestTyrantAlt` 定他從多高（公尺）進場，`-AzrNoStory` 就不用等劇情。
- `azr.TestCloak 第幾秒開,開幾秒,隔幾秒`：照固定時刻開關，才能拍同一刻的前後對照。
