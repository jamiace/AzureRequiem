# -*- coding: utf-8 -*-
"""把積雲做成立體資料，烘成 UE 體積貼圖的圖集（512×512×96，切成 2×2 朵，每朵 256×256×96 格）。
  做法：真的積雲是大團上長中團、中團上長小團（花椰菜）。這裡照著一層一層往外長圓團，再算出到雲面的距離、
  看得到多少天空、團和團之間的溝。全部自己算，沒有用任何外部素材。
  R＝到雲面的距離（128＝雲面，每 1＝0.1 格）、G＝看得到多少天空、B＝溝（1＝凸面、0＝深溝）、A＝看得到多少海面（往下看）
  用法：python make_cumulus_bake.py <輸出資料夾> [只做第幾朵]"""
import sys, os
import numpy as np
from scipy import ndimage as nd
from PIL import Image

N, NZ = 256, 96      # 一朵的格數；長度一律用「格」

def fib(n, rng):
    i = np.arange(n) + 0.5
    ph = np.arccos(1 - 2 * i / n); th = np.pi * (1 + 5 ** .5) * i + rng.uniform(0, 6.28)
    d = np.stack([np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)], 1) + rng.normal(0, 0.16, (n, 3))
    return d / np.linalg.norm(d, axis=1, keepdims=True)

def depth(p, C, R):      # 點 p 在圓團聯集裡面多深（負＝在外面）
    out = np.full(len(p), -1e9)
    for a in range(0, len(p), 400):
        q = p[a:a + 400]
        out[a:a + 400] = (R[None] - np.linalg.norm(q[:, None] - C[None], axis=2)).max(1)
    return out

def grow(C, R, n, ratio, rng, up, var=0.36, sink=0.55):
    # 一區一區不一樣：有的地方長滿小團，有的地方只有大團、面是平順的 → 不會整朵一樣大的爆米花
    ph = rng.uniform(0, 6.28, 6); act = lambda q: 0.5 + 0.5 * np.sin(q[:, 0] * 0.085 + ph[0] + 1.3 * np.sin(q[:, 1] * 0.06 + ph[1])) * np.sin(q[:, 1] * 0.075 + ph[2]) + 0.25 * np.sin(q[:, 2] * 0.16 + ph[3])
    cs, rs = [], []
    for c, r in zip(C, R):
        d = fib(n, rng)
        keep = d[:, 2] > -0.35 + 0.35 * (rng.random(n))
        d = d[keep]
        k = ratio * np.exp(rng.normal(0, var, len(d))) * (0.82 + up * np.clip(d[:, 2], 0, 1))
        rr = r * np.clip(k, ratio * 0.35, ratio * 2.0)
        cs.append(c + d * (r - sink * rr)[:, None]); rs.append(rr)      # 半埋在大團裡：是鼓起來的，不是黏上去的一顆顆球
    cs, rs = np.concatenate(cs), np.concatenate(rs)
    dd = depth(cs, C, R)
    ok = (dd < rs * 0.85) & (cs[:, 2] > -1) & (rng.random(len(rs)) < np.clip(0.45 + 0.9 * act(cs), 0, 1))      # 埋在裡面的不要
    return cs[ok], rs[ok]

def splat(F, C, R, pad):
    for c, r in zip(C, R):
        lo = np.maximum(np.floor(c - r - pad).astype(int), 0); hi = np.minimum(np.ceil(c + r + pad).astype(int) + 1, F.shape)
        if (hi <= lo).any(): continue
        g = [np.arange(lo[k], hi[k], dtype=np.float32) - np.float32(c[k]) for k in range(3)]
        d = r - np.sqrt(g[0][:, None, None] ** 2 + g[1][None, :, None] ** 2 + g[2][None, None, :] ** 2)
        s = F[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]]
        np.maximum(s, d, out=s)

def noise(shape, cell, rng):
    g = rng.normal(0, 1, [int(np.ceil(s / cell)) + 4 for s in shape]).astype(np.float32)
    x = np.meshgrid(*[np.arange(s, dtype=np.float32) / cell + 1 for s in shape], indexing='ij')
    return nd.map_coordinates(g, x, order=3, prefilter=True)

