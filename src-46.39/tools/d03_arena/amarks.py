#!/usr/bin/env python3
"""46.00（使用者：大馬路要有標線的道路貼圖，參考淡水、八里、三重的做法）：整張地圖 16 m 一格的道路標線資料，接在 d03_aroads.bin（AZR1）後面 → AZR2。
  每格 2 位元組（和 roadmark.png 同一套意義，只是 16 m 一格）：
    R = 到中心線的帶號距離 × 4 + 128（0 = 沒有標線）；G = 沿路距離 ÷ 64 m 的小數 × 128 取整 × 2 ＋ 單向車道（1）。
  路寬不另外存：著色器用 |中心線距離| − 到路緣的距離 算回來。標線範圍 = 路寬一半 + 20 m（16 m 格子內插時，路面上不會混到沒有標線的格子）。
  路口（3 條路以上的接點）附近不畫；橋、隧道不畫（橋面有自己的標線）。
用法：amarks.py IN_AZR1.bin OUT_AZR2.bin"""
import sys, os, math, gzip, struct
import numpy as np, pyarrow.parquet as pq, shapely
from shapely import wkb, STRtree
from shapely.geometry import Point
from shapely.ops import substring
import rasterio.features, rasterio.transform
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from build_d03_roads import W, WIDTH, bad_intervals, good_parts
HALF, CELL, T = 64800.0, 16.0, 64
KEEP = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
PER = 64.0
src, dst = sys.argv[1], sys.argv[2]
b = gzip.decompress(open(src, 'rb').read())
assert b[:4] == b'AZR1'
nt, _, n, t = struct.unpack('<HHII', b[4:16]); N = nt * t
tr_g = lambda g: shapely.transform(g, lambda c: np.stack(W(c[:, 0], c[:, 1]), 1))
marked = []; deg = {}; endw = {}
for r in pq.read_table('/home/user/geo/ov/seg.parquet').to_pylist():
    if r['subtype'] != 'road' or r['class'] not in WIDTH: continue
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'LineString': continue
    w0 = WIDTH[r['class']]
    wr = [x['value'] for x in (r['width_rules'] or []) if x.get('value')]
    if wr: w0 = float(np.clip(max(wr) * 2.0, 6.0, 40.0))
    gw = tr_g(g); c = np.asarray(gw.coords)
    for e in ((round(float(c[0, 0]), 1), round(float(c[0, 1]), 1)), (round(float(c[-1, 0]), 1), round(float(c[-1, 1]), 1))):
        deg[e] = deg.get(e, 0) + 1; endw[e] = max(endw.get(e, 0.0), w0)
    if r['class'] not in KEEP: continue
    w0 = max(w0, 16.0)      # 同 aroads.py
    for a, bb in good_parts(bad_intervals(r, g.length * 111320.0, (r['names'] or {}).get('primary') or '')):
        seg = gw if (a <= 0 and bb >= 1) else substring(gw, a, bb, normalized=True)
        if seg.length > 20: marked.append((seg, w0, r['class'] in ('motorway', 'trunk')))
lines = [m[0] for m in marked]
print('marked', len(lines), 'km', round(sum(l.length for l in lines) / 1000), flush=True)
tree = STRtree(lines)
# 單向：快速道路，或旁邊有平行的另一條（同 build_d03_roads.py marks()）
one = []; hwe = []
for k, (l, w, mot) in enumerate(marked):
    if (w >= 36.0 or w < 28.0) and not mot: one.append(False); hwe.append(w / 2); continue
    par = mot; dmin = 1e9
    for tt in (0.25, 0.5, 0.75):
        pm = l.interpolate(tt, normalized=True); pa = l.interpolate(max(0, tt * l.length - 5)); pb = l.interpolate(min(l.length, tt * l.length + 5))
        tv = np.array([pb.x - pa.x, pb.y - pa.y]); tv /= (np.linalg.norm(tv) + 1e-9)
        for j in tree.query(pm.buffer(w * 1.6)):
            if j == k: continue
            o = lines[j]; dd = o.distance(pm)
            if not (w * 0.25 < dd < w * 1.25) or marked[j][1] > 30.0 or marked[j][1] < 28.0: continue
            so = o.project(pm); qa = o.interpolate(max(0, so - 5)); qb = o.interpolate(min(o.length, so + 5))
            ov = np.array([qb.x - qa.x, qb.y - qa.y]); ov /= (np.linalg.norm(ov) + 1e-9)
            if abs(float(tv @ ov)) > 0.906: par = True; dmin = min(dmin, dd)
    one.append(par); hwe.append(min(w / 2, dmin / 2 + 0.5))
