"""雲頂起伏圖第十二版（第十一版在 db7cf1d、第十版在 944eefe、第九版在 b55c58e、第八版在 ca24bd1、第七版在 heaps_v7.py）：直接用一顆顆圓球疊出雲堆（大球上長小球，三級），再墊一層平滑的低處。
大小照導演機上影片推算：少數大雲堆（十幾朵一公里多的胖團疊成，最高約 3 km）、中等成串、小的很多，低處是一片片小雲塊。
用法：python heaps.py <輸出.npy> [種子]。4096 格＝64 km，值＝厚度經 AzrKit_UH 反算（UThickM 5000、UCov 1 時就是上面的公尺數）"""
import sys
import numpy as np
from numba import njit
from scipy import ndimage as nd
N, C, TH = 4096, 15.625, 5000.0
SLOPE, FILL, BUMP, CREASE = 1.6, .55, 520., .8      # 雲堆側面坡度（高／寬）、往外墊與往內削的比例、單獨突出最多多高、球面細溝強度【提案】
DET = ((330, 420, 2.2, .00030), (150, 230, 2.0, .0011))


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


def heap(g, cx, cy, R, H, az, el, n, r, e=1.4):
    """一堆：中間高、往外矮；el＝拉長倍數。r＝主要圓團的半徑範圍"""
    a = g.random(n) * 2 * np.pi; q = np.sqrt(g.random(n)); u, v = q * np.cos(a) * R * el, q * np.sin(a) * R; c, s = np.cos(az), np.sin(az); rr = g.uniform(*r, n) * (1.15 - .45 * q)
    top = H * (1 - q ** e) * g.uniform(.62, 1.08, n) + .18 * H * (1 - q); return np.c_[cx + u * s + v * c, cy + u * c - v * s, np.maximum(top, 250) - rr, rr]


def cap(h, s, a, b):
    """比四周平均高出 a 公尺以上的部分慢慢壓住，最多再高 b 公尺：尖山頭和單獨的雲柱變圓頂"""
    m = nd.gaussian_filter(h, s, mode='wrap') + a; return np.where(h > m, m + b * (1 - np.exp(-np.maximum(h - m, 0) / b)), h).astype('f4')


def noise(g, km, a=2.2):
    k = np.hypot(np.fft.fftfreq(N)[:, None], np.fft.rfftfreq(N)[None]) * N; k0 = 64 / km; x = np.fft.irfft2(np.fft.rfft2(g.standard_normal((N, N)).astype('f4')) * np.exp(-(k / k0) ** 2) * np.maximum(k, 1) ** (-a / 2), s=(N, N)); return ((x - x.mean()) / x.std()).astype('f4')


