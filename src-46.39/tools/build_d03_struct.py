#!/usr/bin/env python3
"""
第三關的人造結構（第 45.26 版）：淡水、八里、林口、關渡一帶的真實建築外形、高架道路與橋梁、淡江大橋。
先跑 build_map_d03.py（.tmp/d03_height.npy、d03_fine.npy）。

資料來源（.tmp/geo/，用 fetch_ov.py、fetch_bld.py 從 Overture Maps 2026-11-18.0 下載）：
  - 道路：Overture Maps transportation（OpenStreetMap 衍生，ODbL）：is_bridge 旗標與 level（立體層）→ 高架路段
  - 建築：Overture Maps buildings（ODbL）：OpenStreetMap 與 Shi et al. 2023 東亞建築資料（doi:10.5281/zenodo.8174931，CC BY 4.0）
輸出：
  assets/terrain/lazy/d03_struct.bin   建築（外形多邊形、高度、種類）與高架道路（中心線、橋面高度、寬度、種類）
  src/world/d03Bridge.ts               淡江大橋的主橋資料（橋軸、主塔位置；真實尺寸見檔內說明）
"""
import os, json, math, re, struct, hashlib
import numpy as np
import scipy.ndimage as nd
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import LineString, Polygon, MultiPolygon, Point
from shapely.ops import substring, unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = os.path.join(ROOT, '.tmp'); GEO = os.path.join(TMP, 'geo')
LAT0, LON0 = 25.178, 121.410
S = 2.0
COS0 = math.cos(math.radians(LAT0))
GRID = 72.0; HALF = 64800.0
meta_ts = open(os.path.join(ROOT, 'src', 'world', 'islandData_d03.ts'), encoding='utf8').read()
FM = json.loads(re.search(r'D03_META = (\{.*?\});', meta_ts).group(1))['fine']
# 高精緻度範圍（導演：淡水、八里、林口、關渡）：經緯度
FOCUS = (121.33, 121.51, 25.03, 25.22)      # 45.28：東界 121.50 → 121.51（三重區沿河的部分）
FOCUS_BLD_E = 121.50
# 45.28（導演：國際會議中心取代三重聯合醫院）：醫院院區中心（遊戲座標）半徑 150 m 內不放建築（任務線放會議中心模型）
CONF_C, CONF_R = (16230.0, 26105.0), 150.0      # 這條線以東的建築只收三重區裡的（對岸的台北市不收）


def W(lon, lat):
    return ((np.asarray(lon) - LON0) * 111320.0 * COS0 * S, -(np.asarray(lat) - LAT0) * 111320.0 * S)


H = np.load(os.path.join(TMP, 'd03_height.npy')).astype(np.float64)
FINE = np.load(os.path.join(TMP, 'd03_fine.npy')).astype(np.float64)


def hsigned(x, z):
    x = np.asarray(x, np.float64); z = np.asarray(z, np.float64)
    out = nd.map_coordinates(H, [(z + HALF) / GRID, (x + HALF) / GRID], order=1, mode='nearest')
    fx1 = FM['x0'] + (FM['nx'] - 1) * FM['step']; fz1 = FM['z0'] + (FM['nz'] - 1) * FM['step']
    inF = (x >= FM['x0']) & (x <= fx1) & (z >= FM['z0']) & (z <= fz1)
    if np.any(inF):
        out = np.where(inF, nd.map_coordinates(FINE, [(z - FM['z0']) / FM['step'], (x - FM['x0']) / FM['step']], order=1, mode='nearest'), out)
    return out


def visual(h):
    h = np.asarray(h, np.float64); t = np.clip(h / 8, 0, 1); s = t * t * (3 - 2 * t)
    return np.where(h < 0, np.maximum(-120, 1.5 + h * 1.6), h + 1.5 + 12.5 * s)


def ground(x, z):
    return np.maximum(0.0, visual(hsigned(x, z)))


def hsh(s, k=0):
    return int(hashlib.md5((s + str(k)).encode()).hexdigest()[:8], 16) / 4294967296.0


