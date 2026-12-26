# -*- coding: utf-8 -*-
"""導演的可動 F-14（F14_Rigged_Fixed.glb）→ Unreal 用的 f14.bin＋貼圖。模型和輸出都不進 repo。
先跑（同網頁版，起落架收起、換成遊戲座標、量轉軸）：
  node tools/process_rigged_models.mjs --in <放原檔的資料夾> --out <A> --enc <有 sharp、ktx2-encoder 的資料夾> --only f14 --notex
  echo '{}' > <A>/models.json 先放好；node tools/rig_from_glb.mjs --dir <A> --json <A>/models.json --only f14
再跑：python3 make_f14.py <A> <輸出資料夾>      （要 numpy、pillow、embreex、trimesh）
每個可動節點一塊網格，座標是節點自己的；樞紐、轉軸、行程原封不動照模型。不切網格、不改關節。
順便算每個頂點看得到幾成天空（自己擋自己），存在頂點色，讓翼根、進氣道、座艙裡暗下來。
f14.bin（little endian）：'AZF1'、材質數、節點數；材質＝名稱(64)、貼圖(64)、種類(int：0 蒙皮 1 玻璃 2 其他)、粗糙度、不透明度；
  節點＝名稱(64)、父(int)、靜止位置(3f)、靜止旋轉(4f)、角色(int)、側(int)、序(int)、軸(3f)、min、max、頂點數、三角形數、段數；段＝(材質, 起始索引, 三角形數)；頂點＝位置3、法線3、UV2、形變3、AO1（12f）；索引 uint32
  座標是網頁遊戲座標（右 +X、上 +Y、機頭 −Z，公尺），換到 Unreal 在 AzrF14.cpp 做。"""
import io, json, os, struct, sys
import numpy as np
from PIL import Image
A, O = sys.argv[1:3]; os.makedirs(O, exist_ok=True)
b = open(A + "/f14.glb", "rb").read(); n = struct.unpack("<I", b[12:16])[0]; J = json.loads(b[20:20 + n]); B = b[28 + n:]; RIG = json.load(open(A + "/models.json", encoding="utf-8"))["f14"]
N = J["nodes"]; par = {c: i for i, x in enumerate(N) for c in x.get("children", [])}
DT = {5126: "<f4", 5125: "<u4", 5123: "<u2", 5122: "<i2", 5121: "u1", 5120: "i1"}; NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def acc(i):
    a = J["accessors"][i]; v = J["bufferViews"][a["bufferView"]]; d = np.dtype(DT[a["componentType"]]); k = NC[a["type"]]; s = v.get("byteStride", d.itemsize * k); o = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    r = np.lib.stride_tricks.as_strided(np.frombuffer(B, "u1", s * (a["count"] - 1) + d.itemsize * k, o), (a["count"], d.itemsize * k), (s, 1)).copy().view(d).reshape(a["count"], k)
    return r.astype("f8") / {2: 65535 if d.kind == "u" else 32767, 1: 255}.get(d.itemsize, 1) if a.get("normalized") else r


def mat(x):
    q = x.get("rotation", [0, 0, 0, 1]); X, Y, Z, W = q; s = x.get("scale", [1, 1, 1]); M = np.eye(4)
    M[:3, :3] = np.array([[1 - 2 * (Y * Y + Z * Z), 2 * (X * Y - Z * W), 2 * (X * Z + Y * W)], [2 * (X * Y + Z * W), 1 - 2 * (X * X + Z * Z), 2 * (Y * Z - X * W)], [2 * (X * Z - Y * W), 2 * (Y * Z + X * W), 1 - 2 * (X * X + Y * Y)]]) * s; M[:3, 3] = x.get("translation", [0, 0, 0]); return M