# 每朵的主幹：(x, y, 雲塔底半徑, 高)，格
CLOUDS = [      # 高塔分開站，中間是低的肩膀；高低差開
    [(104, 128, 27, 74), (142, 118, 25, 58), (74, 136, 24, 40), (176, 128, 28, 44), (208, 132, 18, 22), (46, 124, 17, 18), (120, 160, 24, 30), (158, 90, 20, 24)],
    [(92, 130, 26, 50), (128, 116, 27, 72), (166, 136, 25, 60), (198, 124, 20, 32), (62, 126, 19, 26), (140, 164, 24, 34), (224, 130, 12, 14), (110, 86, 20, 26)],
    [(112, 128, 24, 40), (150, 122, 21, 30), (82, 126, 18, 20), (132, 158, 18, 20), (180, 130, 13, 13)],
    [(100, 130, 24, 34), (140, 122, 26, 48), (178, 134, 18, 24), (70, 124, 15, 16), (124, 160, 19, 22)],
]

def make(i):
    rng = np.random.default_rng(900 + i)
    C, R = [], []
    for x, y, r, h in CLOUDS[i]:
        z, k = r * 0.35, 0
        while z < h - r * 0.42:      # 沿著雲塔往上疊，越高越小、歪來歪去
            t = z / h
            rr = r * (1 - 0.45 * t) * rng.uniform(0.85, 1.1)
            C.append((x + rng.normal(0, 0.16 * r) + 5 * t, y + rng.normal(0, 0.16 * r), z)); R.append(rr); z += rr * 0.62; k += 1
    C, R = np.array(C), np.array(R)
    lv = [(C, R)]
    for n, ratio, up in ((22, 0.52, 0.25), (30, 0.44, 0.20), (34, 0.42, 0.10), (26, 0.45, 0.0)):
        c, r = grow(lv[-1][0], lv[-1][1], n, ratio, rng, up, sink=0.36 if len(lv) == 1 else 0.48)
        lv.append((c, r)); r_ok = (c[:, 2] + r < 90) & (r > 0.7); lv[-1] = (c[r_ok], r[r_ok]); print('  層', len(lv) - 1, len(r), 'r=%.1f' % r.mean(), flush=True)
    F = np.full((N, N, NZ + 8), -30.0, np.float32)
    for c, r in lv: splat(F, c, r, 3)
    # 被氣流揉過：大一點的歪扭，圓團不會是正圓
    wx, wy, wz = [noise(F.shape, 26, rng) * 2.6 + noise(F.shape, 10, rng) * 0.9 for _ in range(3)]
    g = np.meshgrid(*[np.arange(s, dtype=np.float32) for s in F.shape], indexing='ij')
    F = nd.map_coordinates(F, [g[0] + wx, g[1] + wy, g[2] + wz * 0.6], order=1, mode='nearest')
    # 雲底大致平、微微起伏
    zb = 7.0 + noise((N, N), 30, rng) * 1.9 + noise((N, N), 11, rng) * 0.9
    f2 = (g[2] - zb[:, :, None]) * 0.9; kk = 9.0; hh = np.clip(0.5 + 0.5 * (f2 - F) / kk, 0, 1)
    F = f2 * (1 - hh) + F * hh - kk * hh * (1 - hh)      # 雲底和雲身圓圓地接起來，不是一刀切平
    core, _ = nd.label(F > 2.5); big = 1 + int(np.argmax(nd.sum(np.ones_like(F), core, range(1, core.max() + 1))))
    far = nd.distance_transform_edt(core != big); F = np.where((F > -3) & (far > 9), -8.0, F).astype(np.float32)      # 只靠細頸連著的小塊也不要
    lab, k = nd.label(F > 0)      # 脫離本體的小碎塊不要
    if k > 1:
        sz = nd.sum(np.ones_like(F), lab, range(1, k + 1)); F[(lab > 0) & (lab != 1 + int(np.argmax(sz)))] = -8.0
    F = F[:, :, :NZ]
    ins = F > 0
    sd = np.where(ins, nd.distance_transform_edt(ins) - 0.5, 0.5 - nd.distance_transform_edt(~ins)).astype(np.float32)
    w = np.clip(1 - np.abs(F) / 2.0, 0, 1); sd = np.where(np.abs(sd) < 2.5, sd * (1 - w) + F * w, sd)
    e = np.maximum(0, np.minimum(1, F * 0.5 + 0.5))
    sk, sea = np.zeros_like(e), np.zeros_like(e)      # 天空、海面：往 20 個方向各走一段看有沒有擋著
    for n, dv in enumerate(fib(26, np.random.default_rng(5))):
        if abs(dv[2]) < 0.12: continue
        od = np.zeros_like(e)
        for st in (2.5, 5, 9, 15, 24): od += nd.shift(e, -dv * st, order=1, mode='constant', cval=0) * (st * 0.35)
        v = np.exp(-od * 0.16) * abs(dv[2])
        if dv[2] > 0: sk += v
        else: sea += v
    norm = sum(abs(d[2]) for d in fib(26, np.random.default_rng(5)) if d[2] >= 0.12)
    sk /= norm; sea /= norm
    crease = np.clip(1.0 - 2.4 * (nd.gaussian_filter(e, 2.2) - 0.42), 0, 1) * 0.6 + np.clip(1.0 - 2.4 * (nd.gaussian_filter(e, 5.0) - 0.42), 0, 1) * 0.4
    return sd, sk, crease, sea, e

