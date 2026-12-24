# -*- coding: utf-8 -*-
"""日落雲海上層：少數幾條斜長的白雲。每條雲＝一道彎的「源頭線」（清楚的那側），冰晶從線上被風斜著帶走，越遠越淡（散成纖維的那側）；另加小彎鉤與短纖維。
用法：python make_dusk_streaks.py 輸出.npy ；2048²、56 km、四邊無縫、橫軸＝大致走向、值＝從正下方看的不透明度；種子固定"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
import numpy as np
from scipy import ndimage as nd
from cirrus_core import spec, ss, trail, samp
N, KM = 2048, 56.; PX = N / KM; G = (np.arange(N, dtype=np.float32) + .5) / PX
SP = lambda k, lo, hi, sl, ax=1.: spec(N, 700 + k, lo, hi, sl, ax, km=KM)
B = lambda F, s: nd.gaussian_filter(F, s * PX, mode='wrap')


def layer(C, seed, wob, mix):
    """C 每列：中心 x, y, 長, 走向（度）, 彎, 纖維偏離源頭線（度，正負＝散向哪側）, 纖維長 km, 濃度, 源頭寬 km, 鉤（度）"""
    S = np.zeros((N, N), np.float32); U = np.full((N, N), 1e-9, np.float32); V = np.zeros((N, N), np.float32); LL = np.full((N, N), 3e-9, np.float32); W = LL / 3
    bx, by = SP(seed + 2, .5, 9, 2.2), SP(seed + 3, .5, 9, 2.2)
    for i, (cx, cy, L, an, bow, fa, fl, amp, sw, hk) in enumerate(C):
        a = np.radians(an); x = (G[None] - cx + KM / 2) % KM - KM / 2 + .10 * min(L, 14) * .22 * bx; y = (G[:, None] - cy + KM / 2) % KM - KM / 2 + .10 * min(L, 14) * .16 * by
        u = x * np.cos(a) + y * np.sin(a); t = u / (L / 2); d = -x * np.sin(a) + y * np.cos(a) - bow * (t * t - .35) - .12 * bow * np.sin(3.1 * t + i)
        sd = np.sign(fa); q = d * sd      # q>0＝散開的那側
        env = np.clip(1 - np.abs(t) ** 2.2, 0, 1) ** 1.3 * (.35 + .65 * ss(-1.1, .7, t * (1 if i % 2 else -1)))
        g = np.exp(-.5 * (q / np.where(q < 0, sw * .45, sw * (1. + .5 * env))) ** 2)
        S += amp * env * g
        far = np.clip(q / (.12 * L + .4), 0, 1); ang = a + np.radians(fa * (1 - .45 * far) + hk * np.exp(-np.clip(q, 0, 9) / (.5 + .02 * L)))
        w = np.exp(-(np.clip(np.abs(t) - .8, 0, 9) * L / 9) ** 2 - (d / (2.5 + .2 * L)) ** 2)
        U += w * np.cos(ang); V += w * np.sin(ang); LL += w * fl; W += w
    m = np.hypot(U, V) + 1e-9; u0, v0 = U / m, V / m; L0 = np.maximum(LL / W, .3) * PX; O = 0; pat = SP(seed, .4, 6, 1.8)
    for k, (da, fl, a) in enumerate(mix):      # 幾批大小不同的冰晶：落得快慢不同 → 方向略差、長短不同，疊起來才不會是一整排平行細絲
        tw = np.radians(wob) * SP(seed + 40 + k, 3., 18, 2.6) + np.radians(da); u = u0 * np.cos(tw) - v0 * np.sin(tw); v = u0 * np.sin(tw) + v0 * np.cos(tw); L = L0 * fl * np.exp(.5 * SP(seed + 50 + k, .5, 6, 1.6))
        O = O + a * trail(S * np.exp(.7 * pat + .55 * SP(seed + 60 + k, .25, 3, 1.5) + 1.0 * SP(seed + 70 + k, .04, .5, .9) - .85), u, v, L, 11) * L / PX
    return O, S


def build():
    heroes = [(16, 16, 33, 5, 2.4, 11, 9., 1.35, .28, 16), (42, 38, 27, -17, -2.3, -12, 8., 1.3, .26, -20), (37, 10, 18, 24, 1.6, 14, 6.5, 1.0, .20, 24)]
    mid = [(8, 39, 12, -24, 1., -24, 5., .8, .16, -28), (49, 13, 9, -9, -.7, 26, 4.5, .8, .14, 40), (26, 48, 10, 15, .8, 18, 4.2, .6, .14, 30), (47, 53, 7, 33, .4, -22, 3.2, .6, .12, -44)]
    r = np.random.default_rng(5); hub = [(24, 25), (50, 22), (12, 48), (38, 46), (3, 27)]; sm = []
    for k in range(34):      # 小彎鉤與短纖維，聚在幾處
        h = hub[r.integers(5)]; L = float(np.clip(1.6 * np.exp(.55 * r.normal()), .8, 4.5)); s = r.choice([-1, 1]); sm.append((h[0] + 3.2 * r.normal(), h[1] + 1.6 * r.normal(), L, r.normal() * 22, .25 * L * r.normal() * .5, s * r.uniform(18, 50), r.uniform(.7, 1.9), r.uniform(.3, 1.0), r.uniform(.06, .12), s * r.uniform(20, 80)))
    T = 0; M3 = ((0, 1.2, .55), (7, .5, .45), (-6, .8, .32))
    for C, sd, w, f, k in ((heroes, 0, 8, M3, 1.), (mid, 100, 10, M3, 1.), (sm, 200, 14, M3, 1.25)):
        t, S = layer(C, sd, w, f); T = T + k * (t + .12 * S)
    # 軟的底：同一片雲裡最細的冰晶，比纖維散得開
    T = .72 * T + .22 * B(T, .30) + .13 * B(T, .9)
    T = T * np.exp(.42 * SP(42, .2, 3.5, 1.5) + .5 * SP(43, 1., 9, 2.)); return T


GAIN = .30
def finish(T): T = np.maximum(GAIN * T - .006, 0); T = .75 * (1 - np.exp(-T / .75)); return (1 - np.exp(-T)).astype(np.float32)


if __name__ == '__main__':
    A = finish(build()); np.save(sys.argv[1], A); g = lambda a: float(abs(a).mean())
    print('空白 %.0f%% >.02 %.0f%% >.05 %.0f%% p99 %.2f 最大 %.2f；接縫 %.4f/%.4f %.4f/%.4f' % (100 * (A == 0).mean(), 100 * (A > .02).mean(), 100 * (A > .05).mean(), np.percentile(A, 99), A.max(), g(A[:, 0] - A[:, -1]), g(A[:, 1] - A[:, 0]), g(A[0] - A[-1]), g(A[1] - A[0])))
