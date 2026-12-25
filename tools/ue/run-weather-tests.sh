#!/bin/sh
# AzrWeather 純 C++ 部分的單元測試（雲端或任何有 g++ 的機器；不需要 UE）
# 用法：sh tools/ue/run-weather-tests.sh <暫存資料夾>
set -e
OUT="${1:?請給暫存資料夾}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
mkdir -p "$OUT"
INC="$ROOT/ue/Source/AzrWeather/Public"
SRC="$ROOT/ue/Source/AzrWeather/Private/Core"
FLAGS="-std=c++20 -O1 -Wall -Wextra -Wshadow -Wfloat-conversion -Werror"
g++ $FLAGS -I"$INC" "$ROOT/tools/ue/weather_sunmoon_test.cpp" "$SRC/AzrSunMoon.cpp" -o "$OUT/weather_sunmoon_test"
g++ $FLAGS -I"$INC" "$ROOT/tools/ue/weather_drone_test.cpp" "$SRC/AzrDroneCore.cpp" -o "$OUT/weather_drone_test"
g++ $FLAGS -I"$INC" "$ROOT/tools/ue/weather_params_test.cpp" "$SRC/AzrWeatherParams.cpp" "$SRC/AzrJsonLite.cpp" "$SRC/AzrWeatherMpc.cpp" \
  "$SRC/AzrShotList.cpp" "$SRC/AzrSunMoon.cpp" "$SRC/AzrDroneCore.cpp" "$SRC/AzrWebSky.cpp" -o "$OUT/weather_params_test"
g++ $FLAGS -I"$INC" "$ROOT/tools/ue/sky_variation_test.cpp" "$SRC/AzrWeatherParams.cpp" "$SRC/AzrJsonLite.cpp" "$SRC/AzrSunMoon.cpp" -o "$OUT/sky_variation_test"
g++ $FLAGS -I"$INC" "$ROOT/tools/ue/dusk_keys_test.cpp" "$SRC/AzrDuskKeys.cpp" "$SRC/AzrWeatherParams.cpp" "$SRC/AzrJsonLite.cpp" "$SRC/AzrSunMoon.cpp" -o "$OUT/dusk_keys_test"
g++ $FLAGS -I"$INC" -I"$ROOT/ue/Source/AzrWeather" "$ROOT/tools/ue/mobile/mobile_core_test.cpp" "$ROOT/ue/Source/AzrWeather/Mobile/AzrMobileCore.cpp" "$SRC/AzrJsonLite.cpp" "$SRC/AzrSunMoon.cpp" -o "$OUT/mobile_core_test"
rc=0
for t in weather_sunmoon_test weather_drone_test weather_params_test sky_variation_test dusk_keys_test mobile_core_test; do
  if "$OUT/$t" "$ROOT" > "$OUT/$t.log" 2>&1; then echo "$t: $(tail -1 "$OUT/$t.log")"
  else echo "$t 失敗：" ; grep FAIL "$OUT/$t.log" || tail -5 "$OUT/$t.log"; rc=1; fi
done
exit $rc
