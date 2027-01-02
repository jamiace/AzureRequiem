# 第二關 ANZU 的畫面：檔案、素材、怎麼接

規則在 `Sim/AzrStingray*.cpp`（逐值比對過）；這份只講看得到的部分。對照網頁版 `src/render/StingrayView.ts`。

## 檔案
| 檔案 | 做什麼 |
|---|---|
| `Source/AzrWeather/Public/AzrAnzu.h`、`Private/AzrAnzu.cpp` | 模型、部件、受損、匿蹤、震盪束（樣子、打穿雲：[shock-beam.md](shock-beam.md)）、雷射、尾流、碎片。只看 `FAnzuLook`，不認識 Sim |
| `Source/AzureRequiem/Game/AzrAnzuView.h/.cpp` | 戰況 → `FAnzuLook`，煙火爆炸浪花交給 `AAzrBoom` |
| `Shaders/AzrAnzu.ush`、`Scripts/build_anzu.py` | 材質；貼圖和網格匯入到 `/Game/AzrWeather/Anzu` |
| `tools/ue/anzu/make_anzu.py` | `stingray.glb` → `anzu.bin`、7 張貼圖、`AzrAnzuRig.inc` |

## 接線（Game/AzrCombat，已經接好）
`Anzu.Init`（Init）、`Reset`（Reset）、`Event`（Events 迴圈裡，每個事件一次）、`Draw`（Draw 一開頭；暫停時 Dt＝0）、`Warm`（Warm）。沒有 `Sim->s2`（第一、三關）就什麼都不畫。
沒有另外的 Begin／Step：ANZU 只有一架，煙火照每格的秒數補，跟網頁版一樣在畫的時候算。部件被打掉時的爆炸由這裡出，`destroyed` 那段看到 `bossPart` 就跳過（網頁版 GameView.ts:523 也是）。
第二關開始前要先備好無人機和 RAVEN 1：`Q->Reserve(TEXT("UAV"), 22)`、`Reserve(TEXT("SF37"), 1)`（一次最多 20 架，多 2 架給還在往下掉的）。這行等選關接好再加。

測試用的主控台變數：`azr.AnzuStage`（search、reveal、1～4、end：第 6 秒跳段）、`azr.AnzuKill 3+7`（那幾個部件當作已經打掉）、`azr.AnzuEye 前,右,上`（公尺，鏡頭掛在 ANZU 旁邊）。

`azr.AnzuStage` 前面加 `nocine+` 就不看 15 秒的現身演出（演出中機身照全新的畫，不拖煙）；`nocine+4+end`＝第四階段打下來，看墜落。`azr.AnzuFace 2200`＝代飛時跟在 ANZU 後下方 2,200 公尺、平行飛（配 `skip 1500 seebeam` 拍得到充能到開火；0＝不管）。清掉變數要寫 `azr.AnzuEye ""`，不寫引號只會印出現在的值。
雲端連拍（`-AzrTestCmd`）：`run` 前面加一行 `skip 秒 [beam／aim／fire／sink]`，先不畫、直接走到那一刻。一定要加 `-AzrTestStep=0.4`，不然每輪開頭的黑幕要好幾十格才退。一格走超過 0.1 秒時，帶著機身速度的煙會跑到機身前面，那是拍法造成的。

## 素材（不進 repo）
`/mnt/project-files/Azure_Requiem/UE_第二關/`
- `模型_ANZU/`：`AZR_ANZU_DIR` 指過去，跑 `build_anzu.py`。
- `模型_飛機/`：無人機 `UAV`、RAVEN 1 `SF37`。併進原本六種的 `AZR_PLANES_DIR`，重跑 `build_planes.py`。
- `islands_soft_d02.bin`：第二關六座島削緩過的高度，格式和 `islands_soft.bin` 一樣，索引用 `ISLAND_HM_D02()`。海岸線和原檔一格不差。

作者（要列進名單）：stingray.glb cakcibor3315、sf37.glb manilov.ap，都是 CC BY 4.0。

## 和網頁版不同的地方【提案】
- 貼著機身的煙火：網頁版有「跟著機身走」的錨點；這裡是帶著機身速度、不受空氣阻力。
- 浪花用一般煙的粒子池（網頁版另外有一池）。
- 隱身、現形、近防雷射、奈米修復、墜海水花、墜機鏡頭前 27 秒：外觀重做過（導演 12-30 要加強），規則和時間點沒動。逐項在 `UE_第二關/對照表_網頁版與Unreal_1230.md`。
- 島的峭壁照第一關的做法削緩：豪勳爵島最高點 804 → 631 公尺。

