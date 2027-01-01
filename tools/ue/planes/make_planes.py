# -*- coding: utf-8 -*-
"""敵機、僚機的模型 → Unreal 用的 <機種>.bin（AZF1）、一張合併的塗裝圖 T_Plane_<機種>.png，和關節表 AzrPlaneRig.inc。
用法：python3 -I make_planes.py <export-planes.ts 的輸出> <放 glb 的資料夾> <輸出資料夾> <repo>/ue/Source/AzrWeather/Private/AzrPlaneRig.inc      （要 numpy、pillow；最後加 --add＝保留表裡其他機種的列）
再跑 ue/Scripts/build_planes.py。網頁版一架十幾到三十種材質，這裡把貼圖併成一張：每個零件最多畫兩次（機身、玻璃）。純色的材質佔一小格。金屬感、粗糙度照網頁版 applySkin"""
import io, json, os, struct, sys
import numpy as np
from PIL import Image

SRC, GLB, OUT, INC = sys.argv[1:5]; J = json.load(open(SRC + "/planes.json")); B = open(SRC + "/planes.bin", "rb").read(); PAD = 8; inc = []; CUT = {}
lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4); srgb = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.maximum(c, 1e-9) ** (1 / 2.4) - .055)
ROLE = {r: 21 + i for i, r in enumerate(("stab", "flap", "ail", "lef", "rud", "nozzle", "petal", "bay"))}
s64 = lambda s: s.encode()[:63].ljust(64, b"\0")


def images(k):
    b = open("%s/%s.glb" % (GLB, k), "rb").read(); n = struct.unpack("<I", b[12:16])[0]; j = json.loads(b[20:20 + n]); bb = b[28 + n:]; r = {}
    def pic(t):
        t = j["textures"][t["index"]]; x = "%s/%s_%s.png" % (GLB, k, t.get("extensions", {}).get("KHR_texture_basisu", {}).get("source"))
        if os.path.exists(x): return Image.open(x).convert("RGBA")      # ktx_to_png.mjs 解出來的原圖
        v = j["bufferViews"][j["images"][t["source"] if "source" in t else t["extensions"]["EXT_texture_webp"]["source"]]["bufferView"]]; o = v.get("byteOffset", 0); return Image.open(io.BytesIO(bb[o:o + v["byteLength"]])).convert("RGBA")
    for m in j["materials"]:
        q = m.get("pbrMetallicRoughness", {}); f = np.array(q.get("baseColorFactor", [1, 1, 1, 1])[:3], "f8"); im = pic(q["baseColorTexture"]) if "baseColorTexture" in q else None; mr = None
        if im is not None:
            a = np.asarray(im); lo = (a[..., 3] < 128).mean(); 
            CUT[k, m["name"]] = a[..., 3] >= 128 if lo > .001 else None
            if (f < 1).any(): im = Image.fromarray(np.uint8(np.clip(srgb(lin(a[..., :3] / 255.) * f), 0, 1) * 255 + .5))
        if "metallicRoughnessTexture" in q: a = np.asarray(pic(q["metallicRoughnessTexture"]))[..., :3] / 255.; mr = float(a[..., 2].mean() * q.get("metallicFactor", 1)), float(a[..., 1].mean() * q.get("roughnessFactor", 1))
        r[m["name"]] = (im and im.convert("RGB"), tuple(int(x * 255 + .5) for x in srgb(f)), mr)
    return r


def spread(im, ok):      # 沒用到的透明處（全黑）往外填最近的顏色，縮小時才不會混進黑邊
    a = np.asarray(im).astype("f4").copy(); ok = ok.copy()
    while ok.any() and not ok.all():
        n, c = np.zeros_like(a), np.zeros(ok.shape, "f4")
        for ax, sh in ((0, 1), (0, -1), (1, 1), (1, -1)): w = np.roll(ok, sh, ax); n += np.roll(a, sh, ax) * w[..., None]; c += w
        new = ~ok & (c > 0); a[new] = n[new] / c[new][:, None]; ok |= new
    return Image.fromarray(np.uint8(a + .5))


