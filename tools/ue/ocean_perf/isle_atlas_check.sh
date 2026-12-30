#!/bin/sh
# 好幾座島拼成一張圖（岸邊距離場、倒影山高表、影子圖）離線核對：真正的著色器和真正的拼圖程式當 C++ 編譯，和「每座島各用自己那張」逐點比。
# 用法（repo 根目錄）：sh tools/ue/ocean_perf/isle_atlas_check.sh <暫存資料夾> <高度圖檔> [第幾關，預設 1]。約 1 分鐘
set -e
OUT="$1"; mkdir -p "$OUT"
conv() { sed -E -e '/^#include/d' -e '/^#pragma/d' -e 's/\.xyz\b/.xyz()/g' -e 's/\.xy\b/.xy()/g' -e 's/\.zw\b/.zw()/g' -e 's/\.rgb\b/.xyz()/g' -e 's/\.a\b/.w/g' -e 's/\.rg\b/.xy()/g' -e 's/\.r\b/.x/g' -e 's/\bout (float[234]?) /\1\& /g' -e 's/\[(branch|loop|unroll)\]//g' "$1"; }
conv ue/Shaders/AzrOcean.ush > "$OUT/AzrOcean_cpu.h"
conv ue/Shaders/AzrOceanV2.ush | sed -e 's/Texture2D \([A-Z]\)/const Texture2D\& \1/g' > "$OUT/AzrOceanV2_isle.h"
conv ue/Shaders/AzrIsleShadow.ush | sed -E -e '/^\/\/ 核爆的光/,$d' -e 's/View\.SharedBilinearClampedSampler/g_s/g' -e 's/return -128\.0/return float2(-128.0, -128.0)/' -e 's/Ax\.zw\(\)/float2(Ax.z, Ax.w)/g' -e 's/clamp\(float2\(U, V\), Lo, 1\.0 - Lo\)/float2(clamp(U, Lo, 1.0 - Lo), clamp(V, Lo, 1.0 - Lo))/' -e 's/uint Wd/unsigned Wd/' -e 's/Texture2D ([A-Z])/const Texture2D\& \1/g' > "$OUT/AzrIsleShadow_cpu.h"
g++ -std=c++17 -O2 -w -pthread -I"$OUT" -Itools/ue -Itools/ue/ocean_perf -Iue/Source/AzrWeather/Public tools/ue/ocean_perf/isle_atlas_check.cpp ue/Source/AzrWeather/Ground/AzrGroundCore.cpp ue/Source/AzrWeather/Private/Core/AzrIslandShadow.cpp -o "$OUT/isle_atlas_check"
"$OUT/isle_atlas_check" "$2" "${3:-1}"
