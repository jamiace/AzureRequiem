#!/bin/bash
# fast.sh <記錄檔> <參數…>：不畫畫面，盡快跑（每格固定前進 1/每秒格數）
L=$1; shift; export XDG_RUNTIME_DIR=/tmp/xr; unset GHCR_TOKEN
exec /opt/ue5/Engine/Binaries/Linux/UnrealEditor /opt/azr/proj/ue/AzureRequiem.uproject -game -nullrhi -unattended -nosound -nosplash -UseFixedTimeStep "-ddc=(EnginePak=InstalledEnginePak,Local)" -LocalDataCachePath=/opt/azr/ddc -stdout -FullStdOutLogOutput "-ini:Engine:[ConsoleVariables]:azr.IslandFile=/data/src/islands_soft.bin" "-ini:Engine:[ConsoleVariables]:azr.IsleShadowMap=0" "$@" > $L 2>&1
