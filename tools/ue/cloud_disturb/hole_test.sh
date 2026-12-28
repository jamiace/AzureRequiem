#!/bin/sh
# 核對雲洞：左邊跑網頁版原碼，右邊跑 Unreal 用的 AzrCloudDisturb.h。用法：sh hole_test.sh <暫存資料夾>（要 git、node 22.18 以上、g++）
set -e
T="${1:?請給暫存資料夾}"; D="$(cd "$(dirname "$0")" && pwd)"; R="$(cd "$D/../../.." && pwd)"
mkdir -p "$T"; git -C "$R" show origin/main:src/render/NukeFX.ts > "$T/NukeFX.ts"
node "$D/hole_ref.mjs" "$T/NukeFX.ts" > "$T/hole.txt" 2>/dev/null
g++ -std=c++20 -O1 -Wall -Wextra -I"$R/ue/Source/AzrWeather/Public" "$D/hole_test.cpp" -o "$T/hole_test"
"$T/hole_test" "$T/hole.txt"
