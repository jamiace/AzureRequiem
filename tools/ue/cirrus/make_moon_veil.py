# -*- coding: utf-8 -*-
"""月夜雲海的上層第 2 版（照導演給的月夜照片的特徵畫，沒有取樣照片）。
類型 12（遠層）＝大片濃淡不均的薄紗，加交疊的薄雲與扁長淡雲帶；類型 13（主層）＝一團纖維雲：好幾束細纖維往同一側彎、末端捲成彎鉤，頭頂另有一團較鬆的。
用法：python make_moon_veil.py 類型12.npy 類型13.npy；2048×2048、四邊無縫、種子固定。欄＝貼圖 x 軸＝往遠處（查表 Dir 的走向）、列＝往右；值＝從正下方看的不透明度"""
import os, sys
os.environ.setdefault('NUMBA_NUM_THREADS', '2'); sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, numba as nb
from scipy import ndimage as nd
from scipy.interpolate import CubicSpline
from cirrus_core import spec, bil, ss
from make_dusk_streaks import regrain
N = 2048


@nb.njit(parallel=True, fastmath=True)
def sample(F, X, Y):
    O = np.empty(X.shape, np.float32)
    for j in nb.prange(X.shape[0]):
        for i in range(X.shape[1]): O[j, i] = bil(F, X[j, i], Y[j, i])
    return O


@nb.njit(fastmath=True)
def draw(Q, X, Y, W, G):
    """沿折線蓋高斯點；單位＝格，G＝中心線的濃度"""
    n = Q.shape[0]
    for k in range(len(X) - 1):
        dx = X[k + 1] - X[k]; dy = Y[k + 1] - Y[k]; L = np.sqrt(dx * dx + dy * dy); m = max(1, int(np.ceil(L / (.6 * W[k])))); dl = L / m
        for q in range(m):
            a = (q + .5) / m; x = X[k] + a * dx; y = Y[k] + a * dy; w = W[k] * (1 - a) + W[k + 1] * a; g = (G[k] * (1 - a) + G[k + 1] * a) * dl / (2.5066 * w)
            if g < 1e-6: continue
            r = int(2.8 * w) + 1; i0 = int(np.floor(x)); j0 = int(np.floor(y)); c = .5 / (w * w)
            for j in range(j0 - r, j0 + r + 2):
                ey = np.exp(-(j - y) ** 2 * c) * g
                for i in range(i0 - r, i0 + r + 2): Q[j % n, i % n] += ey * np.exp(-(i - x) ** 2 * c)


def wob(r, t, o=3):
    v = 0; a = 1.; f = r.uniform(.6, 1.1)
    for _ in range(o): v = v + a * np.sin(6.283 * (f * t + r.uniform())); a *= .55; f *= 2.3
    return v


