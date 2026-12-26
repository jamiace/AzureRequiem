# 合成管線盤點與規則（46.xx，雲邊緣／粒子閃爍修正時整理）

目的：所有「低解析度、半透明、事後合成」的東西放在一起看——各自多大、用什麼深度判斷前後、邊緣怎麼處理、會怎樣出錯。
新增特效、變形物件、改合成順序之前先看這份，再看 `.claude` 的 azr-render-order 技能與 `CLAUDE.md`。

## 一幀的順序（體積雲模式，VolumetricSky.render）

1. `opaqueScene`（RenderPass，TAA 開時投影做次像素抖動）→ 顏色＋深度（DepthTexture，非對數深度）。之後 `taaMotion` 畫會動物體的移動量。
2. 雲：`cloudShadow`（陰影圖，三段，各自時間累積）→ `CloudsPass.current`（低解析度光線步進）→ `CloudsPass.resolve`（時間重建到 resolutionScale 解析度）。
3. `atmosphereComposite`（EffectPass：雲 + 大氣 + 色調）：`out = scene * (1 - cloud.a) + cloud.rgb`，雲緩衝雙線性放大到全解析度。
4. 抗鋸齒：`fxaa`（EffectPass）或 `taa`（TemporalAAPass：resolve + RCAS），二選一（VolumetricSky.setAA）。**兩者都在雲＋大氣合成之後**，所以原本雲、大氣霧都會被 FXAA／TAA 處理（TAA 還會把雲依抖動量重新取樣、混歷史、銳化）。
   46.xx `__azrFix.aaSplit`：TAA 在雲覆蓋（tCloudOv.a，smoothstep 0.03～0.35）的像素改用這一幀原值、不銳化。FXAA 尚未遮罩。大氣霧是逐像素乘加在場景上，無法和場景分開，仍經過 AA。
5. 直接畫到畫面上：`opaqueDepth`（不透明場景只寫深度，**不抖動**）→ 機體／ANZU crisp → FX_LAYER 半透明特效（粒子、爆炸、光束、霧）。

## 盤點表

| 東西 | 解析度 | 前後判斷用的深度 | 邊緣處理 | 會造成的問題（機制） |
|---|---|---|---|---|
| 體積雲 current（`cloudsPass.currentRenderTarget`） | 畫面 × resolutionScale（0.75／0.8）÷ 4（每軸），每幀每格只在 4×4 裡取 1 個位置（Bayer 16 幀一輪） | 光線步進到場景深度為止（讀 TAA 抖動後的深度，在該格的取樣點） | 無——一格代表 4×4（約 5.3 全解析度像素） | 格子的取樣點落在前景外 → 整塊拿到背景雲 → **前景邊緣方塊、雲吃進前景** |
| 體積雲 resolve（history，= `atmosphereOverlay.map` = `tCloudOv`） | 畫面 × resolutionScale | 原版：無（只用 3×3 最近深度取移動量）。**46.xx：全解析度場景深度 vs 格子的前緣距離，依深度挑格子（`__azrFix.up`）；前景在雲前的邊緣不用歷史（`__azrFix.hist`）** | 原版：variance clipping（gamma 大）＋ 遊戲加的 upAlpha 混歷史 | 歷史是上一幀的雲、前景移動後仍留著 → **移動物體邊緣被雲蓋、拖影** |
| 雲距離圖 `tCloudDV`（current 的第二輸出，r = 前緣距離 km，g/b = 移動量） | 同 current（÷4） | 有雲：沿光線的前緣距離；沒雲：場景 viewZ 或 cameraFar | 線性濾波 | 每幀換取樣位置 → 雲邊上的值每幀跳 → 用它判斷遮擋的東西**閃**（粒子、PostFX 熱擾動、ANZU crisp） |
| 大氣合成（aerial perspective、霧） | 全解析度 | 場景深度 | — | 與雲同一個 EffectPass；雲的放大是雙線性（resolutionScale → 全解析度，約 1.3 像素寬的柔化，非依深度） |
| 雲影 shadowPass | 128² × 3 段 | — | 時間累積（有 NaN 防護） | 不影響前景輪廓 |
| FX_LAYER 粒子池（ParticlePool：smoke 18000、skirt 4000、wisp 900…） | 全解析度、點精靈 | 硬體深度測試對 `opaqueDepth`（不抖動）；雲：`tCloudDV` + `tCloudOv.a` 的 smoothstep | 池內每幀排序（遠→近）並依距離切 10 層（fxOrder FX_EDGES） | ① 量化距離同分時用粒子編號排，粒子死亡時最後一顆被搬到空位 → 編號變 → **同分的順序每幀換**；② 池滿隨機覆蓋（可能蓋掉正濃的煙）；③ 雲遮擋讀每幀跳的 tCloudDV。**46.xx 已修：`sort`、`pool`、`occ`** |
| 其他特效網格（光束、航跡、核爆元件） | 全解析度 | `opaqueDepth` + patchFxMaterial 的雲距離圖 | regFx：整個網格依距離換層 | 跨層時整個網格的先後一次換（一次性，不是每幀） |
| 機體／ANZU crisp | 全解析度 | 自己寫深度；雲：tCloudDV | 不進後製，避開雲的低解析度 | 雲遮擋同樣讀 tCloudDV（雲邊上會隨它跳，尚未改） |
| opaqueDepth 補畫 | 全解析度 | 不抖動的投影 | 樹（depthSkip）另外用自己的材質補，迷彩用自己的材質 | 與 TAA 抖動過的顏色有 ≤0.5 像素差，只在輪廓 1 像素 |
| TAA 歷史 | 全解析度 | 3×3 最近深度 + 鏡頭重投影 | YCoCg 方盒裁切 | 只對步驟 4 以前的畫面（含雲與大氣霧，見 aaSplit）；粒子、機體、ANZU crisp 在步驟 5，不經過任何 AA／時間混合（只有預設畫面緩衝區的 MSAA 會作用在幾何邊緣） |
| TAA 移動量（VelocityPass） | 全解析度 | — | — | 有移動量：世界矩陣有變的物體（遠處飛機、飛彈、船、Stingray）、101 倒塌的各段（T101F，VEL_SEC_VS）。**沒有**：只在著色器裡變形的——建築倒塌 aDes（Buildings／Port03／Viaducts／destruct）、旗子、旋翼、控制面等頂點動畫 → 這些在 TAA 下會拖影／邊緣糊 |

