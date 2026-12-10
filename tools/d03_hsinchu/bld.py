#!/usr/bin/env python3
"""46.40：新竹細部區建築 → <GEO>/newbld_hc.bin（同 outer_bld.py 的 newbld 格式：N、NP、點數、(高度 m, 種類, 亂數)、外形點）＋ bld_report.json
  外形：OSM 建築（way／relation；有 building:part 且分件有高度的，改用分件）＋ Overture 建築裡 OSM 沒有的（機器判釋外形，和 OSM 重疊 >30% 的不要）。
  高度（真實 m）：OSM height → building:levels×3.3＋1（＋屋頂層）→ Overture height／num_floors → 估計（依土地使用、類別、面積；全部列在報告）。
  水面上（build_dem.py 水面層）的不放；面積 < 20 m² 的不放。"""
import os, re, math, json, hashlib, struct, collections, numpy as np
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Polygon, Point, box
from shapely.strtree import STRtree
from shapely.prepared import prep
import cfg, osm
S = cfg.S
def hsh(s): return int(hashlib.md5((str(s) + '0').encode()).hexdigest()[:8], 16) / 4294967296.0
def num(v):
    if v is None: return None
    m = re.match(r'\s*([0-9]+(?:\.[0-9]+)?)', str(v)); return float(m.group(1)) if m else None
INNER = box(cfg.X0, cfg.Z0, cfg.X1, cfg.Z1)
_wq = np.load(os.path.join(cfg.GEO, 'water.npy')); W = (_wq > -32768) & (_wq / 4.0 > np.load(os.path.join(cfg.GEO, 'shaped.npy')))      # 看得到的水面（水位高於地面；外擴的岸邊兩格不算）
def wet(x, z):
    i = int((x - cfg.X0) / cfg.STEP + 0.5); j = int((z - cfg.Z0) / cfg.STEP + 0.5)
    return 0 <= i < W.shape[1] and 0 <= j < W.shape[0] and W[j, i]
E = osm.elements()
# 土地使用（估高度用）
LU = collections.defaultdict(list)
for e in E:
    t = e.get('tags', {})
    k = 'ind' if t.get('landuse') == 'industrial' else 'edu' if t.get('amenity') in ('university', 'college', 'school') else 'res' if t.get('landuse') == 'residential' else None
    if k and e['type'] in ('way', 'relation'):
        p = osm.area_of(e)
        if p is not None and p.intersects(INNER): LU[k].append(prep(p.buffer(0)))
def ctx(c):
    for k in ('ind', 'edu', 'res'):
        if any(p.contains(c) for p in LU[k]): return k
    return ''
def osm_h(t):
    h = num(t.get('height'))
    if h: return h, 'osm_height'
    lv = num(t.get('building:levels'))
    if lv: return lv * 3.3 + 1 + (num(t.get('roof:levels')) or 0) * 2.5, 'osm_levels'
    return None, None
B = []      # (poly, h, src, cls, id, ctx)
parts = []
for e in E:
    t = e.get('tags', {})
    if 'building:part' in t and e['type'] == 'way':
        if num(t.get('min_height')) or num(t.get('building:min_level')): continue
        p = osm.way_poly(e); h, s = osm_h(t)
        if p is not None and h: parts.append((p, h, s, e['id']))
PT = STRtree([p for p, *_ in parts]) if parts else None
for e in E:
    t = e.get('tags', {})
    if 'building' not in t or e['type'] not in ('way', 'relation') or t.get('building') in ('no', 'roof') and 'building:levels' not in t: continue
    if t.get('location') == 'underground' or t.get('layer', '0').startswith('-'): continue
    p = osm.area_of(e)
    if p is None or p.is_empty or not INNER.contains(p.centroid): continue
    if PT is not None:
        ii = PT.query(p); cov = sum(parts[i][0].intersection(p).area for i in ii)
        if cov > 0.5 * p.area:
            for i in ii:
                q, h, s, pid = parts[i]
                if p.contains(q.representative_point()): B.append((q, h, s + '_part', t.get('building'), 'w%d' % pid, ''))
            continue
    h, s = osm_h(t)
    B.append((p, h, s, t.get('building'), ('w' if e['type'] == 'way' else 'r') + str(e['id']), t.get('name', '')))
