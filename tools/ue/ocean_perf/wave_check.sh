#!/bin/sh
# 說明在 wave_check.cpp。用法（repo 根目錄）：sh tools/ue/ocean_perf/wave_check.sh <暫存資料夾>（先跑過 skip_check.sh、rows_check.sh 的同一個資料夾）。編好以後直接跑 <暫存資料夾>/wave_check
set -e
OUT="$1"; [ -f "$OUT/tex/B2.raw" ] && [ -f "$OUT/rows/rows.raw" ] || { echo "先跑 skip_check.sh 和 rows_check.sh（同一個暫存資料夾）"; exit 2; }
conv() { sed -E -e 's/\[branch\]//g' -e '/^#include/d' -e 's/\.xy\b/.xy()/g' -e 's/\.xyz\b/.xyz()/g' -e 's/\.rgb\b/.xyz()/g' -e 's/\.a\b/.w/g' -e 's/\.rg\b/.xy()/g' -e 's/\.r\b/.x/g' -e 's/\bout (float[234]?) /\1\& /g' "$1"; }
conv ue/Shaders/AzrOcean.ush > "$OUT/AzrOcean_cpu.h"; cp ue/Shaders/AzrFarBend.ush "$OUT/AzrFarBend_cpu.h"; conv ue/Shaders/AzrOceanV2.ush > "$OUT/AzrOceanV2_count.h"
g++ -std=c++17 -O3 -march=native -ffast-math -w -I"$OUT" -Itools/ue -Itools/ue/ocean_perf tools/ue/ocean_perf/wave_check.cpp ue/Source/AzrWeather/Ground/AzrGroundCore.cpp -o "$OUT/wave_check"
