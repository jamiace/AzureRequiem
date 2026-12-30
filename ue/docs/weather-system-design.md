# UE5 雲與天氣模擬系統：架構（2026-12-22）

導演 12-21 的規劃：之後只做 UE 版；第一階段先做「雲與天氣模擬系統」——像網頁版體積雲預覽器（src/debug/CloudView.ts，`?cloudview=1`），用空拍機飛行檢視，可以即時調時間、光照、色溫、打光、大氣、雲層、天氣、海面；目標是完美、真實、漂亮的天空。完成後整套用在遊戲。
規劃文件：https://claude.ai/artifact/5YuXbwwWz3GLoQPH1HqofG

## 不可違反的導演規則
- 畫面可以跟網頁版不同，但**只能變好、不能變差**；每輪跟網頁版（雲型 v2，`?cloudview=1`）同機位、同時刻並排比較。
- 雲型要求（雲型 v2，docs/雲型v2-GTA6調查.md）：一朵雲本身是高低很大的一整塊體積、起伏非常大；不是平平一片、也不是好幾片疊起來；雲塔（泛指較大塊、立體、高度大、覆蓋廣的體積雲）要誇張；雲底不能被切平；往下延伸不能保守（遠看不能是平面）。晴天加稀疏低積雲層（約 3,000 ft 起）。品質參考微軟模擬飛行、GTA6。
- 不用球面：地平線、網格一律平面（UE 的 Sky Atmosphere 是大氣模型，可以用；但地面、海面、網格是平面）。
- 不准用降低畫質假裝效能優化，也不准用延長預熱掩蓋卡頓。正確性優先於效能。
- 光線參數最後由導演用面板調好貼回預設值，不要自己亂定死。自己決定的預設值標【提案】。
- 對導演一律繁體中文（面板文字、註解、文件）；距離對導演用 ft（括號附公尺）。
- 檔案：GitHub 只放原始碼（C++、.ush、Python、.ini、.uproject、文件）。uasset／umap／貼圖／建置輸出一律不進 git，放 ROG 的 D:\Azure_Unreal\_work。
- 沒驗到的寫「未實測」。

## 環境（ROG，2026-12-21 實測）
- UE 5.9.0（CL 61469031）在 C:\Users\sugas\Epic Games\UE_5.9；VS 2026 18.13.2，UBT 選 MSVC 14.50.35741、Windows SDK 10.0.26100。空 C++ 專案 Build.bat 建置成功。
- 雲端（寫程式的地方）沒有 UE、沒有 Windows、沒有 GPU：UE 程式只能「盲寫」，到 ROG 整批編譯。不依賴 UE 的純數學（日月位置、參數序列化、雲密度函式的 C++ 對照版）必須在雲端用 g++ 寫單元測試先驗過。
- 導演要求整批做完才上 ROG 測（不要改一次測一次）。

## 專案位置
- UE 專案：`ue/AzureRequiem.uproject`（已存在，模組 `AzureRequiem`，EngineAssociation 5.9）。新增一個 Runtime 模組 `AzrWeather`（`ue/Source/AzrWeather/`），之後遊戲也用它。著色器目錄 `ue/Shaders/`，在 AzrWeather 模組 StartupModule 用 `AddShaderSourceDirectoryMapping(TEXT("/Project/AzrWeather"), ...)` 對應（模組 LoadingPhase = PostConfigInit）。
- 編輯器自動化 Python：`ue/Scripts/`（用 `UnrealEditor-Cmd.exe <uproject> -run=pythonscript -script=<py>` 無介面執行）產生材質、關卡、資產。
- 素材轉換工具（雲端或 ROG 上跑的 Python/Node）：`tools/ue/`；產物放 ROG `D:\Azure_Unreal\ue_import\`。

## 架構
1. **AWeatherDirector（C++ Actor）**：持有 `FAzrWeatherParams`（全部可調參數），每幀套到場景：Sky Atmosphere、太陽與月亮兩盞 Directional Light（Atmosphere Sun Light index 0/1）、Sky Light（即時擷取）、Exponential Height Fog（含 Volumetric Fog）、Volumetric Cloud（材質參數走 Material Parameter Collection `MPC_AzrWeather`）、Post Process Volume（曝光、白平衡/色溫、Bloom、Lens Flare、調色）、雨與閃電（Niagara，之後）、海面材質參數。
2. **時間與日月**：依日期、時刻、經緯度（預設北台灣 25.03N 121.56E，時區 UTC+8）算太陽與月亮方位角/仰角（NOAA／Meeus 公式，純 C++，g++ 測試對照已知值），月相。時間流速可調。
3. **參數**：`FAzrWeatherParams` 分類：時間、光照、色溫、打光、大氣、雲層（雲量、雲型分布、雲底/雲頂、雲塔、低積雲層、高積雲/卷雲層、密度、風向風速、演變速度）、天氣（晴/多雲/陰/雨/雷雨/霧，及轉換）、海面。JSON 存讀（`Saved/AzrWeatherPresets/*.json`，也可匯出到 repo 的 `ue/Config/WeatherPresets/`），A/B 兩組即時切換比較，天氣之間可隨時間平滑轉換。
4. **空拍機 Pawn（C++）**：照網頁預覽器操作：W/S 前後（沿視線）、A/D 平移、E/Q 升降、滑鼠/方向鍵轉視角、V 切速度段、Shift ×4；手把也能飛。高度 0～50,000 ft。畫面左上顯示高度（ft／m）、速度（km/h／節）、時刻、天氣。固定機位書籤（低 1,000 ft、中 10,000 ft、高 30,000 ft；各一張往下 35° 近景與一張往地平線遠景），數字鍵切換；F9 截圖存 D:\Azure_Unreal\ue_shots\。
5. **調整面板（C++ Slate，F1 開關）**：每個參數一條滑桿或下拉，分類摺疊，中文標籤＋單位；按鈕：存檔、讀檔、A/B 切換、重設為預設。
6. **體積雲材質**：UE Volumetric Cloud 元件＋自訂雲材質；密度與雲型的邏輯寫在 `ue/Shaders/AzrCloud.ush`（材質只有一個 Custom 節點呼叫它），移植網頁版雲型 v2（weather map、雲屬、雲塔、下垂雲底、低積雲、高積雲/卷雲、細節侵蝕照每朵雲的高度比例）。噪聲貼圖用網頁版同一套（takram three-clouds 的 shape.bin、shape_detail.bin、local_weather.png、turbulence.png，轉成 UE 可匯入格式）。光照交給 UE 的體積雲（多重散射近似、陰影、與大氣結合），以「只能變好」為標準調。
7. **地面參考**：平面海（海面材質，浪與反光可調）＋第一關一座島（真實地形 islands.bin，以 C++ 執行時建網格；資料檔在 ROG D:\Azure_Unreal\ue_import\terrain\islands.bin）。海平面網格（1 km 細線、10 km 粗線）可開關。
8. **自動截圖（給驗證與並排比較）**：命令列參數 `-AzrShots=<json>` 依清單（位置、方向、時刻、天氣預設）逐張拍、存檔、自動結束；網頁版那邊用同樣的機位清單（tools/regress-cams.json 的格式）拍。
