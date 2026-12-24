# -*- coding: utf-8 -*-
"""卷雲色版（T_AzrSkyKit 的 B）：一塊一塊的雲系各自做（薄紗、鉤狀、羽毛、小片、碎塊），再擺進一張可無縫重複的圖，雲系之間大片留白。
做法：先畫「源頭」（外形不規則的雜訊塊），再沿著會彎的流場單向拖出尾巴（LIC），兩組角度不同的拖尾疊起來就會分岔。
用法：python cirrus.py [輸出.npy]"""
import os, sys; os.environ.setdefault('NUMBA_NUM_THREADS', '6')
import numpy as np, numba as nb
from scipy import ndimage as nd
N = 4096
@nb.njit(inline='always')
def hs(i, j, s):
    n = (i * 374761393 + j * 668265263 + s * 1274126177) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
    return (n ^ (n >> 16)) / 4294967296.0
@nb.njit(inline='always')
def gn(x, y, s):
    i = int(np.floor(x)); j = int(np.floor(y)); fx = x - i; fy = y - j; r = 0.0
    wx = fx * fx * fx * (fx * (fx * 6 - 15) + 10); wy = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
    for a in range(2):
        for b in range(2):
            t = hs(i + a, j + b, s) * 6.2831853
            r += (wx if a else 1 - wx) * (wy if b else 1 - wy) * (np.cos(t) * (fx - a) + np.sin(t) * (fy - b))
    return r * 1.4
@nb.njit(parallel=True, fastmath=True)
def fbm(h, w, sx, sy, seed, o, g):               # sx、sy＝第一層的大小（像素）
    R = np.zeros((h, w), np.float32)
    for y in nb.prange(h):
        for x in range(w):
            r = 0.0; a = 1.0; u = x / sx + 31.7; v = y / sy + 17.3
            for k in range(o):
                r += a * gn(u, v, seed + 13 * k); a *= g; u, v = 1.62 * u + 1.18 * v, -1.18 * u * sx / sy * 0 + 2.0 * v
                u += 5.2; v += 1.3
            R[y, x] = r
    return R
@nb.njit(parallel=True, fastmath=True)
def lic(S, A, L, K, p, bend):                    # 沿流場往上游收集：S 源頭、A 角度、L 長度（像素）、p 衰減、bend 尾端多彎
    h, w = S.shape; O = np.zeros((h, w), np.float32)
    for y in nb.prange(h):
        for x in range(w):
            st = L[y, x] / K; px = float(x); py = float(y); r = 0.0; W = 0.0
            for k in range(K):
                i = int(np.floor(py)); j = int(np.floor(px))
                if i < 0 or j < 0 or i >= h - 1 or j >= w - 1: 
                    W += (1.0 - k / K) ** p; continue
                fx = px - j; fy = py - i; t = k / K; g = (1.0 - t) ** p
                r += g * ((S[i, j] * (1 - fx) + S[i, j + 1] * fx) * (1 - fy) + (S[i + 1, j] * (1 - fx) + S[i + 1, j + 1] * fx) * fy); W += g
                an = A[i, j] + bend * t; px -= st * np.cos(an); py -= st * np.sin(an)
            O[y, x] = r / W
    return O
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
def warp(a, dx, dy):
    y, x = np.mgrid[0:a.shape[0], 0:a.shape[1]].astype(np.float32); return nd.map_coordinates(a, [y + dy, x + dx], order=1, mode='constant')
def rad(h, w, ax=.78, ay=.78):
    y, x = np.mgrid[-1:1:h * 1j, -1:1:w * 1j].astype(np.float32); return x, y, np.sqrt((x / ax) ** 2 + (y / ay) ** 2)
def fade(h, w): x, y, _ = rad(h, w); return ss(0, .16, 1 - np.abs(x)) * ss(0, .16, 1 - np.abs(y))

def veil(w, h, s, ang=0., dens=1., fil=1.):       # 薄紗：中間厚，邊緣慢慢透，外形不規則，邊上只有幾束絲
    x, y, r = rad(h, w, .74, .66); m = min(w, h)
    lo = fbm(h, w, m * .60, m * .36, s, 5, .56); wx = fbm(h, w, m * .3, m * .2, s + 21, 4, .5) * m * .09
    e = ss(0, 1.15, 1.0 - r + 1.0 * warp(lo, wx, .6 * wx)) ** 1.3
    mid = warp(fbm(h, w, m * .26, m * .09, s + 3, 6, .56), wx, wx); fi = fbm(h, w, m * .10, m * .020, s + 5, 4, .6)
    A = ang + .75 * fbm(h, w, m * .7, m * .6, s + 7, 3, .5) + .3 * x
    var = fbm(h, w, m * .4, m * .4, s + 9, 2, .5)
    src = e * np.clip(.50 + 1.25 * mid + .35 * fi, 0, 2)
    a = lic(src.astype(np.float32), A.astype(np.float32), (12 + m * .15 * np.clip(.35 + 1.2 * var, .03, 1)).astype(np.float32), 90, 1.0, .25)
    b0 = ss(.02, .4, e) * np.clip(1.2 * fi + .7 * mid - .42, 0, 1) * ss(.05, .45, var) * 2.6
    b = lic(b0.astype(np.float32), (A + .30).astype(np.float32), np.full_like(a, m * .40), 130, 1.4, .6)
    tx = lic(np.clip(fbm(h, w, m * .030, m * .012, s + 41, 3, .7) + .5, 0, 1).astype(np.float32), (A - .12).astype(np.float32), (m * .07 * (.7 + 1.8 * var)).clip(6).astype(np.float32), 50, 1., .3)
    tx = np.clip((tx - tx.mean()) / tx.std(), -2, 2.5)                     # 細纖維：讓薄紗裡面看得到藍天
    return dens * np.clip((1.30 * a ** 1.1 + .55 * fil * b * np.clip(.6 + 1.6 * mid, 0, 1.6)) * (1 + .38 * tx), 0, None)
