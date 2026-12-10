#!/usr/bin/env python3
"""46.42：主地圖岸壁折線（d03_coast.bin 的 polys）照新的距離場重做：距離場 0 等高線（同 build_d03_geo.py：skimage find_contours、
   simplify 2.5、整條都在邊緣帶的不畫）。法線 (dz, −dx) 那一側是水面（find_contours 的方向固定）。網格修正（coarse、fine）原樣保留。
   用法：python coast_walls.py <舊 d03_coast.bin> <新 d03_coast.bin>"""
import os, sys, struct, numpy as np
from PIL import Image
from skimage import measure
from shapely.geometry import LineString
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HALF, CG, EDGE = 64800.0, 20.0, 64800.0 - 5000 - 600
src, dst = sys.argv[1], sys.argv[2]
b = open(src, 'rb').read()
nc, nf, np_, npts, z = struct.unpack('<5i', b[4:24])
head = 24 + nc * 8 + nf * 8
sdfq = np.array(Image.open(sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')))[..., 0].astype(np.float32) - 128
polys = []
for c in measure.find_contours(sdfq, 0.0):
    xs = -HALF + (c[:, 1] + 0.5) * CG; zs = -HALF + (c[:, 0] + 0.5) * CG
    d = np.maximum(np.abs(xs), np.abs(zs))
    if d.max() > EDGE and d.min() > EDGE: continue
    if len(xs) < 3: continue
    ls = LineString(np.stack([xs, zs], 1)).simplify(2.5)
    p = np.asarray(ls.coords, np.float32)
    if len(p) >= 2: polys.append(p)
n = sum(len(p) for p in polys)
with open(dst, 'wb') as f:
    f.write(b'AZC1' + struct.pack('<5i', nc, nf, len(polys), n, 0))
    f.write(b[24:head])
    f.write(np.array([len(p) for p in polys], np.int32).tobytes())
    for p in polys: f.write(p.astype('<f4').tobytes())
print('polys', np_, '->', len(polys), 'points', npts, '->', n)
