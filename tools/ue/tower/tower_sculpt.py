# -*- coding: utf-8 -*-
"""先定一整座山一樣的大塊（少數幾個很大的隆起），再一級一級往外鼓；每一級都沿著上一級鼓出來的面長，所以是大包中、中包小。"""
import numpy as np
import tower_hier as TH, tower_detail as D
from scipy import ndimage as nd

LV = ((1700., 520., .50), (720., 215., .42), (310., 88., .36), (140., 36., .30))      # 圓頂大小、往外鼓多少、座標揉多歪（倍）


KEEP = (.75, .30, .04, .0)      # 沒有瘤的大面還留多少起伏（第 1 級～第 4 級）
SUN = (-.74, .12, .66)      # 瘤長在哪一側：朝上、偏向常見的受光側（盒子座標，−x 是傍晚太陽那邊）【提案】


def softbase(z, base): t = np.clip((z - base) / 900, 0, 1); return .24 * (1 - t * t * (3 - 2 * t))      # 雲底邊緣模糊


def mask(S, h, seed):
    """0～1：花椰菜長在哪裡。朝上、朝受光側、在大團凸出來的稜上才有；背光面、凹處、塔身中下段是 0"""
    B = nd.gaussian_filter(S, 260 / h); g = np.gradient(B, h); n = np.sqrt(sum(q * q for q in g)) + 1e-3; f = -(g[2] * SUN[0] + g[1] * SUN[1] + g[0] * SUN[2]) / n
    ridge = np.clip((S - nd.gaussian_filter(S, 700 / h)) / 260, -1, 1); t = np.clip((f + .30 * ridge + .22 * TH.noise(S.shape, (1900 / h,) * 3, seed + 77) - .08) / .60, 0, 1); return t * t * (3 - 2 * t)


def crest(S, h):
    """0～1：凸稜。比 600 m 平均面凹下去 20 m 以上只留兩成，凸出來 130 m 以上全有"""
    t = np.clip((S - nd.gaussian_filter(S, 600 / h) + 20) / 150, 0, 1); return .2 + .8 * nd.gaussian_filter(t * t * (3 - 2 * t), 150 / h)


def skin(S, h, seed):
    """0～1：四面都長瘤（不偏任何一側，太陽換邊也對），只有朝下的面和凹處留平。直立的牆約八成；背光面由著色器抹平"""
    B = nd.gaussian_filter(S, 260 / h); g = np.gradient(B, h); up = -g[0] / (np.sqrt(sum(q * q for q in g)) + 1e-3); hol = np.clip((S - nd.gaussian_filter(S, 700 / h)) / 260, -1, 1)
    t = np.clip((up + .55 * hol + .22 * TH.noise(S.shape, (1900 / h,) * 3, seed + 77) + .62) / .75, 0, 1); return t * t * (3 - 2 * t)


# around：四面都長瘤（大雲塔用；小雲、濃積雲塔不給就照舊）
# boost（0～1，四分之一格）：墊平過的地方要把瘤長回來，不然會糊成一片
def grow(F, dx, lv=LV, seed=5, base=1000., keep=KEEP, ridge=False, boost=None, around=False):
    sh = F.shape; z = np.arange(sh[0], dtype=np.float32)[:, None, None] * dx
    for i, (lam, amp, wa) in enumerate(lv):
        if i == 2: F = D.sdf(flatbase(F + 75 * TH.noise(sh, (620 / dx,) * 3, seed + 60) + 34 * TH.noise(sh, (270 / dx,) * 3, seed + 61), dx, base), dx)      # 大面加一點柔的起伏（不是圓頂，才不像氣球）；先切好雲底，再長最小的兩級，底邊才不會像融化的蠟
        S = nd.gaussian_filter(F[::4, ::4, ::4], .5 + .15 * lam / dx / 4); g = np.gradient(S, dx * 4); up = -g[0] / (np.sqrt(sum(q * q for q in g)) + 1e-3)
        if i == 0:
            cl = TH.noise(S.shape, (2500. / dx / 4,) * 3, seed + 90); A = np.clip(.75 + .2 * up + .2 * cl, .3, 1.2)
        else:
            if i == 1: M = (skin if around else mask)(S, dx * 4, seed); M = M if boost is None else np.maximum(M, .7 * boost)      # 只算一次：三級瘤長在同一批地方，其他地方整片留平
            if i == 2 and ridge: M = M * (crest(S, dx * 4) if boost is None else np.maximum(crest(S, dx * 4), .6 * boost))      # 最細的兩級只留在凸稜上
            if i == 2 and around: hol = np.clip((S - nd.gaussian_filter(S, 600 / dx / 4)) / 200, -1, 1); M = M * np.clip(.52 + .50 * TH.noise(S.shape, (1500 / dx / 4,) * 3, seed + 78) + .55 * hol, .06, 1.1)      # 有的地方密、有的地方幾乎沒有，凸出來的地方多：整面一樣密就是火山灰【提案】
            if i == 3 and around: M = M * (.3 + .7 * np.clip((S - nd.gaussian_filter(S, 210 / dx / 4) + 8) / 45, 0, 1))      # 最細一級多長在上一級的瘤頂，縫裡少，大小才分得出層
            cl = TH.noise(S.shape, (max(lam * 2.2, 600.) / dx / 4,) * 3, seed + 90 + i); k = keep[i]; A = k + (1 - k) * M ** (.8 + .5 * (i - 1)) * np.clip(.85 + .4 * cl, .15, 1.3)
        A = D.zoom(A.astype(np.float32), sh, (0, 0, 0), (.25,) * 3) * np.clip((z - base) / 800, .3 if i < 2 else .75, 1)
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


def clean(F):
    """拿掉飄在旁邊的碎點"""
    L, n = nd.label(F[::2, ::2, ::2] > 0); c = np.bincount(L.ravel()); bad = (c < 3000)[L] & (L > 0); print('碎點', int(((c < 3000).sum())), '個', flush=True)
    b = nd.binary_dilation(bad, iterations=2) & ~nd.binary_dilation((L > 0) & ~bad, iterations=1); b = np.repeat(np.repeat(np.repeat(b, 2, 0), 2, 1), 2, 2)[:F.shape[0], :F.shape[1], :F.shape[2]]; F[b] = np.minimum(F[b], -30); return F
