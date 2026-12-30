# -*- coding: utf-8 -*-
"""ANZU（第二關的雲中巨艦）：stingray.glb → Unreal 用的 anzu.bin（AZF1，同 F-14）、貼圖 T_Anzu_*.png、零件表 AzrAnzuRig.inc。
用法：python3 -I make_anzu.py <stingray.glb> <輸出資料夾> <repo>      （要 numpy、pillow）      再跑 ue/Scripts/build_anzu.py
零件照模型自己的節點切：本體一塊，震盪束產生器、CIWS、AAM、AAGUN 各一種；防空砲只繞模型節點的 Z 軸轉（StingrayView.ts 第 42.12 版），沒有自己做關節、沒有切網格。
位置、縮放、金屬感、粗糙度照網頁版（GltfModels.ts loadExtraModels／prepare、data/stingray.ts）"""
import io, json, os, re, struct, sys
import numpy as np
from PIL import Image

GLB, OUT, REPO = sys.argv[1:4]
d = open(GLB, "rb").read(); n = struct.unpack("<I", d[12:16])[0]; J = json.loads(d[20:20 + n]); BB = d[28 + n:]
TS = open(REPO + "/src/data/stingray.ts", encoding="utf8").read(); SZ = float(re.search(r"STINGRAY_SIZE = ([\d.]+)", TS).group(1))
KIND = {"core": "Emitter", "ciws": "Ciws", "sam": "Aam", "aagun": "Gun"}
parts = [(k, nm, np.array([float(x) for x in p.split(",")]) * SZ) for k, nm, p in re.findall(r'\{kind: "(\w+)", node: "([^"]+)", p: \[([^\]]+)\]', TS)]
nums = lambda s: np.array([eval(x, {"__builtins__": {}}) for x in s.split(",")], "f8")
CEN = nums(re.search(r"STINGRAY_MODEL = \{[^}]*center: \[([^\]]+)\]", TS).group(1)); SC = 396 / 4224 * SZ


def acc(i):
    a = J["accessors"][i]; v = J["bufferViews"][a["bufferView"]]; c = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]; t = {5126: "<f4", 5125: "<u4", 5123: "<u2"}[a["componentType"]]
    assert "byteStride" not in v or v["byteStride"] == c * np.dtype(t).itemsize; return np.frombuffer(BB, t, a["count"] * c, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, c)


def local(x):
    if "matrix" in x: return np.array(x["matrix"], "f8").reshape(4, 4).T
    q = x.get("rotation", [0, 0, 0, 1]); M = np.eye(4); M[:3, :3] = rot(q) * np.array(x.get("scale", [1, 1, 1])); M[:3, 3] = x.get("translation", [0, 0, 0]); return M


def rot(q):
    x, y, z, w = q; return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def quat(M):
    w = np.sqrt(max(0, 1 + M[0, 0] + M[1, 1] + M[2, 2])) / 2; x = np.sqrt(max(0, 1 + M[0, 0] - M[1, 1] - M[2, 2])) / 2; y = np.sqrt(max(0, 1 - M[0, 0] + M[1, 1] - M[2, 2])) / 2; z = np.sqrt(max(0, 1 - M[0, 0] - M[1, 1] + M[2, 2])) / 2
    # 最大的那個分量直接取，其他用非對角線除回來（開根號再補正負號在 180 度附近會錯）
    k = int(np.argmax([x, y, z, w])); e = [x, y, z, w][k] * 4
    q = [(e / 4, (M[0, 1] + M[1, 0]) / e, (M[0, 2] + M[2, 0]) / e, (M[2, 1] - M[1, 2]) / e), ((M[0, 1] + M[1, 0]) / e, e / 4, (M[1, 2] + M[2, 1]) / e, (M[0, 2] - M[2, 0]) / e), ((M[0, 2] + M[2, 0]) / e, (M[1, 2] + M[2, 1]) / e, e / 4, (M[1, 0] - M[0, 1]) / e), ((M[2, 1] - M[1, 2]) / e, (M[0, 2] - M[2, 0]) / e, (M[1, 0] - M[0, 1]) / e, e / 4)][k]
    assert np.abs(rot(q) - M).max() < 1e-6; return q


world, kids = {}, {c for x in J["nodes"] for c in x.get("children", [])}
def walk(i, M):
    M = M @ local(J["nodes"][i]); world[i] = M
    for c in J["nodes"][i].get("children", []): walk(c, M)
