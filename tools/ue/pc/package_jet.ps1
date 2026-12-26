# 自己開 F-14 的安裝版：直接從整合用的工作樹打包（內容、程式本來就是同一版），再做成一個安裝檔。ROG 上跑。
#   powershell -ExecutionPolicy Bypass -File tools\ue\pc\package_jet.ps1 -Ver <版本>
#   這一包有導演自己的 F-14 模型，只給他自己裝，不可以放到公開下載的地方
param(
  [string]$Ver = "",
  [string]$Wt = "D:\Azure_Unreal\sky_run",      # Unreal 專案（有素材）
  [string]$Repo = "D:\Azure_Unreal\sky_wt",      # git 工作樹（有 tools、desktop）
  [string]$Ue = "$env:USERPROFILE\Epic Games\UE_5.9",
  [string]$Out = "D:\azr_store\pc_jet_out",
  [string]$Islands = "D:\azr_store\assets_source\terrain\islands_soft.bin"
)
$ErrorActionPreference = "Stop"
function Run($exe, $a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "失敗（$LASTEXITCODE）：$exe" } }
if (!$Ver) { throw "要給 -Ver（版本）" }
# 專案裡的程式、著色器、設定要和 git 同一版（DefaultEngine.ini 除外：Unreal 會自己改，不比、不印）
foreach ($D in "Source", "Shaders", "Config") { foreach ($F in git -C $Repo ls-files "ue/$D") { if ($F -like "*DefaultEngine.ini") { continue }; $A = "$Repo\$F"; $B = "$Wt\$F"; if (!(Test-Path $B) -or (Get-FileHash $A).Hash -ne (Get-FileHash $B).Hash) { throw "$F 和 git 那份不同，會新舊混在一起" } } }
$Proj = "$Wt\ue\AzureRequiem.uproject"; $C = "$Wt\ue\Content\AzrWeather"
# 程式直接從硬碟讀、打包工具不會自己帶的檔：來源、安裝版裡的位置
$Loose = @(@($Islands, "Content\AzrWeather\Ground\islands.bin"), @("$C\Ground\rock_height.bin", "Content\AzrWeather\Ground\rock_height.bin"), @("$C\F14\f14.bin", "Content\AzrWeather\F14\f14.bin"), @("$Wt\ue\Config\AzrDuskKeys.json", "Config\AzrDuskKeys.json"))
foreach ($F in @($Proj, "$C\Maps\WeatherLab.umap") + @($Loose | ForEach-Object { $_[0] })) { if (!(Test-Path $F)) { throw "少了 $F" } }
if (!(Select-String -Path "$Wt\ue\Config\DefaultEngine.ini" -Pattern "^GameDefaultMap=/Game/AzrWeather/Maps/WeatherLab" -Quiet)) { throw "DefaultEngine.ini 的 GameDefaultMap 不是 WeatherLab（Unreal 自己改過），先改回來" }
if (Test-Path "$Wt\ue\Config\Windows\WindowsEngine.ini") { throw "有空拍機版留下的 WindowsEngine.ini，會變成空拍機，先移走" }
$Dst = "$Out\$Ver"; if (Test-Path $Dst) { throw "已經有 $Dst：換一個版本，不覆蓋" }
New-Item -ItemType Directory -Force $Out | Out-Null
Run "$Ue\Engine\Build\BatchFiles\RunUAT.bat" @("BuildCookRun", "-project=$Proj", "-target=AzureRequiem", "-platform=Win64", "-clientconfig=Shipping", "-build", "-cook", "-map=/Game/AzrWeather/Maps/WeatherLab", "-stage", "-pak", "-iostore", "-compressed", "-nodebuginfo", "-applocaldirectory=$Ue\Engine\Binaries\ThirdParty\AppLocalDependencies", "-archive", "-archivedirectory=$Dst", "-noP4", "-unattended", "-utf8output")
$Game = "$Dst\Windows"; if (!(Test-Path "$Game\AzureRequiem.exe")) { throw "沒有打包出 $Game\AzureRequiem.exe" }
foreach ($P in $Loose) { $T = "$Game\AzureRequiem\" + $P[1]; New-Item -ItemType Directory -Force (Split-Path $T) | Out-Null; Copy-Item $P[0] $T }
Set-Content "$Game\版本.txt" "版本 $Ver`r`n程式 $(git -C $Repo rev-parse HEAD)" -Encoding UTF8
Run "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" @("/nologo", "/target:winexe", "/platform:anycpu", "/optimize+", "/codepage:65001", "/out:$Dst\SetupStub.exe", "/win32icon:$Repo\desktop\icon.ico", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "$Repo\tools\ue\pc\Setup.cs")
$Setup = "$Dst\AzureRequiem_SkyJet_Setup_$Ver.exe"
$P = Start-Process "$Dst\SetupStub.exe" -ArgumentList @("--pack", "`"$Game`"", "`"$Setup`"", $Ver, "AzureRequiem.exe") -Wait -PassThru      # winexe 不會讓 & 等它做完
if ($P.ExitCode -ne 0 -or !(Test-Path $Setup)) { throw "做安裝檔失敗（$($P.ExitCode)）" }
"{0:N0} MB  {1}" -f ((Get-Item $Setup).Length / 1MB), $Setup; (Get-FileHash $Setup -Algorithm SHA256).Hash
