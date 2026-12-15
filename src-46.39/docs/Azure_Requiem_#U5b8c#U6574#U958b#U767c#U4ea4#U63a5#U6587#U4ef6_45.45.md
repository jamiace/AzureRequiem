# Azure Requiem — 完整開發交接文件（45.29 版，2026-12-02）

> 給接手開發的 AI coding agent 或工程師，取代《工程交接文件（44.56 版）》與《交接_20261129_44.88》。
> 內容依序是：先讀的規則、現況、程式架構、各子系統怎麼實作、怎麼建置部署測試、踩過的坑、還沒解決的問題、待辦與未來規劃。
> 玩家視角的完整功能說明見《Azure_Requiem_遊戲細節總覽.md》（上、下兩份；第 1～24 章）。設計規格以 claude.ai 專案文件與導演的指示為準。
> 文件裡標【提案】的是開發者自己定的數值或做法，導演還沒有指定，之後可能改。標【未證實】的是推測。

---

## 目錄

0. 先讀：協作規則（違反會被退件）
1. 現況速覽：版本、檔案在哪裡、哪些事做到一半
2. 技術組成
3. 目錄結構與主要檔案
4. 建置、部署、讀回驗證
5. 執行期架構（主迴圈、Sim、事件、劇情台詞）
6. 飛行、武器、AI
7. 繪製管線與繪製規則
8. 天空、雲、雲影、海面、日夜、天氣
9. 讀取與預熱（不卡頓的原則）
10. 參數系統與持久化
11. 無線電、語音、語音工作室
12. 配樂、音效、觸覺
13. 地形與地圖系統（D01／D02／D03 共用）
14. 第三關 D03（淡水・八里）：資料管線、地形材質、建築、港口、樹、LOD 與防閃爍
15. 測試方法（Node、沙盒無頭瀏覽器、使用者電腦）
16. 效能與 GC 的歷史結論
17. 已知陷阱（踩過的坑）
18. 尚未解決的問題
19. 待辦與未來開發
20. 版本歷程摘要（44.56 → 45.25）
21. 規格文件索引
22. 每次交付的清單

---

## 0. 先讀：協作規則（違反會被退件）

