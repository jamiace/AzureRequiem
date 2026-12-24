# -*- coding: utf-8 -*-
"""先定一整座山一樣的大塊（少數幾個很大的隆起），再一級一級往外鼓；每一級都沿著上一級鼓出來的面長，所以是大包中、中包小。"""
import numpy as np
import tower_hier as TH, tower_detail as D
from scipy import ndimage as nd

LV = ((1700., 520., .50), (720., 215., .42), (310., 88., .36), (140., 36., .30))      # 圓頂大小、往外鼓多少、座標揉多歪（倍）


KEEP = (.75, .55, .10, .04)      # 越小的瘤越只長在朝上、成群的地方，其餘留平


def softbase(z, base): t = np.clip((z - base) / 900, 0, 1); return .24 * (1 - t * t * (3 - 2 * t))      # 雲底邊緣模糊


def grow(F, dx, lv=LV, seed=5, base=1000., keep=KEEP):
    sh = F.shape; z = np.arange(sh[0], dtype=np.float32)[:, None, None] * dx
    for i, (lam, amp, wa) in enumerate(lv):
        if i == 2: F = D.sdf(flatbase(F, dx, base), dx)      # 先切好雲底，再長最小的兩級，底邊才不會像融化的蠟
        S = nd.gaussian_filter(F[::4, ::4, ::4], .5 + .15 * lam / dx / 4); g = np.gradient(S, dx * 4); up = -g[0] / (np.sqrt(sum(q * q for q in g)) + 1e-3)
        cl = TH.noise(S.shape, (max(lam * 1.5, 500.) / dx / 4,) * 3, seed + 90 + i); k = keep[i]
        A = np.clip(k + (1 - k) * (.35 + .6 * up + (.55 + .22 * i) * cl - .12 * max(i - 1, 0)), .03, 1.2); A = D.zoom(A.astype(np.float32), sh, (0, 0, 0), (.25,) * 3) * np.clip((z - base) / 800, .3 if i < 2 else .75, 1)      # 朝上朝外的地方鼓得多；暗面、底部留平
        W = np.stack([D.zoom(np.random.default_rng(seed * 100 + i * 10 + q).normal(0, 1, [int(n * dx / lam / .8) + 5 for n in sh]).astype(np.float32), sh, (1, 1, 1), (dx / lam / .8,) * 3) for q in range(3)])
        F = D.bulge(F, W, wa * lam * .6, A.astype(np.float32), lam, amp, -1.3 * amp - dx, 1.5 * amp, dx, seed + i); 
        B = nd.gaussian_filter(F[::2, ::2, ::2], .24 * lam / dx / 2); F = np.maximum(F, D.zoom(B, sh, (0, 0, 0), (.5,) * 3) - (.05 if i == 0 else .13) * lam)
        if i < 2: B = nd.gaussian_filter(F[::2, ::2, ::2], .24 * lam / dx / 2); F = np.minimum(F, D.zoom(B, sh, (0, 0, 0), (.5,) * 3) + .085 * lam)      # 孤零零凸出來的小疙瘩削平
        F = D.sdf(F, dx) if i < len(lv) - 1 else F      # 太深的小洞填掉，只留窄縫
    return F


def flatbase(F, dx, base=1000., seed=40):
    """雲底：大致同高、略有起伏；靠近雲底的地方往內收，邊緣破碎，不是直直一面牆切下來"""
    n = F.shape[1:]; g = lambda c, k: TH.noise(n, (c / dx,) * 2, seed + k); zb = base + 90 * g(2400, 0) + 60 * g(800, 1); m = int((base + 1300) / dx) + 1; h = lambda c, q: TH.noise((m,) + n, (c / dx * .7, c / dx, c / dx), seed + q); rag = 260 * h(1100, 2) + 170 * h(420, 3)
    for k in range(int((base + 1300) / dx)):
        t = np.clip(1 - (k * dx - base) / 1200, 0, 1); F[k] = np.minimum(F[k] - t * t * np.maximum(560 + 1.3 * rag[k], 60), (k * dx - zb) * .5)
    return F


def build(dx, n, nz, seed, big, **k):
    sh = (nz, n, n); F = np.full(sh, -900., np.float32); W = np.stack([TH.noise(sh, (1800 / dx,) * 3, seed + 70 + i) for i in range(3)]); TH.union(F, np.array(big, float), 350., dx, dx, W, .12)
    return grow(D.sdf(F, dx), dx, seed=seed, **k)
