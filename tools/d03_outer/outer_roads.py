#!/usr/bin/env python3
"""46.09：外圈版（tools/d03_outer/outer_roads.py，由 d03_arena/rlines.py 改）。輸出 AZL2 = AZL1 每條多一個 float：是否為橋。
46.03（使用者：外圍道路貼圖品質太差：虛線長短不齊、碎點、沒有柏油質感、路緣直接切到草地）：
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
HALF = 194400.0; BODY = 64800.0
KEEP = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
CLS = {c: i for i, c in enumerate(KEEP)}
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'world'))
meta = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'world', 'd03RoadsMeta.ts')).read()
import re
m = dict(re.findall(r'(\w+): (-?[\d.]+)', meta))
FOCUS = box(-BODY, -BODY, BODY, BODY)      # 46.09：外圈（本體以外）
ARENA = box(-HALF, -HALF, HALF, HALF)
tr_g = lambda g: shapely.transform(g, lambda c: np.stack(W(c[:, 0], c[:, 1]), 1))
marked = []; deg = {}; endw = {}
for r in pq.read_table('/home/user/geo/outer/rd/seg_all.parquet').to_pylist():
    if r['subtype'] != 'road' or r['class'] not in WIDTH: continue
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'LineString': continue
    w0 = WIDTH[r['class']]
    wr = [x['value'] for x in (r['width_rules'] or []) if x.get('value')]
    if wr: w0 = float(np.clip(max(wr) * 2.0, 6.0, 40.0))
    gw = tr_g(g); c = np.asarray(gw.coords)
    for e in ((round(float(c[0, 0]), 1), round(float(c[0, 1]), 1)), (round(float(c[-1, 0]), 1), round(float(c[-1, 1]), 1))):
        deg[e] = deg.get(e, 0) + 1; endw[e] = max(endw.get(e, 0.0), w0)
    if r['class'] in KEEP: w0 = max(w0, 16.0); cl0 = CLS[r['class']]
    else:
        # 46.11：加「…街」。46.10：使用者要全國 10 m 以上道路。OSM/Overture 小路幾乎沒有寬度標記，
        # 改用名稱判斷：residential/unclassified 名稱是「…路」「…大道」（不含巷、弄）或「…橋」，或寬度標記 ≥10 m（真實）。
        if r['class'] not in ('residential', 'unclassified'): continue
        nm = ((r['names'] or {}).get('primary') or '').strip()
        big = bool(wr) and max(wr) >= 10.0
        named = bool(nm) and ('巷' not in nm) and ('弄' not in nm) and (nm.endswith('路') or '路' in nm[-4:] or '大道' in nm or nm.endswith('橋') or nm.endswith('街') or '大街' in nm)
        if not (big or named): continue
        w0 = float(np.clip(max(wr) * 2.0, 14.0, 24.0)) if big else 14.0; cl0 = -1
    # 46.09：外圈沒有立體橋、隧道：隧道段不畫；橋段照畫，但標記成橋（路面高度在兩端之間直線內插，不貼著河谷）
    tun = []; brg = []
    for f in (r['road_flags'] or []):
        v = f.get('values') or []; bt = tuple(f['between']) if f.get('between') else (0.0, 1.0)
        if 'is_tunnel' in v: tun.append(bt)
        if 'is_bridge' in v: brg.append(bt)
    for rr in (r['level_rules'] or []):
        bt = tuple(rr['between']) if rr.get('between') else (0.0, 1.0)
        if rr['value'] < 0: tun.append(bt)
        elif rr['value'] > 0: brg.append(bt)
    cuts = sorted(set([0.0, 1.0] + [x for iv in tun + brg for x in iv]))
    for a, bb in zip(cuts[:-1], cuts[1:]):
        if bb - a < 1e-6: continue
        m = (a + bb) / 2
        if any(t0 <= m <= t1 for t0, t1 in tun): continue
        isb = any(t0 <= m <= t1 for t0, t1 in brg)
        seg = gw if (a <= 0 and bb >= 1) else substring(gw, a, bb, normalized=True)
        if seg.length > 4: marked.append((seg, w0, r['class'] in ('motorway', 'trunk'), cl0, isb))
lines = [x[0] for x in marked]
tree = STRtree(lines)
one = []; hwe = []
for k, (l, w, mot, _, _b) in enumerate(marked):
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
for k, (l, w, mot, cl, isb) in enumerate(marked):
    g = l.intersection(ARENA).difference(FOCUS)
    parts = [g] if g.geom_type == 'LineString' else list(getattr(g, 'geoms', []))
    for p in parts:
        if p.geom_type != 'LineString' or p.length < 8: continue
        p = p.simplify(0.4)
        c = np.asarray(p.coords, np.float32)
        out.append((c, hwe[k], one[k], cl, jr(c[0]), jr(c[-1]), isb)); tot += p.length
print('lines', len(out), 'km', round(tot / 1000), 'pts', sum(len(o[0]) for o in out))
with open(sys.argv[1], 'wb') as f:
    f.write(b'AZL2' + struct.pack('<i', len(out)))
    for c, hw, on, cl, j0, j1, isb in out: f.write(struct.pack('<i6f', len(c), hw, float(on), float(cl), j0, j1, float(isb)))
    for c, *_ in out: f.write(c.tobytes())
print('bytes', os.path.getsize(sys.argv[1]))
