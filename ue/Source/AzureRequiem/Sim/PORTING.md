# 遊戲邏輯移植（網頁版 TS → 純 C++17）：第一、二關

這個資料夾是網頁版 `src/game`、`src/ai`、`src/combat`、`src/data`、`src/world/terrain.ts`、`src/core/math.ts` 的 C++ 版，
給 UE 5 重製第一關（D01）與第二關（D02）用。**不依賴 UE**（只用標準函式庫＋`Core/azr3.h`＋`Flight/AzrFlightCore`），
可以在任何電腦上用 g++／clang／MSVC 編譯、跟網頁版逐值比對。第三關（D03）不移植。

規則：
- 識別字照網頁版的名稱（類別、欄位、方法、函式）；註解用繁體中文。
- 數值一律來自網頁版（產生器輸出），不手抄、不在 C++ 這邊調。改數值、改手感先改網頁版，再重跑產生器與比對。
- 三維數學用 `azr3.h`（three.js r170 的鏡像：Vector3、Quaternion、Matrix4…）；飛行用 `AzrFlightCore`（逐行移植的 stepFlight），`AzrFlightBridge` 只做型別轉換。
- 亂數一律走同一個全域 `azr3::Random`（Mulberry32），呼叫位置與順序見 [RANDOM_SITES.md](RANDOM_SITES.md)。

## 1. 目前進度（2026-12-28）

| 網頁版 | C++ | 狀態 |
|---|---|---|
| `src/data/*.ts`（aircraft、weapons、common、ground、blast、aiProfiles、roster、specialWeapons、stingray）＋ `data/default-roster.json`、`special-weapons.json`、`default-tuning.json` | `AzrSimData.h/.cpp`、`AzrSimData.generated.h` | **已實作、已比對**（資料表 3,820 值、小函式 710 值，全部相同） |
| `src/world/islandData.ts`、`islandData_d02.ts` | `AzrIslandData.generated.h` | **已實作**（產生） |
| `src/world/terrain.ts`（第一、二關）、`src/world/nukeCrater.ts` | `AzrTerrain.h/.cpp` | **已實作、已比對**（D01 78,355 值、D02 90,402 值，全部相同） |
| `src/core/math.ts` | `AzrSimMath.h` | **已實作、已比對**（32,584 值） |
| `src/game/Aircraft.ts` | `AzrAircraft.h/.cpp` | **已實作、已比對**（48 個案例、1,909 值） |
| `src/game/MissionScript.ts` | `AzrMissionScript.h/.cpp` | **已實作、已比對**（842 句台詞、匯入／還原流程、17,659 值） |
| `src/game/hudRange.ts` | `AzrHudRange.h/.cpp` | 已實作（4 行的函式，未單獨比對） |
| `src/game/s2state.ts` | `AzrS2State.h` | 已實作（一個全域狀態） |
| `src/flight/FlightPhysics.ts` 的周邊函式（cornerSpeed、vmaxAt…） | `AzrFlightBridge.h/.cpp` | 已實作（stepFlight 本體在 `Flight/`，先前已逐格比對） |
| `src/combat/WeaponSystem.ts` | `AzrWeaponSystem.h/.cpp` | 機砲、飛彈、鎖定、熱焰彈**已實作、已比對**（和打靶場一起跑 4,200 步、347,533 值）；雷射、電磁砲、特殊兵裝只有宣告 |
| `src/game/nukeShape.ts` | `AzrNukeShape.h` | 部分：nukeShockR；insideMushroom、mushroomOutline 只有宣告 |
| `src/game/Ground.ts` | `AzrGround.h` | 只有宣告 |
| `src/ai/AIController.ts` | `AzrAIController.h/.cpp`、`AzrAIDemo.cpp` | 敵機、僚機、玩家自動飛行**已實作、已比對**（11 場空戰、153,595 步、4,023,479 值，不符 0；做法見 `tools/ue/export-enemies.ts`）；第二關（Stingray）、自動飛行打地面目標的分支還沒寫 |
| `src/game/Sim.ts`（含 Cheats、Recorder 介面） | `AzrSim.h/.cpp` | 部分：一步的流程、砲彈、飛彈、熱焰彈、擊毀、選目標已實作並比對，已接進遊戲（`Game/AzrCombat`，見 `ue/docs/weapons.md`）；波次、匿蹤、互撞、邊界、勝敗和敵機一起比對過；導演（劇情）、地面單位、特殊兵裝、核爆標【待接】 |
| `src/game/Range.ts`（規則） | `AzrRange.h/.cpp` | **已實作、已比對**，已接進遊戲 |
| `src/game/Director.ts` | `AzrDirector.h` | 只有宣告 |
| `src/game/Stingray.ts`（BossPart、StingrayDirector） | `AzrStingray.h` | 只有宣告 |
| `src/game/SpecialWeapons.ts` | `AzrSpecialWeapons.h` | 只有宣告 |
| `src/game/DroneArsenal.ts` | `AzrDroneArsenal.h` | 只有宣告 |
| `src/game/Radio.ts`（只有邏輯） | `AzrRadio.h` | 只有宣告 |
| `src/game/Recorder.ts` | `AzrSim.h` 的 `Recorder` | 只有 Sim 呼叫的 5 個方法的宣告 |

