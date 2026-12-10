#!/usr/bin/env python3
"""46.27 翡翠水庫細部區：地形格點（遊戲 8 m 一格）。
來源：內政部 20 m DTM（ROG 從 TGOS 分幅_新北市DEM 拼成 TWD97 TM2 格點：feitsui_dtm20_twd97tm2.npy＋meta.json），雙三次取樣 → 遊戲高度（×2）。
湖面（d03Reservoirs.ts 的翡翠湖界）內壓到水面下。輸出 /home/user/geo/feitsui/base.npy（float32，原始高度）、dem_raw.npy。
範圍：遊戲 x 27136～43520、z 51200～63488（2048 m 方塊 8 × 6）。"""
import sys, json, re, math, numpy as np
from rasterio.features import rasterize
from rasterio.transform import Affine
from scipy import ndimage as nd
from shapely.geometry import Polygon
from pyproj import Transformer
X0, Z0, STEP, NX, NZ = 27136.0, 51200.0, 8.0, 2049, 1537
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
D = '/home/user/geo/feitsui/'
SRC = '/home/user/src91/'
def reservoir(name):
    t = open(SRC + 'src/world/d03Reservoirs.ts', encoding='utf-8').read()
    i = t.index('= [', t.index('export const D03_RES')) + 2; a = json.loads(t[i:t.index('];', i) + 1])
    return next(r for r in a if r['name'] == name)
def main():
    meta = json.load(open(D + 'dtm/feitsui_dtm20_meta.json')); g = meta['grid']
    a = np.load(D + 'dtm/feitsui_dtm20_twd97tm2.npy').astype(np.float64)
    assert (a > -1000).all(), 'nodata'
    xs = X0 + np.arange(NX) * STEP; zs = Z0 + np.arange(NZ) * STEP
    LO, LA = np.meshgrid(LON0 + xs / KX, LAT0 - zs / KZ)
    E, N = Transformer.from_crs(4326, 3826, always_xy=True).transform(LO, LA)
    col = (E - g['x_min_center']) / 20.0; row = (g['y_max_center'] - N) / 20.0
    print('col range', col.min(), col.max(), 'row range', row.min(), row.max(), 'grid', a.shape)
    h = nd.map_coordinates(a, [row, col], order=3, mode='nearest').astype(np.float32) * S
    np.save(D + 'dem_raw.npy', h)
    R = reservoir('feitsui')
    tr = Affine(STEP, 0, X0 - STEP / 2, 0, STEP, Z0 - STEP / 2)
    poly = Polygon(np.array(R['p']).reshape(-1, 2), [np.array(hh).reshape(-1, 2) for hh in R['holes']])
    m = rasterize([(poly, 1)], out_shape=(NZ, NX), transform=tr, all_touched=True).astype(bool)
    print('lake cells', m.sum(), 'DTM median in lake (raw)', float(np.median(h[m])), 'p10/p90', np.percentile(h[m], [10, 90]))
    np.save(D + 'lake_mask.npy', m)
    np.save(D + 'base.npy', h)
main()
