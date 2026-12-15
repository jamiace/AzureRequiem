#!/usr/bin/env python3
"""
第三關的地面道路（第 45.28 版）：淡水、八里、林口、關渡一帶的真實街道（Overture Maps 的道路資料，ODbL）畫到地面上。

產生：
  assets/terrain/d03/roads.png   道路距離場（灰階）：每格 8 m（遊戲公尺），值 = 128 + 到路緣的距離 × 8（路面上為負；±16 m 截斷）
                                 著色器用它畫出邊緣銳利的路面（不受 8 m 格子限制）；種樹時也用它避開路面
  src/world/d03RoadsMeta.ts      範圍與格距
寬度：照「外形放大 2 倍」（和地圖、建築一致）。有寬度資料的照資料 × 2，沒有的依道路等級【提案】。
不畫：橋上、隧道裡、高架（level ≥ 1）、地下（level < 0）的部分（橋與高架由 Viaducts 畫成立體的），人行道、步道、階梯、自行車道、產業道路。
  45.45：短於 60 m 的橋／高架（Viaducts 不做）、短於 150 m 的隧道／地下段（沒有隧道模型）照樣畫在地面，道路不會斷掉。
"""
import os, math
import numpy as np, scipy.ndimage as nd
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import LineString
from shapely.ops import substring, unary_union
import rasterio.features, rasterio.transform
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GEO = os.path.join(ROOT, '.tmp', 'geo')
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = math.cos(math.radians(LAT0))
FOCUS = (121.33, 121.51, 25.03, 25.22)      # 45.28：東界延伸到三重區沿河
CELL = 8.0                 # 輸出格距（遊戲公尺）
FINE = 2.0                 # 計算用的細格
CLAMP = 16.0
# 沒有寬度資料時的路寬（遊戲公尺 = 真實 × 2）【提案】
WIDTH = {'motorway': 30.0, 'trunk': 30.0, 'primary': 28.0,      # 45.28：快速道路、省道 15 m／14 m（真實）才畫得下標線
          'secondary': 16.0, 'tertiary': 13.0, 'unclassified': 10.0,
         'residential': 10.0, 'living_street': 8.0, 'service': 7.0, 'unknown': 8.0, 'pedestrian': 7.0}


def W(lon, lat):
    return ((np.asarray(lon) - LON0) * 111320.0 * COS0 * S, -(np.asarray(lat) - LAT0) * 111320.0 * S)


def merge_iv(iv):
    iv = sorted(iv); out = []
    for a, b in iv:
        if out and a <= out[-1][1] + 1e-9: out[-1] = (out[-1][0], max(out[-1][1], b))
        else: out.append((a, b))
    return out


SHORT_EL = 60.0       # 45.45：比這短的橋／高架（真實公尺）Viaducts 不做立體的（build_d03_struct.py 同一個門檻）→ 畫在地面，路才不會斷
SHORT_TUN = 150.0     # 45.45（導演：台64 觀音山隧道到五股那一段不要斷）：比這短的隧道、地下段沒有做隧道模型 → 畫在地面
def bad_intervals(r, Lr=0.0, name=''):
    """不畫在地面的區段（橋、高架、隧道、地下）。Lr = 這條路的真實長度（公尺）：太短、沒有立體模型可接的區段照樣畫在地面"""
    el = []; un = []
    for f in (r['road_flags'] or []):
        v = f.get('values') or []
        bt = tuple(f['between']) if f.get('between') else (0.0, 1.0)
        if 'is_bridge' in v: el.append(bt)
        if 'is_tunnel' in v: un.append(bt)
    for rr in (r['level_rules'] or []):
        bt = tuple(rr['between']) if rr.get('between') else (0.0, 1.0)
        if rr['value'] > 0: el.append(bt)
        elif rr['value'] < 0: un.append(bt)
    keep = [iv for iv in merge_iv(el) if (iv[1] - iv[0]) * Lr >= SHORT_EL]
    keep += [iv for iv in merge_iv(un) if (iv[1] - iv[0]) * Lr >= SHORT_TUN or '觀音山隧道' in name]
    return keep


def good_parts(iv):
    iv = sorted(iv); out = []; cur = 0.0
    for a, b in iv:
        if a > cur + 1e-6: out.append((cur, a))
        cur = max(cur, b)
    if cur < 1 - 1e-6: out.append((cur, 1.0))
    return out