「只有宣告」= 每個欄位與方法的簽名都在，標頭檔可以單獨編譯；方法本體待寫（沒寫的方法只要沒被呼叫就能連結）。

### 剩下的工作量（給平行實作的人估時間；行數是 C++ 預估）

| 標頭檔 | 網頁版行數 | C++ 預估 | 依賴 |
|---|---|---|---|
| AzrWeaponSystem（update、fire、雷射、電磁砲、Missile.update、Flare、deployFlares、gunLeadPoint、predictDisp、gunSolution、hitZone、laserOrigin、laserHitRadius） | 712 | 約 600 | Sim 的介面（hitList、emit、damage、sw） |
| AzrGround | 245 | 約 220 | WeaponSystem（Missile、gunSolution） |
| AzrNukeShape（insideMushroom、mushroomOutline） | 75 | 約 60 | 無 |
| AzrDroneArsenal | 137 | 約 130 | WeaponSystem |
| AzrDirector | 709 | 約 650 | MissionScript（已完成）、Sim |
| AzrRadio（邏輯） | 946（邏輯約 650） | 約 600 | MissionScript（已完成）、Sim |
| AzrSpecialWeapons | 1,329 | 約 1,300 | WeaponSystem、Sim |
| AzrAIController | 2,246 | 約 2,100 | WeaponSystem、Sim、Flight |
| AzrStingray | 2,515 | 約 2,300 | Ground、AIController、Sim |
| AzrSim（含 StoryRef 轉接、Recorder 空殼） | 1,197（第一、二關約 1,000） | 約 1,100 | 全部 |
| Recorder（重播，之後要做重播畫面再移植） | 255 | 約 250 | Sim |

建議順序：NukeShape、WeaponSystem → Ground、DroneArsenal → Sim（先讓「沒有導演」的空戰能跑）→ AIController → Director、Radio → SpecialWeapons → Stingray。
每完成一個就加一組像 `aircraft_parity_test` 的單元比對，最後再跑第 5 節的整場比對。

## 2. 檔案對照與型別對照

| 網頁版 | C++ |
|---|---|
| `THREE.Vector3`、`Quaternion`… | `azr3::Vector3`…（`AzrSimMath.h` 的 `using`） |
| `Aircraft | null` | `Aircraft*`（nullptr = null／undefined） |
| `x?: number` | `std::optional<double>`；「沒有 = false」的布林直接用 `bool` |
| `Record<string, boolean>`／`Record<string, number>` | `FlagMap`／`TimeMap`（`std::map`；只用查詢與設定，順序不影響結果） |
| 要依插入順序走訪的物件（台詞表、腳本） | `json::Object`（插入順序；`keys()` 依 JS 規則：整數鍵先、由小到大） |
| 任務腳本、台詞規格（網頁版 `any`） | `json::Value`（`AzrJson.h`，深拷貝語意，`truthy()`／`toNumber()`／`toString()` 照 JS） |
| `SimEvent { type; [k]: any }` | `SimEvent`（所有事件欄位的聯集；同名不同型別的欄位改名，見 `AzrSimTypes.h`） |
| `(x as any).欄位` 動態加的欄位 | 明確列在類別裡（Aircraft：ground、bossPart、proxyOf、holdBack、swUnit、swM…；Missile：swWid、cineCut、s2Script…；Effect：at、hot、pulse…） |
| `Set<Aircraft>`、`Map<Aircraft, …>`、`WeakMap` | `std::set`／`std::map` 以指標為鍵（只用 has／get／set，不依順序走訪；**若實作時發現有依順序走訪，要改成保留插入順序的容器**） |
| `Array.prototype.sort` | `std::stable_sort`（JS 的 sort 是穩定排序） |
| `Math.round` | `jsRound`（.5 往 +∞） |
| `x \| 0` | `toInt32` |
| `Math.hypot` | `jsHypot`／`hypot2`／`hypot3`（V8 的演算法：除以最大值＋Kahan 求和；單純 sqrt(平方和) 會在 1,461／4,000 筆三引數差最後一位） |
| `Math.sin`、`cos`、`exp`… | `jsm::sin`…（`AzrSimMath.h` 的一個出入口，見第 6 節） |
| 類別階層 | `Aircraft` → `GroundUnit` → `BossPart`；`boss`／`isHull`／`label`／`name` 是 virtual |