def hook(w, h, s, n=9, ang=0., dens=1.):          # 鉤狀：一顆顆分開的濃頭，尾巴拖長、彎下去、越來越淡，長短粗細差很多
    rng = np.random.default_rng(s); S = np.zeros((h, w), np.float32); m = min(w, h); yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    for i in range(n):
        cx = w * (.40 + .45 * (i + rng.uniform(-.4, .4)) / n); cy = h * (.24 + .42 * rng.random()); q = m * .013 * (1 + rng.pareto(2.0)); q = min(q, m * .05)
        for _ in range(4):
            dx, dy = rng.normal(0, q * 1.6), rng.normal(0, q * .9); S += rng.uniform(.3, 1.) * np.exp(-(((xx - cx - dx) / (q * 1.7)) ** 2 + ((yy - cy - dy) / (q * .7)) ** 2))
    fi = fbm(h, w, m * .04, m * .014, s + 5, 4, .6); S = np.clip(S, 0, 1.3) * np.clip(.55 + 1.4 * fi, 0, 2)
    A = np.pi + ang + .45 * fbm(h, w, m * .55, m * .45, s + 7, 3, .5)
    Lm = (m * .55 * (1 + 1.3 * fbm(h, w, m * .30, m * .16, s + 8, 2, .5))).clip(m * .1, m).astype(np.float32); S = S.astype(np.float32); A = A.astype(np.float32)
    a = lic(S, A, Lm, 180, 1.0, 1.15); c = lic(S, A - .22, Lm * .40, 90, 1.2, .5)
    return dens * (3.6 * a + 1.5 * c + .25 * nd.gaussian_filter(S, 3))
def feather(w, h, s, ang=.75, dens=1.):           # 羽毛（參考 10 上半）：一條細長的身體，一側一排往外翹、長短不一的細毛
    x, y, r = rad(h, w); m = min(w, h); lo = fbm(h, w, m * .35, m * .3, s, 4, .5); l2 = fbm(h, w, m * .3, m * .6, s + 1, 3, .55)
    spine = .24 + .22 * x * x + .16 * lo; th = (.11 * np.clip(1 - (x / .66) ** 2, 0, 1) * (1 + 1.3 * l2)).clip(1e-3)
    S = np.exp(-((y - spine) / th) ** 2) * ss(.70, .2, np.abs(x + .2 * lo))
    fi = fbm(h, w, m * .05, m * .03, s + 5, 4, .6); S = S * np.clip(.50 + 1.1 * fi + .7 * fbm(h, w, m * .018, m * .03, s + 6, 3, .7) + .9 * l2, 0, 2.2)      # 粗細混著來，近看才不是一條條等粗的刷痕
    A = -ang + .8 * x + .60 * fbm(h, w, m * .4, m * .4, s + 7, 4, .55)
    Lm = (m * .19 * (1 + 1.5 * fbm(h, w, m * .30, m * .8, s + 8, 2, .5))).clip(m * .07, m).astype(np.float32); S = S.astype(np.float32)
    Lm = nd.gaussian_filter(Lm, m * .012); a = lic(S, A.astype(np.float32), Lm, 130, 1.1, -.8); c = nd.gaussian_filter(S, (m * .010, m * .05))
    return dens * (1.5 * a + .45 * c)[::-1]