def make(seed=3):
    g = np.random.default_rng(seed); L = 64000.; big = []; mid = []; D = np.radians(145)
    pts = []; g5 = np.random.default_rng(seed + 95)
    while len(pts) < 4:      # 主角：彼此離遠一點
        p = g.random(2) * L
        if all(np.hypot(*((p - q + L / 2) % L - L / 2)) > 21000 for q in pts): pts.append(p)
    HH = [2100, 1900, 1700, 1500]; g0 = np.random.default_rng(seed + 90)      # 大雲堆另用一組亂數，改它不會動到其他雲堆的位置
    for i, p in enumerate(pts):
        az = D + g0.normal(0, .35); H = [4300, 3600, 3000, 2500][i]; R = [3600, 3200, 2700, 2300][i]
        # 大雲堆：十幾朵一公里多的胖團前後錯落、一階一階往外變矮，每朵都是鼓的；沒有一整面的斜坡
        k = 20 - 3 * i; t = g0.normal(0, .8, k) * R; o = g0.normal(0, .42, k) * R; q = np.hypot(t / 1.7, o) / R; ca, sa = np.cos(az), np.sin(az); rr = (520 + 1050 * g0.random(k) ** 1.4) * (1.1 - .3 * np.minimum(q, 1)); top = HH[i] * np.exp(-1.1 * q ** 2) * g0.uniform(.6, 1.05, k) + 250
        big.append(np.c_[p[0] + t * sa + o * ca, p[1] + t * ca - o * sa, top - rr, rr])
    z0 = noise(g, 8.5, 1.8); q0 = np.quantile(z0, .42); zc = z0 > q0      # 哪些地帶有中等雲堆，其餘留給平滑低處
    for _ in range(40):      # 中等：一串 3～7 堆，帶頭的大、跟著的多半小；串數少，中間留空地
        p = g.random(2) * L
        while not zc[int(p[1] / C) % N, int(p[0] / C) % N]: p = g.random(2) * L
        az = D + g.normal(0, .55)
        for j in range(g.integers(3, 8)):
            R = 480 + 2500 * g.random() ** 2.6; R = 240 + 2400 * ((R - 480) / 2500) ** 1.5 if j else 800 + 2700 * ((R - 480) / 2500) ** .8; mid.append(heap(g, *p, R, 420 + .56 * R * g.uniform(.7, 1.3), az, 1.3, int(12 + R / 40), (110, 220 + .22 * R))); st = R * g.uniform(1.3, 2.2) + 500; az += g.normal(0, .35); p = p + st * np.array([np.sin(az), np.cos(az)])
    for _ in range(900):      # 小而矮的圓包：雲堆周圍留一半、平滑低處幾乎不留，高低才會慢慢過去
        p = g.random(2) * L
        if zc[int(p[1] / C) % N, int(p[0] / C) % N] or g.random() < .24: R = 220 + 1100 * g.random() ** 2.5; keep = g5.random() < (.55 if zc[int(p[1] / C) % N, int(p[0] / C) % N] else .12); q_ = heap(g, *p, R, 420 + .30 * R * g.uniform(.6, 1.4), D, 1.3, int(8 + R / 50), (150, 330)); keep and mid.append(q_)
    h = np.zeros((N, N), 'f4'); stamp(h, bud(g, np.vstack(mid))); stamp(h, bud(g0, np.vstack(big), 3, (22, 10, 7), .42))
    wx, wy = (900 * noise(g, 9, 3) + 230 * noise(g, 2.2, 3) + 75 * noise(g, .8, 2.4) for _ in range(2)); jj, ii = np.mgrid[0:N, 0:N].astype('f4'); h = nd.map_coordinates(h, [jj + wy / C, ii + wx / C], order=1, mode='wrap').astype('f4')      # 整堆的外框推歪，不要都是整齊的橢圓
    m = nd.gaussian_filter(h, 42, mode='wrap') + 420; e = np.maximum(h - m, 0); h = np.where(h > m, m + 300 * (1 - np.exp(-e / 300)), h).astype('f4')      # 比四周高太多的尖頂壓圓，不然遠看是一座座三角錐
    h0 = h
    w0 = lean(h, 2.3); d = np.argwhere(w0 - h > 90); d = d[g.random(len(d)) < .0015]; r = 220 + 600 * g.random(len(d)) ** 2.2; stamp(w0, bud(g, np.c_[(d[:, 1] + .5) * C, (d[:, 0] + .5) * C, w0[d[:, 0], d[:, 1]] - .45 * r, r], 2, (11, 7))); h = lean(w0, 2.6)      # 斜坡上再長一層小圓包
    # 第十一版：上面算出的直牆改掉。底形取「往外墊」和「往內削」的中間，抹圓、壓成圓頂，再長大小懸殊的團。前面的亂數照舊用掉，雲堆位置才不會跑
    g4 = np.random.default_rng(seed + 94); h = nd.gaussian_filter(np.maximum(FILL * lean(h0, SLOPE) - (1 - FILL) * lean(-h0, SLOPE), 0), 9, mode='wrap'); h = cap(h, 40, 60, BUMP)
    # 第十二版：外框扭彎，再切出一到兩公里寬的凹口，肩膀有高有低，不是一顆顆圓包【提案】
    ax, ay = (330 * noise(g5, 2.6, 2.) + 170 * noise(g5, 1.1, 1.6) for _ in range(2)); h = nd.map_coordinates(h, [jj + ay / C, ii + ax / C], order=1, mode='wrap').astype('f4')
    c1 = 1.25 * np.tanh(1.5 * np.abs(noise(g5, 2.4, .6))) - .8; c2 = 1.25 * np.tanh(1.5 * np.abs(noise(g5, 1.1, .5))) - .8; k = np.clip((h - 550) / 900, 0, 1); h = np.maximum(h + k * (430 * c1 + 200 * c2), 0)
    d = np.argwhere((np.abs(h - h0) > 90) & (h > 500)); d = d[g4.random(len(d)) < .0019]; r = 170 + 620 * g4.random(len(d)) ** 2.4; stamp(h, bud(g4, np.c_[(d[:, 1] + .5) * C, (d[:, 0] + .5) * C, h[d[:, 0], d[:, 1]] - .5 * r, r], 2, (11, 7)))
    a = noise(g, 7); b = noise(g, 1.6, 1.6); rg = noise(g, 2.4, 2.4); fl = 420 + 120 * a + 60 * b + 170 * np.maximum(rg, 0) * np.clip(.7 + .4 * noise(g, 12), 0, 1) + 130 / (1 + np.exp(-(z0 - q0) * 3.5)); fl = np.where(fl < 120, 120 * np.exp((fl - 120) / 90), fl) - 12      # 低處：平滑、慢慢起伏，最低的地方露出海
    # 低處：一片片軟軟的小雲塊，中間淺溝，順著風拉長一點；一塊有一塊沒有，不是一片平地【提案】
    g1 = np.random.default_rng(seed + 91); cel = lambda km: 1.25 * np.tanh(1.5 * np.abs(noise(g1, km, .4))) - .7; pa = np.clip(.65 + .5 * noise(g1, 6, 2.), 0, 1.2)
    fl = fl + pa * (95 * cel(1.7) + .6 * 95 * cel(.75) + .3 * 95 * cel(.36))
    so = 1 / (1 + np.exp(-(noise(g, 3.6, 2.) - .25) * 5)); so = so * (1 - .9 * np.clip((nd.gaussian_filter(h, 24, mode='wrap') - 500) / 700, 0, 1)); h = h + (nd.gaussian_filter(h, 17, mode='wrap') - 45 - h) * (.85 * so)      # 三成左右的地方已經在消散：小團糊掉、矮一點，清楚和朦朧交錯
    # 雲堆腳下：一圈慢慢變矮的雲（寬幾公里、斷斷續續），上面再散一群小圓包，越靠近越多越高。這樣是從低處長出來，不是石頭放在平地上
    k1, k2, k3 = (nd.gaussian_filter(h, q, mode='wrap') for q in (14, 42, 110)); br = np.clip(1 + .45 * noise(g, 3.2, 1.8), .25, 1.9); apr = (.12 * k1 + .30 * k2 + .30 * k3) * br; apr = 420 * np.tanh(apr / 420); fl = fl + apr
    pr = np.clip((k2 + k3) / 900 - .18, 0, 1) * np.clip(br - .6, 0, 1); d = np.argwhere(pr * .0009 > g.random((N, N))); n = 9; R = (170 + 620 * g.random(len(d)) ** 2.) * (.6 + .6 * pr[d[:, 0], d[:, 1]]); K = np.repeat(np.c_[d[:, ::-1] * C, R], n, 0)
    a = g.random(len(K)) * 2 * np.pi; q = np.sqrt(g.random(len(K))); r = K[:, 2] * g.uniform(.22, .52, len(K)); e = np.zeros((N, N), 'f4'); stamp(e, bud(g, np.c_[K[:, 0] + K[:, 2] * q * np.cos(a), K[:, 1] + K[:, 2] * q * np.sin(a) * .7, K[:, 2] * .55 * (1 - q * q) - .75 * r, r], 2, (9, 6))); fl = fl + nd.gaussian_filter(e, 2.2, mode='wrap')      # 疊在低處上面，不是從 0 高度站起來
    lob = sum(A * (1.25 * np.tanh(1.5 * np.abs(noise(g, k, .4))) - .85) for A, k in ((130, 1.4), (95, .65), (70, .33), (34, .18))); h = np.where(h > 60, np.maximum(h + lob * np.clip((h - 300) / 500, 0, 1) * (1 - .7 * so), 0), h)      # 溝是細的、團是鼓的，大小好幾級混在一起；圓球就看不出是圓球
    m = nd.gaussian_filter(h, 11, mode='wrap') + 110; e = np.maximum(h - m, 0); h = np.where(h > m, m + 90 * (1 - np.exp(-e / 90)), h).astype('f4')      # 尖頂磨圓
    # 花椰菜：高的雲堆表面再鼓出大小懸殊的團（半徑 130～700 m，大的少、小的多，一區密一區疏），團上再長小團。沒有這層，近看是光滑的饅頭【提案】
    g2 = np.random.default_rng(seed + 92); hs = nd.gaussian_filter(h, 7, mode='wrap'); pd = np.clip(.75 + .55 * noise(g2, 2.6, 2.), .12, 1.7) * np.clip((hs - 520) / 700, 0, 1)
    gy, gx = np.gradient(nd.gaussian_filter(h, 14, mode='wrap'), C); sl = np.hypot(gx, gy)      # 陡坡只長大團，不長小球：小球貼在直斜坡上像魚鱗
    for lo, sp, ex, de in DET:
        d = np.argwhere(pd * de * (1. if lo > 300 else np.clip(1.5 - 1.3 * sl, .08, 1)) > g2.random((N, N))); r = (lo + sp * g2.random(len(d)) ** ex) * np.clip(hs[d[:, 0], d[:, 1]] / 1600, .5, 1.15); z = nd.gaussian_filter(h, 4, mode='wrap')[d[:, 0], d[:, 1]] - g2.uniform(.35, .75, len(d)) * r; stamp(h, bud(g2, np.c_[(d[:, 1] + .5) * C, (d[:, 0] + .5) * C, z, r], 1, (9,), .42))
    h = cap(h, 26, 200, 170)      # 單獨一根的雲柱壓低
    # 圓球面上再刻細溝，近看才不是光滑的黏土
    g3 = np.random.default_rng(seed + 93); cr = sum(A * (1.25 * np.tanh(1.5 * np.abs(noise(g3, k, .4))) - .85) for A, k in ((75, .55), (48, .27), (28, .14))); h = np.where(h > 60, h + CREASE * cr * np.clip((h - 450) / 500, 0, 1) * np.clip(.75 + .45 * noise(g3, 3, 2.), .25, 1.3), h)
    f1 = noise(g, 1.0, 1.4); f2 = noise(g, .35, 1.0); h = np.where(h > 60, h + 26 * f1 + 13 * f2, h); fl = fl + 28 * f1; h = np.where(h > 4300, 4300 + 500 * np.tanh((h - 4300) / 500), h)      # 不規則的小起伏：圓球才不會一顆顆像鱗片
    w = 70 + 130 * np.exp(-((np.minimum(h, fl) - 500) / 650.) ** 2); m = np.maximum(h, fl); o = m + w * np.log(np.exp((h - m) / w) + np.exp((fl - m) / w)); o = nd.gaussian_filter(np.clip(o - w * .15, 0, None), 1.3, mode='wrap'); return o.astype('f4'), h, fl


def enc(T):
    t = np.linspace(0, 1, 20001); u = t ** .85 + .12 * (1 - np.exp(-25 * t)) * np.exp(-8 * t); u = np.maximum.accumulate(u); return np.interp(T / TH, u, t).astype('f4')


if __name__ == '__main__':
    T, h, fl = make(int(sys.argv[2]) if len(sys.argv) > 2 else 3); A = enc(T); np.save(sys.argv[1], np.round(np.clip(A, 0, 1) * 65535).astype(np.uint16)); print('最高 %.0f 中位 %.0f 有雲 %.1f%% 高過 800 m %.1f%% 高過 2000 m %.1f%%' % (T.max(), np.median(T), (T > 5).mean() * 100, (T > 800).mean() * 100, (T > 2000).mean() * 100))
