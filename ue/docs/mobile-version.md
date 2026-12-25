# 手機版空拍機（Android，2026-12-25）

導演：「我想要用手機跑跑看…放在 cloudflare r2，執行時會先下載素材再去編譯著色器然後飛空拍機…手機記得要有簡易操作介面」「可以讓我選擇時間與天氣，時間不要用打字喔」。
exe 只能在 Windows 跑，手機用 APK。**狀態：程式寫好，純 C++ 測試通過、天空在雲端用 CPU 試畫過；還沒在 UE 5.9 編譯、打包，也沒在手機上跑過。**

## 和電腦版的差別
UE 5.9 官方文件：手機渲染器不支援體積雲、Lumen、Nanite、虛擬陰影、TSR。所以手機版另外寫，電腦版的檔案不受影響：

| 項目 | 手機版做法 |
|---|---|
| 天空、日月星、雲、海 | 一顆包住鏡頭的球，全部在一個不受光材質裡算（`ue/Shaders/AzrMobile.ush`）。雲是真的一步步走進去的立體雲，可以飛進飛出，但步數少、沒有電腦版細 |
| 島 | 同一份 `AAzrIslandActor` 與 `islands.bin`，不細分；沒有立體岩石、沒有一棵棵的樹，樹林與峭壁的綠用顏色畫 |
| 顏色 | 不用引擎的自動曝光與電影曲線，太陽、天光、曝光每格由 `azrm::BuildSky` 算 |
| 天氣 | 晴天、平常、多雲、雲海、陰天、下雨、起霧，換的時候 4 秒漸變 |

## 檔案
- `ue/Source/AzrWeather/Mobile/`：`AzrMobileCore`（純 C++：天氣、天空參數、搖桿、清單、SHA-256）、`AzrMobileLoader`（下載）、`AzrMobileGameMode`（流程、鏡頭、場景）、`SAzrMobileHud`（介面）
- `ue/Shaders/AzrMobile.ush`、`ue/Scripts/build_mobile_content.py`（建材質與地圖）、`ue/Config/Android/*.ini`（只有 Android 會讀）
- `tools/ue/mobile/`：`make_assets.py`（素材）、`preview.py`（雲端試畫）、`mobile_core_test.cpp`、`package.ps1`（打包）、`upload.py`（上 R2）、`install.html`（安裝頁）

P0～P11 的排法同時寫在 `AzrM_Unpack` 和 `BuildSky`，要一起改。

## 第一次開啟
1. 讀 `mobile/manifest.json`，和手機裡的檔案比大小、SHA-256，只抓缺的（約 26 MB）。全部驗過才換清單。沒網路但檔案齊全時直接進。
2. 建貼圖、島、岸邊距離場（畫面會停一下）。
3. 等著色器管線編完，再在讀取畫面後面把天空、海、島各方向先畫幾格。進度都是真的數字。

R2 路徑：`azure-requiem/mobile/`（網址 https://acehighlander.com/azure_requiem/mobile/ ）。素材與 APK 檔名帶雜湊，最後才換 `index.html`、`manifest.json`。

## 打包需要的工具（ROG 還沒裝，等導演同意）
- Epic 啟動器：UE 5.9 的 Android 元件（大小要到啟動器看）
- Android SDK：platforms 34／36、build-tools 36.0.0、platform-tools、CMake 3.22.1、NDK 27.2.12479018；JDK 21。放 `D:\azr_store\android`

步驟：工作樹 `D:\Azure_Unreal\mobile_wt`（Content 是空的就好，不要複製電腦版的，不然會一起打包）→ `package.ps1 -Step content` → `-Step preview` 看一次 → `-Step apk` → `upload.py`。

## 導演的手機：Samsung Galaxy Z Fold7
外螢幕 6.5 吋 2520×1080、內螢幕 8.0 吋 2184×1968、Snapdragon 8 Elite、12／16 GB、Android 16（GSMArena）。
- 介面依當下的螢幕比例重排：`UiShortUnits` 讓按鈕兩個螢幕都約 8.5 公釐；直拿時時間、快捷、天氣分開排，天氣放不下就換行。
- 玩到一半展開、摺起、轉向：手指當作全放開，視角每格重算；萬一系統把程式關掉重開，10 分鐘內回來會接著原本的位置、時間、天氣。

## 第一次在實機要查的
- 外螢幕、內螢幕、直拿、橫拿各看一次；飛行中展開再摺起，看畫面有沒有拉長、留黑邊、按鈕還能不能按。產生的 AndroidManifest 要有 `configChanges` 的 `screenSize|smallestScreenSize|screenLayout|density`，沒有就會重開。
- 亮度：畫面若整體偏亮或偏暗，先看引擎的手動曝光是不是 1 倍（主控台 `azr.MobileOutScale` 可修）。
- 雲邊的顆粒：靠時間抗鋸齒平均；若沒開成功會看到一點一點的。
- 幀率沒有量過，不保證。慢就用畫質「低」，再不夠就減雲的步數（`SkyInput::steps`）。

## 【提案】值
飛行起點、拖拉靈敏度、搖桿大小、風速、天氣漸變 4 秒、時間流動 1 秒＝2 分鐘、快捷時刻、三段畫質的解析度與步數、七種天氣的雲量與高度、所有顏色。
