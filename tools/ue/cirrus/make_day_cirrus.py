# -*- coding: utf-8 -*-
"""白天高空卷雲主角：手排幾團濃卷雲，放進有切變與渦流的風裡「養」：同一團雲取好幾個年紀疊起來（年輕＝濃的核心，越老越被拉成羽毛狀纖維），
另加薄紗、細碎小片、邊緣柔滑的莢狀小雲、鉤狀短絲。用法：python make_day_cirrus.py 輸出.npy ；2048²、60 km、四邊無縫、值＝從正下方看的不透明度；種子固定"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
import numpy as np, numba as nb
from scipy import ndimage as nd
from cirrus_core import spec, ss, samp, backmap, trail
N, KM = 2048, 60.; PX = N / KM; I, J = np.meshgrid(np.arange(N, dtype=np.float32), np.arange(N, dtype=np.float32))
SP = lambda k, lo, hi, sl, ax=1.: spec(N, 900 + k, lo, hi, sl, ax, km=KM)
B = lambda F, s: nd.gaussian_filter(F, s * PX, mode='wrap')


def loc(cx, cy, an, dx=0., dy=0.):
    x = (I / PX - cx + KM / 2) % KM - KM / 2 + dx; y = (J / PX - cy + KM / 2) % KM - KM / 2 + dy; a = np.radians(an); return x * np.cos(a) + y * np.sin(a), -x * np.sin(a) + y * np.cos(a)


def wind(seed, amp, lo, hi, ax):
    """不可壓縮的風：順 x 方向拉長的渦與切變；amp＝單位時間位移的標準差（km）"""
    p = spec(N, 900 + seed, lo, hi, 2.4, ax, km=KM); py, px = np.gradient(p); u, v = py, -px; s = np.sqrt((u * u + v * v).mean() / 2); return (u / s * amp * PX).astype(np.float32), (v / s * amp * PX).astype(np.float32)


@nb.njit(fastmath=True)
def dab(Q, X, Y, W, A):
    n = Q.shape[0]
    for k in range(len(X)):
        r = int(3 * W[k]) + 1; c = -.5 / W[k] ** 2; i0 = int(X[k]); j0 = int(Y[k])
        for j in range(j0 - r, j0 + r + 2):
            for i in range(i0 - r, i0 + r + 2): Q[j % n, i % n] += A[k] * np.exp(c * ((i - X[k]) ** 2 + (j - Y[k]) ** 2))


def masses():
    """x, y, 長半徑, 寬半徑, 走向（度）, 濃度"""
    return [(17, 18, 12, 4.4, 12, 1.25), (29, 27, 8.5, 3.0, -34, 1.05), (45, 42, 10.5, 3.8, 26, 1.2), (52, 11, 6.5, 2.2, -16, .8), (11, 47, 7.5, 2.1, 40, .8), (34, 55, 5, 1.6, -8, .6), (4, 7, 4, 1.2, 28, .5)]


def build():
    wx, wy = .9 * SP(1, 1., 9, 2.1), .9 * SP(2, 1., 9, 2.1); E = 0
    for k, (cx, cy, a, b, an, q) in enumerate(masses()):
        x, y = loc(cx, cy, an, wx * b / 3, wy * b / 3); y = y - .18 * a * ((x / a) ** 2 - .4) * (1 if k % 2 else -1); E = E + q * np.exp(-np.abs(x / a) ** 2.4 - np.where(y > 0, np.abs(y / (1.5 * b)) ** 1.5, np.abs(y / (.75 * b)) ** 2.4))
    lump = SP(3, .35, 9, 1.9); fine = SP(4, .05, .9, 1.1); U, V = wind(5, .62, 7., 34, 3.2); u2, v2 = wind(6, .085, .8, 6, 1.6); U += u2; V += v2; T = 0
    A = np.radians(16) * SP(11, 5, 30, 2.6) + np.radians(24); cu, su = np.cos(A), np.sin(A); FL = 3.2 * PX * np.exp(.55 * SP(12, .8, 10, 1.8))      # 羽毛那側的走向與長短
    for t, w, th, c in ((.5, .34, .75, 1.0), (1.4, .36, .40, 1.1), (2.6, .55, .25, 1.2), (4.2, .60, .12, 1.3)):      # 年紀、份量、門檻、紋理強度
        X, Y = backmap(U, V, t, int(8 + 7 * t)); e = samp(E, X, Y); d = samp(lump, X, Y) * .85 + samp(fine, X, Y) * .38; p = w * np.maximum(e - th * .25, 0) * np.exp(c * d - .5 * c * c); s = 1 if t < 4 else -.6
        if t > 2: z = p * np.exp(.8 * SP(13 + int(t), .05, .7, 1.) - .3); p = .3 * p + sum(.35 * trail(z, np.cos(A * s + g), np.sin(A * s + g), FL * f, 10) for g, f in ((.11, 1 if t < 4 else 1.7), (-.13, .55)))      # 老的兩批被風帶走，拉成纖維
        T = T + p
        if t == 2.6: veil = B(e, .5)
    # 薄紗：老的那批散得最開
    T = T + .22 * veil * np.exp(.5 * SP(7, .5, 9, 1.8)) * ss(.05, .5, veil)
    # 細碎小片：幾個區裡的小團，還沒被拉長
    X, Y = backmap(U, V, .7, 12); zone = ss(1.2, 2.6, SP(8, 4, 22, 2.2) + .5 * lump); T = T + .30 * zone * samp(np.clip(SP(9, .10, 1.8, 1.7) + .9 * SP(10, .6, 4, 1.8) - .5, 0, 3) ** 1.3 * np.exp(.35 * fine), X, Y)
    # 莢狀小雲：一側邊緣清楚、裡面平滑、大小不一
    for k, (cx, cy, a, b, an, q) in enumerate(((36, 13, 2.8, .75, -8, .5), (39.5, 16.5, 1.5, .42, 4, .4), (33, 34, 1.9, .55, 18, .42), (5, 33, 2.4, .6, -20, .45), (55, 28, 1.6, .5, 12, .4), (24, 43, 1.2, .38, -12, .36))):
        x, y = loc(cx, cy, an, .10 * wx, .10 * wy); y = y - .10 * a * (x / a) ** 2; r = (x / a) ** 2 + (y / (b * np.where(y > 0, 1.5, .8))) ** 2; T = T + q * np.clip(1 - r / 1.6, 0, 1) ** 1.7 * np.exp(.14 * lump)
    # 鉤狀短絲：小亮頭落下來，先彎再順風拉直，越遠越淡
    r = np.random.default_rng(77); Q = np.zeros((N, N), np.float32); hub = ((42, 24), (8, 6), (20, 36), (52, 52), (30, 5), (3, 41))
    for _ in range(38):
        h = hub[r.integers(6)]; cx, cy = h[0] + 3.4 * r.normal(), h[1] + 2. * r.normal(); L = np.clip(2.2 * np.exp(.6 * r.normal()), .8, 4.2); an = np.radians(r.normal() * 24); s = r.choice([-1, 1]); tau = r.uniform(.10, .3) * L; a0 = r.uniform(.02, .065)
        for _ in range(r.integers(4, 9)):
            l = L * np.exp(.35 * r.normal()); t = np.arange(0, l, .02); e = np.exp(-t / (tau * np.exp(.15 * r.normal()))); th = an + s * 1.5 * e + .16 * r.normal() + .16 * np.sin(t / l * 4 + r.uniform(0, 6)); x = cx + .13 * L * r.normal() + np.cumsum(np.cos(th)) * .02; y = cy + .09 * L * r.normal() + np.cumsum(np.sin(th)) * .02; f = t / l
            dab(Q, (x * PX).astype(np.float64), (y * PX).astype(np.float64), (.9 + 2.6 * f * r.uniform(.4, 1.4)).astype(np.float64), (a0 * np.exp(.5 * r.normal()) * (1 - f) ** 1.6 * ss(0, .12, f + .04) / (1 + 2.2 * f)).astype(np.float64))
    return T + .75 * Q + .25 * B(Q, .25)


GAIN = .46
def finish(T): T = np.maximum(GAIN * T - .010, 0); T = .70 * (1 - np.exp(-T / .70)); return (1 - np.exp(-T)).astype(np.float32)


if __name__ == '__main__':
    A = finish(build()); np.save(sys.argv[1], A); g = lambda a: float(abs(a).mean())
    print('空白 %.0f%% >.02 %.0f%% >.05 %.0f%% p99 %.2f 最大 %.2f；接縫 %.4f/%.4f %.4f/%.4f' % (100 * (A == 0).mean(), 100 * (A > .02).mean(), 100 * (A > .05).mean(), np.percentile(A, 99), A.max(), g(A[:, 0] - A[:, -1]), g(A[:, 1] - A[:, 0]), g(A[0] - A[-1]), g(A[1] - A[0])))
