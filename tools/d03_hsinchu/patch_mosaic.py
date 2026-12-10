#!/usr/bin/env python3
"""46.40：NLSC 原始圖資的馬賽克遮蔽（細部區北緣、竹北/芎林交界山坡上一塊，約 500 × 300 m）補圖：
  框內找「平坦色塊」（5×5 亮度標準差小、面積大）當遮罩，從正南方 600 像素的林地複製紋理（顏色對齊遮罩外圍），邊緣 8 像素漸變。直接改 mosaic_clean.npy。"""
import os, json, math, numpy as np
from scipy import ndimage as nd
import cfg
D = os.path.join(cfg.GEO, 'nlsc'); m = np.load(os.path.join(D, 'mosaic_clean.npy'), mmap_mode='r+'); MJ = json.load(open(os.path.join(D, 'mosaic.json')))
NN = 256 * 2 ** 18
def px(x, z):
    lon, lat = cfg.g2ll(x, z); return int((lon + 180) / 360 * NN - MJ['col0'] * 256), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * NN - MJ['row0'] * 256)
x0, y0 = px(-75400, 77500); x1, y1 = px(-73600, 78700)
im = np.asarray(m[y0:y1, x0:x1]).astype(np.float32)
L = im @ np.array([0.299, 0.587, 0.114], np.float32)
m1 = nd.uniform_filter(L, 5); m2 = nd.uniform_filter(L * L, 5); sd = np.sqrt(np.maximum(m2 - m1 * m1, 0))
f = nd.binary_opening(sd < 1.2, iterations=3)
lab, n = nd.label(f); sz = nd.sum(f, lab, range(1, n + 1))
keep = np.isin(lab, 1 + np.nonzero(sz >= 600)[0])
keep = nd.binary_fill_holes(nd.binary_closing(keep, iterations=10)); keep = nd.binary_dilation(keep, iterations=4)
print('mask px', int(keep.sum()), 'box', x0, y0, x1, y1)
if keep.sum() > 0:
    ys, xs = np.nonzero(keep); dy = (ys.max() - ys.min()) + 60
    sy0, sy1 = y0 + dy, y1 + dy
    src = np.asarray(m[sy0:sy1, x0:x1]).astype(np.float32)
    ring = nd.binary_dilation(keep, iterations=12) & ~keep
    src = src * (im[ring].mean(0) / np.maximum(src[keep].mean(0), 1))[None, None, :]
    fe = np.clip(nd.distance_transform_edt(keep) / 8.0, 0, 1)[..., None]
    out = im * (1 - fe) + src * fe
    m[y0:y1, x0:x1] = np.clip(out + 0.5, 0, 255).astype(np.uint8); m.flush()