def preview(sd, sk, cr, sea, e, fn):      # 從側面看的簡單畫面：先看形狀再進遊戲
    L = np.array([-0.55, -0.45, 0.70]); L /= np.linalg.norm(L)
    od = np.zeros_like(e)
    for st in (2, 4, 7, 11, 17, 26, 38): od += nd.shift(e, -L * st, order=1, cval=0) * st * 0.45
    sun = 0.75 * np.exp(-od * 0.55) + 0.25 * np.exp(-od * 0.10)
    a = np.clip(sd / 1.6, 0, 1) * 0.8
    T = np.ones((N, NZ)); I = np.zeros((N, NZ, 3))
    for y in range(N):
        c = sun[:, y, :, None] * np.array([1.0, .97, .92]) * 0.95 + (sk[:, y, :, None] * np.array([.34, .47, .66]) + sea[:, y, :, None] * np.array([.10, .16, .20])) * (0.4 + 0.6 * cr[:, y, :, None])
        I += (T * a[:, y])[..., None] * c; T *= 1 - a[:, y]
    bg = np.array([.30, .50, .74]); I += T[..., None] * bg
    im = (np.clip(I, 0, 1) ** (1 / 1.6) * 255).astype(np.uint8).transpose(1, 0, 2)[::-1]
    Image.fromarray(im).resize((N * 5, NZ * 5), 3).save(fn)

if __name__ == '__main__':
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    pick = [int(sys.argv[2])] if len(sys.argv) > 2 else range(4)
    V = np.zeros((2 * N, 2 * N, NZ, 4), np.uint8)
    for i in pick:
        print('第', i, '朵', flush=True); sd, sk, cr, sea, e = make(i)
        preview(sd, sk, cr, sea, e, os.path.join(out, 'preview_%d.png' % i))
        t = np.stack([np.clip(128 + sd * 10, 0, 255), sk * 255, cr * 255, np.clip(sea, 0, 1) * 255], -1).astype(np.uint8)
        t[[0, -1]] = 0; t[:, [0, -1]] = 0
        V[(i % 2) * N:(i % 2 + 1) * N, (i // 2) * N:(i // 2 + 1) * N] = t
    if len(sys.argv) <= 2:
        A = np.zeros((8 * 512, 12 * 512, 4), np.uint8)
        for z in range(NZ): A[(z // 12) * 512:(z // 12 + 1) * 512, (z % 12) * 512:(z % 12 + 1) * 512] = V[:, :, z].transpose(1, 0, 2)
        Image.fromarray(A).save(os.path.join(out, 'T_AzrRealCum_Atlas.png')); print('圖集完成')
