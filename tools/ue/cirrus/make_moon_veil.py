# -*- coding: utf-8 -*-
"""月夜雲海的上層（兩張）：一層一層互相交疊的柔軟薄雲。每一層是一片有自己走向、寬窄、彎度的薄片，迎風邊較清楚、背風邊融開，順自己的走向帶細紋。
用法：python make_moon.py 主層.npy [遠層.npy]；2048×2048、四邊無縫、種子固定。欄＝貼圖 x 軸（查表 Dir 的走向）；值＝從正下方看的不透明度"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2'); sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
import numpy as np
from scipy import ndimage as nd
from cirrus_core import spec, bil, ss
import numba as nb
N = 2048


@nb.njit(parallel=True, fastmath=True)
def sample(F, X, Y):
    O = np.empty(X.shape, np.float32)
    for j in nb.prange(X.shape[0]):
        for i in range(X.shape[1]): O[j, i] = bil(F, X[j, i], Y[j, i])
    return O


def sheet(T, km, P, WX, WY, FIB, MOT, r):
    """疊上一片：P＝x, y, 走向（度）, 長, 寬, 彎, 濃, 邊緣銳利度"""
    px = N / km; x0, y0, ang, ln, wd, bow, a, edge = P; R = int((.62 * ln + 5) * px); R = min(R, N // 2 - 1); jj = np.arange(int(y0 * px) - R, int(y0 * px) + R); ii = np.arange(int(x0 * px) - R, int(x0 * px) + R)
    sel = np.ix_(jj % N, ii % N); X, Y = np.meshgrid(ii / px - x0, jj / px - y0); X = (X + WX[sel]).astype(np.float32); Y = (Y + WY[sel]).astype(np.float32); c, s = np.cos(np.radians(ang)), np.sin(np.radians(ang)); u = X * c + Y * s; v = -X * s + Y * c
    o = r.uniform(0, N, 4); f = sample(FIB, (u * px + o[0]).astype(np.float32), ((v - bow * (.5 - (2 * u / ln) ** 2)) * px * r.uniform(.8, 1.3) + o[1]).astype(np.float32)); m = sample(MOT, (u * px + o[2]).astype(np.float32), (v * px + o[3]).astype(np.float32))
    t = (2 * u + (.6 + .06 * ln) * f + .09 * ln * m) / ln; k = np.clip(1 - t * t, 0, 1); ph = r.uniform(0, 6.28); h = wd / 2 * (.12 + .88 * k ** .8) * (1 + .25 * np.sin(4 * t + ph)); q = (v - bow * (.5 - t * t) - .10 * wd * m) / h      # 兩端尖、寬窄有變化
    up = ss(-1, -1 + 1.25 - .75 * edge, q); dn = 1 - ss(-.35, 1., q); a = a * min(1., .45 + ln / 16); w = ss(0, .8, k) * up * dn ** 1.2
    T[sel] += a * w * np.exp(.24 * f + .55 * m)


def build(seed, km, groups, loose, amp):
    r = np.random.default_rng(seed); sp = lambda k, lo, hi, sl, ax=1.: spec(N, seed + k, lo, hi, sl, ax, km)
    WX = 1.3 * sp(1, 12, 50, 2.8) + .22 * sp(2, 2, 9, 2.4); WY = 1.1 * sp(3, 12, 50, 2.8) + .09 * sp(4, 1.5, 9, 2.4, 2.5)      # 整片共用的彎曲：鄰近的層跟著同一股風
    FIB = .8 * sp(5, .06, 2.8, 1.5, 4.5) + .5 * sp(8, .05, 1.2, 1.2, 1.8); FIB = (FIB * (.6 + .4 * ss(-1, 1, sp(6, 2, 9, 2.)))).astype(np.float32); MOT = sp(7, .4, 8, 1.8, 2.2); T = np.zeros((N, N), np.float32)
    for x, y, ang, sx, sy, n, ln, wd, a in groups:      # 一群：互相交疊、彼此差 5～25 度、大小懸殊
        for i in range(n):
            S = np.exp(.60 * r.normal() - .1) if i else 1.35; S = float(np.clip(S, .22, 1.7)); d = r.normal(size=2); L = min(ln * S, .74 * km); sheet(T, km, ((x + sx * d[0]) % km, (y + sy * d[1]) % km, ang + 13 * r.normal(), L, max(1.1, wd * S ** 1.1 * np.exp(.35 * r.normal())), .10 * L * r.normal(), min(a * np.exp(.45 * r.normal() - .1), 1.5 * a), r.uniform(.1, .75)), WX, WY, FIB, MOT, r)
    for _ in range(loose): L = float(np.clip(5 * np.exp(.6 * r.normal()), 2, 15)); sheet(T, km, (*r.uniform(0, km, 2), 22 * r.normal(), L, L * r.uniform(.12, .3), .08 * L * r.normal(), amp * np.exp(.5 * r.normal()), r.uniform(.2, .7)), WX, WY, FIB, MOT, r)
    T = np.maximum(T - .006, 0); T = .40 * (1 - np.exp(-T / .40)); return (T * ss(0, .015, T)).astype(np.float32)


near = lambda: build(41, 56., [(15, 16, -6, 7, 5, 11, 20, 4.0, .085), (39, 34, 14, 6, 5, 9, 17, 3.4, .075), (44, 9, 4, 4, 3, 5, 11, 2.0, .06), (9, 44, 20, 5, 3, 5, 12, 2.4, .06)], 12, .055)
high = lambda: build(77, 48., [(14, 30, 10, 7, 6, 7, 18, 4.5, .06), (36, 10, -12, 5, 4, 6, 14, 2.6, .055)], 8, .04)

if __name__ == '__main__':
    import time; t = time.time()
    for f, g in zip(sys.argv[1:], (near, high)):
        B = g(); np.save(f, B); d = lambda a: float(abs(a).mean())
        print('%s %.0f 秒；空白 %.0f%%、>0.05 佔 %.0f%%、最大 %.2f；接縫 橫 %.5f/%.5f 直 %.5f/%.5f' % (f, time.time() - t, 100 * (B == 0).mean(), 100 * (B > .05).mean(), B.max(), d(B[:, 0] - B[:, -1]), d(B[:, 1] - B[:, 0]), d(B[0] - B[-1]), d(B[1] - B[0])))
