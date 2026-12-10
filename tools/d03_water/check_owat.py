#!/usr/bin/env python3
"""46.44 程式檢查（外圈內陸水 d03_owat.bin）：
   1. 水面高出岸上地面（畫面高度）的格數；2. 切掉地面（距離場 < 0）、水位高於海面卻沒有水面網格的格數（會看到洞）；
   3. 切掉地面、沒有水面網格、而且不和海相連（會掉到海面 0 m、看起來是洞裡有海）的格數。"""
import os, gzip, struct, numpy as np, scipy.ndimage as nd
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_owat.bin')).read()
NT, T, PX, K, NL = struct.unpack_from('<5i', b, 4); o = 24
idx = np.frombuffer(b, np.int16, NT * NT, o).reshape(NT, NT); o += NT * NT * 2
sd = np.frombuffer(b, np.uint8, K * PX * PX, o).reshape(K, PX, PX).astype(np.float32) - 128; o += K * PX * PX
yq = np.frombuffer(b, np.int16, K * PX * PX, o).reshape(K, PX, PX); o += K * PX * PX * 2
H72 = np.fromfile('D:/Azure_Requiem/_geo/water/outer_h72.f32', np.float32).reshape(5401, 5401)
def vis(h):
    t = np.clip(h / 8, 0, 1); s = t * t * (3 - 2 * t); return np.where(h < 0, np.maximum(-120, 1.5 + h * 1.6), h + 1.5 + 12.5 * s)
HALF = 194400.0; CG = T / PX
above = 0; hole = 0; cells = 0; mx = 0.0
for tj in range(NT):
    for ti in range(NT):
        k = idx[tj, ti]
        if k < 0: continue
        S = sd[k]; Y = np.where(yq[k] == -32768, np.nan, yq[k] / 8.0)
        W = S < 0; cells += int(W.sum())
        xs = -HALF + ti * T + (np.arange(PX) + 0.5) * CG; zs = -HALF + tj * T + (np.arange(PX) + 0.5) * CG
        J, I = np.meshgrid((zs + HALF) / 72, (xs + HALF) / 72, indexing='ij')
        V = vis(nd.map_coordinates(H72, [J, I], order=1, mode='nearest'))
        dry = (S > 30)
        if dry.any():
            Vd = np.where(dry & (V > 0.3), V, 1e9); mn = nd.minimum_filter(Vd, size=5)
            bad = W & np.isfinite(Y) & (Y > mn + 0.01) & (mn < 1e8)
            above += int(bad.sum())
            if bad.any(): mx = max(mx, float((Y - mn)[bad].max()))
        hole += int((W & ~np.isfinite(Y) & (V > 3.0)).sum())
print({'water_cells': cells, 'water_km2_real': round(cells * CG * CG / 4e6, 2), 'water_above_bank_cells': above, 'max_above_m': round(mx, 2), 'hole_on_high_ground_without_surface_cells': hole})