def urban_mask(X0, Z0, nx, nz):
    """45.28（導演：三重區完整化、精緻化）：建築之間的空地是灰色鋪面（不是衛星圖的米黃色裸地）。三重區界 − 公園、運動場、學校、綠地、水域；255 = 鋪面"""
    import shapely
    from shapely.ops import unary_union
    tr = lambda g: shapely.transform(g, lambda c: np.stack(W(c[:, 0], c[:, 1]), 1))
    sc = None
    for r in pq.read_table(os.path.join(GEO, 'divisions.parquet')).to_pylist():
        if ((r['names'] or {}).get('primary') or '') == '三重區' and r['subtype'] == 'locality': sc = tr(wkb.loads(r['geometry']))
    rm = []
    for t in ('base_water.parquet', 'base_land_use.parquet'):
        for r in pq.read_table(os.path.join(GEO, t), columns=['subtype', 'class', 'geometry', 'bbox']).to_pylist():
            b = r['bbox']
            if b['xmax'] < 121.46 or b['xmin'] > 121.51 or b['ymax'] < 25.035 or b['ymin'] > 25.1: continue
            if t == 'base_land_use.parquet' and r['subtype'] in ('residential', 'developed', 'medical', 'religious', 'military', 'construction', 'pedestrian'): continue
            g = wkb.loads(r['geometry'])
            if g.geom_type in ('Polygon', 'MultiPolygon'): rm.append(tr(g))
    u = sc.difference(unary_union(rm)).buffer(-6.0)
    tr2 = rasterio.transform.from_origin(X0, Z0, CELL, -CELL)
    m = rasterio.features.rasterize([(u, 255)], out_shape=(nz, nx), transform=tr2, fill=0, dtype='uint8')
    m = nd.gaussian_filter(m.astype(np.float32), 1.0)
    print('urban cells', int((m > 128).sum()), flush=True)
    return np.clip(np.round(m), 0, 255).astype(np.uint8)


