#!/bin/bash
# shoot.sh <uproject> <拍照單.json> <輸出資料夾> [其他參數…]：用遊戲自己的自動截圖拍
P=$1; S=$2; O=$3; shift 3; mkdir -p "$O"
export XDG_RUNTIME_DIR=/tmp/xr VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json; unset GHCR_TOKEN
R="[/Script/Engine.RendererSettings]"
exec /opt/ue5/Engine/Binaries/Linux/UnrealEditor "$P" -game -RenderOffScreen -AllowSoftwareRendering -vulkan -sm5 -ResX=640 -ResY=360 -ForceRes -unattended -nosound -nosplash -UseFixedTimeStep -FPS=30 "-AzrShots=$S" "-AzrShotDir=$O" "-ddc=(EnginePak=InstalledEnginePak,Local)" -LocalDataCachePath=/opt/azr/ddc -stdout -FullStdOutLogOutput "-ini:Engine:[DevOptions.Shaders]:bAllowAsynchronousShaderCompiling=False,$R:r.DynamicGlobalIlluminationMethod=0,$R:r.ReflectionMethod=0,$R:r.Shadow.Virtual.Enable=0,$R:r.GenerateMeshDistanceFields=False" "$@"