# 可動節點：rig 的零件、主翼、噴口形變。其他節點併到最近的可動祖先
ROLE = {"stab": 1, "flap": 2, "slat": 3, "rud": 4, "spoiler": 5, "brake": 6}; joint = {p["name"]: p for p in RIG["rig"]["parts"]}
J_ = [None] + [i for i, x in enumerate(N) if x["name"] in joint or x["name"] in ("wing_L", "wing_R", "Exhaust_Rim_L", "Exhaust_Rim_R")]; jid = {i: k for k, i in enumerate(J_)}


def up(i):
    M = np.eye(4)
    while i is not None and i not in jid: M = mat(N[i]) @ M; i = par.get(i)
    return (jid[i] if i is not None else 0), M


names, mats = {}, []
def material(i):
    if i in names: return names[i]
    m = J["materials"][i]; p = m.get("pbrMetallicRoughness", {}); t = p.get("baseColorTexture"); f = p.get("baseColorFactor", [1, 1, 1, 1]); nm = m["name"]; glass = m.get("alphaMode") == "BLEND"; tex = ""
    if t:
        im = J["images"][J["textures"][t["index"]]["source"]]; v = J["bufferViews"][im["bufferView"]]; img = Image.open(io.BytesIO(B[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])).convert("RGBA"); skin = nm == "f14.2"
        if not skin and max(img.size) > 512: img = img.resize((512, 512), Image.LANCZOS)
        if min(img.size) < 4: img = img.resize((4, 4))
        side = 2 ** int(np.log2(max(img.size))); img = img.resize((side, side), Image.LANCZOS) if img.size != (side, side) else img; tex = "T_F14_%02d" % len(mats); img.save("%s/%s.png" % (O, tex)); print(nm, img.size, "玻璃" if glass else "")
    names[i] = len(mats); mats.append((nm, tex, 1 if glass else 0 if nm in ("f14.2",) else 2, p.get("roughnessFactor", 1.0), f[3])); return names[i]


part = {k: {} for k in range(len(J_))}
for i, x in enumerate(N):
    if "mesh" not in x: continue
    k, M = up(i); M = M if i not in jid else np.eye(4); R = np.linalg.inv(M[:3, :3]).T
    for p in J["meshes"][x["mesh"]]["primitives"]:
        a = p["attributes"]; P = acc(a["POSITION"]).astype("f8"); Q = acc(a["NORMAL"]).astype("f8"); U = acc(a["TEXCOORD_0"]) if "TEXCOORD_0" in a else np.zeros((len(P), 2)); I = acc(p["indices"]).reshape(-1).astype("i8"); D = acc(p["targets"][0]["POSITION"]).astype("f8") if p.get("targets") else np.zeros_like(P)
        if x.get("name") == "Static" and len(P) == 276 and P[:, 2].max() < -7: continue      # 前起落架上的指示燈片：起落架收起後會浮在機鼻下面
        used, I = np.unique(I, return_inverse=True); V = np.hstack([P[used] @ M[:3, :3].T + M[:3, 3], Q[used] @ R.T, U[used], D[used] @ M[:3, :3].T]); part[k].setdefault(material(p["material"]), []).append((V, I))
# 自己擋自己：靜止姿勢，每個頂點往法線半球射 96 條（照餘弦分布），最遠 6 m；玻璃不擋
import trimesh
W = [np.eye(4)] + [None] * (len(J_) - 1)
for k in range(1, len(J_)):
    M = np.eye(4); i = J_[k]
    while i is not None: M = mat(N[i]) @ M; i = par.get(i)
    W[k] = M