def main():
    lo0, lo1, la0, la1 = FOCUS
    x0, z1 = W(lo0, la0); x1, z0 = W(lo1, la1)
    X0 = math.floor(float(x0) / CELL) * CELL; X1 = math.ceil(float(x1) / CELL) * CELL
    Z0 = math.floor(float(z0) / CELL) * CELL; Z1 = math.ceil(float(z1) / CELL) * CELL
    nx, nz = int((X1 - X0) / CELL), int((Z1 - Z0) / CELL)
    print('grid', nx, nz, X0, X1, Z0, Z1, flush=True)
    rows = pq.read_table(os.path.join(GEO, 'segments.parquet'), columns=['subtype', 'class', 'names', 'road_flags', 'level_rules', 'width_rules', 'geometry', 'bbox']).to_pylist()
    shapes = []; n = 0; km = 0.0
    marked = []          # 45.28：要畫標線的路（真實寬 ≥ 14 m = 遊戲 28 m）：(中心線, 寬, 是否快速道路)
    deg = {}             # 端點的連接數（路口：3 條以上）
    endw = {}
    for r in rows:
        if r['subtype'] != 'road': continue
        w0 = WIDTH.get(r['class'] or 'unknown')
        if w0 is None: continue
        b = r['bbox']
        if b['xmax'] < lo0 or b['xmin'] > lo1 or b['ymax'] < la0 or b['ymin'] > la1: continue
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'LineString': continue
        wr = [x['value'] for x in (r['width_rules'] or []) if x.get('value')]
        if wr: w0 = float(np.clip(max(wr) * 2.0, 6.0, 40.0))
        c = np.asarray(g.coords); x, z = W(c[:, 0], c[:, 1])
        gw = LineString(np.stack([x, z], 1))
        for e in ((round(float(x[0]), 1), round(float(z[0]), 1)), (round(float(x[-1]), 1), round(float(z[-1]), 1))):
            deg[e] = deg.get(e, 0) + 1; endw[e] = max(endw.get(e, 0.0), w0)
        for a, bb in good_parts(bad_intervals(r, g.length * 111320.0, ((r['names'] or {}).get('primary') or ''))):
            seg = gw if (a <= 0 and bb >= 1) else substring(gw, a, bb, normalized=True)
            if seg.length < 1.0: continue
            shapes.append(seg.buffer(w0 / 2.0, quad_segs=4)); n += 1; km += seg.length / 1000
            if w0 >= 10.0 - 1e-6 and seg.length > 20: marked.append((seg, w0, (r['class'] in ('motorway', 'trunk'))))
    print('road parts', n, 'km (game)', round(km), flush=True)
    # 細格分塊計算：路面遮罩 → 兩側的距離 → 在輸出格的中心取值
    from shapely import STRtree
    tree = STRtree(shapes)
    out = np.full((nz, nx), 255, np.uint8)
    T = 512                     # 每塊輸出 512 格（4 km）
    R = int(CLAMP / FINE) + 4    # 細格的外圍（超過截斷距離就不需要）
    k = int(CELL / FINE)
    for tz in range(0, nz, T):
        for tx in range(0, nx, T):
            ex, ez = min(T, nx - tx), min(T, nz - tz)
            bx0 = X0 + tx * CELL - R * FINE; bz0 = Z0 + tz * CELL - R * FINE
            fw, fh = ex * k + 2 * R, ez * k + 2 * R
            from shapely.geometry import box
            q = tree.query(box(bx0, bz0, bx0 + fw * FINE, bz0 + fh * FINE))
            if len(q) == 0: continue
            tr = rasterio.transform.from_origin(bx0, bz0, FINE, -FINE)
            m = rasterio.features.rasterize([(shapes[i], 1) for i in q], out_shape=(fh, fw), transform=tr, fill=0, dtype='uint8', all_touched=False).astype(bool)
            if not m.any(): continue
            dout = nd.distance_transform_edt(~m) * FINE - FINE * 0.5
            din = nd.distance_transform_edt(m) * FINE - FINE * 0.5
            sdf = np.where(m, -din, dout)
            # 輸出格中心 = 細格第 (R + k/2 - 0.5) 格：取周圍 2×2 細格的平均
            sl = sdf[R:R + ez * k, R:R + ex * k].reshape(ez, k, ex, k)
            c0 = k // 2 - 1
            v = sl[:, c0:c0 + 2, :, c0:c0 + 2].mean((1, 3))
            out[tz:tz + ez, tx:tx + ex] = np.clip(np.round(np.clip(v, -CLAMP, CLAMP) * 8 + 128), 0, 255).astype(np.uint8)
        print('row', tz, flush=True)
    os.makedirs(os.path.join(ROOT, 'assets', 'terrain', 'd03'), exist_ok=True)
    p = os.path.join(ROOT, 'assets', 'terrain', 'd03', 'roads.png')
    Image.fromarray(np.stack([out, urban_mask(X0, Z0, nx, nz), np.zeros_like(out)], -1), 'RGB').save(p, optimize=True)      # 45.28：G = 市區鋪面（三重區）
    print('roads.png', os.path.getsize(p), 'road cells', (out < 128).mean(), flush=True)
    marks(marked, deg, endw, X0, Z0, nx, nz)
    with open(os.path.join(ROOT, 'src', 'world', 'd03RoadsMeta.ts'), 'w', encoding='utf8') as f:
        f.write('/** tools/build_d03_roads.py 產生：道路距離場 roads.png 的範圍（遊戲公尺）與格距 */\n')
        f.write(f'export const D03_ROADS = {{ x0: {X0}, z0: {Z0}, nx: {nx}, nz: {nz}, cell: {CELL}, clamp: {CLAMP} }};\n')


