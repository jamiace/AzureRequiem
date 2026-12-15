# 45.98：第三關整張地圖（±64.8 km）的道路距離場＋市區鋪面，16 m 一格、64×64 格一塊，只存有東西的區塊
#   道路：Overture（ODbL）主要道路（三級路以上，寬至少 16 m 遊戲公尺），不畫長隧道
#   市區鋪面：Overture 建築的覆蓋密度（模糊後），扣掉公園／綠地／農地／水域
import sys, math, gzip, struct, os
import numpy as np, scipy.ndimage as nd, pyarrow.parquet as pq, shapely
from shapely import wkb, STRtree
from shapely.geometry import box, LineString
from shapely.ops import substring
import rasterio.features, rasterio.transform
sys.path.insert(0, '/home/user/src91/tools')
from build_d03_roads import W, WIDTH, bad_intervals, good_parts
HALF, CELL, T = 64800.0, 16.0, 64
N = int(math.ceil(2 * HALF / CELL)); NT = int(math.ceil(N / T)); N = NT * T
X0 = -HALF
print('grid', N, NT, flush=True)
KEEP = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
tr_g = lambda g: shapely.transform(g, lambda c: np.stack(W(c[:, 0], c[:, 1]), 1))
shapes = []
for r in pq.read_table('/home/user/geo/ov/seg.parquet').to_pylist():
    if r['subtype'] != 'road' or r['class'] not in KEEP: continue
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'LineString': continue
    w0 = WIDTH[r['class']]
    wr = [x['value'] for x in (r['width_rules'] or []) if x.get('value')]
    if wr: w0 = float(np.clip(max(wr) * 2.0, 6.0, 40.0))
    w0 = max(w0, 16.0)
    gw = tr_g(g)
    for a, b in good_parts(bad_intervals(r, g.length * 111320.0, (r['names'] or {}).get('primary') or '')):      # 橋／高架（build_d03_arena_viaducts.py 做成立體）、隧道不畫在地面
        seg = gw if (a <= 0 and b >= 1) else substring(gw, a, b, normalized=True)
        if seg.length < 1.0: continue
        shapes.append(seg.buffer(w0 / 2.0, quad_segs=4))
print('road parts', len(shapes), flush=True)
import os.path
if os.path.exists('/home/user/geo/aroad/dist.npy'): shapes = []
tree = STRtree(shapes)
FINE = 4.0; k = int(CELL / FINE); R = 8
dist = np.full((N, N), 255, np.uint8)
for tz in range(NT):
    for tx in range(NT):
        bx0 = X0 + tx * T * CELL - R * FINE; bz0 = X0 + tz * T * CELL - R * FINE
        fw = T * k + 2 * R
        q = tree.query(box(bx0, bz0, bx0 + fw * FINE, bz0 + fw * FINE))
        if len(q) == 0: continue
        m = rasterio.features.rasterize([(shapes[i], 1) for i in q], out_shape=(fw, fw), transform=rasterio.transform.from_origin(bx0, bz0, FINE, -FINE), fill=0, dtype='uint8').astype(bool)
        if not m.any(): continue
        sdf = np.where(m, -(nd.distance_transform_edt(m) * FINE - FINE * 0.5), nd.distance_transform_edt(~m) * FINE - FINE * 0.5)
        sl = sdf[R:R + T * k, R:R + T * k].reshape(T, k, T, k); c0 = k // 2 - 1
        v = sl[:, c0:c0 + 2, :, c0:c0 + 2].mean((1, 3))
        dist[tz * T:(tz + 1) * T, tx * T:(tx + 1) * T] = np.clip(np.round(np.clip(v, -16, 16) * 8 + 128), 0, 255).astype(np.uint8)
    if tz % 10 == 0: print('row', tz, flush=True)
