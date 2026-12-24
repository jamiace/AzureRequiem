# -*- coding: utf-8 -*-
"""模擬雲頂 → 4096² 無縫 90 km 雲頂高度圖。先跑 sim.py（seaA 20 分、seaB 20 分）；用法：python3 make.py <輸出.npy>
無縫作法：每張模擬結果本身是週期的，用整數矩陣 [[a,-b],[b,a]] 取樣，轉角與大小不同但四邊必定接得上。數值【提案】"""
import os, sys, time
import numpy as np
from numba import njit, prange
from scipy import fft, ndimage as nd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from top import top
D = os.path.join(os.environ.get('AZR_TOP_DIR', '.'), '')
N, KM = 4096, 90.; PX = KM * 1000 / N; F = np.float32
DZ = dict(seaA=80., seaB=60.); DXX = dict(seaA=100., seaB=60.)


@njit(parallel=True, fastmath=True)
def samp(t, a, b, fl, ox, oy, wx, wy, n):
    """雙三次 B 樣條取樣；wx、wy＝低頻扭曲（圖的比例）"""
    m = t.shape[0]; o = np.empty((n, n), np.float32); r = wx.shape[0]; q = n // r
    for j in prange(n):
        for i in range(n):
            u = i / n; v = j / n; fi = i / q; fj = j / q; i0 = int(fi); j0 = int(fj); fi -= i0; fj -= j0; i1 = (i0 + 1) % r; j1 = (j0 + 1) % r
            c0 = (1 - fi) * (1 - fj); c1 = fi * (1 - fj); c2 = (1 - fi) * fj; c3 = fi * fj
            u += wx[j0, i0] * c0 + wx[j0, i1] * c1 + wx[j1, i0] * c2 + wx[j1, i1] * c3; v += wy[j0, i0] * c0 + wy[j0, i1] * c1 + wy[j1, i0] * c2 + wy[j1, i1] * c3
            x = (a * u - b * v + ox) * m; y = (b * u + a * v + oy) * m
            if fl: x, y = y, x
            I = int(np.floor(x)); J = int(np.floor(y)); x -= I; y -= J
            X = ((1 - x) ** 3 / 6, (3 * x ** 3 - 6 * x ** 2 + 4) / 6, (-3 * x ** 3 + 3 * x ** 2 + 3 * x + 1) / 6, x ** 3 / 6); Y = ((1 - y) ** 3 / 6, (3 * y ** 3 - 6 * y ** 2 + 4) / 6, (-3 * y ** 3 + 3 * y ** 2 + 3 * y + 1) / 6, y ** 3 / 6); s = 0.
            for jj in range(4):
                for ii in range(4): s += t[(J + jj - 1) % m, (I + ii - 1) % m] * X[ii] * Y[jj]
            o[j, i] = s
    return o


@njit(fastmath=True)
def _cham(h, s):
    """倒角距離：16 鄰（含馬步）兩向掃描，圓錐裙襬接近正圓"""
    n = h.shape[0]; d2 = s * F(1.41421); d5 = s * F(2.23607)
    for rep in range(2):
        for J in range(-100 if rep == 0 else 0, n):
            j = J % n; p = (J - 1) % n; q = (J - 2) % n; A = h[j]; B = h[p]; C = h[q]
            for i in range(n):
                l = i - 1; r = (i + 1) % n; l2 = i - 2; r2 = (i + 2) % n
                A[i] = max(A[i], A[l] - s, B[i] - s, B[l] - d2, B[r] - d2, B[l2] - d5, B[r2] - d5, C[l] - d5, C[r] - d5)
        for J in range(n + 100 if rep == 0 else n - 1, -1, -1):
            j = J % n; p = (J + 1) % n; q = (J + 2) % n; A = h[j]; B = h[p]; C = h[q]
            for i in range(n - 1, -1, -1):
                l = i - 1; r = (i + 1) % n; l2 = i - 2; r2 = (i + 2) % n
                A[i] = max(A[i], A[r] - s, B[i] - s, B[l] - d2, B[r] - d2, B[l2] - d5, B[r2] - d5, C[l] - d5, C[r] - d5)


def talus(h, deg):
    """側面最陡 deg 度：高處往外鋪裙襬，不留直壁"""
    h = h.astype(F); _cham(h, F(np.tan(np.radians(deg)) * KM * 1000 / h.shape[0])); return h


