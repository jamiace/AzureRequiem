# -*- coding: utf-8 -*-
"""從高處看低雲（A 層，hk＝1）與雲海（U 層）的離線小樣：外形算式照搬 AzrSkyKit.ush（省掉最細兩級），光照是近似，只用來淘汰形狀。
用法：render(maps, scene, new=False)；maps＝(R 圖, A 圖)，4096² 0～1。new＝True 走提案的寫法（見 README）。"""
import os, sys
import numpy as np
from numba import njit, prange
from scipy import ndimage as nd
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
K05 = dict(ACov=.84, ABase=1300, AThick=720, AKm=87.1, ADir=294.9, AOffE=30, AOffN=14, U=0)
KSEA = dict(ACov=0, U=1, UCov=1., UBase=900, UThick=2700, UKm=90, UDir=90, UOffE=-20, UOffN=10)
SC = {      # 機位照 r18_shots.json；位置（東、北 m）、太陽方位與仰角
    'day30': dict(cam=(10000., -30000., 9144.), yaw=335, pitch=-10, vfov=50, sun=(253, 20), k=K05),
    'day30b': dict(cam=(-60000., 20000., 9144.), yaw=80, pitch=-14, vfov=50, sun=(253, 20), k=K05),
    'day10': dict(cam=(10000., -30000., 3048.), yaw=335, pitch=-6, vfov=50, sun=(253, 20), k=K05),
    'sea14': dict(cam=(3289., -12268., 4267.), yaw=250, pitch=-7, vfov=50, sun=(260, 7), k=KSEA),
    'sea14d': dict(cam=(3289., -12268., 4267.), yaw=250, pitch=-8, vfov=50, sun=(235, 25), k=KSEA),
    'sea1': dict(cam=(3289., -12268., 305.), yaw=250, pitch=9, vfov=50, sun=(235, 25), k=KSEA),
    'sea10': dict(cam=(3289., -12268., 3048.), yaw=250, pitch=-6, vfov=50, sun=(235, 25), k=KSEA),
    'sea30': dict(cam=(3289., -12268., 9144.), yaw=250, pitch=-14, vfov=50, sun=(235, 25), k=KSEA),
}


