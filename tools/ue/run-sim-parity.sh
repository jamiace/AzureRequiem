#!/bin/sh
# UE 移植（邏輯）：匯出網頁版參考值 → 編譯 C++ 比對程式 → 逐項比對。全部通過結束碼 0。
#   用法（在 repo 根目錄）：sh tools/ue/run-sim-parity.sh <暫存資料夾>
#   需要：node（repo 的 node_modules 裡有 esbuild）、g++（C++17）。暫存資料夾用完自己刪
set -e
OUT="$1"
[ -n "$OUT" ] || { echo "用法：sh tools/ue/run-sim-parity.sh <暫存資料夾>"; exit 2; }
mkdir -p "$OUT"
S=ue/Source/AzureRequiem/Sim
CXX="${CXX:-g++} -std=c++17 -Wall -Wextra -O2 -DAZR_WEB_TURN"      # 轉動改照真飛機（導演 2027-01-02），跟網頁版比對時換回網頁版的轉法
echo "== 匯出參考值（資料表會重新產生 $S/*.generated.h）"
run() { node tools/ue/run-ts.mjs "tools/ue/$1.ts" "$OUT" > "$OUT/$1.log" 2>&1 || { cat "$OUT/$1.log"; return 1; }; }
node tools/ue/export-stingray-lines.mjs      # ANZU 的台詞流程表
run export-sim-data      # 先跑：後面的編譯要用它產生的標頭
for t in export-terrain export-aircraft export-mission-script export-weapons; do run $t & P="$P $!"; done
for t in export-enemies export-story export-s2; do AZR_ROUND_MATH=1 run $t & P="$P $!"; done
for k in 0 1 2 3; do (AZR_PART=$k/4 AZR_S3=1 AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-s3.ts "$OUT" > "$OUT/export-s3.$k.log" 2>&1 || { cat "$OUT/export-s3.$k.log"; exit 1; }) & P="$P $!"; done
for p in $P; do wait $p; done
cat "$OUT/export-enemies.log" "$OUT/export-story.log" "$OUT/export-s2.log" "$OUT"/export-s3.?.log | grep -v '^\[perf\]'
echo "== 編譯"
CORE="AzrSim AzrRecorder AzrSimNuke AzrAIController AzrAIDemo AzrAIStage2 AzrSimS2 AzrStingray AzrStingrayBoss AzrDirector AzrRadio AzrGround AzrMissionScript AzrHudRange AzrAircraft AzrWeaponSystem AzrTerrain AzrSimData AzrJson AzrFlightBridge AzrRange AzrM3Geo AzrPortals AzrDestruct AzrHastur AzrSimS3"
mkdir -p "$OUT/o" "$OUT/r"      # o = 一般；r = 超越函式換成 round_math（要 -fno-builtin）
{ for f in $CORE; do echo "-c $S/$f.cpp -o $OUT/o/$f.o"; echo "-fno-builtin -c $S/$f.cpp -o $OUT/r/$f.o"; done
  echo "-c ue/Source/AzureRequiem/Flight/AzrFlightCore.cpp -o $OUT/o/AzrFlightCore.o"; echo "-fno-builtin -c ue/Source/AzureRequiem/Flight/AzrFlightCore.cpp -o $OUT/r/AzrFlightCore.o"
  for t in sim_data terrain aircraft mission_script weapon; do echo "-c tools/ue/${t}_parity_test.cpp -o $OUT/$t.o"; done
  for t in enemy story s2 s3; do echo "-fno-builtin -c tools/ue/${t}_parity_test.cpp -o $OUT/$t.o"; done
  echo "-fno-builtin -c tools/ue/round_math.cpp -o $OUT/round_math.o"
} | xargs -P "$(nproc)" -I{} sh -c "$CXX {}"
WRAP=-Wl; for f in sin cos tan asin acos atan atan2 exp log pow; do WRAP="$WRAP,--wrap=$f"; done
for t in sim_data terrain aircraft mission_script weapon; do $CXX "$OUT/$t.o" "$OUT"/o/*.o -o "$OUT/$t"; done
for t in enemy story s2 s3; do $CXX "$OUT/$t.o" "$OUT/round_math.o" "$OUT"/r/*.o "$WRAP" -o "$OUT/$t"; done
echo "== 每個標頭檔單獨編譯"
ls $S/*.h | xargs -P "$(nproc)" -I{} sh -c "$CXX -fsyntax-only -x c++ {} 2>&1 | grep -v 'pragma once in main file' | grep -E 'error|warning' && exit 1 || true"
echo "== 比對"
P=""; for t in sim_data terrain aircraft mission_script weapon enemy story s2; do "$OUT/$t" "$OUT" . > "$OUT/$t.txt" 2>&1 & P="$P $t:$!"; done
for k in 0 1 2 3; do "$OUT/s3" "$OUT" . $k > "$OUT/s3.$k.txt" 2>&1 & P="$P s3.$k:$!"; done
bad=0; for q in $P; do wait "${q#*:}" || bad=1; cat "$OUT/${q%%:*}.txt"; done
[ $bad = 0 ] || { echo "== 有不符"; exit 1; }
echo "== 全部通過"