for i in J["scenes"][J.get("scene", 0)]["nodes"]: walk(i, np.eye(4))
prim = [(i, p) for i in world if "mesh" in J["nodes"][i] for p in J["meshes"][J["nodes"][i]["mesh"]]["primitives"]]
span = np.vstack([(np.c_[acc(p["attributes"]["POSITION"]), np.ones(J["accessors"][p["attributes"]["POSITION"]]["count"])] @ world[i].T)[:, :3] for i, p in prim]); kk = np.ptp(span[:, 0]) / 4224
B = np.diag([-SC / kk, SC / kk, -SC / kk, 1.0]) @ np.block([[np.eye(3), -(CEN * kk)[:, None]], [np.zeros((1, 3)), np.ones((1, 1))]])      # 置中、縮放、轉 180 度（機頭朝 −Z）

# ---- 材質：三組貼圖（貼圖會重複，不能併成一張）＋純色；顏色和粗糙度的倍率寫在頂點
os.makedirs(OUT, exist_ok=True); sets, mats = {}, []
def slot(m):
    q = m.get("pbrMetallicRoughness", {}); f = np.array(q.get("baseColorFactor", [1, 1, 1, 1])[:3]); r, mt = q.get("roughnessFactor", 1.0), q.get("metallicFactor", 1.0); em = m.get("emissiveFactor", [0, 0, 0])
    if re.search("glass|canopy", m["name"], re.I): mt, r = .85, .08
    elif "metallicRoughnessTexture" in q: mt = min(mt, .35)
    else: mt, r = .25, .5
    if "baseColorTexture" not in q: k = "plain%d" % round(mt * 100) + ("glow" if any(em) else "")
    else:
        key = tuple(J["textures"][t["index"]]["source"] for t in (q["baseColorTexture"], q["metallicRoughnessTexture"], m["normalTexture"])); assert not any("extensions" in t or t.get("texCoord") for t in (q["baseColorTexture"], q["metallicRoughnessTexture"], m["normalTexture"]))
        sets.setdefault(key, "set%d" % len(sets)); k = "%s_n%d" % (sets[key], round(m["normalTexture"].get("scale", 1) * 100))
    if k not in [x[0] for x in mats]: mats.append((k, mt, em)); print("  材質", k, "金屬感", mt, m["name"])
    if any(em): assert k.endswith("glow")
    return [x[0] for x in mats].index(k), f, r, np.array(em)


def pack(prims, M):      # 每點 12 個數：位置、法線、貼圖座標、顏色倍率 rgb、粗糙度倍率
    V, S, nv = [], {}, 0; N = np.linalg.inv(M[:3, :3]).T
    for p, L in prims:
        A = p["attributes"]; m = J["materials"][p["material"]]; s, f, r, em = slot(m); W = M @ L; Nr = np.linalg.inv(W[:3, :3]).T
        P = (np.c_[acc(A["POSITION"]), np.ones(len(acc(A["POSITION"])))] @ W.T)[:, :3]; Q = acc(A["NORMAL"]) @ Nr.T; Q /= np.maximum(np.linalg.norm(Q, axis=1, keepdims=True), 1e-9)
        U = acc(A["TEXCOORD_0"]) if "TEXCOORD_0" in A else P[:, [0, 2]] * .01
        if any(em): U = np.tile([em[1], em[2]], (len(P), 1))      # 會發光的沒有貼圖：座標欄放發光的綠、藍（紅約是綠的 .13）
        v = np.hstack([P, Q, U, np.tile(f, (len(P), 1)), np.full((len(P), 1), r)]).astype("<f4"); t = (acc(p["indices"]) if "indices" in p else np.arange(len(P))).reshape(-1, 3).astype("i8")
        if np.linalg.det(W[:3, :3]) < 0: t = t[:, ::-1]
        if m.get("doubleSided"): v2 = v.copy(); v2[:, 3:6] *= -1; t = np.vstack([t, t[:, ::-1] + len(v)]); v = np.vstack([v, v2])
        V.append(v); S.setdefault(s, []).append(t + nv); nv += len(v)
    v = np.vstack(V); sec, idx, o = [], [], 0
    for k, ts in sorted(S.items()): t = np.vstack(ts); sec.append((k, o, len(t))); idx.append(t); o += len(t) * 3
    return v, np.vstack(idx).astype("<u4"), sec


by = {re.sub("[^a-z0-9]", "", J["nodes"][i]["name"].lower()): i for i in world}; own = {}
for k, nm, p in parts:
    if k in KIND: own[by[re.sub("[^a-z0-9]", "", nm.lower())]] = (k, p)
assert len(own) == 28, len(own)
body, tri = [], 0; s64 = lambda s: s.encode()[:63].ljust(64, b"\0"); rig = []
def add(name, v, t, sec):
    global tri; tri += len(t); body.append(s64(name) + struct.pack("<i3f4f3i3f2f3i", -1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, len(v), len(t), len(sec)) + b"".join(struct.pack("<3i", *s) for s in sec) + v.tobytes() + t.tobytes()); return len(body) - 1
