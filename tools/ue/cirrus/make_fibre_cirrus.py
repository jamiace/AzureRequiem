# -*- coding: utf-8 -*-
"""長絲卷雲（類型 17 羽毛長尾、18 大片纖維、19 柔薄幕加幾束細絲）。對照導演照片 02、21、40、29。
做法：先放大小懸殊的雲頭（厚、迎風側邊清楚），再沿著慢慢轉彎的風往下游拖出尾巴，越遠越薄；細絲是粗細混雜的雜訊沿同一個風抹開，
只在薄的地方把雲拆成絲，厚的地方留住整片。風向幾十公里內會轉 20～40 度，絲才不會全部平行。
用法：python make_fibre_cirrus.py 17.npy 18.npy 19.npy；2048²（AZR_N=1024 是草稿）、四邊無縫、種子固定"""
import os, sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy import ndimage as nd
from numba import njit, prange
from cirrus_core import spec, ss
N, KM = int(os.environ.get('AZR_N', 2048)), 56.; PX = N / KM


@njit(parallel=True, fastmath=True, cache=False)
def advect(S, u, v, L, step, n, both, pw):
    """沿風往上游走，把 S 依距離遞減加起來。L＝每一點的長度（像素）；both＝兩邊都走（抹開細絲用）；pw>1 偏向最厚的那一點"""
    H = S.shape[0]; O = np.zeros_like(S)
    def bil(F, x, y):
        x0 = int(np.floor(x)); y0 = int(np.floor(y)); a = x - x0; b = y - y0; x0 %= H; y0 %= H; x1 = (x0 + 1) % H; y1 = (y0 + 1) % H
        return (F[y0, x0] * (1 - a) + F[y0, x1] * a) * (1 - b) + (F[y1, x0] * (1 - a) + F[y1, x1] * a) * b
    for j in prange(H):
        for i in range(H):
            s = S[j, i] ** pw if pw != 1. else S[j, i]; w = 1.; l = L[j, i]
            for d in range(2 if both else 1):
                x = float(i); y = float(j); g = -1. if d == 0 else 1.
                for k in range(1, n + 1):
                    x += g * step * bil(u, x, y); y += g * step * bil(v, x, y); q = k * step / l
                    if q > 3.: break
                    e = np.exp(-q) if not both else np.exp(-q * q); c = bil(S, x, y); s += e * (c ** pw if pw != 1. else c); w += e
            O[j, i] = (s / w) ** (1. / pw) if pw != 1. else s / w
    return O


def sp_(seed, lo, hi, sl=2., a=1.): return spec(2048, seed, lo, hi, sl, a, km=KM)[::2048 // N, ::2048 // N].astype('f4')


def wind(seed, turn, lo=22, hi=60):
    """慢慢轉彎的風（從流函數來，不會有源或匯）；主方向 +x"""
    p = sp_(seed, lo, hi, 3.); gy = (np.roll(p, -1, 0) - np.roll(p, 1, 0)); gx = (np.roll(p, -1, 1) - np.roll(p, 1, 1)); k = turn / np.sqrt((gx ** 2 + gy ** 2).mean())
    u, v = 1. + k * gy, -k * gx; m = np.sqrt(u * u + v * v) + 1e-3; return (u / m).astype('f4'), (v / m).astype('f4')


def layer(seed, turn, cover, tail, fib, tuft, veil, head, ax):
    """turn＝風轉多少；cover＝雲頭門檻（大＝少）；tail＝尾巴長（km）；fib＝拆成絲的程度；tuft＝碎絮；veil＝底下的薄幕；head＝雲頭大小（km）；ax＝雲頭拉長"""
    sp = lambda k, lo, hi, sl=2., a=1.: sp_(seed + k, lo, hi, sl, a); u, v = wind(seed, turn); nz = lambda F: F / F.std(); st = 2. * N / 2048
    # 風裡的小亂流：絲會輕輕抖、分岔、交會，不是一把梳子
    for k, (lo, hi, q) in enumerate(((1.2, 9, .16), (.6, 3.5, .06))):
        p = sp(20 + k, lo, hi, 2.6); gy = np.roll(p, -1, 0) - np.roll(p, 1, 0); gx = np.roll(p, -1, 1) - np.roll(p, 1, 1); s = q / np.sqrt((gx ** 2 + gy ** 2).mean()); u = u + s * gy; v = v - s * gx
    big = sp(2, 9, 40, 2.4); d = sp(1, head * .35, head * 4, 2.1, ax) + .75 * big - cover; c = sp(8, .07, 1.6, 1.7); c2 = sp(3, .2, 3.0, 1.9, 1.4)
    h = ss(-.1, 1.7, d + .45 * c2 + .16 * c) ** 1.2
    L = (tail * PX * np.exp(.5 * sp(4, 5, 24, 2.4))).astype('f4').clip(1. * PX, 2.2 * tail * PX)
    f1 = nz(advect(sp(5, .07, .8, 1.3), u, v, np.full_like(L, .7 * PX), st, 40, True, 1.)); f2 = nz(advect(sp(6, .3, 2.6, 1.6), u, v, np.full_like(L, 1.8 * PX), 2 * st, 50, True, 1.))
    z = ss(-.8, .9, sp(7, 3, 16, 2.4))      # 1＝這一帶看得出絲；0＝碎絮
    F = nz((.15 + .40 * z) * f1 + (.35 + .45 * z) * f2 + (.75 - .5 * z) * c + .35 * c2)
    D = advect((h * np.exp(.45 * f2 + .25 * c2)).astype('f4'), u, v, L, 5. * N / 2048, int(3 * L.max() / (5. * N / 2048)) + 1, False, 1.)
    D = nd.gaussian_filter(1.15 * D + .35 * h, .06 * PX, mode='wrap')      # 尾巴＝越遠越薄；雲頭自己再厚一點
    a = fib * (.045 + .17 * D * np.exp(-1.6 * D) * 2.7); e = D + a * F - .07
    T = np.log1p(np.exp(14. * e)) / 14.; T = T * ss(-.05, .16, e) * np.exp(tuft * (c * .7 + c2 * .5) * ss(.05, .5, D)); T = T ** 1.25 * 1.2
    V = nd.gaussian_filter(D, 1.4 * PX, mode='wrap') * ss(-1., 1., sp(9, 6, 28, 2.6)) + .16 * ss(-.4, 1.8, big)
    return T + veil * V * np.exp(.22 * f2 + .12 * c2)


def finish(T, k, cap):
    T = np.maximum(T * k - .010, 0); T = cap * (1 - np.exp(-T / cap)); T *= ss(0, .015, T); return (1 - np.exp(-T)).astype(np.float32)


def feather(): return finish(layer(3100, .30, .95, 5.0, .75, .32, .18, 3.2, 1.6), .62, .95)
def sheet(): return finish(layer(3200, .34, .25, 4.0, .85, .42, .24, 5.0, 1.3), .44, .95)
def veil(): return finish(layer(3300, .25, 1.05, 7.0, .55, .22, .70, 6.0, 2.0), .50, .75)


if __name__ == '__main__':
    for f, g in zip(sys.argv[1:4], (feather, sheet, veil)):
        A = g(); np.save(f, A); print(f, '空白 %.0f%% >.05 %.0f%% >.15 %.0f%% >.3 %.0f%% 最大 %.2f 平均 %.3f' % tuple([100 * (A == 0).mean()] + [100 * (A > t).mean() for t in (.05, .15, .3)] + [A.max(), A.mean()]), flush=True)
