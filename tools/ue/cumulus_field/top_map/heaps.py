"""雲頂起伏圖第七版：直接用一顆顆圓球疊出雲堆（大球上長小球，三級），再墊一層平滑的低處。
大小照導演機上影片推算：少數大雲堆（寬 9～15 km、高 3～4.5 km）、中等成串（寬 2～5 km、高 0.8～1.8 km）、其餘是平滑低處。
用法：python heaps.py <輸出.npy> [種子]。4096 格＝64 km，值＝厚度經 AzrKit_UH 反算（UThickM 5000、UCov 1 時就是上面的公尺數）"""
import sys
import numpy as np
from numba import njit
from scipy import ndimage as nd
N, C, TH = 4096, 15.625, 5000.0


@njit(fastmath=True)
def stamp(h, P):
    n = h.shape[0]
    for k in range(P.shape[0]):
        x, y, z, r = P[k] / C; R = int(r) + 1; ix = int(np.floor(x)); iy = int(np.floor(y))
        for j in range(-R, R + 1):
            for i in range(-R, R + 1):
                d = r * r - (ix + i - x) ** 2 - (iy + j - y) ** 2
                if d > 0:
                    v = (z + np.sqrt(d)) * C; a = (iy + j) % n; b = (ix + i) % n
                    if v > h[a, b]: h[a, b] = v


@njit(fastmath=True)
def lean(h, S):
    """側面最陡只到 S（高／寬）：太直的牆往外墊成斜坡。高度圖的直牆在畫面上是一根根柱子"""
    n = h.shape[0]; a = S * C; b = a * 1.41421; o = h.copy()
    for it in range(2):
        for j0 in range(n):
            for i0 in range(n):
                j = j0; i = i0; v = max(o[j - 1, i] - a, o[j, i - 1] - a, o[j - 1, i - 1] - b, o[j - 1, (i + 1) % n] - b)
                if v > o[j, i]: o[j, i] = v
        for j0 in range(n):
            for i0 in range(n):
                j = n - 1 - j0; i = n - 1 - i0; k = (j + 1) % n; l = (i + 1) % n; v = max(o[k, i] - a, o[j, l] - a, o[k, l] - b, o[k, i - 1] - b)
                if v > o[j, i]: o[j, i] = v
    return o


def bud(g, P, lv=2, n=(13, 9), f=.40):
    """每顆球的上半面再長幾顆小球"""
    out = [P]; Q = P
    for l in range(lv):
        m = n[l]; K = np.repeat(Q, m, 0); u = 1 - g.random(len(K)) * .95; a = g.random(len(K)) * 2 * np.pi; s = np.sqrt(1 - u * u); r = K[:, 3] * f * (.45 + 1.25 * g.random(len(K)) ** 1.6); d = K[:, 3] - .35 * r
        Q = np.c_[K[:, 0] + d * s * np.cos(a), K[:, 1] + d * s * np.sin(a), K[:, 2] + d * u, r]; Q = Q[Q[:, 3] > 55]; out.append(Q)
    return np.vstack(out)


def heap(g, cx, cy, R, H, az, el, n, r):
    """一堆：中間高、往外矮；el＝拉長倍數。r＝主要圓團的半徑範圍"""
    a = g.random(n) * 2 * np.pi; q = np.sqrt(g.random(n)); u, v = q * np.cos(a) * R * el, q * np.sin(a) * R; c, s = np.cos(az), np.sin(az); rr = g.uniform(*r, n) * (1.15 - .45 * q)
    top = H * (1 - q ** 1.4) * g.uniform(.62, 1.08, n) + .18 * H * (1 - q); return np.c_[cx + u * s + v * c, cy + u * c - v * s, np.maximum(top, 250) - rr, rr]


