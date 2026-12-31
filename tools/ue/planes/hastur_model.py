# -*- coding: utf-8 -*-
"""導演給的 Hastur 模型（glb）→ 遊戲要的全部資料。模型的關節照原樣：不切網格、不改樞紐、不自訂轉軸，只讀模型動畫裡的軸和角度。
  python3 -I tools/ue/planes/hastur_model.py <模型.glb> <輸出資料夾> [設定.json]      要 numpy、scipy、scikit-image、pillow
輸出：planes.json、planes.bin、hastur.glb（接 make_planes.py --add）、hastur_shell_closed.bin、hastur_hull.bin（接 build_hastur.py）、AzrHasturBody.inc、檢查圖.png、報告.txt。完整步驟在 ue/docs/hastur.md「換模型」。
設定.json 可以寫（都可省略，省略就照模型猜，猜了什麼寫在報告裡）：
  forward、up：機頭、機背朝哪個軸，例如 "+z"、"+y"      length：遊戲裡最長邊幾公尺（預設和現在的無人機一樣）
  nozzles：[{"at":[x,y,z],"r":半徑} 或 {"node":"節點名","r":半徑}]，模型座標      laser：[x,y,z] 或 "節點名"
  move：{"節點名": {"pitch":度, "push":度, "roll":度, "yaw":度}}，拉桿、推桿、右滾、右偏航各轉幾度；沒寫到的關節不動，只列在報告裡"""
import json, struct, sys
from pathlib import Path
import numpy as np
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parent))
import close_shell as cs

UAV_LONG, UAV_SCALE, HIT = 9.0, 2.1, 9.0      # 現在的無人機：最長邊（放大前）、放大倍率、規則裡的碰撞球半徑（D03Mission.ts HASTUR_DEF）
AXIS = {s + a: np.eye(3)[i] * (1 if s == "+" else -1) for i, a in enumerate("xyz") for s in "+-"}
COMP = {5120: "i1", 5121: "u1", 5122: "<i2", 5123: "<u2", 5125: "<u4", 5126: "<f4"}; NUM = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class Glb:
    def __init__(s, path):
        b = Path(path).read_bytes()
        if b[:4] != b"glTF": raise SystemExit("不是 glb。.gltf、.fbx、.blend、.obj 要先轉成 glb（Blender 匯出時勾 +Y Up）")
        n = struct.unpack("<I", b[12:16])[0]; s.j = json.loads(b[20:20 + n]); s.bin = b[28 + n:]
        bad = set(s.j.get("extensionsRequired", [])) & {"KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_mesh_quantization", "KHR_texture_basisu"}
        if bad: raise SystemExit("模型有壓縮（%s），先解開：npx @gltf-transform/cli copy 進.glb 出.glb" % "、".join(sorted(bad)))
        N = s.j["nodes"]; s.parent = [-1] * len(N)
        for i, x in enumerate(N):
            for c in x.get("children", []): s.parent[c] = i
        s.local = [s.trs(x) for x in N]; s.world = [None] * len(N)
        for i in range(len(N)): s.at(i)

    @staticmethod
    def quat(q): x, y, z, w = np.array(q, float) / np.linalg.norm(q); return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])

    def trs(s, x):
        if "matrix" in x: return np.array(x["matrix"], float).reshape(4, 4).T
        m = np.eye(4); m[:3, :3] = s.quat(x.get("rotation", [0, 0, 0, 1])) * np.array(x.get("scale", [1, 1, 1]), float); m[:3, 3] = x.get("translation", [0, 0, 0]); return m

    def at(s, i):
        if s.world[i] is None: s.world[i] = s.local[i] if s.parent[i] < 0 else s.at(s.parent[i]) @ s.local[i]
        return s.world[i]

    def acc(s, i):
        a = s.j["accessors"][i]
        if "sparse" in a or "bufferView" not in a: raise SystemExit("模型用了稀疏資料，這支程式讀不了，先用 gltf-transform copy 轉一次")
        v = s.j["bufferViews"][a["bufferView"]]; t = np.dtype(COMP[a["componentType"]]); k = NUM[a["type"]]; o = v.get("byteOffset", 0) + a.get("byteOffset", 0); st = v.get("byteStride", t.itemsize * k)
        r = np.ndarray((a["count"], k), t, s.bin, o, (st, t.itemsize)).astype(float); return r / np.iinfo(t).max if a.get("normalized") else r

    def joints(s):
        """動畫裡會轉的節點 → 轉軸（節點自己的座標）、最小最大幾度"""
        r = {}
        for a in s.j.get("animations", []):
            for c in a["channels"]:
                if c["target"]["path"] != "rotation" or "node" not in c["target"]: continue
                i = c["target"]["node"]; S = a["samplers"][c["sampler"]]; q = s.acc(S["output"]); q = q[1::3] if S.get("interpolation") == "CUBICSPLINE" else q
                R0 = s.quat(s.j["nodes"][i].get("rotation", [0, 0, 0, 1])); V = []
                for k in q: M = R0.T @ s.quat(k); V.append(np.array([M[2, 1] - M[1, 2], M[0, 2] - M[2, 0], M[1, 0] - M[0, 1]]) / 2)
                V = np.array(V); n = np.linalg.norm(V, axis=1); b = n.argmax()
                if n[b] < 1e-3: continue
                ax = V[b] / n[b]; ax = ax * np.sign(ax[np.abs(ax).argmax()]); off = np.linalg.norm(V - np.outer(V @ ax, ax), axis=1).max(); d = np.degrees(np.arcsin(np.clip(V @ ax, -1, 1))); e = r.setdefault(i, {"axis": ax, "lo": 0.0, "hi": 0.0, "one": True})
                if d @ d and e["axis"] @ ax < 0: d = -d
                e["one"] &= off < .02 and abs(abs(e["axis"] @ ax) - 1) < 1e-3; e["lo"] = min(e["lo"], d.min()); e["hi"] = max(e["hi"], d.max())
        return r


