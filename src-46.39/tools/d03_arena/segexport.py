# 45.98：道路斷點檢查用：Overture 道路（遊戲座標）＋橋／隧道區段
import sys, json, numpy as np, pyarrow.parquet as pq
from shapely import wkb
sys.path.insert(0, '/home/user/src91/tools')
from build_d03_roads import W, WIDTH
out = []
for r in pq.read_table('/home/user/geo/ov/seg.parquet').to_pylist():
    if r['subtype'] != 'road' or r['class'] not in WIDTH: continue
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'LineString': continue
    c = np.asarray(g.coords); x, z = W(c[:, 0], c[:, 1])
    br, tu = [], []
    for f in (r['road_flags'] or []):
        v = f.get('values') or []; bt = list(f['between']) if f.get('between') else [0.0, 1.0]
        if 'is_bridge' in v: br.append(bt)
        if 'is_tunnel' in v: tu.append(bt)
    for rr in (r['level_rules'] or []):
        bt = list(rr['between']) if rr.get('between') else [0.0, 1.0]
        if rr['value'] > 0: br.append(bt)
        elif rr['value'] < 0: tu.append(bt)
    out.append({'c': r['class'], 'n': ((r['names'] or {}).get('primary') or ''), 'L': g.length * 111320.0, 'p': np.round(np.stack([x, z], 1), 1).ravel().tolist(), 'br': br, 'tu': tu})
json.dump(out, open('/home/user/geo/gap/segs.json', 'w'), ensure_ascii=False)
print(len(out))
