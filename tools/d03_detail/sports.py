#!/usr/bin/env python3
"""46.14（導演：福和國中、永和國中的操場要做出來）：大台北本體（±64.8 km）所有運動場地面。
資料：Overture base/land_use（OSM leisure=track/pitch/playground、sport=*）＋ base/water swimming_pool，
先跑 tools/d03_outer/fetch_detail.py base/land_use 121.09,24.887,121.73,25.469 body_land_use（water 同）。
輸出 assets/terrain/lazy/d03_sports.bin（gzip）：'AZS1' n，每筆 12 個 float32
 (kind, nRing, cx, cz, cos, sin, hl, hw, p1, p2, p3, layer)，接著每圈 int32 點數＋點（遊戲 x,z float32）。
 hl/hw/p* 是真實公尺（遊戲 = 真實 × 2）；局部座標 u 沿長軸、v 沿短軸。
kind：0 跑道 1 足球/草地 2 籃球 3 網球 4 排球 5 棒壘球 6 遊樂場 7 游泳池 8 一般硬地球場 9 溜冰場 10 羽球 11 校園鋪面
layer：0 校園鋪面、1 跑道、2 球場/泳池/遊樂場
"""
import math, struct, gzip, sys, numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Polygon, MultiPolygon
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = math.cos(math.radians(LAT0))
LIM = 64600.0
def W(lon, lat): return ((np.asarray(lon) - LON0) * 111320.0 * COS0 * S, -(np.asarray(lat) - LAT0) * 111320.0 * S)
D = '/home/user/geo/detail/'
lu = pq.read_table(D + 'body_land_use.parquet', columns=['class', 'source_tags', 'geometry', 'surface']).to_pylist()
wa = pq.read_table(D + 'body_water.parquet', columns=['class', 'geometry']).to_pylist()

def polys(g):
    return [g] if g.geom_type == 'Polygon' else list(g.geoms) if g.geom_type == 'MultiPolygon' else []
def togame(p):
    ex = np.array(p.exterior.coords); x, z = W(ex[:, 0], ex[:, 1])
    holes = []
    for r in p.interiors:
        a = np.array(r.coords); hx, hz = W(a[:, 0], a[:, 1]); holes.append(np.stack([hx, hz], 1))
    q = Polygon(np.stack([x, z], 1), holes)
    if not q.is_valid: q = q.buffer(0)
    return q
def frame(q):
    r = q.minimum_rotated_rectangle
    c = np.array(r.exterior.coords)[:4]
    e1 = c[1] - c[0]; e2 = c[2] - c[1]
    l1, l2 = np.hypot(*e1), np.hypot(*e2)
    if l1 >= l2: ax, L, Wd = e1 / max(l1, 1e-6), l1, l2
    else: ax, L, Wd = e2 / max(l2, 1e-6), l2, l1
    ctr = c.mean(0)
    return ctr, ax, L / S / 2, Wd / S / 2, q.area / max(1e-6, L * Wd)
def kind_of(cls, tags, surf, hl, hw):
    sp = (dict(tags or []).get('sport') or '').split(';')[0].strip()
    if cls == 'track': return 0
    if cls == 'playground': return 6
    if sp in ('basketball',): return 2
    if sp in ('tennis', 'paddle_tennis', 'padel'): return 3
    if sp in ('volleyball', 'beachvolleyball'): return 4
    if sp in ('baseball', 'softball'): return 5
    if sp in ('soccer', 'american_football', 'rugby', 'rugby_union', 'field_hockey', 'futsal'): return 1
    if sp in ('roller_skating', 'skating', 'skateboard'): return 9
    if sp in ('badminton', 'badmington', 'table_tennis'): return 10
    if sp in ('athletics', 'running'): return 0 if hl > 25 else 1
    if hl > 32: return 1 if surf != 'recreation_paved' else 8
    if 9 < hl < 22 and 5 < hw < 14: return 2       # 沒標運動、籃球場大小（台灣學校最常見）
    return 8
