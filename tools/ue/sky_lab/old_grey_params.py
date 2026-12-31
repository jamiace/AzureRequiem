# -*- coding: utf-8 -*-
"""以前的陰雨天當時的參數 → 遊戲切到那片天空時自動套用的表。用法：python3 old_grey_params.py <params.json> <天空第幾份> >> ue/Source/AzrWeather/Private/AzrOldGreyLooks.inc
時間、地點、品質（步數、解析度）、和天氣無關的海面設定不放，照玩家現在的。"""
import json, os, re, sys
t = open(sys.argv[1], encoding="utf-8").read().rstrip(); p = json.loads(t if t.endswith("]") else t + "]")[0]["p"]
R = os.path.dirname(os.path.abspath(__file__)) + "/../../../ue/Source/AzrWeather/Public/Core/AzrWeatherParamTable.h"
rows = re.findall(r"^\s*X\((\w+),\s*(\w+),\s*(\w+),\s*([^,]+),", open(R, encoding="utf-8").read(), re.M); out = []
for n, cat, _, fl in rows:
    if cat in ("Time", "CloudQuality") or n.startswith("SunManual") or n == "SkyLightCubemapRes" or (cat == "Ocean" and "FW" not in fl) or n in ("WeatherTransitionSec", "WeatherSkyPick", "WeatherSkySeed", "WeatherSkyBlendMin", "CloudWindKt", "CloudWindDir"): continue
    out.append("{%s, P::%s, %s}" % (sys.argv[2], n, "0" if n == "WeatherSkyAuto" else repr(p[n])))
for i in range(0, len(out), 6): print("\t" + ", ".join(out[i:i + 6]) + ",")
