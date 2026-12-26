# -*- coding: utf-8 -*-
"""海的時間花在哪：產生 ROG 量測用的拍照單。用法：python make_shots.py <雲_公平比較_拍照單.json> <輸出.json>
天氣、雲的設定照抄輸入清單的 ok_island__own_quarter_fast，快速雲改成現在的預設（Fast 2），只加海的開關；說明見 README.md，表用 ../island_perf/report.py 做"""
import copy, json, sys

CAMS = [      # 名稱、北 東 高（呎）、方位、俯仰、垂直視野、時刻
    ("near400", (-40250, 10790, 400), 250, -15, 60, 15.8),
    ("far400", (-40250, 10790, 400), 250, 0, 60, 15.8),
    ("far3000", (-40250, 10790, 3000), 335, -4, 50, 15.8),
    ("above10k", (-40250, 10790, 10000), 250, -30, 60, 12.0),
    ("dusk400", (-40250, 10790, 400), 281, 2, 50, 17.8333),
    ("dusk7500", (-40250, 10790, 7500), 281, -8, 50, 17.8),
    ("night400", (-40250, 10790, 400), 250, -4, 60, 20.1667),
]
OFF = [("no_wave", 1), ("no_foam", 2), ("no_isle", 4), ("no_cloudshadow", 8), ("no_skylight", 16), ("no_body", 32), ("no_vertex", 64), ("all_off", 127)]      # azr.OceanOff：畫面會不對，只看毫秒
ITEMS = ([("base", {})] + [(n, {"azr.OceanOff": v}) for n, v in OFF] + [("refract_quarter", {"r.Water.SingleLayer.RefractionDownsampleFactor": 4}),
    ("save_mesh", {"azr.OceanMesh": 1}), ("save_skip", {"azr.OceanSkip": 1}), ("save_both", {"azr.OceanMesh": 1, "azr.OceanSkip": 1}), ("base_again", {})])
src = json.load(open(sys.argv[1], encoding="utf-8")); ref = next(s for s in src["shots"] if s["name"] == "ok_island__own_quarter_fast")
shots = []
for cam, pos, yaw, pitch, fov, hour in CAMS:
    for item, cv in ITEMS:
        s = copy.deepcopy(ref); s.pop("check", None)
        s.update(name="%s__%s" % (cam, item), label="%s__%s" % (cam, item), pos_ft=list(pos), yaw=yaw, pitch=pitch, vfov=fov, time=hour, ocean_time=100, exec=["profilegpu"])
        s["cvars"].update({"azr.TrueSun": 1, "azr.CloudPass.Fast": 2, "azr.OceanOff": 0, "azr.OceanMesh": 0, "azr.OceanSkip": 0, "r.Water.SingleLayer.RefractionDownsampleFactor": 1}); s["cvars"].update(cv)
        shots.append(s)
out = {k: v for k, v in src.items() if k != "shots"}; out.update(settle_frames=240, settle_seconds=6, shots=shots)
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=1); print("%d 張" % len(shots))