## 抬頭顯示、聲音、補給（12-30）
- `Hud/AzrStage2Hud.cpp`：血條與引擎數、到射擊位置的距離、近距離分析圈、SHOCK WARNING、SYSTEM REBOOT 和恢復、雷達的漣漪／假飛彈／射擊軌道／雪花。`HudList::over` 是最後畫、蓋在最上面的一層。
- 事件在 `Game/AzrCombat.cpp` 的 `Events()`、`Voices()`、`BeamHit()`，對照 `src/main.ts:1991`～`2017`。
- 飛出戰場：`TakeResupply()` 傳回真就開補給頁（頁面見 docs/menu.md），選好叫 `ResupplyDone(SP1, SP2)`。沒有選單的自動測試 1.8 秒後照原本兵裝補滿。
- 墜機演出的聲音照 `src/main.ts` `crashSound()` 和 `Audio.ts` `crashAudio()`／`crashOneShot()`：引擎轟鳴、小爆炸、落海、機翼拍水、滑行水聲都是程式算的（`AzrFlightAudioCore.h` `SynthCrash()`），開機時算好。12-30 把網頁版的三段程式拿來在 node 跑，各頻段的能量比相差 1 dB 以內。
- 測聲音不用喇叭：`-nullrhi -AzrSoundLog` 加環境變數 `SDL_AUDIODRIVER=dummy`、不要 `-nosound`，記錄會寫每種播了幾次。12-30 看過：震盪束鎖定、開火、自己被打中、近防雷射、匿蹤、落海水花都有放出來。
- 和網頁版不同：恢復時的紅青錯開墊在字下面（網頁是加上去的光）。

迷彩只算最前面那層：引擎不讓半透明材質寫自訂深度（不報錯，直接略過），所以每個部件另放一份不透明的 `Front`，只寫自訂深度，不畫、也不寫一般深度。

## 外觀開關（12-30，預設都是新的【提案】）
| 變數 | 做什麼 |
|---|---|
| `azr.AnzuWater` 1 | 水花和傷口黑煙的新畫法；0＝網頁版的數量、大小、排法 |
| `azr.CrashCam` 1 | 墜機前 27 秒的三個新鏡頭加震動；0＝網頁版。落海以後一律照導演存的 6 個關鍵點 |
| `azr.AnzuRevealAt` .4、`azr.AnzuRevealSec` 3 | 登場演出第幾秒開始現形、掃幾秒。改了要跟登場運鏡（`AzrCineCore.h`）對 |
| `azr.AnzuVeilGlass` 1、`azr.AnzuVeilLit` 1 | 隱身在空戰距離（400～1,300 m 起漸強）：玻璃多深、冷光輪廓和六角格多亮。導演 12-30「空戰的距離你覺得能看見那個特效嗎?」 |
| `azr.AnzuSeaFlash` .005 | 機身上小爆炸照海面的光是網頁版的幾倍。照海面的是照雲那盞（`flashS`，AzrCloudNuke 的 `SeaRgb`），不是 `flashI`；`Draw()` 另外照離海高度平方收 |

- 六角格（現形、隱身、修復都是同一種）：導演 12-31「沒接好」「格子可以放大縮小，但不能拉伸變形」。以前照面朝哪邊從上、前、側三個方向投影，機翼邊緣兩邊各自一套、斜面會拉長。現在每一格的中心離線算好，存在 `T_AnzuHex`（3.2 MB，不壓縮），著色器只查最近的兩個中心（`AzrAnzu_Hex`），面朝哪邊都接得起來。三種大小：13 m 現形、5 m 修復、32 m 遠看的隱身。格子大小隨機身彎曲慢慢變（多半 .8～1.9 倍）。沒有在隱身、現形、修復時不查表。
  - 重算（模型換了才要）：`tools/ue/anzu/hex/` 依序 `body.py`、`cones.py`、`seam.py 13 5`（5 和 32 也各一次）、`app.py 13`（5、32 也要）、`bake.py`，`check.py 13` 量每格長寬比。要 numpy、scipy、scikit-image、pillow，環境變數 `AZR_ANZU_DIR` 指到 `anzu.bin`。`T_AnzuHex.png` 放進 `AZR_ANZU_DIR`，`AzrAnzuHexTable.ush` 放進 `Shaders/`，兩個一定要同一次產生；再 `AZR_ANZU_STEP=mat` 重建材質。
  - 量過（12-31）：13 m 共 2,317 格，長寬比中位 1.05、95% 在 1.10 以內、最大 1.22。試過不用的：表面撒點再推開（六邊的只有五、六成）、Instant Meshes（四成）。
