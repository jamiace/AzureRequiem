#!/usr/bin/env python3
"""46.13：機場（跑道、滑行道、停機坪）→ src/world/d03Airports.ts
資料：Overture base/infrastructure 2026-11-18（tools/d03_outer/fetch_infra.py → /home/user/geo/infra/infra.parquet）。
跑道寬（真實）：沒有寬度資料，照長度推定：>2500 m 60 m、>1500 m 45 m、其他 30 m；滑行道 23 m。遊戲座標＝真實 ×2。"""
import sys, os, math, json
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import box
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from build_d03_roads import W
HALF = 194400.0
def tr(coords):
    out = []
    for lon, lat in coords:
        x, z = W(lon, lat); out.append((round(float(x), 1), round(float(z), 1)))
    return out
def length(c): return sum(math.hypot(c[i + 1][0] - c[i][0], c[i + 1][1] - c[i][1]) for i in range(len(c) - 1))
rws, tws, aps, names, fields = [], [], [], [], []
for r in pq.read_table('/home/user/geo/infra/infra.parquet').to_pylist():
    if r['subtype'] != 'airport': continue
    g = wkb.loads(r['geometry'])
    c = r['class']
    if c in ('runway', 'stopway') and g.geom_type == 'LineString':
        p = tr(g.coords); L = length(p) / 2
        if L < 400: continue      # 模型機場、無人機場
        w = 60 if L > 2500 else (45 if L > 1500 else 30)
        rws.append({'p': p, 'w': w * 2, 'stop': c == 'stopway'})
    elif c == 'taxiway' and g.geom_type == 'LineString':
        p = tr(g.coords)
        if length(p) < 20: continue
        tws.append(p)
    elif c == 'apron' and g.geom_type == 'Polygon':
        if g.area * 1.2e10 < 2000: continue
        aps.append(tr(g.exterior.coords)[:-1])
    elif c in ('international_airport', 'airport', 'military_airport') and g.geom_type == 'Polygon':
        names.append({'n': (r['names'] or {}).get('primary'), 'c': tr([g.centroid.coords[0]])[0]})
        if g.area * 1.2e10 > 500000: fields.append(tr(g.exterior.coords)[:-1])
# 滑行道只留在有跑道的機場附近（6 km 內）
def near(p):
    return any(min(math.hypot(p[0][0] - q[0], p[0][1] - q[1]) for q in rw['p']) < 12000 for rw in rws)
tws = [t for t in tws if near(t)]; aps = [a for a in aps if near(a)]
print('runways', len(rws), [(round(length(r['p']) / 2), r['w'] // 2) for r in rws])
print('taxiways', len(tws), 'aprons', len(aps), 'airports', [n['n'] for n in names])
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'world', 'd03Airports.ts')
with open(out, 'w') as f:
    f.write('// 自動產生：tools/d03_outer/airports.py（Overture base/infrastructure 2026-11-18，© OpenStreetMap contributors, ODbL）\n')
    f.write('export interface D03Runway { p: number[]; w: number; stop: boolean }\n')
    f.write('export const D03_RUNWAYS: D03Runway[] = ' + json.dumps([{'p': [v for xy in r['p'] for v in xy], 'w': r['w'], 'stop': r['stop']} for r in rws], separators=(',', ':')) + ';\n')
    f.write('export const D03_TAXIWAYS: number[][] = ' + json.dumps([[v for xy in t for v in xy] for t in tws], separators=(',', ':')) + ';\n')
    f.write('export const D03_APRONS: number[][] = ' + json.dumps([[v for xy in a for v in xy] for a in aps], separators=(',', ':')) + ';\n')
with open(out, 'a') as f:
    f.write('/** 機場範圍（OSM aerodrome 外框，面積 >0.5 km²）：範圍內的 OSM 建築高度上限（新竹基地有一排沒有高度資料、被當成大樓的機堡） */\n')
    f.write('export const D03_AIRFIELDS: number[][] = ' + json.dumps([[v for xy in a for v in xy] for a in fields], separators=(',', ':')) + ';\n')
print('fields', len(fields))
print('bytes', os.path.getsize(out))
