#!/usr/bin/env python3
"""46.40：新竹細部區地表覆蓋（同基隆 cover.py；16 m 一格，樹的分布用）＝正射影像（去浮水印後、未調色）逐像素分類的比例：
  林地：綠色為主、偏暗；草地／農地：較亮的綠；建成：低彩度灰、亮屋頂、紅藍屋頂；水面（build_dem.py 的水面層）全 0。
輸出 <GEO>/cover.npy（uint8 [H, W, 2]，同 d03Cover 編碼）"""
import os, json, math, numpy as np
import cfg
X0, Z0, TILE, NTX, NTZ, G = cfg.X0, cfg.Z0, cfg.TILE, cfg.NTX, cfg.NTZ, 16
W, H = TILE * NTX // G, TILE * NTZ // G
D = os.path.join(cfg.GEO, 'nlsc'); mos = np.load(os.path.join(D, 'mosaic_clean.npy'), mmap_mode='r'); MJ = json.load(open(os.path.join(D, 'mosaic.json')))
K = 4; sub = (np.arange(K) + 0.5) * G / K
gx = (X0 + np.arange(W)[:, None] * G + sub[None, :]).ravel(); gz = (Z0 + np.arange(H)[:, None] * G + sub[None, :]).ravel()
lon, _ = cfg.g2ll(gx, 0 * gx); _, lat = cfg.g2ll(0 * gz, gz)
NN = 256 * 2 ** 18
px = (lon + 180) / 360 * NN - MJ['col0'] * 256; py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * NN - MJ['row0'] * 256
PY, PX = np.meshgrid(py.astype(int), px.astype(int), indexing='ij')
rgb = np.asarray(mos[PY.clip(0, mos.shape[0] - 1), PX.clip(0, mos.shape[1] - 1)]).astype(np.float32)
r, g, b = rgb[..., 0] / 255, rgb[..., 1] / 255, rgb[..., 2] / 255
sm = r + g + b + 1e-4; gc = g / sm; lu = 0.299 * r + 0.587 * g + 0.114 * b
mx = np.maximum(np.maximum(r, g), b); mn = np.minimum(np.minimum(r, g), b); sat = (mx - mn) / np.maximum(mx, 1e-4)
veg = (gc > 0.345) & (g - r > 0.03)
dark = lu < 0.18
tree = (veg & (lu < 0.42)) | (dark & (g >= r) & ~(b > g * 1.4))
grass = veg & ~tree
built = ~veg & ~dark & (((sat < 0.2) & (lu > 0.34)) | (lu > 0.55) | ((r > g * 1.2) & (r > b * 1.25) & (sat > 0.3) & (lu > 0.25)) | ((b > g * 1.05) & (b > r * 1.15) & (lu > 0.3)))
crop = ~tree & ~grass & ~built
frac = np.zeros((H, W, 4), np.float32)
for c, mm in enumerate([built, tree, crop, grass]): frac[..., c] = mm.reshape(H, K, W, K).mean((1, 3))
w = np.load(os.path.join(cfg.GEO, 'water.npy')) > -32768
water = w[:H * 2:2, :W * 2:2] | w[1:H * 2:2, 1:W * 2:2]
frac[water] = 0
q = np.clip(np.round(frac * 15), 0, 15).astype(np.uint8)
out = np.zeros((H, W, 2), np.uint8); out[..., 0] = (q[..., 0] << 4) | q[..., 1]; out[..., 1] = (q[..., 2] << 4) | q[..., 3]
np.save(os.path.join(cfg.GEO, 'cover.npy'), out)
print('mean fractions (land) built/tree/crop/grass', frac[~water].mean(0).round(3))
