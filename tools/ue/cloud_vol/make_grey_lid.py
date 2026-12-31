# -*- coding: utf-8 -*-
"""雷雨（第 3 份天空）頭上那片灰雲的厚薄圖 T_AzrGreyLid.png：單色 2048×2048，會重複，64 公里一圈。
厚薄的算式和亂數種子照 12-30 停用的那份陰雨（8b9da48d 的 make_storm_high.py）的上層雲：導演 12-31 說好的那支 ANZU 登場，頭上就是它。
用法：python3 make_grey_lid.py <輸出資料夾>；匯入：AZR_VOL_DIR=<資料夾> 跑 ue/Scripts/build_grey_lid.py"""
import os, sys
import numpy as np
from PIL import Image
N = 4096; OUT = sys.argv[1]; rng = np.random.default_rng(11)
fy = np.fft.fftfreq(N)[:, None].astype("f4") * N; fx = np.fft.rfftfreq(N)[None].astype("f4") * N


def noise(lo, hi, slope, aspect=1., ang=0.):
    a = np.radians(ang); u = fx * np.cos(a) + fy * np.sin(a); v = -fx * np.sin(a) + fy * np.cos(a); k = np.sqrt((u * aspect) ** 2 + v ** 2) + 1e-6
    amp = k ** -slope * (1 / (1 + (lo / k) ** 6)) * np.exp(-(k / hi) ** 2); amp[0, 0] = 0; o = np.fft.irfft2(np.fft.rfft2(rng.standard_normal((N, N), dtype="f4")) * amp, s=(N, N)).astype("f4"); return (o - o.mean()) / o.std()


big = noise(3, 14, 1.7, 1.6); mid = noise(14, 70, 1.6, 1.5, 15); small = noise(70, 420, 1.5, 1.3, 15)
B = np.clip(.68 + .15 * big + .10 * mid + .05 * small, .46, 1.); B = B.reshape(N // 2, 2, N // 2, 2).mean((1, 3))
os.makedirs(OUT, exist_ok=True); Image.fromarray((B * 255 + rng.random(B.shape)).astype("u1"), "L").save(OUT + "/T_AzrGreyLid.png"); print("平均 %.2f 最薄 %.2f 最厚 %.2f" % (B.mean(), B.min(), B.max()))