class Hero:
    """一團纖維雲。畫面座標：X 往右、Y 往上（km）；貼到天上時 Y 越大越近，遠近拉長 st 倍（低仰角會壓扁）"""
    def __init__(s, seed, km):
        s.r = np.random.default_rng(seed); s.km = km; s.px = N / km; s.Q = np.zeros((N, N), np.float32); s.F = np.zeros((N, N), np.float32)
        g = lambda k, a, lo, hi, sl: (a * s.px * spec(N, seed + k, lo, hi, sl, km=km)).astype(np.float32); s.dx = g(1, .45, 2.5, 14, 2.4) + g(2, .05, .4, 2.5, 1.9); s.dy = g(3, .35, 2.5, 14, 2.4) + g(4, .035, .4, 2.5, 1.9)

    def place(s, x0, y0, st, sc, rot=0., flip=1): s.P = (x0, y0, st, sc, np.radians(rot), flip); return s

    def bundle(s, pts, W, n, amp, peel=0., fog=.3, tip=1., head=.38, fine=1.):
        """一束：順著 pts 這條彎線，寬 W；peel＝末端往一側散開多少；絲的起點、長短、濃淡都不同，疏密成群"""
        r = s.r; p = (np.array(pts, float) - (590, 660)) * (.05, -.05); d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]; c = CubicSpline(d / d[-1], p); W = W * .05; x0, y0, st, sc, a, fl = s.P; ca, sa = np.cos(a), np.sin(a)
        cl = np.clip(.62 * r.normal(size=max(4, n // 9)), -1.5, 1.5); cs = r.uniform(-.05, .50, len(cl)); cw = np.exp(.55 * r.normal(size=len(cl)))
        for i in range(n):
            k = r.integers(len(cl)); soft = i % 9 == 0; q = cl[k] + .17 * r.normal(); t0 = np.clip(cs[k] + .07 * r.normal(), 0, .75); ln = np.clip(np.exp(.5 * r.normal() - .72) * (1.25 - .3 * abs(q)), .14, 1.12 - t0); t = t0 + ln * np.linspace(0, 1, max(14, int(60 * ln))); f = (t - t0) / ln
            o = c(np.clip(t, 0, 1)); g = c(np.clip(t, 0, 1), 1); e = np.clip(t - 1, 0, 1)[:, None]; o = o + g * e; nl = np.stack([-g[:, 1], g[:, 0]], 1) / np.maximum(np.hypot(*g.T), 1e-6)[:, None]
            h = W * (head + (1 - head) * ss(0, .45, t)) * (1 - .35 * ss(.7, 1.1, t)); v = h * (q + .17 * wob(r, t) + .24 * r.normal() * f) + peel * W * max(.1, 1.2 + q) * f ** 2.2 * r.uniform(.3, 1.4)
            o = o + nl * v[:, None]; X, Y = o[:, 0] * sc * fl, o[:, 1] * sc; X, Y = X * ca - Y * sa, X * sa + Y * ca
            u = (x0 - st * Y) * s.px; v = (y0 + X) * s.px; m = lambda F: nd.map_coordinates(F, [v, u], order=1, mode='grid-wrap'); u, v = u + m(s.dx), v + m(s.dy)
            A = 1.15 * amp * cw[k] * np.exp(-.45 * q * q) * np.exp(.55 * r.normal() - .15) * np.sin(np.pi * np.clip(f, 0, 1) ** .72) ** 1.1 * np.exp(.35 * wob(r, 2.2 * t)); w = (r.uniform(6, 15) if soft else fine * r.uniform(.8, 1.7) * (1, 1, 2.2)[i % 3]) * (.7 + .9 * f) * sc ** .5
            draw(s.F if soft else s.Q, u, v, np.maximum(w, .75), A * (fog * 1.6 if soft else (1, 1, .6)[i % 3]))

    def out(s, seed, k=1.):
        q = s.px; T = s.Q + s.F; lo = nd.gaussian_filter(T, .10 * q, mode='wrap'); wd = nd.gaussian_filter(T, .45 * q, mode='wrap'); T = .62 * T + .34 * lo + .34 * wd
        T = T * np.exp(.34 * spec(N, seed, .3, 5, 1.8, km=s.km) + .40 * spec(N, seed + 1, 2, 12, 2, km=s.km) - .08); return k * T


def main_hero(s):
    b = s.bundle
    b([(90, 655), (230, 625), (370, 590), (470, 515)], 46, 170, .040, .25, .55, fine=1.5)      # 左邊柔的一大片
    b([(270, 700), (345, 668), (410, 610), (452, 520)], 40, 200, .044, .45, .55)      # 往上掃的一束
    b([(465, 612), (530, 575), (590, 543), (650, 566), (722, 604)], 15, 170, .060, .3, .3)      # 上緣拱起、右端下鉤
    b([(415, 735), (500, 690), (585, 695), (645, 738), (700, 788)], 44, 260, .048, .25, .45)      # 中央往右下彎
    b([(470, 660), (555, 612), (630, 628), (662, 690)], 38, 190, .042, .2, .45)
    b([(620, 735), (690, 700), (742, 645), (775, 612), (815, 604)], 30, 190, .050, .55, .25)      # 右邊兩道彎鉤
    b([(715, 775), (742, 728), (788, 690), (852, 676)], 22, 190, .066, .5, .25)
    b([(735, 735), (768, 738), (795, 768), (822, 796)], 10, 60, .042, .6, .2)


def over_hero(s):
    b = s.bundle
    b([(330, 760), (430, 700), (540, 660), (640, 590), (690, 500)], 42, 230, .027, .4, .5)
    b([(420, 800), (560, 770), (700, 700), (790, 600), (800, 530)], 34, 200, .031, .5, .4)
    b([(300, 660), (400, 610), (500, 560), (560, 480)], 26, 130, .028, .4, .4)
    b([(560, 640), (650, 640), (720, 600), (740, 555)], 18, 90, .036, .6, .3)
    b([(640, 820), (760, 800), (850, 730), (880, 660)], 18, 100, .036, .6, .3)


def hero(seed=23, km=52.):
    s = Hero(seed, km); main_hero(s.place(*MAIN)); over_hero(s.place(*OVER)); r = s.r
    for x, y, st, sc, rot, fl in SMALL:      # 陪襯：小撮的彎鉤，大小懸殊
        s.place(x, y, st, sc, rot, fl); j = r.integers(3); w = [([(470, 700), (560, 670), (640, 610), (680, 560)], 26), ([(500, 660), (590, 640), (660, 670), (700, 720)], 20), ([(480, 640), (560, 650), (640, 630), (700, 580)], 32)][j]; s.bundle(*w, int(90 * sc ** .5) + 30, .034, .5, .4)
    T = np.maximum(s.out(seed + 50, 1.) - .008, 0); T = .42 * (1 - np.exp(-T / .42)); return (T * ss(0, .02, T)).astype(np.float32)


# 位置（貼圖 km：往遠處、往右）、遠近拉長、大小、轉、左右翻。鏡頭站在貼圖 (CX, CY)
CX, CY = 6., 26.
MAIN = (CX + 38, CY + 2, 1.42, 1.30, 0, 1)
OVER = (CX + 8.5, CY - 3, 1.15, .62, 12, -1)
SMALL = [(CX + 19, CY - 17, 1.6, .55, 10, 1), (CX + 17, CY + 21, 1.7, .5, -15, 1), (CX - 4, CY + 14, 1.2, .5, 30, -1), (CX + 3, CY - 20, 1.3, .4, -30, 1)]


def sheet(T, km, P, WX, WY, FIB, MOT, r):
    """疊上一片：P＝x, y, 走向（度）, 長, 寬, 彎, 濃, 邊緣銳利度"""
    px = N / km; x0, y0, ang, ln, wd, bow, a, edge = P; R = int((.62 * ln + 5) * px); R = min(R, N // 2 - 1); jj = np.arange(int(y0 * px) - R, int(y0 * px) + R); ii = np.arange(int(x0 * px) - R, int(x0 * px) + R)
    sel = np.ix_(jj % N, ii % N); X, Y = np.meshgrid(ii / px - x0, jj / px - y0); X = (X + WX[sel]).astype(np.float32); Y = (Y + WY[sel]).astype(np.float32); c, s = np.cos(np.radians(ang)), np.sin(np.radians(ang)); u = X * c + Y * s; v = -X * s + Y * c
    o = r.uniform(0, N, 4); f = sample(FIB, (u * px + o[0]).astype(np.float32), ((v - bow * (.5 - (2 * u / ln) ** 2)) * px * r.uniform(.8, 1.3) + o[1]).astype(np.float32)); m = sample(MOT, (u * px + o[2]).astype(np.float32), (v * px + o[3]).astype(np.float32))
    t = (2 * u + (.6 + .06 * ln) * f + .09 * ln * m) / ln; k = np.clip(1 - t * t, 0, 1); ph = r.uniform(0, 6.28); h = wd / 2 * (.12 + .88 * k ** .8) * (1 + .25 * np.sin(4 * t + ph)); q = (v - bow * (.5 - t * t) - .10 * wd * m) / h      # 兩端尖、寬窄有變化
    up = ss(-1, -1 + 1.25 - .75 * edge, q); dn = 1 - ss(-.35, 1., q); a = a * min(1., .45 + ln / 16); w = ss(0, .8, k) * up * dn ** 1.2
    T[sel] += a * w * np.exp(.24 * f + .55 * m)


def veil(seed=61, km=60.):
    sp = lambda k, lo, hi, sl, ax=1.: spec(N, seed + k, lo, hi, sl, ax, km); px = N / km
    big = .85 * sp(1, 5, 30, 2.6, 1.7) + .30 * sp(2, 1.6, 12, 2.2, 2.); 
    f = np.zeros((N, N), np.float32); wx, wy = 2.2 * px * sp(3, 8, 50, 2.8), 2.2 * px * sp(4, 8, 50, 2.8)      # 整片共用的大彎
    Y, X = np.mgrid[0:N, 0:N].astype(np.float32); MK = np.zeros_like(f)
    for k, (lo, hi, ax, w, ro) in enumerate(((.12, 2.6, 3.2, .42, (3, 1)), (.10, 2.2, 2.6, .42, (2, -1)), (.5, 7, 2., .6, (1, 0)))):      # 三種走向的軟纖維，各在不同的地方出現（整數旋轉，四邊仍無縫）
        a, b = ro; g = sp(10 + k, lo * np.hypot(a, b), hi * np.hypot(a, b), 2.0, ax); x, y = X + wx, Y + wy; f += w * sample(g, (a * x + b * y).astype(np.float32), (-b * x + a * y).astype(np.float32)) * (ss(-.4, 1.2, sp(15 + k, 4, 20, 2.4)) if k < 2 else 1)
    jj, ii = np.mgrid[0:N, 0:N] / px; d = (ii - VX + km / 2) % km - km / 2; lat = (jj - VY + km / 2) % km - km / 2      # 離鏡頭往前、往右幾公里
    dd = np.where(d < -5, d + km, d) + 1.6 * sp(20, 4, 30, 2.4) * ss(0, 8, np.where(d < -5, -5 - d, d + 5)); gap = ss(36, 41, dd) * (1 - ss(45, 53, dd))      # 低處留乾淨的深藍
    T = .150 * ss(-1.7, 1.9, big) ** 1.35 * np.exp(.42 * f + .25 * sp(5, 2, 7, 2)) * (1 - gap)
    r = np.random.default_rng(seed); WX = 1.3 * sp(21, 12, 50, 2.8) + .22 * sp(22, 2, 9, 2.4); WY = 1.1 * sp(23, 12, 50, 2.8) + .09 * sp(24, 1.5, 9, 2.4, 2.5); FIB = (.8 * sp(25, .06, 2.8, 1.5, 4.5) + .5 * sp(28, .05, 1.2, 1.2, 1.8)).astype(np.float32); MOT = sp(27, .4, 8, 1.8, 2.2); S = np.zeros((N, N), np.float32)
    for x, y, an, n, ln, wd, a in ((12, -9, 20, 6, 17, 3.6, .050), (20, 13, 62, 6, 15, 3.0, .045), (4, 10, -15, 5, 13, 2.8, .045)):      # 第 1 版的交疊薄雲（變淡、變少）
        for i in range(n): k = float(np.clip(np.exp(.6 * r.normal() - .1), .25, 1.6)); sheet(S, km, ((VX + x + 5 * r.normal()) % km, (VY + y + 4 * r.normal()) % km, an + 14 * r.normal(), ln * k, max(1.1, wd * k), .10 * ln * k * r.normal(), a * np.exp(.4 * r.normal()), r.uniform(.1, .7)), WX, WY, FIB, MOT, r)
    for x, y, an, ln, wd, a in BANDS: sheet(S, km, ((VX + x) % km, (VY + y) % km, an, ln, wd, .03 * ln, a, .55), .5 * WX, .5 * WY, FIB, MOT, r)
    T = T + S; T = np.maximum(T - .008, 0); T = .34 * (1 - np.exp(-T / .34)); return (T * ss(0, .02, T)).astype(np.float32)


VX, VY = 14., 30.
BANDS = [(49, -14, 77, 26, 5.0, .070), (53, 7, 99, 21, 3.6, .065), (46, 25, 104, 15, 3.0, .05)]      # 扁長淡雲帶：橫在遠處、微斜

if __name__ == '__main__':
    import time; t = time.time()
    for f, g in zip(sys.argv[1:], (veil, hero)):
        B = g(); B = B if g is veil else (.4 * B + .6 * regrain(B, 52., 2800, .22, .4)).astype(np.float32); np.save(f, B);      # 主層拌進絮粒：長纖維太清楚會像梳過的頭髮
        d = lambda a: float(abs(a).mean())
        print('%s %.0f 秒；空白 %.0f%%、>0.05 佔 %.0f%%、最大 %.2f；接縫 橫 %.5f/%.5f 直 %.5f/%.5f' % (f, time.time() - t, 100 * (B == 0).mean(), 100 * (B > .05).mean(), B.max(), d(B[:, 0] - B[:, -1]), d(B[:, 1] - B[:, 0]), d(B[0] - B[-1]), d(B[1] - B[0])))