if os.path.exists('/home/user/geo/aroad/dist.npy'): dist = np.load('/home/user/geo/aroad/dist.npy')
else: np.save('/home/user/geo/aroad/dist.npy', dist)
print('road cells', int((dist < 128).sum()), flush=True)
# 市區鋪面
tr16 = rasterio.transform.from_origin(X0, X0, CELL, -CELL)
B = pq.read_table('/home/user/geo/bld_arena.parquet', columns=['geometry']).column('geometry').to_pylist()
geoms = [tr_g(wkb.loads(b)) for b in B]
FN = 4      # 4 m 細格算覆蓋率 → 16 m
cov = np.zeros((N, N), np.float32); tq = STRtree(geoms)
SL = 2048   # 每條 2048 格（32 km）
for z0 in range(0, N, SL):
    zb0 = X0 + z0 * CELL
    q = tq.query(box(X0, zb0, X0 + N * CELL, zb0 + SL * CELL))
    if len(q) == 0: continue
    for x0 in range(0, N, SL):
        xb0 = X0 + x0 * CELL
        qq = tq.query(box(xb0, zb0, xb0 + SL * CELL, zb0 + SL * CELL))
        if len(qq) == 0: continue
        m = rasterio.features.rasterize([(geoms[i], 1) for i in qq], out_shape=(SL * 4, SL * 4), transform=rasterio.transform.from_origin(xb0, zb0, FN, -FN), fill=0, dtype='uint8')
        mm = m.reshape(SL, 4, SL, 4).mean((1, 3)); ez, ex = min(SL, N - z0), min(SL, N - x0)
        cov[z0:z0 + ez, x0:x0 + ex] = mm[:ez, :ex]
        del m
    print('cov', z0, flush=True)
den = nd.gaussian_filter(cov, 3.0)
urb = np.clip((den - 0.05) / 0.17, 0, 1)      # 45.98 第二輪：士林、內湖建築間仍是米黃 → 門檻放低
urb = urb * urb * (3 - 2 * urb)
# 扣掉綠地、農地、水域（Overture land_use；遊戲公尺內縮 4 m）
rm = []
for r in pq.read_table('/home/user/geo/ov/lu.parquet', columns=['subtype', 'geometry']).to_pylist():
    if r['subtype'] in ('park', 'recreation', 'agriculture', 'horticulture', 'golf', 'cemetery', 'protected', 'campground', 'managed'):
        g = wkb.loads(r['geometry'])
        if g.geom_type in ('Polygon', 'MultiPolygon'): rm.append(tr_g(g))
gm = rasterio.features.rasterize([(g, 1) for g in rm], out_shape=(N, N), transform=tr16, fill=0, dtype='uint8')
urb *= 1.0 - nd.gaussian_filter(gm.astype(np.float32), 1.0)
# 衛星底色明顯是植被（綠）的地方不鋪
s2 = np.load('/home/user/geo/s2_arena.npy', mmap_mode='r')
print('s2', s2.shape, flush=True)
L0, T0, res = 121.08, 25.48, 1 / 12000
LAT0, LON0, S = 25.178, 121.410, 2.0; COS0 = math.cos(math.radians(LAT0))
c = X0 + (np.arange(N) + 0.5) * CELL
col = ((LON0 + c / (111320.0 * COS0 * S)) - L0) / res - 0.5
row = (T0 - (LAT0 - c / (111320.0 * S))) / res - 0.5
Rr, Cc = np.meshgrid(row, col, indexing='ij')
bands = [nd.map_coordinates(nd.gaussian_filter(np.asarray(s2[i], np.float32), 0.8), [Rr, Cc], order=1, mode='nearest') for i in range(3)]
r_, g_, b_ = bands
green = np.clip(((g_ - np.maximum(r_, b_)) / np.maximum(g_, 1) - 0.10) / 0.10, 0, 1)      # 只扣真正的植被（市區的影像本來就偏綠）
urb *= 1.0 - 0.85 * green
urb8 = np.clip(np.round(urb * 255), 0, 255).astype(np.uint8)
print('urban cells', int((urb8 > 128).sum()), flush=True)
np.save('/home/user/geo/aroad/dist.npy', dist); np.save('/home/user/geo/aroad/urb.npy', urb8)
idx = np.full((NT, NT), 65535, np.uint16); tiles = []
for tz in range(NT):
    for tx in range(NT):
        d = dist[tz * T:(tz + 1) * T, tx * T:(tx + 1) * T]; u = urb8[tz * T:(tz + 1) * T, tx * T:(tx + 1) * T]
        if (d < 255).any() or (u > 3).any():
            idx[tz, tx] = len(tiles); tiles.append(np.stack([u, d], -1))
print('tiles', len(tiles), '/', NT * NT, flush=True)
raw = struct.pack('<4sHHII', b'AZR1', NT, NT, len(tiles), T) + idx.tobytes() + (np.stack(tiles).tobytes() if tiles else b'')
open('/home/user/geo/aroad/d03_aroads.bin.gz', 'wb').write(gzip.compress(raw, 9))
print('raw', len(raw), 'gz', os.path.getsize('/home/user/geo/aroad/d03_aroads.bin.gz'))
