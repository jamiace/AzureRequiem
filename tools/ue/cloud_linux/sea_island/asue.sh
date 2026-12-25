#!/bin/bash
# 以一般使用者 ue 執行（Unreal 不准 root）；不帶任何憑證
exec runuser -u ue -- env -i HOME=/home/ue USER=ue PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 XDG_RUNTIME_DIR=/tmp/xdg-ue LP_NUM_THREADS=${LP_NUM_THREADS:-4} DOTNET_CLI_TELEMETRY_OPTOUT=1 \
 AZR_VOL_DIR=${AZR_VOL_DIR:-/data/import/cloud_vol} AZR_CLOUD_TEX_DIR=/data/import/clouds AZR_NIGHT_TEX=/data/import/sky/milky-way-eso.png AZR_REAL_TEX_DIR=/data/import/clouds_real AZR_KIT_DIR=/data/import/skykit \
 AZR_OCEAN_V2_DIR=/data/import/ocean_v2 AZR_GROVE_DIR=/data/grove AZR_ISLE_NEAR_DIR=/data/import/island_near AZR_ROCK_DIR=/data/rock AZR_STORM_DIR=/data/import/storm "$@"
