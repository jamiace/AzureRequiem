#!/bin/sh
# azr.OceanSkip 開、關的結果逐像素比（說明在 skip_check.cpp）。用法（repo 根目錄）：sh tools/ue/ocean_perf/skip_check.sh <暫存資料夾> [每個機位幾個像素]
# 需要 g++、python3＋numpy。第一次會先烘焙浪貼圖（約 1 分鐘、100 MB），暫存資料夾用完自己刪。
set -e
OUT="$1"; [ -n "$OUT" ] || { echo "用法：sh tools/ue/ocean_perf/skip_check.sh <暫存資料夾> [像素數]"; exit 2; }
mkdir -p "$OUT/tex"
[ -f "$OUT/tex/B2.raw" ] || python3 - "$OUT/tex" <<'P'
import subprocess, sys, os
sys.path.insert(0, "tools/ue"); import numpy as np, ocean_v2_bake as b
d = sys.argv[1]
if not os.path.exists(d + "/T_AzrOceanV2_B2.png"): subprocess.check_call([sys.executable, "tools/ue/ocean_v2_bake.py", d])
for c in range(3):
    for k in "AB":
        p = d + "/T_AzrOceanV2_%s%d.png" % (k, c); a = b.png16_read(p, np); n = a.shape[0] // 8      # 8×8 張切片，先往右排
        a.reshape(8, n, 8, n, 4).transpose(0, 2, 1, 3, 4).astype("<u2").tofile(d + "/%s%d.raw" % (k, c))
P
conv() { sed -E -e 's/\[branch\]//g' -e '/^#include/d' -e 's/\.xy\b/.xy()/g' -e 's/\.xyz\b/.xyz()/g' -e 's/\.rgb\b/.xyz()/g' -e 's/\.a\b/.w/g' -e 's/\.rg\b/.xy()/g' -e 's/\.r\b/.x/g' -e 's/\bout (float[234]?) /\1\& /g' "$1"; }
conv ue/Shaders/AzrOcean.ush > "$OUT/AzrOcean_cpu.h"; cp ue/Shaders/AzrFarBend.ush "$OUT/AzrFarBend_cpu.h"
conv ue/Shaders/AzrOceanV2.ush | sed -e 's/= T\([AB]\)\.SampleLevel/= (g_wave++, T\1).SampleLevel/' -e 's/^\treturn AzrV2_SkyDir(n);/\tg_sky++; return AzrV2_SkyDir(n);/' > "$OUT/AzrOceanV2_count.h"
grep -c 'g_wave++' "$OUT/AzrOceanV2_count.h" | grep -qx 2 && grep -q 'g_sky++' "$OUT/AzrOceanV2_count.h" || { echo "著色器改寫過，計數的位置要更新"; exit 2; }
g++ -std=c++17 -O2 -w -I"$OUT" -Itools/ue -Itools/ue/ocean_perf tools/ue/ocean_perf/skip_check.cpp ue/Source/AzrWeather/Ground/AzrGroundCore.cpp -o "$OUT/skip_check"
"$OUT/skip_check" "$OUT/tex" "${2:-12000}"
