# Azure Requiem 原始碼（本機）— Claude 先讀

對導演一律用繁體中文。**完全不用 GitHub**：原始碼只在這台電腦，本機 git 沒有遠端，不要加遠端、不要推送。

## 位置
- 原始碼：`D:\GitHub\AzureRequiem\source`（本機 git，無遠端）
- 已部署的遊戲：`D:\GitHub\AzureRequiem`（`index.html`、`assets\`、`assets_local\photo17o\` 外圈航照）
- 舊版 html 存檔：`D:\GitHub\AzureRequiem\versions\<版號>.html`（只是存檔，放在子資料夾裡無法直接玩）
- **正式網址：https://acehighlander.com/azure_requiem/**（2026-12-11 起）。舊網址 https://pub-299074418e844d7caaf7bb8fef78940c.r2.dev/index.html 保留可用，兩個讀的是同一個 R2 bucket `azure-requiem`。
  - 掛法：Cloudflare zone acehighlander.com（名稱伺服器 perla／stanley.ns.cloudflare.com）＋ Worker `azr-site`（原始碼 `worker\azr-site\`），路由只有 `acehighlander.com/azure_requiem*`，網域其他路徑不經過它。根網域的 DNS 是導演在後台設的，不要動。
  - Worker 規則：`/azure_requiem` 301 → `/azure_requiem/`；`/azure_requiem/` → `index.html`；其他去掉前綴讀 R2 同名檔；沿用物件的 Content-Type、Cache-Control，index.html 一律 no-cache；支援 HEAD、Range（單一範圍）、If-None-Match；找不到 404。
  - 改 Worker 後重新部署：在 `worker\azr-site` 執行 `node %TEMP%\r2up\node_modules\wrangler\bin\wrangler.js deploy`，部署前先 `node worker\azr-site\test.mjs` 對本機 `wrangler dev --local --persist-to <暫存>` 測（用完關掉 wrangler／workerd）。平常發布遊戲不用重新部署 Worker：傳上 R2 就生效。
  - Cloudflare 會在 HTML 回應裡插入 Web Analytics 的 beacon 指令碼（約 367 bytes，有時有、有時沒有），HTML 也就沒有 Content-Length。所以 HTML 的大小要用 `Range: bytes=0-0` 回應的 Content-Range 總長來比對，不是 bug。
  - 遊戲裡的路徑全部是相對路徑（`./assets/...`、`sound/...`），掛在子路徑下不用改；新增程式時不要用 `/` 開頭的路徑（只有本機測試用的 `/__hw`、`/__azr_report` 例外）。
- `assets\` 不進本機 git（太大）；`azr-src-46.39.zip` 是原始素材的備份，要保留

## 發布流程
1. 改程式，跑測試：`npm test`。colaudit-test 每次都要跑。「多數戰鬥在 15 分鐘內分出勝負」從 45.68 起就失敗，不算回歸。
2. 改 `src\version.ts` 的版號，然後 `node build.mjs`。
3. 先把舊的 `D:\GitHub\AzureRequiem\index.html` 存成 `versions\<舊版號>.html`（還沒存才存）。
4. 把 `dist\index.html` 和新的 `dist\assets` 複製到 `D:\GitHub\AzureRequiem`。
5. 用 `%TEMP%\r2up` 裡的 wrangler（`node %TEMP%\r2up\node_modules\wrangler\bin\wrangler.js`，已登入，不要登出）把有變動的檔和 `versions\<新版號>.html` 傳到 R2 bucket `azure-requiem`：
   `r2 object put azure-requiem/<相對路徑> --file <檔> --remote --content-type <類型>`
   類型依副檔名：html→`text/html; charset=utf-8`、js→`text/javascript`、json→`application/json`、wasm→`application/wasm`、ktx2→`image/ktx2`、png→`image/png`、jpg→`image/jpeg`、webp→`image/webp`、glb→`model/gltf-binary`、mp3→`audio/mpeg`、ico→`image/x-icon`、其他→`application/octet-stream`。`index.html` 加 `--cache-control "no-cache"`。
   傳完驗證：`python -I tools\deploy-check.py`，會對所有部署檔（index.html、assets、assets_local、versions、models、music、sound、voice、head、icon、favicon）到正式網址打 HEAD，比對狀態碼、Content-Type、大小，要全部通過（`models/CREDITS.md` 沒上傳、404 可以）。另外要確認 `https://acehighlander.com/azure_requiem/` 回 200、Cache-Control 是 no-cache，而且版號是新的。
   `assets_local\` 底下新加的檔也要傳（46.57 的 `photo_tiers\` 曾經漏傳，2026-12-11 補上）。
6. 本機 git commit，訊息寫版本號。
7. 不要印出或存下任何 token。

## 瀏覽器、伺服器：先問、用完就關（導演 2026-12-11）

導演原話：「沒事不要開chrome，要開之前跟我說，我沒回應就跳通知跟我說」「不要大家都在那邊開chrome又不關掉，你這問題發生很多次了」「你要寫進規範裡面啊」。

- 沒有必要不開任何瀏覽器（Chrome 分頁、測試用 Chrome、Playwright、Claude in Chrome）。要開之前先在專案聊天室跟導演說：測什麼、為什麼、大約多久。導演沒回應就發通知到他的手機／Claude App，等他同意才開。
- 能用程式檢查的一律用程式（航照覆蓋、道路斷點、水體接海、三角形數等），不要為了確認而開瀏覽器。
- 子代理一律不開瀏覽器、不開伺服器；截圖和效能測試由主工作排隊，一次一個。
- 自己開的瀏覽器、分頁、本機伺服器、暫存設定檔，用完當下就關、就刪；為測試縮小的視窗要還原。
- 每次回報前檢查有沒有殘留：Chrome 程序命令列帶暫存 `--user-data-dir`、`--remote-debugging-port`、`ms-playwright` 的，以及自己開的 node／python 伺服器。導演自己的 Chrome 和分頁不准動。

## 能平行的工作同時做（導演 2026-12-11）

導演原話：「明明能一起做的東西，你為啥要慢慢等啊？」
- 互不相干的項目，用 git worktree（放在 `D:\azr_wt\<名稱>`，分支 `wt-<名稱>`，`assets` 用 robocopy 複製一份、`node_modules` 用 junction）各開一個子代理同時做。
- 資料處理、建置、npm test 可以同時跑；只有截圖、效能測試要排隊用顯示卡。
- 主工作負責依完成順序合併進 main、版號 +0.01、跑 npm test 和 colaudit、上線 R2、回報。

## 「高精度」的意思（導演 2026-12-10）

導演說某一帶要「高精度」時，代表下面兩項都要做，缺一項就不算完成：
1. 高精度地面：8 m 細部地形、0.5 m 航照（國土測繪中心），水體各有自己的水位，道路含巷弄。
2. 照現實造型的建築，不能是火柴盒（只有遠處的 LOD 可以簡化）：
   - 外形分段：building:part、min_height、退縮、塔樓。
   - 屋頂：照 roof:shape 做；平頂加女兒牆和屋頂設備；廠房加風機、排氣塔等設備帶。
   - 立面依類型換材質與窗型，加樓層線和夜間窗光。
   - 地標個別建模。
   - 回報時把實際高度和推估高度的棟數分開列出。

## 給導演看的截圖一律用體積雲（導演 2026-12-10）

- 一律用遊戲預設的體積雲。不可以改用一般雲（`clouds=classic`），也不要調雲量或時間來避開雲。
- 被雲擋住時，只能換鏡頭的角度、高度或位置，直到找到不會被擋的視角。
- 內部診斷時可以比較兩種雲，但那些圖不給導演當成截圖。

## 建築 LOD 依區域精緻度分層（導演 2026-12-10）

先依區域精緻度決定 LOD 層數，再依距離逐級往下降。區域等級對應航照分區：
- 0.5 m 的高精度區：三層，近到遠依序是 LOD1 → LOD2 → LOD3。
- 1.1 m 的市區（桃園、基隆、新竹其餘）：兩層，LOD2 → LOD3。
- 更低解析度的郊區、山區：只有 LOD3，或 LOD2 → LOD3 的遠段，依建築數量決定。

各層的意思：
- LOD1：完整造型，含分段、屋頂、立面細節、屋頂設備。
- LOD2：外形擠出，加屋頂形狀，立面貼圖依類型（窗格、樓層線）。
- LOD3：簡化盒子或合併成街廓大塊。高度要正確，屋頂顏色要對，夜間有窗光。

距離：
- 不可以一刀切淡出：2,500 m、6 km 高空看市區時，建築都要在（遠處是 LOD3）。
- 換層時用淡入淡出或抖動過渡，不能跳。
- 每次改動都用 `?ab=tri` 比較修改前後的三角形數和 draw call。

## 高精度區的建築貼圖不能是大眾臉（導演 2026-12-10）

- 屋頂：用該棟位置的國土測繪中心 0.5 m 航照，要對準外形，並修正高樓在航照上的傾斜偏移。
- 立面：依每棟的實際屬性組合，再加上以棟為單位的種子來變化。屬性包括 building:colour、material、樓層、用途、年代。同街廓相鄰的建築不可以一樣，用程式檢查相鄰立面參數完全相同的比例（目標接近 0）。
- 地標個別建模。
- 遠處 LOD3 可以用平均色，但顏色要取自該棟屋頂航照或屬性，不可整片同色。
