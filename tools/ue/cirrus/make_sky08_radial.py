# -*- coding: utf-8 -*-
"""日落 08 的放射碎片雲帶。x 軸＝帶子走向（設 Dir 朝太陽），透視讓平行的帶子從太陽張開。
每條帶子先畫中心線（彎、寬窄變、會斷、走向可偏），再在帶子裡撒碎粒，沿斜交的風拖出短纖維。用法：python make_rad.py 輸出.npy（主層，類型 4）；python make_rad.py 輸出.npy 2（第二層，類型 5）；種子固定"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
import numpy as np
from scipy import ndimage as nd
from cirrus_core import spec, ss, flow, trail, samp
N, KM = 2048, 56.; PX = N / KM
Y, X = np.mgrid[0:N, 0:N].astype(np.float32)
sp = lambda s, lo, hi, sl=2., ax=1.: spec(N, s, lo, hi, sl, ax, km=KM)


def n1(r, t, scale, o=3):
    v = 0; a = 1.
    for _ in range(o): v = v + a * np.sin(t / scale * 6.283 + r.uniform(0, 6.283)); a *= .6; scale *= .43
    return v / 1.2


def bands(seed, rows):
    """rows：(中心 x, y km, 長 km, 半寬 km, 偏角 度, 濃度)。回傳帶子的濃度圖與「離中心多遠」（帶正負，-1～1）"""
    r = np.random.default_rng(seed); D = np.zeros((N, N), np.float32); M = 512; m = M / KM; g = np.zeros((M, M), np.float32)
    yy, xx = np.mgrid[0:M, 0:M].astype(np.float32)
    for x, y, L, w, a, d in rows:
        t = np.arange(-L / 2, L / 2, .22); f = 2 * t / L; a = np.radians(a); c = n1(r, t, max(18, L * .9), 2) * .055 * L * .5; ww = w * np.exp(.42 * n1(r, t, 11, 3)) * (1 - .75 * abs(f) ** 2.5)
        e = d * (1 - f * f) ** .7 * (.55 + .45 * ss(-1.0, .3, n1(r, t, 15, 3))); px = x + t * np.cos(a) - c * np.sin(a); py = y + t * np.sin(a) + c * np.cos(a); b = np.zeros((M, M), np.float32)
        for k in range(len(t)):      # 帶子一側較利、一側拖散
            q = max(ww[k], .15) * m; R = int(3.2 * q) + 2; cx, cy = px[k] * m, py[k] * m; I = np.arange(int(cx) - R, int(cx) + R + 1); J = np.arange(int(cy) - R, int(cy) + R + 1); dx = (I - cx)[None]; dy = (J - cy)[:, None]; v = -dx * np.sin(a) + dy * np.cos(a); u = dx * np.cos(a) + dy * np.sin(a)
            G = np.exp(-.5 * (u / (.8 * q)) ** 2 - .5 * (v / np.where(v > 0, 1.5 * q, .62 * q)) ** 2) * e[k]; ix = np.ix_(J % M, I % M); b[ix] = np.maximum(b[ix], G)
        g = 1 - (1 - g) * (1 - np.clip(b, 0, .97))
    return np.clip(nd.zoom(np.pad(nd.gaussian_filter(g, .8, mode='wrap'), 2, mode='wrap'), N / M, order=1, mode='nearest', grid_mode=True)[2 * N // M:-2 * N // M, 2 * N // M:-2 * N // M], 0, 1).astype(np.float32)


def shred(D, seed, size, ang, L, cover, vary=.35):
    """碎粒＋短拖尾。size＝碎粒大小 km，ang＝拖尾方向（度），L＝拖尾 km，cover＝帶子中央大約多滿"""
    g = sp(seed, size * .4, size * 2.6, 1.3) + .5 * sp(seed + 1, size * 2, size * 9, 1.6)
    q = 1.15 - 2.3 * cover * D - .25 * sp(seed + 2, 1.5, 9); S = ss(0, .9, g / 1.12 - q) * ss(.02, .2, D)      # 帶子越濃，碎粒越多
    th = np.radians(ang) + vary * sp(seed + 3, 2., 16, 2.2); u, v = flow(N, seed + 4, .10, 1., 7)
    ln = L * PX * np.exp(.5 * sp(seed + 5, 1.5, 12)); T = trail(S, np.cos(th) + u, np.sin(th) + v, ln, 9); return T.astype(np.float32)


def build(seed=8):
    R = [  # x, y, 長, 半寬, 偏角, 濃度
        (20, 3, 52, 1.0, 2, .95), (44, 6.5, 32, .55, -9, .85), (24, 10.5, 50, 1.25, -3, .97), (17, 16.8, 34, .55, 5, .95), (44, 17.5, 34, .75, 5, .9), (22, 21.5, 40, .7, 7, .95),
        (30, 28.5, 54, 1.45, 2, 1.), (12, 33.5, 32, .6, -7, .92), (46, 35.5, 32, .9, 8, .9), (22, 38.5, 40, .7, 3, .95), (32, 44, 48, 1.1, 4, .97), (12, 49, 32, .75, -6, .92), (46, 51, 28, .5, 11, .85),
        (34, 14, 16, .35, 24, .8), (16, 42, 14, .35, -24, .8), (50, 25, 15, .4, -20, .8), (20, 25.5, 16, .3, 16, .8)]
    D = bands(seed, R); wx, wy = .7 * PX * sp(seed + 20, 2, 14, 2.4), .38 * PX * sp(seed + 21, 2.2, 16, 2.4); D = samp(D, X + wx, Y + wy)
    D = np.clip(D * (1 + .28 * sp(seed + 22, .8, 9, 1.8, 2.5)) + .42 * ss(.7, 2.2, sp(seed + 23, 1.5, 9, 2., 1.8)), 0, 1.1)
    a = shred(D, seed + 30, .42, 57, 1.1, .75); b = shred(D, seed + 40, .2, 48, .55, .68); c = shred(D, seed + 50, 1.1, 66, 2.0, .62)
    T = .50 * a + .52 * b + .46 * c; T = T * (.5 + .5 * ss(0, .7, D)); T = T * np.exp(.42 * sp(seed + 60, .2, 4, 1.6))
    T = T * (1 - .8 * ss(.15, 1.1, sp(seed + 64, .9, 7, 1.7, .7)) * ss(.25, .8, D))      # 濃的地方開洞，不連成一整塊
    T = samp(T, X + .05 * PX * sp(seed + 61, .3, 2), Y + .05 * PX * sp(seed + 62, .3, 2))
    V = nd.gaussian_filter(T, 22, mode='wrap'); T = T + .22 * V * ss(-.8, 1.2, sp(seed + 63, .5, 6))      # 帶子裡墊一點薄紗
    T = np.maximum(T - .065, 0) * .70; T = .46 * (1 - np.exp(-T / .46)); T[T < .003] = 0; return T.astype(np.float32), D


def second(seed=108):
    """第二層：零星的陪襯。細碎小片群、幾束羽毛、很淡的薄紗；大半是空的"""
    R = [(12, 12, 15, 1.5, 30, .9), (40, 20, 18, .9, -25, .9), (26, 40, 13, 1.9, 8, .85), (50, 46, 11, .7, 40, .9), (6, 32, 9, .5, -35, .8), (33, 5, 9, .6, 15, .8), (20, 26, 8, .6, -10, .9), (46, 34, 9, .5, 20, .9), (4, 48, 12, .8, -15, .9), (30, 31, 7, .5, 45, .9), (52, 8, 9, .7, -40, .9), (15, 53, 8, .4, 25, .9)]
    D = bands(seed, R); D = samp(D, X + .9 * PX * sp(seed + 20, 2, 14, 2.4), Y + .9 * PX * sp(seed + 21, 2, 14, 2.4)); D = np.clip(D * (1 + .35 * sp(seed + 22, .6, 7, 1.7)), 0, 1.1)
    w = ss(-.5, .6, sp(seed + 24, 8, 30, 2.4)); a = shred(D, seed + 30, .3, 75, .22, 1.05, .6) + .6 * shred(D, seed + 35, .7, 30, .9, .9, .5); b = shred(D, seed + 40, .35, 20, 2.2, .85, .3)      # 小片群、羽毛各佔不同地方
    V = nd.gaussian_filter(D, 14, mode='wrap') * np.clip(.5 + .4 * sp(seed + 50, .3, 6, 1.6, 2.), 0, 2)
    T = .55 * a * w + .55 * b * (1 - w) + .16 * V; T = np.maximum(T * np.exp(.3 * sp(seed + 60, .3, 5, 1.8)) - .05, 0) * .55; T = .40 * (1 - np.exp(-T / .40)); T[T < .003] = 0; return T.astype(np.float32)


if __name__ == '__main__':
    B = second() if '2' in sys.argv[2:] else build()[0]; np.save(sys.argv[1], B); g = lambda a: float(abs(a).mean())
    print('空白 %.0f%%、>0.05 %.0f%%、>0.15 %.0f%%、最大 %.2f；無縫 %.4f/%.4f %.4f/%.4f' % (100 * (B == 0).mean(), 100 * (B > .05).mean(), 100 * (B > .15).mean(), B.max(), g(B[:, 0] - B[:, -1]), g(B[:, 1] - B[:, 0]), g(B[0] - B[-1]), g(B[1] - B[0])))
