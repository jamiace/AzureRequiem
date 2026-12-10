# 46.07：外圈衛星底色：每個 43.2 km 的大塊一張 2048²（遊戲 21.1 m 一像素＝真實 10.5 m，Sentinel-2 原始解析度），
#   ESA WorldCover 2021 Sentinel-2 RGBNIR 合成影像（CC BY 4.0），色彩編碼和本體 sat.jpg 一樣（反射率 × 2.5，sRGB）。
#   像素「邊對齊」：第 0 與第 2047 個像素的中心正好在大塊的兩條邊上，相鄰大塊的邊緣像素相同（接縫不會有色差）。
import os, sys, math, numpy as np, rasterio
from rasterio.windows import from_bounds
import scipy.ndimage as nd
from PIL import Image
LAT0, LON0, S = 25.178, 121.410, 2.0
FH, SB, T = 194400.0, 43200.0, 2048
COS0 = math.cos(math.radians(LAT0))
OUT = '/home/user/geo/outer/sat'
def url(la, lo): return f'/vsicurl/https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/N{la:02d}/ESA_WorldCover_10m_2021_v200_N{la:02d}E{lo:03d}_S2RGBNIR.tif'
def one(i, j):
    p = f'{OUT}/sb_{i}_{j}.jpg'
    if os.path.exists(p): return
    x0 = -FH + i * SB; z0 = -FH + j * SB
    g = np.arange(T) * (SB / (T - 1))
    lon = LON0 + (x0 + g) / S / (111320 * COS0)          # 每一欄
    lat = LAT0 - (z0 + g) / S / 111320                    # 每一列（z 往南）
    rgb = np.zeros((T, T, 3), np.float32); got = np.zeros((T, T), bool)
    for la in range(int(math.floor(lat.min())), int(math.floor(lat.max())) + 1):
        for lo in range(int(math.floor(lon.min())), int(math.floor(lon.max())) + 1):
            W, E = max(lo, lon.min() - 0.001), min(lo + 1, lon.max() + 0.001); So, No = max(la, lat.min() - 0.001), min(la + 1, lat.max() + 0.001)
            if W >= E or So >= No: continue
            try:
                with rasterio.open(url(la, lo)) as ds:
                    win = from_bounds(W, So, E, No, ds.transform).round_offsets().round_lengths()
                    a = ds.read([1, 2, 3], window=win).astype(np.float32)
                    tr = ds.window_transform(win)
            except Exception as e:
                print('skip', la, lo, str(e)[:60], flush=True); continue
            cm = (lon >= lo) & (lon < lo + 1); rm = (lat >= la) & (lat < la + 1)
            if not cm.any() or not rm.any(): continue
            col = (lon[cm] - tr.c) / tr.a - 0.5; row = (lat[rm] - tr.f) / tr.e - 0.5
            R, C = np.meshgrid(row, col, indexing='ij')
            ri = np.nonzero(rm)[0]; ci = np.nonzero(cm)[0]
            for k in range(3):
                rgb[ri[0]:ri[-1] + 1, ci[0]:ci[-1] + 1, k] = nd.map_coordinates(nd.gaussian_filter(a[k], 0.5), [R, C], order=1, mode='nearest')
            got[ri[0]:ri[-1] + 1, ci[0]:ci[-1] + 1] = True
    good = got & (rgb.min(-1) > 150)
    if good.mean() < 0.002: print('empty', i, j, flush=True); return
    if not good.all():
        idx = nd.distance_transform_edt(~good, return_distances=False, return_indices=True); rgb = rgb[idx[0], idx[1]]
    enc = np.clip(rgb / 10000.0 * 2.5, 0, 1) ** (1 / 2.2)
    Image.fromarray(np.round(enc * 255).astype(np.uint8)).save(p, quality=92)
    print('ok', i, j, flush=True)
if __name__ == '__main__':
    todo = [tuple(map(int, s.split(','))) for s in sys.argv[1:]]
    for i, j in todo: one(i, j)
