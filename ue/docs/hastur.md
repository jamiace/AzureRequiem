# 第三關：Hastur 和淡水河口保衛戰（Unreal）

規則從網頁版逐行搬來（`Sim/AzrHastur`、`AzrDestruct`、`AzrM3Geo`、`AzrSimS3`），18 場、178,599 步和網頁版比對 0 不符：`sh tools/ue/run-sim-parity.sh <暫存資料夾>`。

## 誰畫什麼
| 東西 | 檔案 | 網頁版出處 |
|---|---|---|
| 機身：無人機模型 × 2.1（種類 `UFO-NULL`） | `AzrPlanes::Scaled`，由 `Game/AzrHasturView` 登記 | `D03Mission.ts` HASTUR_DEF（網頁版自己註明是暫代造型） |
| 電漿殼、機身金光、畫面偏黃 | `AzrWeather/AzrHasturFx`、`Shaders/AzrHastur.ush` | `GameView.ts` stepPlasma、`main.ts` m3Emp、`PostFX.ts` setGrade |
| 脈衝音爆、護盾火花、Yellow Sigh 的震波、戰術雷射 | `Game/AzrHasturView` | `Effects.ts` sonicBoom、shock；`GameView.ts` |
| 建築倒塌的爆炸、塵土、14 秒灰煙；打在建築上的爆炸煙是灰的 | `Game/AzrHasturView`、`AzrFxCore.h` 的 bld、soft | `GameView.ts` bldCollapse、`bldSmoke.ts` |
| 倒數、誤擊、追丟、兩條耐久、任務標記、全黑、假回波、雷達雜訊、速度高度造假 | `Hud/AzrStage3Hud` | `CombatHUD.ts` drawM3、m3Gauge、drawRadar、drawWarnings |
| 抬頭顯示歪掉、無線電雜訊 | `FAzrHasturView::Jam` → 核爆用的那一套 | `main.ts` m3Emp |
| 聲音全部變小、音效變悶 | `AzrFlightAudioCore.h` 的 deaf、damp | `Audio.ts` setDeaf、setDampen |
| 會議中心、情人橋的樣子，倒塌的碎片和粉塵 | `AzrWeather/Ground/AzrStage3Detail`（地標那一組） | `ConferenceView.ts`、`CollapseFx.ts` |
| 地圖接到規則（地面、建築、橋段、隧道） | `Game/AzrStage3World` | `Buildings.ts`、`Viaducts.ts` |

模型沒有可動的部位：無人機那個檔裡沒有關節節點，網頁版也沒有動它，所以這裡也不動（不自做關節）。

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

## 素材（不進 repo）
1. `AZR_ASSETS=<放 uav.glb、sf37.glb、stingray.glb 的資料夾> node tools/ue/run-ts.mjs tools/ue/planes/export-hastur-shell.ts <輸出>`；成品在 `/mnt/project-files/Azure_Requiem/UE_第三關_Hastur/hastur_shell.bin`。
2. 無人機：`build_planes.py`（`AZR_PLANES_DIR` 要有 `uav.bin`、`T_Plane_uav.png`）。
3. 補平：`python3 -I tools/ue/planes/close_shell.py <hastur_shell.bin> <hastur_shell_closed.bin>`（成品放同一個地方）。
4. `AZR_HASTUR_DIR=<放這兩個檔的資料夾>` 跑 `ue/Scripts/build_hastur.py`。

## 換模型（導演 12-30：「我自有別的模型給Hastur」，檔案還沒給）
無人機只是暫代。模型一到照這裡做，程式不用改：
1. `python3 -I tools/ue/planes/hastur_model.py <模型.glb> <輸出> [設定.json]`。先看 `檢查圖.png`（上、側、前；紅點＝雷射起點，藍＝噴口，灰圈＝碰撞球，黃邊＝電漿殼）和 `報告.txt`。機頭方向是猜的就要對圖確認。設定怎麼寫在那個檔的開頭。
2. `python3 -I tools/ue/planes/make_planes.py <輸出> <輸出> <輸出2> ue/Source/AzrWeather/Private/AzrPlaneRig.inc --add`。
3. 把 `AzrHasturBody.inc` 蓋到 `ue/Source/AzrWeather/Public/`，編譯。
4. `AZR_PLANES_ONLY=hastur AZR_PLANES_DIR=<輸出2>` 跑 `build_planes.py`；`AZR_HASTUR_DIR=<輸出>` 跑 `build_hastur.py`。
5. 拍前、後、側、上四個方向，轉彎看關節，射雷射看起點。

