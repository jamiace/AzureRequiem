# -*- coding: utf-8 -*-
"""上層雲的分布圖 T_AzrVolHi（AzrCloudVolHigh.ush 讀）：4096×4096、四邊可接續，8 位元四通道。
R＝高空一整片的薄雲（一圈一兩大片，其他地方乾淨）；G＝另一個走向、少數幾道卷雲絲；B＝中層雲多厚；A＝很慢的高低起伏（各層的高度用）。
用法：python3 make_high.py <輸出資料夾> [種子]。約一分鐘。數值全部【提案】。
作法：大塊濃淡 × 三種粗細的絲，再整張一起用慢慢變化的風扭彎。不用拖尾畫法（會變成梳過的平行絲）。"""
import os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
N = 4096; OUT = sys.argv[1]; SEED = int(sys.argv[2]) if len(sys.argv) > 2 else 7; rng = np.random.default_rng(SEED)
fy = np.fft.fftfreq(N)[:, None].astype("f4") * N; fx = np.fft.rfftfreq(N)[None].astype("f4") * N      # 一圈幾個波


def noise(lo, hi, slope, aspect=1., ang=0.):
    """一圈 lo～hi 個波的雜訊（平均 0、標準差 1）。aspect＝沿 ang 方向（度，0＝U 軸）拉長幾倍"""
    a = np.radians(ang); u = fx * np.cos(a) + fy * np.sin(a); v = -fx * np.sin(a) + fy * np.cos(a); k = np.sqrt((u * aspect) ** 2 + v ** 2) + 1e-6
    amp = k ** -slope * (1 / (1 + (lo / k) ** 6)) * np.exp(-(k / hi) ** 2); amp[0, 0] = 0
    f = np.fft.rfft2(rng.standard_normal((N, N), dtype="f4")) * amp; o = np.fft.irfft2(f, s=(N, N)).astype("f4"); return (o - o.mean()) / o.std()


sm = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((x - a) / (b - a), 0, 1))
# 導演、兩位評審看過第一版（12-26）：短絲橫切雲帶像刷痕、沒有一整片薄雲、中層像一排低積雲。所以：
#   絲和雲帶用同一個方向（U 軸）產生，最後一起扭彎，絲才會順著雲帶走；粗細三種，各自只在一部分地方出現，留平滑的薄紗
#   薄雲只蓋一部分天空（一圈一兩大片），其他地方乾淨
FLOW = [noise(1.5, 4.5, 1.8) for _ in range(2)]


def flow(a, k, amp, tilt=0.):
    """整張圖一起扭彎，絲和雲帶不會分家；FLOW 變化很慢，不會捲成指紋"""
    p = FLOW[k]; gy, gx = [(np.roll(p, -1, i) - np.roll(p, 1, i)) for i in (0, 1)]; s = np.sqrt((gx ** 2 + gy ** 2).mean()); y, x = np.mgrid[0:N, 0:N].astype("f4"); return map_coordinates(a, [y - gx / s * amp, x + gy / s * amp], order=1, mode="grid-wrap", output="f4")


def strands():
    """順著 U 軸的絲：粗、中、細三種，各有各的出沒範圍。回傳大約 -1～1"""
    a = noise(8, 40, 1.9, 5) * sm(-.9, 1.2, noise(3, 12, 1.6, 2)); b = noise(30, 160, 1.8, 6) * sm(-.3, 1.6, noise(5, 22, 1.6, 2.5)); c = noise(120, 900, 1.7, 5) * sm(0., 1.8, noise(8, 40, 1.6, 2.5)); return a * .55 + b * .42 + c * .30


