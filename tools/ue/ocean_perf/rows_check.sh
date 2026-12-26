#!/bin/sh
# 浪紋讀貼圖和現算的比對（說明在 rows_check.cpp）。用法（repo 根目錄）：sh tools/ue/ocean_perf/rows_check.sh <暫存資料夾>（先跑過 skip_check.sh 的同一個資料夾）
set -e
OUT="$1"; [ -f "$OUT/AzrOceanV2_count.h" ] || { echo "先跑 sh tools/ue/ocean_perf/skip_check.sh <同一個暫存資料夾>"; exit 2; }
python3 -I tools/ue/ocean_rows_bake.py "$OUT/rows"
python3 -I - "$OUT/rows" <<'P'
import sys
from PIL import Image
open(sys.argv[1] + "/rows.raw", "wb").write(Image.open(sys.argv[1] + "/T_AzrOceanRows.png").tobytes())
P
g++ -std=c++17 -O2 -w -I"$OUT" -Itools/ue -Itools/ue/ocean_perf tools/ue/ocean_perf/rows_check.cpp -o "$OUT/rows_check"
"$OUT/rows_check" "$OUT/rows/rows.raw" "$OUT/rows"
