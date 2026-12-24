# -*- coding: utf-8 -*-
"""日落餘暉的高空雲（第 2 版，兩張）：①柔軟薄幕，濃淡有大塊變化，裡面有斜著散開的纖維②入夜前扁長、邊緣撕碎的雲片＋大小懸殊、聚成一群再散開的小片。
用法：python make_afterglow_veil.py 薄幕.npy 雲片.npy；2048²、四邊無縫、種子固定；值＝從正下方看的不透明度"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2'); sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy import ndimage as nd
from cirrus_core import spec, flow, trail, ss
N = 2048; KMS = (56., 44.); DIR = (321., 300.); CAMT = ((10., 40.), (8., 22.)); AMT = (2.9, 2.6); MASK = (.15, .2); YAW = 281.
J, I = np.mgrid[0:N, 0:N].astype(np.float32); wrap = lambda d, p: (d + p / 2) % p - p / 2


def by(i, f0, r0, f1, r1, *r):
    """用鏡頭前方 f、右方 r（km）指定兩端 → 貼圖上的中心、走向、長"""
    b = np.radians(YAW - DIR[i]); c, s = np.cos(b), np.sin(b); (x0, y0), (x1, y1) = [(CAMT[i][0] + f * c - q * s, CAMT[i][1] + f * s + q * c) for f, q in ((f0, r0), (f1, r1))]
    return ((x0 + x1) / 2, (y0 + y1) / 2, np.degrees(np.arctan2(y1 - y0, x1 - x0)), np.hypot(x1 - x0, y1 - y0)) + r


def veil(km=KMS[0], seed=21):
    """薄幕：每片＝寬而淡的底＋一兩道濃的帶子（清楚的一側、散開的一側），冰晶順風拖成長短不一的絲"""
    px = N / km; X, Y = I / px, J / px; sp = lambda k, lo, hi, sl, ax=1.: spec(N, seed + k, lo, hi, sl, ax, km)
    wx = 1.7 * sp(1, 5, 40, 2.8) + .85 * sp(2, .5, 7, 2.1); wy = 1.7 * sp(3, 5, 40, 2.8) + .85 * sp(4, .5, 7, 2.1); big = sp(7, 1.5, 16, 2.2); cl = sp(8, .3, 4, 1.5)
    S = np.zeros((N, N), np.float32); E = np.zeros((N, N), np.float32); U = np.full((N, N), 1e-6, np.float32); V = np.zeros((N, N), np.float32); W = np.full((N, N), 1e-6, np.float32)
    # 中心、走向、長、寬、彎、底的濃度、帶子濃度、帶子寬、帶子位置（-1～1）、絲偏離幾度、哪一端濃
    P = [by(0, 43, -27, 13, 11, 12, 3.4, .085, .13, 1.0, .35, -24, .15), by(0, 22, -17, 0, 6, 11, -2.4, .070, .11, .9, -.3, 27, -.4), by(0, 8, 11, -8, 31, 10, 2.2, .070, .11, .8, .4, -22, -.5), by(0, -4, -13, 23, -37, 9.5, -2., .070, .12, .9, .3, -26, .3), by(0, -14, -4, -22, 8, 7, 1., .055, .07, .7, 0, 20, 0.)]
    for i, (x0, y0, an, ln, wd, bow, a0, a1, bw, bp, fa, hd) in enumerate(P):
        a = np.radians(an); dx, dy = wrap(X + wx - x0, km), wrap(Y + wy - y0, km); t = (dx * np.cos(a) + dy * np.sin(a)) / (ln / 2); d = -dx * np.sin(a) + dy * np.cos(a) - bow * (t * t - .35)
        e = np.clip(1 - np.abs(t / 1.15) ** 2.2, 0, 1) ** 1.2; q = d / (wd / 2 * (.45 + .55 * e)); base = e * np.exp(-1.25 * q * q) * np.exp(.5 * hd * t)
        sd = np.sign(fa); b = (d - bp * wd / 2 * (.6 + .4 * np.sin(2.6 * t + i))) * sd; band = e * np.exp(1. * hd * t + .45 * np.sin(4.7 * t + 1.7 * i) + .4 * cl) * np.exp(-.5 * (b / np.where(b < 0, .5 * bw, 1.6 * bw)) ** 2)
        S += a0 * base + a1 * band; E += base; an2 = a + np.radians(fa) * np.exp(-.5 * (d / wd) ** 2); U += base * np.cos(an2); V += base * np.sin(an2); W += base
    # 沒有雲的地方風向平順接過去
    B = lambda F, s: nd.gaussian_filter(F, s * px, mode='wrap'); U, V = B(U, 1.5), B(V, 1.5); m = np.hypot(U, V) + 1e-9; u0, v0 = U / m, V / m; O = 0
    for k, (da, L, a) in enumerate(((0, 4.5, .45), (12, 1.6, .35), (-11, 2.8, .30))):      # 幾批冰晶：方向、長短不同
        tw = np.radians(13) * sp(40 + k, 2., 16, 2.3) + np.radians(da); u, v = u0 * np.cos(tw) - v0 * np.sin(tw), u0 * np.sin(tw) + v0 * np.cos(tw); LL = L * px * np.exp(.6 * sp(50 + k, .6, 7, 1.6))
        n = np.exp(.75 * sp(60 + k, .3, 4, 1.5) + .85 * sp(70 + k, .05, .7, 1.0)); O = O + a * trail(S * n / 1.9, u, v, np.clip(LL, 5, 500), 10)
    O = O * np.exp(.55 * big + .32 * sp(9, .15, 3, 1.5)); O = .74 * O + .26 * B(O, .35)
    O = np.maximum(O - .006, 0); O = .36 * (1 - np.exp(-O / .36)); return (O * ss(0, .015, O)).astype(np.float32)


def scraps(km=KMS[1], seed=33):
    px = N / km; X, Y = I / px, J / px; sp = lambda k, lo, hi, sl, ax=1.: spec(N, seed + k, lo, hi, sl, ax, km); r = np.random.default_rng(seed)
    wx = .5 * sp(1, .6, 8, 2.2) + .10 * sp(2, .1, 1.2, 1.6); wy = .38 * sp(3, .6, 8, 2.2) + .08 * sp(4, .1, 1.2, 1.6); f1 = sp(5, .25, 3.0, 1.3); f2 = sp(6, .09, .7, 1.2); O = np.zeros((N, N), np.float32)
    H = []      # 中心、走向、長、寬、濃
    big = [by(1, 31, -10, 22, 2, 2.4, .16), by(1, 9, -9, 13, 1, 1.9, .13), by(1, 0, 15, 8, 25, 2.2, .14), by(1, 8, -20, 1, -28, 2.0, .13)]
    for b in big:
        H.append(b); x, y, an, L, w, a = b; c, s = np.cos(np.radians(an)), np.sin(np.radians(an)); n = int(r.integers(26, 44)); e0 = r.choice([-1, 1])
        for _ in range(n):      # 從大片的一端撕下來的：大的少、小的多，越遠越小越淡
            z = r.exponential(1.); l = np.clip(.34 * (1 - r.random()) ** -.8, .3, 4.) * np.exp(-.22 * z); u = e0 * (L * .28 + z * L * .24) * (1 if r.random() < .8 else -1); v = r.normal() * (w * .5 + .35 * z)
            H.append((x + u * c - v * s, y + u * s + v * c, an + 11 * r.normal(), l * 1.25, l * r.uniform(.22, .5), a * np.exp(.35 * r.normal() - .12 * z)))
    for x, y, an, L, w, a in H:
        h = int((L * .75 + 2.6) * px) + 2; i0, j0 = int(x * px), int(y * px); ii = np.arange(i0 - h, i0 + h) ; jj = np.arange(j0 - h, j0 + h); G = np.ix_(jj % N, ii % N); q = min(1., .35 + L / 8)
        dx = ii[None] / px - x + q * wx[G]; dy = jj[:, None] / px - y + q * wy[G]; c, s = np.cos(np.radians(an)), np.sin(np.radians(an)); u = (dx * c + dy * s) / (L / 2); v = (-dx * s + dy * c) / (w / 2)
        e = 1 - np.abs(u) ** 2.4 - np.where(v < 0, 1.25, .75) * v * v + .42 * f1[G] * min(1., L / 3) + .20 * f2[G]; e = e * (np.abs(u) < 1.4); m = ss(-.25, 1.25, e); O[G] = np.maximum(O[G], a * m * (.55 + .45 * ss(-.2, 1.6, e + .5 * f1[G])))
    # 順風拖出短絲，撕碎的邊才會軟
    b = np.radians(YAW - DIR[1] + 25); tw = b + np.radians(16) * sp(12, 2, 15, 2.3); T = trail(O * np.exp(.8 * sp(13, .06, .8, 1.0) - .3), np.cos(tw), np.sin(tw), np.clip(.55 * px * np.exp(.6 * sp(14, .5, 5, 1.6)), 4, 200), 9)
    O = .72 * O * np.exp(.30 * f1) + .36 * T * np.exp(.2 * f2); O = .8 * O + .25 * nd.gaussian_filter(O, .3 * px, mode='wrap')
    O = np.maximum(O - .010, 0); O = .36 * (1 - np.exp(-O / .36)); return (O * ss(0, .02, O)).astype(np.float32)


if __name__ == '__main__':
    for f, g in zip(sys.argv[1:], (veil, scraps)):
        A = g(); np.save(f, A); d = lambda a: float(abs(a).mean())
        print('空白 %.0f%% >.05 %.0f%% p99 %.2f 最大 %.2f；接縫 %.4f/%.4f %.4f/%.4f' % (100 * (A == 0).mean(), 100 * (A > .05).mean(), np.percentile(A, 99), A.max(), d(A[:, 0] - A[:, -1]), d(A[:, 1] - A[:, 0]), d(A[0] - A[-1]), d(A[1] - A[0])))
