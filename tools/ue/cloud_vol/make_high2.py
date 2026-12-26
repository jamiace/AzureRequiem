# -*- coding: utf-8 -*-
"""中層雲的另外兩種分布 T_AzrVolHi2（AzrCloudVolHigh.ush 的 Kind 2、3 讀）：4096×4096、四邊可接續，8 位元四通道。
R＝滿天的主要一層多厚（照基準_日落09：佔天空七成以上，大片連著、縫的邊破碎、大塊旁邊有小塊）
G＝它上面另一層（碎一點、走向不同，從主層的縫看得到）
B＝兩側少量（照基準_日落08：幾群長條，中間留乾淨）
A＝很慢的高低起伏
用法：python3 make_high2.py <輸出資料夾> [種子]。約一分鐘。數值全部【提案】，依據寫在 README。"""
import os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
N = int(os.environ.get("AZR_HI_N", 4096)); OUT = sys.argv[1]; SEED = int(sys.argv[2]) if len(sys.argv) > 2 else 21; rng = np.random.default_rng(SEED)
fy = np.fft.fftfreq(N)[:, None].astype("f4") * N; fx = np.fft.rfftfreq(N)[None].astype("f4") * N      # 一圈幾個波


def noise(lo, hi, slope, aspect=1., ang=0.):
    """一圈 lo～hi 個波的雜訊（平均 0、標準差 1）。aspect＝沿 ang 方向（度，0＝U 軸）拉長幾倍"""
    a = np.radians(ang); u = fx * np.cos(a) + fy * np.sin(a); v = -fx * np.sin(a) + fy * np.cos(a); k = np.sqrt((u * aspect) ** 2 + v ** 2) + 1e-6
    amp = k ** -slope * (1 / (1 + (lo / k) ** 6)) * np.exp(-(k / hi) ** 2); amp[0, 0] = 0
    f = np.fft.rfft2(rng.standard_normal((N, N), dtype="f4")) * amp; o = np.fft.irfft2(f, s=(N, N)).astype("f4"); return (o - o.mean()) / o.std()


sm = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((x - a) / (b - a), 0, 1))
FLOW = noise(2, 7, 1.8)


def flow(a, amp):      # 整張一起慢慢扭彎，走向才不會像梳過
    gy, gx = [(np.roll(FLOW, -1, i) - np.roll(FLOW, 1, i)) for i in (0, 1)]; s = np.sqrt((gx ** 2 + gy ** 2).mean()); y, x = np.mgrid[0:N, 0:N].astype("f4")
    return map_coordinates(a, [y - gx / s * amp * N / 4096, x + gy / s * amp * N / 4096], order=1, mode="grid-wrap")


def deck(cover, big, tear, aspect, core):
    """一層雲多厚（0～1）：cover＝蓋住天空幾成。大塊決定哪裡有雲，邊緣用越來越細的雜訊撕開。
    日落09 的橘紫交錯＝薄的地方透光發橘、厚的地方發紫，所以同一片裡要有大塊的薄和大塊的厚（core＝幾公里大的厚塊佔多少），不能一樣厚"""
    m = noise(*big, 1.9, aspect); e = noise(14, 60, 1.8, aspect * .8) * .55 + noise(50, 1200, 1.55, 2.6) * tear; f = m + e; f = f / f.std(); q = np.quantile(f[::4, ::4], 1 - cover); d = f - q
    body = 1 - np.exp(-np.maximum(d, 0) / .40); t = noise(7, 34, 1.9, 1.5) + .38 * noise(40, 260, 1.8, 1.8); t /= t.std(); k = np.quantile(t[::4, ::4], 1 - core)
    return body * (.26 + .13 * np.clip(noise(24, 160, 1.6, 1.8), -1.8, 2) + .64 * sm(-.55, .95, t - k))


def groups(cover):
    """幾群長條：群（13～30 km，佔 cover）決定哪裡有雲，群裡面碎成一片片扁長的塊（2～6 km），外圍零星小塊；群和群之間全空"""
    g = noise(3, 7, 2.2, 1.6); g = g - np.quantile(g[::4, ::4], 1 - cover); p = noise(16, 48, 1.6, 2.2) + .65 * noise(50, 220, 1.6, 2.0) + .50 * noise(220, 1200, 1.4, 1.8); p /= p.std()
    d = p - 1.0 + 1.9 * sm(-.35, .75, g) - 1.6 * sm(.35, -.6, g); b = 1 - np.exp(-np.maximum(d, 0) / .75); return b * (.42 + .58 * sm(-.6, 1., noise(20, 70, 1.8, 1.6))) * sm(-.55, -.2, g)


def clean(a, r=11, lo=.10, hi=.42):
    """清掉零星小點：一格 22 m，周圍 r 格（約 240 m）裡大多沒有雲的地方收掉。不清的話，雲邊和縫裡是一排小圓珠"""
    return a * sm(lo, hi, gaussian_filter(sm(0, .10, a), r, mode="wrap"))


R = flow(deck(.66, (4, 15), .34, 1.7, .48), 70); G = flow(deck(.45, (4, 16), .30, 2.2, .40), 60)
R, G = clean(R), clean(G)
A = noise(1.5, 9, 1.8) * .17 + .5
B = clean(flow(groups(.24), 50))
o = np.stack([R, G, B, A], -1); print("平均", o.mean((0, 1)).round(3), "有雲（>.08）", (o > .08).mean((0, 1)).round(3))
os.makedirs(OUT, exist_ok=True); o = (np.clip(o, 0, 1) * 255 + rng.random((N, N, 1), dtype="f4")).astype("u1"); o.tofile(OUT + "/Hi2.u8"); Image.fromarray(o, "RGBA").save(OUT + "/T_AzrVolHi2.png")
