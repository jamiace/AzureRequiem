# -*- coding: utf-8 -*-
"""擺位：雲群（大小照冪次分布，小群多、大群少）→ 每群沿走向串起幾朵 → 每朵挑種類、轉角、大小、高矮。
回傳 [東, 北, 雲底以上 m, 每格 m, 轉角, 哪一朵, 高度倍率]；四邊無縫。"""
import numpy as np
from field_core import Grid


def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def pl(r, a, b, p): return (a ** (1 - p) + r.random() * (b ** (1 - p) - a ** (1 - p))) ** (1 / (1 - p))


PRESET = {      # 覆蓋目標、單朵寬 m（最小、最大、冪次）、一群最多幾朵、空地對比、走向（弧度）、走向散亂、高聳的機會
    'scatter': dict(cover=.60, d=(300, 2300, 2.05), n=(1, 34, 1.5), gap=1.05, head=.30, spread=.30, tall=.10, seed=5, low=.85, relief=.18, len=1250),
    'sea': dict(cover=2.9, d=(850, 3000, 1.5), n=(2, 60, 1.35), gap=.85, head=.30, spread=.6, tall=.12, seed=9, low=.95, relief=.42, len=900),
}


def layout(V, name='scatter', seed=None, n=1024):
    P = PRESET[name]; g = Grid(n, P['seed'] if seed is None else seed); r = g.r; L = g.L; m = V.shape[-1]
    area = [float((v > 0).any(0).sum()) / m ** 2 for v in V]
    lam = np.exp(P['gap'] * g.noise(6000, 28000) + .45 * P['gap'] * g.noise(1500, 7000, stretch=2.2)); lam /= np.quantile(lam, .99)
    hi = np.exp(P['relief'] * (g.noise(7000, 30000) + .6 * g.noise(2500, 9000)))      # 這一帶整體長得高還是矮
    out, A = [], 0.0
    while A < P['cover'] * L * L:
        k = int(pl(r, *P['n']))
        while True:
            x, y = r.random(2) * L; q = lam[int(y / g.px) % n, int(x / g.px) % n]
            if q > r.random(): break
        a = r.normal(P['head'], P['spread']); Lg = P['len'] * k ** .6; vig = r.random() ** 1.3 * (.6 + .5 * min(q, 1.2)); tall = r.random() < P['tall'] * (1 + k / 12); bend = r.normal(0, .25) * Lg
        for _ in range(k):
            s = r.normal(0, .5); o = r.normal(0, .17) * Lg + bend * s * s; D = min(pl(r, *P['d']) * (1 + .035 * k ** .5), P['d'][1]); c = abs(s)
            # 群的中間又大又高、邊上又小又扁
            D *= 1.15 - .35 * min(c, 1); u = r.random(); big = D > 1100
            if D < 650: kind = 4 if u < .45 else 5
            elif tall and big and c < .6 and u < .6: kind = 0 if u < .32 else 1
            elif big: kind = [3, 2, 1, 4][int(np.searchsorted([.45, .72, .84], r.random()))]
            else: kind = [4, 3, 2, 5][int(np.searchsorted([.40, .65, .85], r.random()))]
            zs = (.62 + .62 * vig) * r.uniform(.8, 1.2) * (1.15 if tall else 1) * P['low']; xx, yy = (x + s * Lg * np.cos(a) - o * np.sin(a)) % L, (y + s * Lg * np.sin(a) + o * np.cos(a)) % L; h = hi[int(yy / g.px) % n, int(xx / g.px) % n]; D = min(D * np.clip(h, .6, 1.45), P['d'][1] * 1.25); zs = float(np.clip(zs * h ** .5 * (1.25 if kind < 2 else 1), .4, 1.35))      # 要高就整朵變大，不把雲拉長（拉長會像石筍）
            th = a + r.normal(0, .5) + (np.pi if r.random() < .5 else 0)
            out.append((xx, yy, r.normal(0, 25), D / (.92 * m), th % (2 * np.pi), kind, zs)); A += area[kind] * (D / .92) ** 2
    out.sort(key=lambda c: -c[3])      # 大的先放：一格滿了，丟的是小碎雲
    return np.array(out), L
