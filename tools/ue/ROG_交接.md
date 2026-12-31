# ROG 交接（給新的組）

> **12-30 起過時**：`ue_run`、`ue_run2`、`pc_wt`、`ue_pack`、`AzureRequiem` 這幾個舊資料夾已清掉，備份在私人 bucket 的 `backup/old_unreal_1230/`。現在的專案是 `D:\Azure_Unreal\sky_run\ue`，工作樹是 `D:\Azure_Unreal\sky_wt`。下面只當歷史看。

更新：2026-12-26 01:35，台北時間。導演的意思是現有成果要好好利用，**任何分支、工作樹、Content、素材、建置、圖片都不准刪。**

## 1. 路徑

| 用途 | 路徑 | 分支、版本 |
|---|---|---|
| **跑和建都用這個** | `D:\Azure_Unreal\ue_run2\ue\AzureRequiem.uproject` | 樹 627cf3af，C++ 和材質都建好了 |
| 上面那個的原始碼（改這裡） | `D:\Azure_Unreal\AzureRequiem\ue` | claude/ue-weather-rog-r1；本機 HEAD 是舊的 ead7712，檔案內容是 627cf3af |
| 0.44.1 打包 | `D:\Azure_Unreal\pc_wt` | claude/pc-rog-1，不要動 |
| 手機 | `D:\Azure_Unreal\mobile_wt` | claude/mobile-rog-2，不要動 |
| 主 repo（只放原始碼） | `D:\GitHub\AzureRequiem` | main |
| 腳本、紀錄 | `D:\Azure_Unreal\ue_logs` | 不在 git |
| 拍好的圖 | `D:\Azure_Unreal\ue_shots\20261223_r14\w`；各版備份 `ue_shots\rNN_keep`；認可的基準 `ue_shots\基準_導演認可` | 不在 git |
| 雲和貼圖的素材 | `D:\Azure_Unreal\ue_import`、`D:\Azure_Unreal\_work` | 不在 git |

- `ue_run2\ue` 的 `Source`、`Shaders` 是連結，指到 `AzureRequiem\ue`。**`Config` 不是連結**：改了 `AzrWeather_MPC.json`、`AzrDuskKeys.json` 要自己複製過去。
- `ue_logs\r30\w`～`r43\w` 是各版的比對用工作樹。
- 引擎：`C:\Users\sugas\Epic Games\UE_5.9`。不要改引擎資料夾。

## 2. 編譯 C++

```
"C:\Users\sugas\Epic Games\UE_5.9\Engine\Build\BatchFiles\Build.bat" AzureRequiemEditor Win64 Development "-Project=D:\Azure_Unreal\ue_run2\ue\AzureRequiem.uproject" -WaitMutex
```

UBT 選的是 MSVC 14.50.35741（資料夾 14.50.35717，Visual Studio 18 Community）和 Windows SDK 10.0.26100.0。Unreal 開著時不要編。

## 3. 重建材質和 Content

先設環境變數：`AZR_GROVE_DIR=D:/Azure_Unreal/_work/r39/grove`、`AZR_ROCK_DIR=D:/Azure_Unreal/ue_import/island_rock_r45`、`AZR_HORIZON_TEX=D:/Azure_Unreal/ue_logs/x/hz/T_AzrHorizon.png`。

在 `D:\Azure_Unreal\ue_logs` 依序跑（已包好 `UnrealEditor-Cmd -run=pythonscript`，也會經過啟動器）：

1. `real.ps1 -s save_rock_tiles.py -n 名稱`：只有換島的網格才要
2. `real.ps1 -s build_weather_content.py -n 名稱`：先把 MPC 的新參數加好
3. `real.ps1 -s build_real_cloud.py -n 名稱`
4. `kit.ps1 -n 名稱`：build_sky_kit，現在這套雲
5. `real.ps1 -s build_weather_content.py -n 名稱`：再一次，海在這裡
6. `real.ps1 -s build_ground_content.py -n 名稱`
7. `real.ps1 -s build_island_real.py -n 名稱`：島和樹
8. `real.ps1 -s D:/Azure_Unreal/ue_logs/chkmat.py -n chkmat`，再 `bash matcheck.sh content_real_chkmat.txt`：重新載入、重編，要 0 個錯誤

整套一次跑：`NOSHOT=1 bash go53.sh`（會先把 `r43/tree.txt` 寫的樹倒進 `AzureRequiem`，**會蓋掉那裡還沒存的修改**）。

- 每一步的紀錄：`content_real_名稱.txt`。
- 世界是平的（12-27 起），沒有遠處位移要接。檢查跑 `tools/ue/flat_world_check.py`，說明在 `ue/docs/flat-world.md`。
- 第 5 步中途出現 Failed to compile 是正常的，以第 8 步為準。
- 只改 `.ush` 也要重建對應的材質才會生效。

