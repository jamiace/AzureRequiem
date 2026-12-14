# 45.98：第三關衛星底色 4096 → 8192（遊戲 15.8 m 一像素，Sentinel-2 10 m 原始解析度）。
#   保留原本 4096 圖的低頻（色調、補海、港區鋪面），只把 Sentinel-2 的高頻細節（街廓、道路、田埂、河岸）加上去
import numpy as np, scipy.ndimage as nd, math
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
LAT0, LON0, S, HALF, N = 25.178, 121.410, 2.0, 64800.0, 8192
COS0 = math.cos(math.radians(LAT0))
L0, T0, res = 121.08, 25.48, 1 / 12000
s2 = np.load('/home/user/geo/s2_arena.npy', mmap_mode='r')
old = np.asarray(Image.open('/home/user/src91/assets/terrain/d03/sat.jpg').convert('RGB'), np.float32) / 255
tx = -HALF + (np.arange(N) + 0.5) * (2 * HALF / N)
lon = LON0 + tx / (111320.0 * COS0 * S); col = (lon - L0) / res - 0.5
out = np.zeros((N, N, 3), np.uint8)
valid_all = None
hi = np.zeros((N, N), np.float32)
for k in range(3):
    band = nd.gaussian_filter(np.asarray(s2[k], np.float32), 0.6)
    for r0 in range(0, N, 1024):
        z = tx[r0:r0 + 1024]; lat = LAT0 - z / (111320.0 * S); row = (T0 - lat) / res - 0.5
        R, C = np.meshgrid(row, col, indexing='ij')
        hi[r0:r0 + 1024] = nd.map_coordinates(band, [R, C], order=1, mode='nearest')
    del band
    v = hi > 30
    if valid_all is None: valid_all = v.copy()
    else: valid_all &= v
    enc = np.clip(hi / 10000.0 * 2.5, 0, 1) ** (1 / 2.2)
    low = nd.gaussian_filter(enc, 1.1)
    base = nd.zoom(old[..., k], 2, order=1)
    if k == 0: B0 = base; L0c = low
    det = enc - low
    if k == 0:
        agree = np.clip(1 - (np.abs(base - low) - 0.06) / 0.08, 0, 1)
        m = (valid_all.astype(np.float32) * agree)
        m = nd.gaussian_filter(m, 2.0)
    out[..., k] = np.round(np.clip(base + det * m * 1.0, 0, 1) * 255).astype(np.uint8)
    print('band', k, 'mask mean', float(m.mean()), flush=True)
Image.fromarray(out).save('/home/user/geo/sat8k.jpg', quality=88, optimize=True)
Image.fromarray(out[::8, ::8]).save('/home/user/geo/sat8k_prev.jpg')
import os; print(os.path.getsize('/home/user/geo/sat8k.jpg'))