out = []
tracks = []
def add(kind, q, layer, p=(0, 0, 0)):
    if q.is_empty: return
    for pp in polys(q):
        if pp.area < 40: continue
        ctr, ax, hl, hw, fill = frame(pp)
        if abs(ctr[0]) > LIM or abs(ctr[1]) > LIM: continue
        rings = [np.array(pp.exterior.coords)[:-1]] + [np.array(r.coords)[:-1] for r in pp.interiors if Polygon(r).area > 30]
        pr = p
        if kind == 0:
            # 跑道：有內洞（只畫環狀）→ 跑道寬＝外框與內洞短軸差；否則依大小推估（6～8 道）
            B = 0.0
            if len(rings) > 1:
                ih = Polygon(rings[1]).minimum_rotated_rectangle; ci = np.array(ih.exterior.coords)[:4]
                B = 99.0      # 46.14：有內洞＝整圈都是跑道（ROG：原本內側剩一條綠色月牙）
            pr = (B, p[1], 0)
        if kind == 5:
            # 棒球：本壘＝最接近直角、兩側邊最長的頂點；方向＝兩邊的角平分線
            ring = rings[0]; n = len(ring); best = None
            for i in range(n):
                a, b, c = ring[i - 1], ring[i], ring[(i + 1) % n]
                v1, v2 = a - b, c - b; l1, l2 = np.hypot(*v1), np.hypot(*v2)
                if l1 < 1 or l2 < 1: continue
                ang = math.degrees(math.acos(max(-1, min(1, float(np.dot(v1, v2) / l1 / l2)))))
                sc = min(l1, l2) * (1 if 65 < ang < 115 else 0.2)
                if best is None or sc > best[0]: best = (sc, b, (v1 / l1 + v2 / l2))
            if best is not None:
                hb = best[1] - ctr; d = best[2] / max(1e-6, np.hypot(*best[2]))
                hu, hv = float(np.dot(hb, ax)) / S, float(hb[0] * -ax[1] + hb[1] * ax[0]) / S
                du, dv = float(np.dot(d, ax)), float(d[0] * -ax[1] + d[1] * ax[0])
                pr = (hu, hv, math.atan2(dv, du))
        out.append((kind, ctr, ax, hl, hw, pr, layer, rings))
        if kind == 0: tracks.append((pp, len(out) - 1))
for r in lu:
    cls = r['class']
    if cls not in ('track', 'pitch', 'playground', 'school', 'kindergarten', 'pedestrian', 'plaza'): continue
    g = wkb.loads(r['geometry'])
    for p in polys(g):
        q = togame(p)
        if q.is_empty: continue
        if cls in ('pedestrian', 'plaza'):      # 46.14：廣場鋪面（例：五股工商展覽中心前的半圓形廣場）
            if q.area / (S * S) < 80000: add(11, q, 0)
            continue
        if cls in ('school', 'kindergarten'):
            if q.area / (S * S) > 60000: continue
            add(11, q, 0); continue
        ctr, ax, hl, hw, fill = frame(q if q.geom_type == 'Polygon' else max(polys(q), key=lambda t: t.area))
        k = kind_of(cls, r['source_tags'], r['surface'], hl, hw)
        add(k, q, 1 if k == 0 else 2)
for r in wa:
    if r['class'] != 'swimming_pool': continue
    for p in polys(wkb.loads(r['geometry'])): add(7, togame(p), 2)
# 46.14（使用者：五股中港大排要做出來）：中港大排（OSM 只有中心線）→ 每段一塊沿線方向的長方形（真實寬 24 m：水面 18 m、兩側混凝土護岸 3 m）
CH_HW = 3.0      # 實際（衛星參考）：堤防間是草地，中間細水道約 5～6 m
for r in pq.read_table(D + 'body_water.parquet', columns=['names', 'geometry']).to_pylist():
    nm = ((r['names'] or {}).get('primary') or '') if r['names'] else ''
    if nm != '中港大排': continue
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'LineString': continue
    c = np.array(g.coords); x, z = W(c[:, 0], c[:, 1]); P = np.stack([x, z], 1)
    for a, b in zip(P[:-1], P[1:]):
        d = b - a; L = float(np.hypot(*d))
        if L < 1: continue
        ax = d / L; nv = np.array([-ax[1], ax[0]]); e = CH_HW * S
        a2, b2 = a - ax * e * 0.5, b + ax * e * 0.5
        ring = np.array([a2 + nv * e, b2 + nv * e, b2 - nv * e, a2 - nv * e])
        ctr = (a + b) / 2
        out.append((12, ctr, ax, (L / S + CH_HW) / 2, CH_HW, (0, 0, 0), 2, [ring]))
