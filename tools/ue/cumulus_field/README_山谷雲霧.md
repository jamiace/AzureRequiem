# 山谷雲霧（12-25；只有離線小樣，未在 Unreal 編譯、實拍、計時）
島的半山腰一層薄雲，貼著山壁，上緣清楚、往下很快變薄，迎坡有幾段絲絮往上爬。對照導演照片 72。數值全部【提案】。
- 開關 `CloudRealKitFog`（倍率，預設 0＝沒有）、`CloudRealKitFogTopM`（上緣高度，預設 620 m，約 2,000 ft）。
- 地面高度直接用現成的 `islands.bin`：`fog_ground.py` 算成 `T_AzrFogGround.png`（在共用資料夾 `ue_cloud_out/山谷雲霧/`）。放進 AZR_KIT_DIR，重跑 `build_sky_kit.py`；沒有這張圖時會先接別的圖佔位，`CloudRealKitFog` 要留 0。
- C++ 參數表多兩項，要重編。打開時雲層下緣會降到上緣以下 570 m。
- 只對參考島（El Hierro，放在網頁位置）有效；島移動、換島或別關的島都要另外算圖。沒算進立體岩壁的凹凸。
- 關閉時：f05、f09、du_a08、cu17_11 四個機位離線逐像素差 0。
- 步數（`kit_cost.py`，f05、du_a08 改朝島看）：打開後每像素完整計算 78→68、61→45。原因是雲層變厚、同樣步數攤得更開，所以原本的雲會取樣得粗一點，跟別的雲同時開時要看雲邊有沒有變粗。
- 小樣：`valley_fog.py <islands.bin> <輸出.png> dawn|day|low|sea|night`。山的顏色是簡單假色，只看霧。清單 `shots_valley_fog.json`（`pos_ft` 是北、東、高）。
- 沒看過：霧隨風移動、飛進霧裡、雲影圖。
