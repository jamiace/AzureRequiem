#!/bin/bash
# 中層雲往太陽的遮光改讀立體圖（azr.CloudPass.MidCache），和 1,200 點的標準答案比；真正的著色器檔當 C++ 編譯。數的是誤差，不是毫秒
# 用法：run.sh <資料夾：shape.u8（128³ 雜訊）、Hi.u8（make_high.py）、Hi2.u8（make_high2.py）> [分布 1、2、3，不寫就全部]
set -e; H=$(cd "$(dirname "$0")" && pwd); R=$H/../../../..; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/a"; n=$(grep -n '^const int N = 1024' "$R/tools/ue/sunlight/render.cpp" | cut -d: -f1); head -$((n-1)) "$R/tools/ue/sunlight/render.cpp" > "$T/a/pre.inc"; ln -s "$R/tools/ue/cloud_vol" "$T/cloud_vol"
${CXX:-clang++} -std=c++17 -O3 -march=native -ffast-math -w -DAZR_VOL -pthread -I"$T/a" -I"$R/ue/Shaders" -I"$R/ue/Source" "$H/mid_light.cpp" -o "$T/mid"; for k in ${2:-1 2 3}; do "$T/mid" "$1" $k; done
