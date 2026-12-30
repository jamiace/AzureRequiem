# -*- coding: utf-8 -*-
"""防空砲（aagun.glb）、飛彈車（sam.glb）、DDG-1000（ship.glb）→ Unreal 用的 ground.bin 和貼圖。

用法：python3 -I make_ground_units.py <放三個 .glb 的資料夾> <輸出資料夾>      （要 numpy、pillow；.glb 在 R2 的 models/，和網頁版同一份）
再跑：AZR_GROUND_UNITS_DIR=<輸出資料夾> 的 ue/Scripts/build_ground_units.py

格式同 tools/ue/f14/make_f14.py 的 AZF1，三個節點：0 防空砲、1 飛彈車、2 艦艇
  每個模型只有一個網格、沒有關節（網頁版的 glb 就是這樣），所以和網頁版一樣整台轉向目標，不切網格、不自做樞紐
  大小、朝向照 src/render/GroundView.ts：防空砲和飛彈車放大 5 倍，艦艇放大到 250 m；轉成「正面朝北」：
  防空砲、艦艇的正面是模型的 +Z；飛彈車的發射筒口朝 -Z（GroundView.ts update 的 rotation）
"""
import io, json, struct, sys
import numpy as np
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
UNITS = (("aagun", "AaGun", 5.0, True), ("sam", "Sam", 5.0, False), ("ship", "Ship", 250.0 / 186.0, True))      # 檔名、名字、倍率、要不要轉 180 度
DT = {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}; NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}


def acc(J, B, i):
    a = J["accessors"][i]; v = J["bufferViews"][a["bufferView"]]; d = np.dtype(DT[a["componentType"]]); k = NC[a["type"]]; s = v.get("byteStride", d.itemsize * k); o = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.array([np.frombuffer(B, d, k, o + s * r) for r in range(a["count"])])


s64 = lambda s: s.encode()[:63].ljust(64, b"\0"); mats, nodes = [], []
for k, (f, nm, scale, turn) in enumerate(UNITS):
    b = open("%s/%s.glb" % (SRC, f), "rb").read(); n = struct.unpack("<I", b[12:16])[0]; J, B = json.loads(b[20:20 + n]), b[28 + n:]
    if len(J["nodes"]) != 1 or len(J["meshes"][0]["primitives"]) != 1 or any(q in J["nodes"][0] for q in ("matrix", "translation", "rotation", "scale")): raise SystemExit("%s 的結構和以前不同，要重看" % f)
    p = J["meshes"][0]["primitives"][0]; a = p["attributes"]; F = np.array([-1.0, 1.0, -1.0] if turn else [1.0, 1.0, 1.0])
    P = acc(J, B, a["POSITION"]).astype("f8") * F * scale; N = acc(J, B, a["NORMAL"]).astype("f8") * F; U = acc(J, B, a["TEXCOORD_0"]).astype("f8"); T = acc(J, B, p["indices"]).reshape(-1, 3)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9); V = np.hstack([P, N, U, np.zeros((len(P), 3)), np.ones((len(P), 1))]).astype("<f4")      # 每點 12 個數
    mats.append(s64(nm) + s64("") + struct.pack("<i2f", 2, .5, 1))
    nodes.append(s64(nm) + struct.pack("<i3f4f3i3f2f3i", -1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, len(V), len(T), 1) + struct.pack("<3i", k, 0, len(T)) + V.tobytes() + T.astype("<u4").tobytes())
    print(nm, "頂點", len(V), "三角形", len(T), "範圍（東、上、南，m）", P.min(0).round(2), P.max(0).round(2))
    m = J["materials"][p["material"]]; r = m["pbrMetallicRoughness"]
    for t, q in (("Base", r["baseColorTexture"]), ("Orm", r["metallicRoughnessTexture"]), ("Normal", m["normalTexture"]), ("Glow", m.get("emissiveTexture"))):
        if not q: continue
        if q.get("texCoord", 0): raise SystemExit("%s 的 %s 用第二組貼圖座標，還沒寫" % (f, t))
        v = J["bufferViews"][J["images"][J["textures"][q["index"]]["extensions"]["EXT_texture_webp"]["source"]]["bufferView"]]
        im = Image.open(io.BytesIO(B[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])).convert("RGB"); im.save("%s/T_Azr%s%s.png" % (OUT, nm, t)); print("  貼圖", t, im.size, "平均", np.asarray(im).reshape(-1, 3).mean(0).round(1))
open(OUT + "/ground.bin", "wb").write(b"".join([b"AZF1", struct.pack("<2i", len(mats), len(nodes))] + mats + nodes))
