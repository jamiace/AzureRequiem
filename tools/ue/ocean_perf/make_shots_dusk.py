# -*- coding: utf-8 -*-
"""日落太陽倒影、海的省法並排：產生 ROG 拍照單。用法：python make_shots_dusk.py <雲_公平比較_拍照單.json> <輸出.json>
同一格十種：skytab＝天空小圖；isletab＝島的山高表；both＝兩項都開；filter＝濾波；tex＝浪紋讀貼圖；pure＝白天不染色；nocloud＝倒影裡沒有雲（海上的雲影照舊）；density＝倒影的雲只查密度。天空 2、3 請用 -AzrSkySet=2、3 各再跑一次"""
import copy, json, sys

CAMS = [      # 名稱、北 東 高（公尺）、方位、俯仰、垂直視野、時刻
    ("dusk_122m", (-4064, -40000, 122), 262, 0, 60, 17.8333),
    ("dusk_122m_down", (-4064, -40000, 122), 262, -14, 60, 17.8333),
    ("dusk_900m", (-4064, -40000, 900), 262, -14, 60, 17.8333),
    ("dusk_3048m", (-4064, -40000, 3048), 262, -14, 60, 17.8333),
    ("dusk_side", (-4064, -40000, 122), 300, -4, 60, 17.8333),
    ("dusk_isle", (-4064, -40000, 122), 88, -4, 60, 17.8333),
    ("night_moon", (-24064, -40000, 300), 96, -2, 60, 20.1667),
    ("day_122m", (-4064, -40000, 122), 262, -6, 60, 15.8),
]
ITEMS = [("base", {}), ("skytab", {"azr.OceanSkyTab": 1}), ("isletab", {"azr.OceanIsleTab": 1, "azr.OceanSkip": 2}), ("both", {"azr.OceanSkyTab": 1, "azr.OceanIsleTab": 1, "azr.OceanSkip": 2}),
         ("filter", {"azr.OceanFilter": 1}), ("tex", {"azr.OceanTex": 1}), ("pure", {"azr.OceanPure": 1}), ("nocloud", {"azr.CloudPass.SkyCapture": 2}), ("density", {"azr.CloudPass.SkyCoarse": 2}), ("base_again", {})]
BASE = {"azr.TrueSun": 1, "azr.CloudPass.Fast": 2, "azr.OceanOff": 0, "azr.OceanMesh": 1, "azr.OceanSkip": 1, "azr.OceanPath": 0, "azr.OceanTex": 0, "azr.OceanSkyTab": 0, "azr.OceanIsleTab": 0, "azr.OceanPure": 0, "azr.OceanFilter": 0, "azr.CloudPass.SkyCapture": 1, "azr.CloudPass.SkyCoarse": 1}
src = json.load(open(sys.argv[1], encoding="utf-8")); ref = next(s for s in src["shots"] if s["name"] == "ok_island__own_quarter_fast")
shots = []
for cam, pos, yaw, pitch, fov, hour in CAMS:
    for item, cv in ITEMS:
        s = copy.deepcopy(ref); s.pop("check", None)
        s.update(name="%s__%s" % (cam, item), label="%s__%s" % (cam, item), pos_ft=[round(v / 0.3048) for v in pos], yaw=yaw, pitch=pitch, vfov=fov, time=hour, ocean_time=100, exec=["profilegpu"])
        s["cvars"].update(BASE); s["cvars"].update(cv); shots.append(s)
out = {k: v for k, v in src.items() if k != "shots"}; out.update(settle_frames=240, settle_seconds=6, shots=shots)
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=1); print("%d 張" % len(shots))
