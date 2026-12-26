#!/bin/bash
# 算一串時刻的雲：build_keys.sh <雲形資料夾> <輸出> <evo> <bake_g> <t>…  每個時刻一個資料夾，離線打光直接可讀
set -euo pipefail; IN=$1; OUT=$2; EVO=$3; BG=$4; shift 4; "$EVO" "$IN" "$OUT" "$@"
for t in "$@"; do ln -sf "$IN/V.u8" "$OUT/$t/V.u8"; ln -sf "$IN/shape.u8" "$OUT/$t/shape.u8"; "$BG" "$OUT/$t"; done
