#!/bin/sh
# 核對煙受的光、遠方霧：左邊跑網頁版原碼，右邊跑 Unreal 用的 AzrWebSkyBlend.h。用法：sh skyblend_test.sh <暫存資料夾>（要 git、node 22.18 以上、npm、g++）
set -e
T="${1:?請給暫存資料夾}"; D="$(cd "$(dirname "$0")" && pwd)"; R="$(cd "$D/../../.." && pwd)"
mkdir -p "$T/src/render"; T="$(cd "$T" && pwd)"
for f in skyLight AtmosphereCycle; do git -C "$R" show origin/main:src/render/$f.ts | sed "s#from './AtmosphereCycle'#from './AtmosphereCycle.ts'#" > "$T/src/render/$f.ts"; done
echo '{"type":"module"}' > "$T/package.json"; cp "$D/skyblend_ref.mjs" "$T/ref.mjs"
(cd "$T" && npm i three@0.170.0 >/dev/null 2>&1 && node ref.mjs > ref.txt)
g++ -std=c++20 -Wall -Wextra -I"$R/ue/Source/AzrWeather/Public" "$D/skyblend_test.cpp" "$R/ue/Source/AzrWeather/Private/Core/AzrWebSky.cpp" -o "$T/skyblend_test"
"$T/skyblend_test" "$T/ref.txt"