### 物件擁有權（網頁版靠 GC）

- `Aircraft`（含 GroundUnit、BossPart）、`Missile`、`Flare`：由 `Sim` 的 pool（`std::unique_ptr`）擁有，**整場不釋放**；
  `sim.aircraft`／`missiles`／`flares` 等場上清單只放裸指標，照網頁版的 `filter` 移除。理由：網頁版移出清單後，別的物件還可能拿著參考（threat、incoming、lastHitBy、samOut…）。
  建立一律用 `sim.make<T>(…)`。
- `Bullet`、`Slug`：純資料，清單裡用值存放。
- 全域實體編號（`nextEntityId`）：Aircraft、Missile、Flare 共用一個計數器，建立順序要和網頁版一樣（Sim 建構時 `resetEntityIds()`）。

### 劇情導演的介面

網頁版 `sim.story` 型別是 `Director`，第二關時把 `StingrayDirector` 硬轉型放進去，再用 `(sim.story as any).xxx?.()` 呼叫只有一邊有的方法。
C++ 用 `StoryRef`（`AzrSim.h`）：同時放兩個指標，逐一轉接；只有一邊有的方法（pilotGoal、cerberusAlive、ravenOffLimits）另一邊回預設值。

## 3. 資料：產生還是執行時讀

| 資料 | 做法 | 理由 |
|---|---|---|
| `src/data/*.ts` 的表、`data/default-tuning.json`（套用後）、`data/default-roster.json`、`data/special-weapons.json` | **產生**成 `AzrSimData.generated.h` | 這些是「遊戲數值」，要和網頁版一模一樣；產生器直接讀網頁版**實際生效**的值（先 `applyTuning`，同遊戲開機），不手抄 |
| `src/world/islandData*.ts`（島嶼高度圖的參數） | **產生**成 `AzrIslandData.generated.h` | 同上 |
| `data/mission-script.json`、`data/radio-lines.json` | **執行時讀**（`MissionStore::load(腳本路徑, 台詞路徑)`） | 導演會改台詞與劇情時間；改了不必重新產生 C++。網頁版的「匯入腳本」= `MissionStore::save`，瀏覽器的 localStorage = `MissionStore::setUserPath` 指定的檔 |
| 地形高度圖 `assets/islands*.bin`（不在原始碼 repo 裡） | **執行時讀**（`TerrainLoadBinFile(地圖, 路徑)` 或 `TerrainSetBin`） | 素材大檔不進 GitHub；比對時用 `tools/ue/synthBin.js` 產生的合成位元組，兩邊讀同一份 |
| `assets/models/models.json`（模型量出來的尾焰、翼尖錨點） | 不讀 | 雲端 checkout 沒有，產生器裡是空物件 → `visualEffectsAnchors` 的 engines／wingtips 是 aircraft.ts 寫的預設值（只影響畫面特效位置；掛架 pylons 不受影響）。在有 assets 的電腦重跑產生器就會換成模型的錨點 |
| `data/crash-camera.json`、`src/data/crashCameraKeys.ts` | 不移植 | 只有畫面（墜機鏡頭）用 |

重新產生：`node tools/ue/run-ts.mjs tools/ue/export-sim-data.ts <暫存資料夾>`（同時輸出比對用的參考值）。`*.generated.h` 不要手改。

## 4. 省略的東西

