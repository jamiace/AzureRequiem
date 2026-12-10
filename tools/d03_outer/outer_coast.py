#!/usr/bin/env python3
"""46.19：外圈（本體 ±64.8 km 以外）真實海岸線的距離場。
來源：Overture base/land subtype=land（OSM 海岸線做成的陸地、島、小島；fetch_landmass.py）。
2304 m 一塊（外圈 72 m 格 × 32），每塊 256² 像素（9 m／像素，真實 4.5 m），只存有海岸線經過的塊；
值＝128 + 到岸距離（m，陸地正、海負，±127 m 截斷；46.19 從 ×2 改 ×1，挖海要看 110 m）。其他塊：-1 全陸地、-2 全海。
輸出 assets/terrain/lazy/d03_ocoast.bin（gzip）：'AZOC' int32 T、PX、N、K；int16 index[N*N]（列優先 j*N+i）；K × PX² bytes。"""
import math, struct, gzip, numpy as np, pyarrow.parquet as pq
from shapely import wkb, transform
from shapely.geometry import box, Point
from shapely.ops import unary_union
from shapely.prepared import prep
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
HALF, T, PX, SS, BODY = 194400.0, 2304.0, 256, 4, 64800.0
N = int(math.ceil(2 * HALF / T))
rows = pq.read_table('/home/user/geo/ports/landmass.parquet').to_pylist()
geoms = []
for r in rows:
    b = r['bbox']
    if b['xmax'] < 120.40 or b['xmin'] > 122.42 or b['ymax'] < 24.26 or b['ymin'] > 26.09: continue
    g = wkb.loads(r['geometry'])
    geoms.append(transform(g, lambda c: np.stack([(c[:, 0] - LON0) * KX, -(c[:, 1] - LAT0) * KZ], 1)))
land = unary_union(geoms).intersection(box(-HALF - 500, -HALF - 500, -HALF + N * T + 500, -HALF + N * T + 500))
print('land parts', len(getattr(land, 'geoms', [land])), flush=True)
# 46.19（ROG／資料：蘇澳港、烏石、新竹（南寮）、永安漁港的港池在 OSM 是陸地裡面的 natural=water，海岸線畫在防波堤外）：
#   和海面相接（2 m 內）、名稱或位置是港池的水面（Overture water/water、reservoir/basin、physical/bay，10 km² 以下）從陸地扣掉。
#   河川（subtype river）、湖泊、池塘不扣（內陸水面高於海面，挖成海面會是一個洞）。
WATER_ALL = '/home/user/geo/ports/water_all.parquet'
try:
    import os
    if os.path.exists(WATER_ALL):
        sea = box(-HALF - 400, -HALF - 400, -HALF + N * T + 400, -HALF + N * T + 400).difference(land); psea = prep(sea.buffer(2.0))
        cut = []
        for r in pq.read_table(WATER_ALL, columns=['subtype', 'class', 'geometry', 'names']).to_pylist():
            if (r['subtype'], r['class']) not in (('water', 'water'), ('reservoir', 'basin'), ('physical', 'bay'), ('water', 'dock'), ('human_made', 'dock')): continue
            g = wkb.loads(r['geometry'])
            if g.geom_type not in ('Polygon', 'MultiPolygon'): continue
            g = transform(g, lambda c: np.stack([(c[:, 0] - LON0) * KX, -(c[:, 1] - LAT0) * KZ], 1))
            if g.area > 4e7 or not psea.intersects(g): continue      # 4e7 遊戲 m² ＝ 真實 10 km²
            if not g.is_valid: g = g.buffer(0)
            cut.append(g); nm = (r['names'] or {}).get('primary')
            if nm: print('  港池', nm, round(g.area / 4e6, 3), 'km²(真實)')
        if cut:
            land = land.difference(unary_union(cut)); print('cut water', len(cut), flush=True)
except Exception as e:
    print('water cut failed', e)
open('/home/user/geo/ports/land_cut.wkb', 'wb').write(land.wkb)      # ports.py（岸橋位置）用
coast = land.boundary; pl = prep(land); pc = prep(coast.buffer(130.0))
index = np.full((N, N), -2, np.int16); layers = []
for j in range(N):
    for i in range(N):
        x0, z0 = -HALF + i * T, -HALF + j * T
        if x0 >= -BODY and x0 + T <= BODY and z0 >= -BODY and z0 + T <= BODY: index[j, i] = -1; continue      # 本體範圍：用本體自己的海岸距離場
        tb = box(x0, z0, x0 + T, z0 + T)
        if not pc.intersects(tb):
            index[j, i] = -1 if pl.contains(Point(x0 + T / 2, z0 + T / 2)) else -2; continue
        M = 140.0; R = PX * SS; px = T / R
        clip = land.intersection(box(x0 - M, z0 - M, x0 + T + M, z0 + T + M))
        W = int(round((T + 2 * M) / px))
        im = Image.new('L', (W, W), 0); d = ImageDraw.Draw(im)
        for p in getattr(clip, 'geoms', [clip]):
            if p.is_empty or p.geom_type != 'Polygon': continue
            f = lambda cs: [((x - (x0 - M)) / px, (z - (z0 - M)) / px) for x, z in cs]
            d.polygon(f(p.exterior.coords), fill=1)
            for h in p.interiors: d.polygon(f(h.coords), fill=0)
        m = np.array(im, bool)
        din = distance_transform_edt(m) * px; dout = distance_transform_edt(~m) * px
        sd = np.where(m, din - px / 2, -(dout - px / 2))
        o = int(round(M / px)); sd = sd[o:o + R, o:o + R]
        sd = sd.reshape(PX, SS, PX, SS).mean((1, 3))
        index[j, i] = len(layers); layers.append(np.clip(np.round(128 + sd), 0, 255).astype(np.uint8).tobytes())
    print('row', j, len(layers), flush=True) if j % 20 == 0 else None
# 岸壁用的海岸線（外圈部分，每 18 m 一點）：int32 n、int32 counts[n]、float32 (x, z)…
from shapely.geometry import LineString, MultiLineString
cl = coast.intersection(box(-HALF, -HALF, HALF, HALF)).difference(box(-BODY, -BODY, BODY, BODY))
lines = [g for g in getattr(cl, 'geoms', [cl]) if g.geom_type == 'LineString' and g.length > 20]
pts = []; cnt = []
for g in lines:
    n = max(2, int(math.ceil(g.length / 18.0)) + 1)
    q = [g.interpolate(t, normalized=True) for t in np.linspace(0, 1, n)]
    cnt.append(n); pts += [v for p in q for v in (p.x, p.y)]
with gzip.open('assets/terrain/lazy/d03_ocoast.bin', 'wb', 9) as f:
    f.write(b'AZOC'); f.write(struct.pack('<4i', int(T), PX, N, len(layers))); f.write(index.tobytes()); f.write(b''.join(layers))
    f.write(struct.pack('<i', len(cnt))); f.write(np.array(cnt, np.int32).tobytes()); f.write(np.array(pts, np.float32).tobytes())
print('coast lines', len(cnt), 'pts', len(pts) // 2)
print('N', N, 'layers', len(layers))
