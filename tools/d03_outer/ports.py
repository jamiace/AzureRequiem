#!/usr/bin/env python3
"""46.19：外圈（本體 ±64.8 km 以外）的港口設施 → src/world/d03Ports.ts
   - 防波堤（Overture infrastructure water/breakwater）、碼頭棧橋（pier）：線或面，遊戲座標。
   - 貨櫃場：Overture land_use 名稱含「櫃」的範圍（基隆港 東岸貨櫃儲運場、西岸南／北櫃場、陽明海運、中國貨櫃、台基…），
     沿範圍的長軸排 40 呎貨櫃格位（和 Port03 的堆場同一套格子：沿軸 14 × PORT_K、垂直 3 × PORT_K，每 5 × 17 格留通道）。
   - 岸橋：貨櫃場 150 m 內的真實岸線（outer_coast.py 存的 land_cut.wkb），每 110 m 一座，吊臂朝水面。
   需要：/home/user/geo/infra/infra.parquet、/home/user/geo/ports/<港>_land_use.parquet、/home/user/geo/ports/land_cut.wkb"""
import math, json, glob, numpy as np, pyarrow.parquet as pq
from shapely import wkb, transform
from shapely.geometry import box, Point, Polygon, LineString
from shapely.prepared import prep
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
HALF, BODY, PK = 194400.0, 64800.0, 2
P = lambda g: transform(g, lambda c: np.stack([(c[:, 0] - LON0) * KX, -(c[:, 1] - LAT0) * KZ], 1))
def outer(g):
    x0, z0, x1, z1 = g.bounds
    if x1 < -HALF or x0 > HALF or z1 < -HALF or z0 > HALF: return False
    return not (x0 >= -BODY and x1 <= BODY and z0 >= -BODY and z1 <= BODY)
R1 = lambda v: round(float(v), 1)
def flat(cs): return [R1(c) for xy in cs for c in xy]
bwl, bwp, pl, pp = [], [], [], []
for r in pq.read_table('/home/user/geo/infra/infra.parquet', columns=['subtype', 'class', 'geometry']).to_pylist():
    st, cl = r['subtype'], r['class']
    if not ((st == 'water' and cl == 'breakwater') or st == 'pier'): continue
    g = P(wkb.loads(r['geometry']))
    if not outer(g): continue
    for q in getattr(g, 'geoms', [g]):
        if q.geom_type == 'LineString':
            q = q.simplify(1.0)
            if q.length < 8: continue
            (bwl if st == 'water' else pl).append(flat(q.coords))
        elif q.geom_type == 'Polygon':
            q = q.simplify(1.0)
            if q.area < 30: continue
            ring = list(q.exterior.coords)[:-1]
            if Polygon(ring).exterior.is_ccw: ring = ring[::-1]
            (bwp if st == 'water' else pp).append(flat(ring))
