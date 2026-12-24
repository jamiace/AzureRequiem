# -*- coding: utf-8 -*-
"""日落餘暉的高空雲（兩張）：①寬大柔軟的薄幕（內有纖維與濃淡）②細碎小片＋一小撮纖維雲＋幾片小莢狀。
用法：python make_glow.py 薄幕.npy [小片.npy]；2048×2048、四邊無縫、種子固定。欄＝貼圖 x 軸（查表 Dir 的走向）、列＝往右手邊；值＝從正下方看的不透明度"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2'); sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
import numpy as np, numba as nb
from scipy import ndimage as nd
from cirrus_core import spec, flow, trail, samp, ss
N = 2048; J, I = np.mgrid[0:N, 0:N].astype(np.float32)
wrap = lambda d, p: (d + p / 2) % p - p / 2


def patch(km, x0, y0, ang, ln, wd, bow, up, dn, X, Y):
    """一片：沿彎的中線，長 ln 寬 wd（km）；up／dn＝兩側邊緣各多柔（1＝整個半寬都在淡出）；兩端慢慢收尖"""
    dx = wrap(X - x0, km); dy = wrap(Y - y0, km); c, s = np.cos(np.radians(ang)), np.sin(np.radians(ang))
    u = (dx * c + dy * s) / (ln / 2); v = -dx * s + dy * c; t = np.clip(1 - u * u, 0, 1); q = (v - bow * (t - .5)) / (wd / 2 * (.25 + .75 * t))
    return ss(0, .55, t) * np.where(q < 0, 1 - ss(1 - up, 1, -q), 1 - ss(1 - dn, 1, q)), u, q


def fibers(seed, km, amp, L, lo=.05, hi=3., bend=.35, sl=1.3):
    """順風的纖維：碎雜訊沿緩緩彎曲的風拖長；疏密懸殊（少數濃的絲、多數淡），長短隨地方不同"""
    px = N / km; u, v = flow(N, seed, bend, 9, 40, 2.6); a, b = flow(N, seed + 1, .07, .8, 5, 2.4); LL = L * px * np.exp(.8 * spec(N, seed + 3, 3, 18, 2., km=km))
    S = np.exp(amp * spec(N, seed + 2, lo, hi, sl, km=km)); T = trail(S, 1 + .2 * u + a, v + b, np.clip(LL, 6, 500)); T = np.log(T / nd.gaussian_filter(T, 2.5 * px, mode='wrap')); return (T / T.std()).astype(np.float32)


def veil(seed=5, km=56.):
    px = N / km; X, Y = I / px, J / px; sp = lambda k, lo, hi, sl, ax=1.: spec(N, seed + k, lo, hi, sl, ax, km)
    F = fibers(seed + 10, km, 1.3, 5., .05, 5., .8, 1.7); F2 = fibers(seed + 60, km, 1.2, 1.2, .05, 2.5, 1.1, 1.6); fl = sp(30, .5, 7, 2., 4.)
    zone = ss(-.8, 1., sp(5, 5, 24, 2.4))
    x = X + 1.8 * sp(1, 6, 40, 2.8) + .5 * sp(2, 1, 8, 2.4) + .32 * F * (.4 + zone) + 1.1 * fl; y = Y + 1.8 * sp(3, 6, 40, 2.8) + .45 * sp(4, 1, 8, 2.4)      # 邊緣：大彎、小彎、長短不一的絲
    big = sp(7, 1.2, 14, 2.2, 1.8); cell = sp(6, .10, 2.2, 1.9, 1.1); O = np.zeros((N, N), np.float32)
    for x0, y0, ang, ln, wd, bow, up, dn, a, lean in PATCH8:
        e, u, q = patch(km, x0, y0, ang, ln, wd, bow, up, dn, x, y); O = O + a * e ** 1.15 * np.exp(-lean * q + .45 * np.sin(2.4 * u + 1.2)) + .16 * a * ss(-1.5, .6, e * 2 - .8) * e ** .5      # 一側與一段較濃，底下墊一層更寬更淡的
    T = O * np.exp(.50 * big + .26 * F * (1.1 - .8 * zone) + .11 * F2 + .15 * cell * (.3 + zone) + .22 * sp(31, .3, 6, 2.2, 1.5)); T = np.maximum(T - .005, 0); T = .42 * (1 - np.exp(-T / .42)); return (T * ss(0, .015, T)).astype(np.float32)


# x, y, 走向, 長, 寬, 彎, 上緣柔, 下緣柔, 濃, 偏向哪側
PATCH8 = [(29, 21, 10, 60, 31, 5, 1., .95, .130, .75), (39, 50, -16, 34, 15, -2.5, 1., 1., .09, -.4), (9, 3, 20, 20, 9, 1., 1, 1., .06, .3)]


@nb.njit(fastmath=True)
def draw(Q, X, Y, W, G):
    n = Q.shape[0]
    for k in range(len(X) - 1):
        dx = X[k + 1] - X[k]; dy = Y[k + 1] - Y[k]; L = np.sqrt(dx * dx + dy * dy); m = max(1, int(np.ceil(L / (.6 * W[k])))); dl = L / m
        for q in range(m):
            a = (q + .5) / m; x = X[k] + a * dx; y = Y[k] + a * dy; w = W[k] * (1 - a) + W[k + 1] * a; g = (G[k] * (1 - a) + G[k + 1] * a) * dl / (2.5066 * w); r = int(2.8 * w) + 1; i0 = int(np.floor(x)); j0 = int(np.floor(y)); c = .5 / (w * w)
            for j in range(j0 - r, j0 + r + 2):
                ey = np.exp(-(j - y) ** 2 * c) * g
                for i in range(i0 - r, i0 + r + 2): Q[j % n, i % n] += ey * np.exp(-(i - x) ** 2 * c)


def tuft(Q, r, km, x, y, ang, L, k, amp, rad, hook):
    """一撮纖維：同一處散出的絲，先彎再順風拉直變淡，長短粗細都不同"""
    px = N / km; c, s = np.cos(np.radians(ang)), np.sin(np.radians(ang)); ph = r.uniform(0, 6.28, 3)
    for _ in range(k):
        d = r.normal(); l = L * np.exp(np.clip(.55 * r.normal() - .25, -1.6, .45)); m = max(14, int(l / .1)); t = np.linspace(0, 1, m); ho = hook * np.exp(.25 * r.normal()); tau = r.uniform(.12, .3)
        a = ho * np.exp(-t / tau) + .10 * d + .30 * np.sin(2.2 * t + ph[0]) + .10 * np.sin(6 * t + ph[1] + .5 * d); st = l / m; u = np.cumsum(np.cos(a)) * st + rad * r.normal(); v = np.cumsum(np.sin(a)) * st + rad * .6 * r.normal() + .12 * d
        g = ss(-.05, .25, t) * (1 - t) ** 1.4 * np.exp(.3 * np.sin(5 * t * l + ph[2] + d)) * np.exp(.6 * r.normal()); wide = r.random() < .3; w = r.uniform(.8, 1.5) * (3.2 if wide else 1)
        draw(Q, ((x + u * c - v * s) * px).astype(np.float64), ((y + u * s + v * c) * px).astype(np.float64), (w * (.8 + 1.8 * t)).astype(np.float64), (amp * g * (1.6 if wide else 1)).astype(np.float64))


def bits(seed=9, km=44.):
    px = N / km; X, Y = I / px, J / px; sp = lambda k, lo, hi, sl, ax=1.: spec(N, seed + k, lo, hi, sl, ax, km); r = np.random.default_rng(seed)
    wx, wy = 1.1 * sp(1, 2, 14, 2.4), 1.0 * sp(2, 2, 14, 2.4); O = np.zeros((N, N), np.float32); fine = sp(8, .05, .5, 1.3)
    small = sp(3, .16, .8, .8, 1.3) + .25 * sp(4, .08, .4, 1.4); big = sp(5, .35, 2.2, 1.0, 1.7) + .35 * sp(6, .10, .6, 1.2, 1.4); hole = sp(7, 1.5, 7, 1.8)
    for x0, y0, ang, ln, wd, bow, a, sz in FLOCK:      # 細碎小片：一群裡一頭大一頭小，越靠邊越稀
        e, u, q = patch(km, x0, y0, ang, ln, wd, bow, 1., .9, X + wx, Y + wy); k = ss(-.7, .7, u * sz + .4 * hole); n = small * (1 - k) + big * k; e = np.clip(e * (1 + .35 * hole), 0, 1)
        O += a * ss(1.9 - 2.5 * e, 4.6 - 2.5 * e, n + .7 * big * (1 - k)) * np.exp(.30 * fine) * ss(0, .2, e) + a * .34 * e * np.exp(.5 * hole)
    S = fibers(seed + 10, km, 1., .9, .05, .7, .6); x2, y2 = X + .5 * wx + .35 * S + .5 * sp(9, .5, 4, 1.8, 3.), Y + .5 * wy + .06 * S
    for x0, y0, ang, ln, wd, bow, a in LENS:      # 零星的小莢狀，一側較清楚
        e, u, q = patch(km, x0, y0, ang, ln, wd, bow, .6, 1., x2, y2); O += a * e * np.exp(.28 * S + .15 * fine - .5 * q)
    Q = np.zeros((N, N), np.float32)
    for x, y, ang, L, k, a, rad, hook, c in TUFT:
        for _ in range(c): tuft(Q, r, km, x + rad * 2.2 * r.normal(), y + rad * 1.5 * r.normal(), ang + 7 * r.normal(), L * np.exp(.3 * r.normal()), int(k * r.uniform(.5, 1.4)), a * np.exp(.4 * r.normal()), rad * .35, hook)
    O = O + Q + .25 * nd.gaussian_filter(Q, 8, mode='wrap'); O = np.maximum(O - .008, 0); O = .40 * (1 - np.exp(-O / .40)); return (O * ss(0, .015, O)).astype(np.float32)


FLOCK = [(31.5, 27, 14, 19, 11, 1.5, .15, .9), (12, 9, -30, 12, 6, 1., .09, -.8)]
LENS = [(42, 27, 12, 7, 1.7, .4, .10), (39, 30, 6, 3.4, .9, .2, .08), (16, 38, -8, 5, 1.2, .3, .08), (2, 17, 22, 5, 1.2, -.3, .07)]
TUFT = [(27, 41, 32, 6.5, 22, .017, 1.3, -1.2, 11), (22, 17, -20, 4., 16, .013, .8, 1.1, 5)]

if __name__ == '__main__':
    import time; t = time.time()
    for f, g in zip(sys.argv[1:], (veil, bits)):
        B = g(); np.save(f, B); d = lambda a: float(abs(a).mean())
        print('%s %.0f 秒；空白 %.0f%%、>0.05 佔 %.0f%%、最大 %.2f；接縫 橫 %.5f/%.5f 直 %.5f/%.5f' % (f, time.time() - t, 100 * (B == 0).mean(), 100 * (B > .05).mean(), B.max(), d(B[:, 0] - B[:, -1]), d(B[:, 1] - B[:, 0]), d(B[0] - B[-1]), d(B[1] - B[0])))