- **第三關（D03）**：`D03.ts`、`D03Mission.ts`（HasturDirector）、`m3Geo.ts`、`world/d03*`、隧道（`world/tunnel.ts`；第一、二關 `tunnelBlastDist` 不會被呼叫，因為 `terrainMap() !== 'D03'` 短路）、可破壞建築（`world/destruct`、`meshCollider`、`bldScale`）、`setTerrainMap("D03")` 會丟例外。
  Sim 裡的 m3、destructOn、centerTop、registerCenter、tunnelBounce、ysTrueAlly 分支、`hasturDodges`（保留、永遠回 false）。Aircraft 的 tunBore／tunT 欄位保留（第一、二關不用）。
- **畫面**：SWDrawList 只宣告介面（UE 實作）；Effect.draw、頭像圖片、emblem、模型、粒子、`TREE_BURN`（第一、二關只有 reset）、PERF／perfRun／traceSection／STALL 標記。
- **音效**：Radio 的語音包下載與解碼、瀏覽器 TTS、AudioEngine。錄音的有無與長度會改變「這句什麼時候說完」，進而改變劇情回呼的時間，所以留了 `RadioVoiceHost` 介面讓 UE 端提供；沒有 host = 網頁版 audio 為 null（只顯示字幕），Node 的模擬測試也是這個狀態，比對時用這個。
- **noseTip**：網頁版由渲染端（models.ts）量模型後寫入，影響戰術雷射的發射點（laserOrigin）。C++ 的 `AircraftDefinition::noseTip` 是 optional，UE 端載入模型後要寫入，否則照網頁版沒有 noseTip 的分支。
- **除錯工具**：DebugUav、Range（靶場）、FxViewer。

## 5. 整場比對（Sim 寫好後）

目的：同一份編成、同一個亂數種子，網頁版與 C++ 各跑一場，逐步比對每架飛機的位置／速度／HP／存活、飛彈、事件序列。

**網頁版這邊已經可以跑**：`tools/ue/sim-golden.ts`

```bash
node tools/ue/run-ts.mjs tools/ue/sim-golden.ts <暫存資料夾> D01 60 1 6    # 關卡、秒數、種子、每幾步記一次
```

它做的事（C++ 那邊要一模一樣）：
1. 瀏覽器全域物件換成替身（`tools/ue/stub-browser.ts`：Image、document、localStorage），assets 換成替身（`run-ts.mjs`：.json → `{}`、.bin → `synthBin` 合成高度圖、其他 → 空字串）。
2. `Math.random = mulberry32(種子)`（core/math 的 mulberry32，和 `azr3::Random` 同一個演算法）。C++：`azr3::Random::seed(種子)`。
3. `applyTuning(defaultSettings(), default-tuning.json)`；C++ 的產生資料已經套用過。
4. `roster = defaultRoster()`，`settings.mission = 'D01' | 'D02'`；`new Sim(roster)`、`godMode = true`、玩家 `new AIController(player, sim, 0, true)`（自動飛行）。
5. 每步 `sim.step(1/60)`，記下事件種類後清空 `sim.events`；每 every 步輸出一列 JSON（`sim_golden_<關卡>.jsonl`）。
   C++ 要寫一個對應的 `sim_parity_test.cpp`：讀同一份 synthBin 地形（`TerrainSetBin`）、`MissionStore::load(data/…)`，跑同樣的流程，逐列比對。

已確認：同一種子跑兩次輸出完全相同（D01 30 秒，md5 一致），D02 也能跑完（30 秒、地面單位 37）。

判準：
- 第 6 節的超越函數問題解決前，連續量（位置、速度）會因為最後一位元的差異慢慢分開，**用容許誤差比對，並以事件序列（誰在什麼時候發射、被擊落、波次進場）為主要判準**；分開的時間點本身也是有用的資訊。
- 解決後應該逐位元相同；不同就是移植錯誤（最常見：亂數順序、排序穩定性、短路求值、`Math.round`、JS 的 `%` 對負數）。

## 6. 超越函數（Math.sin／cos／exp…）的最後一位元

V8（Node v22）和 glibc 的 libm 在最後一位元不一定一樣。實測 20,000 個參數（遊戲會用到的範圍）裡不同的筆數：

| sin | cos | tan | asin | acos | atan | atan2 | exp | log | pow | sqrt |
|---|---|---|---|---|---|---|---|---|---|---|
| 693 | 629 | 709 | 1,193 | 1,531 | 1,147 | 3,536 | 1,916 | 1,337 | 1,948 | 0 |