- 隱身共用的函式在 `Shaders/AzrCloakFx.ush`（六角片、從哪裡開始現形、折射、薄膜色）。
- `skip` 可以停的地方多了 `laser`、`repair`、`crash`、`veil`、`cine`。
- 材質的預設貼圖是 4×4 的 `T_AnzuBlank_*`：真的貼圖由 `AAzrAnzu` 建立時才接上，所以只載材質不會把 28 MB 貼圖帶進來。改 `build_anzu.py` 只重建材質：`AZR_ANZU_STEP=mat`。
- `FAzrAnzuView::Stock()`：第一、三關不留 ANZU 的網格和貼圖；材質一直留著，換回第二關不用重編。
- `Sim::seaSpray`、`sparkK`（`AzrFxCore.h`）：海面爆炸帶多少白霧、噴幾成火花（0＝連往外飛的碎片也不噴，碎片拖的煙遠看像蒲公英）。炸機身時調到 .08、.12，落海後 0，用完改回 1。
- `Sim::grow`（`AzrFxCore.h`）：之後炸的火球花幾秒長大，同時跳過逐格圖開頭那四格白球。墜機期間 .3，平常 0＝照網頁版。
- 拍近防雷射：它只掃比 ANZU 高、914 公尺內的飛機，用 `azr.AnzuFace -868`（負的＝飛在它後上方，實際約 910 公尺）加 `skip 900 laser`（等砲口進畫面才停）。
- 抬頭顯示會把整個畫面壓暗兩成（照網頁版），畫面最白只到 204 左右：發光的東西再加亮沒有用，要靠細白芯、往外漸藍、散得寬。
- `Beam` 網格的原始座標從 0.25 開始（前四分之一是另一塊圓頭 `Cap`），要換算才是真的沿長度幾成。
- ANZU 解體時 Sim 也送一個廣域爆炸彈的 `explosion` 事件：`AzrAnzuView::OwnsBlast()` 為真時 AzrCombat 不畫那顆火球，改由 `Sinking()` 自己炸（`azr.AnzuWater 0` 時照網頁版）。
- 雲端連拍的寬高要是 16 的倍數（1024×576）；960×540 時最下面 7 排偶爾是青色，不是 ANZU 造成的。
- 發光圓筒算「離中線多遠」時，視線要先拿掉沿光束的分量，不然光束朝自己射來時整條變 0（近防雷射 12-30 就是這樣看不到）。特效一律用玩家鏡頭、交戰距離看過才算數。
- 六角格的編號要取整數再丟進亂數（`AzrCloak_Hex`），不然浮點誤差會讓格子裡長出指紋一樣的細網點。
- 隱身時被打中露出的六角片：收掉時照原本的順序一片片收（約 1～4 秒），不改成從頭掃到尾。

## 機腹的光、塗裝深淺（12-31，登場運鏡組）

- 引擎的天光拍攝點放在海面下（海的倒影要用），從下面來的光是全黑。關卡換成雷雨雲海後，ANZU 飛在亮白的雲上面，機腹卻全黑。`M_AzrAnzu` 多了 `Bounce`：雲頂受到的陽光 × `azr.AnzuBounce`（預設 .5【提案】），照朝下的面。只在第 0、3 份天空、離海 2,500～4,000 m 以上漸漸給；0＝修好以前。
- `azr.AnzuPaint`（預設 1＝模型原色）：塗裝乘多深。原色反光率約 .5～.65，接近白，疊在白雲上不清楚。協調者 12-31 定：不改模型顏色，改把第二關雲上面的天空做陰沉，所以維持 1。
- 頭上有灰雲（雷雨那份天空，`azr.GreyLid`）時，機腹的光乘上 `SunUnderGreyLid()`，和直射陽光一起變暗。
- `azr.AnzuVivid`（預設 1）：雷雨把整個畫面的飽和度收成 .5，六角格的藍光會變白。機身上發光的顏色先照倒數加濃，收完剛好是原來的藍，亮度不變。還沒現形的那層玻璃（`M_AzrAnzuCloak`）沒有做。
- 登場演出時 `VeilFar`＝0：空戰距離那層深色玻璃和冷光輪廓不畫，現形以前只剩折射，和說好的 1230 一樣；演出以外不變。材質包 `Content_ANZU_機腹光_六角格藍_1231.tar`，取代下面那包；配舊程式也不會壞，只是不補。
- 要一起換材質：`Content_ANZU_機腹光_1231.tar`（只有 `M_AzrAnzu`，疊在六角格 1c25dac0 那包上面），或 `AZR_ANZU_STEP=mat AZR_ANZU_MAT=hull` 重建。
- 沒做：無人機、Su-57 有沒有同樣的黑機腹，還沒看。ROG 沒量。

## 雷達上的震盪束紅線（2027-01-01）
導演：「記得遊戲中的發射前製要在雷達出現紅線掃過，去參考ac的石中劍雷射提示 以及 azure 網頁版設計」。

- `CombatHud::BeamSweep`（Hud/AzrStage2Hud.cpp）：紅線照 Sim 的瞄準方向轉，後面拖 0.6 秒淡掉的紅光【提案】，鎖定後停住、一直亮。紅帶寬＝光束真的會打中的寬度，雷達比例小時至少 10 點。
- 和網頁版不同：網頁版鎖定前是整條一亮一滅（每秒 2.5 次），掃過時有一半時間看不到；這裡改成一亮一暗，不會整條消失。顏色從粉紅 #ff5050 改成正紅，加光暈。
- 照網頁版沒改：前三發不畫（空管還在分析）、從倒數 10 秒起畫、瞄準規則和秒數。
- Ace Combat Zero 的做法：雷射的範圍在地圖上標成紅色，玩家看雷達閃（GameRevolution 攻略 39557、GRY-OnLine 第 9 關攻略）。攻略沒寫紅色區域會不會轉動。
- 不開 Unreal 看圖：tools/ue/anzu/radar_sweep.cpp 印出每一格，radar_sweep.py 畫成圖。
