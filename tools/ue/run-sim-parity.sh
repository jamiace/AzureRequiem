#!/bin/sh
# UE 移植（邏輯）：匯出網頁版參考值 → 編譯 C++ 比對程式 → 逐項比對。全部通過結束碼 0。
#   用法（在 repo 根目錄）：sh tools/ue/run-sim-parity.sh <暫存資料夾>
#   需要：node（repo 的 node_modules 裡有 esbuild）、g++（C++17）。暫存資料夾用完自己刪
set -e
OUT="$1"
[ -n "$OUT" ] || { echo "用法：sh tools/ue/run-sim-parity.sh <暫存資料夾>"; exit 2; }
mkdir -p "$OUT"
S=ue/Source/AzureRequiem/Sim
CXX="${CXX:-g++} -std=c++17 -Wall -Wextra -O2"
echo "== 匯出參考值（資料表會重新產生 $S/*.generated.h）"
node tools/ue/run-ts.mjs tools/ue/export-sim-data.ts "$OUT"
node tools/ue/run-ts.mjs tools/ue/export-terrain.ts "$OUT"
node tools/ue/run-ts.mjs tools/ue/export-aircraft.ts "$OUT"
node tools/ue/run-ts.mjs tools/ue/export-mission-script.ts "$OUT"
node tools/ue/run-ts.mjs tools/ue/export-weapons.ts "$OUT"
AZR_ROUND_MATH=1 node tools/ue/run-ts.mjs tools/ue/export-enemies.ts "$OUT"
echo "== 編譯"
$CXX tools/ue/sim_data_parity_test.cpp $S/AzrSimData.cpp $S/AzrJson.cpp -o "$OUT/dataparity"
$CXX tools/ue/terrain_parity_test.cpp $S/AzrTerrain.cpp $S/AzrSimData.cpp $S/AzrJson.cpp -o "$OUT/terrparity"
$CXX tools/ue/aircraft_parity_test.cpp $S/AzrAircraft.cpp $S/AzrWeaponSystem.cpp $S/AzrTerrain.cpp $S/AzrSimData.cpp $S/AzrJson.cpp $S/AzrFlightBridge.cpp $S/AzrSim.cpp $S/AzrSimNuke.cpp $S/AzrAIController.cpp $S/AzrAIDemo.cpp ue/Source/AzureRequiem/Flight/AzrFlightCore.cpp -o "$OUT/acparity"
$CXX tools/ue/weapon_parity_test.cpp $S/AzrSim.cpp $S/AzrSimNuke.cpp $S/AzrAIController.cpp $S/AzrAIDemo.cpp $S/AzrRange.cpp $S/AzrAircraft.cpp $S/AzrWeaponSystem.cpp $S/AzrTerrain.cpp $S/AzrSimData.cpp $S/AzrJson.cpp $S/AzrFlightBridge.cpp ue/Source/AzureRequiem/Flight/AzrFlightCore.cpp -o "$OUT/wpnparity"
WRAP=-Wl; for f in sin cos tan asin acos atan atan2 exp log pow; do WRAP="$WRAP,--wrap=$f"; done
$CXX -fno-builtin tools/ue/enemy_parity_test.cpp tools/ue/round_math.cpp $S/AzrSim.cpp $S/AzrSimNuke.cpp $S/AzrAIController.cpp $S/AzrAIDemo.cpp $S/AzrAircraft.cpp $S/AzrWeaponSystem.cpp $S/AzrTerrain.cpp $S/AzrSimData.cpp $S/AzrJson.cpp $S/AzrFlightBridge.cpp ue/Source/AzureRequiem/Flight/AzrFlightCore.cpp "$WRAP" -o "$OUT/enemyparity"
$CXX tools/ue/mission_script_parity_test.cpp $S/AzrMissionScript.cpp $S/AzrJson.cpp -o "$OUT/msparity"
echo "== 每個標頭檔單獨編譯"
for h in $S/*.h; do printf '#include "%s"\n' "$PWD/$h" > "$OUT/hdr.cpp"; $CXX -fsyntax-only "$OUT/hdr.cpp"; done
echo "== 比對"
"$OUT/dataparity" "$OUT"
"$OUT/terrparity" "$OUT"
"$OUT/acparity" "$OUT"
"$OUT/msparity" "$OUT" .
"$OUT/wpnparity" "$OUT"
"$OUT/enemyparity" "$OUT"
echo "== 全部通過"
