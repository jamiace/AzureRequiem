# 雲端沒有顯示卡，用真的 Unreal 5.9 拍體積雲

2026-12-26 在雲端容器（4 核心、15 GB 記憶體）實際跑通。用 Epic 官方映像 `dev-slim-5.9`（CL 61469031，和 ROG 同一版），畫面由 CPU 算（Mesa lavapipe，Vulkan SM5）。

## 需要
- 環境變數 `GHCR_TOKEN`（雲端環境 Default 已設，導演自己貼的，只能下載）。不要印出、不要寫進檔案。
- 硬碟剩 55 GB 以上；引擎解開後約 33 GB。
- 引擎檔、Content、圖一律不進 repo。

## 步驟（一次只開一個 Unreal，記憶體只有 15 GB）
```
git worktree add /opt/azr/proj <分支>
bash /opt/azr/proj/tools/ue/cloud_linux/setup.sh /opt/azr/proj      # 1. 裝引擎，下載約 10 分鐘

cd /opt/azr/proj                                                    # 2. 雲的貼圖
(mkdir -p /opt/azr/npm && cd /opt/azr/npm && npm pack @takram/three-clouds@0.7.6 && tar xf *.tgz)
mkdir -p /opt/azr/import/{clouds,clouds_real,skykit}
python3 tools/ue/convert_cloud_textures.py /opt/azr/import/clouds /opt/azr/npm/package/assets
python3 tools/ue/make_real_cloud_textures.py /opt/azr/import/clouds_real
python3 tools/ue/make_sky_kit.py /opt/azr/import/skykit             #    只有舊雲要；需要 numba
cp -r <固定立體雲的貼圖資料夾> /opt/azr/import/cloud_vol
chown -R ue:ue /opt/azr

P=/opt/azr/proj/ue/AzureRequiem.uproject                            # 3. 編程式、建場景（第一次建場景約 7 分鐘）
su ue -c "/opt/azr/build.sh $P"
su ue -c "/opt/azr/py.sh $P /opt/azr/proj/ue/Scripts/build_weather_content.py"
for s in R S V M; do                                                # 4. 固定立體雲的材質，一段一個程式
  su ue -c "AZR_SCRIPTS=/opt/azr/proj/ue/Scripts AZR_STEP=$s /opt/azr/py.sh $P /opt/azr/vol_steps.py"; done
su ue -c "/opt/azr/py.sh $P /opt/azr/standin.py"

su ue -c "/opt/azr/shoot.sh $P /opt/azr/shots_1612.json /opt/azr/out/a"      # 5. 拍兩張：400 ft、10,000 ft
python3 tools/ue/sky_world/flight_path.py climb_only /opt/azr/climb.csv     # 6. 錄爬升，每秒 5 格
su ue -c "/opt/azr/fly.sh $P /opt/azr/climb.csv /opt/azr/out/f 5 '-ExecCmds=azr.CloudVol 1'"
```
錄影加 `-AzrFlySettle=48`：起飛前預設暖機 240 格，CPU 要白等約 10 分鐘（這個參數在本分支才有）。每秒不要低於 2.5 格：Unreal 每格最多只前進 0.4 秒，太低路線會走慢（`round.sh` 用 4）。錄影時雲會隨風飄，位移在 `fly_frames.csv`；拍照時雲是凍住的。`round.sh <第幾份> S V M shots watch noon` 可以把整輪接著跑完。

只改 `.ush`：重跑第 4 步的 M。換貼圖：重跑 S、V、M（資料夾用 `AZR_VOL_DIR` 指定）。只有改 C++ 才要 `build.sh`。

## 一定要的設定（少一個就開不起來）
| 設定 | 沒有會怎樣 |
|---|---|
| 不用 root 跑（使用者 `ue`） | Unreal 直接拒絕 |
| `-AllowSoftwareRendering`、`VK_ICD_FILENAMES` 指 lavapipe | 不接受 CPU 當顯示卡 |
| `-vulkan -sm5 -RenderOffScreen` | 沒有螢幕，開不了視窗 |
| `-ddc=(EnginePak=InstalledEnginePak,Local)` | Zen 快取伺服器在容器裡起不來，開機就停 |
| 大貼圖分段建 | 兩張擠同一個程式，記憶體爆掉被系統關掉。換貼圖時再加環境變數 `AZR_NULLRHI=1`（不開繪圖，省好幾 GB），`round.sh` 已內建 |
| `standin.py` | 舊雲的兩個材質是 ROG 才有；程式要它們存在才會換上新雲。它把新雲複製成替身 |