MARK_PERIOD = 32.0          # 車道虛線的週期（遊戲公尺；真實 16 m）【提案】
def marks(marked, deg, endw, X0, Z0, nx, nz):
    """
    45.28（導演：14 m 以上的道路都要有標線）：roadmark.png（RGB，每格 8 m，和 roads.png 同一套格子）
      R = 到中心線的帶號距離 × 4 + 128（左負右正，±32 m）、G = 沿路距離 ÷ 32 m 的小數部分 × 256（虛線用）、
      B = 0 不畫標線；否則 = 128（單向車道：快速道路、雙向分隔的一側，只有白色車道線）＋ 路寬的一半 × 4（一般道路畫中央雙黃線）。路口（3 條路以上的接點）附近不畫。
    """
    import shapely
    from shapely import STRtree
    from shapely.geometry import Point
    lines = [m[0] for m in marked]
    print('marked roads', len(lines), 'km', round(sum(l.length for l in lines) / 1000), flush=True)
    # 要算的格子：標線道路外擴 10 m 之內
    tr = rasterio.transform.from_origin(X0, Z0, CELL, -CELL)
    cand = rasterio.features.rasterize([(l.buffer(m[1] / 2 + 10, quad_segs=2), 1) for l, m in zip(lines, marked)], out_shape=(nz, nx), transform=tr, fill=0, dtype='uint8', all_touched=True).astype(bool)
    jz, ix = np.nonzero(cand)
    px = X0 + (ix + 0.5) * CELL; pz = Z0 + (jz + 0.5) * CELL
    pts = shapely.points(px, pz)
    tree = STRtree(lines)
    near = tree.query_nearest(pts, all_matches=False)
    pi, li = near
    L = np.array(lines, dtype=object)[li]
    s = shapely.line_locate_point(L, pts[pi])
    d = shapely.distance(L, pts[pi])
    a = shapely.get_coordinates(shapely.line_interpolate_point(L, np.maximum(s - 1.0, 0)))
    b = shapely.get_coordinates(shapely.line_interpolate_point(L, s + 1.0))
    tx, tz = b[:, 0] - a[:, 0], b[:, 1] - a[:, 1]
    cr = tx * (pz[pi] - a[:, 1]) - tz * (px[pi] - a[:, 0])
    off = np.where(cr >= 0, d, -d)
    R = np.full((nz, nx), 128, np.uint8); G = np.zeros((nz, nx), np.uint8); B = np.zeros((nz, nx), np.uint8)
    R[jz[pi], ix[pi]] = np.clip(np.round(off * 4 + 128), 0, 255).astype(np.uint8)
    G[jz[pi], ix[pi]] = (np.floor((s % MARK_PERIOD) / MARK_PERIOD * 256) % 256).astype(np.uint8)
    # 單向車道：快速道路，或旁邊有一條平行（夾角 < 25°）、中心距 0.6～1.25 個路寬、寬度 ≤ 30 m 的標線道路（雙向分隔的兩條車道，各自不畫中央雙黃線）
    one = []; hwe = []     # hwe：實際畫標線用的半寬（雙向分隔的兩條線靠得比路寬還近時，各自只佔到中間）
    for k, (l, w, mot) in enumerate(marked):
        if (w >= 36.0 or w < 28.0) and not mot: one.append(False); hwe.append(w / 2); continue      # 18 m 以上（真實）：一條雙向的大路；45.28：14 m 以下的一般道路一律雙向（中央白色虛線）
        par = mot; dmin = 1e9
        for t in (0.25, 0.5, 0.75):
            pm = l.interpolate(t, normalized=True); pa = l.interpolate(max(0, t * l.length - 5)); pb = l.interpolate(min(l.length, t * l.length + 5))
            tv = np.array([pb.x - pa.x, pb.y - pa.y]); tv /= (np.linalg.norm(tv) + 1e-9)
            for j in tree.query(pm.buffer(w * 1.6)):
                if j == k: continue
                o = lines[j]; dd = o.distance(pm)
                if not (w * 0.25 < dd < w * 1.25) or marked[j][1] > 30.0 or marked[j][1] < 28.0: continue
                so = o.project(pm); qa = o.interpolate(max(0, so - 5)); qb = o.interpolate(min(o.length, so + 5))
                ov = np.array([qb.x - qa.x, qb.y - qa.y]); ov /= (np.linalg.norm(ov) + 1e-9)
                if abs(float(tv @ ov)) > 0.906: par = True; dmin = min(dmin, dd)
        one.append(par); hwe.append(min(w / 2, dmin / 2 + 0.5))
    print('one-way (divided) marked', sum(one), 'of', len(one), flush=True)
    cls = np.array([(128 if one[k] else 0) + min(127, int(round(hwe[k] * 4))) for k, m in enumerate(marked)], np.uint8)[li]
    inside = d < np.array([m[1] / 2 + 2 for m in marked])[li]
    B[jz[pi], ix[pi]] = np.where(inside, cls, 0)
    # 路口：連接數 ≥ 3 的端點，半徑 = 最寬的路的一半 + 8 m
    jn = [(Point(k).buffer(endw[k] / 2 + 8, quad_segs=4), 1) for k, v in deg.items() if v >= 3]
    if jn:
        jm = rasterio.features.rasterize(jn, out_shape=(nz, nx), transform=tr, fill=0, dtype='uint8', all_touched=True).astype(bool)
        B[jm] = 0
    p = os.path.join(ROOT, 'assets', 'terrain', 'd03', 'roadmark.png')
    Image.fromarray(np.stack([R, G, B], -1), 'RGB').save(p, optimize=True)
    print('roadmark.png', os.path.getsize(p), 'cells', int((B > 0).sum()), flush=True)


if __name__ == '__main__':
    main()
