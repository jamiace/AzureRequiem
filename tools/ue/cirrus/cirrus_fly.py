# -*- coding: utf-8 -*-
"""卷雲飛近檢查：朝一片雲的邊緣直直爬上去，八個高度各一張；上兩排＝只有分布圖、下兩排＝加上 AzrCirrus.ush 的起伏和近處細絲（雲在 10 km）。用法：python cirrus_fly.py <cirrus_B.npy> <輸出.jpg>"""
import sys, os
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cirrus_core import *
B = np.load(sys.argv[1]); T = -np.log1p(-B).astype(np.float32); n = len(T); H = np.zeros_like(T); TH = (90 + 140 * np.clip(T / .4, 0, 1)).astype(np.float32)
s = nd.gaussian_filter(T[::8, ::8], 5, mode='wrap'); g = nd.gaussian_gradient_magnitude(s, 6, mode='wrap') * (s > .06); j, i = np.unravel_index(np.argmax(g), g.shape)
px = KM * 1000 / n * 8; w = np.radians(12.); X, Y = i * px, j * px; x, y = X * np.cos(w) - Y * np.sin(w), X * np.sin(w) + Y * np.cos(w); R = []
DT = noise3(64, 9, .03, .5, 1.6); DT = np.clip(DT, -1.6, 1.6).astype(np.float32); H2 = np.kron(90 * spec(512, 10, 7, 40, 2.6), np.ones((n // 512,) * 2, np.float32)); H2 = nd.uniform_filter(H2, n // 512, mode='wrap').astype(np.float32); TH2 = TH * 1.8
for HH, TT, dk in ((H, TH, 0.), (H2, TH2, .5)):
    for z, back, p in ((3000, 16000, 20), (7000, 9000, 14), (9000, 5000, 9), (9800, 2500, 3), (10000, 1200, 0), (10250, 1500, -5), (11500, 4500, -14), (14000, 9000, -20)):
        R.append(shade(*render(T, HH, TT, 480, 300, np.array([x, y - back, float(z)]), 0., np.radians(float(p)), np.tan(np.radians(27.)), 10000., np.array([.5, -.4, .77]), w, 1.2, 240, 350. if dk == 0 else 900., DT=DT, dk=dk)))
Image.fromarray(np.concatenate([np.concatenate(R[k:k + 4], 1) for k in range(0, 16, 4)])).save(sys.argv[2], quality=92)