def panel(k): return bool(k) and N[J_[k]]["name"] in joint and joint[N[J_[k]]["name"]]["role"] in ("flap", "slat", "spoiler")      # 主翼上會動的片
def wing(k): return bool(k) and N[J_[k]]["name"].startswith("wing_")
allv, alli, face, o = [], [], [], 0
for k in part:
    for m, L in part[k].items():
        for V, I in L:
            if mats[m][2] != 1: allv.append(V[:, :3] @ W[k][:3, :3].T + W[k][:3, 3]); alli.append(I + o); face.append(np.full(len(I) // 3, k)); o += len(V)
T = trimesh.Trimesh(np.vstack(allv), np.concatenate(alli).reshape(-1, 3), process=False); from trimesh.ray.ray_pyembree import RayMeshIntersector; RT = RayMeshIntersector(T)
# 主翼和它上面會動的片不互相擋：靜止時縫只有幾公釐，縫裡算出來是全黑，斜著看機翼就一格一格閃黑點；擾流板打開時底下的凹槽也會是一片黑
face = np.concatenate(face); pn, wg = [np.isin(face, [k for k in range(len(J_)) if f(k)]) for f in (panel, wing)]
RT_WING, RT_PANEL = [RayMeshIntersector(trimesh.Trimesh(T.vertices, T.faces[~x], process=False)) for x in (pn, pn | wg)]
g = (np.arange(96) + .5) / 96; ph = np.arange(96) * 2.399963; H = np.stack([np.sqrt(g) * np.cos(ph), np.sqrt(g) * np.sin(ph), np.sqrt(1 - g)], 1)


def ao(V, M, RT):
    P = V[:, :3] @ M[:3, :3].T + M[:3, 3]; Q = V[:, 3:6] @ M[:3, :3].T; Q /= np.maximum(np.linalg.norm(Q, axis=1, keepdims=True), 1e-9); a = np.where(np.abs(Q[:, :1]) < .9, [[1., 0, 0]], [[0, 1., 0]]); t = np.cross(Q, a); t /= np.linalg.norm(t, axis=1, keepdims=True); s = np.cross(Q, t); r = np.zeros(len(P))
    for h in H:
        d = t * h[0] + s * h[1] + Q * h[2]; hit = RT.intersects_first(P + Q * .02, d); r += hit < 0
    return r / 96


out = [b"AZF1", struct.pack("<2i", len(mats), len(J_))]; s64 = lambda s: s.encode()[:63].ljust(64, b"\0")
for nm, tex, kind, ro, op in mats: out.append(s64(nm) + s64(tex) + struct.pack("<i2f", kind, ro, op))
tv = tt = 0
for k in range(len(J_)):
    x = N[J_[k]] if k else {"name": "body"}; pr = joint.get(x["name"]); nm = x["name"]; role = ROLE[pr["role"]] if pr else 7 if nm.startswith("wing_") else 8 if nm.startswith("Exhaust") else 0; side = pr["side"] if pr else (-1 if nm.endswith("_L") else 1 if nm.endswith("_R") else 0)
    P = up(par[J_[k]])[0] if k and J_[k] in par else 0; VV, II, sec, o, io_ = [], [], [], 0, 0
    for m, L in sorted(part[k].items()):
        c = 0
        for V, I in L: VV.append(np.hstack([V, ao(V, W[k], RT_PANEL if panel(k) else RT_WING if wing(k) else RT)[:, None]])); II.append(I + o); o += len(V); c += len(I) // 3
        sec.append((m, io_, c)); io_ += c * 3
    out.append(s64(nm) + struct.pack("<i3f4f3i3f2f3i", P if k else -1, *x.get("translation", [0, 0, 0]), *x.get("rotation", [0, 0, 0, 1]), role, side, (pr or {}).get("idx", 0), *(pr["axis"] if pr else [0, 1, 0]), pr["min"] if pr else 0, pr["max"] if pr else 0, o, io_ // 3, len(sec)))
    for s in sec: out.append(struct.pack("<3i", *s))
    if o: out.append(np.vstack(VV).astype("<f4").tobytes()); out.append(np.concatenate(II).astype("<u4").tobytes())
    tv += o; tt += io_ // 3; print("%-24s 父 %2d 角色 %d 段 %d 頂點 %d" % (nm, P if k else -1, role, len(sec), o))
open(O + "/f14.bin", "wb").write(b"".join(out)); print("頂點", tv, "三角形", tt, "材質", len(mats), "節點", len(J_), "襟翼鎖定", [(l["idx"], l["free"], l["lock"]) for l in RIG["rig"]["lockout"]])