## 4. 開編輯器、拍照、錄飛行

編輯器（視窗要放在第二畫面的下半部，不要開在主畫面、不要全螢幕）：

```
"C:\Users\sugas\Epic Games\UE_5.9\Engine\Binaries\Win64\UnrealEditor.exe" "D:\Azure_Unreal\ue_run2\ue\AzureRequiem.uproject"
```

背景拍照，不會跳視窗：

```
powershell -NoProfile -ExecutionPolicy Bypass -File run2.ps1 -Tag 名稱 -List 拍照單.json -Dir 輸出資料夾
```

拍照單是 `{"shots":[…]}`，每張：

```
{"name":"檔名","pos_ft":[北,東,高],"yaw":方位,"pitch":俯仰,"vfov":垂直視角,"time":16.2,"date":[2026,3,20],
 "preset":"clear","cloud_time":0,"ocean_time":0,"exposure":"fixed","params":{"WeatherSkyAuto":1}}
```

- `preset`：clear、cloudy、overcast、rain、thunderstorm、fog。
- 選填：`seq_frames` 連拍；`change_weather`、`change_hour`、`change_after` 換天氣後第幾秒拍。
- 完整說明在 `ue/Source/AzrWeather/Public/Core/AzrShotList.h`；實例看 `tools/ue/*/*.json`、`ue_logs\r43seg.py`。

飛行錄圖（把 `-List` 換成 `-Extra`）：

```
-AzrFly=起始ft,結束ft,秒,俯仰,方位,水平m/s,起點北ft,起點東ft  -AzrFlyDump
```

- 逐格存 `fly_00000.png`，要自己合成影片。`-AzrFlyTime=起,迄,月,日`、`-AzrFlySet=名稱=值`、`-AzrFlyWeather=rain@5`、`-AzrOrbit=北ft,東ft,半徑m,起始角,轉幾度`。
- 說明在 `AzrShotRunner.h` 開頭和 `AzrShotRunner.cpp` 的 `InitFly`。

認可機位：05＝`[-98425,32808,400]` 朝 335、俯仰 17、視角 50、16.2 時；08、09＝`[-40250,10790,400]` 朝 281、俯仰 14、視角 50、17.96 和 17.84 時。

拍照中**沒有辦法中途正常停**：`ue_logs\lwatch.json.go` 寫 quit 要整批拍完才會讀，背景的 Unreal 也沒有視窗可以關。一次不要排太多張。

傳 Drive：用 Google Drive 連接器上傳。測試圖放「測試_r44_夜晚」，資料夾編號 1BWPu1EF7-5XW51oJdxPpEttNMwqrDckY。

## 5. 啟動器和程序規則

- 每個 Unreal、編譯、算圖都經過 `ue_logs\rog_run.ps1`：記編號和用途、有時限、結束後確認程序消失。上面的 `real.ps1`、`kit.ps1`、`run2.ps1` 已經包好。
- 紀錄：`D:\Azure_Unreal\_work\rog_procs.log`。狀態：`D:\Azure_Unreal\_work\ROG_整合_狀態.txt`。
- 同時只能開一個 Unreal，手機組的也算。
- 不強制關程式。Unreal 開著時，不跑吃 CPU 的工作。
- 不要求導演重開機、登出；不動顯示卡驅動、網路、導演的 Chrome。

## 6. 地雷

- **PID 36800 不要碰。**
- `ue\Config\DefaultEngine.ini` 有一段沒提交的 AndroidFileServer，裡面有權杖：**不可以 commit，也不可以印出來**。提交前檢查差異裡沒有 SecurityToken。
- Android 元件還沒裝完。ROG 若重開機，先讓手機組裝 Android，不要先開 Unreal。
- `Content\AzrWeather\Local` 的 F-14：作者和授權不明，不打包、不上傳。
- 不要計時、不要量速度、不要為速度改東西（導演明令）。
- 圖片、Content、建置產物一律不進 git，也不放 `D:\GitHub` 或 Dropbox。
- 只推 `claude/ue-weather-rog-r1`，不可 force。
- 拍照紀錄偶爾出現「截圖逾時（30 秒）」，檔案其實是完整的。

## 7. 已經打包和備份的

- 0.44.1 電腦版的打包輸出和測試圖：`D:\Azure_Unreal\_work\pc_out`；線上：https://acehighlander.com/azure_requiem/pc/
- 0.44.1 的 Content 備份：`D:\Azure_Unreal\_work\content_673905b`
- 現在 `ue_run2\ue\Content` 是第二輪（627cf3af）的，不是 0.44.1 的。
