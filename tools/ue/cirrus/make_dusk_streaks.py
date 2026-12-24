# -*- coding: utf-8 -*-
"""日落雲海上層（第 2 版，兩張）：①一條斜長的主角雲（一側清楚、一側散成纖維）②長短不同的陪襯與小彎鉤。
每條雲＝一道彎的「源頭線」，冰晶從線上被風斜著帶走，越遠越淡；濃的地方是一團一團的，中間有縫。
用法：python make_dusk_streaks.py 主角.npy 陪襯.npy；2048²、四邊無縫、橫軸＝大致走向、值＝從正下方看的不透明度；種子固定"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
import numpy as np
from scipy import ndimage as nd
from cirrus_core import spec, ss, trail, samp
N = 2048; KMS = (56., 48.); DIR = (52., 80.); CAMT = ((10., 28.), (30., 14.)); AMT = (1.6, 1.6); MASK = (0., .4); YAW = 250.; HT = (7.58, 8.68)


def at(i, az0, el0, az1, el1, *r):
    """用預設畫面上的位置（離中央幾度、仰角）指定一條雲的兩端 → 貼圖上的中心、長、走向"""
    P = []
    for az, el in ((az0, el0), (az1, el1)):
        d = HT[i] / np.tan(np.radians(el)); a = np.radians(YAW + az - DIR[i]); P.append((CAMT[i][0] + d * np.cos(a), CAMT[i][1] + d * np.sin(a)))
    (x0, y0), (x1, y1) = P; an = np.degrees(np.arctan2(y0 - y1, x0 - x1)); an = (an + 90) % 180 - 90
    return ((x0 + x1) / 2, (y0 + y1) / 2, np.hypot(x1 - x0, y1 - y0), an) + r


def by(i, f0, r0, f1, r1, *r):
    """用鏡頭前方 f、右方 r（km）指定兩端"""
    b = np.radians(YAW - DIR[i]); c, s = np.cos(b), np.sin(b); P = [(CAMT[i][0] + f * c - q * s, CAMT[i][1] + f * s + q * c) for f, q in ((f0, r0), (f1, r1))]; (x0, y0), (x1, y1) = P
    return ((x0 + x1) / 2, (y0 + y1) / 2, np.hypot(x1 - x0, y1 - y0), (np.degrees(np.arctan2(y0 - y1, x0 - x1)) + 90) % 180 - 90) + r


def layer(C, km, seed, wob, mix):
    """C 每列：中心 x, y, 長, 走向（度）, 彎, 纖維偏離源頭線（度，正負＝散向哪側）, 纖維長 km, 濃度, 源頭寬 km, 鉤（度）, 濃的那端（-1～1）"""
    px = N / km; G = (np.arange(N, dtype=np.float32) + .5) / px; SP = lambda k, lo, hi, sl, ax=1.: spec(N, 700 + seed + k, lo, hi, sl, ax, km=km)
    L_ = max(c[2] for c in C) < 16      # 大片的絲粗一點，近看才不會是一組平行細線
    S = np.zeros((N, N), np.float32); U = np.full((N, N), 1e-9, np.float32); V = np.zeros((N, N), np.float32); LL = np.full((N, N), 3e-9, np.float32); W = LL / 3
    bx, by = SP(2, .3, 9, 2.0), SP(3, .3, 9, 2.0); cl = SP(4, .3, 5, 1.5)
    for i, (cx, cy, L, an, bow, fa, fl, amp, sw, hk, hd) in enumerate(C):
        a = np.radians(an); k = min(L, 16) * .034; x = (G[None] - cx + km / 2) % km - km / 2 + k * bx; y = (G[:, None] - cy + km / 2) % km - km / 2 + k * by
        u = x * np.cos(a) + y * np.sin(a); t = u / (L / 2); d = -x * np.sin(a) + y * np.cos(a) - bow * (t * t - .35) - .14 * bow * np.sin(3.1 * t + i)
        sd = np.sign(fa); q = d * sd      # q>0＝散開的那側
        env = np.clip(1 - np.abs(t) ** 2, 0, 1) ** 1.3 * np.exp(.8 * hd * t) * np.exp(.55 * np.sin(5.3 * t + 2.1 * i) + .35 * cl)      # 一段濃一段淡
        S += amp * env * np.exp(-.5 * (q / np.where(q < 0, sw * .45, sw * (1. + .6 * np.minimum(env, 1.5)))) ** 2)
        far = np.clip(q / (.12 * min(L, 20) + .4), 0, 1); ang = a + np.arctan((2 * bow * np.clip(t, -1, 1) + .43 * bow * np.cos(3.1 * t + i)) * 2 / L) + np.radians(fa * (1 - .4 * far) + hk * np.exp(-np.clip(q, 0, 9) / (.5 + .02 * L)))
        w = np.exp(-(np.clip(np.abs(t) - .85, 0, 9) * L / 9) ** 2 - (d / (2.5 + .14 * min(L, 25))) ** 2)
        U += w * np.cos(ang); V += w * np.sin(ang); LL += w * fl; W += w
    m = np.hypot(U, V) + 1e-9; u0, v0 = U / m, V / m; L0 = np.maximum(LL / W, .3) * px; O = 0; pat = SP(0, .4, 6, 1.8)
    for k, (da, fl, a) in enumerate(mix):      # 幾批大小不同的冰晶：方向略差、長短不同
        tw = np.radians(wob) * SP(40 + k, 2., 16, 2.4) + np.radians(da); u = u0 * np.cos(tw) - v0 * np.sin(tw); v = u0 * np.sin(tw) + v0 * np.cos(tw); L = L0 * fl * np.exp(.55 * SP(50 + k, .5, 6, 1.6))
        O = O + a * trail(S * np.exp(1.0 * pat + .7 * SP(60 + k, .25, 3, 1.5) + 1.0 * SP(70 + k, .04 if L_ else .11, .6, .9) - 1.2), u, v, L, 11) * L / px
    O = O + .10 * S; return O * ss(.12, .75, W)      # 離源頭太遠的尾巴收掉，不留孤零零的長絲


def build(n):
    km = KMS[n]; px = N / km; r = np.random.default_rng(5 + n); M3 = ((0, 1.2, .55), (8, .5, .45), (-7, .8, .32))
    if n == 0:
        big = [at(0, -12, 6.6, 24, 16.8, 1.0, 16, 9., 1.15, .32, 15, .2), by(0, 18, -7, 3, 4., 2.0, -20, 4.2, .74, .21, -23, .4), (4, 47, 13, -14, 1.2, -22, 5., .7, .16, -30, .5)]
        mid = [(20, 7, 9, 20, .8, 24, 4., .6, .13, 40, -.4)]; hub = [(14, 45), (30, 6)]; ns = 14
    else:
        big = [at(1, -36, 8.5, -17, 15.5, 1.4, -20, 7., 1.05, .26, -26, -.3), at(1, 13, 7.6, 25, 11.0, .7, 22, 4.5, .85, .18, 34, .3)]
        mid = [at(1, -15, 12.2, -3, 16.8, .5, 24, 4., .75, .16, 46, .3), by(1, 9, 9, 2, 6, .6, 24, 3.5, .7, .13, 44, .3), by(1, -4, -10, -12, -2, .8, -22, 4., .7, .14, -30, -.3)]; hub = [at(1, -20, 9, -18, 10)[:2], by(1, 10, 10, 11, 11)[:2], at(1, 26, 11.2, 28, 12)[:2], by(1, -8, -10, -9, -9)[:2]]; ns = 26
    sm = []
    for k in range(ns):      # 小彎鉤與短纖維，聚在幾處
        q = r.integers(len(hub)); h = hub[q]; a0 = ((big[0], mid[0]) if n == 0 else (big[0], mid[1], big[1], mid[2]))[q][3]; L = float(np.clip(1.6 * np.exp(.55 * r.normal()), .8, 4.5)); s = r.choice([-1, 1], p=[.3, .7]); sm.append((h[0] + 2.8 * r.normal(), h[1] + 1.5 * r.normal(), L, a0 + r.normal() * 13, .12 * L * r.normal(), s * r.uniform(18, 50), r.uniform(.7, 1.9), r.uniform(.3, 1.0), r.uniform(.06, .12), s * r.uniform(20, 80), 0.))
    T = 0      # 大的各自算，風向才不會在兩條之間擠成一條線
    for C, sd, w, k in ((big[:1], 0, 13, 1.), (big[1:2], 300, 13, 1.), (big[2:], 400, 11, 1.), (mid, 100, 11, 1.), (sm, 200, 14, 1.25)):
        if C: T = T + k * layer(C, km, sd + 500 * n, w, M3)
    B = lambda s: nd.gaussian_filter(T, s * px, mode='wrap'); T = .80 * T + .18 * B(.25) + .10 * B(.9)
    T = T * np.exp(.72 * spec(N, 742 + n, .15, 3.0, 1.3, km=km) + .5 * spec(N, 752 + n, 1., 9, 2., km=km))
    T = np.maximum(.30 * T - .006, 0); T = .42 * (1 - np.exp(-T / .42)); return (1 - np.exp(-T)).astype(np.float32)


def regrain(A, km, seed, r=.35, amt=.5):
    """拿掉一根根平行的絲：濃淡只留大塊（糊開 r km），再放上不成排的絮粒。A＝從正下方看的不透明度"""
    PX = N / km; X, Y = np.meshgrid(np.arange(N, dtype='f4'), np.arange(N, dtype='f4')); sp = lambda k, lo, hi, sl, ax=1.: spec(N, seed + k, lo, hi, sl, ax, km=km)
    T=-np.log(1-np.minimum(A,.95)); qx,qy=X+.4*PX*sp(1,4,14,2.8),Y+.4*PX*sp(2,4,14,2.8)
    f=.6*samp(sp(3,.06,1.3,1.5,1.6),qx,qy)+.8*samp(sp(4,.06,2.4,1.5),qx,qy)
    B=nd.gaussian_filter(T,r*PX,mode='wrap'); B=samp(B,X+.10*PX*sp(5,.3,3,1.8),Y+.10*PX*sp(6,.3,3,1.8)); s=np.percentile(B,95)
    D=np.maximum(B+.22*s*f*ss(0,.35*s,B)-.03*s,0)*np.exp(amt*f-.5*amt*amt); D=.75*D+.25*T*(D>0); D*=ss(0,.012,D)
    return (1-np.exp(-D)).astype('f4')


if __name__ == '__main__':
    for i, f in enumerate(sys.argv[1:3]):
        A = regrain(build(i), KMS[i], 2600 + 100 * i); np.save(f, A); g = lambda a: float(abs(a).mean())
        print('空白 %.0f%% >.05 %.0f%% p99 %.2f 最大 %.2f；接縫 %.4f/%.4f %.4f/%.4f' % (100 * (A == 0).mean(), 100 * (A > .05).mean(), np.percentile(A, 99), A.max(), g(A[:, 0] - A[:, -1]), g(A[:, 1] - A[:, 0]), g(A[0] - A[-1]), g(A[1] - A[0])))
