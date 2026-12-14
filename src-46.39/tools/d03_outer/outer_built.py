# 46.07：外圈「建成區比例」：ESA WorldCover 2021（CC BY 4.0）第 50 類，每個大塊 512²（遊戲 84 m 一格，邊對齊），
#   拼成一張 4608² 的灰階 PNG（9 × 9 大塊，沒有陸地的大塊是 0）。夜間城市燈光用。
import math, numpy as np, rasterio
from rasterio.windows import from_bounds
import scipy.ndimage as nd
from PIL import Image
LAT0, LON0, S = 25.178, 121.410, 2.0
FH, SB, T = 194400.0, 43200.0, 512
COS0 = math.cos(math.radians(LAT0))
L = [tuple(map(int, s.split(','))) for s in open('/home/user/geo/outer/sbs.txt').read().split()]
out = np.zeros((9 * T, 9 * T), np.uint8)
with rasterio.open('/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N24E120_Map.tif') as ds:
    for i, j in L:
        x0 = -FH + i * SB; z0 = -FH + j * SB
        g = np.arange(T) * (SB / (T - 1))
        lon = LON0 + (x0 + g) / S / (111320 * COS0); lat = LAT0 - (z0 + g) / S / 111320
        win = from_bounds(lon.min() - 0.01, lat.min() - 0.01, lon.max() + 0.01, lat.max() + 0.01, ds.transform).round_offsets().round_lengths()
        a = (ds.read(1, window=win) == 50).astype(np.float32); tr = ds.window_transform(win)
        a = nd.uniform_filter(a, 8)
        R, C = np.meshgrid((lat - tr.f) / tr.e - 0.5, (lon - tr.c) / tr.a - 0.5, indexing='ij')
        v = nd.map_coordinates(a, [R, C], order=1, mode='nearest')
        out[j * T:(j + 1) * T, i * T:(i + 1) * T] = np.round(np.clip(v, 0, 1) * 255)
        print('ok', i, j, float(v.mean()), flush=True)
Image.fromarray(out).save('/home/user/src91/assets/terrain/d03/outer_built.png', optimize=True)
import os; print(os.path.getsize('/home/user/src91/assets/terrain/d03/outer_built.png'))
