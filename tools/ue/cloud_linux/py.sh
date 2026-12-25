#!/bin/bash
# py.sh <uproject> <script.py>：無介面跑建素材腳本
export XDG_RUNTIME_DIR=/tmp/xr VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json; unset GHCR_TOKEN
export AZR_CLOUD_TEX_DIR=/opt/azr/import/clouds AZR_REAL_TEX_DIR=/opt/azr/import/clouds_real AZR_KIT_DIR=/opt/azr/import/skykit AZR_VOL_DIR=${AZR_VOL_DIR:-/opt/azr/import/cloud_vol} AZR_NIGHT_TEX=/opt/azr/import/sky/milky-way-eso.png
G="-AllowCommandletRendering -RenderOffScreen -AllowSoftwareRendering -vulkan -sm5"; [ -n "$AZR_NULLRHI" ] && G="-nullrhi"      # 只匯入貼圖時不開繪圖，少佔好幾 GB
exec /opt/ue5/Engine/Binaries/Linux/UnrealEditor-Cmd "$1" -run=pythonscript -script="$2" $G -unattended -nosound -nosplash "-ddc=(EnginePak=InstalledEnginePak,Local)" -LocalDataCachePath=/opt/azr/ddc -stdout -FullStdOutLogOutput
