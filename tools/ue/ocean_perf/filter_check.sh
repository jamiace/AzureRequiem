#!/bin/sh
# 海面浪紋漏掉的起伏（說明在 filter_check.cpp）。用法（repo 根目錄）：sh tools/ue/ocean_perf/filter_check.sh <暫存資料夾>（先跑過 skip_check.sh 的同一個資料夾）
set -e
OUT="$1"; [ -f "$OUT/tex/B2.raw" ] || { echo "先跑 sh tools/ue/ocean_perf/skip_check.sh <同一個暫存資料夾>"; exit 2; }
g++ -std=c++17 -O2 -w -I"$OUT" -Itools/ue -Itools/ue/ocean_perf tools/ue/ocean_perf/filter_check.cpp ue/Source/AzrWeather/Ground/AzrGroundCore.cpp -o "$OUT/filter_check"
"$OUT/filter_check" "$OUT/tex" 122 40 & "$OUT/filter_check" "$OUT/tex" 914 40 > "$OUT/f2.txt" & wait; cat "$OUT/f2.txt"