def fill_cut(d, M):
    """原本會鏤空的貼花（紅星、編號）：不鏤空，把透明處填成底下機身的顏色；其他材質的透明處只是沒用到"""
    tag = d["gltf"]; pts, col, decal = [], [], {}
    for n in d["nodes"]:
        for m in n["meshes"]:
            v = np.frombuffer(B, "<f4", m["nv"] * 8, m["v"]).reshape(-1, 8); t = np.frombuffer(B, "<u4", m["ni"], m["i"]).reshape(-1, 3); im, _, _ = M[m["mat"]]; ok = CUT.get((tag, m["mat"])); at = lambda uv, a: a[np.clip((uv[:, 1] * a.shape[0]).astype(int), 0, a.shape[0] - 1), np.clip((uv[:, 0] * a.shape[1]).astype(int), 0, a.shape[1] - 1)]
            mid = v[t].mean(1); mid[:, :3] += n["pos"]
            if ok is not None:
                w = np.random.default_rng(1).dirichlet((1, 1, 1), 64); hole = np.mean([~at(np.einsum("k,tkc->tc", q, v[t][:, :, 6:8]), ok) for q in w], 0)
                if (hole > .12).mean() > .5: decal.setdefault(m["mat"], []).append(mid[:, :3]); continue
            if im is not None: pts.append(mid[:, :3]); col.append(at(mid[:, 6:8], np.asarray(im)))
    for k in {m["mat"] for n in d["nodes"] for m in n["meshes"]}:
        ok = CUT.get((tag, k))
        if ok is None: continue
        im = M[k][0]
        if k in decal: q = np.vstack(decal[k]); p = np.vstack(pts); c = np.median(np.vstack(col)[[np.argmin(((p - x) ** 2).sum(1)) for x in q]], 0); a = np.asarray(im).copy(); a[~ok] = c; im = Image.fromarray(a); print("  ", tag, k, "貼花，底色", c)
        else: im = spread(im, ok)
        M[k] = (im,) + M[k][1:]


def shelf(items):      # 高的先放，一排一排排
    for W, H in ((512, 512), (1024, 512), (1024, 1024), (2048, 1024), (2048, 2048), (4096, 2048)):
        x = y = h = 0; at = {}
        for k, (w, t) in sorted(items.items(), key=lambda e: -e[1][1]):
            if x + w > W: x, y, h = 0, y + h, 0
            if x + w > W or y + t > H: break
            at[k] = (x, y); x += w; h = max(h, t)
        else: return W, H, at
    raise SystemExit("貼圖排不下")