osm_tree = STRtree([b[0] for b in B]); n_osm = len(B)
ov = pq.read_table(os.path.join(cfg.GEO, 'ov', 'bld.parquet')).to_pylist()
dup = 0
for r in ov:
    src = (r['sources'] or [{}])[0].get('dataset', '')
    if src == 'OpenStreetMap' or r['is_underground']: continue
    g = wkb.loads(r['geometry'])
    for pg in ([g] if g.geom_type == 'Polygon' else list(getattr(g, 'geoms', []))):
        a = np.array(pg.exterior.coords); x, z = cfg.ll2g(a[:, 0], a[:, 1]); p = Polygon(np.stack([x, z], 1))
        if not p.is_valid: p = p.buffer(0)
        if p.is_empty or p.geom_type != 'Polygon' or not INNER.contains(p.centroid): continue
        if any(B[i][0].intersection(p).area > 0.3 * min(p.area, B[i][0].area) for i in osm_tree.query(p)): dup += 1; continue
        h = num(r['height']); s = 'ov_height' if h else None
        if not h and r['num_floors']: h = r['num_floors'] * 3.3 + 1; s = 'ov_floors'
        B.append((p, h, s, r['class'], r['id'], ''))
out = []; stat = collections.Counter(); est_ex = []; skip = collections.Counter()
for p, h, s, cls, bid, name in B:
    if p.geom_type != 'Polygon': p = max(getattr(p, 'geoms', [p]), key=lambda q: q.area)
    p = p.simplify(0.8)
    if p.is_empty or p.geom_type != 'Polygon': skip['bad'] += 1; continue
    ar = p.area / (S * S)
    if ar < 20: skip['small'] += 1; continue
    c = p.centroid
    if wet(c.x, c.y): skip['water'] += 1; continue
    cls = cls or ''; hr = hsh(bid); est = h is None
    if est:
        cx = ctx(c)
        if cls in ('industrial', 'factory', 'warehouse') or cx == 'ind':
            h = 30 + hr * 10 if ar > 20000 else 16 + hr * 8 if ar > 3000 else 9 + hr * 6 if ar > 300 else (2 + int(hr * 3)) * 3.3
            s = 'est_industrial'
        elif cls in ('silo', 'storage_tank'): h = 12 + hr * 8; s = 'est_tank'
        elif cls in ('greenhouse', 'shelter', 'carport', 'garage', 'roof', 'hut', 'shed'): h = 3.5 + hr * 1.5; s = 'est_small'
        elif cls in ('temple', 'church', 'shrine'): h = 7 + hr * 6; s = 'est_temple'
        elif cls in ('university', 'school', 'college') or cx == 'edu':
            h = ((2 + int(hr * 2)) if ar < 400 else (4 + int(hr * 4))) * 3.3 + 1; s = 'est_campus'
        elif cls in ('house', 'detached', 'semidetached_house', 'terrace'): h = (2 + int(hr * 3)) * 3.3 + 1; s = 'est_house'
        else:
            if ar < 70: h = (2 + int(hr * 3)) * 3.3
            elif ar < 250: h = (3 + int(hr * 3)) * 3.3
            elif ar < 900: h = (12 + int(hr * 12)) * 3.3 if hr > 0.82 and (cls in ('apartments', 'residential') or cx == 'res') else (4 + int(hr * 5)) * 3.3
            else: h = (14 + int(hr * 14)) * 3.3 if cls in ('apartments', 'residential') or cx == 'res' else 8 + hr * 10
            s = 'est_' + (cls or 'generic')
    h = float(min(h, 300.0)); stat[s] += 1
    kind = 2 if (cls in ('industrial', 'warehouse', 'factory') or (s == 'est_industrial' and ar > 1500)) else 3 if cls in ('silo', 'storage_tank') else 1 if h > 22 else 0
    ex = np.array(p.exterior.coords)[:-1].astype(np.float32)
    out.append((ex, h, kind, hr, est, name))
f = open(os.path.join(cfg.GEO, 'newbld_hc.bin'), 'wb')
f.write(struct.pack('<2i', len(out), sum(len(q[0]) for q in out)))
f.write(np.array([len(q[0]) for q in out], np.int32).tobytes())
f.write(np.array([[q[1], q[2], q[3]] for q in out], np.float32).tobytes())
for q in out: f.write(q[0].tobytes())
f.close()
named = [(q[5], round(q[1], 1), 'est' if q[4] else 'real') for q in out if q[5]]
rep = {'total': len(out), 'osm_candidates': n_osm, 'overture_dup_skipped': dup, 'skipped': dict(skip), 'height_source': dict(stat),
       'real_height': sum(v for k, v in stat.items() if not k.startswith('est')), 'estimated_height': sum(v for k, v in stat.items() if k.startswith('est')),
       'kinds': dict(collections.Counter(q[2] for q in out)), 'named': named}
json.dump(rep, open(os.path.join(cfg.GEO, 'bld_report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print({k: v for k, v in rep.items() if k != 'named'})