print('breakwater lines', len(bwl), 'polys', len(bwp), 'pier lines', len(pl), 'polys', len(pp))
land = wkb.loads(open('/home/user/geo/ports/land_cut.wkb', 'rb').read()); pland = prep(land)
yards, cranes, flats = [], [], []
from shapely.ops import unary_union
coastband = land.boundary.buffer(160)
seen = set()
for f in sorted(glob.glob('/home/user/geo/ports/*_land_use.parquet')):
    for r in pq.read_table(f).to_pylist():
        nm = (r.get('names') or {}).get('primary') or ''
        if '櫃' not in nm or r['id'] in seen: continue
        seen.add(r['id'])
        g = P(wkb.loads(r['geometry']))
        if not outer(g) or g.geom_type != 'Polygon': continue
        mrr = g.minimum_rotated_rectangle; cs = list(mrr.exterior.coords)
        e = max([(cs[i], cs[i + 1]) for i in range(4)], key=lambda p: math.dist(p[0], p[1]))
        ax = math.degrees(math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0]))
        ax = ((ax + 90) % 180) - 90 + len(yards) * 1e-3      # 各場的軸角錯開一點（Port03.containerYard 用軸角分列）
        a = math.radians(ax); ux, uz, vx, vz = math.cos(a), math.sin(a), -math.sin(a), math.cos(a)
        c = g.centroid; cx, cz = c.x, c.y
        inner = prep(g.buffer(-8 * PK / 2))
        rad = math.sqrt(g.area) * 1.5 + 200
        cells = []
        for iv in range(-int(rad / (3 * PK)), int(rad / (3 * PK)) + 1):
            for iu in range(-int(rad / (14 * PK)), int(rad / (14 * PK)) + 1):
                if iv % 17 >= 14 or iu % 5 == 4: continue
                u, v = iu * 14 * PK, iv * 3 * PK
                x, z = cx + ux * u + vx * v, cz + uz * u + vz * v
                ok = all(inner.contains(Point(x + (ux * du + vx * dv) * PK, z + (uz * du + vz * dv) * PK)) for du, dv in ((-7, -1.5), (7, -1.5), (-7, 1.5), (7, 1.5)))
                if ok and pland.contains(Point(x, z)): cells += [iu, iv]
        if not cells: continue
        # 整平範圍：場內＋外推 40 m，加上場外 130 m 內、離岸 160 m 內的碼頭面（DEM 72 m 一格把後面的山抹到碼頭上：ROG 前的 Node 檢查岸橋站在 10～42 m 高的坡上）
        fz = unary_union([g.buffer(40), g.buffer(130).intersection(coastband)]).intersection(land).simplify(8)
        for q in getattr(fz, 'geoms', [fz]):
            if q.geom_type == 'Polygon' and q.area > 2000: flats.append(flat(list(q.exterior.coords)[:-1]))
        yards.append({'n': nm, 'ax': round(ax, 4), 'cx': R1(cx), 'cz': R1(cz), 'c': cells})
        # 岸橋：場外 150 m 內的岸線
        near = land.boundary.intersection(g.buffer(150)); cand = []
        for ln in getattr(near, 'geoms', [near]):
            if ln.geom_type != 'LineString' or ln.length < 80: continue
            n = int(ln.length // 110)
            for k in range(n):
                t = (k + 0.5) * ln.length / n
                p0, p1 = ln.interpolate(max(0, t - 15)), ln.interpolate(min(ln.length, t + 15)); p = ln.interpolate(t)
                dx, dz = p1.x - p0.x, p1.y - p0.y; l = math.hypot(dx, dz) or 1; nx, nz = dz / l, -dx / l
                if pland.contains(Point(p.x + nx * 25, p.y + nz * 25)): nx, nz = -nx, -nz      # 法線朝水面
                if pland.contains(Point(p.x + nx * 25, p.y + nz * 25)) or not pland.contains(Point(p.x - nx * 40, p.y - nz * 40)): continue      # 不是直的岸壁
                cand.append((g.distance(p), [R1(p.x - nx * 6), R1(p.y - nz * 6), round(math.atan2(nx, nz), 4)]))
        # 每個場最多 5 座（離場最近的岸壁；基隆港全港實際約二十來座）
        cand.sort(key=lambda t: t[0]); k = 0
        for d, q in cand:
            if k >= 5: break
            if any(math.hypot(o[0] - q[0], o[1] - q[1]) < 100 for o in cranes): continue
            cranes.append(q); k += 1
        print('yard', nm, len(cells) // 2, 'flats', len(flats), 'cells; cranes so far', len(cranes))
out = '/home/user/src91/src/world/d03Ports.ts'
with open(out, 'w') as fo:
    fo.write('// 46.19：tools/d03_outer/ports.py 產生（Overture infrastructure／land_use，OSM 貢獻者，ODbL）。外圈港口：防波堤、碼頭棧橋、貨櫃場格位、岸橋。遊戲座標。\n')
    fo.write('export const PORT_BW_LINES: number[][] = ' + json.dumps(bwl, separators=(',', ':')) + ';\n')
    fo.write('export const PORT_BW_POLYS: number[][] = ' + json.dumps(bwp, separators=(',', ':')) + ';\n')
    fo.write('export const PORT_PIER_LINES: number[][] = ' + json.dumps(pl, separators=(',', ':')) + ';\n')
    fo.write('export const PORT_PIER_POLYS: number[][] = ' + json.dumps(pp, separators=(',', ':')) + ';\n')
    fo.write('/** 貨櫃場：ax 長軸角（度）、(cx, cz) 格子原點、c = [iu, iv, …]（位置 = 原點 + 軸向 iu × 14 × PORT_K + 垂直 iv × 3 × PORT_K） */\n')
    fo.write('export const PORT_YARDS: { n: string; ax: number; cx: number; cz: number; c: number[] }[] = ' + json.dumps(yards, ensure_ascii=False, separators=(',', ':')) + ';\n')
    fo.write('/** 港區整平範圍（外圈地形壓到 5 m，外推 150 m 漸變；d03Outer.ts） */\n')
    fo.write('export const PORT_FLAT: number[][] = ' + json.dumps(flats, separators=(',', ':')) + ';\n')
    fo.write('/** 岸橋：[x, z, yaw]（局部 +z 朝水面） */\n')
    fo.write('export const PORT_CRANES: number[][] = ' + json.dumps(cranes, separators=(',', ':')) + ';\n')
import os; print('written', os.path.getsize(out))