add("Hull", *pack([(p, world[i]) for i, p in prim if i not in own], B)); shared = {}; num = lambda a: ", ".join("%.7gf" % x if "." in "%.7g" % x or "e" in "%.7g" % x else "%.7g.f" % x for x in a)
for k, nm, p in parts:
    if k not in KIND: rig.append((k, -1, p, (0, 0, 0, 1))); continue
    i = by[re.sub("[^a-z0-9]", "", nm.lower())]; ps = [(q, np.eye(4)) for j, q in prim if j == i]; W = B @ world[i]
    if k == "core": g = add("Emitter", *pack(ps, W)); rig.append((k, g, p, (0, 0, 0, 1))); continue      # 產生器不搬位置（網頁只搬防空武器）
    s = np.linalg.norm(W[:3, :3], axis=0); assert np.ptp(s) / s[0] < 1e-5; v, t, sec = pack(ps, np.diag([s[0], s[0], s[0], 1.0]))
    if k not in shared: shared[k] = (add(KIND[k], v, t, sec), v, t, nm)
    g, v0, t0, n0 = shared[k]; assert v0.shape == v.shape and np.abs(v0 - v).max() < 1e-3 and (t0 == t).all(), (nm, "和", n0, "不是同一個模型")
    rig.append((k, g, p, quat(W[:3, :3] / s[0])))

