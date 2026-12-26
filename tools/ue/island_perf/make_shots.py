# -*- coding: utf-8 -*-
"""島的時間花在哪：產生 ROG 量測用的拍照單。用法：python make_shots.py <雲_公平比較_拍照單.json> <輸出.json>
天氣、雲的設定照抄輸入清單的 ok_island__own_quarter_fast（遊戲用的快速雲），只加島的開關；說明見 README.md"""
import copy, json, sys

M = 1 / 0.3048
CAMS = [      # 名稱、北 東 高（公尺）、方位、俯仰、垂直視野
    ("cliff", (1500, -1500, 500), 250, -8, 55),
    ("above", (4000, -6000, 3048), 200, -35, 60),
    ("far3000", (-12268, 3289, 914), 330, -4, 50),
    ("low400", (-7000, 600, 122), 330, 2, 60),
    ("ok05", (-30000, 10000, 122), 335, 17, 50),
]
ITEMS = [      # base 前後各一次：兩次差多少＝這輪數字能信到哪裡
    ("base", {}), ("no_trees", {"azr.IsleTrees": 0}), ("no_treeshadow", {"azr.IsleTreeShadow": 0}), ("no_rockshadow", {"azr.IsleRockShadow": 0}),
    ("ground_nonear", {"azr.IsleGround": 2}), ("ground_plain", {"azr.IsleGround": 3}), ("no_island", {"azr.IsleTrees": 0, "azr.IsleRock": 0, "azr.IsleTreeShadow": 0, "azr.IsleRockShadow": 0}),
    ("save_ground_one", {"azr.IsleGround": 1}), ("save_tree_tiles", {"azr.IsleTreeTiles": 8}), ("save_tree_voxel", {"azr.IsleTreeMesh": 1}), ("base_again", {}),
]
src = json.load(open(sys.argv[1], encoding="utf-8")); ref = next(s for s in src["shots"] if s["name"] == "ok_island__own_quarter_fast")
shots = []
for cam, pos, yaw, pitch, fov in CAMS:
    for item, cv in ITEMS:
        s = copy.deepcopy(ref); s.pop("check", None)
        s.update(name="%s__%s" % (cam, item), label="%s__%s" % (cam, item), pos_ft=[round(v * M, 1) for v in pos], yaw=yaw, pitch=pitch, vfov=fov, exec=["profilegpu"])
        s["cvars"].update({"azr.IsleTrees": 1, "azr.IsleTreeShadow": 1, "azr.IsleRock": 1, "azr.IsleRockShadow": 1, "azr.IsleGround": 0, "azr.IsleTreeTiles": 1, "azr.IsleTreeMesh": 0}); s["cvars"].update(cv)
        shots.append(s)
out = {k: v for k, v in src.items() if k != "shots"}; out.update(settle_frames=240, settle_seconds=6, shots=shots)
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=1); print("%d 張" % len(shots))
