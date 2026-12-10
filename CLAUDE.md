# Azure Requiem 原始碼（本機）— Claude 先讀

對導演一律用繁體中文。**完全不用 GitHub**：原始碼只在這台電腦，本機 git 沒有遠端，不要加遠端、不要推送。

## 位置
- 原始碼：`D:\Azure_Requiem\source`（本機 git，無遠端）
- 已部署的遊戲：`D:\Azure_Requiem`（`index.html`、`assets\`、`assets_local\photo17o\` 外圈航照）
- 舊版 html 存檔：`D:\Azure_Requiem\versions\<版號>.html`（只是存檔，放在子資料夾裡無法直接玩）
- 線上網址（Cloudflare R2）：https://pub-299074418e844d7caaf7bb8fef78940c.r2.dev/index.html
- `assets\` 不進本機 git（太大）；`azr-src-46.39.zip` 是原始素材的備份，要保留

## 發布流程
1. 改程式，跑測試：`npm test`。colaudit-test 每次都要跑。「多數戰鬥在 15 分鐘內分出勝負」從 45.68 起就失敗，不算回歸。
2. 改 `src\version.ts` 的版號，然後 `node build.mjs`。
3. 先把舊的 `D:\Azure_Requiem\index.html` 存成 `versions\<舊版號>.html`（還沒存才存）。
4. 把 `dist\index.html` 和新的 `dist\assets` 複製到 `D:\Azure_Requiem`。
5. 用 `%TEMP%\r2up` 裡的 wrangler（`node %TEMP%\r2up\node_modules\wrangler\bin\wrangler.js`，已登入，不要登出）把有變動的檔和 `versions\<新版號>.html` 傳到 R2 bucket `azure-requiem`：
   `r2 object put azure-requiem/<相對路徑> --file <檔> --remote --content-type <類型>`
   類型依副檔名：html→`text/html; charset=utf-8`、js→`text/javascript`、json→`application/json`、wasm→`application/wasm`、ktx2→`image/ktx2`、png→`image/png`、jpg→`image/jpeg`、webp→`image/webp`、glb→`model/gltf-binary`、mp3→`audio/mpeg`、ico→`image/x-icon`、其他→`application/octet-stream`。`index.html` 加 `--cache-control "no-cache"`。
   傳完逐檔 HEAD 比對大小（網址路徑每段要 URL 編碼）。
6. 本機 git commit，訊息寫版本號。
7. 不要印出或存下任何 token。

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
