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
- 島的峭壁照第一關的做法削緩：豪勳爵島最高點 804 → 631 公尺。

## 抬頭顯示、聲音、補給（12-30）
- `Hud/AzrStage2Hud.cpp`：血條與引擎數、到射擊位置的距離、近距離分析圈、SHOCK WARNING、SYSTEM REBOOT 和恢復、雷達的漣漪／假飛彈／射擊軌道／雪花。`HudList::over` 是最後畫、蓋在最上面的一層。
- 事件在 `Game/AzrCombat.cpp` 的 `Events()`、`Voices()`、`BeamHit()`，對照 `src/main.ts:1991`～`2017`。
- 飛出戰場：`TakeResupply()` 傳回真就開補給頁（頁面見 docs/menu.md），選好叫 `ResupplyDone(SP1, SP2)`。沒有選單的自動測試 1.8 秒後照原本兵裝補滿。
- 墜機演出的聲音照 `src/main.ts` `crashSound()` 和 `Audio.ts` `crashAudio()`／`crashOneShot()`：引擎轟鳴、小爆炸、落海、機翼拍水、滑行水聲都是程式算的（`AzrFlightAudioCore.h` `SynthCrash()`），開機時算好。12-30 把網頁版的三段程式拿來在 node 跑，各頻段的能量比相差 1 dB 以內。
- 測聲音不用喇叭：`-nullrhi -AzrSoundLog` 加環境變數 `SDL_AUDIODRIVER=dummy`、不要 `-nosound`，記錄會寫每種播了幾次。12-30 看過：震盪束鎖定、開火、自己被打中、近防雷射、匿蹤、落海水花都有放出來。
- 和網頁版不同：恢復時的紅青錯開墊在字下面（網頁是加上去的光）。

迷彩只算最前面那層：引擎不讓半透明材質寫自訂深度（不報錯，直接略過），所以每個部件另放一份不透明的 `Front`，只寫自訂深度，不畫、也不寫一般深度。
