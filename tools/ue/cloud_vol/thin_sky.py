# -*- coding: utf-8 -*-
"""把一份天空太滿的地方拿掉一些雲塊，留下的雲形狀、大小、位置都不動（12-30：晴天的雲移高後，有四分之一的地方抬頭像陰天）。
用法：python3 thin_sky.py <有 S.u8 的資料夾> <輸出資料夾> [一處最多蓋幾成，預設 .5]。只寫 S.u8；接著 relight_v.cpp、sunlight/bake_g、bake_sun、三支 pack。
做法：從正上方看的厚度圖（先抹平 400 m），哪裡 8 km 內蓋太滿，就從那裡最薄的地方開始拿，拿到不滿為止；厚實的雲塔留著。切的地方是兩朵之間最薄的一段，再收成圓邊。數值都是【提案】。"""
import os, sys, numpy as np
from scipy.ndimage import gaussian_filter, distance_transform_edt, label
src, dst = sys.argv[1:3]; LIM = float(sys.argv[3]) if len(sys.argv) > 3 else .5; os.makedirs(dst, exist_ok=True); n, m = 1024, 87100 / 1024
S = np.fromfile(src + "/S.u8", "u1").reshape(64, 2048, 2048); th = np.zeros((2048, 2048), "f4")
for k in range(64): th += S[k] > 153
t = th.reshape(n, 2, n, 2).mean((1, 3)); full = t > .5; P = 128
g = gaussian_filter(t, 5, mode="wrap") * 72; R = 8000 / m / 1.8; T = np.zeros((n, n), "f4"); loc = gaussian_filter(full.astype("f4"), R, mode="wrap"); print("蓋住 %.1f%%，最滿的一處 %.0f%%" % (full.mean() * 100, loc.max() * 100))
for i in range(400):
    loc = gaussian_filter((full & (g >= T)).astype("f4"), R, mode="wrap")
    if loc.max() <= LIM + .01: break
    T += gaussian_filter(np.maximum(loc - LIM, 0), R / 2, mode="wrap") * 60      # 哪裡還太滿，那裡的門檻就慢慢往上：先拿掉最薄的，厚的雲塔留到最後
G = g < T; lab, c = label(~G); a = np.bincount(lab.ravel()); G |= a[lab] < 60      # 剩不到 .4 平方公里的碎塊一起拿掉
G &= gaussian_filter((T > 5).astype("f4"), 2) > .3; print("剩 %.1f%%，最滿的一處 %.0f%%；拿掉的平均厚 %.0f m、留下的 %.0f m" % ((full & ~G).mean() * 100, loc.max() * 100, 72 * t[G & full].mean(), 72 * t[~G & full].mean()))
W = np.pad(G, P, mode="wrap"); sd = (distance_transform_edt(W) - distance_transform_edt(~W))[P:-P, P:-P] * m      # 拿掉的裡面是正的（公尺）
def up(a): a = np.pad(a, 1, mode="wrap"); i = (np.arange(2048) + .5) / 2 + .5; j = i.astype(int); f = (i - j).astype("f4"); a = a[:, j] * (1 - f) + a[:, j + 1] * f; return a[j] * (1 - f[:, None]) + a[j + 1] * f[:, None]
sd = up(gaussian_filter(sd, 1.2, mode="wrap").astype("f4")); out = np.empty_like(S); H = np.maximum(th, 1); below = np.zeros_like(th)
for k in range(64):      # 切口：越靠近那一段的上下緣收得越進去，側面是圓的
    solid = S[k] > 153; r = np.clip(np.abs((below + .5) / H * 2 - 1), 0, 1); cut = sd + 160 * r * r - 20; below += solid
    out[k] = np.clip(np.minimum(S[k], 153 - cut * (255 / 640)), 0, 255)      # 離雲面多遠（m）：(v/255)*640−384，正的是雲裡
out.tofile(dst + "/S.u8"); np.save(dst + "/gone.npy", G)
from PIL import Image; T = sum((out[k] > 153).astype("f4") for k in range(64)); Image.fromarray(np.hstack([np.clip(q * 8, 0, 255).astype("u1")[::2, ::2] for q in (th, T)])).save(dst + "/plan.png")
