# -*- coding: utf-8 -*-
"""在分布圖上找「和參考圖同構圖」的位置：機位固定（r15 的機位），只動位移、走向、一張圖多大、雲量，比對縮小後的雲塊遮罩。
用法：python sc_fit.py <參考圖資料夾> <輸出.png> <day|dusk> <名稱=分布圖.npy[@大塊比例]> …"""
import os, sys, json
import numpy as np
from PIL import Image
from scipy import ndimage as nd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sc_preview as p
HINT = {"day": (290, 55), "dusk": (325, 60)}      # 走向的搜尋範圍（中心、±）


def ref(refs, kind, size):
    f = [x for x in os.listdir(refs) if x.startswith("05" if kind == "day" else "09")][0]; im = Image.open(os.path.join(refs, f)).convert("RGB"); w, h = im.size
    a = size[0] / size[1]; cw = min(w, int(h * a)); ch = min(h, int(w / a)); x = (w - cw) // 2; y = (h - ch); return im.crop((x, y, x + cw, y + ch)).resize(size, Image.LANCZOS)


def mask(refs, kind):      # 參考圖哪裡是雲，0～1
    im = np.asarray(ref(refs, kind, (320, 180)), np.float32) / 255
    if kind == "day": return np.clip(1.15 - (im[..., 2] - im[..., 0]) / .42, 0, 1)
    lum = im @ np.float32([.4, .4, .2]); return np.clip((.62 - lum) / .22, 0, 1)


def fit(P, kind, refs, kit=None, n=60000, seed=0, top=1, km=(45, 95), cov=(.6, .85)):
    V = p.VIEWS[kind]; K = dict(V["kit"], **(kit or {})); w, h = 48, 27; r = np.radians
    t = nd.gaussian_filter(mask(refs, kind), 2)[3::7, 3::7][:26, :46]; h, w = t.shape; F, R, U = p.axes(V); f = 90 / np.tan(r(V["vfov"] / 2))
    yy, xx = np.mgrid[0:h, 0:w] * 7 + 3; d = F + ((xx + .5 - 160) / f)[..., None] * R + ((90 - yy - .5) / f)[..., None] * U; ok = d[..., 2] > .05 * np.linalg.norm(d, axis=-1); d = d[ok]; t = t[ok]
    wt = np.clip((d[:, 2] / np.linalg.norm(d, axis=1)) / .15, .4, 1); wt /= wt.sum(); t = t - (t * wt).sum(); t /= np.sqrt((t * t * wt).sum())
    k = (K["ABaseM"] + .15 * K["AThickM"] - V["cam"][2]) / d[:, 2]; X, Y = d[:, 0] * k, d[:, 1] * k; q = P[0][::4, ::4]; m = q.shape[0]; G = np.random.default_rng(seed); out = []
    for _ in range(n // 2000):
        a = r(HINT[kind][0] + G.uniform(-1, 1, (2000, 1)) * HINT[kind][1]); s = G.uniform(*km, (2000, 1)); c = G.uniform(*cov, (2000, 1)); o = G.uniform(0, 1, (2, 2000, 1))
        u = (X * np.sin(a) + Y * np.cos(a)) / s / 1000 + o[0]; v = (X * np.cos(a) - Y * np.sin(a)) / s / 1000 + o[1]
        g = np.clip((q[(v * m).astype(int) % m, (u * m).astype(int) % m] - (1 - c)) / .08, 0, 1); g = g - (g * wt).sum(1, keepdims=True); sc = (g * t * wt).sum(1) / np.sqrt((g * g * wt).sum(1) + .01)
        for i in np.argsort(-sc)[:3]:
            A = a[i, 0]; S = s[i, 0]; du, dv = (o[0, i, 0] - .5) * S, (o[1, i, 0] - .5) * S; ox, oy = V["cam"][0] / 1000 - (du * np.sin(A) + dv * np.cos(A)), V["cam"][1] / 1000 - (du * np.cos(A) - dv * np.sin(A))
            out.append((float(sc[i]), dict(ACov=round(float(c[i, 0]), 3), AKm=round(float(S), 1), ADir=round(float(np.degrees(A)), 1), AOffE=round(float(ox), 2), AOffN=round(float(oy), 2))))
    return sorted(out, key=lambda e: -e[0])[:top]


def sheet(maps, kind, refs, out, kit=None, size=(480, 270), step=45, cols=None, **kw):
    """maps：[(名稱, 分布圖, 大塊比例)]"""
    tex = p.textures(); T = [ref(refs, kind, size)]; rec = {}
    for name, M, ms in maps:
        P = p.prep(M, ms); b = fit(P, kind, refs, kit, **kw)[0]; k = dict(kit or {}, **b[1]); rec[name] = (round(b[0], 3), k); print(name, kind, rec[name], flush=True); T.append(Image.fromarray(p.render(P, kind, k, w=size[0], h=size[1], tex=tex, step=step, gn=384)[0]))
    c = cols or (2 if len(T) <= 4 else 3); S = Image.new("RGB", (size[0] * c, size[1] * -(-len(T) // c)))
    for i, t in enumerate(T): S.paste(t, (i % c * size[0], i // c * size[1]))
    S.save(out); return rec


if __name__ == "__main__":
    ms = []
    for a in sys.argv[4:]:
        n, f = a.split("="); f, _, m = f.partition("@"); ms.append((n, np.load(f), float(m) if m else p.MASS))
    json.dump(sheet(ms, sys.argv[3], sys.argv[1], sys.argv[2]), open(sys.argv[2][:-4] + ".json", "w"))
