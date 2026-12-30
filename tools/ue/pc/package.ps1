# 電腦版空拍機打包（ROG 上跑，說明見 ue/docs/pc-version.md）。只動 $Wt、$Out；Unreal 只會由這支腳本開，跑完自己結束。
#   powershell -ExecutionPolicy Bypass -File tools\ue\pc\package.ps1 -Content <整合版的 ue\Content\AzrWeather> -Commit <整合版 commit> -Ver <版本> [-Step compile|content|pack|all]
param(
  [string]$Step = "all",
  [string]$Content = "",
  [string]$Commit = "",
  [string]$Ver = "",
  [string]$Ue = "$env:USERPROFILE\Epic Games\UE_5.9",
  [string]$Wt = "D:\Azure_Unreal\_wt\pc",
  [string]$Out = "D:\Azure_Unreal\_work\pc_out",
  [string]$Islands = "D:\Azure_Unreal\ue_import\terrain\islands_soft.bin",
  [int]$Jobs = 0
)
$ErrorActionPreference = "Stop"
$env:TEMP = $env:TMP = "D:\Azure_Unreal\_work\tmp"; New-Item -ItemType Directory -Force $env:TEMP | Out-Null      # 暫存也只准放指定的資料夾（gate.py R33）
$Proj = "$Wt\ue\AzureRequiem.uproject"
function Run($exe, $a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "失敗（$LASTEXITCODE）：$exe" } }
if (!(Test-Path $Proj)) { throw "找不到 $Proj：先 git worktree add $Wt" }
New-Item -ItemType Directory -Force $Out | Out-Null

if ($Step -eq "compile") {
  # 只試編譯，不開 Unreal。編輯器和遊戲（正式版）都要過；-Jobs 限制同時編幾個檔，別人在用電腦時給小一點
  foreach ($T in @(@("AzureRequiemEditor", "Development"), @("AzureRequiem", "Shipping"))) {
    $A = @($T[0], "Win64", $T[1], "-Project=$Proj", "-WaitMutex"); if ($Jobs -gt 0) { $A += "-MaxParallelActions=$Jobs" }
    Run "$Ue\Engine\Build\BatchFiles\Build.bat" $A
  }
}
if ($Step -in "content", "all") {
  if (!$Content -or !(Test-Path "$Content\Maps\WeatherLab.umap")) { throw "-Content 要指到整合版的 ue\Content\AzrWeather（裡面要有 Maps\WeatherLab.umap）" }
  # 程式、著色器、設定要和內容同一版：工作樹裡除了 Mobile 以外，要和整合版的 commit 完全一樣
  if (!$Commit) { throw "要給 -Commit（整合版的 commit），才能核對程式和內容是同一版" }
  $Diff = git -C $Wt diff --name-only $Commit HEAD -- ue/Source ue/Shaders ue/Config ue/Scripts; if ($LASTEXITCODE -ne 0) { throw "找不到 commit $Commit" }
  $Mine = '^(ue/Source/AzrWeather/Mobile/|ue/Source/AzrWeather/AzrWeather\.Build\.cs$|ue/Source/AzrWeather/Ground/AzrIslandActor\.cpp$|ue/Config/Android/|ue/Config/DefaultGame\.ini$|ue/Shaders/AzrMobile\.ush$|ue/Scripts/build_mobile_content\.py$)'
  $Bad = @($Diff | Where-Object { $_ -notmatch $Mine }); if ($Bad.Count) { throw "這些檔和整合版 $Commit 不同，會新舊混在一起：`n" + ($Bad -join "`n") }
  if (@(git -C $Wt status --porcelain -- ue tools/ue).Count) { throw "打包工作樹有沒提交的修改" }
  # /MIR：舊版留下的內容會一起被打包，所以要完全照整合版；Local 裡的 F-14 授權沒標示，不可以帶（/XD 加 /MIR 不會刪目的地已有的，另外檢查）
  robocopy $Content "$Wt\ue\Content\AzrWeather" /MIR /XD Local /NFL /NDL /NJH /NP; if ($LASTEXITCODE -ge 8) { throw "複製內容失敗（$LASTEXITCODE）" }
  if (Test-Path "$Wt\ue\Content\AzrWeather\Local") { throw "打包工作樹裡有 Local（F-14），先拿掉" }
  $global:LASTEXITCODE = 0
}
if ($Step -in "pack", "all") {
  if (!$Ver) { throw "要給 -Ver（版本）" }
  $Rock = "$Wt\ue\Content\AzrWeather\Ground\rock_height.bin"; foreach ($F in @($Rock, $Islands, "$Wt\ue\Config\AzrDuskKeys.json")) { if (!(Test-Path $F)) { throw "少了 $F：缺它島或日落會不對，不打包" } }
  New-Item -ItemType Directory -Force "$Wt\ue\Config\Windows" | Out-Null; Copy-Item "$Wt\tools\ue\pc\WindowsEngine.ini" "$Wt\ue\Config\Windows\WindowsEngine.ini" -Force
  $Dst = "$Out\$Ver"; if (Test-Path $Dst) { throw "已經有 $Dst：換一個版本，不覆蓋" }
  # Shipping＝交給導演的那一種；-applocaldirectory＝把 Windows 執行元件放在遊戲旁邊，不用另外安裝
  Run "$Ue\Engine\Build\BatchFiles\RunUAT.bat" @("BuildCookRun", "-project=$Proj", "-target=AzureRequiem", "-platform=Win64", "-clientconfig=Shipping", "-build", "-cook", "-map=/Game/AzrWeather/Maps/WeatherLab", "-stage", "-pak", "-iostore", "-compressed", "-nodebuginfo", "-applocaldirectory=$Ue\Engine\Binaries\ThirdParty\AppLocalDependencies", "-archive", "-archivedirectory=$Dst", "-noP4", "-unattended", "-utf8output")
  $Game = "$Dst\Windows"; if (!(Test-Path "$Game\AzureRequiem.exe")) { throw "沒有打包出 $Game\AzureRequiem.exe" }
  # 程式直接從硬碟讀的三個檔，打包工具不會自己帶（路徑和 AzrMobileGameMode::StartPlay、AzrIslandActor、AzrWeatherDirector 一致）
  $G = "$Game\AzureRequiem"; New-Item -ItemType Directory -Force "$G\Content\AzrWeather\Ground", "$G\Config" | Out-Null
  Copy-Item $Islands "$G\Content\AzrWeather\Ground\islands.bin"; Copy-Item $Rock "$G\Content\AzrWeather\Ground\rock_height.bin"; Copy-Item "$Wt\ue\Config\AzrDuskKeys.json" "$G\Config\AzrDuskKeys.json"
  Set-Content "$Dst\版本.txt" "版本 $Ver`r`n整合版 $Commit`r`n打包 $(git -C $Wt rev-parse HEAD)" -Encoding UTF8
  # 下載啟動程式：用 Windows 內建的編譯器
  Run "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" @("/nologo", "/target:winexe", "/platform:anycpu", "/optimize+", "/codepage:65001", "/out:$Dst\Launcher.exe", "/win32icon:$Wt\desktop\icon.ico", "/r:System.Web.Extensions.dll", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "$Wt\tools\ue\pc\Launcher.cs")
  Run "python" @("-I", "$Wt\tools\ue\pc\make_package.py", $Game, "$Dst\download", $Ver)
  Get-ChildItem "$Game" -Recurse -File | Sort-Object Length -Descending | Select-Object -First 12 | ForEach-Object { "{0,9:N1} MB  {1}" -f ($_.Length / 1MB), $_.FullName.Substring($Game.Length + 1) }
}
