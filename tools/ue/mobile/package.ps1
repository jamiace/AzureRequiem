# 手機版打包（ROG 上跑；先裝好 Android 工具，見 ue/docs/mobile-version.md）。只動 $Wt、$Out 兩個資料夾，不碰別人的工作樹。
#   powershell -ExecutionPolicy Bypass -File tools\ue\mobile\package.ps1 [-Step content|preview|apk|all]
param(
  [string]$Step = "all",
  [string]$Ue = "$env:USERPROFILE\Epic Games\UE_5.9",
  [string]$Wt = "D:\Azure_Unreal\mobile_wt",
  [string]$Out = "D:\azr_store\mobile_out",
  [string]$Sdk = "D:\azr_store\android\sdk",
  [string]$Jdk = "D:\azr_store\android\jdk21",
  [string]$Assets = "D:\azr_store\mobile_out\assets"
)
$ErrorActionPreference = "Stop"
$Proj = "$Wt\ue\AzureRequiem.uproject"; $Cmd = "$Ue\Engine\Binaries\Win64\UnrealEditor-Cmd.exe"
function Run($exe, $a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "失敗（$LASTEXITCODE）：$exe" } }
if (!(Test-Path $Proj)) { throw "找不到 $Proj：先 git worktree add $Wt" }
New-Item -ItemType Directory -Force $Out | Out-Null

if ($Step -in "content", "all") {
  # 編輯器模組要先編過，建材質的腳本才找得到遊戲模式
  Run "$Ue\Engine\Build\BatchFiles\Build.bat" @("AzureRequiemEditor", "Win64", "Development", "-Project=$Proj", "-WaitMutex")
  Run $Cmd @($Proj, "-run=pythonscript", "-script=$Wt\ue\Scripts\build_mobile_content.py", "-unattended", "-nosplash", "-nullrhi")
  if (!(Test-Path "$Wt\ue\Content\AzrMobile\Maps\MobileFly.umap")) { throw "沒有建出手機版的地圖，看上面的【失敗】" }
}
if ($Step -eq "preview") {
  # 電腦上用手機的著色層級預覽（不連網，讀 $Assets）。視窗放第二畫面下半部：座標照當時的螢幕配置給
  Start-Process "$Ue\Engine\Binaries\Win64\UnrealEditor.exe" -ArgumentList "`"$Proj`"", "/Game/AzrMobile/Maps/MobileFly", "-game", "-windowed", "-ResX=1280", "-ResY=590", "-featureleveles31", "-AzrMobileLocal=$Assets"
}
if ($Step -in "apk", "all") {
  if (!(Test-Path "$Sdk\ndk") -or !(Test-Path "$Jdk\bin\java.exe")) { throw "Android 工具還沒裝好：$Sdk、$Jdk" }
  $env:ANDROID_HOME = $Sdk; $env:JAVA_HOME = $Jdk; $env:NDKROOT = (Get-ChildItem "$Sdk\ndk" -Directory | Where-Object Name -like "27.*" | Select-Object -First 1).FullName; $env:NDK_ROOT = $env:NDKROOT
  # Shipping、不加 -distribution：用 Android 的除錯金鑰簽，可以直接安裝，不能上架 Play 商店
  Run "$Ue\Engine\Build\BatchFiles\RunUAT.bat" @("BuildCookRun", "-project=$Proj", "-target=AzureRequiem", "-platform=Android", "-cookflavor=ASTC", "-clientconfig=Shipping", "-build", "-cook", "-map=/Game/AzrMobile/Maps/MobileFly", "-stage", "-pak", "-package", "-archive", "-archivedirectory=$Out\apk", "-noP4", "-unattended", "-utf8output", "-nocompileeditor")
  Get-ChildItem "$Out\apk" -Recurse -Filter *.apk | ForEach-Object { "{0}  {1:N1} MB  {2}" -f $_.FullName, ($_.Length / 1MB), (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower() }
}
