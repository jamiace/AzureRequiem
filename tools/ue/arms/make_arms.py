# -*- coding: utf-8 -*-
"""飛彈（aim9.glb）和打靶場標靶（target.glb）→ Unreal 用的 arms.bin 和貼圖。

用法：python3 -I make_arms.py <放 aim9.glb、target.glb 的資料夾> <輸出資料夾>      （要 numpy、pillow）
再跑：AZR_ARMS_DIR=<輸出資料夾> 的 ue/Scripts/build_arms.py

格式同 tools/ue/f14/make_f14.py 的 AZF1，兩個節點：
  0 標靶：原點在支架底部，靶面朝南（網頁 Range.ts 的 obj.rotation.y ＝ −90 度已經轉進去），沒有貼圖，顏色和金屬感、粗糙度存在貼圖座標
  1 飛彈：彈頭朝前，原點在彈體中間
"""
import io, json, struct, sys
import numpy as np
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
POST = 8.101      # src/game/Range.ts：靶心到支架底部
DT = {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}; NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def load(name):
    b = open("%s/%s.glb" % (SRC, name), "rb").read(); n = struct.unpack("<I", b[12:16])[0]; return json.loads(b[20:20 + n]), b[28 + n:]


def acc(J, B, i):
    a = J["accessors"][i]; v = J["bufferViews"][a["bufferView"]]; d = np.dtype(DT[a["componentType"]]); k = NC[a["type"]]; s = v.get("byteStride", d.itemsize * k); o = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.array([np.frombuffer(B, d, k, o + s * r) for r in range(a["count"])])


def meshes(J, B):
    """走節點樹：每個網格 → (頂點、法線、貼圖座標、三角形、材質編號)，已經套好節點的矩陣"""
    def walk(i, M):
        n = J["nodes"][i]; m = np.array(n["matrix"], "f8").reshape(4, 4).T if "matrix" in n else np.eye(4)
        if any(k in n for k in ("translation", "rotation", "scale")): raise SystemExit("節點 %d 用了 TRS，還沒寫" % i)
        W = M @ m
        if "mesh" in n:
            for p in J["meshes"][n["mesh"]]["primitives"]:
                a = p["attributes"]; P = acc(J, B, a["POSITION"]).astype("f8"); N = acc(J, B, a["NORMAL"]).astype("f8") @ np.linalg.inv(W[:3, :3]); T = acc(J, B, p["indices"]).reshape(-1, 3).astype("i8")
                if np.linalg.det(W[:3, :3]) < 0: T = T[:, ::-1]
                yield P @ W[:3, :3].T + W[:3, 3], N / np.linalg.norm(N, axis=1, keepdims=True), acc(J, B, a["TEXCOORD_0"]).astype("f8"), T, p["material"]
        for c in n.get("children", []): yield from walk(c, W)
    for r in J["scenes"][J.get("scene", 0)]["nodes"]: yield from walk(r, np.eye(4))


def pack(P, N, U, C): return np.hstack([P, N, U, C, np.ones((len(P), 1))]).astype("<f4")      # 每點 12 個數


V, I, n = [], [], 0; J, B = load("target")
for P, N, U, T, k in meshes(J, B):
    m = J["materials"][k]["pbrMetallicRoughness"]; turn = lambda a: np.stack([-a[:, 2], a[:, 1], a[:, 0]], 1)
    V.append(pack(turn(P) + [0, POST, 0], turn(N), np.tile([m["metallicFactor"], m["roughnessFactor"]], (len(P), 1)), np.tile(m["baseColorFactor"][:3], (len(P), 1)))); I.append(T + n); n += len(P)
target = np.vstack(V), np.vstack(I)
J, B = load("aim9"); (P, N, U, T, k), = meshes(J, B); turn = lambda a: a * [-1, 1, -1]
missile = pack(turn(P), turn(N), U, np.zeros((len(P), 3))), T
for nm, i in (("Base", J["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"]["index"]), ("Orm", J["materials"][0]["pbrMetallicRoughness"]["metallicRoughnessTexture"]["index"]), ("Normal", J["materials"][0]["normalTexture"]["index"])):
    t = J["textures"][i]; v = J["bufferViews"][J["images"][t["extensions"]["EXT_texture_webp"]["source"]]["bufferView"]]
    im = Image.open(io.BytesIO(B[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])).convert("RGB"); im.save("%s/T_AzrAim9%s.png" % (OUT, nm)); print(nm, im.size)

s64 = lambda s: s.encode()[:63].ljust(64, b"\0"); out = [b"AZF1", struct.pack("<2i", 2, 2)]
for nm in ("Target", "Missile"): out.append(s64(nm) + s64("") + struct.pack("<i2f", 2, .5, 1))
for k, (nm, (v, t)) in enumerate((("target", target), ("missile", missile))):
    out.append(s64(nm) + struct.pack("<i3f4f3i3f2f3i", -1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, len(v), len(t), 1) + struct.pack("<3i", k, 0, len(t)) + v.tobytes() + t.astype("<u4").tobytes())
    print(nm, "頂點", len(v), "三角形", len(t), "範圍", v[:, :3].min(0).round(3), v[:, :3].max(0).round(3))
open(OUT + "/arms.bin", "wb").write(b"".join(out))
