# Azure Requiem - Ballad of the Silent Sky｜3D 空戰狗鬥原型

受《ACE COMBAT》系列專家操作啟發的獨立製作原型。TypeScript + Three.js（r170）+ WebGL + Gamepad API。
3D 模型與 UI 都是程式產生的自製內容；音效使用 CC0（公眾領域）素材，來源列於 `assets/sfx/CREDITS.md`。

## 直接遊玩

部署版用桌面瀏覽器（Chrome／Edge 建議）經網頁伺服器開啟。更新遊戲時，把 `dist/index.html` 及 `dist/assets/` 一起部署到遊戲目錄。
需要雙擊開啟時，執行 `npm run build:single`，再開啟 `dist/index.single.html`。
接上 PS5 DualSense 後按任一鍵啟用；沒有手把時用鍵盤。

## 從原始碼建置

```bash
npm install
npm run build        # 部署版 dist/index.html + dist/assets/
npm run build:single # 單檔版 dist/index.single.html
npm run test:story   # 劇情導演測試
npm run dev          # http://localhost:8000，每次重新整理都會重新建置
npm run typecheck    # TypeScript 型別檢查
npm test             # 無畫面模擬測試：飛行物理 + AI 對 AI 完整交戰
```

## 操作

| DualSense | 鍵盤 | 功能 |
|---|---|---|
| 左搖桿 上下 | S / W | 俯仰（預設向下拉＝抬頭，可反轉） |
| 左搖桿 左右 | A / D | 滾轉 |
| L1 / R1 | Q / E | 左／右偏航 |
| R2 | 左 Shift | 加速；接近全壓＝後燃器（鍵盤按住即後燃器） |
| L2 | X | 減速／空氣煞車 |
| L2 + R2（兩個都壓過 80% 行程） | C 或 Shift+X | High-G 機動；DualSense 連接後扳機在 70% 處有阻力牆，要用力壓過去 |
| L2 + R2 剛按下的 0.35 秒內滿拉桿 | 同左 | PSM（僅支援的機種、速度夠低時，HUD 會出現 PSM READY） |
| L1 + R1 | H 或 Q+E | 自動回正 |
| 右搖桿 | 方向鍵 | 自由觀察 |
| △ 短按／長按 | T | 切換目標／追蹤目標視角 |
| □ | R | 切換兵裝 |
| × | 空白鍵 | 機砲 |
| ○ | F | 發射選定武器 |
| 觸控板按下（或 Create） | M | 雷達三段切換（預設 2,500／20,000／160,000 ft） |
| R3 | V | 視角切換（機後／機鼻） |
| L3 + R3 | G | 熱焰彈 |
| 方向鍵 ↑ ↓ ← → | 1 2 3 4 | 僚機：集中攻擊／掩護玩家／分散交戰／特殊兵裝開關 |
| Options | Esc 或 P | 暫停 |
| — | ` | 除錯面板 |

DualSense 的自適應扳機與震動：在「設定」按「連接 DualSense」授權一次（Chrome／Edge 的 WebHID），之後開遊戲會自動連上。沒連接時震動走瀏覽器的 Gamepad API（部分瀏覽器對 DualSense 不支援），沒有扳機阻力。

所有手把與鍵盤按鍵都能在「設定」中重新綁定；「手把測試」頁會顯示瀏覽器實際回報的按鍵與軸索引。
選單中按手把 × 會觸發該畫面的主要按鈕（開始、開始出擊、繼續、再戰）。

## 專案結構

```
data/default-roster.json     預設 4 對 8 編成（JSON）
src/data/aircraft.ts         AircraftDefinition / AircraftRegistry：9 個機種的資料
src/data/weapons.ts          兵裝資料表（MSL、MSL-HS、QAAM、4AAM、HVAA、SAAM、EML、機砲、熱焰彈）
src/data/aiProfiles.ts       AI 戰術風格、技術等級、難度
src/data/roster.ts           PreflightLoadout / MissionRoster：編成、驗證、本機儲存
src/flight/FlightPhysics.ts  AircraftState / FlightPhysics：玩家與 AI 共用的飛行模型
src/combat/WeaponSystem.ts   WeaponSystem / 鎖定 / MissileGuidance / CountermeasureSystem / 機砲提前量
src/ai/AIController.ts       EnemyAI / WingmanAI
src/game/Sim.ts              GameState + MissionDirector：實體、波次、傷害、勝敗（純邏輯，可在 Node 執行）
src/game/Aircraft.ts         飛機實體
src/game/Recorder.ts         戰鬥記錄（飛機航跡、飛彈、擊墜），給結算畫面重播用
src/game/Ground.ts           地面與艦艇單位：島上的 AA GUN／SAM、我方 DDG-1000 艦艇（巡航、防空、ECM）
src/data/ground.ts           地面與艦艇的參數（射程、積極度、命中率、ECM）
src/world/terrain.ts         地形高度函式（模擬與繪圖共用；讀取真實島嶼高度圖）
src/world/islandData.ts      島嶼高度圖索引（tools/build_islands.py 產生）
assets/terrain/islands.bin   七座島的高度圖（真實地形資料，來源見 assets/terrain/CREDITS.md）
src/input/Input.ts           GamepadInput / KeyboardInput：綁定、死區、組合鍵優先權
src/input/Haptics.ts         震動與 DualSense 自適應扳機（WebHID）
src/render/models.ts         9 個機種的程序化低多邊形模型
src/render/WorldView.ts      天空、海面、島嶼、天氣、光照
src/render/Clouds.ts         世界座標的立體雲（積雲團、雲海／雲底、卷雲）與「是否在雲裡」的判斷
src/render/Rain.ts           雨（雨絲方向依飛機的速度向量）
src/render/Effects.ts        粒子：尾煙、爆炸、受損煙霧、凝結尾流、曳光、電磁砲彈、殘骸黑煙柱
src/render/Shadows.ts        飛機投在遠處的影子（雲頂、甲板、島、海面）
src/render/GameView.ts       模擬狀態 → 場景
src/render/GroundView.ts     地面防空與艦艇的模型、殘骸、船尾航跡
src/render/CameraController.ts  機後／機鼻／自由觀察／目標追蹤
src/ui/CombatHUD.ts          CombatHUD / RadarSystem
src/ui/Screens.ts            主選單、戰前編成、設定、手把測試、暫停、作弊功能、結算；手把操作選單
src/ui/Debrief.ts            戰果報告與戰鬥記錄重播（3D 線框地形＋抽象箭頭）
src/ui/DebugPanel.ts         DebugPanel
src/audio/Audio.ts           音效引擎（CC0 取樣 + 合成警示音）
src/audio/Music.ts           配樂（music/ 資料夾的曲子；Tyrant 段落 Music_4 與 Music_4-2 輪流）
src/game/Director.ts         劇情導演：波次、戰術分工、台詞、配樂、Tyrant 減傷
src/render/VolumetricSky.ts  體積雲與大氣（Takram three-clouds）
assets/sfx/                  音效檔與來源說明
src/main.ts                  主迴圈
test/sim-test.ts             無畫面測試
tools/build_islands.py       下載真實地形資料並產生 assets/terrain/islands.bin
```

新增機種：在 `aircraft.ts` 加一筆定義、在 `models.ts` 的 `MODEL_BUILDERS` 加一個建模函式即可，其餘系統不需要修改。

## 聲明

機體性能、兵裝數值與 AI 風格都是為了遊戲辨識度與平衡設定的原型預設值，不代表真實軍機性能，也不是任何遊戲原作的數值。
技術筆記見 `docs/技術筆記.md`；舊的逐版驗收紀錄（到 42.97）壓縮在 `docs/archive/`。
