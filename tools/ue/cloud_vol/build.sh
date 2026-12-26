#!/bin/bash
# 固定立體雲一次做完：雜訊 → 烤形狀 → 離線飛行工具。用法：build.sh <資料夾> <現用R_4096.npy>。需要 clang++、numpy、Pillow、numba；約一分鐘
set -euo pipefail; cd "$(dirname "$0")"; D=$1; mkdir -p "$D" /tmp/realtex
[ -f /tmp/realtex/T_AzrRealShape_Atlas.png ] || python3 ../make_real_cloud_textures.py /tmp/realtex
python3 export_tex.py "$2" "$D"
for f in bake_towers fly; do clang++ -O3 -march=native -ffast-math -std=c++17 -pthread $f.cpp -o "$D/$f"; done
"$D/bake_towers" "$D" "$D"
