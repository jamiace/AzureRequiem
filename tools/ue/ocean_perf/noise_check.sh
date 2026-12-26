#!/bin/sh
# 浪紋雜訊查表（azr.OceanNoise 1）和現算（0）逐點比：真正的 AzrOceanV2.ush 當 C++ 編譯，查表那邊照顯示卡的精度（16 位元、內插比例 8 位元）。數的是次數，不是毫秒。約 10 秒
# 用法（repo 根目錄）：sh tools/ue/ocean_perf/noise_check.sh <暫存資料夾>
set -e
OUT="$1"; [ -n "$OUT" ] || { echo "用法：sh tools/ue/ocean_perf/noise_check.sh <暫存資料夾>"; exit 2; }; mkdir -p "$OUT"
conv() { sed -E -e 's/\[branch\]//g' -e 's/\[loop\]//g' -e '/^#include/d' -e 's/\.xy\b/.xy()/g' -e 's/\.xyz\b/.xyz()/g' -e 's/\.rgb\b/.xyz()/g' -e 's/\.a\b/.w/g' -e 's/\.rg\b/.xy()/g' -e 's/\.r\b/.x/g' -e 's/\bout (float[234]?) /\1\& /g' "$1"; }
{ [ ! -f ue/Shaders/AzrFarBend.ush ] || conv ue/Shaders/AzrFarBend.ush; conv ue/Shaders/AzrOcean.ush; } > "$OUT/AzrOcean_cpu.h"
conv ue/Shaders/AzrOceanV2.ush | sed -e 's/Texture2D NT/const NoiseTex\& NT/g' -e 's/^\ti -= floor(i \/ 289.0) \* 289.0; float a =/\tg_hash++; &/' > "$OUT/AzrOceanV2_noise.h"
g++ -std=c++17 -O2 -march=native -w -I"$OUT" -Itools/ue tools/ue/ocean_perf/noise_check.cpp ue/Source/AzrWeather/Ground/AzrGroundCore.cpp -o "$OUT/noise_check"
"$OUT/noise_check"