def noise(seed, lo, hi, p=1.6, n=N, ang=None, el=1.):
    r = np.random.default_rng(seed); m = 512; kx = fft.rfftfreq(m)[None] * m; ky = fft.fftfreq(m)[:, None] * m
    if ang is not None: c, s = np.cos(ang), np.sin(ang); kx, ky = (kx * c + ky * s) * el, (-kx * s + ky * c)
    k = np.hypot(kx, ky); k[0, 0] = 1; a = fft.rfft2(r.normal(size=(m, m))) * k ** -p * np.exp(-(lo / k) ** 4 - (k / hi) ** 4); a[0, 0] = 0
    x = fft.irfft2(a, s=(m, m)); x /= x.std(); return x.astype(F) if n == m else nd.zoom(np.pad(x, 4, mode='wrap'), n // m, order=1, grid_mode=True, mode='nearest')[4 * n // m:-4 * n // m, 4 * n // m:-4 * n // m].astype(F)


ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
#        個案時刻   a  b 鏡像 位移      高度倍率 底移
LAY = [('seaA_010', 3, 2, 0, .13, .41, 1.00, 0),
       ('seaA_015', 2, -3, 1, .57, .22, 1.00, 0),
       ('seaA_020', 3, -1, 0, .81, .66, 1.00, 0),
       ('seaB_010', 5, 2, 1, .35, .05, 1.00, 0),
       ('seaB_015', 4, -4, 0, .02, .77, 1.00, 0),
       ('seaA_005', 4, 1, 1, .69, .93, 1.00, 0)]


def tile(name):
    c = name.split('_')[0]; return top(np.load(D + 'sim/%s.npy' % name).astype(F), DZ[c]).astype(F)


def build(n=N, lay=LAY, deg=54., det=1.0, log=print):
    T0 = time.time(); W = [noise(90 + i, 1.5, 5, 1.5, 512) * F(.012) for i in range(2)]; H = None
    ws = [noise(20 + i, 1.5, 9, 1.4, 512, ang=.6, el=1.5) for i in range(len(lay))]; mx = np.max(ws, 0); up = lambda q: nd.zoom(np.pad(q, 4, mode='wrap'), n // 512, order=1, grid_mode=True, mode='nearest')[4 * n // 512:-4 * n // 512, 4 * n // 512:-4 * n // 512].astype(F)
    big = noise(7, 1.2, 9, 1.35, ang=.6, el=1.7)      # 大尺度疏密：公里級的主角團在哪裡、有走向
    for i, (nm, a, b, fl, ox, oy, g, z0) in enumerate(lay):
        t = tile(nm); h = samp(t, a, b, fl, ox, oy, W[0], W[1], n)
        h = g * h - F(3200) * up(np.clip((mx - ws[i]) - .12, 0, 1.2))      # 不是這張的地盤就往下沉，交界自然
        if H is None: H = h
        else: d = np.clip(.5 + (h - H) / 240, 0, 1); H = H * (1 - d) + h * d + 60 * d * (1 - d)
        log(nm, round(time.time() - T0, 1))
    H = np.clip(H, 0, None); bb = big + .45 * noise(31, 6, 26, 1.2); H *= .24 + .62 * ss(-1.5, .8, bb) + .32 * ss(.9, 2.3, bb)      # 主角團拉高、疏區壓低
    H = talus(H, deg); v = ss(150, 900, nd.gaussian_filter(H, 10, mode='wrap')).astype(F); H = H * v + nd.gaussian_filter(H, 5, mode='wrap') * (1 - v)      # 低處收成平順的薄雲
    # 細節：同一套模擬縮小 4～6 倍（對流大小相似），只取高頻；長在坡面與高處，谷裡平順
    bump = lambda t, s0, s: (lambda q: q - nd.gaussian_filter(q, s, mode='wrap'))(np.maximum(nd.gaussian_filter(t, s0, mode='wrap'), nd.gaussian_filter(t, 9, mode='wrap')))      # 取剛冒頭那幾分鐘的圓頂：頂圓、縫尖
    t1, t2 = tile('seaA_010'), tile('seaB_010')
    lo = nd.gaussian_filter(H, 12, mode='wrap'); gy, gx = np.gradient(lo, PX); m = ss(.08, .5, np.hypot(gx, gy)) * .6 + .4 * ss(900, 2200, lo); m = m * ss(200, 900, lo) + .12; mod = ss(-1.2, 1.2, noise(55, 8, 60, 1.2))
    d1 = samp(bump(t1, .6, 9).astype(F), 11, 6, 0, .3, .1, W[0], W[1], n) * F(.34); d2 = samp(bump(t2, 1.4, 10).astype(F), -13, 17, 1, .6, .2, W[1], W[0], n) * F(.26)
    H = H + det * m * (.45 + .75 * mod) * (np.clip(d1, -200, 330) + np.clip(d2, -110, 170)); log('細節', round(time.time() - T0, 1))
    H = talus(np.clip(H, 0, None).astype(F), deg + 14); H = nd.gaussian_filter(H, .8, mode='wrap')
    # 谷底薄霧面：緩緩起伏，少數地方破開
    t = tile('seaA_015'); roll = samp(nd.gaussian_filter(t, 2.2, mode='wrap').astype(F), 7, 4, 1, .4, .8, W[0], W[1], n) / 3000      # 谷裡的低矮起伏也取自模擬（縮小、抹平）
    fog = 170 + 90 * noise(66, 2, 14, 1.6) + 110 * big + 420 * roll; k = 110.; H = k * np.logaddexp(H / k, fog / k); H = np.clip(H - 60, 0, None)
    a = H / np.percentile(H, 99.97); a = np.where(a > .85, .85 + .15 * np.tanh((a - .85) / .15), a); log('完成', round(time.time() - T0, 1)); return (a / a.max()).astype(F)


def shade(a, f, s=1024):
    from PIL import Image
    q = a.reshape(s, N // s, s, N // s).mean((1, 3)); gy, gx = np.gradient(q * 2700, KM * 1000 / s); Image.fromarray(np.uint8(np.clip((.3 + .7 * q) * (.8 - .5 * (gx + gy)), 0, 1) * 255)).save(f)


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else D + 'A.npy'; a = build(); np.save(out, a); shade(a, out[:-4] + '_map.png'); gy, gx = np.gradient(a * 2700, PX); g = np.degrees(np.arctan(np.hypot(gx, gy)))
    print('分位 5/25/50/75/95/99', np.percentile(a[::4, ::4], [5, 25, 50, 75, 95, 99]).round(3), '坡度 50/90/99/max', np.percentile(g[::4, ::4], [50, 90, 99, 100]).round(), '接縫', np.abs(a[0] - a[-1]).max().round(3), np.abs(a[1] - a[0]).max().round(3))
