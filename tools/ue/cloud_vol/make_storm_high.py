# -*- coding: utf-8 -*-
"""第二關陰雨的上層雲 T_AzrVolHi：25,000 ft 那層薄雲蓋滿整片天（導演 12-18 18:46：「雲頂薄雲，改到 25000ft」），沒有卷雲（網頁版陰雨 alto 0；看不到）。
遊戲裡中層雲在 21,300～24,500 ft，主角在 20,000 ft，在它下面。厚薄緩緩變，薄的地方透出太陽（導演 12-25 17:16：「不夠厚的雲，擋到太陽，會被透光，甚至透出太陽輪廓」）。
通道同 make_high.py：R 高空薄雲、G 卷雲絲（這裡都是 0）、B 中層雲多厚、A 高低起伏。厚薄的數值【提案】。用法：python3 make_storm_high.py <輸出資料夾> [種子]"""
import os, sys
import numpy as np
from PIL import Image
N = 4096; OUT = sys.argv[1]; rng = np.random.default_rng(int(sys.argv[2]) if len(sys.argv) > 2 else 11)
fy = np.fft.fftfreq(N)[:, None].astype("f4") * N; fx = np.fft.rfftfreq(N)[None].astype("f4") * N      # 一圈幾個波


def noise(lo, hi, slope, aspect=1., ang=0.):      # 同 make_high.py
    a = np.radians(ang); u = fx * np.cos(a) + fy * np.sin(a); v = -fx * np.sin(a) + fy * np.cos(a); k = np.sqrt((u * aspect) ** 2 + v ** 2) + 1e-6
    amp = k ** -slope * (1 / (1 + (lo / k) ** 6)) * np.exp(-(k / hi) ** 2); amp[0, 0] = 0; o = np.fft.irfft2(np.fft.rfft2(rng.standard_normal((N, N), dtype="f4")) * amp, s=(N, N)).astype("f4"); return (o - o.mean()) / o.std()


# 最薄 .46：.30 會破洞看到藍天，陰雨不該有
big = noise(3, 14, 1.7, 1.6); mid = noise(14, 70, 1.6, 1.5, 15); small = noise(70, 420, 1.5, 1.3, 15)
B = np.clip(.68 + .15 * big + .10 * mid + .05 * small, .46, 1.); A = np.clip(noise(1.5, 10, 1.8) * .17 + .5, 0, 1)
print("中層雲 平均 %.2f 最薄 %.2f 最厚 %.2f" % (B.mean(), B.min(), B.max())); o = np.stack([B * 0, B * 0, B, A], -1)
os.makedirs(OUT, exist_ok=True); o = (np.clip(o, 0, 1) * 254.99 + rng.random((N, N, 1), dtype="f4") * (o > 0)).astype("u1"); o.tofile(OUT + "/Hi.u8"); Image.fromarray(o, "RGBA").save(OUT + "/T_AzrVolHi.png")
