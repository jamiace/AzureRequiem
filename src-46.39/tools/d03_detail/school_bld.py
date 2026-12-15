#!/usr/bin/env python3
"""46.14（導演：福和國中、永和國中的建築要照實際）：細部區（121.42–121.54E、24.99–25.09N：永和、中和、板橋、三重、五股）
校園（OSM amenity=school/kindergarten）裡的建築，OSM 沒標樓層的不再用隨機高度（原本可能變成 20 層以上的大樓），改成：
  體育館/活動中心/禮堂 13 m；迴廊/警衛室/傳達室/回收場/司令台/車棚等 4 m；其他校舍 4 層（14.2 m）。有標樓層的照樓層（每層 3.3 m＋1）。
用法：step1 → node tools/node/d03_ground_at.ts /home/user/geo/schoolb → step2（直接改 assets/terrain/lazy/d03_struct.bin 的高度）"""
import sys, math, numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Point, Polygon
from shapely.strtree import STRtree
OUT = '/home/user/geo/schoolb/'
SP = '/home/user/src91/assets/terrain/lazy/d03_struct.bin'
LAT0, LON0, S = 25.178, 121.410, 2.0
K = 111320.0 * math.cos(math.radians(LAT0)) * S
def W(lon, lat): return ((np.asarray(lon) - LON0) * K, -(np.asarray(lat) - LAT0) * 111320.0 * S)
def LL(x, z): return x / K + LON0, LAT0 - z / (111320.0 * S)
b = bytearray(open(SP, 'rb').read())
nb, nbp, nl = np.frombuffer(b, np.int32, 3, 4); o = 20
cnt = np.frombuffer(b, np.int32, nb, o); o += nb * 4
info_off = o; info = np.frombuffer(b, np.float32, nb * 4, o).reshape(-1, 4).copy(); o += nb * 16
org = np.frombuffer(b, np.float32, nb * 2, o).reshape(-1, 2); o += nb * 8
q = np.frombuffer(b, np.int16, nbp * 2, o).reshape(-1, 2)
st = np.concatenate([[0], np.cumsum(cnt)[:-1]])
def pts(i): return org[i] + q[st[i]:st[i] + cnt[i]] * 0.25
lu = pq.read_table('/home/user/geo/detail/land_use.parquet', columns=['class', 'geometry']).to_pylist()
schools = []
for r in lu:
    if r['class'] not in ('school', 'kindergarten'): continue
    g = wkb.loads(r['geometry'])
    for p in ([g] if g.geom_type == 'Polygon' else list(g.geoms)):
        ex = np.array(p.exterior.coords); x, z = W(ex[:, 0], ex[:, 1]); schools.append(Polygon(np.stack([x, z], 1)).buffer(0))
sch = STRtree(schools)
ob = pq.read_table('/home/user/geo/detail/building.parquet', columns=['geometry', 'height', 'num_floors', 'names', 'class']).to_pylist()
obg = []
for r in ob:
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'Polygon': g = max(g.geoms, key=lambda t: t.area) if hasattr(g, 'geoms') else g
    c = g.centroid; x, z = W(c.x, c.y); obg.append(Point(float(x), float(z)))
otree = STRtree(obg)
x0, z0 = W(121.42, 25.09); x1, z1 = W(121.54, 24.99)
sel = np.where((org[:, 0] > x0) & (org[:, 0] < x1) & (org[:, 1] > z0) & (org[:, 1] < z1))[0]
todo = []; SOLAR = []
for i in sel:
    P = pts(i); c = Point(float(P[:, 0].mean()), float(P[:, 1].mean()))
    inS = any(schools[j].contains(c) for j in sch.query(c))
    # 對到 OSM 建築（重心 4 m 內最近的一棟）
    best = None
    for j in otree.query(c.buffer(4.0)):
        d = obg[j].distance(c)
        if d < 4.0 and (best is None or d < best[0]): best = (d, j)
    if best is None: continue
    r = ob[best[1]]
    if r['height']: continue
    nm = ((r['names'] or {}).get('primary') or '') if r['names'] else ''
    if not inS:
        # 46.14：國民運動中心（永和：地上 7 層，室內球場、泳池樓層較高，每層約 5 m）
        if '國民運動中心' in nm: todo.append((i, (float(r['num_floors']) if r['num_floors'] else 7.0) * 5.0 + 1.0))
        # 新北市工商展覽中心：OSM 標 1 層，實際是 3 層挑高展覽館（約 20 m），屋頂鋪滿太陽能板（SportsFields03 畫）
        # （展覽中心在高精緻範圍，建築由 build_d03_struct.py 產生、高度已是 20 m；屋頂太陽能板見 sports.py 的 SOLAR_IDX）
        continue
    if r['num_floors']: h = float(r['num_floors']) * 3.3 + 1.0
    elif any(k in nm for k in ('體育館', '活動中心', '禮堂', '風雨')): h = 13.0
    elif any(k in nm for k in ('迴廊', '警衛', '傳達', '回收', '司令台', '車棚', '水塔', '廁所')) or r['class'] in ('roof', 'shed', 'carport'): h = 4.0
    else: h = 4 * 3.3 + 1.0
    todo.append((i, h))
print('school buildings matched', len(todo))
if sys.argv[1] == 'step1':
    nodes = np.concatenate([pts(i) for i, h in todo]).astype(np.float32)
    nodes.tofile(OUT + 'nodes.f32'); np.save(OUT + 'todo.npy', np.array(todo))
else:
    g = np.fromfile(OUT + 'ground.f32', np.float32); k = 0; ch = 0
    for i, h in todo:
        G = g[k:k + cnt[i]]; k += cnt[i]
        old = info[i, 1]; info[i, 0] = G.min() - 1; info[i, 1] = h + (G.max() - G.min()) + 1; info[i, 2] = 0
        if abs(info[i, 1] - old) > 0.5: ch += 1
    b[info_off:info_off + nb * 16] = info.astype(np.float32).tobytes()
    open(SP, 'wb').write(bytes(b)); print('changed', ch)
    import json
    json.dump([{'top': float(info[i, 0] + info[i, 1]), 'pts': pts(i).astype(float).tolist()} for i in SOLAR], open(OUT + 'solar.json', 'w'))
    print('solar roofs', len(SOLAR))
