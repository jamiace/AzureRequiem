"""雷雨雲塔專用的分布圖（T_AzrKitThunder.png，2048 格＝64 km，16 位元；R＝雲塔高度、G＝遮蔽），開關 CloudRealKitUJoin 大於 0 才讀。雲海那張圖（T_AzrSkyKitBU.png）不動。
和雲海不同的地方：先鋪一層很寬、慢慢升高的底（坡度約 1:1 以下），再在坡面上長大小懸殊的圓團，越往外越小越矮，最後沒進底下的灰雲層，所以沒有直牆，也沒有一條切齊的腳線。
用法：python thunder_map.py <輸出資料夾> [種子]（約 1 分鐘；雲塔編排、坡度、團的大小都是【提案】）"""
import os, struct, sys, zlib
import numpy as np
from scipy import ndimage as nd
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../cumulus_field/top_map"))
from heaps import C, N, TH, bud, enc, lean, noise, stamp      # noqa: E402
from skyvis import vis      # noqa: E402
L, LO = N * C, .1      # LO＝1 − 雷雨的雲量 0.9：圖上的值比它高多少才是雲


def mound(E, x, y, H, a, el=1., az=0., p=3.):
    """一座底很寬的丘：頂圓、腰最陡（約 0.65 H／a）、裙襬拖得很長。E 存 p 次方和，疊在一起時接縫是圓的"""
    R = int(min(4.5 * a * el, L * .45) / C); i0, j0 = int(x / C), int(y / C); d = np.arange(-R, R + 1); X, Y = np.meshgrid(d * C, d * C); c, s = np.cos(az), np.sin(az)
    r2 = ((X * s + Y * c) / el) ** 2 + (X * c - Y * s) ** 2; h = H * np.maximum(1 / (1 + r2 / a ** 2) - 1 / (1 + 4.5 ** 2), 0); E[np.ix_((j0 + d) % N, (i0 + d) % N)] += (h ** p).astype("f4")


