#!/usr/bin/env python3
"""46.29 基隆外圈細部區：地形格點（遊戲 8 m 一格）。
來源：內政部 20 m DTM（ROG 從 TGOS 分幅_基隆市DEM（＋新北市 3 幅）拼成 TWD97 TM2：keelung_dtm20_twd97tm2.npy＋meta.json），雙三次取樣 → 遊戲高度（×2）。
海岸：外圈真實海岸（/home/user/geo/ports/land_cut.wkb，港池已扣掉）：陸地至少 2、海側 12 m 外壓到 -8（中間線性），外海沒有 DTM 的格（nodata）也是海。
輸出 /home/user/geo/keelung/shaped.npy（float32 原始高度）、sea.npy（bool）。範圍：遊戲 x 64800～79136、z 2048～20480（2048 m 方塊 7 × 9）。"""
import json, math, numpy as np
from scipy import ndimage as nd
from pyproj import Transformer
from shapely import wkb
from shapely.geometry import box
from rasterio.features import rasterize
from rasterio.transform import Affine
X0, Z0, STEP, NTX, NTZ = 64800.0, 2048.0, 8.0, 7, 9
NX, NZ = NTX * 256 + 1, NTZ * 256 + 1
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
D = '/home/user/geo/keelung/'
meta = json.load(open(D + 'dtm20/keelung_dtm20_meta.json')); g = meta['grid']
a = np.load(D + 'dtm20/keelung_dtm20_twd97tm2.npy').astype(np.float64)
nod = a < -900
a[nod] = 0.0
xs = X0 + np.arange(NX) * STEP; zs = Z0 + np.arange(NZ) * STEP
LO, LA = np.meshgrid(LON0 + xs / KX, LAT0 - zs / KZ)
E, N = Transformer.from_crs(4326, 3826, always_xy=True).transform(LO, LA)
col = (E - g['x_min_center']) / 20.0; row = (g['y_max_center'] - N) / 20.0
print('col', col.min(), col.max(), 'row', row.min(), row.max(), a.shape)
h = nd.map_coordinates(a, [row, col], order=3, mode='nearest').astype(np.float32) * S
nodg = nd.map_coordinates(nod.astype(np.float32), [row, col], order=1, mode='nearest') > 0.01
land = wkb.loads(open('/home/user/geo/ports/land_cut.wkb', 'rb').read()).intersection(box(X0 - 300, Z0 - 300, X0 + NX * STEP + 300, Z0 + NZ * STEP + 300))
tr = Affine(STEP, 0, X0 - STEP / 2, 0, STEP, Z0 - STEP / 2)
L = rasterize([(land, 1)], out_shape=(NZ, NX), transform=tr, all_touched=False).astype(bool)
din = nd.distance_transform_edt(L) * STEP; dout = nd.distance_transform_edt(~L) * STEP
sd = np.where(L, din, -dout)      # 陸地正、海負（m）
sea = ~L | (nodg & (sd < 60))
h = np.where(L, np.maximum(h, 2.0), h)
t = np.clip(-sd / 12.0, 0, 1)
h = np.where(~L, np.minimum(h, 2.0 + (-8.0 - 2.0) * t), h)
h[nodg & ~L] = -8.0
print('land cells', int(L.sum()), 'sea cells', int((~L).sum()), 'h range', float(h.min()), float(h.max()))
np.save(D + 'shaped.npy', h.astype(np.float32)); np.save(D + 'sea.npy', ~L)