print('one-way', sum(one), flush=True)
X0 = -HALF
tr = rasterio.transform.from_origin(X0, X0, CELL, -CELL)
R = np.zeros((N, N), np.uint8); G = np.zeros((N, N), np.uint8)
STRIP = 1024
for z0 in range(0, N, STRIP):
    zb = X0 + z0 * CELL
    q = tree.query(shapely.box(X0, zb - 60, X0 + N * CELL, zb + STRIP * CELL + 60))
    if len(q) == 0: continue
    SH = min(STRIP, N - z0)
    cand = rasterio.features.rasterize([(lines[i].buffer(marked[i][1] / 2 + 20, quad_segs=2), 1) for i in q], out_shape=(SH, N), transform=rasterio.transform.from_origin(X0, zb, CELL, -CELL), fill=0, dtype='uint8', all_touched=True).astype(bool)
    jz, ix = np.nonzero(cand)
    if not len(jz): continue
    px = X0 + (ix + 0.5) * CELL; pz = zb + (jz + 0.5) * CELL
    pts = shapely.points(px, pz)
    pi, li = tree.query_nearest(pts, all_matches=False)
    L = np.array(lines, dtype=object)[li]
    s = shapely.line_locate_point(L, pts[pi]); d = shapely.distance(L, pts[pi])
    a = shapely.get_coordinates(shapely.line_interpolate_point(L, np.maximum(s - 1.0, 0)))
    bq = shapely.get_coordinates(shapely.line_interpolate_point(L, s + 1.0))
    tx, tz = bq[:, 0] - a[:, 0], bq[:, 1] - a[:, 1]
    cr = tx * (pz[pi] - a[:, 1]) - tz * (px[pi] - a[:, 0])
    off = np.where(cr >= 0, d, -d)
    hw = np.array([m[1] / 2 for m in marked])[li]
    keep = d < hw + 20
    # 46.00：兩條路的路面在 16 m 格子裡混在一起（雙向分隔的兩條路靠很近、匝道併入）：這一格也在另一條路的路面上（中心線距離小於那條路的半寬 + 1 m）→ 不畫標線（不然會畫出亂的箭頭、斜線）
    HW = np.array([m[1] / 2 for m in marked])
    qi, qj = tree.query(pts[pi], predicate='dwithin', distance=40.0)
    other = qj != li[qi]
    qi, qj = qi[other], qj[other]
    if len(qi):
        dd = shapely.distance(np.array(lines, dtype=object)[qj], pts[pi][qi])
        hit = dd < HW[qj] + 1
        bad = np.zeros(len(pi), bool); bad[qi[hit]] = True
        keep &= ~bad
    rr = np.clip(np.round(off * 4 + 128), 1, 255).astype(np.uint8)
    ph = (np.floor((s % PER) / PER * 128) % 128).astype(np.uint8)
    gg = ph * 2 + np.array(one, np.uint8)[li]
    zz = jz[pi][keep] + z0; xx = ix[pi][keep]
    R[zz, xx] = rr[keep]; G[zz, xx] = gg[keep]
    print('strip', z0, int(keep.sum()), flush=True)
# 路口
jn = [(Point(k).buffer(endw[k] / 2 + 10, quad_segs=4), 1) for k, v in deg.items() if v >= 3 and abs(k[0]) < HALF and abs(k[1]) < HALF]
for z0 in range(0, N, STRIP):
    SH = min(STRIP, N - z0)
    jm = rasterio.features.rasterize(jn, out_shape=(SH, N), transform=rasterio.transform.from_origin(X0, X0 + z0 * CELL, CELL, -CELL), fill=0, dtype='uint8', all_touched=True).astype(bool)
    R[z0:z0 + SH][jm] = 0
print('mark cells', int((R > 0).sum()), flush=True)
idx2 = np.full((nt, nt), 65535, np.uint16); mt = []
for tz in range(nt):
    for tx in range(nt):
        r_ = R[tz * t:(tz + 1) * t, tx * t:(tx + 1) * t]
        if (r_ > 0).any(): idx2[tz, tx] = len(mt); mt.append(np.stack([r_, G[tz * t:(tz + 1) * t, tx * t:(tx + 1) * t]], -1))
print('mark tiles', len(mt), flush=True)
out = b'AZR2' + b[4:] + struct.pack('<I', len(mt)) + idx2.tobytes() + (np.stack(mt).tobytes() if mt else b'')
open(dst, 'wb').write(gzip.compress(out, 9))
print('gz', os.path.getsize(dst))
