#!/usr/bin/env python3
"""46.42：程式檢查內陸水面網格：① 水面高出岸上地面（洞外看得到水）的格數；② 畫面是水（距離場 < 0）、高於海面卻沒有水面網格的格數（洞裡會看到 0 m 海面）。"""
import os, gzip, struct, json, numpy as np, scipy.ndimage as nd
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'; N1 = 1801; CN = 6480; G72 = 72.0; HALF = 64800.0; CG = 20.0
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_wlev.bin')).read()
CN_, T, nt, K = struct.unpack('<4i', b[4:20]); idx = np.frombuffer(b, np.int32, nt * nt, 20).reshape(nt, nt)
q = np.frombuffer(b, np.int16, K * T * T, 20 + nt * nt * 4).reshape(K, T, T)
Y = np.full((CN, CN), np.nan, np.float32)
for j, i in zip(*np.nonzero(idx >= 0)):
    t = q[idx[j, i]].astype(np.float32); t[t == -32768] = np.nan; Y[j * T:(j + 1) * T, i * T:(i + 1) * T] = t / 8
hv = np.fromfile(os.path.join(GEO, 'body_h72.f32'), np.float32).reshape(2, N1, N1)[1]
cx = -HALF + (np.arange(CN) + 0.5) * CG; fi = (cx + HALF) / G72
V = np.empty((CN, CN), np.float32)
for r0 in range(0, CN, 648):
    jj, ii = np.meshgrid(fi[r0:r0 + 648], fi, indexing='ij'); V[r0:r0 + 648] = nd.map_coordinates(hv, [jj, ii], order=1, mode='nearest')
sdf = np.array(Image.open(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')))[..., 0].astype(np.int16) - 128
land = sdf > 0; wat = sdf < 0
above = land & np.isfinite(Y) & (Y > V + 0.05)
lev = np.load(os.path.join(GEO, 'body_lev.npy'))
nomesh = wat & np.isfinite(lev) & (lev > 0.05) & ~np.isfinite(Y)
A = CG * CG / 4
rep = {'water_above_dry_ground_cells': int(above.sum()), 'water_above_dry_ground_m2_real': float(above.sum() * A),
       'max_above_m': float((Y - V)[above].max()) if above.any() else 0.0,
       'hole_without_surface_cells': int(nomesh.sum()), 'mesh_cells': int(np.isfinite(Y).sum())}
print(json.dumps(rep)); json.dump(rep, open(os.path.join(GEO, 'check_wlev.json'), 'w'))
