# -*- coding: utf-8 -*-
"""平常白天（第 11 組）的高空雲，兩張：上層＝撕碎的薄紗，邊上拉出羽毛狀纖維，夾幾區細碎小片；下層＝扁長雲片，一側邊緣清楚、另一側散開，長短懸殊、聚成幾群。
用法：python make_day05_highs.py 上層.npy 下層.npy；2048²、四邊無縫、種子固定、值＝從正下方看的不透明度。只用 numpy、scipy、numba、cirrus_core"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2'); sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy import ndimage as nd
from cirrus_core import spec, ss, samp, backmap, trail
N = 2048; I, J = np.meshgrid(np.arange(N, dtype=np.float32), np.arange(N, dtype=np.float32))


class Tile:
    def __init__(s, km, seed): s.km = km; s.px = N / km; s.seed = seed
    def sp(s, k, lo, hi, sl, ax=1.): return spec(N, s.seed + k, lo, hi, sl, ax, km=s.km)
    def blur(s, F, r): return nd.gaussian_filter(F, r * s.px, mode='wrap')
    def loc(s, cx, cy, an, dx=0., dy=0.):
        h = s.km / 2; x = (I / s.px - cx + h) % s.km - h + dx; y = (J / s.px - cy + h) % s.km - h + dy; a = np.radians(an); return x * np.cos(a) + y * np.sin(a), -x * np.sin(a) + y * np.cos(a)
    def wind(s, k, amp, lo, hi, ax):
        p = s.sp(k, lo, hi, 2.4, ax); py, px = np.gradient(p); u, v = py, -px; q = np.sqrt((u * u + v * v).mean() / 2); return (u / q * amp * s.px).astype(np.float32), (v / q * amp * s.px).astype(np.float32)


# x, y, 長半徑, 寬半徑, 走向（度）, 濃度
VEIL = [(13, 15, 11, 5.0, 14, 1.0), (24, 25, 6.5, 2.6, -28, .8), (40, 36, 9, 3.6, 30, .95), (45, 9, 4.5, 1.8, -12, .7), (9, 41, 5.5, 1.7, 36, .7), (29, 45, 3.5, 1.3, -10, .55)]


def upper(km=48., seed=1400):
    s = Tile(km, seed); sp = s.sp; wx, wy = .9 * sp(1, .8, 9, 2.0), .9 * sp(2, .8, 9, 2.0); E = 0
    for k, (cx, cy, a, b, an, q) in enumerate(VEIL):
        x, y = s.loc(cx, cy, an, wx * b / 3, wy * b / 3); y = y - .2 * a * ((x / a) ** 2 - .4) * (1 if k % 2 else -1); E = E + q * np.exp(-np.abs(x / a) ** 2.2 - np.where(y > 0, np.abs(y / (1.5 * b)) ** 1.5, np.abs(y / (.8 * b)) ** 2.2))
    lump = sp(3, .3, 6, 1.8); fine = sp(4, .05, .8, 1.1); U, V = s.wind(5, .50, 6., 28, 2.6); u2, v2 = s.wind(6, .09, .7, 5, 1.5); U += u2; V += v2; T = 0
    A = np.radians(18) * sp(11, 5, 28, 2.6) + np.radians(30); cu, su = np.cos(A), np.sin(A); FL = .7 * s.px * np.exp(.6 * sp(12, .8, 9, 1.8))
    for t, w, th, c in ((.6, .42, .62, 1.25), (1.6, .46, .36, 1.25), (3.0, .55, .20, 1.2)):      # 同一團雲的三個年紀：年輕的撕成塊，老的拉成纖維
        X, Y = backmap(U, V, t, int(8 + 7 * t)); e = samp(E, X, Y); d = samp(lump, X, Y) + samp(fine, X, Y) * .34; p = w * np.maximum(e - th * .8 + .11 * samp(lump, X, Y), 0) * np.exp(c * d - .5 * c * c)
        if t > 2: p = .6 * p + .4 * trail(p, cu, su, FL, 10)      # 拖長會變成刷子刷的平行直絲（r28 實拍），只留短的
        T = T + p
        if t == 1.6: veil = s.blur(e, .5)
    T = T + .15 * veil * np.exp(.55 * sp(7, .5, 9, 1.8)) * ss(.08, .6, veil)
    X, Y = backmap(U, V, .7, 12); zone = ss(1.3, 2.6, sp(8, 3, 18, 2.2) + .5 * lump); T = T + .26 * zone * samp(np.clip(sp(9, .10, 1.6, 1.7) + .9 * sp(10, .6, 4, 1.8) - .5, 0, 3) ** 1.3 * np.exp(.35 * fine), X, Y)
    x, y = s.loc(13.9, 47.2, 0); T = T * (1 - ss(2.8, 1.4, np.hypot(x, y * .8)))      # 收掉一條孤單的彎鉤（低空看像逗號）
    return .24 * T


# 一群：x, y, 散開 x, 散開 y, 片數, 最長（半長 km）, 濃度
GROUP = [(16, 17, 8, 6.5, 15, 7, .85), (41, 33, 7, 5.5, 12, 6, .9), (36, 7, 4, 2.5, 5, 4.5, .7), (8, 44, 5, 3, 6, 5.5, .75)]


def lower(km=56., seed=1500):
    s = Tile(km, seed); sp = s.sp; r = np.random.default_rng(seed); wx = sp(1, .5, 9, 1.9, 1.6); wy = sp(2, .25, 7, 1.7, 2.2); big = sp(3, 5, 26, 2.6); lump = sp(4, .25, 5, 1.7, 2.2); fine = sp(5, .05, 1.0, 1.2, 2.5); T = np.zeros((N, N), np.float32); H = T.copy()
    P = []
    for x, y, sx, sy, n, L, q in GROUP:
        for i in range(n): a = L if i == 0 else L * np.clip(np.exp(-1.15 + .75 * r.normal()), .10, .8); P.append((x + (sx * r.normal() if i else 0), y + (sy * r.normal() if i else 0), a, min(a ** .75 * r.uniform(.2, .48), .30 * a), 9 * r.normal(), q * np.exp(.3 * r.normal())))
    for _ in range(9): a = float(np.clip(1.3 * np.exp(.6 * r.normal()), .5, 4)); P.append((*r.uniform(0, km, 2), a, a * r.uniform(.15, .35), 16 * r.normal(), .6))
    for x, y, a, b, an, q in P:
        u, v = s.loc(x, y, an, .16 * a * wx, 0.); v = v + .42 * b * wy + .10 * a * (big - .3); f = u / a      # 邊緣撕碎、順著大塊彎一點
        h = b * np.clip(1 - np.abs(f) ** 2.2, 0, 1) ** .7 + 1e-3; w = v / h; body = ss(-1.0, -.62, w) * (1 - ss(-.35, 1.5, w)) * ss(0, .5, 1 - np.abs(f))      # -v 側清楚、+v 側散開
        H = np.maximum(H, q * body); T = T + .45 * q * body
    D = .6 * H + .4 * T; tear = ss(-1.0, .6, sp(7, .4, 7, 1.7, 1.5) + 1.8 * D - .5); D = D * (.12 + .88 * tear) * np.exp(.55 * lump + .30 * fine - .2)      # 片裡撕開幾道縫，不是一整塊
    A = np.radians(24) * sp(8, 3, 14, 2.4); z = s.blur(D, .12); F = .5 * trail(z, np.cos(A + 1.05), np.sin(A + 1.05), .35 * s.px * np.exp(.5 * sp(9, 1, 8, 1.8)), 9) + .5 * trail(z, np.cos(A + .2), np.sin(A + .2), .6 * s.px * np.exp(.5 * sp(10, 1, 8, 1.8)), 9)      # 散開那側拖出來的絮
    return .30 * (.62 * D + .55 * F * np.exp(.35 * fine + .3 * lump - .1))


def finish(T, km, cap=.55):
    m = nd.gaussian_filter(T, .9 * N / km, mode='wrap'); T = T * ss(.004, .016, m)      # 孤單的細線、小鉤收掉，只留成片的
    T = np.maximum(T - .010, 0); T = cap * (1 - np.exp(-T / cap)); T = T * ss(0, .012, T); return (1 - np.exp(-T)).astype(np.float32)


if __name__ == '__main__':
    import time
    for f, g, km in zip(sys.argv[1:3], (upper, lower), (48., 56.)):
        t = time.time(); A = finish(g(), km); np.save(f, A); d = lambda a: float(abs(a).mean())
        print('%s %.0f 秒：空白 %.0f%% >.02 %.0f%% >.05 %.0f%% >.12 %.0f%% p99 %.2f 最大 %.2f；接縫 %.4f/%.4f %.4f/%.4f' % (f, time.time() - t, 100 * (A == 0).mean(), 100 * (A > .02).mean(), 100 * (A > .05).mean(), 100 * (A > .12).mean(), np.percentile(A, 99), A.max(), d(A[:, 0] - A[:, -1]), d(A[:, 1] - A[:, 0]), d(A[0] - A[-1]), d(A[1] - A[0])))
