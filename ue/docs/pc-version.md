# 電腦版空拍機（Windows，2026-12-25）

導演：「包出他媽的電腦版給我玩」「能夠包出exe，然後放在cloud flare r2，執行時會先下載素材再去編譯著色器然後飛空拍機」。
**狀態：下載程式的邏輯在雲端測過（下載、續傳、壞檔重抓、換版）；遊戲還沒打包、沒跑過。**

## 做法
- 遊戲＝整合版的 WeatherLab，畫面、天空表、天氣完全照整合版。介面和流程用手機版那一套（`ue/Source/AzrWeather/Mobile/`，`AAzrMobileGameMode::bPc`），換成鍵盤滑鼠、手把；**不寫任何雲的參數**，只呼叫 `SetWeatherType` 和改時間。
- 選單的「天空樣式」：天空表的編號（`AzrMobileGameMode.cpp` 的 `Skies`），選了會把時刻帶到那張照片的時刻，時間離開太遠或換成別的天氣就回到自動【提案】。
- 導演只下載一個小 exe（`tools/ue/pc/Launcher.cs`）：下載整個遊戲（分片、SHA-256、可續傳）→ 開遊戲 → 編譯著色器（畫面有進度）→ 飛。之後再點只抓有變的檔。不用裝 Unreal、不用管理員權限。
- 交出去的是 Shipping。自動走查也編在裡面（命令列 `-AzrMobileTest=資料夾` 才會跑），測的和給出去的是同一個檔。

## 打包（ROG）
看到 `D:\Azure_Unreal\_work\ROG_可以開始_Windows打包.txt` 才開始（`_試包` 那個檔不做）；做完寫 `D:\Azure_Unreal\_work\ROG_打包完了.txt`。
1. 工作樹 `D:\Azure_Unreal\pc_wt`：`claude/project-thread-is8lnz` 併上整合版的 commit。
2. `package.ps1 -Step compile`：只試編譯，不開 Unreal。
3. `package.ps1 -Step all -Content … -Commit … -Ver …`：核對程式與內容同一版、排除 Local（F-14）、補三個散檔（島的高度、種樹高度、日落資料）、打包、編下載程式、切片。
4. 測試：`D:\Azure_Unreal\_work\pc_out\<版本>\Windows\AzureRequiem.exe -windowed -ResX= -ResY= -WinX= -WinY= -AzrMobileTest=<資料夾>`，視窗只能放第二畫面下半部；結果在 `result.txt`。逐張看圖，和整合組同一版的實拍比。不量張數（導演 2026-12-25）。
5. 下載程式測試：本機開一個檔案伺服器指到 `download`，`Launcher.exe --url=http://127.0.0.1:…/manifest.json --dir=<暫存>`，看它下載、開遊戲、自己關掉。
6. `upload.py <download> <Launcher.exe> --wrangler <wrangler.js> --go`；再從正式網址下載一次、跑一次。

## 已知問題（交給導演時要講）
- 天氣沒有「霧」：實拍沒過關，選單先拿掉，程式留著，下一版修好再加回來（`AAzrMobileGameMode::WeatherCount`）。
- 天空樣式少了 6 種（21、22、23、28、29、30），原因同上；高空雲海目前只有白天和日落後各一種。

## 【提案】值
選單大小、十字鍵換時間的速度、提示字 4 秒、換天氣 8 秒（天氣系統預設 120 秒）、視窗大小是桌面的三分之二、預設資料夾 `C:\AceHighlander\AzureRequiemUE`、起點位置。