big = noise(1, 5, 2.1, 1.5); edge = noise(4, 26, 1.8, 3.2); st = strands()
c = sm(-.25, 1.5, big + .30 * edge + .22 * st); R = c * (.62 + .30 * sm(-1.5, 1.8, noise(3, 14, 1.8, 2)) + .34 * st * sm(.05, .5, c)); R = flow(np.clip(R, 0, 1), 0, 95)
# 卷雲絲：只有少數幾道，一頭濃、往另一頭散成細絲；之間空著
grp = noise(3, 9, 1.9, 3.2); st = strands(); c = sm(1.0, 2.9, grp + .42 * st + .25 * noise(10, 60, 1.8, 3)); G = flow(np.clip(c * (.70 + .55 * st), 0, 1), 1, 110)
# 中層雲（高積雲）：很多小塊薄雲排成片，縫裡透藍；片的中間塊大、連得緊、厚，往邊緣塊變小變薄、散開。一塊約 500～1,200 m
mask = noise(1.2, 6, 1.9, 1.5) + .34 * noise(8, 34, 1.7, 1.6); t = sm(.2, 2.0, mask); sz = noise(4, 18, 1.5); fluff = noise(110, 1000, 1.5)
cell = noise(28, 90, 1.6, 1.3, 70) * sm(-.8, 1.2, sz) + noise(70, 240, 1.6, 1.25, 55) * sm(-1.2, .8, -sz) + .55 * noise(16, 50, 1.6, 1.5, 20); cell /= cell.std()      # 大塊小塊混在一起，不然像鵝卵石
B = sm(-.1, 1.9, mask) * np.clip((cell + .55 * t + .42 * fluff + .15) / 2.9, 0, 1) ** .9 * (.6 + .4 * sm(-1.5, 1.5, noise(6, 26, 1.7))) * 1.25; B = flow(np.clip(B, 0, 1), 0, 45)
A = noise(1.5, 10, 1.8) * .17 + .5
dith = rng.random((N, N, 1), dtype="f4")      # 先抽，後面多用幾次亂數也不會動到中層雲
# 長絲不能筆直又一路不斷：從下面抬頭看，平行的直線會排成一整片放射狀直紋（12-27）。主要靠打斷：和糊開約 1 km 的自己混一半，再用幾公里大、不分方向的濃淡切成一段一段。
#   只微微推彎（10 格約 330 m）；推到 34 格會變成大理石紋。中層雲（B）不動。
#   導演 12-26 22:41 在東南西北那張圈過「很好」，平視、斜看看得到的整圈天空都保留原樣（keep），照世界位置分，不看鏡頭角度，雲還是固定的。
#   只保留圈到的那幾塊不行：圈外的長絲被切碎，交界看得出一條直邊（7f70020 沒過的原因）


def keep(L, c, s, off):
    """1＝保留原樣、0＝換新的。平視、斜看看得到的一整圈天空全部原樣，只有這一帶頭頂上那一塊換新；交接寬 9～14 km、邊界不規則，不然看得出一條邊。
    圈選圖（recheck/make_shots.py 的 ok4_*，鏡頭高 1,505 m、垂直視角 45 度）的上緣看到約 24 km 外；日落09 機位朝 281 度抬頭 14 度，上緣看到約 15 km 外，所以那一側收得近一點"""
    n = N // 8; y, x = np.mgrid[0:n, 0:n] / n; u0, v0 = (5298. * c - 4064. * s) / L + off[0], (-4064. * c - 5298. * s) / L + off[1]
    u, v = [((q - q0 + .5) % 1 - .5) * L for q, q0 in ((x, u0), (y, v0))]; e, nn = u * c - v * s, u * s + v * c; r = np.hypot(e, nn); az = np.degrees(np.arctan2(e, nn))
    west = np.exp(-(((az - 275 + 180) % 360 - 180) / 60) ** 2); r = r + 1300 * WOB[::8, ::8]; k = sm(10000., 24000 - 5000 * west, r)
    return gaussian_filter(np.kron(k, np.ones((8, 8))).astype("f4"), 8, mode="wrap")


FLOW += [noise(9, 34, 1.7), noise(7, 26, 1.7)]; R0, G0 = R, G; R, G = flow(R, 2, 10), flow(G, 3, 10)
br = .8 * noise(12, 60, 1.5) + .6 * noise(60, 400, 1.6); soft = gaussian_filter(R, 30, mode="wrap"); R = (.45 * R + .55 * soft) * (1 - .34 * sm(-.9, 1.6, br) * sm(.02, .35, R)) * 1.12
G = G * (1 - .35 * sm(-.6, 1.5, np.roll(br, 1500, 0)))
# 抬頭看不能整片蓋滿像陰天（12-27）：大片薄雲還在，但聚成幾公里大的團，團和團之間薄到透出藍天，團的中間比原本厚、邊緣慢慢變淡。樣子照導演給的照片 69（絲狀高雲）
cl = noise(18, 110, 1.6, 1.5, 20) + .60 * noise(50, 170, 1.4) + .42 * noise(150, 480, 1.3); cl = flow(cl / cl.std(), 2, 10); R = R * (.03 + 2.1 * np.clip((cl + .50) / 3.0, 0, 1) ** 1.35); R = 1 - np.exp(-R * 1.1)
WOB = np.clip(noise(8, 50, 1.6), -2, 2); KR, KG = keep(136000., .9659, .2588, (.32, .71)), keep(88000., .5, .866, (.61, .22)); print("保留原樣", KR.mean().round(3), KG.mean().round(3))
R, G = R + (R0 - R) * KR, G + (G0 - G) * KG
o = np.stack([R, G, B, A], -1); print("平均", o.mean((0, 1)).round(3), "有雲（>.08）", (o > .08).mean((0, 1)).round(3))
os.makedirs(OUT, exist_ok=True); o = (np.clip(o, 0, 1) * 255 + dith).astype("u1"); o[..., :2] *= not os.environ.get("AZR_NO_THIN")      # AZR_NO_THIN=1：不要高空薄雲和卷雲絲，只留中層雲（疏雲用：導演認可的三張都沒有卷雲，天才是深藍的）
o.tofile(OUT + "/Hi.u8"); Image.fromarray(o, "RGBA").save(OUT + "/T_AzrVolHi.png")
