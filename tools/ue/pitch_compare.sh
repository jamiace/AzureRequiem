#!/bin/sh
# 俯仰整條路兩邊比對。用法：sh tools/ue/pitch_compare.sh <暫存資料夾>（先 npm ci --ignore-scripts）
set -e; D=$1; R=$(cd "$(dirname "$0")/../.." && pwd); S=$R/ue/Source/AzureRequiem; mkdir -p "$D"; cd "$R"
node tools/ue/run-ts.mjs tools/ue/export-pitch.ts "$D"
g++ -std=c++20 -O2 -I ue/Source/AzureRequiem -I ue/Source/AzrWeather/Public tools/ue/pitch_compare.cpp "$S"/Flight/*.cpp "$S"/Input/AzrInputCore.cpp "$S"/Input/AzrSticks.cpp "$S"/Input/AzrDualSense.cpp -o "$D/pitch_compare"
"$D/pitch_compare" "$D"; python3 -I tools/ue/pitch_table.py "$D"
