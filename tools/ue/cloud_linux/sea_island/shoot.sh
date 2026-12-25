#!/bin/bash
# shoot.sh <名稱> <拍照單> <寬> <高> [額外參數…]；環境變數 SM=-sm5|-sm6，LITE=1 關 Lumen／虛擬陰影／距離場
n=$1; s=$2; w=$3; h=$4; shift 4; O=/opt/azr/out/$n; mkdir -p $O; chown ue $O
R="[/Script/Engine.RendererSettings]"; X="-ini:Engine:[DevOptions.Shaders]:bAllowAsynchronousShaderCompiling=False"
[ "${LITE:-1}" = 1 ] && X="$X,$R:r.DynamicGlobalIlluminationMethod=0,$R:r.ReflectionMethod=0,$R:r.Shadow.Virtual.Enable=0,$R:r.GenerateMeshDistanceFields=False"
[ -n "$INI" ] && X="$X,$INI"
X="$X,[ConsoleVariables]:azr.IslandFile=/data/src/islands_soft.bin"
t0=$(date +%s)
/home/user/w/asue.sh VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json /opt/ue5/Engine/Binaries/Linux/UnrealEditor ${PROJ:-/data/proj}/ue/AzureRequiem.uproject -game -RenderOffScreen -AllowSoftwareRendering -vulkan ${SM:--sm5} -ResX=$w -ResY=$h -ForceRes -unattended -nosound -nosplash -UseFixedTimeStep -FPS=30 "-AzrShots=$s" "-AzrShotDir=$O" "-ddc=(EnginePak=InstalledEnginePak,Local)" -LocalDataCachePath=/opt/azr/ddc -stdout -FullStdOutLogOutput "$X" "$@" > /data/log/shot_$n.txt 2>&1
echo "$n rc=$? $(( $(date +%s)-t0 ))s"; grep -E "已拍|逾時|Fatal|Assertion|LogAzrIsland|LogAzrOcean|Out of memory" /data/log/shot_$n.txt | cut -c1-220 | head -20
