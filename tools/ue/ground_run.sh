#!/bin/sh
# UE 天氣實驗室地面參考（ue/Source/AzrWeather/Ground/AzrGroundCore.*）的單元測試：g++ 編譯、執行。全部通過結束碼 0。
#   用法（在 repo 根目錄）：sh tools/ue/ground_run.sh <暫存資料夾>（用完自己刪）
#   需要：g++（C++17）。不需要 node、不需要真的 islands.bin（測試自己產生合成資料）
set -e
OUT="$1"
[ -n "$OUT" ] || { echo "用法：sh tools/ue/ground_run.sh <暫存資料夾>"; exit 2; }
mkdir -p "$OUT"
S=ue/Source/AzureRequiem/Sim
GR=ue/Source/AzrWeather/Ground
CXX="${CXX:-g++} -std=c++17 -Wall -Wextra -Wshadow -O2"
echo "== 編譯（-Wshadow：UE 把變數遮蔽當錯誤）"
$CXX -Werror -c $GR/AzrGroundCore.cpp -o "$OUT/core.o"
printf '#include "%s"\n' "$PWD/$GR/AzrGroundCore.h" > "$OUT/hdr.cpp"; $CXX -Werror -fsyntax-only "$OUT/hdr.cpp"
$CXX tools/ue/ground_test.cpp "$OUT/core.o" $S/AzrTerrain.cpp $S/AzrSimData.cpp $S/AzrJson.cpp -o "$OUT/groundtest"
echo "== 執行"
"$OUT/groundtest" ue/Shaders/AzrOcean.ush
echo "== 著色器 AzrOcean.ush、AzrHaze.ush 當 C++ 編譯、測試"
sed -E -e '/^#include/d' -e 's/\.xy\b/.xy()/g' -e 's/\.rgb\b/.xyz()/g' -e 's/\.a\b/.w/g' -e 's/\.rg\b/.xy()/g' -e 's/\.r\b/.x/g' -e 's/\bout (float[234]?) /\1\& /g' ue/Shaders/AzrOcean.ush > "$OUT/AzrOcean_cpu.h"
sed -E -e '/^#include/d' -e 's/\.xy\b/.xy()/g' -e 's/\.rgb\b/.xyz()/g' -e 's/\.a\b/.w/g' -e 's/\.rg\b/.xy()/g' -e 's/\.r\b/.x/g' -e 's/\bout (float[234]?) /\1\& /g' ue/Shaders/AzrHaze.ush > "$OUT/AzrHaze_cpu.h"
cp ue/Shaders/AzrFarBend.ush "$OUT/AzrFarBend_cpu.h"
$CXX -Wno-unused-function -I"$OUT" -Itools/ue tools/ue/ground_shader_test.cpp -o "$OUT/shadertest"
"$OUT/shadertest"
echo "== 新海面 OceanV2：C++ 核心（頻譜、增益、白浪、岸邊距離場）"
$CXX tools/ue/ocean_v2_test.cpp "$OUT/core.o" -o "$OUT/v2test"
"$OUT/v2test" ue/Shaders/AzrOceanV2.ush
echo "== 新海面 OceanV2：著色器 AzrOceanV2.ush 當 C++ 編譯、測試（合成貼圖）"
sed -E -e 's|\[branch\]||g' -e '/^#include/d' -e 's/\.xy\b/.xy()/g' -e 's/\.xyz\b/.xyz()/g' -e 's/\.rgb\b/.xyz()/g' -e 's/\.a\b/.w/g' -e 's/\.rg\b/.xy()/g' -e 's/\.r\b/.x/g' -e 's/\bout (float[234]?) /\1\& /g' ue/Shaders/AzrOceanV2.ush > "$OUT/AzrOceanV2_cpu.h"
$CXX -Wno-unused-function -I"$OUT" -Itools/ue tools/ue/ocean_v2_shader_test.cpp -o "$OUT/v2shadertest"
"$OUT/v2shadertest"
echo "== 新海面 OceanV2：烘焙工具自我檢查、.ush 常數比對（需要 python3＋numpy）"
if python3 -c "import numpy" 2>/dev/null; then
  python3 -I tools/ue/ocean_v2_bake.py --selftest
  python3 -I tools/ue/ocean_v2_bake.py --check-ush ue/Shaders/AzrOceanV2.ush
else
  echo "（沒有 numpy：跳過烘焙工具的檢查；ROG 上烘焙前請先 pip install numpy 再跑一次）"
fi
echo "== 遠處下彎：海面、物體、雲的彎法一致，材質都有接（tools/ue/far_bend_check.py）"
python3 tools/ue/far_bend_check.py
