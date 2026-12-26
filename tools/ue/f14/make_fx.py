# -*- coding: utf-8 -*-
"""F-14 水氣的噴發點和煙團貼圖。位置照網頁 src/render/wingVapor.ts：翼尖 → 主翼前緣 → 翼套 → 座艙後的機背 → 另一側（47.02 導演的紅線），再加水平尾翼兩排。
用法：make_fx.py <放 f14.bin 的資料夾> [後燃器三張 webp 的資料夾]
輸出：ue/Source/AzrWeather/Public/Core/AzrF14Emitters.h（數字表）、T_F14_FX_Puff.png；有給 webp 就轉成 T_F14_FX_Side／Noise／Rear.png（同一個資料夾）"""
import os, struct, sys
import numpy as np, trimesh
from PIL import Image
D = sys.argv[1]; HERE = os.path.dirname(os.path.abspath(__file__)); b = open(D + "/f14.bin", "rb").read(); o = 4


def get(f):
    global o
    r = struct.unpack_from("<" + f, b, o); o += struct.calcsize("<" + f); return r


nm, nn = get("2i"); o += nm * 140; N = []
for _ in range(nn):
    name = get("64s")[0].split(b"\0")[0].decode(); par, *p = get("i3f"); q = get("4f"); role, side, idx = get("3i"); get("5f"); nv, nt, ns = get("3i"); get("%di" % (3 * ns)) if ns else 0
    V = np.frombuffer(b, "<f4", nv * 12, o).reshape(-1, 12); o += nv * 48; I = np.frombuffer(b, "<u4", nt * 3, o).reshape(-1, 3); o += nt * 12
    x, y, z, w = np.array(q) / np.linalg.norm(q); M = np.eye(4); M[:3, 3] = p
    M[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
    N.append((name, par, (N[par][2] if par >= 0 else np.eye(4)) @ M, role, side, V, I))


def under(i, k):
    while i >= 0:
        if i == k: return True
        i = N[i][1]
    return False


def mesh(keep):
    v, f, own, c = [], [], [], 0
    for i, (_, _, M, _, _, V, I) in enumerate(N):
        if len(V) and keep(i): v.append(V[:, :3] @ M[:3, :3].T + M[:3, 3]); f.append(I + c); own += [i] * len(I); c += len(V)
    from trimesh.ray.ray_pyembree import RayMeshIntersector
    return RayMeshIntersector(trimesh.Trimesh(np.vstack(v), np.vstack(f), process=False)), np.array(own)


def top(R, x, z):      # 從上往下看到的最上面：高度、屬於哪個節點
    P = np.stack([np.full_like(z, x), np.full_like(z, 9.0), z], 1); d = np.tile([0., -1, 0], (len(z), 1)); loc, ray, tri = R[0].intersects_location(P, d, multiple_hits=False); h = np.full(len(z), np.nan); w = np.full(len(z), -1); h[ray] = loc[:, 1]; w[ray] = R[1][tri]; return h, w


wing = {N[i][4]: i for i in range(nn) if N[i][3] == 7}; tail = {N[i][4]: i for i in range(nn) if N[i][3] == 1}; fin = [i for i in range(nn) if N[i][3] == 4]
skip = lambda i: any(under(i, k) for k in list(tail.values()) + fin); R = mesh(lambda i: not skip(i)); out = []; tips = {}; Z = np.arange(-9.5, 9.5, .04)


def add(node, p, on, rate, kind): q = np.linalg.inv(N[node][2]) @ np.append(p, 1.0); out.append((node, *q[:3], on, rate, kind))


def chord(R, x, y0=None):      # 一個翼展位置最長的一段連續表面：前緣、後緣、弦上取高度
    h, w = top(R, x, Z); best = None; i = 0
    while i < len(Z):
        if np.isnan(h[i]): i += 1; continue
        j = i
        while j + 1 < len(Z) and not np.isnan(h[j + 1]) and abs(h[j + 1] - h[j]) < .15: j += 1
        if best is None or j - i > best[1] - best[0]: best = (i, j)
        i = j + 1
    i, j = best; return Z[i], Z[j], (lambda u: h[int(round(i + (j - i) * u))])


n1 = {.05: 0, .3: 0, .55: 0, .45: 0}      # 舊的整片排法（46.87）各強度門檻的每秒顆數：現在的總量＝它的三分之一
for s in (-1, 1):
    W = wing[s]; Rw = mesh(lambda i: under(i, W)); V = np.vstack([N[i][5][:, :3] @ N[i][2][:3, :3].T + N[i][2][:3, 3] for i in range(nn) if under(i, W) and len(N[i][5])]); a = np.abs(V[:, 0]); tipx = a.max(); tp = V[a > tipx - .05].mean(0); tips[s] = (W, *(np.linalg.inv(N[W][2]) @ np.append(tp, 1))[:3])
    r0, r1 = 3.4, tipx * .97; rows = max(9, int(round((r1 - r0) / .8))); nr = max(7, int(round((r1 - r0) / 1.1))); n1[.05] += nr * 60; n1[.3] += nr * 45; n1[.55] += nr * 45
    for r in range(rows + 1): x = r0 + (r1 - r0) * r / rows; le, te, y = chord(Rw, s * x); add(W, (s * x, y(.06) + .12, le + (te - le) * .06), .05, 60, 0); L0 = (x, le, y(.06)) if r == 0 else L0
    # 翼根 → 座艙後的機背：直線，沿途貼著最上面的表面
    ap = (0., 0.); z = np.arange(-4.5, -1.0, .1); hz, _ = top(R, 0., z); k = int(np.nanargmin(np.abs(np.gradient(hz)) + (hz > np.nanmin(hz) + .35))); apex = (z[-1], hz[-1]); n = max(3, int(round(np.hypot(L0[0], apex[0] - L0[1]) / .7)))
    for q in range(1, n): t = q / n; x = L0[0] * (1 - t); zz = L0[1] + (apex[0] - L0[1]) * t; yl = L0[2] + (apex[1] - L0[2]) * t; h, _ = top(R, s * x, np.array([zz])); add(0, (s * x, (h[0] if h[0] < yl + .4 else yl) + .12, zz), .05, 60, 0)
    T = tail[s]; Rt = mesh(lambda i: under(i, T)); V = np.vstack([N[i][5][:, :3] @ N[i][2][:3, :3].T + N[i][2][:3, 3] for i in range(nn) if under(i, T) and len(N[i][5])]); a = np.abs(V[:, 0]); r0, r1 = a.min() + .2, a.max() * .97; rows = max(3, int(round((r1 - r0) / .9)))
    for r in range(rows):
        x = r0 + (r1 - r0) * (r + .5) / rows; le, te, y = chord(Rt, s * x)
        for u, on, rate in ((.2, .05, 60), (.6, .4, 45)): add(T, (s * x, y(u) + .12, le + (te - le) * u), on, rate, 1)
add(0, (0, apex[1] + .12, apex[0]), .05, 60, 0); n1[.45] += 135
nw = sum(e[5] for e in out if e[6] == 0); print("噴發點 %d（主翼到機背 %d）" % (len(out), sum(e[6] == 0 for e in out)), "翼尖", tips, "機背", apex)
with open(HERE + "/../../../ue/Source/AzrWeather/Public/Core/AzrF14Emitters.h", "w", encoding="utf-8") as f:
    f.write("// 自動產生：tools/ue/f14/make_fx.py。不要手改。座標是所屬節點自己的（網頁座標，公尺）\n#pragma once\nnamespace azrw::plane\n{\nstruct Emitter { int node; float x, y, z, on, rate; int kind; };      // kind 0 主翼到機背、1 水平尾翼\n")
    f.write("inline constexpr Emitter Emitters[] = {\n" + "".join("\t{%d, %.3ff, %.3ff, %.3ff, %.2ff, %.0f.f, %d},\n" % e for e in out) + "};\n")
    f.write("struct WingTip { int node; float x, y, z; };\ninline constexpr WingTip Tips[2] = {%s};      // 左、右\n" % ", ".join("{%d, %.3ff, %.3ff, %.3ff}" % tips[s] for s in (-1, 1)))
    f.write("// 46.87 整片排法各門檻的每秒顆數 ÷ 現在這條線的每秒顆數（網頁 vaporLineK）\ninline double LineK(double k) { return ((k >= .05 ? %d : 0) + (k >= .3 ? %d : 0) + (k >= .45 ? %d : 0) + (k >= .55 ? %d : 0)) / %.1f; }\n}  // namespace azrw::plane\n" % (n1[.05], n1[.3], n1[.45], n1[.55], nw))
# 煙團貼圖：照網頁 Effects.ts puffTexture()，四種 256 點排 2×2；R＝細部明暗、A＝多濃
n = 256; h = lambda x, y, s: np.modf(np.abs(np.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453))[0]; im = np.zeros((n * 2, n * 2, 4), "u1"); u, v = np.meshgrid((np.arange(n) + .5) / n * 2 - 1, (np.arange(n) + .5) / n * 2 - 1)
def noise(x, y, s): xi, yi = np.floor(x), np.floor(y); a, c = x - xi, y - yi; a, c = a * a * (3 - 2 * a), c * c * (3 - 2 * c); A, B, C, E = h(xi, yi, s), h(xi + 1, yi, s), h(xi, yi + 1, s), h(xi + 1, yi + 1, s); return A + (B - A) * a + (C - A) * c + (A - B - C + E) * a * c
for c in range(4):
    f = sum(.5 ** (k + 1) * noise(u * 3 * 2.05 ** k + 10, v * 3 * 2.05 ** k + 10, c * 13.7 + k) for k in range(5)); al = np.clip(1 - np.hypot(u, v) * (1.05 + (f - .5) * .9), 0, 1); al = al * al * (3 - 2 * al) * (.55 + .75 * f)
    t = im[c // 2 * n:c // 2 * n + n, c % 2 * n:c % 2 * n + n]; t[..., :3] = (255 * np.minimum(1, .6 + f * .6))[..., None]; t[..., 3] = 255 * np.minimum(1, al)
Image.fromarray(im).save(D + "/T_F14_FX_Puff.png")
if len(sys.argv) > 2:
    for k in ("side", "noise", "rear"): Image.open("%s/ab_%s.webp" % (sys.argv[2], k)).convert("RGB").save("%s/T_F14_FX_%s.png" % (D, k.capitalize()))