# ======================================================================= 高架道路
# 第 45.27 版【提案】：寬度也照「外形放大 2 倍」（原本用真實寬度，在放大 2 倍的地圖上看起來只有一半寬，和淡江大橋的橋面也接不起來）
ROAD_W = {'motorway': 25.0, 'trunk': 25.0, 'primary': 28.0, 'secondary': 22.0, 'tertiary': 18.0}
RAIL_W = {'light_rail': 18.0, 'subway': 21.0, 'rail': 22.0}
LEVEL_H = {1: 9.0, 2: 16.0, 3: 23.0}
GRADE = 0.028          # 引道坡度（遊戲的水平距離放大 2 倍：真實約 5.6%）
DJ_NAME = '淡江大橋'
DJ_DECK = 27.0
# 第 45.27 版：關渡大橋（中路式五孔連續鋼繫拱橋，主橋 539 m、寬 19 m）。主橋那一段（OpenStreetMap 的「關渡大橋」、長 400 m 以上）main = 3、寬 38（19 m × 2）
GD_NAME = '關渡大橋'
GD_DECK = 30.0         # 【提案】橋面離水 15 m × 2
GD_W = 38.0         # 淡江大橋主橋的橋面高（橋下淨空 20 m＋鋼箱梁）
DJ_CAMBER = 5.0        # 主橋中段再拱高（豎曲線）【提案】
DJ_STEP = 12.0         # 主橋斷面的取樣間距（m）
DJ_PYLON_H = 422.8     # 主塔高：真實 211.4 m × 2【提案】（主跨被放大 2 倍，塔高照比例才像真的橋；要改回真實高度只改這個數字）


def intervals(rules, pred):
    out = []
    for r in rules or []:
        if not pred(r): continue
        b = r.get('between')
        out.append((0.0, 1.0) if not b else (float(b[0]), float(b[1])))
    return out


def merge_iv(iv):
    iv = sorted(iv); out = []
    for a, b in iv:
        if out and a <= out[-1][1] + 1e-6: out[-1] = (out[-1][0], max(out[-1][1], b))
        else: out.append((a, b))
    return out


