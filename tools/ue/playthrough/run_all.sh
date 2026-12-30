#!/bin/bash
# run_all.sh <play 執行檔> <islands 資料夾> <repo> <voice.bin> <輸出資料夾> [場數]：各關 × 各難度 × 四種打法，一起跑
P=$1; I=$2; R=$3; V=$4; O=$5; N=${6:-12}; mkdir -p "$O"; rm -f "$O"/*.json
{ for m in D01 D02; do for d in easy normal hard ace; do echo "$m win $d 1 $N"; echo "$m die $d 1 4"; done; echo "$m away normal 1 4"; echo "$m restart normal 1 6"; done; } | xargs -P "$(nproc)" -L1 sh -c 'timeout 240 "$0" "$1" "$2" "$3" $5 $6 $7 $8 $9 40 > "$4/$5_$6_$7.json" || echo "結束碼不是 0：$5 $6 $7"' "$P" "$I" "$R" "$V" "$O"
