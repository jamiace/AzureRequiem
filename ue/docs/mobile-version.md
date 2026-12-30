# 手機版空拍機（Android，2026-12-25）

導演：「我想要用手機跑跑看…放在 cloudflare r2，執行時會先下載素材再去編譯著色器然後飛空拍機…手機記得要有簡易操作介面」「可以讓我選擇時間與天氣，時間不要用打字喔」。
「畫質不要簡化」「我要看的就是這些東西，簡化就失去意義」。
exe 只能在 Windows 跑，手機用 APK。**狀態：純 C++ 測試通過；還沒在 UE 5.9 編譯、打包，也沒在手機上跑過，幀率未知。**

## 畫面走哪條路
**和電腦版同一套**（`AAzrMobileGameMode::bDesktopLook`，預設開）：同一張 WeatherLab、同一個 `AAzrWeatherDirector`、同樣的雲、海、島，用 Unreal 的 Vulkan SM5 桌面渲染器（專案設定 Support Vulkan Desktop，Epic 標為實驗性、不建議用在上市產品）。
- 官方文件沒寫體積雲支不支援。論壇有人說這條路才看得到雲；UE4 時有人開體積雲就閃退。要實機才知道。
- ROG 讀 UE 5.9 原始碼：體積雲只要求 SM5 以上加 `r.VolumetricCloud.Support`>0，沒有擋 Android。平台設定 `VULKAN_SM5_ANDROID`：Lumen、距離場支援；沒有 Nanite：地形改成自己投影子，岩石的替代網格在手機那份內容裡改成 100% 三角形；樹叢近處用原網格，遠處換三層自己做的網格（`make_grove_lods.py`：葉子變少變大、總面積不變；不用引擎自動簡化，它會丟掉小葉只剩暗粗塊）。樹、內容、著色器要同一版（目前 r38，ead7712），來源換版後不要再跑 `-Step sync`；三角形數對不上時腳本會報失敗；水面走 simple forward，海可能和電腦版不同。
- 有沒有真的走 SM5：記錄檔要出現「Vulkan SM5 RHI will be used!」。
- 渲染器沒開起來時會停在說明畫面並寫出顯示晶片與驅動版本，不會偷偷換成簡化版。
- 進關後各項品質（`sg.*`）調回 3（和電腦一樣）；解析度預設 100%，按鈕可以自己選 75%、50%。左上顯示每秒幾張。
- 可能和電腦不同、要在實機查的：虛擬陰影與 Nanite 需要 SM6，Android 只有 SM5，陰影會改走一般陰影貼圖、岩石與樹改用替代網格；Lumen 走軟體追蹤。

**備用的簡化版**（命令列 `-AzrMobileSimple`）：天空、雲、海在一個不受光材質裡算（`AzrMobile.ush`）。只留著，不當成交給導演的版本。

## 檔案
- `ue/Source/AzrWeather/Mobile/`：`AzrMobileCore`（純 C++：天氣、天空參數、搖桿、清單、SHA-256）、`AzrMobileLoader`（下載）、`AzrMobileGameMode`（流程、鏡頭、場景）、`SAzrMobileHud`（介面）
- `ue/Shaders/AzrMobile.ush`、`ue/Scripts/build_mobile_content.py`（建材質與地圖）、`ue/Config/Android/*.ini`（只有 Android 會讀）
- `tools/ue/mobile/`：`make_assets.py`（素材）、`preview.py`（雲端試畫）、`mobile_core_test.cpp`、`package.ps1`（打包）、`upload.py`（上 R2）、`install.html`（安裝頁）

P0～P11 的排法同時寫在 `AzrM_Unpack` 和 `BuildSky`，要一起改。

## 第一次開啟
1. 開機地圖 MobileFly（空的）讀 `mobile/manifest.json`，只抓缺的。大檔切成 32 MB 一片，每片驗 SHA-256 才寫進手機，斷線會接著下載；全部到齊才換清單。
2. 掛載內容包（chunk 1＝整個 `/Game/AzrWeather`），設定島的資料檔位置（`azr.IslandFile`、`azr.RockHeightFile`），開 WeatherLab。
3. 等著色器管線編完，再在讀取畫面後面把各方向先畫幾格，然後開始飛。進度都是真的數字。

R2 路徑：`azure-requiem/mobile/`（網址 https://acehighlander.com/azure_requiem/mobile/ ）。素材與 APK 檔名帶雜湊，最後才換 `index.html`、`manifest.json`。

## 打包
工具（導演 12-25 同意安裝）：UE 5.9 的 Android 元件（Epic 啟動器）；Android SDK platforms 34／36、build-tools 36.0.0、platform-tools、CMake 3.22.1、NDK 27.2.12479018；JDK 21。後兩組放 `D:\Azure_Unreal\_work\android`。

工作樹 `D:\Azure_Unreal\mobile_wt` → `package.ps1 -Step sync`（複製電腦版 Content，跳過 Local）→ `-Step content` → `-Step preview` 看流程 → `-Step apk`（APK＋chunk 1，並用 `collect_paks.py` 切片）→ `upload.py`。

## 導演的手機：Samsung Galaxy Z Fold7
外螢幕 6.5 吋 2520×1080、內螢幕 8.0 吋 2184×1968、Snapdragon 8 Elite、12／16 GB、Android 16（GSMArena）。
- 介面依當下的螢幕比例重排：`UiShortUnits` 讓按鈕兩個螢幕都約 8.5 公釐；直拿時時間、快捷、天氣分開排，天氣放不下就換行。
- 玩到一半展開、摺起、轉向：手指當作全放開，視角每格重算；萬一系統把程式關掉重開，10 分鐘內回來會接著原本的位置、時間、天氣。

## 第一次在實機要查的
- 外螢幕、內螢幕、直拿、橫拿各看一次；飛行中展開再摺起，看畫面有沒有拉長、留黑邊、按鈕還能不能按。產生的 AndroidManifest 要有 `configChanges` 的 `screenSize|smallestScreenSize|screenLayout|density`，沒有就會重開。
- 著色器層級是不是 SM5、雲有沒有出來、會不會閃退、每秒幾張（1,000／10,000／30,000 ft 各看一次）。和電腦版同機位並排。
- 手機的儲存空間：下載大小要等打包完才知道。

## 【提案】值
飛行起點、拖拉靈敏度、搖桿大小、換天氣 8 秒、時間流動 1 秒＝2 分鐘、快捷時刻、天空照時刻自動換（電腦版預設關）、三段解析度。備用簡化版：風速、步數、七種天氣的雲量與高度、所有顏色。