def roads():
    rows = pq.read_table(os.path.join(GEO, 'segments.parquet')).to_pylist()
    lo0, lo1, la0, la1 = FOCUS
    subs = []           # (LineString 經緯度, kind, width, level, name)
    ground_nodes = set()
    allends = {}
    cyc = []            # 淡江大橋兩側的人行／自行車道（整條都是橋、長度 > 1 km）
    for r in rows:
        b = r['bbox']
        if b['xmax'] < lo0 or b['xmin'] > lo1 or b['ymax'] < la0 or b['ymin'] > la1: continue
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'LineString': continue
        cls = r['class']
        if r['subtype'] == 'road' and cls == 'cycleway' and g.length * 111320 > 1000 and 121.405 < b['xmin'] and b['xmax'] < 121.425 and 25.163 < b['ymin'] and b['ymax'] < 25.182:
            fl = r['road_flags'] or []
            if any('is_bridge' in (f.get('values') or []) and not f.get('between') for f in fl): cyc.append(g)
        if r['subtype'] == 'road': W0 = ROAD_W.get(cls)
        elif r['subtype'] == 'rail': W0 = RAIL_W.get(cls)
        else: W0 = None
        key = lambda c: (round(c[0], 6), round(c[1], 6))
        ends = [key(g.coords[0]), key(g.coords[-1])]
        br = intervals(r['road_flags'], lambda f: 'is_bridge' in (f.get('values') or []))
        lv = [(iv, rr['value']) for rr in (r['level_rules'] or []) for iv in intervals([rr], lambda x: x['value'] >= 1)]
        el = merge_iv(br + [iv for iv, _ in lv])
        # 每個端點：有沒有接到地面的路（不是高架的部分）
        for k, e in enumerate(ends):
            at = 0.0 if k == 0 else 1.0
            onEl = any(a - 1e-6 <= at <= b + 1e-6 for a, b in el)
            allends.setdefault(e, []).append(onEl and W0 is not None)
        if W0 is None or not el: continue
        nm = (r['names'] or {}).get('primary') or ''
        L = g.length
        for a, b in el:
            if (b - a) * L * 111320 < 60: continue       # 太短的橋（涵洞、小溪）不做
            sl = substring(g, a, b, normalized=True)
            if sl.length <= 0: continue
            levs = [v for (iv, v) in lv if iv[0] <= (a + b) / 2 <= iv[1]]
            lev = max(levs) if levs else 1
            subs.append({'g': sl, 'kind': 0 if r['subtype'] == 'road' else 1, 'w': W0, 'lev': lev, 'name': nm, 'cls': cls,
                         'ga': a > 1e-6, 'gb': b < 1 - 1e-6})
    # 端點只接到「非高架」的路 → 落地
    for s in subs:
        c0 = (round(s['g'].coords[0][0], 6), round(s['g'].coords[0][1], 6)); c1 = (round(s['g'].coords[-1][0], 6), round(s['g'].coords[-1][1], 6))
        s['ga'] = s['ga'] or not any(allends.get(c0, [False]))
        s['gb'] = s['gb'] or not any(allends.get(c1, [False]))
    # ---- 取樣成節點（每 24 m 一點），共用端點合併，從落地點算「沿路到地面的距離」
    nodes = {}; npos = []; adj = []
    def nid(x, z):
        k = (round(x / 2.0), round(z / 2.0))
        if k not in nodes:
            nodes[k] = len(npos); npos.append((x, z)); adj.append([])
        return nodes[k]
    lines = []
    for s in subs:
        lon, lat = np.array(s['g'].coords).T
        x, z = W(lon, lat)
        seg = np.hypot(np.diff(x), np.diff(z)); Lw = seg.sum()
        if Lw < 100: continue
        n = max(2, int(math.ceil(Lw / 24.0)) + 1)
        t = np.linspace(0, Lw, n); cum = np.concatenate([[0], np.cumsum(seg)])
        xs = np.interp(t, cum, x); zs = np.interp(t, cum, z)
        ids = [nid(xs[0], zs[0])] + [len(npos) + i for i in range(n - 2)] + [None]
        for i in range(1, n - 1): npos.append((xs[i], zs[i])); adj.append([])
        ids[-1] = nid(xs[-1], zs[-1])
        for i in range(n - 1):
            d = float(np.hypot(xs[i + 1] - xs[i], zs[i + 1] - zs[i]))
            adj[ids[i]].append((ids[i + 1], d)); adj[ids[i + 1]].append((ids[i], d))
        lines.append((s, ids))
    N = len(npos)
    P = np.array(npos); gnd = ground(P[:, 0], P[:, 1])
    tgt = np.zeros(N)
    for s, ids in lines:
        T = DJ_DECK if DJ_NAME in s['name'] else GD_DECK if GD_NAME in s['name'] else LEVEL_H.get(min(3, max(1, s['lev'])), 9.0)
        for i in ids: tgt[i] = max(tgt[i], T)
    import heapq
    dist = np.full(N, 1e9); pq_ = []
    for s, ids in lines:
        for flag, i in ((s['ga'], ids[0]), (s['gb'], ids[-1])):
            if flag and dist[i] > 0: dist[i] = 0; heapq.heappush(pq_, (0.0, i))
    while pq_:
        d, i = heapq.heappop(pq_)
        if d > dist[i]: continue
        for j, w in adj[i]:
            if d + w < dist[j]: dist[j] = d + w; heapq.heappush(pq_, (d + w, j))
    above = np.minimum(tgt, GRADE * dist)
    # 橋面的絕對高度：地面沿路平滑（橋面不跟著每個起伏），再加上離地高度；至少離地 2 m（引道起點除外）
    deck = gnd + above
    for it in range(30):           # 沿著圖平滑（只平滑高架的部分）
        nd_ = deck.copy()
        for i in range(N):
            if dist[i] <= 0 or not adj[i]: continue
            nd_[i] = 0.5 * deck[i] + 0.5 * np.mean([deck[j] for j, _ in adj[i]])
        deck = np.maximum(nd_, gnd + np.minimum(above, 2.5 + 0 * above))
        deck = np.where(dist <= 0, gnd, deck)
    out = []; mains = []
    for s, ids in lines:
        isMain = DJ_NAME in s['name'] and s['g'].length * 111320 > 900
        if isMain:        # 主橋的兩條車道：中段拱高（兩端不動，和引橋的高度一致）
            xy = P[ids]; cum = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]); u = cum / cum[-1]
            for i, uu in zip(ids, u): deck[i] += DJ_CAMBER * math.sin(math.pi * uu) ** 2
    for s, ids in lines:
        isMain = DJ_NAME in s['name'] and s['g'].length * 111320 > 900
        pts = [(P[i, 0], P[i, 1], deck[i], gnd[i]) for i in ids]
        isGD = GD_NAME in s['name'] and s['g'].length * 111320 > 400
        out.append({'kind': s['kind'], 'w': GD_W if isGD else s['w'], 'pts': pts, 'main': 2 if isMain else 3 if isGD else (1 if DJ_NAME in s['name'] else 0)})
        if isMain: mains.append(np.array(pts))
    print('elevated lines', len(out), 'nodes', N, 'km', sum(np.hypot(*np.diff(np.array([p[:2] for p in o['pts']]).T, axis=1)).sum() for o in out) / 1000)
    return out, mains, [np.stack(W(*np.array(c.coords).T), 1) for c in cyc]


