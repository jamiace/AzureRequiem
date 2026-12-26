#!/bin/bash
# 中層雲往太陽的遮光，各種省法和 1,200 點的標準答案比。用法：run.sh <資料夾：shape.u8（128³ 雜訊）、Hi.u8（make_high.py 產生的 4096×4096×4）>
set -e; H=$(cd "$(dirname "$0")" && pwd); R=$H/../../../..; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/a"; n=$(grep -n '^const int N = 1024' "$R/tools/ue/sunlight/render.cpp" | cut -d: -f1); head -$((n-1)) "$R/tools/ue/sunlight/render.cpp" > "$T/a/pre.inc"; ln -s "$R/tools/ue/cloud_vol" "$T/cloud_vol"
clang++ -std=c++17 -O3 -march=native -ffast-math -w -DAZR_VOL -pthread -I"$T/a" -I"$R/ue/Shaders" -I"$R/ue/Source" "$H/mid_light.cpp" -o "$T/mid"; "$T/mid" "$1"