1. **決策權屬於使用者（導演）**。AI 有實作權與提案權，沒有決策權。不得自行加入會改變遊戲節奏、劇情順序、戰場狀態、玩法手感的規則（例如「時間到就跳過」「等不到就強制觸發」「超過幾秒就放棄」），理由再合理也不行。擔心某個條件永遠等不到，先提出來讓導演決定。
2. **需求有兩種讀法、或和現有規則衝突時，先問**：說明撞到哪一條、各自的結果，列出選項。不要自己補解釋。
3. **自己決定的數值或做法標【提案】**，並在回報裡明說。只寫在程式註解裡不算告知。
4. **回報只說實際測過的項目**，寫出具體測了什麼；沒測到的明講。導演說「不要測」就不測。
5. **每次交付都要把 `src/version.ts` 的 `VERSION` 加 0.01**（45.25 → 45.26），不管改多小。同一次交付內的多次重建不必再加。
6. **對使用者一律用繁體中文**（回覆、遊戲內文字、程式註解、文件）。導演曾經因為收到英文回覆而抱怨；即使中間工具輸出是英文，最後的回覆也要中文。距離單位對使用者用 ft（括號附公尺）。
7. **不要亂改飛行速度、手感、數值**；數值照導演給的。
8. **改過文字的台詞一定換新編號**（語音工作室用檔名判斷「已是最新」）；導演指定沿用時照導演的。
9. **畫面相關的改動交付前要算圖、截圖看過**（雲、著色器、地形、建築、樹、HUD、特效、運鏡）。沙盒的無頭瀏覽器是軟體繪圖（SwiftShader），體積雲跑不動、效能數字沒參考價值；最後的驗證在使用者電腦上做（第 15 章）。
10. **不要碰導演正在玩的那一局**：導演說過「你不用管我那個正在跑的遊戲，你可以再開一個去測試」。測試另開分頁或另開視窗。
11. **自動畫面測試（`_autolook.json`）測完一定改回 `on: false`**，否則導演在本機開遊戲會被測試接管。
12. **檢查改動影響到的所有地方**，不要猜。例如改了共用著色器，D01、D02、D03 三張地圖、兩種雲的畫法都要看。
13. **畫質要求**：導演對第三關的要求是「地形地景看起來足夠高品質與擬真」「建築越寫實越好」「必須消除摩爾紋、閃爍」「要考慮 LOD」。可以用外部工具（下載真實資料、免費素材、程序生成、離線烘焙）。
14. **文件**：專案相關的 md 放進 claude.ai 專案（`claude/` 開頭），也放一份到部署資料夾的 `docs\`（部署資料夾是公開的 GitHub repo，只放遊戲設定類內容）。專案文件寫入前要先讀過（`project_write` 是整份取代）。

---

## 1. 現況速覽

### 1-1 版本

| 項目 | 狀態 |
|---|---|
| 程式碼 | **45.28**（`src/version.ts`） |
| 已部署到導演電腦 | **45.28**（2026-12-01 晚上 8 點多寫入 `index.html`，新資產 5 個，md5／像素讀回比對一致；見 14-10）。之前 **45.27**（2026-12-01 晚上寫入 `index.html` 與新的資產，讀回比對一致；見 14-9）。45.26 只交了文件與原始碼，`index.html` 從 45.25 直接換成 45.27 |
| 在導演電腦上實測 | 45.28 在導演的 Chrome（開發者自己的分頁，`_t4528.html`）實機截圖過，項目見 14-10；45.27 在導演的 Chrome（Claude in Chrome 擴充功能、開發者自己的分頁，`_t4527.html`）實機截圖與量測過，項目見 14-9 |
| 總覽文件 | 專案裡是 45.24（上）／45.23（下）的內容；45.25 的第三關、建築、樹、材質還沒寫進總覽 |

### 1-2 東西在哪裡

| 東西 | 位置 |
|---|---|
| **原始碼（唯一的一份）** | 開發一直在雲端沙盒 `/home/claude/w95/ace-dogfight` 進行，**導演電腦上沒有原始碼**。45.25 的完整原始碼打包成 `azure-requiem-src-45.25.zip`（src、data、test、tools、assets、build.mjs、package*.json、tsconfig.json、各 md，`extra/` 是樹木烘焙頁與測試腳本，`.tmp/` 是第三關地圖的原始下載資料）。已交給導演，並放在部署資料夾的 `_src\`。**接手時先拿到這個 zip**，解開後 `npm install`。 |
| 部署資料夾（導演電腦） | `D:\Dropbox\Github\html\game\Azure_Requiem\`（ROG Strix G614，RTX 4080 Laptop，Windows）。也是 GitHub repo `jamiace/html` 的一部分（GitHub Desktop，分支 main；導演自己決定要不要推）。 |
| 語音工作室原始檔 | 沙盒 `/home/claude/vs/pkg_lumen`（之前一律交完整安裝包給導演；沙盒內容不保證存在） |
| 專案文件 | claude.ai 專案「Azure Requiem Game」，`claude/*.md` |

注意：沙盒（`/home/claude`）在新的對話裡**不一定還在**，也可能中途重開（背景伺服器會死掉，要重啟）。不要把唯一的一份東西只放在沙盒。

### 1-3 做到一半、正在進行的事

- **第三關 D03 只有地圖**（地形、材質、道路、水田、建築、港口、樹、船、防空站的位置），**沒有任務與劇情**。任務選單裡叫「D03 淡水・八里（地圖預覽）」，出擊後沒有敵機波次、沒有劇情。
- 第三關的樹、建築、地面材質剛做完第一輪，**還沒在導演的顯示卡上看過**；效能未知（3.5 km 內可能十幾萬棵替身樹）。
- 雲影的「直角」問題沒有找到原因（18 章）。
- 44.88 交接時的待辦，之後的對話沒有紀錄是否完成，要向導演確認（19-3）。

---

## 2. 技術組成

| 項目 | 內容 |
|---|---|
| 語言 | TypeScript 5.4（strict），ES modules |
| 繪圖 | three.js 0.170（r170），WebGL2 |
| 體積雲 | `@takram/three-clouds` 0.7.6（步進迴圈、光線、陰影大量改寫，見 `render/VolumetricSky.ts`、`render/cloudMarch.ts`） |
| 後製 | `postprocessing` 6.36 |
| 打包 | esbuild 0.21.5（`build.mjs`） |
| 輸入 | Gamepad API、WebHID（DualSense 直連）、鍵盤、滑鼠、觸控 |
| 音訊 | Web Audio API |
| 執行環境 | 桌面 Chrome／Edge 為主；手機有簡化觸控 |
| 模擬 | `src/game/*` 是純邏輯，可在 Node 執行（測試用） |
| 離線工具 | Python 3（numpy、scipy、PIL、tifffile）產生地圖與材質；Playwright＋Chrome 烘焙樹木替身貼圖、無頭截圖 |

---

## 3. 目錄結構與主要檔案

```
ace-dogfight/
  build.mjs                 打包腳本（--split 預設 / --single-file / --serve / --test）
  package.json              npm 指令
  data/
    default-roster.json     預設編成
    default-tuning.json     所有可調參數的專案預設值（啟動時套用；第 10 章）
    mission-script.json     第一關腳本（台詞、波次、Tyrant、chatter）
    radio-lines.json        全部台詞（id → {w, en, zh}）
    special-weapons.json    26 款特殊兵裝規格
  assets/
    terrain/                地形高度圖（islands*.bin）、舊地形貼圖、CREDITS.md
    terrain/lazy/*.bin      第三關的大型資料（延遲載入，見 4-1）
    terrain/d03/            第三關 12 層地表材質（albedo.jpg、normal.jpg，512 一格的長條）
    trees/                  第三關樹木替身貼圖（impostor_col.jpg、impostor_nor.jpg、impostor_alpha.png）
    其他：模型 glb、音效、頭像縮圖、雲／海／天空貼圖、徽章、UI 圖
  src/
    main.ts                 Game：啟動、主迴圈、出擊／預熱、事件分派、演出鏡頭、HUD 與音訊驅動
    version.ts              VERSION
    core/   settings、Tuning、assetCache、Perf、StallWatch、FrameLog（逐幀紀錄）、MemCensus、three-setup
    debug/  AutoLook.ts（本機自動畫面測試）
    data/   機體、武器、AI 檔案、地面、ANZU（stingray.ts）、共通參數、roster.ts（編成、任務、天氣名稱）
    flight/ FlightPhysics
    combat/ WeaponSystem
    ai/     AIController
    game/   Sim、Aircraft、Director（D01）、Stingray（D02／ANZU）、D03.ts（第三關單位配置）、Radio、Recorder、Ground、SpecialWeapons…
    render/ WorldView（天空、海、地形、樹、建築的總管）、VolumetricSky、Clouds、Buildings（D03 建築）、Port03（D03 港口）、
            TreeField（D03 樹）、treeImpostorData（產生的）、GroundView、StingrayView、PostFX、Effects、NukeFX、linear.ts…
    ui/     CombatHUD、Screens、Debrief、DebugPanel、觸控、各種面板
    input/  Input、Haptics
    audio/  Audio、Music
    world/  terrain.ts（地形高度函式，模擬與繪圖共用）、islandData*.ts（產生的）、d03Layers.ts（產生的）
  test/     Node 無畫面測試（約 70 個）
  tools/    build_map_d03.py、build_d03_textures.py、build_islands_d02.py、make-pack.py、export-voice-lines.ts、make_sf37.py…
  dist/     建置輸出（index.html + assets/）
```

### 3-1 主要檔案的責任

| 檔案 | 責任 |
|---|---|
| `main.ts` | `Game`：boot、`launch/launchNow`（出擊與預熱）、`loop`（每幀）、`control`、`dispatch`、`cineCamera`／`glideCam`／`crashCamera`、暫停、補給、空拍機、打靶場、核爆測試、效能匯出、著色器錯誤記錄（`renderer.debug.onShaderError`） |
| `game/Sim.ts` | 世界狀態：aircraft、missiles、bullets、slugs、flares、ground、hitProxies、events；`step(dt)`、`damage`、`destroy`、`emit`；`mapId`；作弊、凍結、`cine` |
| `game/Director.ts` | D01 劇情導演（讀 mission-script） |
| `game/Stingray.ts` | D02 導演＋ANZU 本體（`sim.s2`） |
| `game/D03.ts` | D03 的單位配置：`D03_DOCKED`（3 艘靠港艦）、`D03_PATROL`（2 艘巡邏艦）、防空站；`d03Ground()` 用 `groundHeight` 放在地面上 |
| `game/Ground.ts` | AA GUN、SAM、艦艇；`placeShip`（已匯出；`r === 0` 表示靠港不動） |
| `game/Radio.ts` | 無線電：佇列、優先度、字幕、頭像、語音包解碼與播放、chatter |
| `render/WorldView.ts` | 天空、海（Water＋鏡像倒影）、地形網格（patch 系統）、舊地圖的樹、D03 的地面材質著色器、日夜、天氣；也負責建立 `city`（Buildings）、`trees3`（TreeField）、`port3`（Port03） |
| `render/VolumetricSky.ts` | 體積雲模式的整套繪製順序、特效收編（adopt）、雲遮擋、雲影（`CLOUD_SH`、`SHADOW_DIR`） |
| `render/linear.ts` | 線性色彩輸出、FX_CLOUD、CRISP 等共用 uniform、雲影取樣 `csRead`、`csDebug` |
| `ui/CombatHUD.ts` | 全部 HUD（canvas 2D）；雷達的島嶼輪廓（Path2D） |
| `ui/Screens.ts` | 全部選單；任務循環 D01 → D02 → D02S → D03；製作人員名單 |
| `debug/AutoLook.ts` | `_autolook.json` 驅動的自動畫面測試（15-3） |
| `core/FrameLog.ts` | 逐幀紀錄（`?perf=1`、`?autorun=`） |

---

## 4. 建置、部署、讀回驗證

### 4-1 指令

```bash
npm install
npm run build          # dist/index.html + dist/assets/（拆檔版，預設）
npm run build:single   # 單檔版（讀不到 voice/ 等外部檔）
npm run dev            # http://localhost:8000
npm run typecheck      # tsc --noEmit
npm test               # 無畫面模擬測試
npm run test:story     # 劇情導演測試
npm run voice-lines    # 匯出語音工作室用的台詞清單（注意 19-3 的警告）
```

`build.mjs` 的資料檔規則：
- `.bin`：輸出成 **ES 模組**（`export default u`，同步 XHR 讀成 Uint8Array）。**不要改回 CommonJS**（45.00 的 GC 災難，見 16 章）。
- `assets/terrain/lazy/*.bin`：只輸出網址字串（`export default "url"`），由 `terrain.ts` 的 `loadLazyBin(src)` 在進第三關時才下載。新加的大型資料都放 `lazy/`，否則每次開遊戲都要下載。
- 圖片、模型檔名帶雜湊，輸出到 `dist/assets/`。
- `AZR_OLD_BIN=1` 只用來建 GC 對照版，平常不用。

### 4-2 部署資料夾結構

```
index.html             建置輸出
assets/                建置輸出的圖片與資料（檔名帶雜湊；新素材要一起放）
models/*.glb           機體與單位模型（執行時下載）
music/                 配樂 mp3（不進 git）
voice/voice_pack.bin   語音包
sound/sound_pack.bin   音效包（含 manifest.json）
head/*.png             無線電頭像 500×500
docs/                  公開文件
local_server.bat       本機伺服器 http://localhost:8000
_autolook.json         自動畫面測試設定（平常 on:false）
_src/                  原始碼 zip（45.25 起）
_dev/、_p4299/、_p4321/、_t4520.html、perf_old.html   舊的測試與對照檔，可忽略
```

### 4-3 部署步驟

1. `npm run build`。
2. 找出 `dist/assets` 裡**新的、而且 index.html 有引用的**檔案：先 `device_list_dir` 列出部署資料夾的 `assets\`，和 `dist/assets` 比對；再用 `grep -q 檔名 dist/index.html` 篩掉沒引用的舊雜湊（dist 裡會累積舊版本的檔）。
3. 把 `index.html` 與新檔複製到 `/mnt/user-data/outputs/`，用 `SendUserFile` 送出（拿到 file_uuid），再用 `device_commit_files` 寫進部署資料夾。
4. **讀回驗證**：`device_stage_files` 把剛寫的檔拉回沙盒，用 `cmp` 和原檔比對。
   - 提交工具偶爾會讀到 outputs 裡的**舊版本**：不一致就重新提交，直到 `cmp` 一致。
   - **圖片（jpg／png）讀回會多出約 5.7 KB**：檔案傳遞時被加上 C2PA 出處資訊（`jumdc2pa`）。像素完全相同（已用 PIL 比對），可以接受；比對圖片時改比像素，不要比位元組。`.bin` 與 `.html` 位元組完全一致。
5. 導演要的話，再請導演用 GitHub Desktop 推上去。

### 4-4 工具的可用性（雲端沙盒經由橋接操作導演電腦）

- 導演電腦休眠或沒連線時，所有 `mcp__remote-devices__*` 都會回「not connected to the bridge」。等導演說「電腦開了」再部署。
- `device_bash`（在導演電腦上跑指令）**有時候不在工具清單裡**（45.25 這次就沒有）。這時只能用 `device_list_dir`、`device_stage_files`、`device_commit_files`，以及電腦操作（截圖、點擊）與內建瀏覽器窗格。
- 沙盒連外網有白名單：npm、pip、GitHub、AWS 地形圖磚、ESA WorldCover、OSM 圖磚、Poly Haven API（要加 User-Agent，否則 403）、ambientCG 可以；Overpass API 連不到。
- 沙盒的安全檢查會擋 `rm -rf`，改用符號連結或移動。

---

## 5. 執行期架構

（這一章和 44.56 版相同，仍然正確。）

### 5-1 主迴圈（`Game.loop`，每個 requestAnimationFrame）

依序（括號是 `PERF` 的段名）：
1. `input`：讀手把／鍵盤／觸控，產生 `InputFrame`（死區、組合鍵、時間窗、回彈過濾）。
2. `control`：`InputFrame` → 玩家的 ControlInput（觸控走 `touchAssist`；自動飛行時玩家輸入優先蓋過 AI）。
3. `radio`：`radio.update(dt, sim)`。
4. `sim`：`dt = min(real, 0.05) × debug.timeScale`；預熱或編譯中 `dt = 0`；`dt > 1/45` 拆成 2 步。
5. `dispatch()`：處理 `sim.events`（→ `view.handleEvent`、`radio.onEvent`、音效、震動、記錄）。
6. `camera`：遊玩鏡頭／演出鏡頭／墜機鏡頭／空拍機。
7. `view`：`view.update(sim, dt, …)`。
8. `world`：天空、海、天氣、日夜、陰影、地形 patch、D03 的建築／樹／港口的動態建立。
9. `cloakMask`：ANZU 迷彩遮罩與前景遮罩。
10. `render`：體積雲模式走 `VolumetricSky.render`；否則一般繪製＋PostFX。
11. `hud`。
12. `audio`。

### 5-2 `Sim.step(dt)` 的順序

1. 劇情導演 `story.update(dt)`（D01 `Director`、D02 `StingrayDirector`；D03 目前沒有，`story = false`、`r.waves = []`）。
2. AI（每架 active、沒被凍結的 AI 飛機）。
3. 地面單位 `updateGround`（演出中暫停）。
4. 玩家目標自動補選。
5. 飛行、武器、反制。
6. `stepProjectiles`。
7. 碰撞（地形用 `terrainHeight`，D03 含建築與港口設施高度）、邊界、勝敗、記錄。

- 凍結：`sim.frozen(ac)`。演出：`sim.cine = { name, target, logo, title, t0, hold?, sub? }`，setter 會 `clearForCine()`。

### 5-3 事件匯流排

模擬用 `sim.emit({ type, … })`，主程式每幀 `dispatch()` 一次。常見事件：`spawn`、`launch`、`missileEnd`、`gun`、`gunHit`、`hit`、`damage`、`destroyed`、`explosion`、`rail`、`railHit`、`laserStart/End`、`sonicBoom`、`splash`、`objective`、`music`、`scene`、`order`、`cloak`、`s2beam`、`s2beamHit`、`s2push`、`s2revive`、`s2crash`、`s2ripple`、`s2cdAbort`、`s2lockTone`、`swSound`、`cineClear`。新增會畫在畫面上的事件，要在讀取時預熱（第 9 章）。

### 5-4 劇情台詞（`scene` 事件）欄位

| 欄位 | 意思 |
|---|---|
| `ids` | 台詞 id 陣列；`'M2-10108#3-3'` = 只講第 3 段 |
| `pr` | 優先度（越小越優先） |
| `force` | 說話者不在也照講 |
| `cut` | 打斷正在說的話 |
| `clear` | 清掉排隊中的（keep 的保留） |
| `purge` | 場面整個換掉 |
| `delay` | 延遲幾秒才排入 |
| `names` | 指定顯示名稱 |
| `ok` | 輪到時再確認的條件 |
| `done`／`start`／`lineDone` | 回呼 |
| `keep` | 絕對不略過 |
| `jump` | 插隊 |
| `glitch` | 訊號不良效果 |
| `mute` | 45 秒內不再播同一組 |

- 警告系統（WN）帶 `cut` 的立刻講；倒數期間其他角色被擋。佇列排序：WN → jump → 劇情 → 優先度 → 先後。停頓：同句下一段 0.3 秒、換人 0.8 秒、同一人 0.45 秒、不相干 1 秒。

### 5-5 D02 的 `say()` 與狀態機

- `this.say(['10135', '10136', 3, () => cond(), 'groupKey', '10108#1-2'], { lane, pr, force, keep, ok, onStart, onEnd, cut, clear })`。流程與台詞順序在 `Stingray.ts` 的 `V` 表。
- `stage`：`intro` → `wave1` → `gap` → `wave2` → `raven` → `search`（sub：travel → search → trails → approach → analyze → ident → probe）→ `reveal` → `boss` → `end`；`phase` 1～4（`C.phaseHp` 0.8／0.4／0.2）。
- 迷彩 `cloaked`／`cloakK`／`seq`；震盪束 `beam`（`beamLineTo(aimPoint, origin, dir)` 是畫面與雷達共用的算法）；40% 修復；墜機（見 20 章 44.87～44.88）；部件與減傷 `hullResist`。
- 詳細規格見《ANZU設定資料》《ANZU設定_44.46更新》與第二關各文件。

### 5-6 D01（`Director.ts` ＋ `mission-script.json`）

腳本可在瀏覽器匯入覆蓋（`azr.mission.v1`）；內容含開場、波次、觸發台詞、Tyrant 分工、chatter。

---

## 6. 飛行、武器、AI

（和 44.56 版相同。）
- **FlightPhysics**：機鼻與速度向量分離、攻角與側滑限制、High-G 狀態機（hgLag／hgFullTime／hgSustain／hgRelease）、PSM、三層失速、24,000 ft 起推力衰減的高原、絕對天花板 33,500 ft、俯衝加速、阻力分項。參數在 tuning「共通 → 飛行」與「機體」。
- **WeaponSystem**：玩家與 AI 共用；多目標鎖定；Missile（推進、轉向率、尋標視角、失鎖直飛、熱焰誘騙、近炸、部件鎖定只對部件引爆、feint、sure、PARADOX 暫停）；機砲追瞄與部位倍率；TLS（每 0.1 秒結算）；EML（約 2° 自動瞄準）；熱焰彈逐枚判定。
- **AIController**：只輸出 ControlInput；`skill:1～4`、`skill:tyrant`；群組 `group:*`；難度 `diff:*`；僚機編隊與指令；`scriptPos`；自動飛行（demo）。

---

## 7. 繪製管線與繪製規則

### 7-1 圖層

| 圖層 | 用途 |
|---|---|
| 0 | 一般場景 |
| 2 | 會出現在海面倒影裡的物件 |
| 3 | 體積雲模式下最後單獨畫的近處飛機 |
| 4 | `FX_LAYER`：半透明特效（雲之後才畫） |
| 6 | `DEPTH_OWN_LAYER` |
| 7 | `WAKE_DEPTH_LAYER` |
| 29 | `FRONT_LAYER`（迷彩前景） |
| 30 | `CRISP_LAYER`（ANZU 清晰繪製） |
| 31 | 命中判定 proxy（不畫） |

### 7-2 體積雲模式的一幀（`VolumetricSky.render`）

1. 後製管線：不透明場景 → 體積雲 → 大氣合成。雲依場景深度決定蓋在哪裡。
2. ANZU 清晰繪製（CRISP）。
3. 只寫深度的補畫（`scene.overrideMaterial`，不做透明裁切）。**透明裁切的卡片（樹）要加進 `scene.userData.depthSkip`**，否則整張方形卡片寫進深度、雲在樹附近被切成方形。
4. 近處飛機（圖層 3）。
5. 半透明特效（FX_LAYER，`FX_CLOUD` 自己算雲遮擋）。
6. PostFX。

### 7-3 規則（新增任何畫在畫面上的東西都要檢查；也是 skill「azr-render-order」）

- 半透明／加色混合、不寫深度的（Mesh、Points、Line、Sprite）一律進 FX_LAYER 並經過 `patchFxMaterial`，由 `VolumetricSky.adopt()` 自動處理；新增物件型別時確認 adopt 有涵蓋（44.16 前漏了 Sprite）。
- 不要在建立時手動移到 FX_LAYER。
- 自訂 ShaderMaterial：自己處理 `uLinOut` 或交給 adopt；已宣告的不要再補。
- 會出現在倒影的物件開圖層 2；不該出現的加進 `mirrorHide`。**同一個物件不要同時放進 `mirrorHide` 和 `depthSkip`**（45.25 的樹整個消失就是這個，見 17 章；還原順序已改成倒序，雙重登記不會再讓物件永久隱藏，但仍然不要這樣做）。
- 自訂著色器的海面、地形不會自動吃到點光源，用 `SeaLights.registerSeaLight`。
- 光源數量固定（開機就加好），否則所有材質重新編譯。
- **遠處細節要依 `fwidth`／`dFdx`／`dFdy` 做頻寬限制**（摩爾紋、閃爍）。做法：算出圖樣在一個像素裡跨了多少週期，超過約 0.25～0.5 週期就淡成平均色。第三關的窗格、道路、水田、樹冠、樓板線、雨痕、鐵皮浪板都照這個做。
- 改完：體積雲與一般立體雲各看一次；主控台不能有 Shader Error。

### 7-4 著色器撰寫的注意事項

- **GLSL ES 3.0 的保留字不能當變數名**：`half`、`input`、`output`、`filter`、`sample`、`common`、`partition`、`active`、`fixed`、`long`、`short`、`double`、`unsigned`、`superp`、`namespace`、`using`、`cast`… 45.25 的樹因為 `float half` 整個編譯失敗。
- **`//` 註解不要寫在還要接 `}` 的同一行前面**（模板字串拼接後會把後面的程式碼吃掉；45.22～45.23 的後製整個編譯失敗）。
- **uniform 宣告要放在 `precision` 那一行之後**（45.24 的雲影陰影圖編譯失敗）。
- **onBeforeCompile 裡的 `#define` 與 uniform 宣告要在整段著色器組好之後才加到最前面**：WorldView 會把共用函式接在前面，太早加的定義會被擠到後面（45.25 的 `texNTA` 找不到）。
- 不同地圖但同一個材質類別、原始碼相同的著色器，要加 `defines`（例如 `D03_MAT`、`TREE_IMPOSTOR`）讓 three.js 的程式快取分開。
- `customProgramCacheKey` 只放原始碼雜湊。
- 著色器編譯失敗時，主控台的「著色器編譯失敗：」訊息附上出錯行與特徵字（`vCsW`=有雲影、`SHADOW`、`mirrorSampler`=海面…）。如果訊息是空的，多半是連結錯誤，用 `renderer.info.programs[i].diagnostics` 看。

### 7-5 其他

- 陰影：太陽陰影跟著玩家約 360 m 見方；更遠的影子由 `Shadows.ts` 投到海、地、雲頂、甲板。
- 環境貼圖：CPU 算天空，PMREM 模糊，只在換天氣時重算。
- `scene.matrixWorldAutoUpdate` 關掉，主迴圈每幀更新一次；之後才移動的物件要自己 `updateMatrixWorld`。
- 倒影不加霧，但不要把 `scene.fog` 換成 null（會讓所有材質重組識別字串）。倒影那一次用每個材質自己的一份複本（41.34～41.35，避免材質在兩種輸出間來回切換造成大量垃圾）。

---

## 8. 天空、雲、雲影、海面、日夜、天氣

- `render/AtmosphereCycle.ts`：`WEATHER_TYPES = clear／cloudy／dusk／storm`，轉場 30 秒；`setHour`、`autoHour`、`autoWeather`；`solarLighting(hour)`（緯度 24°）。
- `WorldView.transitionWeather`：混合兩組 `WEATHER` 預設；夜晚設定 `NIGHT_SKY`（月亮方向＝時刻 +11.1 小時的太陽位置）。
- `NightSky.ts`：ESO 銀河全景＋程式星點＋月亮。
- 體積雲的天氣參數 `VOL_WEATHER`。**光線參數由導演用 F8 面板調好後貼回來寫進預設值，不要自己改。**
- 天氣中文名稱只有一份：`data/roster.ts` 的 `WEATHERS`。
- 第二關不覆寫天氣；ANZU 雲頂尾流貼在 `StingrayView.WAKE_TOP`（每幀由 `WorldView.cloudTop` 填）。
- 碗狀的雲（虛擬地球半徑 3,000 km）、月光照雲（`MOON_LIGHT.k` 0.1）、點光源照雲（`CLOUD_PL_GAIN` 0.005）、海面月光（`MOON_SEA`）、月光照地面與機體（`MOON_GROUND` 0.08）。主控台 `window.__look` 可即時調。
- **雲影（45.24）**：
  - 體積雲的陰影圖（分層 cascades）投到海面與地面（地形、建築、樹都有 `addCloudShadow`）。
  - 夜裡改用月亮方向投影（`csDir`／`csK`；`shpatch: false` 可關）。
  - 雲影裡沒有日光／月光的反光：海面太陽碎光、光之路、高光乘上雲影（`seaCs`／`seaSunK`）；雲影裡朝太陽方向的倒影壓暗（`alS` 0.55～0.97 → 0.62，上限 0.75）；`SEA_MOON_K` 巨集。
  - `csRead` 在點落在所有陰影圖層外時回傳 −1（改用預設值），避免邊界出現硬邊。
  - 除錯：`uCsDbg`（AutoLook `csdbg`）。
- 海面：Three.js Water＋自己的鏡像鏡頭；點光源照海面（SeaLights）。

---

## 9. 讀取與預熱（最容易出錯的地方）

**原則：讀取畫面要把這一關會出現的所有東西載入並預熱，遊戲開始後不能有任何東西是「第一次出現才建立、才編譯」。** 新增任何會畫在畫面上的東西，同時決定它在讀取時怎麼先建好。完整規則見專案《讀取與預熱規則.md》與總覽第 22 章。

`Game.launchNow()`：
1. 建 Sim、`view.begin(sim)`、`syncVol()`、`vol.adopt()`。
2. 之後才出場的東西：`_warmGrp`（每一種機種＋塗裝＋陣營各一份、UAV、RAVEN、友軍 UAV、飛彈）；`view.fillPool(UAV_DEF, 'enemy', 80)`。出擊時已在場上的飛機照實際陣營與塗裝各建一份（45.01）。
3. 機身雲霧先套好（`premistWarm`，45.01）。
4. 蓋上讀取畫面，等兩格，`warmScene()`：「畫到畫面」與「畫到離屏緩衝」兩種輸出各編譯一次（45.01）。
5. 釋放已上傳的原圖、幾何、貼圖。
6. 程式合成的音效（電磁砲、墜海三種、勝利）先算好（45.03）。
7. `radio.prepareMission`：劇情語音解碼並釘住。
8. `fxWarm` 幀：放一次所有特效、`_warmAc` 用實際管線畫、`warmMask`、ANZU 放在鏡頭前畫一次。
- 遊戲中新建立的飛機模型一建立就 `compileAsync` 背景編譯（兩種輸出都編），編好前不畫，最多等 6 秒（45.03）。
- 驗收：`window.__lateCompiles` 必須是零；`window.__stalls` 記錄超過 50 ms 的卡頓。
- `renderer.compile` 只編 `traverseVisible` 走得到的物件，要在主場景編；預熱時不要改父節點。
- 開遊戲時：第一次（或版本、顯示卡、畫質、雲的設定有變）會在讀取畫面背後實際跑一次 D01、D02 的出擊來編譯著色器（`azure-requiem-gpu-signature`）。

**D03 的預熱還沒做完整**：D03 的建築、樹、港口是依鏡頭位置動態一塊一塊建立的（每格最多一塊），材質在第一塊出現時編譯。沒有在讀取時預熱（19 章待辦）。

---

## 10. 參數系統與持久化

- `core/Tuning.ts`：`tuningSections(settings)`、`collectTuning`、`applyTuning`。
- 啟動：先套用 `data/default-tuning.json`（雷達與音量除外）→ 記下 DEFAULTS → 套用 `localStorage['azr.tuning.v4']`。
- **使用者瀏覽器存的參數會蓋掉程式預設**。改預設值時更新 `default-tuning.json`；要覆蓋已存的舊值就加遷移（`azr.tuning.s2ver` 目前 14、`wver`、`rver`）。

| 鍵 | 內容 |
|---|---|
| `acx.settings.v1` | 使用者設定（`setVer` 411、`mixVer` 4、`radarVer` 3） |
| `acx.roster.v4` | 編成（`sanitize` 允許的任務：D01、D02、D02S、D03） |
| `azr.tuning.v4`（＋ s2ver／wver／rver） | 參數 |
| `azr.mission.v1` | 匯入的任務腳本 |
| `azure.volTune.v1` | 雲的光線（F8） |
| `azr.cloudPerf` | 雲的效能設定 |
| `azr.salvagePref` | SALVAGE 的補給選擇 |
| `azure-requiem-gpu-signature` | 預熱用的顯示卡簽章 |
| Cache Storage | 模型、音效包、語音包、配樂（比對開頭、結尾各 64 KB＋長度） |

---

## 11. 無線電、語音、語音工作室

- 台詞：`data/radio-lines.json`。說話者代號：AW Spoiler、J2 Bishop、J3 King、J4 Vesper、TY Tyrant、CB Cerberus、RV RAVEN 1、LG LUGAL、FC 火控官、WN 警告系統。
- 錄音檔名：`前綴_編號[_段號].mp3`（AWACS／BISHOP／KING／VESPER／TYRANT／CERBERUS／RAVEN／LUGAL／FIRECONTROL／WARNING）；分段 `splitLine(en, zh)`、`voiceFile(w, id, i, n)`。
- 語音包格式：`'ARVOICE1'`＋索引長度（uint32 LE）＋JSON 索引＋資料區。由語音工作室的 `pack_voice.py` 產生。
- 頭像兩份：外部 `head/*.png`＋內嵌縮圖 `assets/portraits/*.jpg`。新增角色兩份都要加。
- 解碼：開網頁解碼常駐通用台詞與 WN；劇情台詞在讀取畫面解碼並釘住整場；換關時釋放。
- **語音工作室**：`studio.py`＋`studio.html`＋`pack_voice.py`。英文 Piper（長句 90 字分段，避免 ONNX 記憶體錯誤）、中文 BreezyVoice／BlueMagpie。mp3 64～320 kbps（22.05 kHz 選 192 以上時先升到 44.1 kHz）。一律交完整的全新安裝包。新角色要加進 studio.html 的 DEFAULTS／DATA_PREFIX（不然批次卡在 1/N）。
- **`lines.json` 的注意事項**：不要用 `npm run voice-lines` 整份重新匯出（會多出舊的 Joker 台詞）；44.88 時的版本是導演 20261128 那版的 622 句加 13 句新台詞。

---

## 12. 配樂、音效、觸覺

- `audio/Music.ts`：`MUSIC_FILES`、`MUSIC_CUES`、交叉淡換、交替循環、`setDuck`、`fullTarget`。換曲時機在 Director（D01）與 Stingray（D02）。規格見《配樂.md》。
- `audio/Audio.ts`：CC0 取樣、距離衰減、單發匯流排（`cutSfx` 只換單發）、循環音、自訂音效（IndexedDB）、`playVoice`。BufferSource 只能 start 一次。
- `input/Haptics.ts`：WebHID 輸出報告（hid-playstation 格式，47 位元組）、扳機效果；USB 與藍牙同時送；Gamepad API 震動備援。

---

## 13. 地形與地圖系統

### 13-1 共用：`src/world/terrain.ts`

- `MapId = 'D01' | 'D02' | 'D03'`；`setTerrainMap(id)` 切換。模擬（碰撞、單位擺放）與繪圖共用同一套高度函式。
- `terrainHeightSigned(x, z)`：有正負的地形高度（海底為負）。D03 有快速路徑：先查細網格範圍（fine box），再查分塊索引。其他地圖用方形範圍檢查。
- `terrainHeight(x, z)` = `max(地面, TERRAIN_EXTRA.fn(x, z))`：`TERRAIN_EXTRA.fn` 由 D03 的建築（`buildingTop`）掛上，含港口設施（`PORT_TOP.fn`），讓飛機撞得到建築、起重機、橋。`groundHeight` 只回傳地面（擺放地面單位用）。
- `visualHeight`：畫面上的地形高度（樹、建築用它貼地）。
- 雷達輪廓：`gridContours(W, H, get, x0, z0, cell, level, tol, minArea)`（marching squares＋簡化）。D01／D02 每座島各算一份（`islandContours`），D03 用整張地圖合併的輪廓（`mapContours(level)`；`D03_RADAR_LEVEL = 400`）。`warmIslandContours` 在讀取時先算好。
  - 45.24 修正：雷達島嶼上的直線切線。原因是輪廓在島嶼高度圖的邊界被切開；改成高度圖外圍補海、用 marching squares 描出封閉輪廓。`CombatHUD` 用 Path2D＋仿射轉換畫，D03 裁切在 ARENA_HALF＋6 km 內。

### 13-2 D01、D02

- D01：七座真實島嶼高度圖縮放（`islandData.ts`、`islands.bin`）。
- D02：開闊海域＋六座真實小島（Lord Howe、Boreray、Hirta、Pitcairn、Malpelo、Redonda；`tools/build_islands_d02.py`、`islands_d02.bin`）。
- 作戰區約 ±50 km。
- 舊地圖的樹：冷杉與闊葉樹卡片，遠處（小於 2 像素）由地表的樹冠色（`vFor`、`treeFade`、`TREE_FADE_GLSL`、`CANOPY_SHADE` 0.78）取代。

### 13-3 WorldView 的地形網格（patch 系統）

- 地形是多塊 patch 網格。D03 的分塊 patch 用 `seg = D03.tile`，丟掉落在細網格範圍內的三角形；細網格 patch（seg = 2b/36）只保留範圍內的三角形，兩者在範圍邊界拼接。
- `islandHMTexture(-2)` 回傳細網格的方形高度貼圖（海岸逐像素判斷用）。
- 頂點屬性：`aTer`（舊地圖的地表類型；D03 歸零）、`aFor`（樹冠色與覆蓋率；D03 來自地表資料的 tree）、`aW0`～`aW2`（D03 的 12 層材質權重）。

---

## 14. 第三關 D03（淡水・八里）

### 14-1 導演的決定

- 港口：台北港（八里）與淡水河口兩個都要。陣營：**我方港口遭襲**（港內是我方艦隊與防空）。
- 這一輪先做地圖；任務、劇情、敵方之後再談。
- **地形比例是真實的 200%**（水平放大 2 倍）；戰場大小和其他關一樣（約 ±50 km）；建築不放大，但要更密集以填補空間。
- 建築越寫實越好；消除摩爾紋；考慮 LOD；樹的型態與地貌貼圖要多變化、配合地形。
- 第三關從任務選單選：「D03 淡水・八里（地圖預覽）」（編成畫面的任務循環 D01 → D02 → D02S → D03）。

### 14-2 資料管線（`tools/build_map_d03.py`）

| 資料 | 來源與授權 | 用途 |
|---|---|---|
| 高程 | AWS Terrain Tiles（terrarium，z12，約 34.6 m／像素） | 地形高度 |
| 地表覆蓋 | ESA WorldCover 10 m 2021（`N24E120` 那張 GeoTIFF；**CC BY 4.0，要標示**） | built／tree／crop／grass／bare／water |
| 岸線、港池、防波堤 | OpenStreetMap 圖磚 z15 的水域顏色（**ODbL，要標示**） | 港區細網格的陸海判斷 |

- 中心＝淡水河口（25.178N, 121.410E）；`world_of_ll(lat, lon)`：east、−north 乘 `SCALE_H`。
- 常數：`GRID = 72`（m）、`TILE = 200` 格（14.4 km）、`NT = 9`（9×9 塊，有陸地的 50 塊）、範圍 ±64.8 km、外圈 5 km 淡出；`SCALE_H = SCALE_V = 2`（**垂直也放大 2 倍是【提案】**，導演只說了比例 200%）。
- 港區細網格：`FINE = 18` m、`FINE_MARGIN = 400`、`OSM_BOX = (27428, 14012, 27439, 14019)`（z15 圖磚範圍，已往西擴大涵蓋整個台北港）；最後一次產生是 1465×973 格。
  - 陸地比例做反鋸齒（不會有階梯狀海岸）；DEM 高於 6 m 的一律保留為陸地；細網格的值寫回粗網格。
  - 橋的路面顏色被 OSM 當成陸地：在框 `1360+512..1560+512, 360+256..690+256` 內移除。
  - `PORT_X_MAX = -3000`：只有這條線以西算港區低地（否則河岸濕地被當成碼頭）。
  - 高度常數：`LOWLAND_H = 1.8`、`PORT_LAND_H = 1.5`、`BEACH_H = 1.2`、`HARBOR_DEPTH = -16`、`RIVER_DEPTH = -6`。
- 河道：WorldCover 水域 > 0.5 且高度 < 60 m 的地方往下挖。
- 輸出：`assets/terrain/lazy/islands_d03.bin`、`d03_fine.bin`、`d03_cover.bin`（每格 2 位元組：[built4|tree4][crop4|grass4]）、`src/world/islandData_d03.ts`（`D03_META`、`ISLAND_HM_D03`）；中間檔 `.tmp/d03_height.npy`、`d03_fine.npy`、`d03_wc.npy`。
- 原始下載快取在 `.tmp/terrarium`、`.tmp/worldcover`、`.tmp/osm`（已放進原始碼 zip）。重新產生：`python3 tools/build_map_d03.py`，然後 `npm run build`。
- **高程資料是舊的**：台北港的填海區可能不在 DEM 裡，所以港區靠 OSM 水域顏色決定陸海。

### 14-3 地表材質（`tools/build_d03_textures.py`、WorldView 的 D03 著色器）

- 12 層 ambientCG（CC0）材質，512 一格，打包成 `assets/terrain/d03/albedo.jpg`、`normal.jpg`，載入成 DataArrayTexture（`d03LayerTextures()`，mipmap＋anisotropy 16）。

| 層 | 名稱 | 來源 |
|---|---|---|
| 0 | grass | Grass004 |
| 1 | field | Ground037 |
| 2 | forest | Ground068 |
| 3 | mossrock | Rock063 |
| 4 | cliff | Rock051 |
| 5 | sand | Ground080 |
| 6 | mud | Ground109 |
| 7 | asphalt | Asphalt031 |
| 8 | concrete | Concrete034 |
| 9 | paddy | Grass005 |
| 10 | tilled | Ground106 |
| 11 | gravel | Gravel043 |

- `d03Layers.ts`（產生的）：`D03_LAYER_NAMES`、`D03_LAYER_SRC`、`D03_LAYER_MEAN`（線性平均色）、`D03_LAYER_SIZE`。
- 權重：WorldView 依地表資料、高度、坡度算每個頂點的 12 層權重（港區：|h−1.5| < 0.04；沙：h < 3）。頂點色＝各層平均色的加權（轉 sRGB；港區 ×0.78、其他 ×1.12【提案】）。**沙層的頂點色改用 `D03_SAND_TINT`（灰褐 0.3／0.27／0.21）**，淡水河口的沙是灰褐色【提案】。
- 著色器（`mat.defines = { D03_MAT: 1 }`；uniform `uD3`、`tD3A`、`tD3N`、`uD3Mean[12]`）：
  - 每層取樣「貼圖 ÷ 平均色」乘上頂點色，所以遠看是頂點色、近看是真實材質。
  - `texNTA`：抗重複取樣（兩組偏移混合，`textureGrad` 保持 mip 正確）；500～2600 m 之間由近處取樣淡成遠處取樣；90～480 m 內加一層 7 m 的微細節。
  - 岩石層在陡坡用側向投影。
  - **道路網**：216 m 一格、24 m 寬、車道虛線，依 fwidth 淡出。
  - **水田**：42×26 m 的田塊，田埂、不同生長階段（灌水、秧苗、成熟），依 fwidth 淡出。
  - **樹冠（林地，45.25）**：約 9 m 一株的圓頂樹冠（Voronoi），每株色調不同、縫隙偏暗、法線外傾受光；小到約 0.25～0.6 格／像素時淡成平均樹冠色（`avgC` 與遠處 `d3for` 一致）。
  - 浪花沖刷在 D03 限縮（`washH = 0.3 + 1.2*run…`，混凝土上沒有）。
  - D03 時舊地圖的色調修正（森林、乾地、雪、岩石）關掉。

### 14-4 建築（`src/render/Buildings.ts`）

- 常數：`PLOT = 24` m、`BLOCK = 216` m（和道路網對齊）、`CHUNK = 2016` m、`R_FAR = 7000` m、`R_LOW = 4500` m、`DOWNTOWN` 在 (31130, 32060)（台北 101）。
- `plotBuilding(i, j)`：每 9 格是街道（`i%9 == 0` 或 `j%9 == 0`），4 是巷子；方向 0／90° 加小抖動；樓層 2～5，密集區 6～14，市中心加成；台北 101 附近與港區低地排除。密度由 WorldCover built 決定。
- `cachedPlot`、`buildingTop(x, z)`（碰撞用；含 `PORT_TOP.fn`），`TERRAIN_EXTRA.fn = buildingTop`。
- `CityBuildings`：每塊兩個 InstancedMesh（box）：高於 12 m 的 `tall` 與其他的 `low`；每格最多建一塊、離開範圍就移除。`low` 只在 `R_LOW` 4.5 km 內顯示，`tall` 到 `R_FAR` 7 km；`R_FAR` 邊緣用抖動淡出（不會一圈突然冒出來）。
- 著色器：
  - 牆面窗格 3.6×3.3 m、一樓店面、女兒牆；fwidth 淡出成平均色（防摩爾紋）；玻璃色 `vec3(0.2,0.23,0.26)` 混 0.6；夜裡亮燈的窗戶（`uNight`）。
  - **45.25**：16 種外牆色（白／米色磁磚、灰色洗石子、淺褐、磚紅、粉色、舊公寓暗灰）；樓板線、牆腳髒污、雨水污痕（都依 fwidth 淡出）；背光牆的天光只取 35% 色偏再 ×3.2（原本整片發藍）。
  - 屋頂：水泥灰 `vec3(0.4,0.39,0.37)`【提案】；約三成有頂樓加蓋鐵皮屋（藍、綠、鏽紅），浪板條紋依 fwidth 淡出。
- **還不夠寫實**：全部是長方體，沒有陽台、冷氣、水塔、招牌、斜屋頂、騎樓；顏色 16 種隨機。19 章有改進方向。

### 14-5 港口與地標（`src/render/Port03.ts`）

- 起重機：最多 70 座，間距 ≥150 m，放在和碼頭軸線（−15°／−27°）平行的岸邊。
- 貨櫃堆：約 7.5 萬個（著色器畫每個貨櫃的顏色與接縫）、倉庫（約 1,356）、油槽（約 308）。
- 淡江大橋：(1928, −499) → (1150, 2181)，橋面高 30 m、寬 34 m，主塔 211 m 在 t = 0.42。
- 燈塔：(2014, 192)，吸附到最近的陸地。
- 台北 101：(31130, 32060)，用截頭錐體疊成。
- 碰撞：`obstacleTop` 網格＋box＋橋，註冊到 `PORT_TOP.fn`；`LAND = 4.2`。
- 船艦與防空：`game/D03.ts`（3 艘靠港、2 艘巡邏、防空站）；靠港的船沒有尾流與浪花（`GroundView`，45.25 修 NaN）。出擊高度 1200 m、出生點 x −25000【提案】。

### 14-6 樹（`src/render/TreeField.ts`）

- **替身貼圖（impostor）**：每種樹從 8 個方位 × 3 個仰角（0°、35°、70°）拍顏色、法線、透明度，每格 192 px。畫面上是一片面向鏡頭的四邊形，依鏡頭在樹的哪個方位、仰角從最近的 4 張混合，用烘焙的法線受光（依每棵的朝向旋轉）。
- **7 個樹種**（`treeImpostorData.ts` 是產生的，順序就是貼圖層）：

| 索引 | 名稱 | 來源 | 用途 |
|---|---|---|---|
| 0 | island_tree_01 | Poly Haven（CC0） | 低海拔闊葉林 |
| 1 | island_tree_02 | Poly Haven | 闊葉林、行道樹 |
| 2 | tree_small_02 | Poly Haven | 中海拔小喬木 |
| 3 | jacaranda_tree | Poly Haven | 樹冠展開的行道樹、開闊地 |
| 4 | betel_palm（檳榔） | 烘焙頁程序產生（自製） | 農地邊 8～420 m |
| 5 | bamboo（竹叢） | 烘焙頁程序產生（自製） | 竹林、農地邊 |
| 6 | fir_tree_01 | Poly Haven（**一張卡片裡是 3 棵樹**） | 650 m 以上的針葉造林 |

- 分布（【提案】）：鏡頭附近 `R_TREE = 3500` m 內，以 `CHUNK = 1008` m 一塊動態建立；`SPACING = 11` m 一個候選點，依地表資料決定機率（tree × 0.92 ＋ crop × 0.025 ＋ grass × 0.05 ＋ built × 0.035）。林地每 160 m 一片決定樹種：低於 380 m 有 12% 是竹林、高於 650 m 有 38% 是針葉造林，其餘闊葉；市區行道樹；農地草地邊檳榔約 38%、竹叢、大樹。高度：檳榔 11～16 m、竹 8～14 m、針葉 15～23 m、其他 9～18 m。色調：每棵深淺不同，每 90 m 一片整體色差（黃綠／藍綠／一般）。
- 著色器重點：四邊形在實例的局部空間算（`transformed = (tW - tPos)/tS`，之後照一般實例化流程投影，所以雲影、霧、地球曲率都正常）；貼圖 v 座標：第 0 列在最上面（仰角 0、樹頂朝上），`uv.y = (ei + 1 - vTuv.y) / nEl`；透明度門檻隨 mip 層放寬（遠處葉子不會越來越稀）。
- 繪製規則：樹群加進 `depthSkip`（透明裁切卡片），**不放進 `mirrorHide`**。
- **烘焙流程**（沙盒，原始碼 zip 的 `extra/`）：
  1. `trees/dl.py`、`dl2.py`：從 Poly Haven API 下載 1k glTF（要 User-Agent）。
  2. `bake/index.html`（three.js 頁面，`bake('models/名稱/名稱_1k.gltf')` 或 `bake('proc:betel_palm' | 'proc:bamboo')`）：正交鏡頭，顏色（無光照反照率＋alpha）與法線（世界座標）各一張 384 px 一格的圖。用 `python3 -m http.server 8010` 在 bake 資料夾開。
  3. `bake/bake.py 名稱…`：Playwright 開頁面烘焙，輸出 `out_名稱_col.png`／`_nor.png`，並更新 `meta_all.json`（H 高度、R 半徑、half 每格半寬）。
  4. `bake/pack.py`：依 `ORDER` 縮成 192 px、依透明度加權、覆蓋率 ×1.7、顏色往透明區延伸（mip 不發黑），輸出 `assets/trees/*` 與 `src/render/treeImpostorData.ts`。
  - 試過但沒用：island_tree_03（底下黏著一塊石頭）、searsia_lucida（太矮）；pine_tree_01 已下載（958 MB、1700 萬面）還沒烘焙。
- 遠處（3.5 km 外，或樹在畫面上太小）由地形著色器的樹冠接手（14-3）。

### 14-7 LOD 與防閃爍、摩爾紋（45.25 的做法）

| 對象 | LOD | 防閃爍／摩爾紋 |
|---|---|---|
| 樹 | 1.6 km 內全密度；1.6 km 外的塊只種 45% 的樹，留下的放大 1.18 倍（覆蓋率不掉）；鏡頭靠近或離開時那一塊重建（400 m 緩衝，不會在邊界來回重建；每格最多重建一塊）【提案】 | 樹在畫面上小於約 5 px 時依每棵的亂數一棵一棵退場，2 px 時全部消失（在頂點著色器把四邊形移走），交給地表樹冠色；透明度門檻隨 mip 放寬 |
| 地表樹冠 | 9 m 圓頂 → 平均色 | fwidth 淡出 |
| 建築 | 12 m 以下的矮樓只畫到 `R_LOW` 4.5 km，高樓畫到 `R_FAR` 7 km，邊緣抖動淡出；更遠沒有建築（只剩地表顏色與道路網）| 窗格、樓板線、雨痕、鐵皮浪板依 fwidth 淡成平均色 |
| 道路、水田 | — | fwidth 淡出 |
| 地表材質 | 近處／遠處兩組取樣，500～2600 m 混合；微細節 90～480 m | mipmap＋anisotropy 16＋textureGrad；抗重複取樣 |
| 地形網格 | patch 系統（分塊＋港區細網格） | — |

- `TREE_PIX`（TreeField 匯出）＝ WorldView 的 `TREE_PX`（每公尺在距離 1 m 處佔幾個像素＝投影矩陣 [5] × 畫面高度 ÷ 2），每幀更新。
- **還沒在實機確認**：閃爍是否真的消除、樹退場時是否看得出一棵棵消失、遠處樹冠和近處樹的亮度是否銜接（沙盒截圖顯示遠處林地仍偏暗，已再調亮一次但沒重新截圖）。

---

### 14-8 第 45.26 版：真實地理資料、海岸、淡江大橋、遠景、防閃爍

導演的要求：地面貼圖依真實地理資料；海岸、河岸不要鋸齒（碰撞可低解析、成像要高精緻）；貨櫃、地貌、樹閃爍；某些角度破面、穿透；淡江大橋與周邊高架道路要精緻；台北港地面的斜向 X 圖案要拿掉、依真實台北港做地面與建築；只把淡水、八里、林口、關渡一帶做精緻，其餘地區不放建築、無限延伸。導演選了「建築外形放大 2 倍、高度真實」。

**新的資料管線**（依序執行，然後 `npm run build`；原始下載在 `.tmp/geo/`、`.tmp/far/`，`s2.npy` 437 MB 不放進 zip，用 `.tmp/geo/fetch_s2.py` 重抓）：

| 腳本 | 輸出 | 內容 |
|---|---|---|
| `tools/build_map_d03.py` | 同前 | `EDGE_FADE = 0`：地圖邊緣不再壓到海底（改接遠景） |
| `tools/build_d03_geo.py` | `d03/coast_sdf.png`（6480²，20 m／格，128＋距離 m，陸地正）、`d03/sat.jpg`（4096²，Sentinel-2 反射率 ×2.5 的 sRGB）、`lazy/d03_coast.bin` | 海岸距離場、衛星底色、成像用的海岸格點高度修正與岸壁折線 |
| `tools/build_d03_struct.py` | `lazy/d03_struct.bin`、`src/world/d03Bridge.ts` | Overture Maps 的建築（50,290 棟，外形 ×2、高度真實）與高架道路、橋梁（480 條，橋面高度依 level／is_bridge 推算） |
| `tools/build_d03_far.py` | `lazy/d03_far.bin`（676²，576 m／格）、`d03/far_sat.jpg`（2048²）、`d03/far_sdf.png`（1024²，48 m／單位） | 地圖外 ±194.4 km 的遠景地形 |

**執行期**：
- `src/render/d03Tex.ts`：衛星底色與距離場的貼圖、`d3Sdf()`／`d3Sat()` GLSL、遠景貼圖。`src/world/d03Geo.ts`：讀 coast／struct／far 三個 bin。`src/render/d03Ground.ts`：記錄「畫出來的」地面高度（`d03GroundY`），樹、岸壁、建築底部用它，不再用資料高度（以前樹浮空或埋進地裡、閃爍）。
- 地形（WorldView）：D03 的底色改用衛星圖（`color_fragment` 乘 `d3Base`），材質層只提供相對細節；假的道路網格（斜向虛線＝台北港的 X 圖案來源）在衛星圖讀好後關掉；碼頭貨櫃場的白色格線依真實方位（−15°／−27°）。
- **海岸**：網格在海岸外 1.5 格內抬到 `RIM = 2.2` m【提案】，片段著色器依距離場 `discard`，岸線平順（不受 72／18 m 網格限制）；碰撞仍用原本的低解析高度。岸線上加岸壁（`buildCoastWalls`，地面到水下 4 m），低角度不再看穿。浪花、淺水環在陸地那側 discard、離岸距離改用距離場。
- **破面**：D03 關掉依距離抬高海岸頂點（最多 12 m，會讓岸線隨鏡頭移動而閃）；細網格與粗網格交界的 T 形接縫：細網格邊上的奇數頂點取相鄰兩點的平均。
- **建築**（`Buildings.ts` 重寫）：真實外形擠出牆面＋三角化屋頂；種類 0 一般、1 高樓（>22 m）、2 廠房倉庫、3 油槽筒倉。窗、樓板、髒污、鐵皮紋都用 fwidth 淡出；`R_FAR 9000`、`R_LOW 5000`、遠處抖動淡出。高度沒有資料時的推算是【提案】。原本程序產生的假建築、Port03 的程序棚廠與油槽關掉（真實資料已有）。
- **高架道路與淡江大橋**（`src/render/Viaducts.ts`）：橋面＋箱梁＋護欄＋每 70 m 一座橋墩；道路標線用盒狀濾波的解析反鋸齒（`vCov`、`vDash`）；淡江大橋主橋 44 m 寬（中央分隔、公車道、車道、機車道、人行／自行車道）、單塔不對稱斜張、塔高 211 m、主側 30 對＋背側 22 對索；索在頂點著色器撐到至少 1.2 像素寬（不會斷斷續續閃）。`top(x,z)` 提供碰撞（橋面、塔、索面）。主塔造型、橋面高度、各層高架高度都是【提案】。
- **遠景**（`buildFarRing`）：±64.8～±194.4 km，衛星底色、距離場裁出海岸；和本體重疊的一圈壓低 25 m；陸地最低 6 m（遠處深度精度不夠，避免和海面搶深度）【提案】。不參與碰撞。
- **防閃爍、摩爾紋**：貨櫃頂面的層數改用堆高（不再 `floor(y/2.6)` 精度跳動），貨櫃小於 4 像素時顏色淡成平均色；樹依畫出的地面放置、看板往鏡頭偏移 `0.35×半寬`【提案】；海面紋理異向過濾 4→16、地面細節紋理 2→8；起重機鋼索 0.6→0.9 m。

**分幀建立（`src/render/buildBudget.ts`，45.26 後段加入）**：建築、樹、高架橋的區塊建立原本是「鏡頭移動時每幀最多建一整塊」。每幀 CPU 計時量到一塊高架橋 66 ms、樹 20 ms、建築 12 ms，飛行中就是卡頓。現在三者的 `build` 都是產生器（generator），`update()` 每幀只跑 `BUILD_MS`（city 0.8、trees 1.0、via 0.6 ms【提案】；樹落後超過 6 塊時 ×2.2）；建到一半的塊先登記在 `chunks`（不會重複挑中），樹換細緻度時舊的留到新的建好才換掉。出擊時（`WorldView.setWeather` 設 `d3Sync`）鏡頭附近的建築（到 `R_FAR`）、高架橋（到 `R_VIS`）、樹（`TreeField.syncNext`）一次建完。高架橋一塊的頂點超過約 2 萬就先做成一個網格（一塊可以有好幾個網格）。區塊網格 `matrixAutoUpdate = false`。

**斜張索**：遠處比一個像素細的索在頂點著色器撐到 1.2 像素，再依「真實寬度 ÷ 1.2」用螢幕網點 `discard`（`vCab`），之後的 FXAA 抹勻，遠看是半透明的索面（之前 52 條索連成一片實心灰帆）；白天一部分改自發光，不再因為圓柱受光面、背光面在像素間跳動而整片變暗。

**測試頁與 AutoLook 的擴充**：
- 檔名 `_t` 開頭的 html（例如 `_t4526.html`，就是 `dist/index.html` 改名）讀 `_autolook_test.json`，正式的 `index.html` 仍讀 `_autolook.json`。測新版不必動正式那一份，導演原本的遊戲分頁也不會被拉去跑測試。
- 步驟新欄位：`path`（世界座標的折線）＋`speed`（m/s，依實際時間前進，鏡頭看向前方略低處）用來量飛行中的卡頓；`uncap`（解除 60 FPS 上限）；`msaa`（設定體積雲合成器的多重取樣數，量反鋸齒的成本）。效能步驟的結果多了「超過 20 ms／34 ms 的幀數」。
- **不要用 Claude 桌面版的內建瀏覽器窗格量效能或長時間跑遊戲**：窗格收起時 `requestAnimationFrame` 約 0.5 次／秒；45.26 這次硬用腳本驅動迴圈，結果 WebGL 環境兩度遺失、窗格的 WebGL 被停用（要重開 Claude 桌面版），量到的數字也不可信。實機數字只在導演的前景 Chrome 量（AutoLook＋電腦操作截圖，或 Claude in Chrome 擴充功能）。
- 電腦操作截圖時，沒授權的視窗（Firefox、PotPlayer、命令提示字元等）會被暫時隱藏；Chrome 在副螢幕 ASUS MB166C（要先 `computer_switch_display`）。

**已知限制**：Sentinel-2 是 10 m 解析度（近看偏糊，靠材質層補細節）；Google 地圖影像授權不允許使用，若要更清楚可考慮國土測繪中心的正射影像（政府資料開放授權）。淡北道路等施工中的路段，資料裡若有就會出現。
**沒有在導演的顯示卡上測過**；沙盒軟體算圖的量測：第三關新加的東西約占每幀 15～20%。

### 14-9 第 45.27 版：實機驗證、反鋸齒、貨櫃合併、關渡大橋、情人橋

**實機測試方法（45.27 起）**：導演裝了 Claude in Chrome 擴充功能。開發者在自己的分頁（不碰導演的分頁）開 `http://localhost:8000/_t4527.html`，讀 `_autolook_test.json`；載入完成後用 JavaScript 覆寫 `camCtl.update` 固定鏡頭（`window.__ov = {p, t}`），隱藏 AUTOLOOK 框再截圖。GPU 時間用 `__game.gpuCapture.live / takeLive()`。閃爍量測：包住 `__game.loop`，在有畫的那一幀 `readPixels` 一塊區域，鏡頭每幀緩慢平移，算亮度的二階時間差（平滑移動是 0，跳動才大），海面的 `time` 先凍結。**電腦操作（computer use）的截圖會鎖住導演的螢幕，不要用。**

**全畫面反鋸齒（`src/render/TemporalAA.ts`，取代 FXAA）**：照 AMD FSR 2 原理的時間性反鋸齒＋FSR 1 的 RCAS 銳化（MIT）。瀏覽器不能呼叫 FSR 2 本體與 DLSS。
- 不透明場景畫的時候投影偏移次像素（Halton 2,3，16 幀一輪；`jitterOn/jitterOff` 包在 RenderPass 外面，雲、大氣、深度補畫都用沒偏移的投影）。
- 解析：這一幀的顏色在偏移前的像素中心用 Catmull-Rom 重新取樣；3×3 最近深度對回上一幀（鏡頭的移動）；會動的物體每幀比對世界矩陣，有動的畫一張移動量（`captureMotion`，自訂著色器的網格（海面、天空、地形）與 `frustumCulled = false` 的不算）；歷史用 Catmull-Rom 取樣、YCoCg 方盒裁切（靜止 ±2.5σ、每幀移動 3 像素以上 ±1σ）；幾乎靜止的像素只差一點點時相信歷史；亮度加權混合。
- 【提案】新的一幀佔 6%（靜止）～25%（每幀 24 像素以上）；RCAS 0.5 stops；靜止判斷 0.15～1 像素、差距 0.06～0.25。
- 機體、近處的飛機（4 km 內的 overlays）、半透明特效不經過它（在雲之後直接畫，用瀏覽器的 MSAA）。
- 設定頁「反鋸齒」可切回 FXAA，「銳化」強／中／弱／關（`settings.aa`、`settings.aaSharp`）。
- 實測（導演的 RTX 4080 Laptop，1528×784）：GPU 0.12 ms＋移動量 0.02 ms（FXAA 是 0.12 ms）。鏡頭移動時的亮度跳動（二階差的 99.9 百分位）：吊車遠景 FXAA 90 → 27、淡江大橋橋面遠景 60 → 15；靜止時 10 以下。

**貨櫃（`Port03.ts` 的 `containerYard`）**：使用者指定「多個貨櫃做成一個堆疊模型、合併貼圖、貼圖不用太高解析度」。同一個 40 呎格位、垂直港區主軸的 14 排做成一個階梯狀實心模型（同高的相鄰排合併成一個頂面與兩個端面，高度不同處才有側面），1.5 km 一塊共 24 個網格、有索引。一張 256 px 合併貼圖（`containerAtlas`：側面兩種、頂面、門兩種；R 塗裝明暗、G 塗裝遮罩、B 非塗裝亮度），顏色在著色器裡依（列、排、層）從 10 色色票挑，小於 4 像素淡成平均色。實測：71,265 格位 → 5,910 列、247,753 個貨櫃；三角形 85.5 萬 → 29.9 萬；港區中景 GPU 不透明場景 4.6 → 3.6 ms、倒影 2.1 → 1.3 ms。高度分布【提案】：每列基準 3～5 層，68% 基準、20% 少一層、12% 隨機、3.5% 空格。

**關渡大橋（`Viaducts.ts` 的 `buildGuandu`）**：`tools/build_d03_struct.py` 把 OpenStreetMap「關渡大橋」400 m 以上那一段標成 main = 3、寬 38（19 m × 2）、橋面目標高 30【提案】，不放一般橋墩。拱：五孔照 44:143:165:143:44 分配到資料的橋長（約 1,070 m）；中間三孔完整拋物線拱，兩端是從橋墩升到橋端橋面的半拱；拱肋 3 × 5 紅色箱型斷面（`P_ARCH`）；拱在橋面上方用吊桿（每 12 m）、下方用立柱；拱比橋面高 14 以上的地方加頂部橫撐；四座水中橋墩。【提案】拱頂離水中孔 88、邊孔 76，起拱 6。碰撞：拱肋取樣點周圍 26 m 的頂部高度。

**淡江大橋**：使用者指定斜張索數量減半（每側 22 → 11 條）、粗細 300%（半徑 0.3 → 0.9 m）。

**情人橋與漁人碼頭小燈塔（`Port03.ts` 的 `loversBridge`、`wharfLight`）**：使用者說不用太擬真。位置照 OpenStreetMap 的情人橋橋面（約 155 m）與漁人碼頭外側防波堤西端。【提案】橋寬 10、中間拱起 14、桅杆高 60、往北傾斜 20°、8 條索；燈塔高約 20（白塔紅頂）。

**海岸**：
- 淺水層（島嶼周圍「把海面調亮」那一層）在第三關改用逐像素的海岸距離場（118 m 內，`(1−t)²` 淡出【提案】）。原本用地形格點的距離在三角形內插，沿岸出現一階一階的斜方塊（使用者截圖）。實機確認八里沙嘴平順。
- 向量岸線（Overture base：land、water、防波堤、碼頭）算出精確距離場；硬岸（防波堤、碼頭）旁浪花關掉；港區鋪面、標線（不再土黃色）；岸壁改成灰色斜護岸（坡度 K = 1.1、天光補光 1.6【提案】）；岸邊頂點高度平滑（新的 `d03_coast` bin）。

**港區**：建築棚廠色票去掉黃綠、卡其色（`SHEDS`）【提案】；港區地面反射率：碼頭邊 0.225、堆場 0.13、後線 0.2【提案】。

**還沒做／已知**：河口外側的白色浪花斑（海面著色器的泡沫）、水面上幾塊方形較亮的區域、鏡頭瞬間移動後幾秒掉幀（第一次進入區域時建立網格與編譯著色器）、起重機模型粗糙。

### 14-10 第 45.28 版：LOD 淡出、遠景藍霧、外牆／屋頂貼圖、道路、地標

導演這一輪的指示與做法（數值標【提案】的是開發者定的）：

- **LOD 與可視距離的淡出**（導演：太粗糙、沒有氛圍）：新檔 `src/render/lodFade.ts`。建築、樹的淡出改成時間交錯的 Interleaved Gradient Noise 抖動（`LOD_T` = TAA 抖動序號），在 TAA 下累積成平滑的半透明，不是一格一格消失。水面倒影那一次畫固定門檻 0.5（`LOD_T = -1`），不跟著 TAA 抖動（橋下水面閃爍的修正）。
  【提案】建築：一般 8 km、高樓 14 km，淡出寬 2 km；樹 7 km，LOD2 在 3.6 km 外保留 18%、放大 1.5 倍。
- **河口方塊狀浪花**：浪花改用海岸距離場的 B 通道（水面距離），不再用粗網格頂點的距離（`tools/build_d03_geo.py`、WorldView 的浪花）。
- **林口、關渡、八里的道路**：新工具 `tools/build_d03_roads.py`，用 Overture 道路（OSM 衍生，ODbL）產生 8 m 格的有號距離場 `assets/terrain/d03/roads.png`（R8），地形著色器用 fwidth 反鋸齒畫路面與路緣；樹不種在路上（`roadSdfAt`）。
  【提案】路寬：快速道路／省道 22、主要道路 20、次要 16、三級 13、一般 10、巷弄 8、服務道路 7、人行徒步區 7（遊戲公尺，× 2 後的外形）；瀝青反射率 0.07、路緣 1.2 m。
- **遠景薄霧**（導演給的淡江大橋空拍照為參考，藍色、不要變白，最後再降一半）：`VolumetricSky.ts` 的 `DIST_HAZE`。在大氣透視之後疊一層：顏色 = 同方位地平線上方 2 度的天空色（白天藍、黃昏橙）加飽和度，亮度往天空亮度抬一部分；濃度依視線的光學厚度。天空像素不受影響。執行期可調 `globalThis.__distHaze`。
  【提案】`k 11.4, max 0.375, sat 1.9, lift 0.45`：2 km 約 9%、5 km 約 18%、10 km 約 27%、最多 37.5%。成本：大氣合成 0.59 ms（RTX 4080 Laptop）。
- **建築外牆貼圖**（導演：一般建築是「大大小小不同形狀的火柴盒 + 幾種貼圖共用」，只有地標做精緻）：新工具 `tools/build_facades.py` 程序生成（無照片）16 種外牆（`facades.png` RGB + `facades_mask.png` 0 牆／128 固定／255 玻璃，分開存是因為瀏覽器解碼 PNG 會預乘 alpha）與 8 種屋頂水泥（`roofs.png`）。`Buildings.ts` 以 `DataArrayTexture`＋mipmap＋異向過濾 8、`textureGrad`（微分在分支外先算）取樣。玻璃反射已依導演指示移除。
  【提案】外牆每格 32 × 26.4 m（導演要求放大 4 倍）、一樓店面層 13.2 m（6 成建築有）；屋頂每 24 m 一格、亮度 × 1.15，依最長邊轉向。背光面天光倍率 `CITY_SHADE = 4.75`（導演：+35% 後再 −20%），偏色收斂 0.22。
- **淡江大橋主塔白色**：`Viaducts.ts` 主塔反射率 0.68【提案】，主塔、鋼箱梁、橋墩的背光面套用同一個 `CITY_SHADE`。
- **淡江大橋淡水端的螺旋引道與管理中心**（導演照片）：`Viaducts.buildSpiral()`。管理中心 = OSM 圓形建築（圓心 (2040, −325)，半徑 41.6 = 真實 20.8 m × 2），`Buildings.ts` 的 `LANDMARK_SKIP` 讓一般建築不畫它（碰撞照舊）。三層：一樓石材橫窗、二樓露台與玻璃帶、三樓偏西北的小圓筒、屋頂太陽能板。引道：從主橋淡水端人行道邊緣（橋面 14 m）貼著汽車引橋（struct 第 234 條）內側上台地，三次曲線切線對齊切進螺旋（半徑 56），繞 310 度降到地面；全線 Chaikin 磨平（導演：照 OSM 折線走會歪歪扭扭）。外圈汽車匝道落地的半圈加白色矮牆。
  【提案】引道寬 8、離地至少 3.5 m、螺旋起點離地 6 m、圓柱每 20 m；樓高 4.2／4.5／4.0 m；矮牆在路中心兩側 11.5、高 1.1。
- **漁人碼頭**：新工具 `tools/build_d03_landmarks.py` → `src/world/d03Landmarks.ts`（OSM 外形）。`Viaducts.buildWharf()`：
  - 防波堤商店街（導演：建築對，貼圖錯）：一層米色立柱＋深色店面，屋頂是木棧道（交通部觀光署：碼頭上 330 多公尺的木棧道）＋欄杆。高程資料在防波堤中段有十幾公尺的假山丘，WorldView 建地形網格時把防波堤 45 m 內壓到 ≤ 4 m（45～75 m 漸放）。【提案】一樓 4.5 m、防波堤頂取內部地形低 20 百分位並夾在 2.5～6 m。
  - 福容大飯店（導演照片）：白牆藍框窗、一樓藍色拱廊、上層兩次退縮、兩座深藍尖頂塔樓。【提案】10 層：裙樓 7.5 m、主體 30.6 m（內縮 6）、頂層 37.2 m（內縮 14），塔樓 16 × 16、+8.5 m、尖頂 +10 m（查不到實際樓層數）。
  - 碰撞：`Viaducts.top()` 加上這些外形的多邊形判斷。
- **不要有全白的建築**（導演）：一般建築以外的類別原本是平塗色——廠房 kind 2（2,063 棟）、儲槽 kind 3（92 座）、Port03 的港區倉庫與油槽（實例化網格）。外牆貼圖集加 3 層（第 16 浪板廠房、17 鋼板廠房、18 儲槽鋼板，`FAC_N = 19`），屋頂用水泥貼圖＋浪板條紋；Port03 用 `Buildings.texInstanced()`。依導演指示這項沒開遊戲截圖，只做讀回比對。
- **河口淺灘拿掉**（導演）：淡水河口兩塊快露出水面的淺灘（-4320, 5220）、（2520, 2952）在 WorldView 壓到 -10 m（地形頂點、岸線覆寫、水面用的高度圖三處一致），浪花圈和鋸齒邊消失。
- **爆炸位置**（導演：飛彈打中橋塔中段，爆炸卻在頂端）：`terrainHeight` 把建築、橋塔、斜張索當成一整根柱子，回傳頂端。改法：
  - `terrain.ts` 新增 `surfaceBelow(x, y, z)`：在頂端 4 m 內或更高才算「屋頂」，否則表面 = 地面。
  - `WeaponSystem`：飛彈撞地時，上一步在頂端以上（從上方穿過屋頂）才貼到頂端，否則留在實際位置（只保證不低於地面）。
  - `Effects.explosion`、`Effects.mpbm` 判斷地面爆炸、抬高動畫中心、塵土高度都改用 `surfaceBelow`。所有建築都適用。
  - 實測：測試頁在淡江大橋主塔 200 m、330 m 各放一個爆炸，兩團都在塔身中段（`docs/shots_4528/pylon_burst.jpg`）。實際發射飛彈撞擊沒有測。
- **高空破面看到水**（導演：低於水面也不能露出水）：台北盆地、關渡一帶有些格點高程在 0 附近，原本被當成水（-2 m）。`tools/build_map_d03.py` 改成：和海不相連（相連判斷不經過河道）、地表資料也不是水的低窪地，一律至少 1 m（2,702 格）。重跑 `build_map_d03.py`、`build_d03_geo.py`、`build_d03_struct.py`。實測：測試頁從松山機場東方 7,000 m 高往西看，機場兩旁不再有水斑（`docs/shots_4528/songshan_nohole.png`）。仍有 136 格緊鄰河道的低窪格點和河相連，沒有處理。
- **龍騰文化大樓、三重綜合運動場**（導演指定，附照片）：外形來自 OSM（`tools/build_d03_landmarks.py` → `D03_LMK.lungteng／park／trackOut／trackIn／trackFit／pitch／grass／plaza／stand`），畫在 `Viaducts.buildLungteng()`、`buildSanchong()`；原本的一般建築用 `skip` 拿掉（碰撞改用地標外形）。地標的外牆、屋頂、碰撞工具改成共用的 `Viaducts.kit()`。
  - 龍騰文化（五股區五工六路 30 號，地址來自公司登記）：轉角修圓 7 m，淡橘粉色外牆＋每 4.2 m 一條深色直條窗（`P_LT`）、一樓玻璃、西側圓柱樓梯間、屋頂機房。【提案】10 層 36 m＋女兒牆 2.5 m（真實高度）；樓梯間半徑 6、高出屋頂 5.5；機房 16 × 11 × 5。
  - 三重綜合運動場：灰色鋪面（公園外框，`P_PAVE`）、淺藍 PU 跑道（`P_TRACK`，分道線依內圈橢圓 `trackFit` 算距離，每 2.44 m 一條、8 道）、草地割草條紋（`P_TURF`）、西端 D 區藍色球場（`P_COURT`）、向日葵廣場、司令台（`P_STAND` 淡粉牆＋白色雨庇、四支柱）。`WorldView` 把公園外框 90 m 內的地形壓平到公園內最低的頂點；`TreeField` 不在跑道、司令台、廣場（外圍 4 m）種樹。【提案】鋪面離地 0.3、跑道 0.7、草地與球場 1.1；司令台一樓 3.5、雨庇底 8.5、厚 0.8。
  - 實測：測試頁截圖（`docs/shots_4528/sanchong_park.jpg`、`lungteng.jpg`），主控台沒有錯誤；夜間、一般雲模式、這兩處的效能沒有測。
- **實測（導演電腦，Chrome，開發者分頁 `_t4528.html`）**：截圖存在 `docs/shots_4528/`（林口外牆、16 種外牆、藍霧、霧減半、白色主塔、螺旋引道、福容、防波堤）。淡江大橋淡水端角度 GPU：不透明場景 3.2 ms、大氣合成 0.59 ms、雲光線步進 9.0 ms，約 53 FPS（雲的成本在這版之前就有）。橋下角度連拍三張比對：橋下那一條平均差 1.5／255、99 百分位 9／255。主控台沒有著色器錯誤。
- **沒測到**：一般（非體積）雲模式、D01／D02 的回歸、關渡與八里的近距截圖、正式飛行時的整段效能。
- **發現但未處理**：載入過程中改鏡頭（測試用）時出現過一次 three.js `compileAsync` 的 `isReady` 例外，畫面全黑（重新載入、等載完再改就沒有）；正常遊玩是否會發生不明【未證實】。

### 14-11 第 45.29 版：第三關任務「淡水河口保衛戰」（DEFENSE OF THE ESTUARY）

規格：導演的《Azure_Requiem_Tamsui_Estuary_Defense.md》。任務選單的第三關分成兩項：`D03M`＝任務版（`roster.settings.mission = 'D03'` 加 `d03Mission = true`，`missionKey()` 回傳 `'D03M'`），`D03`＝原本的地圖預覽。任務版晴朗 17:00、時鐘照實際時間走【提案】。

- **檔案**：`src/game/D03Mission.ts`（關卡導演 `HasturDirector`，`sim.m3`）、`src/game/m3Geo.ts`（隧道中心線讀 `d03Tunnels` 南管、會議中心座標與量體 `M3_CENTER_BOXES`）、`src/render/ConferenceView.ts`（會議中心模型）、`test/m3flow-test.ts`（Node 全程模擬）。
- **流程**（`missionPhase`）：contact → ys1（第一次 Yellow Sigh 固定 45 秒，目標＝玩家）→ chase → tunnel（觀音山隧道南管）→ ambush（出口側面伏擊）→ city（保護會議中心）→ down → end。`abilityStage` 另外算：Hastur 每損傷 10% 開一段，九種能力依序是 HUD 干擾、假雷達、儀表造假、雷射、聽覺、視覺、全盲、Mach 6 脈衝、假語音。
- **Hastur**：飛行不走物理（和 RAVEN 1 一樣由導演在 `afterFlight` 設位置），`noTerrain` 不做地形碰撞（要穿隧道），自己看前方 4 秒避地形；一般飛行高度上限離地 2,200 m【提案】。模型暫用 UAV 放大 2.1 倍【暫代】。城市防衛前最多只能打掉 30%（`preCityCap`）。
- **Yellow Sigh**：把河口防衛（`estuary`，第三關原有的防空與艦艇）或城市防衛（`city`，會議中心四周 6 座，放在屋頂上）暫時改成 `faction = 'enemy'`，加上 `ysTrueAlly`、`forceTarget`（`Ground.ts` 的 `updateGround` 只打指定目標）；被控制時偵測與飛彈射程 ×2（`ysReach`）【提案】。目標是會議中心時不看視線、不檢查彈道。每輪對會議中心的傷害上限 12%（`ysCenterCap`）【提案】。
- **會議中心**：新北國際會議中心（虛構，NTICC），取代三重聯合醫院，中心 (16230, 26105)，場景線已把半徑 150 m 內的建築清空、地面整平到 37 m。耐久 1,000、機砲傷害 ×0.15【提案】。玩家撞建築用 `m3.buildingTop()`（`Sim` 的地表碰撞取較高者）。`GroundView` 略過 `noModel` 的單位。
- **HUD**（`CombatHUD.drawM3`）：Yellow Sigh 倒數（右側頭像下方）、CENTER／HASTUR 兩條耐久＋疏散進度、任務標記、假雷達回波、感測器受損時雷達只剩雜訊、儀表造假（`m3Gauge`）、SENSORY ATTACK 警告後全盲、Yellow Sigh 發動的金色閃光。感測器受損時鎖定範圍 ×0.001（`Sim` 的 lockMul）。
- **畫面與聲音**（`main.m3Emp`）：HUD 干擾、感測器受損、隧道斷訊借用電磁干擾效果；聽覺干擾＝`Audio.setDampen()`（主音量後加低通＋壓低，台詞不受影響）；視覺干擾＝`PostFX.setGrade(k, r, g, b)` 偏黃；雷射走 `fx.setBeams`；Mach 6 脈衝 `fx.sonicBoom`。
- **台詞**：`M3-R001`～`M3-R116`（含 `M3-R045L`），新角色 `HS` Hastur、`DF` ESTUARY DEFENSE、`CT` CONFERENCE CENTER、`NS` NEWS（頭像是程式畫的徽章）。假語音用被冒充者的聲音（R041／R087 Vesper、R089 Spoiler、R091 King、R093 Center），劇情記錄 `m3.log` 另存真實來源。**語音工作室還沒加這四個新角色**（要加進 studio.html 的 DEFAULTS／DATA_PREFIX），新台詞目前沒有語音。
- **配樂【暫用曲】**：接觸、隧道＝10 BLACK BOX；Yellow Sigh＝3（06）；城市＝5（Cerberus）；80% 以上＝11（Anzu）。
- **測試**：Node 全程模擬多次都從起飛打到勝利（約 430～600 秒）；導演的 Chrome（`localhost:8000`，另開分頁載入測試版）實機：Yellow Sigh 首輪、城市防衛、會議中心受損冒煙、城市 Yellow Sigh 砲火命中會議中心，主控台沒有錯誤。截圖在專案檔案 `Azure_Requiem/m3_shots/`。
- **沒測到**：玩家實際手飛一整場（全程只用除錯跳段）、手機、一般雲模式、隧道裡的實機畫面、假語音與全盲的實機畫面。

---

## 15. 測試方法

### 15-1 Node 無畫面測試

```bash
npx esbuild test/d02auto-test.ts --bundle --platform=node \
  --loader:.glb=binary --loader:.bin=binary --loader:.mp3=base64 \
  --loader:.jpg=dataurl --loader:.png=dataurl --loader:.webp=dataurl \
  --outfile=/tmp/t.cjs && node /tmp/t.cjs
```

- 常見墊片：`globalThis.Image`、`globalThis.document.createElement`。
- 常用：`d02auto-test`（第二關 AI 代飛到勝利）、`p3seq-test`、`beamlock-test`、`cdtime-test`／`cdvoice-test`、`radarbeam-test`、`cdcancel-test`、`crashpath-test`、`crashfreeze-test`、`story-test`、`sim-test`、`d01*`、`map-test`…
- `Stingray.debugStage('search'|'reveal'|1|2|3|4|'end')` 可以直接跳階段。
- D03 的 lazy bin 在 Node 裡需要另外處理（測試大多不碰 D03）。

### 15-2 沙盒無頭瀏覽器（截圖驗證）

- Chrome：`/usr/bin/google-chrome`，參數 `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`。
- 伺服器：`/home/claude/serve`（port 8000，`assets` 是指向 `dist/assets` 的符號連結；`index.html` 也連到 dist；models 等也有連結）；`/home/claude/serve_old`（port 8001，舊版對照）。**沙盒重開後伺服器會死**：在 serve 資料夾裡 `nohup python3 -m http.server 8000 &` 重啟。
- `extra/shot3.py URL 輸出前綴 時間1,時間2,… 寬 高`：開頁面，到指定秒數截圖，每張印出 D03 診斷（樹數量、建築數量、港口數量）。主控台記錄存在 `前綴_log.txt`（grep「著色器」找編譯失敗）。
- `extra/probe_tree.py`、`probe2.py`：讀場景狀態（群組 visible、材質、`renderer.info.programs` 的 diagnostics）。
- 預設是一般立體雲（體積雲在 SwiftShader 約 0.3 FPS，`?clouds=force` 強制）。從開頁到出擊約 200 秒。
- 設定 `serve/_autolook.json`（15-3 的格式）決定出擊地圖與鏡頭。
- 鏡頭瞬間移動（AutoLook 換步驟）後的頭十幾秒，地形 patch、樹、建築還在重建，可能看到海面從地面底下露出來、樹很少；截圖要等該步驟 20 秒以上。

### 15-3 使用者電腦上的自動畫面測試（AutoLook）

詳細見專案《畫面測試_autolook.md》。重點：
1. 寫部署資料夾的 `_autolook.json`：`{"on": true, "run": "唯一編號", "map": "D01|D02|D03", "steps": [...]}`。
2. 導演電腦：檔案總管雙擊 `local_server.bat`，Chrome 開 http://localhost:8000（另開分頁）。電腦操作權限：Chrome 只能看、檔案總管只能點。
3. 只在 localhost 且 `on: true` 時執行；跑完每 3 秒檢查設定檔，`run` 改變就重新載入（也會讀到新的 index.html）。
4. 用電腦操作截圖（Chrome 在直立副螢幕 ASUS MB166C，放大區域約 [0,805,819,1456]）。
5. **測完改回 `on: false`**。
- 步驟欄位：`wx`、`hr`、`moon`、`pl`、`ground`、`secs`、`cam`（down／horizon／moon／deck／sun）、`at`／`to`（世界座標）、`radar`、`hud`、`csdbg`、`probe`、`shtemp`、`shpatch`、`boom`、`tracer`、`dive`、`frozen`、`perf`、`map`。
- Claude 桌面版的內建瀏覽器窗格收起來時頁面不繪製；窗格跑在 Intel 內顯，遊戲會自動降級。
- D03 的觀察點（世界座標，公尺）：觀音山森林 (1000,520,6800)→(2000,470,8000)；觀音山山頂 (2000,1300,8000)→(3200,1000,9200)；淡水市區 (4500,120,−1500)→(5500,20,−500)；八里海岸 (−2500,200,1500)→(−500,20,4000)；台北港 (−10500,450,1500)→(−6500,0,5200)；森林中高度 (−3000,900,3000)→(2500,300,8500)。**「農地 (−28000,110,19000)」其實落在市區**，要找真正的農地座標（用 `.tmp/d03_wc.npy` 的 crop 層找）。

### 15-4 效能紀錄

- `?perf=1`＋F9 匯出逐幀紀錄；`?autorun=D02&min=10` 自動出擊、AI 代飛、10 分鐘後下載。F10 下載卡頓紀錄。暫停選單的效能錄製。
- 實機效能數字一定要在**前景 Chrome** 量（背景分頁、收起的窗格會被限速）。

---

## 16. 效能與 GC 的歷史結論（詳見《GC最佳化_45.00.md》）

- **45.00**：`.bin` 輸出成 CommonJS 時 esbuild 用 `__toESM` 把 Uint8Array 每個索引包成 getter，常駐約 650 萬個閉包，heap 650 MB，GC 標記造成連續長幀。改成 ES 模組後選單 heap 667 → 21.7 MB。
- **45.01～45.03**：遲到編譯（機身雲霧、出擊時已在場的飛機、離屏輸出、之後的波次）→ premist、兩種輸出都編、背景 `compileAsync`；合成音效預先算。結果：戰鬥中沒有超過 100 ms 的長幀（RTX 4080 筆電、第二關 10 分鐘：57 FPS、P99.9 約 35 ms）。
- 還沒處理：讀取畫面內約 4.8 秒預熱繪製與 2.4 秒腳本；重播畫面每格 190～700 ms（畫布繪圖）。
- **D03 的效能完全沒有在實機量過**。

---

## 17. 已知陷阱（踩過的坑）

| 現象 | 原因與正確做法 |
|---|---|
| 一塊透明的「鬼影 ANZU」 | MSAA 解析被 scissor 限制；遮罩 RT 不要開 scissor |
| 遊戲中第一次出現某物卡一下 | 沒預熱；照第 9 章 |
| 預熱了還是遲到編譯 | 在暫時場景編譯、改了父節點、機身雲霧後套、離屏輸出沒編 |
| 迷彩上被特效開大洞 | 前景遮罩把大光暈特效算成不透明；門檻與排除清單 |
| 雲在 ANZU 背後邊緣馬賽克 | ANZU 改 CRISP 圖層 |
| 半透明物件變方形、被雲吃掉 | 沒進 FX_LAYER（Sprite 曾被漏掉） |
| 定期卡頓（GC） | `.bin` 的 CommonJS 包裝；customProgramCacheKey 放整段原始碼；換 scene.fog；每幀建閉包 |
| 改了程式預設值沒效果 | 瀏覽器存的 tuning 蓋過去；改 default-tuning.json 或加遷移 |
| 倒數語音延遲 | WN 排在佇列；現在立刻講 |
| 雷達紅線和光束對不上 | 兩邊都用 `beamLineTo` |
| 語音工作室卡在 1/N | 新角色沒加進 DEFAULTS／DATA_PREFIX |
| Piper 記憶體錯誤 | 長句以 90 字分段 |
| 頭像在線上版不見 | 漏了內嵌縮圖 |
| 墜機畫面一格灰一格正常地閃 | 停住的玩家速度 0，速度線消失點 NaN；setTravel 遇到 0／NaN 不算 |
| 後製整個沒作用（45.22～45.23） | 著色器字串裡 `//` 註解吃掉 `} }` |
| 雲影陰影圖編譯失敗（45.24） | uniform 放在 precision 之前 |
| 雷達島嶼有直直的切線（45.24 修） | 輪廓在高度圖邊界被切開；外圍補海後用 marching squares |
| **D03 樹完全看不到（45.25 修）** | 兩個原因疊加：① 著色器用了保留字 `half` 編譯失敗；② 樹群同時在 `mirrorHide` 和 `depthSkip`，倒影那一次隱藏兩次、正序還原時第二筆把它設回隱藏 → 永久隱藏。改名、移出 mirrorHide、還原改成倒序 |
| D03 樹上下顛倒／仰角錯（45.25 修） | 貼圖列順序搞反；第 0 列是最上面（仰角 0） |
| D03 `texNTA` 找不到（45.25 修） | define 放太早，被共用程式碼擠到後面 |
| D03 靠港船艦 NaN 包圍球 | 尾流用 speed/r，r = 0；靠港不畫尾流與浪花 |
| D03 平坦低地一片白色泡沫 | 浪花沖刷在 D03 限縮 |
| D03 階梯狀海岸 | 陸地比例反鋸齒、OSM 範圍擴大 |
| D03 河岸濕地被當成港區 | `PORT_X_MAX` 限制 |
| D03 淡江大橋路面被當成陸地 | 框內移除道路顏色、DEM > 6 m 才保留 |
| D03 起重機數量上限沒作用 | `break` 只跳出內層迴圈；改用迴圈條件 |
| D03 建築背光牆整片發藍 | 天光乘 3.6 也放大了藍色；改成只取 35% 色偏 |
| Poly Haven 下載 403 | 加 User-Agent |
| 導演電腦讀回的圖片多 5.7 KB | 檔案傳遞加了 C2PA 資訊；像素相同 |

---

## 18. 尚未解決的問題

1. **雲影的直角**：地面／海面的雲影有一個直直的角。試過把雲的格子邊界圓滑化，沒有差別，已改回。推測是體積雲陰影圖（cascade）某一層的視錐範圍邊界【未證實】。調查方向：AutoLook `csdbg: 2` 看陰影圖取樣分層，對照直角位置是否落在某層邊界；`csRead` 在層與層之間的混合。導演還在等結果；對照圖 `cloud_cell_compare_45.25.png`。
2. **（45.27 已處理：淺水層、浪花改用精確距離場；實機確認）八里海岸的白色寬帶**：沙灘與海之間一條很寬的白色帶子，海那一側的邊緣有鋸齒（沙盒截圖）。推測是海面著色器依粗網格高度判斷淺水而畫的浪花／淺灘，或地形的沖刷【未證實】。
3. **遠處林地偏暗**：樹退場後交給地表樹冠色，45.25 調亮到 (0.1,0.165,0.055)×0.78，還沒重新截圖確認和近處樹的亮度銜接。
4. **D03 鏡頭瞬間移動後露出海面**：AutoLook 換步驟後幾秒內，地面消失、看到海面與倒影。推測是地形 patch 重建中【未證實】；正常飛行是否會發生沒測。
5. **D03 的建築不夠寫實**（全是長方體，見 14-4）、**淡水市區的建築在山坡上散成一塊一塊**（地表資料 built 的分布），還沒和導演確認效果。
6. **D03 的效能**：沒在實機量。樹（3.5 km 內可能十幾萬個四邊形，四張貼圖混合）、7.5 萬個貨櫃、上萬棟建築。
7. **D03 沒有預熱**（第 9 章），建築、樹、港口的材質在第一次出現時編譯，可能卡一下。
8. **D03 沒有體積雲模式的驗證**：樹在 `depthSkip`，理論上雲不會被切成方形，但沒看過。
9. 讀取畫面裡的長時間預熱（約 4.8 秒繪製＋2.4 秒腳本）、重播畫面每格 190～700 ms。
10. 讀取畫面第一格 39 秒的案例（45.03，推測是瀏覽器更新後著色器快取失效）【未證實】。

---

## 19. 待辦與未來開發

### 19-1 近期（第三關地圖）

1. 在導演電腦上實測 45.25：D03 各觀察點截圖（兩種雲）、效能（`?perf=1`）、主控台著色器錯誤；測完 `_autolook` 關掉。
2. 回報導演：雲影圓滑化已改回、直角原因調查（18-1）。
3. 樹：
   - 確認樹退場與遠處樹冠的銜接、亮度；需要時調 `vFade` 門檻與 `d3for`／`avgC`。
   - 更多樹種：木麻黃（八里海岸防風林；可用 pine_tree_01 烘焙或程序生成）、榕樹、相思樹（低山常見）、芒草叢。
   - 行道樹沿道路網排列（目前隨機）。
   - 樹在建築用地上不要長在房子裡（目前用 built 機率控制，沒有和建築的位置互斥）。
4. 建築寫實化（依「越寫實越好」）：
   - 台灣常見的公寓特徵：陽台、鐵窗、冷氣室外機、屋頂水塔、樓梯間凸出、騎樓、招牌（遠處淡出）。
   - 形狀變化：L 形、退縮、斜屋頂（三合院、透天厝）、高樓的塔樓與裙樓。
   - 地標：淡水紅毛城、漁人碼頭情人橋、八里左岸、台北港的倉儲區。
   - 遠處 LOD：7 km 外用地表顏色或簡化體塊（目前直接不畫）。
5. 地表：
   - 八里海岸白帶（18-2）、沙洲顏色確認。
   - 海岸、河岸的過渡（泥灘、消波塊、堤防）。
   - 山區的岩壁與步道；農地的種類（菜園、果園、魚塭——八里、淡水沿海有很多魚塭）。
6. D03 的讀取預熱（第 9 章原則）：在出擊讀取時，把鏡頭起點附近的建築、樹、港口先建好並編譯；所有材質（建築、樹、港口的每一種）至少畫一次。
7. 體積雲模式下的 D03 驗證（樹、建築、起重機在雲前雲後）。
8. 更新總覽文件（第 15 章「世界」加入 D03、建築、樹、材質、LOD）並放一份到 `docs\`；更新製作人員名單（WorldCover、OSM、ambientCG、Poly Haven 已加；檳榔與竹叢是自製）。

### 19-2 第三關的任務與劇情（等導演決定）

- 導演已定：我方港口遭襲，台北港與淡水河口兩個都要飛進去。
- 待談：敵方構成（轟炸機、巡弋飛彈、艦艇、特種單位？）、防空的角色（我方防空協防？）、劇情與台詞、配樂、勝敗條件、低空飛進港口與河口的玩法（障礙、橋、起重機）。
- `D03.ts` 已有船艦與防空站的位置，Sim 的 D03 目前沒有波次與劇情（`r.waves = []`、`story = false`、不準備語音）。

### 19-3 44.88 交接時的待辦（之後沒有紀錄是否完成，向導演確認）

1. 44.88 的墜機鏡頭請導演確認畫面（44.88 之後已部署到 45.24，應該已經包含）。
2. 卡頓（遊戲中每幾十秒約 1 秒）：45.00～45.03 的 GC 與遲到編譯修正後已確認消失（16 章）。
3. **13 句新台詞的語音還沒產生**：03017B、05013B、05015C、05021D、06001B、06003B、06004C、08006B/C/D、10003B、10007B、10013B。用導演 20261128 的 lines.json（622 句）加這 13 句，不要整份重新匯出。
4. 【提案】待決定：
   - 04005 在 RAVEN 已經脫離後不要說。
   - 引擎全毀、產生器還在時，補一句提示去打產生器。
   - 戰鬥中的擊毀回報，10 秒內沒說出來就作廢。
   - 被警告語音打斷的台詞，說超過 60% 就不重講。
5. ANZU 設定文件（`ANZU設定_44.46更新.md`）還沒寫進 44.76 起的改動。
6. SHOCK WARNING 面板右邊的 MODE A/B 是測試用（參數 `modeHint` 設 0 關掉），正式版要不要留由導演決定。

### 19-4 長期

- 更多關卡（地圖系統已支援分塊大地圖與 lazy 資料）。
- 讀取時間與重播效能（18-9）。
- 手機版的效能與畫質分級（D03 的樹、建築在低畫質要減量；目前 `this.low` 時不建 TreeField）。

---

## 20. 版本歷程摘要（44.56 → 45.45）

- **45.45**：第三關的自由飛行也固定 晴朗 17:20（時間停止，不看編成選的天氣）；HUD 時刻改成先換算分鐘再取整，17:20 不再顯示成 17:19（導演回報進第三關是 12:00：原因是自由飛行從不套用關卡時刻，一律從 12:00 開始）
- **45.41～45.44**：隧道碰撞、地圖預覽與自由飛行畫出會議中心、夜間燈光、地標與橋用飛彈發數算耐久（由其他工作串交付）
- **45.40**：第三關預設時刻與天氣改為 17:20、晴朗（導演指定；MISSION_ENV 的 D03 與 D03M 都是）

- **45.39**：手機診斷模式的資訊框預設收起，上緣只留「資訊」「地面 N」兩顆按鈕（仍只在 ?diag=1 時作用）

- **45.38**：龍騰大樓正門旁翼板塔的水平翼板縮進（凸出 3.1 m → 0.9 m，導演指定）

- **45.37**：手機線的診斷模式（src/debug/MobileDiag.ts；WorldView 地形著色器加 uDiag 分支）：網址加 ?diag=1 才啟用，用來查手機地面全黑

- **45.36**：會議中心改名（導演指定）：招牌改為「新北高譚市國際會議中心／NEW GOTHAM INTERNATIONAL CONVENTION CENTER」；台詞與目標文字維持通用的「國際會議中心」

- **45.35**：龍騰線依導演的 14 張街景照片重做龍騰文化大樓（Viaducts.ts 的 buildLungteng 重寫，新增 part P_LTP～P_GREEN（30～35）與 6 種外牆材質；仍登記為 DESTRUCT 的 lungteng 區，hp 350）

- **45.34**：手機線的 D03 道路貼圖分塊（d03Tex.ts）：距離場＋標線合成一個 RGBA 貼圖陣列，只存有路的 64 格區塊，索引表放在 16 m 縮小版的 B 通道；顯示記憶體約 152 → 106 MB，每層低於手機 4096 上限。地形著色器開陰影時用 15 個 sampler（上限 16），之後在地形著色器加貼圖要特別注意

- **45.33**：會議中心線的國際會議中心新造型（ConferenceView.ts 重做；m3Geo 的 M3_CENTER_BOXES 換成 M3_PODIUM／M3_WINGS，m3CenterTop 改用屋頂曲面）。手機線的道路貼圖分塊（d03Tex.ts）這版先不收：地面著色器超過 16 個貼圖單元、編譯失敗，市區地面被畫成水面，已退回修正

- **45.32**：場景線的效能改善：市區建築遠景 LOD（3 km 外簡化外形、去掉小樓，2.6～3 km 淡入）；sat、far_sat、銀河改用 KTX2（Basis ETC1S，src/render/ktx2Tex.ts，失敗自動退回 JPEG／WebP；部署要一起上傳 assets/ 的 basis_transcoder.js／.wasm 與 3 個 .ktx2）。手機線的修正：觸控裝置選電腦操作時仍顯示暫停鈕；D03 道路資料貼圖超過手機上限（4096）造成地面全黑，改為依上限縮小（setD03TexLimit）；手機動態解析度下限 0.9；觸控螢幕不顯示 KEYBOARD

- **45.31**：合併場景線的可破壞建築（src/world/destruct.ts 的 DESTRUCT：城市建築每 250 m 一格挑 1/10、富都飯店、龍騰、淡江大橋 17 段、關渡大橋 8 段、情人橋；爆炸、核爆、機砲彈著造成傷害，著色器讓模型下沉成瓦礫，碰撞照瓦礫高度；倒塌時發出 bldCollapse 事件）；隧道反彈改成機頭沿隧道導正；任務線：屋頂上的城市防空跟著倒塌的建築落下。國際會議中心不進 DESTRUCT，耐久仍由 HasturDirector 管

- **45.30**：合併場景線的隧道撞擊反彈（D03 隧道內撞牆、拱頂、路面：推回隧道斷面內、速度反彈並導正、扣一次撞擊耐久，之後 3 秒無敵 Aircraft.invulUntil，hurtPlayer 與 damage 都會檢查）

- **45.29**：第三關任務「淡水河口保衛戰」（見 14-11）；合併場景線的機體補光、翼尖渦流加長
- **45.27**：時間性反鋸齒＋RCAS（取代 FXAA）、貨櫃合併成堆疊模型＋合併貼圖、關渡大橋、情人橋與漁港小燈塔、淡江大橋索數減半粗細 300%、向量岸線距離場、港區鋪面、淺水層改逐像素（見 14-9）

| 版本 | 內容 |
|---|---|
| 44.76～44.79 | 雷達紅線：鎖定前擺動、鎖定後固定、發射後沿射出方向、起點跟著 ANZU |
| 44.77 | 震盪束發射後方向固定；對玩家傷害依難度兩段（取得警告系統前 8/10/12/16%，之後 15/20/25/35%） |
| 44.78 | 對白與進程檢查修正（見《對白與遊戲進程檢查_44.76.md》）；13 句新台詞；SHOCK WARNING 的 MODE A/B |
| 44.80 | 墜機鏡頭期間玩家與僚機停住 |
| 44.81～44.83 | 卡頓紀錄（F10），選單與重播也記，各段計時 |
| 44.82 | 重播裡沒被擊墜就離場的單位，航跡在最後位置結束 |
| 44.84 | 重播光暈改成半透明粗描邊 |
| 44.86 | 墜機畫面閃爍（速度線 NaN） |
| 44.87～44.88 | 新墜機動畫：ANZU 從雲底上方 500 ft 以 15°、300 km/h 墜海，貼海滑行 8 秒，大爆炸 15 秒；三段鏡頭（`main.ts` 的 `crashCamera()`；Stingray 的 `CRASH_DIVE`、`CRASH_FWD`、`BURN_SEC`）。鏡頭導演工具（除錯面板，見總覽 23-2） |
| 45.00 | GC：`.bin` 改 ES 模組；FrameLog、`?perf=1`、`?autorun=` |
| 45.01～45.03 | 遲到編譯修正、背景 compileAsync、合成音效預先算 |
| 45.04～45.20 | 雲與海的畫面改進（碗狀雲、月光照雲、點光源照雲、海面月光、光之路等；細節見總覽 15～16 章）【這段的逐版紀錄不完整】 |
| 45.21 | AutoLook 自動畫面測試 |
| 45.22～45.23 | （後製因註解吃掉 `}` 整個失效，45.24 修） |
| 45.24 | 雷達島嶼直線修正；雲影投到地面；雲影裡沒有日光／月光反光；夜間月亮方向投影；著色器錯誤附出錯行；AutoLook 擴充 |
| 45.25 | **第三關地圖**（淡水・八里，200% 比例，分塊地形＋港區細網格，12 層真實材質、道路、水田、樹冠，建築，港口、淡江大橋、燈塔、101，船艦與防空站位置，雷達合併輪廓）；**樹**（7 種替身樹、LOD、防閃爍）；建築外牆與屋頂寫實化；倒影隱藏清單倒序還原；雲影圓滑化試做後改回 |
| 45.28 | 第三關：LOD 抖動淡出、遠景藍霧、16 種外牆與 8 種屋頂貼圖、林口／關渡／八里道路、河口浪花、白色主塔、淡江大橋螺旋引道與管理中心、漁人碼頭商店街與福容大飯店（14-10） |
| 45.27 | 見 14-9 |
| 45.26 | 第三關：Sentinel-2 衛星底色、海岸距離場（平順海岸＋岸壁）、真實建築外形（Overture／OSM）、高架道路與淡江大橋、±194 km 遠景地形；貨櫃／樹／地形閃爍與破面修正；海面與地面細節紋理異向過濾加強（見 14-8） |

---

## 21. 規格文件索引（claude.ai 專案 `claude/`）

| 文件 | 內容 |
|---|---|
| `Azure_Requiem_遊戲細節總覽.md`、`…_下.md` | 玩家視角的完整功能（第 1～24 章） |
| `協作規則_設計優先.md` | 決策權與自行加規則的禁令 |
| `打包規則.md` | 交付、部署、驗證、頭像、效能錄製 |
| `讀取與預熱規則.md` | 讀取與預熱 |
| `畫面測試_autolook.md` | 使用者電腦上的自動畫面測試 |
| `GC最佳化_45.00.md` | GC 與遲到編譯的調查與結果 |
| `第三關_淡水八里_地圖研究.md` | 第三關的研究與導演決定（45.24 時；比例後來改成 200%） |
| `ANZU設定資料.md`＋`ANZU設定_44.46更新.md` | ANZU 規格 |
| `第二關_40%奈米修復_44.43.md`、`第二關_發現橋段_44.31.md`、`第二關實作.md`、`第二關劇本草稿_MANTA.md`、`第二關流程與對白.md` | 第二關 |
| `對白與遊戲進程檢查_44.76.md` | 對白檢查與導演的決定 |
| `第一關劇本修訂_D01.md` | 第一關劇本 |
| `配樂.md` | 配樂 |
| `命名與呼號.md` | 角色、陣營、台詞寫作原則 |
| `語音工具.md`、`語音工具_20261128_*.md` | 語音工作室 |
| `Azure_Requiem_工程交接文件.md`（44.56）、`交接_20261129_44.88.md` | 舊的交接（已被本文件取代） |

舊文件裡部分數值已被後續版本取代，以程式與 `default-tuning.json` 為準（例如 ANZU 本體 HP 6,000、干擾間隔 8～20 秒、震盪束鎖定點＝鎖定那一刻目標的位置）。

---

## 22. 每次交付的清單

1. `src/version.ts` 加 0.01。
2. `npx tsc --noEmit`、`npm run build`。
3. 跑相關的 Node 測試；畫面相關的先沙盒截圖，再到導演電腦看（測完 `_autolook` 關掉）。
4. 部署（4-3）：index.html＋新 assets；`SendUserFile`＋`device_commit_files`；讀回 `cmp`（圖片比像素）。
5. 台詞有變：新編號、更新 lines.json、需要時交完整的語音工作室安裝包。
6. 文件：更新專案文件與 `docs\`（總覽、這份交接）。
7. 原始碼：重新打包 zip 交給導演並放進 `_src\`（沙盒不保證存在）。
8. 用繁體中文回報：做了什麼、實際測了什麼、沒測什麼、哪些是【提案】。
