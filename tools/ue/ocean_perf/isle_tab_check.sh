#!/bin/sh
# 島倒影的山高表（azr.OceanIsleTab）離線核對：真正的 AzrOceanV2.ush 和真正的烤表程式當 C++ 編譯，用真的島，查表和「沿倒影走最多 80 步」各和很密的正解比；順便數讀圖次數。
# 用法（repo 根目錄）：sh tools/ue/ocean_perf/isle_tab_check.sh <暫存資料夾> <islands.bin> [第幾關 1] [第幾座島 0] [每邊幾格]。數的是讀圖次數，不是毫秒。約 20 秒
set -e
OUT="$1"; mkdir -p "$OUT"
conv() { sed -E -e '/^#include/d' -e 's/\.xy\b/.xy()/g' -e 's/\.xyz\b/.xyz()/g' -e 's/\.rgb\b/.xyz()/g' -e 's/\.a\b/.w/g' -e 's/\.rg\b/.xy()/g' -e 's/\.r\b/.x/g' -e 's/\bout (float[234]?) /\1\& /g' -e 's/\[(branch|loop|unroll)\]//g' "$1"; }
conv ue/Shaders/AzrOcean.ush > "$OUT/AzrOcean_cpu.h"
conv ue/Shaders/AzrOceanV2.ush | sed -e 's/^\treturn ST\.SampleLevel(SS, AzrV2_ShoreUV(uv), 0\.0);/\tg_tap++; return ST.SampleLevel(SS, AzrV2_ShoreUV(uv), 0.0);/' -e 's/Texture2D \([A-Z]\)/const Texture2D\& \1/g' -e 's/= IT\.SampleLevel/= (g_tap++, IT).SampleLevel/' > "$OUT/AzrOceanV2_isle.h"
[ "$(grep -c 'g_tap++' "$OUT/AzrOceanV2_isle.h")" = 2 ] || { echo "著色器改寫過，計數的位置要更新"; exit 2; }
g++ -std=c++17 -O2 -w -pthread -I"$OUT" -Itools/ue -Itools/ue/ocean_perf tools/ue/ocean_perf/isle_tab_check.cpp ue/Source/AzrWeather/Ground/AzrGroundCore.cpp -o "$OUT/isle_tab_check"
"$OUT/isle_tab_check" "$2" "${3:-1}" "${4:-0}" $5