def main():
    src, out = sys.argv[1], Path(sys.argv[2]); C = json.loads(Path(sys.argv[3]).read_text("utf8")) if len(sys.argv) > 3 else {}; out.mkdir(parents=True, exist_ok=True); g = Glb(src); N = g.j["nodes"]; say = []; L = lambda *a: (say.append(" ".join(map(str, a))), print(*a))
    J = g.joints(); name = lambda i: N[i].get("name", "node%d" % i); byname = {name(i): i for i in range(len(N))}
    if any("skin" in x for x in N): raise SystemExit("模型用骨架蒙皮。遊戲只收一節一節的硬零件，要問導演能不能給沒有蒙皮的版本")
    roots = g.j["scenes"][g.j.get("scene", 0)]["nodes"]; live = set(); st = list(roots)
    while st: i = st.pop(); live.add(i); st += N[i].get("children", [])
    # ---- 方向：網頁座標，機頭 −z、上 +y、右 +x
    up = AXIS[C.get("up", "+y")]; allp = np.vstack([(np.c_[g.acc(p["attributes"]["POSITION"]), np.ones(g.j["accessors"][p["attributes"]["POSITION"]]["count"])] @ g.world[i].T)[:, :3] for i in live if "mesh" in N[i] for p in g.j["meshes"][N[i]["mesh"]]["primitives"]])
    if "forward" in C: fw = AXIS[C["forward"]]
    else:      # 左右對稱的那一軸是翼展，剩下那軸是前後；細的那一頭當機頭
        mid = (allp.min(0) + allp.max(0)) / 2; side = min((a for a in range(3) if abs(up[a]) < .5), key=lambda a: cs.cKDTree(allp).query((allp - mid * np.eye(3)[a]) * (1 - 2 * np.eye(3)[a]) + mid * np.eye(3)[a])[0].mean()); ln = 3 - side - int(np.abs(up).argmax()); t = (allp[:, ln] - allp[:, ln].min()) / np.ptp(allp[:, ln]); w = lambda m: np.ptp(allp[m, side]); fw = np.eye(3)[ln] * (1 if w(t > .85) < w(t < .15) else -1); L("機頭方向是猜的（細的那一頭）：%s，看檢查圖確認，不對就在設定寫 forward" % next(k for k, v in AXIS.items() if (v == fw).all()))
    if abs(fw @ up) > .1: raise SystemExit("forward 和 up 不可以同一軸")
    R = np.array([np.cross(fw, up), up, -fw]); q = allp @ R.T; ctr = (q.min(0) + q.max(0)) / 2; ctr[0] = 0 if abs(ctr[0]) < .02 * np.ptp(q[:, 0]) else ctr[0]; size = np.ptp(q, 0); k = UAV_LONG / size.max(); want = float(C.get("length", UAV_LONG * UAV_SCALE)); scale = want / UAV_LONG
    X = np.eye(4); X[:3, :3] = R * k; X[:3, 3] = -ctr * k; W = [X @ m for m in g.world]; pt = lambda v: (N and v in byname and W[byname[v]][:3, 3]) if isinstance(v, str) else (X @ np.r_[np.array(v, float), 1])[:3]
    # ---- 節點：會動的各自一個，其他都併進上一層
    mv = C.get("move", {}); nodes = [{"name": "body", "parent": -1, "pos": [0., 0., 0.], "rest": [0, 0, 0, 1], "move": None, "meshes": []}]; idx = {}; F = {0: np.zeros(3)}
    if set(mv) - set(byname): raise SystemExit("設定裡的節點模型沒有：%s" % "、".join(sorted(set(mv) - set(byname))))
    def owner(i):
        while i >= 0:
            if i in idx: return idx[i]
            i = g.parent[i]
        return 0
    order = []; st = list(reversed(roots))
    while st: i = st.pop(); order.append(i); st += reversed(N[i].get("children", []))
    for i in order:
        if name(i) not in mv: continue
        if i not in J or not J[i]["one"]: raise SystemExit("%s 在模型動畫裡不是繞一個固定的軸轉，不能接" % name(i))
        for d in mv[name(i)].values():
            if not J[i]["lo"] - .05 <= d <= J[i]["hi"] + .05: raise SystemExit("%s 要轉 %.1f 度，超出模型自己的範圍 %.1f～%.1f" % (name(i), d, J[i]["lo"], J[i]["hi"]))
        ax = W[i][:3, :3] @ J[i]["axis"]; ax /= np.linalg.norm(ax); p = owner(g.parent[i]); idx[i] = len(nodes); F[len(nodes)] = W[i][:3, 3]; nodes.append({"name": name(i), "parent": p, "pos": (W[i][:3, 3] - F[p]).tolist(), "rest": [0, 0, 0, 1], "move": {a: {"deg": float(d), "axis": ax.tolist()} for a, d in mv[name(i)].items()}, "meshes": []})
    # ---- 材質名稱補齊、不重複
    M = g.j.setdefault("materials", []); seen = {}
    for i, m in enumerate(M): n = m.get("name") or "mat%d" % i; m["name"] = n if n not in seen else "%s_%d" % (n, i); seen[m["name"]] = 1
    if any("material" not in p for m in g.j["meshes"] for p in m["primitives"]): M.append({"name": "none", "pbrMetallicRoughness": {"baseColorFactor": [.5, .5, .5, 1], "metallicFactor": .5, "roughnessFactor": .5}})
    blob, tri, P, T = [], 0, [], []; at = 0; nv = 0
    def put(a): nonlocal at; b = a.tobytes(); o = at; blob.append(b); at += len(b); return o
    for i in order:
        if "mesh" not in N[i]: continue
        for p in g.j["meshes"][N[i]["mesh"]]["primitives"]:
            if p.get("mode", 4) != 4: raise SystemExit("有不是三角形的網格：" + name(i))
            A = p["attributes"]; v = (np.c_[g.acc(A["POSITION"]), np.ones(g.j["accessors"][A["POSITION"]]["count"])] @ W[i].T)[:, :3]; f = (g.acc(p["indices"])[:, 0] if "indices" in p else np.arange(len(v))).astype("<u4").reshape(-1, 3); f = f[:, ::-1] if np.linalg.det(W[i][:3, :3]) < 0 else f
            if "NORMAL" in A: n = g.acc(A["NORMAL"]) @ np.linalg.inv(W[i][:3, :3])
            else:
                n = np.zeros_like(v); c = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); [np.add.at(n, f[:, a], c) for a in range(3)]
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9); u = g.acc(A["TEXCOORD_0"]) if "TEXCOORD_0" in A else np.zeros((len(v), 2)); m = M[p.get("material", len(M) - 1)]; pb = m.get("pbrMetallicRoughness", {}); al = pb.get("baseColorFactor", [1, 1, 1, 1])[3]; glass = m.get("alphaMode") == "BLEND" and al < .95; o = owner(i)
            vv = np.hstack([v - F[o], n, u]).astype("<f4"); ff = np.ascontiguousarray(f, "<u4"); nodes[o]["meshes"].append({"mat": m["name"], "glass": glass, "metal": pb.get("metallicFactor", 1), "rough": pb.get("roughnessFactor", 1), "opacity": al, "nv": len(v), "v": put(vv), "ni": ff.size, "i": put(ff)}); P.append(np.hstack([v, n])); T.append(f.astype(int) + nv); nv += len(v); tri += len(f)
    P, T = np.vstack(P), np.vstack(T); lo, hi = P[:, :3].min(0), P[:, :3].max(0)
    # ---- 噴口、雷射起點、翼尖
    nz = C.get("nozzles"); 
    if nz is None: nz = [{"node": name(i)} for i in live if any(w in name(i).lower() for w in ("nozzle", "exhaust", "tvc", "噴"))]; L("噴口：照節點名稱找到 %d 個%s" % (len(nz), "" if nz else "，沒有噴口＝沒有尾焰。Hastur 是超流體飛行器，要不要尾焰問導演"))
    noz = [{"pos": pt(z.get("node", z.get("at"))).tolist(), "r": float(z.get("r", .5)) * (k if "r" in z else 1)} for z in nz]
    laser = pt(C["laser"]) if "laser" in C else P[P[:, 2] < lo[2] + .01 * UAV_LONG, :3].mean(0); "laser" in C or L("雷射起點：沒指定，用機頭最前端")
    tips = [{"node": 0, "pos": P[P[:, 0].argmin(), :3].tolist()}, {"node": 0, "pos": P[P[:, 0].argmax(), :3].tolist()}]
    json.dump({"UFO-NULL": {"gltf": "hastur", "scale": scale, "nodes": nodes, "tips": tips, "noz": noz}}, open(out / "planes.json", "w")); (out / "planes.bin").write_bytes(b"".join(blob)); jb = json.dumps(g.j).encode(); jb += b" " * (-len(jb) % 4)
    (out / "hastur.glb").write_bytes(b"glTF" + struct.pack("<2I", 2, 28 + len(jb) + len(g.bin)) + struct.pack("<I", len(jb)) + b"JSON" + jb + struct.pack("<I", len(g.bin)) + b"BIN\0" + g.bin)
    # ---- 封閉的電漿殼、整架一份的網格（機身發光用）
    s64 = lambda t: t.encode()[:63].ljust(64, b"\0"); head = b"AZF1" + struct.pack("<2i", 1, 1) + s64("shell") + s64("") + struct.pack("<i2f", 0, 1, 1) + s64("shell") + struct.pack("<i3f4f3i3f2f", -1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0)
    save = lambda f, V, I: (out / f).write_bytes(head + struct.pack("<6i", len(V), len(I), 1, 0, 0, len(I)) + V.astype("<f4").tobytes() + I.astype("<i4").tobytes()); H = np.hstack([P, np.zeros((len(P), 2)), P[:, :3], np.ones((len(P), 1))]); save("hastur_hull.bin", H, T)
    V, I, D, tree = cs.close(H, T, .12); cs.check(V, I, D, tree); save("hastur_shell_closed.bin", V, I)
    num = lambda x: "%.5ff" % x; (out / "AzrHasturBody.inc").write_text("// 由 tools/ue/planes/hastur_model.py 產生，不要手改。放大倍率、噴口半徑（放大前，公尺）、雷射起點（模型裡，前、右、上，公尺，還沒放大）\nconstexpr bool bOwnBody = true; constexpr double BodyScale = %.5f, NozR = %.4f; const FVector LaserAt(%.4f, %.4f, %.4f);\n" % (scale, noz[0]["r"] if noz else 0, -laser[2], laser[0], laser[1]), "utf8")
    far = np.linalg.norm(P[:, :3], axis=1) * scale; S = (hi - lo) * scale; ft = lambda m: "%.1f ft（%.1f 公尺）" % (m / .3048, m)
    L("遊戲裡大小：翼展", ft(S[0]), "高", ft(S[1]), "長", ft(S[2]), "；模型原尺寸最長邊 %.3f，放大 %.4f 倍" % (size.max(), scale * k)); L("三角形", tri, "材質", len(M), "貼圖", len(g.j.get("images", [])), "；電漿殼三角形", len(I), "離機身", ft(D * scale))
    L("規則的碰撞球半徑 %s 不變。機身最遠點離中心 %s，%.0f%% 的頂點在球外（現在的無人機：最遠 %s、18%%）" % (ft(HIT), ft(far.max()), 100 * (far > HIT).mean(), ft(10.6)))
    L("雷射起點（前、右、上，放大後公尺）%s" % np.round(np.array([-laser[2], laser[0], laser[1]]) * scale, 2)); L("模型裡會轉的節點 %d 個，已接上 %d 個：" % (len(J), len(idx)))
    for i, e in J.items(): L("  %s：%.1f～%.1f 度%s%s" % (name(i), e["lo"], e["hi"], "" if e["one"] else "（不是單一軸，不能接）", "，已接" if i in idx else "，沒接"))
    # ---- 檢查圖：上、側、前。紅點＝雷射，藍圈＝噴口，灰圈＝碰撞球，黃邊＝電漿殼
    im = np.full((640, 1920, 3), 24, "u1"); s = 600 / (2 * max(HIT, far.max() + D * scale)) * scale; w = np.random.default_rng(1).dirichlet((1, 1, 1), 40); views = ((0, 2, 1), (2, 1, 0), (0, 1, 2)); lit = np.array([.4, .8, .45])
    for c, (a, b, z) in enumerate(views):
        sg = -1 if b == 1 else 1; put2 = lambda Q, col: im.__setitem__((np.clip(320 + sg * Q[:, b] * s, 0, 639).astype(int), np.clip(320 + Q[:, a] * s, 0, 639).astype(int) + 640 * c), col)
        put2(np.einsum("kt,ntd->knd", w, V[I][:, :, :3]).reshape(-1, 3), [90, 74, 20]); Q = np.einsum("kt,ntd->knd", w, P[T]).reshape(-1, 6); Q = Q[np.argsort(Q[:, z] * (1 if z != 2 else -1))]; put2(Q, (np.clip(.25 + .75 * np.abs(Q[:, 3:] @ lit), 0, 1)[:, None] * 220).astype("u1"))
        t = np.linspace(0, 6.283, 1500); ring = np.zeros((1500, 3)); ring[:, a], ring[:, b] = np.cos(t) * HIT / scale, np.sin(t) * HIT / scale; put2(ring, [150, 150, 150]); dot = np.random.default_rng(2).normal(0, .06, (400, 3)); put2(laser + dot, [255, 40, 40]); [put2(np.array(z_["pos"]) + dot * z_["r"] / .12, [60, 140, 255]) for z_ in noz]
    Image.fromarray(im).save(out / "檢查圖.png"); (out / "報告.txt").write_text("\n".join(say) + "\n", "utf8")


main()