# ---- 震盪束的外形（StingrayView.ts shockBeamGeometry：前端圓頭、後面圓柱；長度沿 −Z）、氣泡、光環、尾焰。貼圖座標和顏色欄拿來放原始座標
def fx(name, P, Q, U, t, at=None):      # at：網格真正的位置（和原始座標不同時）
    k = "fx"; 
    if k not in [x[0] for x in mats]: mats.append((k, 0, [0, 0, 0]))
    v = np.hstack([P if at is None else at, Q / np.maximum(np.linalg.norm(Q, axis=1, keepdims=True), 1e-9), U, P, np.ones((len(P), 1))]).astype("<f4"); return add(name, v, np.asarray(t, "<u4").reshape(-1, 3), [([x[0] for x in mats].index(k), 0, len(t) // 3)])
def lathe(rz, seg, slope):      # rz：(半徑, z)；slope：每圈法線的 (徑向, z)
    P, Q, U, t = [], [], [], []
    for i, ((r, z), (a, b)) in enumerate(zip(rz, slope)):
        for s in range(seg + 1): c = 2 * np.pi * s / seg; P.append((np.cos(c) * r, np.sin(c) * r, z)); Q.append((np.cos(c) * a, np.sin(c) * a, b)); U.append((s / seg, i / (len(rz) - 1)))
    for i in range(len(rz) - 1):
        for s in range(seg): a = i * (seg + 1) + s; b = a + seg + 1; t += [a, a + 1, b, a + 1, b + 1, b]
    return np.array(P), np.array(Q), np.array(U), t
E = .25; a = np.arange(13) * np.pi / 24; F = {}
# 圓頭和後面的圓柱分成兩塊，各自拉到 1 長：圓頭占光束幾成會變，兩塊各給各的長度就好
to = lambda g, z0, z1: (*g, np.c_[g[0][:, :2], (g[0][:, 2] + z0) / (z1 - z0)])
F["Beam"] = fx("Beam", *to(lathe([(1, -E), (1, -1), (0, -1)], 48, [(1, 0)] * 2 + [(0, -1)]), E, 1))
b = np.linspace(0, np.pi, 25); F["Bubble"] = fx("Bubble", *lathe([(np.sin(x), np.cos(x)) for x in b], 48, [(np.sin(x), np.cos(x)) for x in b]))
for nm, tr, sg in (("Ring", .055, 16), ("Halo", .15, 12)): c = np.linspace(0, 2 * np.pi, sg + 1); F[nm] = fx(nm, *lathe([(1 + tr * np.cos(x), tr * np.sin(x)) for x in c], 128, [(np.cos(x), np.sin(x)) for x in c]))
z = np.linspace(0, 1, 9); F["Flame"] = fx("Flame", *lathe([(1 - .65 * x, x) for x in z], 18, [(1, .65)] * 9))      # 噴口（半徑 1）在原點、往 +Z（機尾）收到 .35


# 墜落的碎片 8 種外形（debrisGeos：鋸齒多邊形拉出厚度）。亂數和網頁同一個
seed = 7
def rnd():
    global seed; seed = seed * 16807 % 2147483647; return seed / 2147483647
def ex(pts, d):
    pts = np.array(pts); n = len(pts); P, Q, t = [], [], []
    for z, s in ((-d / 2, -1), (d / 2, 1)):
        o = len(P); P += [(x, y, z) for x, y in pts] + [(*pts.mean(0), z)]; Q += [(0, 0, s)] * (n + 1)
        for i in range(n): a, b = o + i, o + (i + 1) % n; t += [o + n, a, b] if s > 0 else [o + n, b, a]
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]; e = b - a; o = len(P); P += [(*a, -d / 2), (*b, -d / 2), (*b, d / 2), (*a, d / 2)]; Q += [(e[1], -e[0], 0)] * 4; t += [o, o + 1, o + 2, o, o + 2, o + 3]
    P, Q = np.array(P, "f8"), np.array(Q, "f8"); R = lambda v: np.c_[v[:, 0], -v[:, 2], v[:, 1]]; return R(P), R(Q), t
def jag(n, r0, rj):
    o = []
    for i in range(n): x = i / n * 2 * np.pi + (rnd() - .5) * .5; r = r0 * (1 - rj + rj * 2 * rnd()); o.append((np.cos(x) * r, np.sin(x) * r))
    return o
def bit(g, sc=(1, 1, 1), bend=0):
    P, Q, t = g; P = P * sc; Q = Q / sc
    if bend: P[:, 1] += P[:, 0] ** 2 * bend; Q[:, 0] -= 2 * bend * P[:, 0] * Q[:, 1]
    P = np.array([P[i] for i in t]); Q = np.array([Q[i] for i in t]); return P, Q, P[:, :2], list(range(len(P)))
G = [bit(ex(jag(7, .5, .45), .06)), bit(ex(jag(9, .5, .6), .05)), bit(ex([(-.5, -.3), (.55, -.1), (-.2, .5)], .05)), bit(ex(jag(6, .5, .25), .05), (1.6, 1, .28)), bit(ex(jag(8, .5, .35), .05), bend=.7), bit(ex(jag(5, .53, .42), .072), (.8, 1.25, 1.25)), bit(ex(jag(8, .58, .55), .062), (.5, 1, 1.6)), bit(ex(jag(11, .48, .48), .08))]
F["Debris"] = [fx("Debris%d" % i, *g) for i, g in enumerate(G)][0]
F["Cap"] = fx("Cap", *to(lathe([(np.sin(x), -E * (1 - np.cos(x))) for x in a], 48, [(np.sin(x), np.cos(x)) for x in a]), 0, E))

open(OUT + "/anzu.bin", "wb").write(b"AZF1" + struct.pack("<2i", len(mats), len(body)) + b"".join(s64(m[0]) + s64("") + struct.pack("<i2f", 0, 0, 1) for m in mats) + b"".join(body))
for i in sorted({i for key in sets for i in key}):      # 同一張圖只存一份
    v = J["bufferViews"][J["images"][i]["bufferView"]]; o = v.get("byteOffset", 0); im = Image.open(io.BytesIO(BB[o:o + v["byteLength"]])).convert("RGB"); kind = {key.index(i) for key in sets if i in key}; assert len(kind) == 1
    im.save("%s/T_Anzu_%s%d.png" % (OUT, ("Base", "Surf", "Norm")[kind.pop()], i)); print("  貼圖", i, im.size, J["images"][i]["name"])
UE = lambda a: (-a[2], a[0], a[1])
inc = ["// 由 tools/ue/anzu/make_anzu.py 產生，不要手改。單位公尺，引擎的軸（北、東、上）。"]
inc.append("static const FAnzuSlot GAnzuSlots[] = {" + ", ".join('{"%s", %.2ff}' % (m[0], m[1]) for m in mats) + "};      // 材質槽：名稱、金屬感")
inc.append("static const FAnzuPart GAnzuParts[] = {      // 種類、哪一塊網格（−1＝本體的一部分）、位置、原本的轉向（防空砲繞自己的 Z 軸轉）\n" + "\n".join('\t{"%s", %d, {%s}, {%s}},' % (k, g, num(UE(p)), num((q[2], -q[0], -q[1], q[3]))) for k, g, p, q in rig) + "\n};")
inc.append("static const int32 GAnzuSets[][3] = {" + ", ".join("{%d, %d, %d}" % k for k in sets) + "};      // 第幾組：底色、表面、法線各用第幾張圖")
inc.append("static constexpr int32 " + ", ".join("kAnzu%s = %d" % kv for kv in F.items()) + ", kAnzuMeshes = %d;" % len(body))
open(REPO + "/ue/Source/AzrWeather/Private/AzrAnzuRig.inc", "w", encoding="utf8").write("\n".join(inc) + "\n")
h = pack([(p, world[i]) for i, p in prim if i not in own], B)[0]
print("三角形", tri, "網格", len(body), "本體範圍（公尺）", h[:, :3].min(0).round(1), h[:, :3].max(0).round(1), "模型縮放", round(kk, 5))
