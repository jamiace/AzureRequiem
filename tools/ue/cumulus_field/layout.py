# -*- coding: utf-8 -*-
"""擺位，先大後小：
  1. 雲帶圖：順著走向拉長的大尺度起伏，只留最高的一部分當雲帶，其餘是空海
  2. 主角：雲帶最厚的地方放幾座大雲（幾朵大的疊成一座）
  3. 雲帶裡：越靠中間越大越高越密，邊上變小變扁；帶外幾乎不放
回傳 [東, 北, 雲底以上 m, 每格 m, 轉角, 哪一朵, 高度倍率]；四邊無縫。"""
import numpy as np
from field_core import Grid


def pl(r, a, b, p): return (a ** (1 - p) + r.random() * (b ** (1 - p) - a ** (1 - p))) ** (1 / (1 - p))


# area 雲帶佔全圖多少、fill 雲帶裡疊幾層、d 單朵寬 m（最小、最大、冪次）、band 雲帶寬窄（波長 m）、stretch 拉長幾倍、wide 更大尺度（16～45 km）疏密佔多重、head 走向（弧度）、hero 主角幾座、stray 帶外留多少
PRESET = {
    'scatter': dict(area=.60, fill=1.45, d=(320, 2700, 1.75), band=(3500, 9000), stretch=4.0, wide=.25, head=.35, hero=5, stray=.03, low=.9, seed=5),
    'sea': dict(area=1.0, fill=3.6, d=(1100, 4000, 1.4), band=(5000, 18000), stretch=2.6, wide=.25, head=.35, hero=6, stray=.05, low=.9, seed=9),
}


def bands(g, P):
    """0＝空海、0～1＝離雲帶邊緣多深"""
    h = np.degrees(P['head']); f = g.noise(*P['band'], 1.5, P['stretch'], h) + .30 * g.noise(1800, 8000, 2.0, 1.8, h) + P['wide'] * g.noise(16000, 45000)
    f = g.warp(f, 1100 * g.noise(5000, 20000), 1100 * g.noise(5000, 20000)); q = np.argsort(np.argsort(f.ravel())).reshape(f.shape) / f.size
    return np.clip((q - 1 + P['area']) / P['area'], 0, 1)


def layout(V, name='scatter', seed=None, n=1024):
    P = PRESET[name]; g = Grid(n, P['seed'] if seed is None else seed); r = g.r; L = g.L; m = V.shape[-1]
    area = [float((v > 0).any(0).sum()) / m ** 2 for v in V]; T = bands(g, P); at = lambda x, y: T[int(y % L / g.px) % n, int(x % L / g.px) % n]
    hi = np.exp(.30 * g.noise(4000, 16000)); out = []
    def add(x, y, D, th, kind, zs): out.append((x % L, y % L, r.normal(0, 25), D / (.92 * m), th % (2 * np.pi), kind, float(np.clip(zs * P['low'], .4, 1.35)))); return area[kind] * (D / .92) ** 2
    # 主角：最厚的地方，彼此離遠；大小差很多
    S = g.blur(T.astype(np.float32), 1500.0); H = []
    for i in np.argsort(-S.ravel())[::7]:
        p = np.array([i % n, i // n]) * g.px
        if all(np.hypot(*((p - q + L / 2) % L - L / 2)) > 15000 for q in H): H.append(p)
        if len(H) == P['hero']: break
    for j, p in enumerate(H):
        s = [1.0, .55, .8, .45, .65, .5][j % 6]; a = P['head'] + r.normal(0, .3)
        for k in range(int(16 * s) + 4):
            u, v = r.normal(0, 2300 * s), r.normal(0, 1100 * s); c = min(np.hypot(u / 2300, v / 1100) / s, 2.0); D = (5000 * s + 900) * (1 - .30 * c) * r.uniform(.6, 1.0)
            add(p[0] + u * np.cos(a) - v * np.sin(a), p[1] + u * np.sin(a) + v * np.cos(a), max(D, 700), a + r.normal(0, .6), int(r.choice([0, 1, 3] if c < 1 else [3, 2, 4])), 1.35 - .35 * c)
    A = 0.0
    while A < P['area'] * P['fill'] * L * L:
        x, y = r.random(2) * L; t = at(x, y)
        if r.random() > (t ** .9 + .04 if t > 0 else P['stray'] * .15): continue
        k = int(pl(r, 1, 10, 1.4)); a = r.normal(P['head'], .28); Lg = 800 * k ** .6; h = hi[int(y / g.px) % n, int(x / g.px) % n]
        for _ in range(k):
            s, o = r.normal(0, .5) * Lg, r.normal(0, .17) * Lg; xx, yy = x + s * np.cos(a) - o * np.sin(a), y + s * np.sin(a) + o * np.cos(a); t = at(xx, yy)
            if t <= 0 and r.random() > .25: A += 1e4; continue
            D = pl(r, *P['d']) * (.55 + 1.0 * t ** .8) if t > 0 else r.uniform(.8, 1.6) * P['d'][0]; D = min(D, P['d'][1] * 1.2); u = r.random()
            if D < 650: kind = 4 if u < .5 else 5
            elif D > 1500: kind = [3, 2, 1, 0, 4][int(np.searchsorted([.40, .62, .78, .88], u))]
            else: kind = [4, 3, 2, 5][int(np.searchsorted([.40, .68, .90], u))]
            A += add(xx, yy, D, a + r.normal(0, .5) + (np.pi if r.random() < .5 else 0), kind, (.50 + .60 * t) * h * r.uniform(.8, 1.2))
    out.sort(key=lambda c: -c[3])      # 大的先放：一格滿了，丟的是小碎雲
    return np.array(out), L