## 規則（給之後的開發）

1. **任何低解析度的東西合成到全解析度畫面，都要依深度升頻**：低解析度那一層要輸出自己的距離（像 tCloudDV），合成時用全解析度場景深度比對，挑距離對得上的鄰格（nearest-depth），或場景比它近就不套。不能只用雙線性。
2. **時間累積遇到前景要拒絕歷史**：鄰格看到的距離比這個像素的表面遠很多（表示是前景輪廓）、或本格被換掉時，直接用這一幀的樣本，不混歷史。
3. **用低解析度、每幀抖動的圖做遮擋判斷（tCloudDV）時要穩定化**：多點取樣（倒數距離平均）或用累積過的圖，不可以單點取樣後直接過 smoothstep。
4. **排序要穩定**：同分時用不會變的鍵（產生序號），不可用陣列位置；連續量量化時加遲滯；不可用每幀亂數決定順序、大小、透明度、旋轉（亂數只在產生時用一次）。
5. **池滿時覆蓋最接近淡出的那一顆**，不可隨機覆蓋。
5b. **粒子出生時的透明度要等於 update 曲線在 t=0 的值**（emit 寫進緩衝區的值會在 update 之前就被畫出來）；淡入從 0 平滑開始，不可一出生就跳到某個比例。
6. **會動的物體要提供移動量**：用世界矩陣動的，TAA 的 VelocityPass 會自動比對；在頂點著色器裡變形的（aDes、旗子、旋翼、101 的分段）必須另外提供上一幀的變形（像 VEL_SEC_VS 給 101 的做法），否則 TAA 拖影。
6b. **雲的移動量一律用鏡頭座標算**（47.21，`CLOUD_VEL_U`）：地心座標有六百多萬公尺，單精度只分得出約 0.5 m，鏡頭在薄雲裡、雲前緣只有幾十公尺時誤差放大成最多 15 像素，歷史拿錯地方 → 地平線下的雲底變方塊。原本這個誤差順便把光線步進的雜點抹掉，改對之後要靠 `azHist` 的對稱柔化（`CLOUD_SOFT_U` 0.05／0.3【提案】，不跨過不同表面）維持原本的柔和。比較用 `?cloudvel=0`。
6c. **畫面最外圈不可以無條件丟歷史**（47.21，`CLOUD_RIM_U`）：只有畫面在動時才留邊界，寬度＝這一幀的移動量；找最近深度的鄰格要夾在畫面內。比較用 `?cloudrim=0`。轉向時剛轉進來的像素仍沒有歷史，四邊會比內側跳得多。
6d. 重建著色器（resolve）裡不要用迴圈包 `texture()`：D3D 編譯器會整個展開，冷編變慢；改成明確 `textureLod`。
7. 新增會畫在畫面上的東西：決定它在步驟 1（進 TAA、被雲蓋）還是步驟 5（不進 TAA、自己判斷雲遮擋）；步驟 5 的一律走 patchFxMaterial（雲距離圖＋霧），並登記 fxOrder 的距離分層。
8. 【我們訂的，不是導演說的】網頁版雲的外觀（形狀、密度、光照）凍結在 45.67：只能改合成、升頻、遮擋。 例外：導演 2026-12-15 的雲型 v2（見 `docs/雲型v2-GTA6調查.md`）。

## A/B 開關

主控台：`__azrFix.up / .hist / .occ / .sort / .pool = false`（預設全開，每幀讀取，不必重新載入）。
