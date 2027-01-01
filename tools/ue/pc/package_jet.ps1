# 自己開 F-14 的安裝版：直接從整合用的工作樹打包（內容、程式本來就是同一版），再切成下載用的分片。ROG 上跑。做法見 ue/docs/installer.md
#   powershell -ExecutionPolicy Bypass -File tools\ue\pc\package_jet.ps1 -Ver <版本>            打包＋切片＋測安裝程式
#   powershell … package_jet.ps1 -Ver <版本> -Game <已經打包好的 Windows 資料夾>                 只切片（試流程用，不開 Unreal）
#   這一包有導演自己的 F-14 模型，只給他自己裝，只能放私人 bucket（r2_ue.py 會擋公開的）
param(
  [string]$Ver = "",
  [string]$Wt = "D:\Azure_Unreal\sky_run",      # Unreal 專案（有素材）
  [string]$Repo = "D:\Azure_Unreal\sky_wt",      # git 工作樹（有 tools、desktop）
  [string]$Ue = "$env:USERPROFILE\Epic Games\UE_5.9",
  [string]$Out = "D:\Azure_Unreal\_work\pc_jet_out",
  [string]$Game = "",
  [string]$Islands = "D:\Azure_Unreal\ue_import\terrain\islands_soft.bin"
)
$ErrorActionPreference = "Stop"
$env:TEMP = $env:TMP = "D:\Azure_Unreal\_work\tmp"; New-Item -ItemType Directory -Force $env:TEMP | Out-Null      # 暫存也只准放指定的資料夾（gate.py R33）
function Run($exe, $a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "失敗（$LASTEXITCODE）：$exe" } }
if (!$Ver) { throw "要給 -Ver（版本）" }
$Dst = "$Out\$Ver"; if (Test-Path $Dst) { throw "已經有 $Dst：換一個版本，不覆蓋" }; New-Item -ItemType Directory -Force $Dst | Out-Null
if (!$Game) {
# 專案裡的程式、著色器、設定要和 git 同一版（DefaultEngine.ini 除外：Unreal 會自己改，不比、不印）
foreach ($D in "Source", "Shaders", "Config") { foreach ($F in git -C $Repo ls-files "ue/$D") { if ($F -like "*DefaultEngine.ini") { continue }; $A = "$Repo\$F"; $B = "$Wt\$F"; if (!(Test-Path $B) -or (Get-FileHash $A).Hash -ne (Get-FileHash $B).Hash) { throw "$F 和 git 那份不同，會新舊混在一起" } } }
if ((Get-FileHash "$Repo\ue\AzureRequiem.uproject").Hash -ne (Get-FileHash "$Wt\ue\AzureRequiem.uproject").Hash) { throw "AzureRequiem.uproject 和 git 那份不同（用不到的外掛會再包進去），先複製過去、重編" }
# DefaultEngine.ini 不逐字比，但 git 那份的每一行設定都要在，不然會少掉後來加的修正
$Eng = @(Get-Content "$Wt\ue\Config\DefaultEngine.ini" -Encoding UTF8 | ForEach-Object { $_.Trim() }); $Miss = @(Get-Content "$Repo\ue\Config\DefaultEngine.ini" -Encoding UTF8 | ForEach-Object { $_.Trim() } | Where-Object { $_ -and !$_.StartsWith(";") -and !($Eng -contains $_) }); if ($Miss.Count) { throw "專案的 DefaultEngine.ini 少了：$($Miss -join '、')" }
if (!(Test-Path "$Repo\ue\Source\AzureRequiem\Game\AzrLoadCore.h")) { throw "這一版還沒有讀取進度條（AzrLoadCore.h），不打包" }
Run "python" @("-X", "utf8", "-I", "$Repo\tools\ue\gate.py", "source")      # 導演定案的東西被改掉就不打包，約 3 秒（ue/docs/gate.md）
Run "python" @("-X", "utf8", "-I", "$Repo\tools\ue\gate.py", "sky", "$Wt\ue\Content\AzrWeather")      # 雲圖和程式成對，低雲的高度才對
$Proj = "$Wt\ue\AzureRequiem.uproject"; $C = "$Wt\ue\Content\AzrWeather"
# 程式直接從硬碟讀、打包工具不會自己帶的檔：來源、安裝版裡的位置
$Loose = @(@($Islands, "Content\AzrWeather\Ground\islands.bin"), @("$C\Ground\rock_height.bin", "Content\AzrWeather\Ground\rock_height.bin"), @("$C\F14\f14.bin", "Content\AzrWeather\F14\f14.bin"), @("$Wt\ue\Config\AzrDuskKeys.json", "Config\AzrDuskKeys.json"))
# 第一關另外六座島、第二關六座島：岩面（SM_AzrRock_D0x_y_00，跟著 Ground 資料夾包）和它的高度檔要成對；第二關的高度檔放在 islands.bin 旁邊
$Loose += ,@((Join-Path (Split-Path $Islands) "islands_soft_d02.bin"), "Content\AzrWeather\Ground\islands_soft_d02.bin")
foreach ($I in @(1..6 | ForEach-Object { "D01_$_" }) + @(0..5 | ForEach-Object { "D02_$_" })) { if (!(Test-Path "$C\Ground\Rock\SM_AzrRock_${I}_00.uasset")) { throw "少了島 $I 的岩面" }; $Loose += ,@("$C\Ground\rock_height_$I.bin", "Content\AzrWeather\Ground\rock_height_$I.bin") }
# 第三關的高度、屋頂、結構物、樹、路燈（AzrStage3Actor、AzrStage3Detail 用路徑讀）：DefaultGame.ini 整個 Stage3Data 資料夾一起帶，這裡逐個確認有
foreach ($B in "height", "height_far", "roofs", "solid", "trees", "lamps", "street_lamps") { $F = "$C\Stage3Data\stage3_$B.bin"; if (!(Test-Path $F) -or (Get-Item $F).Length -lt 1000) { throw "少了第三關的 stage3_$B.bin" } }
foreach ($F in @($Proj, "$C\Maps\WeatherLab.umap") + @($Loose | ForEach-Object { $_[0] })) { if (!(Test-Path $F)) { throw "少了 $F" } }
# DefaultGame.ini 說一定要帶的資料夾，少了打包工具只提醒、不會停（0.60.2 以前因此沒有聲音和配樂），所以先查
foreach ($L in Select-String -Path "$Wt\ue\Config\DefaultGame.ini" -Pattern '^\+DirectoriesToAlways(Cook|StageAsUFS)=\(Path="(/Game/)?AzrWeather/([^"]+)"\)') { $N = $L.Matches[0].Groups[3].Value; if (!(Get-ChildItem "$C\$N" -File -Recurse -ErrorAction SilentlyContinue)) { throw "少了 $N 資料夾或裡面是空的，不打包" } }
$Snd = "$C\Sound\f14_snd.bin"; if (!(Test-Path $Snd) -or (Get-Item $Snd).Length -lt 8000000) { throw "f14_snd.bin 不見了或是舊的（沒有戰鬥音效），先跑 make_sound.py" }
foreach ($F in "voice.bin", "mission-script.json", "radio-lines.json") { if (!(Test-Path "$C\Story\$F") -or (Get-Item "$C\Story\$F").Length -lt 1000) { throw "少了劇情檔 $F，先跑 tools/ue/story/make_story.py" } }
foreach ($I in 1..13) { if (!(Test-Path ("$C\Music\{0:d2}.ogg" -f $I))) { throw ("少了配樂 {0:d2}.ogg，先跑 make_ui.py" -f $I) } }
# 出擊準備頁的圖：0.61.3 以前都沒裝到這台，機體頁左邊整塊空白（導演 1/2「為啥沒有飛機」）。在共用資料夾 UE_介面/Ui，放到 Content\AzrWeather\Ui
foreach ($I in @("sortie_back", "sortie_stage") + @("fa18", "f22", "f35", "f14", "su30", "su35", "su47", "su57" | ForEach-Object { "plane_$_"; "plane_${_}_4k" })) { if (!(Test-Path "$C\Ui\$I.png")) { throw "少了出擊準備頁的圖 $I.png：把共用資料夾 UE_介面/Ui 的圖放到 $C\Ui" } }
foreach ($I in "fa18", "f22", "f35", "su30", "su35", "su47", "su57") { if (!(Get-ChildItem "$C\Planes\SM_${I}_*.uasset" -ErrorAction SilentlyContinue)) { throw "少了 $I 的模型，選了會開不出來：解開共用資料夾 UE_自機 的 Content_自機_*.tar" } }
if (!(Select-String -Path "$Wt\ue\Config\DefaultEngine.ini" -Pattern "^GameDefaultMap=/Game/AzrWeather/Maps/WeatherLab" -Quiet)) { throw "DefaultEngine.ini 的 GameDefaultMap 不是 WeatherLab（Unreal 自己改過），先改回來" }
if (Test-Path "$Wt\ue\Config\Windows\WindowsEngine.ini") { throw "有空拍機版留下的 WindowsEngine.ini，會變成空拍機，先移走" }
# 遊戲標題和暫停選單的版本讀 DefaultGame.ini 的 ProjectVersion：打包時才填，打包完照原樣放回去，不留在專案裡
$Ini = "$Wt\ue\Config\DefaultGame.ini"; $Keep = [IO.File]::ReadAllBytes($Ini); $Txt = [Text.Encoding]::UTF8.GetString($Keep); $Head = "[/Script/EngineSettings.GeneralProjectSettings]"
if ($Txt.IndexOf($Head) -lt 0 -or $Txt.Contains("ProjectVersion=")) { throw "DefaultGame.ini 的版本欄位和預期不同，先看一下" }
try {
  [IO.File]::WriteAllBytes($Ini, [Text.Encoding]::UTF8.GetBytes($Txt.Replace($Head, "$Head`r`nProjectVersion=$Ver")))
  Run "$Ue\Engine\Build\BatchFiles\RunUAT.bat" @("BuildCookRun", "-project=$Proj", "-target=AzureRequiem", "-platform=Win64", "-clientconfig=Shipping", "-build", "-cook", "-map=/Game/AzrWeather/Maps/WeatherLab", "-stage", "-pak", "-iostore", "-compressed", "-nodebuginfo", "-applocaldirectory=$Ue\Engine\Binaries\ThirdParty\AppLocalDependencies", "-archive", "-archivedirectory=$Dst", "-noP4", "-unattended", "-utf8output")
} finally { [IO.File]::WriteAllBytes($Ini, $Keep) }
$Game = "$Dst\Windows"
foreach ($P in $Loose) { $T = "$Game\AzureRequiem\" + $P[1]; New-Item -ItemType Directory -Force (Split-Path $T) | Out-Null; Copy-Item $P[0] $T }
Get-ChildItem $Game -Recurse -Filter "d3d12SDKLayers.dll" | Remove-Item -Force      # 引擎打包自己帶的除錯檔，只有開 -d3ddebug 才讀（gate.py R23 會擋）
Run "python" @("-X", "utf8", "-I", "$Repo\tools\ue\gate.py", "package", $Game)      # 真的包裡有沒有聲音、配樂、敵機，有沒有夾帶設定檔
Set-Content "$Game\版本.txt" "版本 $Ver`r`n程式 $(git -C $Repo rev-parse HEAD)" -Encoding UTF8
}
if (!(Test-Path "$Game\AzureRequiem.exe")) { throw "沒有打包出 $Game\AzureRequiem.exe" }
$Csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"; $Pc = "$Repo\tools\ue\pc"; $Ref = @("/nologo", "/platform:anycpu", "/optimize+", "/codepage:65001", "/r:System.Web.Extensions.dll", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll")
Run $Csc ($Ref + @("/target:winexe", "/out:$Dst\Setup.exe", "/win32icon:$Repo\desktop\icon.ico", "$Pc\Setup.cs"))
Run $Csc ($Ref + @("/target:exe", "/main:Make", "/out:$Dst\Make.exe", "$Pc\Setup.cs", "$Pc\Make.cs"))
Run "python" @("-I", "$Pc\test_setup.py", "$Dst\Setup.exe", "$Dst\Make.exe")      # 小檔案從頭測一遍，沒過就不切
Run "$Dst\Make.exe" @($Game, "$Dst\download", $Ver, "$Dst\Setup.exe")
"切好了：$Dst\download　下一步：python -I $Pc\r2_ue.py send $Dst\download <wrangler.js>"
