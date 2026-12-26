# -*- coding: utf-8 -*-
"""島影子圖開關的同機位拍照單。用法：python make_shots.py <雲_公平比較_拍照單.json> <輸出.json>（來源同 island_perf/make_shots.py）"""
import copy, json, sys

M = 1 / 0.3048
CAMS = [      # 名稱、北 東 高（公尺）、方位、俯仰、時刻
    ("above1615", (4000, -6000, 3048), 200, -35, 16.25), ("high1700", (12000, -1000, 6000), 212, -38, 17.0), ("near1700", (1500, -1500, 500), 250, -8, 17.0),
    ("sea1730", (4000, 13000, 1500), 262, -9, 17.5), ("moon2100", (12000, -1000, 6000), 212, -38, 21.0),
]
src = json.load(open(sys.argv[1], encoding="utf-8")); ref = next(s for s in src["shots"] if s["name"] == "ok_island__own_quarter_fast")
shots = []
for cam, pos, yaw, pitch, hour in CAMS:
    for item in (0, 1, 2, 0):
        s = copy.deepcopy(ref); s.pop("check", None)
        name = "%s__map%d%s" % (cam, item, "_again" if len(shots) % 4 == 3 else "")
        s.update(name=name, label=name, pos_ft=[round(v * M, 1) for v in pos], yaw=yaw, pitch=pitch, vfov=55, time=hour, exec=["profilegpu"])
        s["cvars"].update({"azr.IsleShadowMap": item}); shots.append(s)
out = {k: v for k, v in src.items() if k != "shots"}; out.update(settle_frames=240, settle_seconds=6, shots=shots)
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=1); print("%d 張" % len(shots))