def flakes(w, h, s, n=9, dens=1.):                # 小片（參考 03 右邊）：幾片小薄絲，大小差很多
    rng = np.random.default_rng(s); S = np.zeros((h, w), np.float32); m = min(w, h); yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    for _ in range(n):
        cx, cy = w * rng.uniform(.15, .85), h * rng.uniform(.15, .85); q = m * .012 * (1 + rng.pareto(1.8)); q = min(q, m * .055); t = rng.normal(0, .3)
        u = (xx - cx) * np.cos(t) + (yy - cy) * np.sin(t); v = -(xx - cx) * np.sin(t) + (yy - cy) * np.cos(t)
        S += rng.uniform(.3, 1.) * np.exp(-((u / (q * 3.2)) ** 2 + (v / q) ** 2))
    mid = fbm(h, w, m * .10, m * .05, s + 3, 5, .6); S = np.clip(S * (1 + .5 * mid) + .55 * mid - .16, 0, 2) * ss(.02, .3, S)
    A = .5 * fbm(h, w, m * .5, m * .4, s + 7, 3, .5) + .15
    return dens * 1.5 * lic(S.astype(np.float32), A.astype(np.float32), (m * .09 * (1 + fbm(h, w, m * .2, m * .2, s + 9, 2, .5))).astype(np.float32), 70, 1., .5)
def torn(w, h, s, dens=1.):                       # 碎塊（參考 02）：一大塊軟軟的，被撕開，邊緣有短毛
    x, y, r = rad(h, w, .66, .6); m = min(w, h)
    wx = fbm(h, w, m * .22, m * .18, s + 21, 4, .5) * m * .10; wy = fbm(h, w, m * .22, m * .18, s + 22, 4, .5) * m * .08
    b = warp(fbm(h, w, m * .34, m * .20, s, 6, .56), wx, wy); e = np.clip(1.0 - r + 1.5 * b, 0, 1.4)
    mid = warp(fbm(h, w, m * .11, m * .055, s + 3, 5, .6), wx, wy); src = np.clip(e * 1.05 + .55 * mid - .25, 0, 1.3) * ss(0, .5, e)
    A = .6 * fbm(h, w, m * .5, m * .5, s + 7, 3, .5) - .15
    return dens * lic(src.astype(np.float32), A.astype(np.float32), (m * .085 * (1 + 1.2 * fbm(h, w, m * .3, m * .3, s + 9, 2, .5))).clip(8).astype(np.float32), 80, 1., .4) ** 1.15
def put(T, a, cx, cy, rot=0., st=1., tb=1.):            # 疊進大圖（四邊接得起來）；st＝前後拉長幾倍，抵掉斜看時的壓扁
    a = nd.zoom(a * fade(*a.shape), (st, 1), order=1); h, w = a.shape
    if tb:                                       # 小亂流：把太直太順的筆觸攪亂、撕出碎口，才不像動態模糊
        k = int(cx * 7 + cy); n1 = fbm(h, w, 190, 230, k, 5, .6); a = warp(a, 16 * tb * fbm(h, w, 90, 90, k + 1, 4, .6), 46 * tb * n1).astype(np.float32)
        a *= np.clip(1.0 + tb * (1.1 * fbm(h, w, 150, 120, k + 2, 5, .62) + .5 * n1), .12, 1.7)
    a = nd.rotate(a, rot, reshape=True, order=1) if rot else a; h, w = a.shape
    iy = (np.arange(h) + int(cy) - h // 2) % N; ix = (np.arange(w) + int(cx) - w // 2) % N; g = np.ix_(iy, ix); t = T[g]; T[g] = t + a * (1 - .5 * np.clip(t, 0, 1))

# 擺放：(種類, 寬, 高, 種子, 中心橫, 中心縱, 轉幾度, 前後拉長, 其他)。圖的左上角是 (0,0)，邊長 4096
LAY = [
    (veil, 2300, 1500, 12, 900, 1050, 6, 1.7, dict(dens=1.15)), (veil, 1000, 700, 31, 1650, 250, -20, 1.5, dict(dens=.7)),
    (torn, 1500, 1100, 8, 2900, 900, -6, 1.8, dict(dens=.95)), (flakes, 900, 700, 14, 3850, 1500, 15, 1.8, dict(n=6, dens=.7)),
    (feather, 1300, 850, 3, 650, 3050, 6, 2.4, {}), (feather, 850, 700, 9, 1600, 3350, -8, 2.2, dict(dens=.85)), (flakes, 900, 800, 23, 1500, 2550, 0, 1.6, dict(n=6, dens=.8)),
    (hook, 1300, 1000, 5, 2850, 3150, 10, 1.7, dict(n=5, dens=.75)), (hook, 700, 600, 17, 3650, 2700, -15, 1.5, dict(n=4, dens=.7)), (flakes, 1000, 800, 4, 3800, 3700, 20, 1.6, dict(n=7, dens=.7))]
def build():
    T = np.zeros((N, N), np.float32)
    for f, w, h, s, cx, cy, rot, st, k in LAY: put(T, f(w, h, s, **k), cx, cy, rot, st, .2 if f in (feather, hook) else 1.)
    return np.clip(T / 1.6, 0, 1)                  # 1＝最濃；大半張是 0（藍天）
if __name__ == '__main__':
    T = build(); print('有雲的比例', (T > .02).mean().round(3), '濃的', (T > .4).mean().round(3)); np.save(sys.argv[1] if len(sys.argv) > 1 else 'cirrus.npy', T.astype(np.float16))