影響：單一函式的結果在 1e-16 的等級，但模擬是混沌的（飛行、追蹤、AI 判斷門檻），幾十秒後軌跡就會分開。地形與資料的比對因此對「用到超越函數的值」用相對誤差 1e-12（地形比對裡有 561 個值不是逐位元相同，其餘全部逐位元相同）。

做法（建議，還沒做）：
- 這個資料夾所有的超越函數已經集中走 `jsm::`（`AzrSimMath.h`），目前接 `std::`。
- 要逐位元一致：把一份決定性的實作（例如 fdlibm 的 C 版本；V8 本身就是用 fdlibm 移植的 ieee754 函式）同時放進 C++ 的 `jsm::` 與網頁版比對程式的 `Math.sin = …` 覆寫。這只用在比對；遊戲本身不需要逐位元一致。
- `azr3.h` 與 `Flight/AzrFlightCore` 目前直接用 `std::`（飛控比對是容許誤差：最大位置差 0.4 µm），要逐位元時也要一起改成 `jsm::`。
- 換 UE 的 MSVC 編譯時結果又會不同（MSVC 的 CRT 和 glibc 不一樣），所以這件事最後一定要做。

## 7. 其他不能直接對應的地方

- **sanitizeRoster**：網頁版吃任意 JSON；C++ 吃已經是結構的編成（`rosterFromJson` 先轉）。sp1／sp2 的「沒有寫」和「null」在 C++ 都是空 optional；`toUpperCase` 只處理 ASCII（網頁版會轉非 ASCII 字母，呼號與飛行員名稱目前都是 ASCII）。
- **default-roster.json 沒有 settings.mission**：網頁版是 undefined，C++ 的預設是 "D01"（意思相同：不是 D02 就是第一關）。
- **Director.PlayOpt、Radio.SayOpt**：網頁版的選項物件 `opt = {}`；GCC 不接受巢狀結構當預設引數，改成多載（不帶 opt 的版本）。
- **StingrayDirector 的台詞流程 V**：步驟是「台詞編號（字串）／停頓秒數（數字）」，用 `json::Value` 存；條件步驟（函式）在 `RunStep::Fn`。
- **SpecialWeapons 的效果**：網頁版是物件字面值＋閉包；C++ 的 `Effect` 用 `std::function`，閉包狀態放在 lambda 捕捉的 `shared_ptr` 裡。
- **BossPart.proxyOf**：網頁版重新宣告成 `BossPart | null`；C++ 沿用 Aircraft::proxyOf（`proxyPart()` 轉型）。
- **中文字串常值**：`AzrMissionScript.cpp`（警告訊息）、`AzrSpecialWeapons.h`（"到期"）等檔案裡有 UTF-8 中文字串。MSVC 需要 `/utf-8`（UE 的建置設定是否已經帶這個參數：**未確認**，第一次在 UE 編譯時要看有沒有 C4819 或亂碼）。產生的標頭檔用八進位跳脫，不受影響。

## 8. 怎麼跑比對

```bash
sh tools/ue/run-sim-parity.sh <暫存資料夾>      # 匯出參考值、編譯、每個標頭單獨編譯、逐項比對；全部通過結束碼 0
node tools/ue/list-random-sites.mjs            # 重新產生 RANDOM_SITES.md 的表格
```

2026-12-20 的結果（g++ 13、`-std=c++17 -Wall -Wextra`，沒有警告）：

| 比對 | 值的數量 | 不符 |
|---|---|---|
| 資料表（data_golden） | 3,820 | 0 |
| 資料層小函式（relativeStats、blastImpulse、weaponLabel、enemyCallsign、newEnemyUnit、mission2Waves、missionKey、sanitizeRoster…） | 710 | 0 |
| 地形 D01（7,228 點、3,000 條視線、2,000 次 PULL UP、292 條輪廓） | 78,355 | 0 |
| 地形 D02（6,624 點、392 條輪廓） | 90,402 | 0 |
| core/math（mulberry32、rotateToward、segmentSphere、hypot…） | 32,584 | 0 |
| Aircraft／WeaponSystem 建構（48 個案例） | 1,909 | 0 |
| MissionScript（預設、匯入、還原；842 句台詞） | 17,659 | 0 |

所有標頭檔（`*.h`）都能單獨編譯（`-Wall -Wextra -Wshadow` 沒有警告）。
