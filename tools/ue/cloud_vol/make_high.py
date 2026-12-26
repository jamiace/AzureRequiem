# -*- coding: utf-8 -*-
"""上層雲的分布圖 T_AzrVolHi（AzrCloudVolHigh.ush 讀）：4096×4096、四邊可接續，8 位元四通道。
R＝高空一整片的薄雲（有大塊濃淡、邊緣往一邊拉開）；G＝另一個走向、更細的卷雲絲；B＝中層雲多厚；A＝很慢的高低起伏（各層的高度用）。
用法：python3 make_high.py <輸出資料夾> [種子]。約一分鐘。數值全部【提案】。
作法：大塊濃淡 × 不成排的細雜訊，再用慢慢變化的風扭彎。不用拖尾畫法（會變成梳過的平行絲）。"""
import os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, zoom
N = 4096; OUT = sys.argv[1]; SEED = int(sys.argv[2]) if len(sys.argv) > 2 else 7; rng = np.random.default_rng(SEED)
fy = np.fft.fftfreq(N)[:, None].astype("f4") * N; fx = np.fft.rfftfreq(N)[None].astype("f4") * N      # 一圈幾個波
W = None


def noise(lo, hi, slope, aspect=1., ang=0.):
    """一圈 lo～hi 個波的雜訊（平均 0、標準差 1）。aspect＝沿 ang 方向（度，0＝U 軸）拉長幾倍"""
    a = np.radians(ang); u = fx * np.cos(a) + fy * np.sin(a); v = -fx * np.sin(a) + fy * np.cos(a); k = np.sqrt((u * aspect) ** 2 + v ** 2) + 1e-6
    amp = k ** -slope * (1 / (1 + (lo / k) ** 6)) * np.exp(-(k / hi) ** 2); amp[0, 0] = 0
    f = np.fft.rfft2(rng.standard_normal((N, N), dtype="f4")) * amp; o = np.fft.irfft2(f, s=(N, N)).astype("f4"); return (o - o.mean()) / o.std()


def bend(a, amp, lo=1.5, hi=7, sl=1.6, small=.0):
    """用沒有源頭的風把圖扭彎，amp＝最多移幾格（標準差）"""
    p = noise(lo, hi, sl); gy, gx = [(np.roll(p, -1, i) - np.roll(p, 1, i)) for i in (0, 1)]; s = np.sqrt((gx ** 2 + gy ** 2).mean()); dy, dx = -gx / s * amp, gy / s * amp
    if small: q = noise(20, 120, 1.5); hy, hx = [(np.roll(q, -1, i) - np.roll(q, 1, i)) for i in (0, 1)]; s = np.sqrt((hx ** 2 + hy ** 2).mean()); dy -= hx / s * small; dx += hy / s * small
    y, x = np.mgrid[0:N, 0:N].astype("f4"); return map_coordinates(a, [y + dy, x + dx], order=1, mode="grid-wrap", output="f4")


sm = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((x - a) / (b - a), 0, 1))
# 高空薄雲：大片（一圈約 4 塊）決定哪裡有；楔形的中等濃淡把邊緣往一邊拉開；細的越小越不拉長，不然會變成一條條平行線
big = noise(2, 10, 1.7, 1.8, 8); band = noise(7, 60, 1.9, 3.6, 0); mid = noise(30, 220, 1.8, 2.2, 14); wisp = noise(90, 1100, 1.6, 1.6, -20); on = noise(4, 16, 1.6)
c = sm(-.35, 2.2, big + .60 * band + .22 * mid + .09 * wisp); R = c * np.exp(.30 * band * sm(-1, 1.5, on) + .22 * mid + .12 * wisp - .1) * .95; R = bend(R, 60, small=2.5)
# 卷雲絲：成群，一群一群之間空著；每一群裡濃的一頭往另一頭散掉
grp = noise(3, 14, 1.5, 1.8, -10); st = noise(18, 170, 1.8, 4.5, 0); fi = noise(100, 1000, 1.6, 2.6, -8)
G = sm(.1, 3.0, 1.15 * grp + .62 * st + .16 * fi) * np.exp(.35 * st * sm(-1, 1, on) + .18 * fi - .1); G = bend(G, 34, 2, 7, small=3)
# 中層雲：成片的雲胞；片中間連在一起，邊緣散成一小朵一小朵，疏密和大小都不一樣
mask = noise(2.5, 22, 1.7, 2.2, 0); size = noise(2, 8, 1.5); ca = noise(26, 260, 2.0, 1.35, 75); cb = noise(55, 520, 2.0, 1.25, 60); t = sm(-1, 1, size); cell = ca * (1 - t) + cb * t; cell /= cell.std()
B = np.clip((mask * .95 + .50 * cell * sm(-.4, .7, mask) - .76) / 2.2, 0, 1)      # 離大片很遠的地方不留孤零零的小球
B = bend(B, 45)
A = noise(1.5, 10, 1.8) * .17 + .5
o = np.stack([R, G, B, A], -1); print("平均", o.mean((0, 1)).round(3), "有雲（>.08）", (o > .08).mean((0, 1)).round(3))
os.makedirs(OUT, exist_ok=True); o = (np.clip(o, 0, 1) * 255 + rng.random((N, N, 1), dtype="f4")).astype("u1"); o.tofile(OUT + "/Hi.u8"); Image.fromarray(o, "RGBA").save(OUT + "/T_AzrVolHi.png")
