#!/bin/sh
# 艦艇航跡、水花：跑網頁版的 GroundView.ts 當參考，和 Game/AzrWakeCore.h 逐值比對。用法（repo 根目錄）：sh tools/ue/ground_units/run_parity.sh <暫存資料夾>
set -e
mkdir -p "$1"; node tools/ue/run-ts.mjs tools/ue/ground_units/export_wake.ts "$1"
${CXX:-g++} -std=c++20 -Wall -Wextra -O2 tools/ue/ground_units/wake_parity_test.cpp -o "$1/wake_parity"; "$1/wake_parity" "$1/wake.txt"
