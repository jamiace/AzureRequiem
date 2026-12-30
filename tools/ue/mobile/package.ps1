# 手機版打包（ROG 上跑；先裝好 Android 工具，見 ue/docs/mobile-version.md）。只動 $Wt、$Out 兩個資料夾，不碰別人的工作樹。
#   powershell -ExecutionPolicy Bypass -File tools\ue\mobile\package.ps1 [-Step sync|content|preview|apk|all]
#   sync＝把電腦版的內容（$From\ue\Content\AzrWeather）複製一份過來，不動原本的；apk 之後會把 chunk 1 整理到 $Assets
param(
  [string]$Step = "all",
  [string]$Ue = "$env:USERPROFILE\Epic Games\UE_5.9",
  [string]$Wt = "D:\Azure_Unreal\mobile_wt",
  [string]$Out = "D:\Azure_Unreal\_work\mobile_out",
  [string]$Sdk = "D:\Azure_Unreal\_work\android\sdk",
  [string]$Jdk = "D:\Azure_Unreal\_work\android\jdk21",
  [string]$Assets = "D:\Azure_Unreal\_work\mobile_out\assets",
  [string]$From = "D:\Azure_Unreal\sky_run",
  [string]$Islands = "D:\Azure_Unreal\ue_import\terrain\islands_soft.bin",
  [string]$Ver = "0.2"
)
$ErrorActionPreference = "Stop"
$env:TEMP = $env:TMP = "D:\Azure_Unreal\_work\tmp"; New-Item -ItemType Directory -Force $env:TEMP | Out-Null      # 暫存也只准放指定的資料夾（gate.py R33）
$Proj = "$Wt\ue\AzureRequiem.uproject"; $Cmd = "$Ue\Engine\Binaries\Win64\UnrealEditor-Cmd.exe"
function Run($exe, $a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "失敗（$LASTEXITCODE）：$exe" } }
if (!(Test-Path $Proj)) { throw "找不到 $Proj：先 git worktree add $Wt" }
New-Item -ItemType Directory -Force $Out | Out-Null

if ($Step -in "sync", "all") {
  if (!(Test-Path "$From\ue\Content\AzrWeather\Maps\WeatherLab.umap")) { throw "找不到電腦版的內容：$From\ue\Content\AzrWeather" }
  # /XO：只補新的；不用 /MIR，免得刪到這邊自己建的標籤
  robocopy "$From\ue\Content\AzrWeather" "$Wt\ue\Content\AzrWeather" /E /XO /XD Local /NFL /NDL /NJH /NP; if ($LASTEXITCODE -ge 8) { throw "複製內容失敗（$LASTEXITCODE）" }
}
if ($Step -in "content", "all") {
  # 編輯器模組要先編過，建材質的腳本才找得到遊戲模式
  Run "$Ue\Engine\Build\BatchFiles\Build.bat" @("AzureRequiemEditor", "Win64", "Development", "-Project=$Proj", "-WaitMutex")
  $env:AZR_GROVE_LOD_DIR = "$Out\grove_lods"
  Run "python" @("$Wt\tools\ue\mobile\make_grove_lods.py", $env:AZR_GROVE_LOD_DIR)      # 遠看用的樹（手機沒有 Nanite）；要 numpy
  Run $Cmd @($Proj, "-ExecutePythonScript=$Wt\ue\Scripts\build_mobile_content.py", "-unattended", "-nosplash", "-RenderOffscreen")
  if (!(Test-Path "$Wt\ue\Content\AzrMobile\Maps\MobileFly.umap")) { throw "沒有建出手機版的地圖，看上面的【失敗】" }
}
if ($Step -eq "preview") {
  # 電腦上走一遍流程（電腦版畫面＋觸控介面，不連網，讀 $Assets；內容直接用專案裡的）。視窗放第二畫面下半部：座標照當時的螢幕配置給
  Start-Process "$Ue\Engine\Binaries\Win64\UnrealEditor.exe" -ArgumentList "`"$Proj`"", "/Game/AzrMobile/Maps/MobileFly", "-game", "-AzrTouch", "-windowed", "-ResX=1280", "-ResY=590", "-AzrMobileLocal=$Assets"
}
if ($Step -in "apk", "all") {
  if (!(Test-Path "$Sdk\ndk") -or !(Test-Path "$Jdk\bin\java.exe")) { throw "Android 工具還沒裝好：$Sdk、$Jdk" }
  $env:ANDROID_HOME = $Sdk; $env:JAVA_HOME = $Jdk; $env:NDKROOT = (Get-ChildItem "$Sdk\ndk" -Directory | Where-Object Name -like "27.*" | Select-Object -First 1).FullName; $env:NDK_ROOT = $env:NDKROOT
  # Development：第一次在真機跑，出錯時才有記錄檔可以看；不加 -distribution：用 Android 的除錯金鑰簽，可以直接安裝，不能上架 Play 商店
  Run "$Ue\Engine\Build\BatchFiles\RunUAT.bat" @("BuildCookRun", "-project=$Proj", "-target=AzureRequiem", "-platform=Android", "-cookflavor=ASTC", "-clientconfig=Development", "-build", "-cook", "-map=/Game/AzrMobile/Maps/MobileFly+/Game/AzrWeather/Maps/WeatherLab", "-stage", "-pak", "-manifests", "-package", "-archive", "-archivedirectory=$Out\apk", "-noP4", "-unattended", "-utf8output", "-nocompileeditor")
  Get-ChildItem "$Out\apk" -Recurse -Filter *.apk | ForEach-Object { "{0}  {1:N1} MB  {2}" -f $_.FullName, ($_.Length / 1MB), (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower() }
  $Paks = "$Wt\ue\Saved\StagedBuilds\Android_ASTC\AzureRequiem\Content\Paks"
  if (!(Test-Path "$Paks\pakchunk1*.pak")) { throw "沒有切出 chunk 1，內容全在 APK 裡：看 PAL_AzrMobileChunk 有沒有建" }
  if (Test-Path "$Assets\*") { Rename-Item $Assets ("assets_old_" + (Get-Date -Format "MMdd_HHmmss")) }
  $Rock = "$Wt\ue\Content\AzrWeather\Ground\rock_height.bin"; if (!(Test-Path $Rock)) { $Rock = "-" }
  Run "python" @("-I", "$Wt\tools\ue\mobile\collect_paks.py", $Paks, $Islands, $Rock, $Assets, $Ver)
}