## 跟 ROG 不一樣的地方（看圖前先知道）
- Vulkan SM5，不是 DX12 SM6。
- 關掉 Lumen、虛擬陰影、距離場。雲的取樣數沒有改，用專案原本的。
- 沒有銀河照片、海面材質、島、F-14，除非另外放素材。
- 每秒 5 格的錄影，相鄰兩格差很遠，雲的時間累積會比 30 格的差。判斷「有沒有換雲」可以，判斷閃爍不行。
- 18:56 的海面在雲端爆成死白（63993b4），ROG 同版同時刻是正常深色；19:29 在雲端正常。中間哪些時刻會爆沒查，日落後的海面以 ROG 為準。
- 用 640×360 或高度是 8 的倍數的尺寸：480×270 最底 7 列會少掉藍色（變黃邊），640×360 沒有；原因未確認。
- 時間（640×360、一步 25 m）：看遠處一張約 2～4 分鐘，貼近大雲一張約 5 分鐘；換雲形重建全部約 5 分鐘，只換著色器約 3 分鐘。記錄裡的「截圖逾時」多半只是寫檔慢，圖是完整的，先開圖看。
- 這裡的速度沒有意義，不要拿來講遊戲速度。

## 注意
- 跑完 `git status`：編輯器會自己改 `ue/Config/DefaultEngine.ini`（預設地圖，還有一段含 SecurityToken 的 AndroidFileServer），不要 commit，用 `git checkout ue/Config/DefaultEngine.ini` 還原。
- `setup.sh` 是把當時分開下的指令整理成一支，整支還沒有從空容器重跑過。

## 新機器怎麼拿到 Unreal
- `setup.sh` 會用環境變數 `GHCR_TOKEN` 直接從 Epic 官方下載；每台各自下載，引擎本身不放共用資料夾。
- 先跑 `[ -n "$GHCR_TOKEN" ] && echo 有`。沒有這個變數就下載不了：它設在雲端環境 Default，之後新開、用 Default 的機器才會有。
- 不能用的替代：自己編整套引擎（要 300 GB 以上硬碟）。

## 不用重編：共用資料夾的現成檔
`Azure_Requiem/ue_cloud_out/評審/雲端Unreal_工具/cloud_linux/`
- `專案_編好的程式.tar`：`ue/Binaries`，對應的 commit 寫在 `版本.txt`。解到 worktree 的根目錄。C++ 和那個 commit 不同就要 `build.sh` 重編（約 1～2 分鐘，不是整套引擎）。
- `專案_場景與雲素材.tar`：`ue/Content`，含固定立體雲第二份。解了就可以跳過第 2～4 步直接拍。
- `著色器快取.tar.gz.aa`、`.ab`…：`cat 著色器快取.tar.gz.* | tar xzf - -C /opt/azr`，省第一次的編譯時間。
- 解完 `chown -R ue:ue /opt/azr`。搬到別台還沒有實測；開不起來就照步驟自己編。

## 別的雲（舊雲 KitTop、n9624e、160meo）
共用同一套程式和場景，只換 `ue/Shaders/*.ush` 後重建材質：`AZR_KIT_DIR=/opt/azr/import/skykit`、`AZR_REAL_TEX_DIR=/opt/azr/import/clouds_real`，跑 `build_real_cloud.py` 再跑 `build_sky_kit.py`。這兩支在雲端**還沒跑過**。要先刪掉替身 `M_AzrCloudReal.uasset`、`M_AzrCloudKit.uasset`，也不要跑 `standin.py`、不要開 `azr.CloudVol`。`T_AzrSkyKitBU`、`T_AzrKitHigh`、`T_AzrRealCumSim` 是 ROG 用 Blender 做的，雲端沒有。
