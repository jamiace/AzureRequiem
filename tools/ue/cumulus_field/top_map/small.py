"""小積雲分布圖（第二張圖的 B）：一朵朵分開的晴天積雲，圓球上長小圓球三級。
小的多、大的少，成群成串、中間留空；每朵的高點偏一邊，旁邊帶幾個矮的。
用法：python small.py <輸出.npy> [種子]。4096 格＝26 km（UKm 26），值＝厚度經 AzrKit_UH 反算（UThickM 2000、UCov 1 時就是公尺數）"""
import sys
import numpy as np
from scipy import ndimage as nd
import heaps as HP
N, L, TH = 4096, 26000., 2000.
HP.C = L / N; HP.TH = TH
C = HP.C


def cloud(g, x, y, R, az):
    """一朵：裡面有 2～4 座高矮不同的小塔，其餘是矮的底；外圍一圈矮的小團"""
    P = []; s, c = np.sin(az), np.cos(az); n = int(7 + min(R / 45, 22)); pk = [(g.normal(0, .45) * R, g.normal(0, .2) * R, g.uniform(.6, 1.0), R * g.uniform(.28, .5)) for _ in range(int(g.integers(2, 5)))]; H = R * g.uniform(.65, 1.15)      # pk：這朵有幾座小塔（位置、高度、寬度）
    for _ in range(n):
        t = g.random() * 2 * np.pi; q = np.sqrt(g.random()); u, v = np.cos(t) * q * R * 1.15, np.sin(t) * q * R * .7
        f = max(max(k[2] * np.exp(-((u - k[0]) ** 2 + (v - k[1]) ** 2) / (2 * k[3] ** 2)) for k in pk), .22 * (1 - q) + .10); f *= g.uniform(.75, 1.1); r = R * g.uniform(.2, .4) * (.7 + .5 * min(f, 1))
        for z in np.arange(r * .2, max(H * f - r, r * .25), r * .8): P.append((x + u * s + v * c + g.normal(0, .25 * r), y + u * c - v * s + g.normal(0, .25 * r), z, r * (1.12 - .3 * z / H)))
    m = int(5 + R / 60)
    for _ in range(m):
        a = g.random() * 2 * np.pi; q = g.uniform(.6, 1.15); u, v = np.cos(a) * R * 1.35 * q, np.sin(a) * R * .75 * q; r = R * g.uniform(.10, .24); P.append((x + u * s + v * c, y + u * c - v * s, r * g.uniform(-.2, .5), r))
    return np.array(P)


def scrap(g, x, y, r0, az):
    """撕碎的小片：3～8 顆矮的團排成一小條。厚度不到約 200 m 會被著色器的雜訊吃光，所以不能再小"""
    n = int(g.integers(3, 9)); u = g.normal(0, 1.5, n) * r0; v = g.normal(0, .6, n) * r0; r = r0 * g.uniform(.6, 1.15, n)
    return np.c_[x + u * np.sin(az) + v * np.cos(az), y + u * np.cos(az) - v * np.sin(az), r * g.uniform(.5, 1.5, n), r]


def make(seed=5):
    g = np.random.default_rng(seed); D = np.radians(150); P, GR = [], []
    for _ in range(44):      # 一群：一串 2～7 朵，中間大兩頭小
        p = g.random(2) * L; az = D + g.normal(0, .45); n = int(g.integers(2, 8)); R0 = 300 + 1000 * g.random() ** 1.8; q0 = p
        for j in range(n):
            R = R0 * g.uniform(.35, 1.1) * (1 - .5 * abs(2 * j / max(n - 1, 1) - 1)); P.append(cloud(g, *p, R, az + g.normal(0, .3))); st = R0 * g.uniform(.8, 1.9) + 60; p = p + st * np.array([np.sin(az), np.cos(az)]) + g.normal(0, .5 * R0, 2)
        GR.append((*((q0 + p) / 2), R0, az))
    for _ in range(170): P.append(cloud(g, *(g.random(2) * L), 90 + 220 * g.random() ** 2, g.random() * 6.28))
    F = []
    for x, y, R0, az in GR:      # 每群旁邊散著撕碎的小片：越靠近群越多，順著群的走向拉長
        for _ in range(int(g.integers(5, 16))):
            u, v = g.normal(0, 2.6) * R0, g.normal(0, 1.5) * R0; F.append(scrap(g, x + u * np.sin(az) + v * np.cos(az), y + u * np.cos(az) - v * np.sin(az), 70 + 110 * g.random() ** 1.6, az + g.normal(0, .35)))
    P = np.vstack(P + F).astype(float); Q = P; out = [P]
    for n, f in ((15, .42), (10, .42)):
        K = np.repeat(Q, n, 0); u = 1 - g.random(len(K)) * 1.1; a = g.random(len(K)) * 2 * np.pi; s = np.sqrt(np.maximum(1 - u * u, 0)); r = K[:, 3] * f * g.uniform(.6, 1.25, len(K)); d = K[:, 3] - .3 * r
        Q = np.c_[K[:, 0] + d * s * np.cos(a), K[:, 1] + d * s * np.sin(a), K[:, 2] + d * u, r]; Q = Q[Q[:, 3] > 16]; out.append(Q)
    h = np.zeros((N, N), 'f4'); P = np.vstack(out); P = P[P[:, 2] + P[:, 3] > 0]; HP.stamp(h, P)
    h = HP.lean(h, 2.4); return nd.gaussian_filter(h, 1.2, mode='wrap')


if __name__ == '__main__':
    T = make(int(sys.argv[2]) if len(sys.argv) > 2 else 5); u = HP.enc(T); np.save(sys.argv[1], np.round(np.clip(u, 0, 1) * 65535).astype(np.uint16)); print('最高 %.0f 有雲 %.1f%% 高過 400 m %.1f%%' % (T.max(), (T > 20).mean() * 100, (T > 400).mean() * 100))