def pack(M):
    """各階 mip 接成一條；回傳（資料, 每階起點）"""
    a = M.astype(np.float32); o = []; s = []; n = 0
    while True:
        o.append(a.ravel()); s.append(n); n += a.size
        if a.shape[0] == 1: break
        a = a.reshape(a.shape[0] // 2, 2, -1, 2).mean((1, 3))
    return np.concatenate(o), np.array(s, np.int64)


def textures():
    from make_real_cloud_textures import fbm, norm, worley
    s = np.stack([norm(fbm(128, 3, 4, 3))] + [worley(128, f, 3) for f in (4, 8, 16)], -1)
    return s.astype(np.float32)


@njit(inline='always', fastmath=True)
def bl(d, o, n, u, v):
    x = u * n - .5; y = v * n - .5; i = int(np.floor(x)); j = int(np.floor(y)); a = x - i; b = y - j
    i0 = i % n; i1 = (i + 1) % n; j0 = (j % n) * n + o; j1 = ((j + 1) % n) * n + o
    return (d[j0 + i0] * (1 - a) + d[j0 + i1] * a) * (1 - b) + (d[j1 + i0] * (1 - a) + d[j1 + i1] * a) * b


@njit(inline='always', fastmath=True)
def tx(d, s, u, v, l):
    m = s.shape[0] - 1; l = min(max(l, 0.0), m - .001); i = int(l); f = l - i; n = 1 << (m - i)
    r = bl(d, s[i], n, u, v)
    return r if f < .02 else r * (1 - f) + bl(d, s[i + 1], n >> 1, u, v) * f


@njit(inline='always', fastmath=True)
def s3(a, x, y, z, c):
    n = a.shape[0]; x *= n; y *= n; z *= n; i = int(np.floor(x)); j = int(np.floor(y)); k = int(np.floor(z)); u = x - i; v = y - j; w = z - k
    i0 = i % n; i1 = (i + 1) % n; j0 = j % n; j1 = (j + 1) % n; k0 = k % n; k1 = (k + 1) % n
    p = (a[k0, j0, i0, c] * (1 - u) + a[k0, j0, i1, c] * u) * (1 - v) + (a[k0, j1, i0, c] * (1 - u) + a[k0, j1, i1, c] * u) * v
    q = (a[k1, j0, i0, c] * (1 - u) + a[k1, j0, i1, c] * u) * (1 - v) + (a[k1, j1, i0, c] * (1 - u) + a[k1, j1, i1, c] * u) * v
    return p * (1 - w) + q * w


@njit(inline='always', fastmath=True)
def ss(a, b, x):
    t = min(max((x - a) / (b - a), 0.0), 1.0); return t * t * (3 - 2 * t)


@njit(inline='always', fastmath=True)
def uv(x, y, km, dr, oe, on):
    a = dr * .017453292; s = np.sin(a); c = np.cos(a); dx = x - oe * 1000; dy = y - on * 1000
    return (dx * s + dy * c) / (km * 1000) + .5, (dx * c - dy * s) / (km * 1000) + .5


@njit(inline='always', fastmath=True)
def cavity(A, As, u, v, l):
    """0＝凸、1＝凹：約 250 m 與 1 km 兩種大小"""
    a = tx(A, As, u, v, max(l, 1.)); b = tx(A, As, u, v, max(l + 1.5, 4.)); c = tx(A, As, u, v, max(l + 2.5, 6.)); return min(max(.5 + 5. * (b - a) + 2.5 * (c - b), 0.), 1.)


# P：0 U層? 1 cov 2 base 3 thick 4 km 5 dir 6 offE 7 offN 8 new
@njit(fastmath=True)
def top(R, Rs, A, As, P, x, y, dist):
    """回傳（雲頂 m, 雲底 m, 厚 m, 團 0～1, 0～1 起伏）；沒雲時厚＝0"""
    u, v = uv(x, y, P[4], P[5], P[6], P[7]); lod = np.log2(max(dist * .0009 / 15.6, 1e-3)) + np.log2(64 / P[4]); new = P[8] > 0
    if P[0] > 0:
        gs = P[4] >= 130      # 一格圖鋪 130 km 以上＝「緩起伏雲海」：順走向拉長 3 倍、只留大起伏
        if gs: v *= 3.
        l = max(lod + (1.6 if gs else 0.), P[20] if P[4] < 30 else (4.5 if gs else 0.)); t = tx(A, As, u, v, l) - (1 - P[1])
        if gs and t > 0: t = .2 * min(t * 12, 1.) + .6 * t / (t + .35)      # 高的壓低、低的墊高：沒有主角雲，也幾乎沒有洞
        if P[4] < 30:      # 一格圖鋪不到 30 km＝「海平線小積雲」：另看一張 5.3 倍寬的大塊，決定哪裡成群、哪裡留空，也讓小圖看不出重複
            u4, v4 = uv(x, y, P[4] * 5.3, P[5] + 31, P[6], P[7]); t -= .55 * (1 - ss(.10, .40, tx(A, As, u4, v4, max(lod - 2.4, 4.))))
        cr = 1.0
        if P[22] > 0 and t > 0 and not gs and P[4] >= 30:      # 開關 UTuft（預設 0）：低處墊一層柔而薄的底，上面一簇簇冒出 0.5～1 km 寬的小雲塔。cr＝1 是雲塔（清楚）、0 是底（糊）
            lr = lod - np.log2(64 / P[4]); u4, v4 = uv(x, y, P[23], P[5] + 37, 5., -9.); a4 = tx(A, As, u4, v4, max(lr + np.log2(64 / P[23]), 4.4)); u5, v5 = uv(x, y, 47., P[5] - 23, -13., 21.); m5 = ss(.03, .22, tx(A, As, u5, v5, max(lr + .45, 5.)))
            up = P[22] * (1 - np.exp(-4.6 * max(a4 - .05, 0.))) * (.10 + .90 * m5) * P[24] / P[3]; lo = .10 * min(t * 14, 1.) + .5 * t; t = t + P[22] * (lo - t) + up * min(t * 10, 1.); cr = 1 - P[22] * (1 - max(ss(50., 260., up * P[3]), ss(.14, .34, lo)))
        if t <= 0: return 0.0, 0.0, 0.0, 0.0, 0.0
        h = t ** .85 + .12 * (1 - np.exp(-25 * t)) * np.exp(-8 * t); T = P[3] * h; zb = P[2] + (.12 * P[3] if P[16] <= 0 else 130.) * np.exp(-t * 20) - .08 * T * (1 if P[16] <= 0 else .4)
        if new: return zb + T, zb, T, cr, cavity(A, As, u, v, lod)
        else:
            dt = tx(A, As, u, v, max(l, 4.5)) - tx(A, As, u, v, max(l, 7.3)); rise = 1 + (ss(.012, .075, max(dt, -.5 * dt)) - 1) * ss(.8, .95, P[1])
        return zb + T, zb, T, rise, .5
    c = 1.0; cov = P[1]; l = max(lod + 1.5, 0.0); at = P[3]; c = ss(.6, .8, cov) * (1 - ss(900., 1300., at))
    u2, v2 = uv(x, y, 260., 48., -76., -110.); cov += c * ((-.25 if new else -.42) + (.33 if new else .48) * min(max(.5 + (tx(R, Rs, u2, v2, 7.) - .5) * 2.2, 0.), 1.))
    a = tx(R, Rs, u, v, max(l, 8.3)); b = tx(R, Rs, u, v, max(l, 6.6)); ms = min(max(.5 + (a - .5) * 1.7 + (b - .5) * .9, 0.), 1.)
    if new:      # 提案：哪裡有雲看 R 的大塊，雲長什麼樣全看 A：水位在雲塊中央低、邊上高，邊緣自然散成小朵
        x0 = (.5 + ((a + b) * .5 - .5) * 2.4 - 1 + cov) / .75; lv = min(max(P[13] - P[14] * x0 * (.5 if x0 > 0 else 1.), .012), .95); u3, v3 = uv(x, y, P[9], P[5] + 24, 9., 17.); g = tx(A, As, u3, v3, max(lod + np.log2(P[4] / P[9]), 0.0)) - lv
        if g <= 0: return 0.0, 0.0, 0.0, 0.0, 0.0
        T = P[10] * g ** .85 + 160 * (1 - np.exp(-g * 30)); zb = P[2] - .06 * T + 120 * np.exp(-g * 20)
        return zb + T, zb, T, 1.0, cavity(A, As, u3, v3, lod + np.log2(P[4] / P[9]))
    if .38 + .62 * ms + cov <= 1: return 0.0, 0.0, 0.0, 0.0, 0.0
    wv = tx(R, Rs, u * 1.9 + .43, v * 1.9 + .43, max(l, 6.2 - 1.2 * c)); fine = tx(R, Rs, u, v, l)
    r = min(max((fine * .38 + ms * .62 - 1 + cov) / max(.75, .25 + cov), 0.), 1.)
    if r <= 0: return 0.0, 0.0, 0.0, 0.0, 0.0
    t = r ** (.45 + .65 * ss(.25, .75, wv)); in0 = ss(.05, .6, (.5 + ((a + b) * .5 - .5) * 2.4 - 1 + cov) / .75)
    hp = 0.0
    if c > 0 and in0 > 0: u3, v3 = uv(x, y, 125., P[5] + 24, 9., 17.); hp = min(max((tx(A, As, u3, v3, max(l - 2.5, 1.)) - .24) / .6, 0.), 1.) ** 1.25
    up = in0 * (min(.45 * at, 320 + 140 * c) * ss(.25, .75, wv) + c * 1150 * min(at / 700, 1.3) * hp); ty = t * .62 + min(1., 3 * t) * up / at
    T = at * ty; zb = P[2] + .35 * (wv - .5) * .55 * at - .38 * T + .38 * at * (ty - t)
    return zb + T, zb, T, c * in0 * ss(.1, .38, hp), wv


@njit(inline='always', fastmath=True)
def belly(A, As, P, x, y, lod):
    """雲底（開關 UBelly，預設 0）：往下垂多少 m、0 淺～1 深"""
    u, v = uv(x, y, 11., P[5] + 53, 3., 8.); a = tx(A, As, u, v, max(lod + 2.5, 4.5)); u, v = uv(x, y, 61., P[5] - 17, 11., -5.); b = tx(A, As, u, v, max(lod, 5.))
    r = 1 - np.exp(-6 * a); w = ss(.05, .35, b); return P[21] * (r * (90 + 230 * w) + 160 * (1 - np.exp(-5 * b))), .62 * r + .38 * w


@njit(fastmath=True)
def ext(R, Rs, A, As, Sh, P, x, y, z, dist, fine):
    if P[0] > 0 and P[4] < 30:      # 雲塔順風斜、往外鼓：越高的地方，看圖的位置偏越多（起伏圖自己做不出外懸）
        hz = max(z - P[2] - 150, 0.); px = x; py = y; ld = P[17] * hz; wa = P[18] * min(hz / 900, 1.); q = 1 / 5200.
        x = px - ld * np.sin(P[19]) + wa * (s3(Sh, px * q, py * q, z * q, 0) - .5) * 4; y = py - ld * np.cos(P[19]) + wa * (s3(Sh, px * q + .37, py * q + .61, z * q + .2, 0) - .5) * 4
    zt, zb, T, rise, wv = top(R, Rs, A, As, P, x, y, dist)
    if T <= 0: return 0.0, 0.0, 0.0, 99999.0, .5
    if z > zt: return 0.0, T, 1.0, z - zt, .5
    bd = 0.; be = P[0] > 0 and P[21] > 0
    if be:
        if z < zb - 480 * P[21]: return 0.0, T, 0.0, 50.0, .5
        sg, bd = belly(A, As, P, x, y, np.log2(max(dist * .0009 / 15.6, 1e-3))); zb -= sg * ss(40., 500., T)
    if z < zb: return 0.0, T, 0.0, 50.0, .5
    U = P[0] > 0; new = P[8] > 0; h = (z - zb) / T if not be else max(1 - (zt - z) / T, 0.); e = min(zt - z, (z - zb) * 1.3); w = max(60., dist * .002)
    if U or new:
        a = top(R, Rs, A, As, P, x + w, y, dist); b = top(R, Rs, A, As, P, x, y + w, dist); gx = (a[2] - T) / w; gy = (b[2] - T) / w
        e = min(e, (zt - z) / np.sqrt(1 + gx * gx + gy * gy))
    sc = .55 if U else 1.0; qz = z * (1.15 if U else 1.5); gs = U and P[4] >= 130; amp = min(1., T / 420); s = e
    if new:
        # 提案：形狀全由分布圖決定；3D 雜訊只在邊緣咬一點，三種大小、強弱隨大塊變
        k = .35 + .9 * ss(.3, .7, s3(Sh, x / 9100, y / 9100, qz / 9100, 1)); p = 1 / 2300.; n1 = .5 + .5 * (s3(Sh, x / 9000, y / 3400, qz / 2600, 0) - .5) * 3 if gs else s3(Sh, (.8 * x + .6 * y) * p, (-.6 * x + .8 * y) * p, qz * p, 1); p = 1 / 1300.; n2 = s3(Sh, (.6 * x - .8 * y) * p, (.8 * x + .6 * y) * p, qz * p, 2) if fine else .45
        if gs: n2 *= .4
        if P[22] > 0: da = np.radians(P[5] + 40); al = x * np.sin(da) + y * np.cos(da); ac = x * np.cos(da) - y * np.sin(da); n1 += P[22] * (1 - rise) * (1.0 + 1.9 * (s3(Sh, al / 7000, ac / 1500, qz / 1300, 0) - .5) - n1)      # 低處：順風拉長的絲
        tl = (P[16] * ss(1200., 3200., T) if P[4] >= 30 else 1.44 * ss(300., 1100., T))
        if P[22] > 0: tl = max(tl, 1.1 * P[22] * rise)      # 堆得高的團：泡泡挖深一點，側面才有一團疊一團
        s = e - amp * k * (P[11] * n1 * (1 + 1.5 * tl) + P[12] * n2 * (1 + .6 * tl)) * max(0., 1 - e / (420. + 400 * tl))
        nr = s3(Sh, x / 5200, y / 5200, qz / 5200, 0); wd = 25 + 110 * ss(.3, .75, nr)
        nk = P[15] * (1 - ss(4000., 13000., dist)) * (.35 if gs else 1.)
        if gs: wd *= 2.2
        if P[22] > 0: nk *= .45 + .55 * rise; wd = wd * (1 - .45 * rise) + (1 - rise) * 110
        if fine and nk > 0 and s < 200:      # 貼近才有：花椰菜約 85、42、21 m 三級，泡泡朝外、深度跟著大小走；凹的地方和幾公里寬的「平順區」收掉，改成拉長的薄絮
            g0 = ss(.35, .62, nr) * (1 - .75 * ss(.5, .85, wv)) * (.2 + .8 * ss(.10, .55, np.sqrt(gx * gx + gy * gy))); wx = 40 * (n2 - .5); p = 1 / 340.; X = (.8 * x + .6 * y + wx) * p; Y = (-.6 * x + .8 * y - wx) * p; Z = (z * 1.05 + wx) * p
            c1 = s3(Sh, X, Y, Z, 1); c2 = s3(Sh, X, Y, Z, 2); c3 = s3(Sh, X, Y, Z, 3); k2 = 1 - ss(1800., 6000., dist); k3 = 1 - ss(500., 1800., dist)
            s -= nk * (.25 + .75 * g0) * (80 * c1 + k2 * 40 * c2 + k3 * 20 * c3 - 45 * ss(20., 110., e)); wd = wd * (1 - nk) + nk * (10 + 50 * (1 - g0))
    else:
        p = 1 / (3600 * sc); nr = s3(Sh, x * p, y * p, qz * p, 0); ng = s3(Sh, x * p, y * p, qz * p, 1); nb = s3(Sh, x * p, y * p, qz * p, 2); dig = 190 * ng * (.5 + nr) + (130 if U else 70) * nb
        if rise < 1:
            dr = P[5] * .017453292; ax = np.sin(dr); ay = np.cos(dr); d = (x * ax + y * ay) * .7; hk = 0. if U else 1.; p = 1 / (3400 + 4600 * hk); ns = s3(Sh, (x - ax * d) * p, (y - ay * d) * p, qz * p, 1); dig = (20 + (110 + 60 * hk) * ns) * (1 - rise) + dig * rise
        s = e - amp * sc * dig * (1.45 if U else 1.); s = max(s, (-60 + (.35 * (e - 60) + 60) * ss(150., 400., T)) if U else .35 * (e - 60))
        if fine and 0 < s < 260:
            p = 1 / (1150 * sc); X = (.8 * x + .6 * y) * p; Y = (-.6 * x + .8 * y) * p; Z = qz * p; s -= (1 - s / 260) * amp * 1.4 * sc * (75 * s3(Sh, X, Y, Z, 1) + 45 * s3(Sh, X, Y, Z, 2) + 22 * s3(Sh, X, Y, Z, 3)) * (.35 + .65 * rise)
        wd = (10 + 95 * ss(.3, .75, nr)) * sc
    if s <= 0: return 0.0, T, h, 0.0, .5
    d0 = min(s / (wd + dist * .0012), 1.); return .02 * (1 if P[22] <= 0 else .35 - .3 * P[25] + (.65 + .3 * P[25]) * rise) * (1 - .75 * P[21] * (1 - ss(.25, .5, bd)) * (1 - ss(900., 2400., T)) if be else 1.) * (1 + P[15] * (1 - ss(4000., 13000., dist))) * d0 * (.25 + .75 * d0), T, h, (-bd * P[21] * (1 - ss(.0, .5, h)) if be else 0.), ((wv if P[22] <= 0 else min(max(wv + P[22] * ((.26 + P[25]) * (1 - rise) * (1 - ss(.0, .5, wv - .5)) - .22 * rise), 0.), 1.4 + .2 * P[25])) if new else .5)


@njit(inline='always', fastmath=True)
def hg(c, g): return (1 - g * g) / (12.566 * (1 + g * g - 2 * g * c) ** 1.5)


@njit(parallel=True, fastmath=True)
def march(R, Rs, A, As, Sh, P, cam, F, Ri, Up, w, h, f, S, zmax, zmin):
    out = np.zeros((h, w, 6), np.float32)
    for j in prange(h):
        for i in range(w):
            a = (i + .5 - w / 2) / f; b = (h / 2 - j - .5) / f; r = np.sqrt(1 + a * a + b * b); dx = (F[0] + a * Ri[0] + b * Up[0]) / r; dy = (F[1] + a * Ri[1] + b * Up[1]) / r; dz = (F[2] + b * Up[2]) / r
            if (dz >= -.002 and cam[2] > zmax) or (dz <= .002 and cam[2] < zmin): continue
            t = max((zmax - cam[2]) / dz, 0.) if cam[2] > zmax else (max((zmin - cam[2]) / dz, 0.) if cam[2] < zmin else 0.); t1 = min(((zmin if dz < 0 else zmax) - cam[2]) / dz if abs(dz) > 1e-4 else 1e9, 140000.); mu = dx * S[0] + dy * S[1] + dz * S[2]
            t += 40. * ((52.9829189 * ((.06711056 * i + .00583715 * j) % 1.)) % 1.); T = 1.; s = 0.; am = 0.; gr = 0.; di = 0.; fw = 0.
            while t < t1 and T > .01:
                x = cam[0] + dx * t; y = cam[1] + dy * t; z = cam[2] + dz * t; e, th, hh, gap, cav = ext(R, Rs, A, As, Sh, P, x, y, z, t, True); st = (28 if t > 9000 or P[15] == 0 else 5 + 22 * t / 9000) + t * .0025
                if e > 1e-5:
                    od = 0.; q = 0.; ds = 35. if P[15] == 0 or t > 8000 else 9 + 26 * t / 8000
                    for _ in range(14):
                        m = q + ds / 2
                        if z + S[2] * m > zmax: break
                        od += ds * ext(R, Rs, A, As, Sh, P, x + S[0] * m, y + S[1] * m, z + S[2] * m, max(t, ds * 60), _ < 4 and P[15] > 0 and t < 8000)[0]; q += ds; ds *= 1.5
                    p = 0.; ca = 1.; cb = 1.; g = .82
                    for _ in range(4): p += ca * hg(mu, g) * np.exp(-cb * od); ca *= .55; cb *= .3; g *= .4
                    al = 1 - np.exp(-e * st); k = T * al; s += k * p * (1.12 - .5 * cav - (P[25] * max(cav - .9, 0.) if P[22] > 0 else 0.)); am += k * (1.35 - .8 * cav) * (1. if gap >= 0 else 1.9 + 1.55 * gap) * (.35 + .65 * np.exp(-th * (1 - hh) / 420)); gr += k * (1 - hh); di += k * t; fw += k * (P[22] * ss(.8, 1.2, cav) if P[22] > 0 else 0.); T *= 1 - al
                elif gap > 0: st = min(max(st, gap * .45), 500.) if gap < 9e4 else st * 1.6
                t += st * (.85 + .3 * ((t * 7.31) % 1.))
            out[j, i, 0] = s; out[j, i, 1] = am; out[j, i, 2] = gr; out[j, i, 3] = 1 - T; out[j, i, 4] = di / max(1 - T, 1e-4); out[j, i, 5] = fw / max(1 - T, 1e-4)
    return out


def render(maps, scene, new=False, size=(640, 360), Sh=None, domekm=66., dome=2000., n1=150., n2=90., lv0=.10, lv1=.17, near=1., tall=.6, lean=.15, warp=0., ldir=70., clod=3.4, belly=0., tuft=0., tkm=16., tm=1150., fl=.5, cam=None, yaw=None, pitch=None, kit=None):
    C = dict(SC[scene]); K = dict(C['k'], **(kit or {})); r = np.radians; w, h = size
    if cam: C['cam'] = cam
    if yaw is not None: C['yaw'] = yaw
    if pitch is not None: C['pitch'] = pitch
    P = np.array(([1, K['UCov'], K['UBase'], K['UThick'], K['UKm'], K['UDir'], K['UOffE'], K['UOffN']] if K['U'] else [0, K['ACov'], K['ABase'], K['AThick'], K['AKm'], K['ADir'], K['AOffE'], K['AOffN']]) + [float(new), domekm, dome, n1, n2, lv0, lv1, near, tall, lean, warp, np.radians(ldir), clod, belly, tuft, tkm, tm, fl], np.float64)
    ya, pi = r(C['yaw']), r(C['pitch']); F = np.array([np.sin(ya) * np.cos(pi), np.cos(ya) * np.cos(pi), np.sin(pi)]); Ri = np.array([np.cos(ya), -np.sin(ya), 0.]); Up = np.cross(Ri, F); f = h / 2 / np.tan(r(C['vfov'] / 2))
    az, el = r(C['sun'][0]), r(C['sun'][1]); S = np.array([np.sin(az) * np.cos(el), np.cos(az) * np.cos(el), np.sin(el)]); zm = P[2] + P[3] * 1.1 + (0 if K['U'] else max(1700, dome)); Sh = textures() if Sh is None else Sh
    o = march(*maps[0], *maps[1], Sh, P, np.array(C['cam']), F, Ri, Up, w, h, f, S, float(zm), float(P[2] - (.5 * P[3] if P[21] <= 0 else 520.)))
    yy, xx = np.mgrid[0:h, 0:w]; d = F + ((xx + .5 - w / 2) / f)[..., None] * Ri + ((h / 2 - yy - .5) / f)[..., None] * Up; d /= np.linalg.norm(d, axis=-1, keepdims=True); e = np.degrees(np.arcsin(d[..., 2])); mu = d @ S; L = lambda c: (np.array(c) / 255.) ** 2.2
    if C['sun'][1] > 12: ks, cs, sun, amb, fog, sea, LF = [0, 3, 10, 30], [(178, 206, 226), (120, 170, 214), (50, 110, 185), (10, 45, 115)], np.array([1., .95, .86]) * 6.5, np.array([.30, .45, .75]) * .42, L((178, 206, 226)), L((10, 72, 150)), 90000.
    else: ks, cs, sun, amb, fog, sea, LF = [0, 5, 14, 30], [(240, 160, 112), (225, 158, 135), (176, 130, 172), (110, 90, 160)], np.array([1., .50, .24]) * 5.5, np.array([.30, .32, .62]) * .55, L((236, 158, 125)), L((70, 70, 120)), 80000.
    bg = np.stack([np.interp(e, ks, L(cs)[:, k]) for k in range(3)], -1) + np.array([1., .8, .5]) * (30 * (mu > np.cos(r(.5))) + .6 * np.exp((mu - 1) * 500))[..., None]; dn = np.clip(-d[..., 2:3] / .3, 0, 1) ** .5; bg = np.where(d[..., 2:3] < 0, fog * (1 - dn) + sea * dn, bg)
    a = o[..., 3:4]; tr = np.exp(-(o[..., 4:5] / LF) ** 1.3); tint = 1 + o[..., 5:6] * (np.array([.70, .85, 1.08]) - 1); im = tint * (o[..., :1] * sun + o[..., 1:2] * amb + o[..., 2:3] * sea * .1) * tr + fog * (1 - tr) * a + bg * (1 - a)
    im = im * (1 + im / 6) / (1 + im) * 1.4; return np.uint8(np.clip(im, 0, 1) ** (1 / 2.2) * 255)
