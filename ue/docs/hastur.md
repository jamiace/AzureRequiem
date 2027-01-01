# 第三關：Hastur 和淡水河口保衛戰（Unreal）

規則從網頁版逐行搬來（`Sim/AzrHastur`、`AzrDestruct`、`AzrM3Geo`、`AzrSimS3`），18 場、178,599 步和網頁版比對 0 不符：`sh tools/ue/run-sim-parity.sh <暫存資料夾>`。

## 誰畫什麼
| 東西 | 檔案 | 網頁版出處 |
|---|---|---|
| 機身：無人機改的 boss 造型（種類 `UFO-NULL`，× 2.1） | `tools/ue/planes/hastur_boss.py`；`AzrPlanes::Scaled`，由 `Game/AzrHasturView` 登記 | 造型和網頁版不同，見下面「造型」 |
| 紅光、電漿、畫面偏黃 | `AzrWeather/AzrHasturFx`、`Shaders/AzrHastur.ush` | `GameView.ts` stepPlasma、`main.ts` m3Emp、`PostFX.ts` setGrade |
| 脈衝音爆、護盾火花、Yellow Sigh 的震波、戰術雷射 | `Game/AzrHasturView` | `Effects.ts` sonicBoom、shock；`GameView.ts` |
| 建築倒塌的爆炸、塵土、14 秒灰煙；打在建築上的爆炸煙是灰的 | `Game/AzrHasturView`、`AzrFxCore.h` 的 bld、soft | `GameView.ts` bldCollapse、`bldSmoke.ts` |
| 倒數、誤擊、追丟、兩條耐久、任務標記、全黑、假回波、雷達雜訊、速度高度造假 | `Hud/AzrStage3Hud` | `CombatHUD.ts` drawM3、m3Gauge、drawRadar、drawWarnings |
| 抬頭顯示歪掉、無線電雜訊 | `FAzrHasturView::Jam` → 核爆用的那一套 | `main.ts` m3Emp |
| 聲音全部變小、音效變悶 | `AzrFlightAudioCore.h` 的 deaf、damp | `Audio.ts` setDeaf、setDampen |
| 會議中心、情人橋的樣子，倒塌的碎片和粉塵 | `AzrWeather/Ground/AzrStage3Detail`（地標那一組） | `ConferenceView.ts`、`CollapseFx.ts` |
| 地圖接到規則（地面、建築、橋段、隧道） | `Game/AzrStage3World` | `Buildings.ts`、`Viaducts.ts` |

## 換到第三關
選關選「D03M」（`FAzrSortie::Into`）就是這一關的任務。`FAzrCombat::Reset` 在建 Sim 之前看 `settings.mission`：是 `D03` 就叫 `Stage3.Open(World)`，其他關叫 `Stage3.Close()`。

## 測試開關
- `-AzrMission=D03M`：空戰直接打第三關的任務（D03 是沒有任務的自由空戰）。
- `-AzrHasturPhase=ys1|tunnel|city|final`：第 1 秒跳到那一段。
- `-AzrHasturFx=hud+radar+gauge+visual+blind+sensor+cloak+laser+pulse+fall`（fall：打垮離它最近的一棟高樓，鏡頭改看那裡）：第 3 秒起每 5 秒換一種強制打開。
- `-AzrHasturEye=前,右,上`（公尺）：鏡頭掛在 Hastur 旁邊。遊戲開著要換：主控台 `azr.HasturEye`、`azr.HasturFx`；`azr.HasturStop 秒`＝這一輪拍到第幾秒起鏡頭停在原地。
- `-AzrHasturFollow`：電腦代飛鑽不了隧道，這個開關讓玩家在追擊和隧道兩段沿著 Hastur 2 秒前的位置飛（只給測試用）。
- `-AzrHasturWeak=15`：一進城市段就把 Hastur 的血改成 15%，從起飛走到成功用（電腦代飛打太慢，會議中心會先垮）。
- `-AzrStage3Test`：第一秒自己試撞樓、進隧道、打垮大樓、橋段和情人橋，結果寫在記錄裡。

## 造型（導演 2027-01-01 01:01：「Hastur你可以拿無人機那個版本去修改，讓他比較有boss感」，cmsg_01L9yBdXPVuB4Ayt25crsJ8rXat3fZ8a6YwrSbjKxScyhs）
下面怎麼改都是【我們訂的】。
- 底是無人機原本的機身，塗裝全部換成深色裝甲。加上：四片往前掠的刀翼（從正後方看是一個 X）、發動機艙的肩甲、機首三叉夾著一顆核心。每個零件自己封閉、根部插進機身，不靠接邊，所以沒有縫。背上維持無人機原本的線條：導演 2027-01-01「Hastur誰叫你加背鰭的？」，不准再加背鰭。
- 顏色分兩種狀態：平常（打得動）刀翼、後緣、核心是紅光，翼尖有一小截紅色光翼；電漿開著（打不動）整副變藍白，光翼伸長、往外打電弧、拖光帶。半秒開、.7 秒關，照網頁版 stepPlasma。
- 光的寬度最少幾個像素，越遠畫越大，1,500 公尺外也看得出那個 X。電漿的線段、電弧算法照第一關暴君那份（`AzrPlasma.ush`）自己留一份，那邊改了這裡不會跟著變。
- 大小：翼展 66 ft（20.2 公尺）、高 33 ft（10.0 公尺）、長 63 ft（19.1 公尺）。原本 62 ft（18.9 公尺）、6 ft（2.0 公尺）、51 ft（15.6 公尺）。規則的碰撞球半徑 9 公尺、血量、速度、時間都沒改；機身最遠點離中心從 10.6 變 12.3 公尺，刀翼尖端打不中。觀音山隧道寬 37.5、高 22.5 公尺，過得去。
- 模型沒有可動的部位（無人機原本就沒有關節節點），所以不動。