def noise(g, km, a=2.2):
    k = np.hypot(np.fft.fftfreq(N)[:, None], np.fft.rfftfreq(N)[None]) * N; k0 = 64 / km; x = np.fft.irfft2(np.fft.rfft2(g.standard_normal((N, N)).astype('f4')) * np.exp(-(k / k0) ** 2) * np.maximum(k, 1) ** (-a / 2), s=(N, N)); return ((x - x.mean()) / x.std()).astype('f4')


def make(seed=3):
    g = np.random.default_rng(seed); L = 64000.; big = []; mid = []; D = np.radians(145)
    pts = []
    while len(pts) < 4:      # 主角：彼此離遠一點
        p = g.random(2) * L
        if all(np.hypot(*((p - q + L / 2) % L - L / 2)) > 21000 for q in pts): pts.append(p)
    for i, p in enumerate(pts):
        az = D + g.normal(0, .35); H = [4300, 3600, 3000, 2500][i]; R = [3600, 3200, 2700, 2300][i]
        for j in range(3): o = (j - 1) * R * 1.25; big.append(heap(g, p[0] + o * np.sin(az), p[1] + o * np.cos(az), R * 1.25 * [.8, 1, .7][j], H * .85 * [.72, 1, .55][j], az, 1.35, 70, (260, 1050)))
    z0 = noise(g, 16); q0 = np.quantile(z0, .45); zc = z0 > q0      # 哪些地帶有中等雲堆，其餘留給平滑低處
    for _ in range(64):      # 中等：一串 3～7 堆
        p = g.random(2) * L
        while not zc[int(p[1] / C) % N, int(p[0] / C) % N]: p = g.random(2) * L
        az = D + g.normal(0, .55)
        for j in range(g.integers(3, 8)):
            R = 650 + 1500 * g.random() ** 1.6; mid.append(heap(g, *p, R, 420 + .56 * R * g.uniform(.7, 1.3), az, 1.3, int(12 + R / 40), (130, 520))); st = R * g.uniform(1.3, 2.2) + 500; az += g.normal(0, .35); p = p + st * np.array([np.sin(az), np.cos(az)])
    for _ in range(1500):      # 小而矮的圓包：雲堆周圍很多、平滑低處很少，高低才會慢慢過去
        p = g.random(2) * L
        if zc[int(p[1] / C) % N, int(p[0] / C) % N] or g.random() < .12: R = 300 + 900 * g.random() ** 1.5; mid.append(heap(g, *p, R, 420 + .30 * R * g.uniform(.6, 1.4), D, 1.3, int(8 + R / 50), (150, 330)))
    h = np.zeros((N, N), 'f4'); stamp(h, bud(g, np.vstack(big + mid)))
    wx, wy = (750 * noise(g, 9, 3) + 170 * noise(g, 2.2, 3) for _ in range(2)); jj, ii = np.mgrid[0:N, 0:N].astype('f4'); h = nd.map_coordinates(h, [jj + wy / C, ii + wx / C], order=1, mode='wrap').astype('f4')      # 整堆的外框推歪，不要都是整齊的橢圓
    m = nd.gaussian_filter(h, 42, mode='wrap') + 420; e = np.maximum(h - m, 0); h = np.where(h > m, m + 300 * (1 - np.exp(-e / 300)), h).astype('f4')      # 比四周高太多的尖頂壓圓，不然遠看是一座座三角錐
    w0 = lean(h, 1.45); d = np.argwhere(w0 - h > 90); d = d[g.random(len(d)) < .012]; r = 70 + 420 * g.random(len(d)) ** 2.6; stamp(w0, bud(g, np.c_[(d[:, 1] + .5) * C, (d[:, 0] + .5) * C, w0[d[:, 0], d[:, 1]] - .45 * r, r], 2, (11, 7))); h = lean(w0, 2.6)      # 斜坡上再長一層小圓包
    bb = nd.gaussian_filter(h, 38, mode='wrap'); h = np.maximum(h + np.where(bb > 900, 900 + 1500 * np.tanh((bb - 900) / 1500) * (1 + .22 * noise(g, 2.6, 2.)) - bb, 0), 0).astype('f4')      # 大雲堆整體壓成圓拱、頂上有幾個高低，不是火山錐；小團不受影響
    a = noise(g, 7); b = noise(g, 1.6, 1.6); fl = 420 + 120 * a + 60 * b + 130 / (1 + np.exp(-(z0 - q0) * 3.5)); fl = np.where(fl < 120, 120 * np.exp((fl - 120) / 90), fl) - 12      # 低處：平滑、慢慢起伏，最低的地方露出海
    so = 1 / (1 + np.exp(-(noise(g, 3.6, 2.) - .55) * 5)); h = h + (nd.gaussian_filter(h, 11, mode='wrap') - 45 - h) * (.85 * so)      # 三成左右的地方已經在消散：小團糊掉、矮一點，清楚和朦朧交錯
    # 雲堆腳下：一圈慢慢變矮的雲（寬幾公里、斷斷續續），上面再散一群小圓包，越靠近越多越高。這樣是從低處長出來，不是石頭放在平地上
    k1, k2, k3 = (nd.gaussian_filter(h, q, mode='wrap') for q in (14, 42, 110)); br = np.clip(1 + .45 * noise(g, 3.2, 1.8), .25, 1.9); apr = (.12 * k1 + .30 * k2 + .30 * k3) * br; fl = fl + apr
    pr = np.clip((k2 + k3) / 900 - .18, 0, 1) * np.clip(br - .6, 0, 1); d = np.argwhere(pr * .0009 > g.random((N, N))); n = 9; R = (170 + 620 * g.random(len(d)) ** 2.) * (.6 + .6 * pr[d[:, 0], d[:, 1]]); K = np.repeat(np.c_[d[:, ::-1] * C, R], n, 0)
    a = g.random(len(K)) * 2 * np.pi; q = np.sqrt(g.random(len(K))); r = K[:, 2] * g.uniform(.22, .52, len(K)); e = np.zeros((N, N), 'f4'); stamp(e, bud(g, np.c_[K[:, 0] + K[:, 2] * q * np.cos(a), K[:, 1] + K[:, 2] * q * np.sin(a) * .7, K[:, 2] * .55 * (1 - q * q) - .75 * r, r], 2, (9, 6))); fl = fl + nd.gaussian_filter(e, 2.2, mode='wrap')      # 疊在低處上面，不是從 0 高度站起來
    f1 = noise(g, 1.0, 1.4); f2 = noise(g, .35, 1.0); h = np.where(h > 60, h + 26 * f1 + 13 * f2, h); fl = fl + 28 * f1; h = np.where(h > 4300, 4300 + 500 * np.tanh((h - 4300) / 500), h)      # 不規則的小起伏：圓球才不會一顆顆像鱗片
    w = 70 + 130 * np.exp(-((np.minimum(h, fl) - 500) / 650.) ** 2); m = np.maximum(h, fl); o = m + w * np.log(np.exp((h - m) / w) + np.exp((fl - m) / w)); o = nd.gaussian_filter(np.clip(o - w * .15, 0, None), 1.3, mode='wrap'); return o.astype('f4'), h, fl


def enc(T):
    t = np.linspace(0, 1, 20001); u = t ** .85 + .12 * (1 - np.exp(-25 * t)) * np.exp(-8 * t); u = np.maximum.accumulate(u); return np.interp(T / TH, u, t).astype('f4')


if __name__ == '__main__':
    T, h, fl = make(int(sys.argv[2]) if len(sys.argv) > 2 else 3); A = enc(T); np.save(sys.argv[1], np.round(np.clip(A, 0, 1) * 65535).astype(np.uint16)); print('最高 %.0f 中位 %.0f 有雲 %.1f%% 高過 800 m %.1f%% 高過 2000 m %.1f%%' % (T.max(), np.median(T), (T > 5).mean() * 100, (T > 800).mean() * 100, (T > 2000).mean() * 100))