# ======================================================================= 建築
def sanchong_ll():
    """45.28：三重區的行政區界（Overture Maps divisions，經緯度）"""
    for r in pq.read_table(os.path.join(GEO, 'divisions.parquet')).to_pylist():
        if ((r['names'] or {}).get('primary') or '') == '三重區' and r['subtype'] == 'locality': return wkb.loads(r['geometry'])
    raise RuntimeError('no 三重區')


def infill(bl, lines):
    """
    45.28（導演：整個三重區要完整化、精緻化）：OpenStreetMap／東亞建築資料在三重區只蓋到約兩成的地面（真實是密集的市區）。
      街廓（區界 − 道路 − 水域 − 公園、運動場、學校操場等開放空間 − 高架道路 − 地標）裡沒有建築的空地，照街廓的方向排上一格一格的建築：
      臨街（離街廓邊 34 m 以內）是 4～6 樓的公寓（每棟 14 × 16 m 真實），街廓內部兩兩併成 7～15 樓的大樓。【提案】樓層、棟距
    """
    import shapely
    from shapely.affinity import rotate
    from shapely.geometry import box as sbox
    tr = lambda g: shapely.transform(g, lambda c: np.stack(W(c[:, 0], c[:, 1]), 1))
    SCw = tr(sanchong_ll())
    sb = SCw.bounds
    rm = []
    sys_path = os.path.dirname(os.path.abspath(__file__))
    import sys; sys.path.insert(0, sys_path)
    from build_d03_roads import WIDTH
    for r in pq.read_table(os.path.join(GEO, 'segments.parquet'), columns=['subtype', 'class', 'geometry', 'bbox']).to_pylist():
        if r['subtype'] not in ('road', 'rail'): continue
        b = r['bbox']
        if b['xmax'] < 121.46 or b['xmin'] > 121.51 or b['ymax'] < 25.035 or b['ymin'] > 25.1: continue
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'LineString': continue
        w = 8.0 if r['subtype'] == 'rail' else WIDTH.get(r['class'] or 'unknown')
        if w is None: continue      # 人行步道、小徑（地面上也沒有畫）
        rm.append(tr(g).buffer(w / 2 + 3.0, quad_segs=2))
    for t in ('base_water.parquet', 'base_land_use.parquet'):
        for r in pq.read_table(os.path.join(GEO, t), columns=['subtype', 'class', 'geometry', 'bbox']).to_pylist():
            b = r['bbox']
            if b['xmax'] < 121.46 or b['xmin'] > 121.51 or b['ymax'] < 25.035 or b['ymin'] > 25.1: continue
            if t == 'base_land_use.parquet' and r['subtype'] in ('residential', 'developed', 'medical', 'religious', 'military', 'construction'): continue
            g = wkb.loads(r['geometry'])
            if g.geom_type in ('Polygon', 'MultiPolygon'): rm.append(tr(g).buffer(4.0))
            elif g.geom_type in ('LineString', 'MultiLineString'): rm.append(tr(g).buffer(12.0))
    for l in lines:
        P = np.array(l['pts'], np.float64).reshape(-1, 4)
        if P[:, 0].max() < sb[0] - 100 or P[:, 0].min() > sb[2] + 100 or P[:, 1].max() < sb[1] - 100 or P[:, 1].min() > sb[3] + 100: continue
        rm.append(LineString(P[:, :2]).buffer(l['w'] / 2 + 6.0, quad_segs=2))
    try:
        src_ = open(os.path.join(ROOT, 'src', 'world', 'd03Landmarks.ts'), encoding='utf8').read()
        for k, arr in re.findall(r'(\w+): (\[[-0-9.,\s]+\])', src_):
            v = json.loads(arr)
            if len(v) >= 6 and len(v) % 2 == 0: rm.append(Polygon(np.array(v, np.float64).reshape(-1, 2)).buffer(10.0))
    except Exception as e: print('landmarks?', e)
    rm.append(Point(*CONF_C).buffer(CONF_R + 8.0))
    free = SCw.buffer(-4.0).difference(unary_union(rm))
    ex = [Polygon(b[0]).buffer(3.0) for b in bl if sb[0] - 50 < b[0][0, 0] < sb[2] + 50 and sb[1] - 50 < b[0][0, 1] < sb[3] + 50]
    exU = unary_union(ex)
    print('infill: free', round(free.area / 1e6, 2), 'km² (game), existing', len(ex), flush=True)
    blocks = [g for g in (free.geoms if hasattr(free, 'geoms') else [free]) if g.area > 900]
    LA, LD = 28.0, 32.0          # 一格：沿街 28 m × 進深 32 m（真實 14 × 16 m）
    out = []
    for bi, blk in enumerate(blocks):
        mr = blk.minimum_rotated_rectangle
        c = np.array(mr.exterior.coords)[:4]
        e = [c[1] - c[0], c[2] - c[1]]; k = 0 if np.hypot(*e[0]) >= np.hypot(*e[1]) else 1
        ang = math.degrees(math.atan2(e[k][1], e[k][0]))
        cen = blk.centroid
        lb = rotate(blk, -ang, origin=cen)            # 街廓轉到軸向
        bnd = lb.boundary
        x0, z0, x1, z1 = lb.bounds
        nxl, nzl = int((x1 - x0) // LA) + 1, int((z1 - z0) // LD) + 1
        ox, oz = x0 + ((x1 - x0) - nxl * LA) / 2, z0 + ((z1 - z0) - nzl * LD) / 2
        exR = rotate(exU.intersection(blk.buffer(5)), -ang, origin=cen) if exU.intersects(blk) else None
        ok = {}
        for i in range(nxl):
            for j in range(nzl):
                cell = sbox(ox + i * LA, oz + j * LD, ox + (i + 1) * LA, oz + (j + 1) * LD)
                a = cell.intersection(lb)
                if a.area < cell.area * 0.7: continue
                if exR is not None and cell.intersects(exR) and cell.intersection(exR).area > cell.area * 0.08: continue
                ok[(i, j)] = bnd.distance(cell.centroid)
        used = set(); placed = []
        def emit(poly, floors, seed):
            poly = poly.intersection(lb)      # 不越過街廓（道路、開放空間）
            if poly.geom_type == 'MultiPolygon': poly = max(poly.geoms, key=lambda q: q.area)
            if poly.geom_type != 'Polygon' or poly.area < 120: return
            poly = poly.simplify(0.8)
            placed.append(poly)
            pw = rotate(poly, ang, origin=cen)
            out.append((pw, floors, seed))
        for (i, j), d in sorted(ok.items()):
            if (i, j) in used: continue
            hr = hsh('fill%d_%d_%d' % (bi, i, j))
            if d > 34 and all((i + a, j + b) in ok and (i + a, j + b) not in used and ok[(i + a, j + b)] > 30 for a in (0, 1) for b in (0, 1)):
                for a in (0, 1):
                    for b in (0, 1): used.add((i + a, j + b))
                emit(sbox(ox + i * LA + 3, oz + j * LD + 3, ox + (i + 2) * LA - 3, oz + (j + 2) * LD - 3), 7 + int(hr * 9), hr)
            else:
                used.add((i, j))
                emit(sbox(ox + i * LA + 1.2, oz + j * LD + 1.5, ox + (i + 1) * LA - 1.2, oz + (j + 1) * LD - 1.5), 4 + int(hr * 3), hr)
        # 第二輪：剩下的窄條（大格放不下的地方）用小格（真實 7 × 8 m 的透天、3～5 樓）補
        occ = shapely.make_valid(unary_union([shapely.make_valid(q) for q in placed + ([exR] if exR is not None else [])]).buffer(1.5)) if (placed or exR is not None) else None
        SA, SD = 14.0, 16.0
        for i in range(int((x1 - x0) // SA) + 1):
            for j in range(int((z1 - z0) // SD) + 1):
                cell = sbox(x0 + i * SA, z0 + j * SD, x0 + (i + 1) * SA, z0 + (j + 1) * SD)
                if cell.intersection(lb).area < cell.area * 0.65: continue
                if occ is not None and cell.intersects(occ) and cell.intersection(occ).area > cell.area * 0.1: continue
                hr = hsh('fill2_%d_%d_%d' % (bi, i, j))
                emit(sbox(x0 + i * SA + 0.8, z0 + j * SD + 0.8, x0 + (i + 1) * SA - 0.8, z0 + (j + 1) * SD - 0.8), 3 + int(hr * 3), hr)
    res = []
    for pw, floors, hr in out:
        exr = np.array(pw.exterior.coords)[:-1]
        gp = ground(exr[:, 0], exr[:, 1])
        if hsigned(np.array([pw.centroid.x]), np.array([pw.centroid.y]))[0] < 0.5: continue
        hgt = floors * 3.3 + 1.0
        res.append((exr.astype(np.float32), float(gp.min()) - 1.0, float(hgt + gp.max() - gp.min() + 1.0), 1 if hgt > 22 else 0, hr, ''))
    print('infill buildings', len(res), flush=True)
    return res


def buildings():
    rows = pq.read_table(os.path.join(GEO, 'buildings2.parquet')).to_pylist()
    lo0, lo1, la0, la1 = FOCUS
    SC = sanchong_ll()
    out = []
    for r in rows:
        b = r['bbox']
        if b['xmax'] < lo0 or b['xmin'] > lo1 or b['ymax'] < la0 or b['ymin'] > la1: continue
        g = wkb.loads(r['geometry'])
        if (b['xmin'] + b['xmax']) / 2 > FOCUS_BLD_E and not SC.contains(g.centroid): continue
        _cx, _cz = W(g.centroid.x, g.centroid.y)
        if math.hypot(float(_cx) - CONF_C[0], float(_cz) - CONF_C[1]) < CONF_R: continue
        polys = [g] if g.geom_type == 'Polygon' else list(g.geoms) if g.geom_type == 'MultiPolygon' else []
        for p in polys:
            ring = np.array(p.exterior.coords)[:-1]
            if len(ring) < 3: continue
            x, z = W(ring[:, 0], ring[:, 1])
            pw = Polygon(np.stack([x, z], 1))
            if not pw.is_valid: pw = pw.buffer(0)
            if pw.is_empty or pw.geom_type != 'Polygon': continue
            pw = pw.simplify(0.8)
            area_real = pw.area / (S * S)
            if area_real < 25: continue
            cls = r['class'] or ''
            hr = hsh(r['id'])
            if r['height']: hgt = float(r['height'])
            elif r['num_floors']: hgt = float(r['num_floors']) * 3.3 + 1.0
            else:
                if cls in ('industrial', 'warehouse', 'factory', 'hangar'): hgt = 9 + hr * 8
                elif cls in ('silo', 'storage_tank'): hgt = 14 + hr * 8
                elif cls in ('greenhouse', 'shelter', 'roof', 'carport', 'garage'): hgt = 3.5 + hr * 1.5
                elif cls in ('temple', 'church'): hgt = 7 + hr * 6
                elif area_real < 70: hgt = (2 + int(hr * 3)) * 3.3
                elif area_real < 250: hgt = (3 + int(hr * 4)) * 3.3
                elif area_real < 900:
                    hgt = (4 + int(hr * 6)) * 3.3
                    if cls in ('apartments', 'residential', '') and hr > 0.55: hgt = (12 + int(hr * 14)) * 3.3
                else:
                    hgt = (4 + int(hr * 4)) * 3.3 if cls in ('school', 'university', 'commercial', 'retail', 'hospital') else (14 + int(hr * 14)) * 3.3 if cls in ('apartments', 'residential') else 8 + hr * 10
            # 大面積、沒有分類的（工廠、倉庫、港區設施）
            if not cls and area_real > 3000 and not r['height'] and not r['num_floors']: hgt = 10 + hr * 9
            kind = 2 if cls in ('industrial', 'warehouse', 'factory', 'hangar') or (not cls and area_real > 3000) else 3 if cls in ('silo', 'storage_tank') else 1 if hgt > 22 else 0
            # 圓形（油槽、筒倉）
            circ = 4 * math.pi * pw.area / max(1e-6, pw.length ** 2)
            if circ > 0.85 and area_real > 150 and cls in ('silo', 'storage_tank', '', 'industrial'): kind = 3; hgt = max(hgt, 12 + hr * 6)
            c = pw.centroid
            gs = ground(np.array([c.x]), np.array([c.y]))[0]
            hs = hsigned(np.array([c.x]), np.array([c.y]))[0]
            if hs < -0.5: continue
            ex = np.array(pw.exterior.coords)[:-1]
            # 坡地：底部取外形各點最低的地面（埋進地裡），高度加上高低差
            gp = ground(ex[:, 0], ex[:, 1]); base = float(gp.min()) - 1.0; extra = float(gp.max() - gp.min())
            out.append((ex.astype(np.float32), base, float(hgt + extra + 1.0), kind, hr, (r['roof_shape'] or '')))
    print('buildings', len(out))
    return out


def main():
    lines, mains, cyc = roads()
    bl = buildings()
    bl = bl + infill(bl, lines)
    # ---- 寫出 d03_struct.bin
    with open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_struct.bin'), 'wb') as f:
        f.write(b'AZS1' + struct.pack('<4i', len(bl), sum(len(b[0]) for b in bl), len(lines), sum(len(l['pts']) for l in lines)))
        f.write(np.array([len(b[0]) for b in bl], np.int32).tobytes())
        f.write(np.array([[b[1], b[2], b[3], b[4]] for b in bl], np.float32).tobytes())
        for b in bl: f.write(b[0].astype('<f4').tobytes())
        f.write(np.array([[len(l['pts']), l['kind'], l['w'], l['main']] for l in lines], np.float32).tobytes())
        for l in lines: f.write(np.array(l['pts'], np.float32).tobytes())
    print('struct bin', os.path.getsize(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_struct.bin')))
    # ---- 淡江大橋主橋：沿 OpenStreetMap 的兩條車道中線取斷面（真實的橋在八里端是彎的，不是一直線）
    assert len(mains) == 2, len(mains)
    py = W(np.array([121.41778]), np.array([25.17531])); Pp = np.array([py[0][0], py[1][0]])
    def orient(a):          # 八里 → 淡水（z 由大到小）
        return a if a[0, 1] > a[-1, 1] else a[::-1]
    C = [orient(m) for m in mains]
    A0 = (C[0][0, :2] + C[1][0, :2]) / 2; B0 = (C[0][-1, :2] + C[1][-1, :2]) / 2
    d = B0 - A0; Lc = np.linalg.norm(d); fd = d / Lc
    def bys(c, ss):
        sc = (c[:, :2] - A0) @ fd
        o = np.argsort(sc)
        return np.stack([np.interp(ss, sc[o], c[o, 0]), np.interp(ss, sc[o], c[o, 1])], 1)
    ss = np.arange(-60, Lc + 60, 4.0)
    M = (bys(C[0], ss) + bys(C[1], ss)) / 2
    M = np.stack([nd.gaussian_filter1d(M[:, 0], 8, mode='nearest'), nd.gaussian_filter1d(M[:, 1], 8, mode='nearest')], 1)      # 中線抹平（σ = 32 m）：去掉資料的小折角
    seg = np.hypot(*np.diff(M, axis=0).T); cum = np.concatenate([[0], np.cumsum(seg)])
    ts_ = np.arange(0, cum[-1], DJ_STEP)
    Ms = np.stack([np.interp(ts_, cum, M[:, 0]), np.interp(ts_, cum, M[:, 1])], 1)
    T = np.gradient(Ms, axis=0); T /= np.linalg.norm(T, axis=1)[:, None]
    Nn = np.stack([-T[:, 1], T[:, 0]], 1)
    LS = [LineString(c[:, :2]) for c in C]; LC = [LineString(c) for c in cyc]
    def hit(ls, p, n):
        g = ls.intersection(LineString([p - n * 260, p + n * 260]))
        if g.is_empty: return None
        pts = [g] if g.geom_type == 'Point' else [q for q in getattr(g, 'geoms', []) if q.geom_type == 'Point']
        if not pts: return None
        q = min(pts, key=lambda q: abs((np.array([q.x, q.y]) - p) @ n))
        return float((np.array([q.x, q.y]) - p) @ n), q
    def yat(c, ls, q):
        t = ls.project(q); cc = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(c[:, :2], axis=0).T))])
        return float(np.interp(t, cc, c[:, 2]))
    rows_ = []
    for k in range(len(Ms)):
        h0 = hit(LS[0], Ms[k], Nn[k]); h1 = hit(LS[1], Ms[k], Nn[k])
        if h0 is None or h1 is None: continue
        cy = [hit(l, Ms[k], Nn[k]) for l in LC]; cy = [c[0] for c in cy if c is not None]
        rows_.append([Ms[k, 0], Ms[k, 1], Nn[k, 0], Nn[k, 1], h0[0], h1[0], max([c for c in cy if c > 0], default=np.nan), min([c for c in cy if c < 0], default=np.nan), yat(C[0], LS[0], h0[1]), yat(C[1], LS[1], h1[1])])
    R = np.array(rows_)
    if R[:, 4].mean() < 0:          # 讓第一條車道在法線的正側
        R[:, 2:4] *= -1; R[:, 4:8] *= -1
        R[:, [4, 5]] = R[:, [5, 4]]; R[:, [6, 7]] = R[:, [7, 6]]; R[:, [8, 9]] = R[:, [9, 8]]
    def sm(a, w=7):
        ok = ~np.isnan(a); b = a.copy()
        if ok.sum() > w: b[ok] = nd.uniform_filter1d(a[ok], w, mode='nearest')
        return b
    for j in (4, 5, 6, 7): R[:, j] = sm(R[:, j])
    for j in (8, 9): R[:, j] = sm(R[:, j], 5)
    # 兩端的高度不要被平滑改掉（要和引橋的節點一致）
    kp = int(np.argmin(np.hypot(R[:, 0] - Pp[0], R[:, 1] - Pp[1]))); kw = int(np.argmax(R[:, 4] - R[:, 5]))
    print('bridge stations', len(R), 'length', len(R) * DJ_STEP, 'pylon station (wiki)', kp, 'widest', kw, 'sep', R[kp, 4] - R[kp, 5], R[kw, 4] - R[kw, 5])
    print('  o1', np.round(R[::12, 4], 1)); print('  o2', np.round(R[::12, 5], 1)); print('  e1', np.round(R[::12, 6], 1)); print('  e2', np.round(R[::12, 7], 1)); print('  y1', np.round(R[::12, 8], 1))
    gm = ground(R[:, 0], R[:, 1])
    print('  ground', np.round(gm[::12], 1))
    R = np.concatenate([R, gm[:, None]], 1)
    ts = ['/** 由 tools/build_d03_struct.py 產生（第 45.27 版）。不要手動修改。',
          ' *  淡江大橋（2026 年 5 月通車）：單塔不對稱斜張橋，主橋 920 m、主跨 450 m（八里側）、背跨 175 m（淡水側）、塔高 211.4 m、橋寬 44～71 m、橋下淨空 20 m',
          ' *  （交通部公路局、維基百科、聯合報 2026 報導）。',
          ' *  平面形狀：OpenStreetMap（經 Overture Maps，ODbL）的「淡江大橋」兩條車道中線與兩側的自行車道線。每 12 m 一個斷面：',
          ' *    中線位置 x, z、法線 nx, nz、兩條車道中線的偏移 o1（正側）o2（負側）、兩側橋面邊緣（自行車道線）e1 e2（NaN = 那一段沒有人行道）、兩條車道的橋面高 y1 y2、地面高 g。',
          ' *  遊戲的水平距離是真實的 2 倍（外形放大 2 倍）：橋長、橋寬、車道寬都是 2 倍。塔高也乘 2【提案】：主跨被放大 2 倍，塔高照比例才是真橋的輪廓。 */',
          f'export const DJ_BRIDGE = {{ step: {DJ_STEP}, n: {len(R)}, pylonK: {kw}, pylonH: {DJ_PYLON_H}, cols: 11,',
          '  data: [' + ','.join(('NaN' if np.isnan(v) else f'{v:.2f}') for v in R.ravel()) + '] };', '']
    open(os.path.join(ROOT, 'src', 'world', 'd03Bridge.ts'), 'w', encoding='utf8').write('\n'.join(ts))


if __name__ == '__main__':
    main()
