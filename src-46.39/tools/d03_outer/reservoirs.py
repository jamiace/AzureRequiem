#!/usr/bin/env python3
"""46.18：石門、翡翠水庫水面＋壩。step1：Overture base/water（fetch_water.py）與 infrastructure（fetch_infra.py）的水庫面、壩線
→ /home/user/geo/res/{poly.json, samp.f32}；跑 tools/node/res_ground.ts 取地面高；step2 寫 src/world/d03Reservoirs.ts"""
import sys, json, math, struct, numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Polygon, Point
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
def W(c): return [((lo - LON0) * KX, -(la - LAT0) * KZ) for lo, la in c]
D = '/home/user/geo/res/'
RES = {'shimen': '石門水庫', 'houchi': '後池', 'feitsui': '翡翠水庫'}
DAMS = {'shimen': '石門大壩', 'feitsui': '大壩', 'feitsui2': '副壩'}
if sys.argv[1] == '1':
    t = pq.read_table('/home/user/geo/infra/water_res.parquet').to_pylist()
    out = {'res': {}, 'dam': {}}
    for r in t:
        nm = (r['names'] or {}).get('primary')
        for k, v in RES.items():
            if nm == v and r['subtype'] == 'reservoir':
                g = wkb.loads(r['geometry']); p = Polygon(W(g.exterior.coords)).simplify(4.0)
                out['res'][k] = [list(map(lambda v: round(v, 1), q)) for q in p.exterior.coords[:-1]]
                out['res'][k + '_holes'] = [[list(map(lambda v: round(v, 1), q)) for q in Polygon(W(h.coords)).simplify(4.0).exterior.coords[:-1]] for h in g.interiors if Polygon(W(h.coords)).area > 4000]
    ti = pq.read_table('/home/user/geo/infra/infra.parquet', columns=['class', 'names', 'geometry', 'bbox']).to_pylist()
    for r in ti:
        nm = (r['names'] or {}).get('primary'); b = r['bbox']
        for k, v in DAMS.items():
            if nm == v and r['class'] == 'dam' and 121.2 < b['xmin'] < 121.6:
                g = wkb.loads(r['geometry'])
                cs = list(g.coords) if g.geom_type == 'LineString' else list(g.exterior.coords)
                out['dam'][k] = {'type': g.geom_type, 'pts': [list(map(lambda v: round(v, 1), q)) for q in W(cs)]}
    json.dump(out, open(D + 'poly.json', 'w'), ensure_ascii=False)
    # 取樣點：每個水庫面內 40 m 格 + 壩線兩側
    pts = []
    for k in RES:
        P = Polygon(out['res'][k]); x0, z0, x1, z1 = P.bounds
        for x in np.arange(x0, x1, 40.0):
            for z in np.arange(z0, z1, 40.0):
                if P.contains(Point(x, z)): pts.append((x, z))
        out['res'][k + '_n'] = len(pts)
    json.dump(out, open(D + 'poly.json', 'w'), ensure_ascii=False)
    np.array(pts, np.float32).tofile(D + 'samp.f32')
    print({k: len(v) for k, v in out['res'].items() if not k.endswith('_n') and not k.endswith('_holes')}, {k: (v['type'], len(v['pts'])) for k, v in out['dam'].items()}, 'samples', len(pts))
if sys.argv[1] == '2':
    o = json.load(open(D + 'poly.json')); g = np.fromfile(D + 'ground.f32', np.float32); P = np.fromfile(D + 'samp.f32', np.float32).reshape(-1, 2)
    res = []; s = 0
    for k in RES:
        e = o['res'][k + '_n']; poly = Polygon(o['res'][k]); ext = poly.exterior
        d = np.array([ext.distance(Point(*p)) for p in P[s:e]]); a = g[s:e]; s = e
        m = d > 200 if (d > 200).sum() > 50 else d > 60
        lv = round(float(np.median(a[m])), 1)      # 水位＝離岸 200 m 以上取樣點的地面高中位數（高程資料在水庫是水面）
        LV = json.load(open('tools/d03_shimen/levels.json'))      # 46.22：石門細部區的水位（Copernicus 水面：石門 243 m、後池 136 m 真實）；畫面高度＝原始 + 14
        if k in LV: lv = LV[k] + 14
        res.append({'name': k, 'level': lv, 'p': [v for q in o['res'][k] for v in q], 'holes': [[v for q in h for v in q] for h in o['res'][k + '_holes']]})
    sh = o['dam']['shimen']['pts']
    dams = [
        {'name': 'feitsui', 'kind': 'arch', 'res': 2, 'crest': res[2]['level'] + 4, 'pts': [v for q in o['dam']['feitsui']['pts'] for v in q], 'ext': 0},
        # 副壩（OSM「副壩」）沿線地面低到壩頂下 240 m（遊戲），不像副壩，位置不確定 → 不做
        {'name': 'shimen', 'kind': 'fill', 'res': 0, 'crest': res[0]['level'] + 14, 'pts': [v for q in sh[13:18] for v in q], 'ext': 1},
    ]
    with open('src/world/d03Reservoirs.ts', 'w') as f:
        f.write('/** 由 tools/d03_outer/reservoirs.py 產生（46.18）。不要手動修改。Overture Maps base/water、infrastructure（OSM，ODbL）的水庫水面與壩線，遊戲座標（水平 ×2）；level＝畫面高度（水面）。 */\n')
        f.write('export interface D03Res { name: string; level: number; p: number[]; holes: number[][] }\n')
        f.write('export interface D03Dam { name: string; kind: "arch" | "gravity" | "fill"; res: number; crest: number; pts: number[]; ext: number }\n')
        f.write('export const D03_RES: D03Res[] = ' + json.dumps(res, separators=(',', ':')) + ';\n')
        f.write('export const D03_DAMS: D03Dam[] = ' + json.dumps(dams, separators=(',', ':')) + ';\n')
    print([(r['name'], r['level'], len(r['p']) // 2, len(r['holes'])) for r in res])
