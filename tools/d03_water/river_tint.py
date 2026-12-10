#!/usr/bin/env python3
"""46.50（導演：河保留河水色、不要灰，河口往海漸變成海的藍，不要色差線）：主地圖（±64.8 km）每 120 m 一格的「海色比例」
   （255＝外海的海色、0＝河水色），assets/terrain/d03/river_tint.png。
   外海＝海岸距離場的水裡、寬度超過 ~1.6 km 的最大一塊；從外海沿著水面（海面畫的大河＋內陸水面網格）量距離，
   0 m＝海色、1200 m 以上＝河水色（smoothstep）。海面（大河：淡水河、基隆河…由海面畫）和內陸水面材質都讀這張，兩邊接得上。
   陸地格填最近的水格的值（線性取樣不會從陸地混進來）。用法：python river_tint.py"""
import os, gzip, struct, numpy as np, scipy.ndimage as nd
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_wlev.bin')).read()
CN, T, nt, K = struct.unpack('<4i', b[4:20]); idx = np.frombuffer(b, np.int32, nt * nt, 20).reshape(nt, nt)
q = np.frombuffer(b, np.int16, K * T * T, 20 + nt * nt * 4).reshape(K, T, T)
W = np.zeros((CN, CN), bool)
for j, i in zip(*np.nonzero(idx >= 0)): W[j * T:(j + 1) * T, i * T:(i + 1) * T] = q[idx[j, i]] != -32768
sdf = np.array(Image.open(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')))[..., 0].astype(np.int16) - 128
cg = 129600.0 / CN
water = (sdf < 0) | W
# 外海：4 倍縮小（80 m）做開運算（半徑 10 格＝800 m），只留連到地圖邊的
F = 4; n = CN // F
sea4 = ((sdf < 0) & ~W)[:n * F, :n * F].reshape(n, F, n, F).all(axis=(1, 3))
yy, xx = np.mgrid[-10:11, -10:11]; disk = xx * xx + yy * yy <= 100
op = nd.binary_opening(np.pad(sea4, 12, constant_values=True), structure=disk)[12:-12, 12:-12]
lab, nl = nd.label(op); sz = np.bincount(lab.ravel()); sz[0] = 0
open4 = lab == sz.argmax()      # 最大的一塊（距離場最外圈一像素標成陸地，不能用「碰到地圖邊」）
openS = np.repeat(np.repeat(open4, F, 0), F, 1); openS = np.pad(openS, ((0, CN - openS.shape[0]), (0, CN - openS.shape[1])), constant_values=False) & water
print('open sea cells', int(openS.sum()), 'water', int(water.sum()))
# 沿水面的距離（20 m 一格，最多 1200 m）：在 40 m 上算（快）
G = 2; m = CN // G
w2 = water[:m * G, :m * G].reshape(m, G, m, G).any(axis=(1, 3)); o2 = openS[:m * G, :m * G].reshape(m, G, m, G).any(axis=(1, 3))
D = np.full((m, m), np.inf, np.float32); D[o2] = 0; cur = o2.copy(); reached = o2.copy(); st = 0; c2 = cg * G
while st * c2 < 1200:
    st += 1; nxt = nd.binary_dilation(cur, structure=np.ones((3, 3), bool)) & w2 & ~reached
    if not nxt.any(): break
    D[nxt] = st * c2; reached |= nxt; cur = nxt
t = np.clip(D / 1200.0, 0, 1); S = 1 - t * t * (3 - 2 * t); S[~np.isfinite(D)] = 0
S[~w2] = np.nan
# 120 m：每 3×3 取水格平均；陸地填最近水格
R = 3; k = m // R
Sv = S[:k * R, :k * R].reshape(k, R, k, R); cnt = np.isfinite(Sv).sum(axis=(1, 3))
avg = np.where(cnt > 0, np.nansum(Sv, axis=(1, 3)) / np.maximum(cnt, 1), np.nan)
_, (jj, ii) = nd.distance_transform_edt(~np.isfinite(avg), return_indices=True); avg = avg[jj, ii]
img = np.round(avg * 255).astype(np.uint8)
out = os.path.join(ROOT, 'assets', 'terrain', 'd03', 'river_tint.png')
Image.fromarray(img).save(out, optimize=True); print(img.shape, os.path.getsize(out), 'bytes; cell', 129600.0 / k)