- 大小：預設最長邊和現在一樣 62 ft（18.9 公尺）【我們訂的】，要改寫 `length`。
- 碰撞球半徑 9 公尺、血量、速度、時間都在 `Sim/AzrHastur`，不跟著模型改。報告會寫機身超出碰撞球多少，先給協調者。
- 關節：只收模型動畫裡繞單一軸轉的節點，角度超過模型的範圍會停下來。哪個節點對應拉桿、滾轉、偏航要在設定的 `move` 寫，不猜。蒙皮骨架、壓縮過的 glb 會停下來說明。
- 規則裡雷射從機身中心算起，換模型後只有畫面從雷射口射出，傷害和時間不變。
- 試過：無人機的 glb 轉出來和遊戲裡那份形狀一樣（差不到 0.001 公釐）；F-14 的 glb 加一段測試動畫，關節的樞紐、軸、角度都讀得對，超出範圍會擋。沒試過：在 Unreal 裡換上別的模型。

## 和網頁版不一樣的地方
- 【提案，預設關】`azr.BoomPlate 0`：每架飛機共用的音爆傘（網頁版 `GameView.ts` coneMesh）在錐口有一片不透明的圓板，從前面看會蓋住整架飛機。關掉後所有飛機都不畫那片圓板，Hastur 過 1 馬赫時連傘也不畫。預設 1，和網頁版一樣，等導演選。
- 【提案，預設關】`azr.HasturPulse 1`：Hastur 的脈衝從一團白霧改成翼尖外面散開、看得到機身的一圈薄水氣。12-31 起和 `azr.BoomPlate` 分成兩個開關，可以只選一個。預設 0，和網頁版一樣，等導演選。
- 【導演 12-30「修正好」】Hastur 每一步只移動一次（`HasturDirector::stepOnce`，遊戲裡開、和網頁版比對時關），飛的就是設定的速度：巡航 255、追擊 330、隧道 250 公尺／秒。網頁版每步多跑一次 `stepFlight`，實際快一倍（設定 330 走 659），F-14 追不上，他定的「隧道段保留在 6,000 ft 內」做不到。
- 【我們訂的】Hastur 不鑽地（`HasturDirector::keepAbove`，遊戲裡開、和網頁版比對時關）：Mach 6 脈衝時離地不低於 120 m；往觀音山隧道飛、還沒到洞口前 1.5 km 時不低於 40 m。網頁版都沒有擋：脈衝最深鑽到地下 16,461 m，往隧道那段 32 場有 18 場在洞外鑽地或入海、最深 7,612 m。打開以後各跑 8 場、32 場，都沒有再鑽，32 場也都照樣進得了隧道。難度：衝刺快鑽地時只把機頭壓平，它會飛得比網頁版遠，代飛最後一段（Hastur 剩 15%）的勝率 48%（200 場），網頁版 53%（177 場）；改成機頭拉起約 17 度以後 53%（333 場）。整場不改血，代飛兩邊都是 0 勝（`tools/ue/playthrough/hastur_duel.ts`、`.cpp`，同一個亂數打出來每個數字都一樣，24 場）。
- 第三關玩家自己的飛行仍由 `AAzrJetPawn` 算；撞建築、橋、隧道反彈照網頁版的規則，在 `FAzrStage3World::Hit`。
- 【協調者 12-30 同意】電漿殼補平（`SM_HasturSkin_00`，`azr.HasturShellWeb 1` 換回網頁版原樣）：無人機模型有 251 條邊沒有接起來，網頁版把頂點沿法線推出去時就裂開，翼尖還會翹出尖角（用同一份網格推算，沒有拿網頁版畫面看過）。改成「離機身 0.898 m（機身最長邊的 10%，和網頁版同一個距離，再乘 2.1 倍）的一整片封閉表面」，每條邊剛好兩面。顏色、亮度、閃爍、淡入淡出的算式沒動；外形變圓，沒有尖角。
- 台北 101 在地圖範圍外（導演 12-21：淡水到三重、板橋），101 相關的不做。

## 電漿殼只畫最外層：怎麼做的

半透明材質不會自己寫自訂深度（引擎會直接略過，不報錯），`SetRenderCustomDepth` 開在殼上沒有用，結果是每一層都畫出來、疊成碎三角形。現在另放一份同樣的網格、用不透明的預設材質、不上主畫面、也不進深度預畫（漏了會擋掉後面的機身）、只寫自訂深度；殼的材質只留下跟它一樣遠的那一層。