# 堤防之間的草地（OSM river 面，原本整片是水，zhonggang_dry.py 已改成陸地）
for r in pq.read_table(D + 'body_water.parquet', columns=['id', 'geometry']).to_pylist():
    if r['id'] == '2244fa85-d051-3308-9344-8785b4ae1e47':
        for p in polys(wkb.loads(r['geometry'])): add(13, togame(p), 1)
# 46.14：新北市工商展覽中心屋頂的太陽能板（衛星參考：整片屋頂鋪滿）。d03_struct.bin 第 35932 棟（高精緻範圍，屋頂高 = 基底＋高度）
SOLAR_IDX = [35932]
_sb = open('/home/user/src91/assets/terrain/lazy/d03_struct.bin', 'rb').read()
_nb, _nbp = np.frombuffer(_sb, np.int32, 2, 4); _o = 20
_cnt = np.frombuffer(_sb, np.int32, _nb, _o); _o += _nb * 4
_inf = np.frombuffer(_sb, np.float32, _nb * 4, _o).reshape(-1, 4); _o += _nb * 16
_org = np.frombuffer(_sb, np.float32, _nb * 2, _o).reshape(-1, 2); _o += _nb * 8
_q = np.frombuffer(_sb, np.int16, _nbp * 2, _o).reshape(-1, 2); _st = np.concatenate([[0], np.cumsum(_cnt)[:-1]])
for i in SOLAR_IDX:
    ring = _org[i] + _q[_st[i]:_st[i] + _cnt[i]] * 0.25
    q = Polygon(ring).buffer(-3.0)      # 女兒牆內縮 1.5 m（真實）
    for pp in polys(q):
        ctr, ax, hl, hw, fill = frame(pp)
        out.append((14, ctr, ax, hl, hw, (float(_inf[i, 0] + _inf[i, 1]), 0, 0), 2, [np.array(pp.exterior.coords)[:-1]]))
# 跑道內有球場 → 內圈不畫自己的足球線（p2=1）
from shapely.strtree import STRtree
pitchesQ = [Polygon(o[7][0]) for o in out if o[0] in (1, 8) ]
if pitchesQ:
    tr = STRtree(pitchesQ)
    for pp, i in tracks:
        for j in tr.query(pp):
            if pitchesQ[j].intersection(pp).area > 0.5 * pitchesQ[j].area:
                k, ctr, ax, hl, hw, pr, layer, rings = out[i]; out[i] = (k, ctr, ax, hl, hw, (pr[0], 1, 0), layer, rings); break
# 46.14（ROG：河濱網球場重疊的多邊形互相閃爍）：同一層重疊的場地，小塊（單面球場）優先，大塊扣掉小塊
for L in (2, 0):
    idxs = sorted([i for i, o in enumerate(out) if o is not None and o[6] == L], key=lambda i: Polygon(out[i][7][0], out[i][7][1:]).area)
    polysL = {}; done = []
    tr2 = None
    acc = []
    for i in idxs:
        k, ctr, ax, hl, hw, pr, layer, rings = out[i]
        P = Polygon(rings[0], rings[1:]).buffer(0)
        if acc:
            t = STRtree([a for a in acc])
            hit = [acc[j] for j in t.query(P) if acc[j].intersects(P)]
            if hit:
                from shapely.ops import unary_union
                P2 = P.difference(unary_union(hit))
                if P2.area < 0.15 * P.area: out[i] = None; continue
                if P2.area < 0.98 * P.area:
                    big = max(polys(P2), key=lambda t: t.area) if P2.geom_type != 'Polygon' else P2
                    rs = [np.array(big.exterior.coords)[:-1]] + [np.array(r.coords)[:-1] for r in big.interiors if Polygon(r).area > 30]
                    out[i] = (k, ctr, ax, hl, hw, pr, layer, rs)
        acc.append(P)
out = [o for o in out if o is not None]
import collections
print('features', len(out), collections.Counter(o[0] for o in out))
b = bytearray(b'AZS1') + struct.pack('<i', len(out))
for k, ctr, ax, hl, hw, pr, layer, rings in out:
    b += struct.pack('<12f', k, len(rings), ctr[0], ctr[1], ax[0], ax[1], hl, hw, pr[0], pr[1], pr[2], layer)
    for rg in rings:
        b += struct.pack('<i', len(rg)) + np.asarray(rg, np.float32).tobytes()
open('/home/user/src91/assets/terrain/lazy/d03_sports.bin', 'wb').write(gzip.compress(bytes(b), 9, mtime=0))
print('bytes', len(b))