## 素材（不進 repo）
1. `python3 -I tools/ue/planes/hastur_boss.py <放 uav.bin、T_Plane_uav.png 的資料夾> <輸出> ue/Source/AzrWeather/Private/AzrPlaneRig.inc`；`AzrHasturBody.inc` 抄到 `ue/Source/AzrWeather/Public/`。刀翼的位置改了，`AzrHastur.ush` 的 `AzrHas_Blade` 要照印出來的點改。
2. 不開 Unreal 先看形狀和光：`tools/ue/planes/hastur_preview.cpp`，用法寫在檔頭，幾秒一張。
3. `AZR_PLANES_ONLY=hastur AZR_PLANES_DIR=<輸出>` 跑 `build_planes.py`（會順手重建 `M_AzrPlane`，不要交出去），`AZR_HASTUR_DIR=<輸出>` 跑 `build_hastur.py`。
4. 裝的時候程式和素材要一起：`SM_hastur_00` 沒裝到，所有敵機都不會畫（`AzrPlanes` 缺一架就整組不開）。
5. 要刪的舊檔：`Hastur/` 裡的 `SM_HasturShell_00`、`SM_HasturSkin_00`、`M_AzrHasturShell`、`M_AzrHasturGlow`。黃色殼和補平的殼都不准再用。

## 音爆傘的圓板、脈衝白霧：照網頁版
導演 12-31 在決定卡選「維持現在」（cmsg_01L9yBdXPVuB4Ayt25crsJ8rPqMKEh3RwCq4EET5NSgiEx）：Hastur 接近 1 馬赫時錐口那片白圓板留著，脈衝維持一團白霧。拿掉圓板、脈衝改霧環的試做開關（`azr.BoomPlate`、`azr.HasturPulse`）已刪，不要再加回來、不要再問。

## 和網頁版不一樣的地方
- 【導演 12-30「修正好」】Hastur 每一步只移動一次（`HasturDirector::stepOnce`，遊戲裡開、和網頁版比對時關），飛的就是設定的速度：巡航 255、追擊 330、隧道 250 公尺／秒。網頁版每步多跑一次 `stepFlight`，實際快一倍（設定 330 走 659），F-14 追不上，他定的「隧道段保留在 6,000 ft 內」做不到。
- 【我們訂的】Hastur 不鑽地（`HasturDirector::keepAbove`，遊戲裡開、和網頁版比對時關）：Mach 6 脈衝時離地不低於 120 m；往觀音山隧道飛、還沒到洞口前 1.5 km 時不低於 40 m。網頁版都沒有擋：脈衝最深鑽到地下 16,461 m，往隧道那段 32 場有 18 場在洞外鑽地或入海、最深 7,612 m。打開以後各跑 8 場、32 場，都沒有再鑽，32 場也都照樣進得了隧道。難度：衝刺快鑽地時只把機頭壓平，它會飛得比網頁版遠，代飛最後一段（Hastur 剩 15%）的勝率 48%（200 場），網頁版 53%（177 場）；改成機頭拉起約 17 度以後 53%（333 場）。整場不改血，代飛兩邊都是 0 勝（`tools/ue/playthrough/hastur_duel.ts`、`.cpp`，同一個亂數打出來每個數字都一樣，24 場）。
- 【我們訂的】觀音山隧道裡 Hastur 離路面 9 公尺飛（跟著 `keepAbove` 開關）。網頁版的路線點就是路面高，機身有一半埋在路裡；刀翼往下 4.5 公尺，會更明顯。隧道淨高 22.5 公尺，上面還有 8 公尺。
- 第三關玩家自己的飛行仍由 `AAzrJetPawn` 算；撞建築、橋、隧道反彈照網頁版的規則，在 `FAzrStage3World::Hit`。
- 機身造型、身上的光：見「造型」。網頁版是金色的殼，導演 12-30 看了反話罵「更難看」（cmsg_01L9yBdXPVuB4Ayt25crsJ8rKPyU7yXcmVC3XqSmgk3krc）。
- 台北 101 在地圖範圍外（導演 12-21：淡水到三重、板橋），101 相關的不做。
