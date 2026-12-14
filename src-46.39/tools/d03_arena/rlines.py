#!/usr/bin/env python3
"""46.03（使用者：外圍道路貼圖品質太差：虛線長短不齊、碎點、沒有柏油質感、路緣直接切到草地）：
  高精緻度範圍（roads.png）以外的三級路以上，改成貼著地形的立體路面（Viaducts 分塊建立），不再用 16 m 一格的地面貼圖畫標線。
  這裡從 Overture 道路匯出中心線：橋、高架、隧道段照 aroads.py 去掉（有立體模型），半寬與單向判斷同 amarks.py。
  輸出 'AZL1' + int32 線數 + 每條 [int32 點數, float32 半寬, 單向, 等級, 起點路口半徑, 終點路口半徑] + float32 x,z …
用法：rlines.py OUT.bin"""
import sys, os, math, struct
import numpy as np, pyarrow.parquet as pq, shapely
from shapely import wkb, STRtree
from shapely.geometry import box
from shapely.ops import substring
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from build_d03_roads import W, WIDTH, bad_intervals, good_parts
HALF = 64800.0
KEEP = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
CLS = {c: i for i, c in enumerate(KEEP)}
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'world'))
meta = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'world', 'd03RoadsMeta.ts')).read()
import re
m = dict(re.findall(r'(\w+): (-?[\d.]+)', meta))
FX0, FZ0 = float(m['x0']), float(m['z0']); FX1, FZ1 = FX0 + float(m['nx']) * float(m['cell']), FZ0 + float(m['nz']) * float(m['cell'])
FOCUS = box(FX0 + 24, FZ0 + 24, FX1 - 24, FZ1 - 24)      # 高精緻度範圍：roads.png 已經畫了（8 m 一格），立體路面從邊界內 24 m 接起
ARENA = box(-HALF, -HALF, HALF, HALF)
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
    w0 = max(w0, 16.0)
    for a, bb in good_parts(bad_intervals(r, g.length * 111320.0, (r['names'] or {}).get('primary') or '')):
        seg = gw if (a <= 0 and bb >= 1) else substring(gw, a, bb, normalized=True)
        if seg.length > 4: marked.append((seg, w0, r['class'] in ('motorway', 'trunk'), CLS[r['class']]))
lines = [x[0] for x in marked]
tree = STRtree(lines)
one = []; hwe = []
for k, (l, w, mot, _) in enumerate(marked):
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
out = []; tot = 0.0
def jr(p):
    k = (round(float(p[0]), 1), round(float(p[1]), 1))
    return endw[k] / 2 + 6 if deg.get(k, 0) >= 3 else (0.0 if deg.get(k, 0) <= 1 else -1.0)      # -1：只是兩段相接（同一條路分段），標線照畫
for k, (l, w, mot, cl) in enumerate(marked):
    g = l.intersection(ARENA).difference(FOCUS)
    parts = [g] if g.geom_type == 'LineString' else list(getattr(g, 'geoms', []))
    for p in parts:
        if p.geom_type != 'LineString' or p.length < 8: continue
        p = p.simplify(0.4)
        c = np.asarray(p.coords, np.float32)
        out.append((c, hwe[k], one[k], cl, jr(c[0]), jr(c[-1]))); tot += p.length
print('lines', len(out), 'km', round(tot / 1000), 'pts', sum(len(o[0]) for o in out))
with open(sys.argv[1], 'wb') as f:
    f.write(b'AZL1' + struct.pack('<i', len(out)))
    for c, hw, on, cl, j0, j1 in out: f.write(struct.pack('<i5f', len(c), hw, float(on), float(cl), j0, j1))
    for c, *_ in out: f.write(c.tobytes())
print('bytes', os.path.getsize(sys.argv[1]))
