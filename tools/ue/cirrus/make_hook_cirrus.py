# -*- coding: utf-8 -*-
"""鉤卷雲「逐根畫」：每條絲一條軌跡（源頭→彎鉤→順風拉直變淡），分簇、分羽束。圖一張 48 km、2048 格、四邊無縫，值＝從正下方看的不透明度。
  用法：python make_hook_cirrus.py <輸出.npy> [--pack 四格圖.npy]；種子固定。--pack＝拿現有的 4096 四格圖，只換類型 2 那格（左下），存成 <輸出>_pack.npy"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, numba as nb
from scipy import ndimage as nd
from cirrus_core import spec, ss
N, KM = 2048, 48.; PX = N / KM


@nb.njit(fastmath=True)
def draw(Q, X, Y, W, G):
    """沿折線蓋高斯點；座標單位＝格，G＝中心線的光學厚度"""
    n = Q.shape[0]
    for k in range(len(X) - 1):
        dx = X[k + 1] - X[k]; dy = Y[k + 1] - Y[k]; L = np.sqrt(dx * dx + dy * dy); m = max(1, int(np.ceil(L / (.6 * W[k])))); dl = L / m
        for q in range(m):
            a = (q + .5) / m; x = X[k] + a * dx; y = Y[k] + a * dy; w = W[k] * (1 - a) + W[k + 1] * a; g = (G[k] * (1 - a) + G[k + 1] * a) * dl / (2.5066 * w); r = int(2.8 * w) + 1; i0 = int(np.floor(x)); j0 = int(np.floor(y)); c = .5 / (w * w)
            for j in range(j0 - r, j0 + r + 2):
                ey = np.exp(-(j - y) ** 2 * c) * g
                for i in range(i0 - r, i0 + r + 2): Q[j % n, i % n] += ey * np.exp(-(i - x) ** 2 * c)


def n1(r, t, scale, o=3):
    """沿著一條線的平滑亂數"""
    v = 0; a = 1.
    for _ in range(o): v = v + a * np.sin(t / scale * 6.283 + r.uniform(0, 6.283)); a *= .6; scale *= .43
    return v / 1.2


class Sky:
    def __init__(s, seed):
        s.r = np.random.default_rng(seed); s.Q = np.zeros((N, N), np.float32); s.S = np.zeros((N, N), np.float32); s.n = 0
        f = lambda k, a, lo, hi, sl: (a * PX * spec(N, seed + k, lo, hi, sl, km=KM)).astype(np.float32)      # 位移（格）
        s.dx = f(1, .5, 5, 40, 2.6) + f(2, .12, 2.5, 9, 2.4) + f(5, .010, .25, 1.4, 1.8); s.dy = f(3, 1.1, 6, 40, 2.6) + f(4, .16, 2.5, 9, 2.4) + f(6, .012, .25, 1.4, 1.8)

    def warp(s, x, y):
        X, Y = x * PX, y * PX; g = lambda F: nd.map_coordinates(F, [Y, X], order=1, mode='grid-wrap'); return X + g(s.dx), Y + g(s.dy)

    def strand(s, x, y, L, tau, back, cross, drift, w, amp, wob=.03, lay=None):
        """x,y＝源頭 km；L＝長 km；tau＝彎鉤多長 km；back＝一開始逆風多少；cross＝往旁邊落多少；drift＝尾巴的斜率"""
        r = s.r; m = max(16, int(L / .11)); t = np.linspace(0, 1, m) ** 1.25 * L; e = np.exp(-t / tau); f = t / L
        vx = 1 - (1 + back) * e; vy = cross * e + drift * (1 - e); vy = vy + wob * n1(r, t, max(3., .7 * L), 2) * (1 - e); dt = np.diff(t, prepend=0)
        px = x + np.cumsum(vx * dt); py = y + np.cumsum(vy * dt); X, Y = s.warp(px, py)
        g = ss(-.25 * tau, r.uniform(.4, 1.5) * tau, t) * (1 - f) ** 1.5 * (.42 + .9 * np.exp(-t / (1.3 * tau))) * np.exp(.38 * n1(r, t, max(1.6, .4 * L), 3)); W = w * (.75 + 1.5 * f ** .7)
        draw(s.Q if lay is None else lay, X.astype(np.float64), Y.astype(np.float64), np.maximum(W, .7).astype(np.float64), (amp * g).astype(np.float64)); s.n += 1

    def tuft(s, x, y, L, h, k, amp, size=1., drift=0., fog=.1):
        """一簇：同一個源頭附近落下來的十幾條，形狀相近、長短濃淡都不同。h＝(彎鉤長 km, 逆風, 往旁邊落)"""
        r = s.r; tau, b, c = h; tau = tau * np.exp(.10 * r.normal()) * min(1., (L / 6.) ** .5 + .15); fan = r.uniform(.015, .05)
        for j in range(k):
            d = r.normal(); l = L * np.exp(np.clip(.5 * r.normal() - .2, -1.3, .32)); a = amp * np.exp(np.clip(.6 * r.normal() - .15, -2, .75))
            s.strand(x + .30 * size * r.normal() + .1 * d, y + .16 * size * d, l, tau * np.exp(.09 * r.normal()), b + .07 * r.normal(), c * np.exp(.09 * r.normal()), drift + fan * d + .012 * r.normal(), r.uniform(.8, 1.5) * (1, 2.4)[j % 3 == 2], a * (1, .6)[j % 3 == 2])
        if fog: s.strand(x, y, L * .95, tau, b, c, drift, 9. * size, amp * k * fog * .8, lay=s.S); s.strand(x + .2, y, L * .7, tau, b, c, drift, 4. * size, amp * k * fog, lay=s.S)      # 墊底的淡霧

    def plume(s, x, y, L, long, wid, num, amp, h, slant=.6, k=11, fog=.1):
        """羽束：源頭散在一條彎彎的斜帶裡（順風 long、橫 wid km），疏密成群；越靠帶子兩端越短越淡"""
        r = s.r; cv = r.uniform(-.25, .25); p = r.uniform(0, 6.28, 4); dr = r.uniform(-.04, .04); c = np.stack([r.normal(size=max(3, num // 5)) * .5, r.normal(size=max(3, num // 5)) * .5], 1)
        for _ in range(num):
            q0 = np.clip(.62 * r.normal(), -1.3, 1.3); q0 += .09 * np.sin(8 * q0 + p[3]); u, q = c[r.integers(len(c))] + r.normal(size=2) * (.16, .13); line = r.random() < .6; u, q = (.75 * q0 + .10 * r.normal(), 1.0 * q0 + .06 * r.normal()) if line else (u + .35, q * .8); e = np.exp(-.8 * q * q); y0 = y + wid * q + cv * wid * u * u
            s.tuft(x + long * u * (1 if slant > 0 else -1) + .3 * slant * wid * np.sin(2 * q), y0, L * (.2 + .8 * e) * np.exp(np.clip(.4 * r.normal(), -1, .4)), (h[0] * (1 + .35 * np.sin(3 * q + p[0])), h[1] * (1. if line else -.5), h[2] * (1 + .35 * np.sin(2.6 * u + p[1])) * (1. if line else .35)), max(4, int(1.9 * k * r.uniform(.4, 1.4))), amp * (.62 if line else .5) * (.35 + .65 * e) * np.exp(.35 * r.normal()), r.uniform(.7, 1.5), dr + .03 * np.sin(2 * u + p[2]), fog)


def build(seed=11):
    s = Sky(seed); r = s.r
    s.plume(10, 13, 17, 10., 4.2, 120, .042, (1.6, .35, 1.0), .9); s.plume(34, 35, 14, 8., 3.4, 90, .042, (1.4, .2, .9), -.6)      # 主角
    s.plume(39, 14, 12, 7., 2.2, 40, .032, (1.6, .1, 1.1), .4); s.plume(7, 36, 13, 7., 2.6, 40, .028, (1.5, .4, 1.2), -.3)
    for x, y, L, lo, w, k, a in ((23, 25, 9, 4., 1.4, 18, .034), (46, 25, 8, 5., 1.3, 16, .024), (20, 45, 9, 5., 1.6, 20, .032), (30, 3, 8, 4., 1., 12, .025), (3, 24, 7, 3., 1., 10, .025)): s.plume(x, y, L, lo, w, k, a, (r.uniform(1., 1.7), r.uniform(0, .6), r.uniform(.8, 1.4)), r.uniform(-1, 1), 10)
    for _ in range(13):      # 零星短鉤
        c = r.uniform(0, KM, 2); h = (r.uniform(.8, 1.5), r.uniform(0, .5), r.choice([-1, 1], p=[.2, .8]) * r.uniform(.6, 1.2)); a = r.uniform(.012, .035)
        for _ in range(r.integers(2, 8)): s.tuft(*(c + r.normal(size=2) * (2.2, .7)), r.uniform(2., 6.), h, int(r.integers(5, 12)), a * r.uniform(.5, 1.2), .9, 0., .16)
    T = s.Q; F = s.S; T = T * 1.35 + .55 * F + nd.gaussian_filter(T, (10, 26), mode="wrap") * .14 + nd.gaussian_filter(T, (26, 70), mode="wrap") * .16
    T = T * np.exp(.30 * spec(N, seed + 9, .5, 6, 2., km=KM)); T = np.maximum(T - .006, 0); T = .75 * (1 - np.exp(-T / .75)); T[T < .002] = 0; return (1 - np.exp(-T)).astype(np.float32), s.n


if __name__ == '__main__':
    import time; t = time.time(); B, k = build(); out = sys.argv[1]; np.save(out, B); g = lambda a: float(abs(a).mean())
    print('%d 條、%.0f 秒；空白 %.0f%%、>0.05 佔 %.0f%%、最大 %.2f；無縫 橫 %.4f/%.4f 直 %.4f/%.4f' % (k, time.time() - t, 100 * (B == 0).mean(), 100 * (B > .05).mean(), B.max(), g(B[:, 0] - B[:, -1]), g(B[:, 1] - B[:, 0]), g(B[0] - B[-1]), g(B[1] - B[0])))
    if '--pack' in sys.argv: K = np.load(sys.argv[sys.argv.index('--pack') + 1]); assert K.shape == (4096, 4096), K.shape; K = K.copy(); K[2048:, :2048] = B if K.dtype.kind == 'f' else np.round(B * np.iinfo(K.dtype).max).astype(K.dtype); np.save(out[:-4] + '_pack.npy', K)
