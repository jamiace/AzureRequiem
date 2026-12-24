"""日落時靠海平線那片海的顏色怎麼跟著太陽高度、空氣透視倍率變（現行導演程式的日落設定 對 09 這組）"""
import json
import os
import numpy as np
from ue_sky import Sky, sea_radiance
from fit import SUN, LUM


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def current(el, ap):
    """分支 e563977 的 AzrWeatherDirector.cpp：晴天布局天空，太陽高度 el"""
    lift = (1 - ss(7, 18, el)) * ss(-6, 0, el); low = np.clip(1 - abs(el + 1) / 7, 0, 1)
    ev = 3 * ss(0, 1, (6 - el) / 10) - 0.5 * ss(0, 1, -el / 4)
    c = np.array([SUN[0] * (1 - .45 * low), SUN[1] * (1 + .62 * low), SUN[2] * (1 + 1.9 * low)])
    return {"SunElevationDeg": el, "DirectionalLight": {"Intensity": 120000 / LUM, "LightColor": c.tolist()},
            "SkyAtmosphere": {"RayleighScatteringScale": .0331 + (.056 - .0331) * lift, "MieScatteringScale": max(.0015, .05 * low), "MieAbsorptionScale": .0015 / 9,
                              "OtherAbsorptionScale": .001881 + (.0054 + .0012 * np.clip((el - 4) / 2, 0, 1) - .001881) * lift,
                              "SkyAndAerialPerspectiveLuminanceFactor": [1.1703, 1.0193, .9825], "AerialPespectiveViewDistanceScale": ap},
            "Material": {"OceanReflection": .4 * (1 + 2.3 * lift)},
            "PostProcess": {"AutoExposureBias": -.47 + 1.25 * lift + 1.35 * ev, "ColorSaturation": 1.38 * (1 - .15 * low), "ColorContrast": 1.22 + (1.0 - 1.22) * lift,
                            "ColorSaturationHighlights": 1 - .5 * low, "ColorCorrectionHighlightsMin": .5 - .25 * low, "ExpandGamut": 1 - low}}


r09 = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "recipes/sunset_09_purple_orange.json")))
print("| 設定 | 太陽 | 海平線天空 | 海 50 km 附近 | 海 20 km 附近 | 海 7 km 附近 |\n|---|---|---|---|---|---|")
for name in ("現行 空氣透視 0.09（0.6×0.15）", "現行 改 1.0", "09 這組（0.99）"):
    for el in (8, 6, 4, 3, 2, 1, 0):
        p = {**r09, "SunElevationDeg": el} if name[:2] == "09" else current(el, .09 if "0.09" in name else 1.0)
        s = Sky(p); q = lambda L: str(tuple(int(v) for v in s.display(L) * 255))
        dep = [np.degrees(.3 / d + d / 2 / 6360) for d in (50, 20, 7)]
        print(f"| {name} | {el}° | {q(s.sky(40, .3))} | " + " | ".join(q(sea_radiance(s, 40, d)) for d in dep) + " |")