def make(seed=17):
    g = np.random.default_rng(seed); E = np.zeros((N, N), "f4"); D = np.radians(145); pts = [np.array([.486, .560]) * L]      # 第一群放在原本那座大牆的位置
    while len(pts) < 4:
        p = g.random(2) * L
        if all(np.hypot(*((p - q + L / 2) % L - L / 2)) > 23000 for q in pts): pts.append(p)
    for i, p in enumerate(pts):      # 四群主塔：先一片寬而矮的底，上面好幾座高低不同的塔排成歪歪的一串，最高的不在正中間
        H = [4000, 3500, 3100, 2700][i]; az = D + g.normal(0, .4); mound(E, *p, .42 * H, .75 * H, 1.9, az); n = 13
        for k in range(n):
            u = g.normal(0, 1.05) * H; w = g.normal(0, .55) * H; hk = [1., .82, .70, .62][k] if k < 4 else g.uniform(.28, .62); h = H * hk * np.exp(-.10 * np.hypot(u, w) / H); mound(E, p[0] + u * np.sin(az) + w * np.cos(az), p[1] + u * np.cos(az) - w * np.sin(az), h, h * g.uniform(.34, .5), g.uniform(1, 1.35), g.random() * np.pi)
    z = noise(g, 9, 1.8)
    def spots(n, lo):
        o = []
        while len(o) < n:
            p = g.random(2) * L
            if z[int(p[1] / C) % N, int(p[0] / C) % N] > lo or g.random() < .15: o.append(p)
        return o
    for p in spots(70, .1): H = 800 + 1500 * g.random() ** 2; mound(E, *p, H, H * g.uniform(.5, .8), g.uniform(1, 1.6), D + g.normal(0, .5))
    near = nd.gaussian_filter(E ** (1 / 3.), 110, mode="wrap"); near /= near.max(); k = 0      # 塔群四周散著小雲堆，越靠近越密越高，腳邊的外框才不會是一條線
    while k < 420:
        p = g.random(2) * L; a = near[int(p[1] / C) % N, int(p[0] / C) % N]
        if a > .12 and g.random() < a ** 1.3: H = 420 + 900 * a * g.random() ** 1.3; mound(E, *p, H, H * g.uniform(.45, .8), g.uniform(1, 1.7), g.random() * np.pi); k += 1
    for p in spots(650, -.3): H = 350 + 650 * g.random() ** 2; mound(E, *p, H, H * g.uniform(.6, 1.), g.uniform(1, 1.6), D + g.normal(0, .6))
    E = E ** (1 / 3.); jj, ii = np.mgrid[0:N, 0:N].astype("f4"); wx, wy = (900 * noise(g, 7, 3) + 520 * noise(g, 2.6, 2.6) + 150 * noise(g, 1., 2.) for _ in range(2))
    E = nd.map_coordinates(E, [jj + wy / C, ii + wx / C], order=1, mode="wrap") * (1 + .22 * noise(g, 2.8, 2.))      # 推歪，坡面有肩有凹
    h = E.copy()
    # 坡面上的圓團：先大後小，半徑跟著那裡的高度走，腳邊只有小的
    for r0, r1, cov, sink, lv in ((.22, .40, .60, .6, 2), (.10, .22, .50, .55, 2), (.05, .10, .22, .5, 1)):
        n = int(2.6e5 * (.15 / r1) ** .5); q = g.random((n, 2)) * L; e = E[(q[:, 1] / C).astype(int) % N, (q[:, 0] / C).astype(int) % N]; r = np.minimum((r0 + (r1 - r0) * g.random(n) ** 2) * (e + 250), 950); ok = (e > 380) & (r > 70) & (g.random(n) < cov * L * L / n / (np.pi * r * r)); q, r = q[ok], r[ok]
        b = nd.map_coordinates(nd.gaussian_filter(h, 5, mode="wrap"), [q[:, 1] / C, q[:, 0] / C], order=1, mode="grid-wrap"); stamp(h, bud(g, np.c_[q, b - sink * r, r], lv, (10, 7), .42).astype("f8"))
    h = lean(h.astype("f4"), 2.6); h = nd.gaussian_filter(h, 2.2, mode="wrap")
    cr = sum(A * (1.25 * np.tanh(1.5 * np.abs(noise(g, k, .4))) - .8) for A, k in ((60, .9), (32, .42))); h = np.maximum(h + cr * np.clip((h - 500) / 600, 0, 1), 0)      # 團和團之間的細溝
    h = np.where(h > 3600, 3600 + 1500 * np.tanh((h - 3600) / 1500), h); return h.astype("f4"), E


def png(path, a):
    """16 位元 RGBA（B、A 填滿，Unreal 匯入時 A 不能是 0）"""
    n = len(a); o = np.full((n, n, 4), 65535, ">u2"); o[..., :2] = a; raw = np.zeros((n, n * 8 + 1), np.uint8); raw[:, 1:] = o.view(np.uint8).reshape(n, -1); c = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    open(path, "wb").write(b"\x89PNG\r\n\x1a\n" + c(b"IHDR", struct.pack(">IIBBBBB", n, n, 16, 6, 0, 0, 0)) + c(b"IDAT", zlib.compress(raw.tobytes(), 6)) + c(b"IEND", b""))


if __name__ == "__main__":
    h, E = make(int(sys.argv[2]) if len(sys.argv) > 2 else 17); t = np.arange(12) * np.pi / 6 + .2; v = vis(h, np.stack([np.cos(t), np.sin(t)], 1), np.array([2., 4., 7., 12., 20., 34., 58., 100.])); half = lambda x: x.reshape(N // 2, 2, N // 2, 2).mean((1, 3))
    a = np.stack([np.clip(half(enc(h) + LO), 0, 1), np.clip(half(v), .03, 1)], -1); a = np.round(a * 65535).astype("u2"); os.makedirs(sys.argv[1], exist_ok=True); png(sys.argv[1] + "/T_AzrKitThunder.png", a); np.save(sys.argv[1] + "/T_AzrKitThunder.npy", a)
    gy, gx = np.gradient(nd.gaussian_filter(h, 10, mode="wrap"), C); s = np.hypot(gx, gy)[h > 900]; print("最高 %.0f m，高過 620 m 佔 %.0f%%，高過 2,000 m 佔 %.1f%%，坡度中位 %.2f、九成在 %.2f 以下" % (h.max(), (h > 620).mean() * 100, (h > 2000).mean() * 100, np.median(s), np.quantile(s, .9)))