for name, d in J.items():
    for n in d["nodes"]: n["meshes"] = [m for m in n["meshes"] if m["ni"]]
    M = images(d["gltf"]); fill_cut(d, M); used = {m["mat"] for n in d["nodes"] for m in n["meshes"]}; full = {k for k in used if M[k][0] and max(M[k][0].size) >= 1024}; pad = lambda k: 0 if k in full else PAD
    W, H, at = shelf({k: (M[k][0].size[0] + 2 * pad(k), M[k][0].size[1] + 2 * pad(k)) if M[k][0] else (24, 24) for k in used}); sheet = Image.new("RGB", (W, H), (128, 128, 128))
    for k in used:
        im = M[k][0]
        if im is None: sheet.paste(M[k][1], (at[k][0], at[k][1], at[k][0] + 24, at[k][1] + 24)); continue
        p = pad(k); sheet.paste(Image.fromarray(np.pad(np.asarray(im), ((p, p), (p, p), (0, 0)), "edge")), at[k])
    tag = d["gltf"]; tex = "T_Plane_" + tag; sheet.save("%s/%s.png" % (OUT, tex)); mats, body, tri = [], [], 0; skin = [m for n in d["nodes"] for m in n["meshes"] if not m["glass"]]
    mr = next((M[m["mat"]][2] for m in skin if M[m["mat"]][2]), None); metal, rough = (mr[0] * .35, mr[1]) if mr else (skin[0]["metal"], skin[0]["rough"]); mats.append(("skin", 0, rough, 1.0))
    for n in d["nodes"]:
        V, S, nv = [], {}, 0
        for m in n["meshes"]:
            v = np.frombuffer(B, "<f4", m["nv"] * 8, m["v"]).reshape(-1, 8).copy(); t = np.frombuffer(B, "<u4", m["ni"], m["i"]).reshape(-1, 3) + nv; im = M[m["mat"]][0]; x, y = at[m["mat"]]
            if im is None: v[:, 6:8] = (x + 12) / W, (y + 12) / H
            else:
                uv = v[:, 6:8]; lo, hi = uv[t - nv].min(), uv[t - nv].max(); (lo < -.01 or hi > 1.01) and print("  ", name, m["mat"], "貼圖座標超出 0～1：", lo, hi); p = pad(m["mat"]); uv = np.clip(uv, 0, 1); v[:, 6] = (x + p + uv[:, 0] * im.size[0]) / W; v[:, 7] = (y + p + uv[:, 1] * im.size[1]) / H
            key = ("glass", 1, .08, round(m["opacity"], 3)) if m["glass"] else mats[0]
            if key not in mats: mats.append(key)
            keep = np.unique(t); mp = np.zeros(nv + m["nv"], "i8"); mp[keep] = np.arange(len(keep)) + nv; V.append(np.hstack([v[keep - nv], np.zeros((len(keep), 3), "f4"), np.ones((len(keep), 1), "f4")]).astype("<f4")); S.setdefault(mats.index(key), []).append(mp[t]); nv += len(keep)
        v = np.vstack(V) if V else np.zeros((0, 12), "<f4"); sec, idx, o = [], [], 0
        for k, ts in S.items(): t = np.vstack(ts); sec.append((k, o, len(t))); idx.append(t); o += len(t) * 3
        t = np.vstack(idx).astype("<u4") if idx else np.zeros((0, 3), "<u4"); tri += len(t)
        body.append(s64(n["name"]) + struct.pack("<i3f4f3i3f2f3i", n["parent"], *n["pos"], *n["rest"], 0, 0, 0, 1, 0, 0, 0, 0, len(v), len(t), len(sec)) + b"".join(struct.pack("<3i", *s) for s in sec) + v.tobytes() + t.tobytes())
    open("%s/%s.bin" % (OUT, tag), "wb").write(b"AZF1" + struct.pack("<2i", len(mats), len(body)) + b"".join(s64(m[0]) + s64(tex) + struct.pack("<i2f", m[1], m[2], m[3]) for m in mats) + b"".join(body))
    # 關節表：座標換成 Unreal（北＝−z、東＝x、上＝y），公尺。每種操縱量轉幾度、繞哪個軸，都是網頁版實際轉出來的
    num = lambda s: s + ("f" if "." in s or "e" in s else ".f"); f = lambda a: ", ".join(num("%.5g" % (x + 0.0)) for x in (-a[2], a[0], a[1])); N = []
    for i, n in enumerate(d["nodes"]):
        mv = n["move"] or {}; ax = next(iter(mv.values()))["axis"] if mv else [1, 0, 0]; tvc = n["name"] == "tvc"
        g = lambda k: 0.0 if k not in mv else mv[k]["deg"] * (1 if np.dot(mv[k]["axis"], ax) > 0 else -1)
        if not tvc:
            for k in mv: assert abs(abs(np.dot(mv[k]["axis"], ax)) - 1) < 1e-3, (name, n["name"], k)
        rig = n.get("rig"); assert rig or abs(n["rest"][3]) > .99999 or n["name"].startswith("wing"), (name, n["name"], n["rest"])
        if rig:      # 導演給的可動模型：轉軸、行程照模型，靜止姿勢不是正的。角色編號見 Core/AzrJetRig.h
            q = n["rest"]; sub = {"upper": 1, "lower": 2}.get(rig.get("pos"), 0)
            N.append('{"%s", %d, {%s}, {%s}, 0.f, 0.f, 0.f, 0.f, false, %d, {%s}, %d, %d, %d, %s, %s, %s}' % (n["name"], n["parent"], f(n["pos"]), f(rig["axis"]), len(n["meshes"]) > 0, ", ".join(num("%.7g" % (x + 0.0)) for x in (q[2], -q[0], -q[1], q[3])), ROLE[rig["role"]], rig["side"], sub, num("%g" % rig["min"]), num("%g" % rig["max"]), num("%g" % (rig.get("poses") or {}).get("brake", 0)))); continue
        N.append('{"%s", %d, {%s}, {%s}, %.2ff, %.2ff, %.2ff, %.2ff, %s, %d}' % (n["name"], n["parent"], f(n["pos"]), f(ax), g("pitch"), g("push"), g("roll"), g("yaw"), "true" if tvc else "false", len(n["meshes"]) > 0))
    inc.append('{"%s", "%s", {%s}, {%s}, {%s}, %s, %s, {%s}},' % (name, tag, ", ".join(N), ", ".join("{%d, {%s}}" % (t["node"], f(t["pos"])) for t in d["tips"]), ", ".join("{{%s}, %s}" % (f(z["pos"]), num("%.4g" % z["r"])) for z in d["noz"]), num("%.4g" % metal), num("%.4g" % rough), ", ".join(num("%.4g" % (m[3] if m[1] else 0)) for m in mats)))
    print(name, "圖", W, "×", H, "三角形", tri, "節點", len(body), "材質", mats, "金屬 %.3f 粗糙 %.3f" % (metal, rough))
if "--add" in sys.argv: inc = [s for s in open(INC, encoding="utf8").read().splitlines()[1:] if s.split(",")[0] not in {x.split(",")[0] for x in inc}] + inc
open(INC, "w", encoding="utf8").write("// 由 tools/ue/planes/make_planes.py 產生，不要手改。名稱、檔名、節點（名稱、上一層、位置、轉軸、拉桿／推桿／右滾／右偏航各轉幾度、是不是噴嘴、有沒有網格）、翼尖、噴口（位置、半徑）、金屬感、粗糙度、各材質（0＝機身，其他＝玻璃的不透明度）。F-22、F-35 的節點後面多：靜止姿勢、角色、左右、上下片、行程、減速板角度\n" + "\n".join(inc) + "\n")
