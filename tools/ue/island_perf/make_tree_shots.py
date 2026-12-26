# -*- coding: utf-8 -*-
"""樹改用貼圖的 ROG 拍照單：同機位、同時刻，三種各一張：多邊形的樹（azr.IsleTreePaint 0）、貼圖的樹（1）、貼圖的樹＋少讀圖的地面（1、azr.IsleGround 4），每張有一次 profilegpu。
python3 tools/ue/island_perf/make_tree_shots.py <輸出.json> [雲的參數來源拍照單.json]"""
import json, sys

# 名稱：北 m、東 m、高 m、yaw、pitch、vfov、時刻
CAMS = {"岸邊低空": (6031, -13088, 176, 122, -5.4, 45, 15.8), "山腰": (3775, -6794, 960, 107, -.4, 45, 15.8), "近看樹林": (1500, -1500, 500, 250, -8, 55, 15.8),
        "高空_10000ft": (9000, -14000, 3048, 200, -25, 60, 15.8), "對面海角_10000ft": (4000, -6000, 3048, 200, -35, 55, 15.8), "日落低空": (7160, -14500, 120, 80, 2, 45, 17.9)}

if __name__ == "__main__":
    par = json.load(open(sys.argv[2], encoding="utf-8"))["shots"][0].get("params", {}) if len(sys.argv) > 2 else {}; S = []
    for tag, paint, ground in (("現在的樹", 0, 1), ("貼圖的樹", 1, 1), ("貼圖的樹新地面", 1, 4)):
        for k, (n, e, h, y, p, f, t) in CAMS.items():
            m = "%s_%s" % (k, tag)
            S.append({"name": m, "label": m, "pos_ft": [round(v / .3048, 1) for v in (n, e, h)], "yaw": y, "pitch": p, "time": t, "preset": "clear", "cloud_time": 0, "ocean_time": 0, "exposure": "fixed", "vfov": f, "date": [2026, 3, 20], "params": dict(par, SkyIslandFill=1),
                      "cvars": {"azr.CloudVol": 1, "azr.CloudPass": 1, "azr.CloudPass.Stride": 2, "r.ScreenPercentage": 100, "azr.IsleGround": ground, "azr.IsleTreePaint": paint}, "exec": ["profilegpu"]})
    json.dump({"settle_frames": 240, "settle_seconds": 6, "max_wait_seconds": 200, "res": [1920, 1080], "exposure": "fixed", "shots": S}, open(sys.argv[1], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("%d 張" % len(S))
