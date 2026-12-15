#!/usr/bin/env python3
"""
第三關（淡水・八里）的真實地理資料（第 45.26 版）。先跑 tools/build_map_d03.py（產生 .tmp/d03_height.npy、d03_fine.npy），再跑這支。

產生：
  assets/terrain/d03/sat.jpg          衛星底色圖（ESA WorldCover 2021 的 Sentinel-2 無雲合成影像，10 m；CC BY 4.0）
                                       整張地圖 ±64.8 km、4096 × 4096（約 31.6 m 一格）；水面用最近的陸地顏色補滿（邊緣不會混到海的顏色）
  assets/terrain/d03/coast_sdf.png    海岸距離場：每格 20 m，值 = 128 + 到海岸線的距離（公尺，陸地為正，±127 m 截斷）
                                       著色器用它畫出平順的海岸、河岸（不受 72 m 網格限制）
  assets/terrain/lazy/d03_coast.bin   成像用的資料：網格頂點的「畫面高度」修正（海岸外一圈抬到水面上，著色器再依距離場裁掉），
                                       岸壁的折線（距離場的 0 等高線）
  src/world/d03Geo.ts                 淡江大橋與周邊高架道路（Overture Maps 的道路資料，ODbL）、台北港的建築外形（Overture Maps 建築，ODbL）

原始資料快取在 .tmp/geo/（s2.npy 約 440 MB，不放進原始碼 zip；需要時用 .tmp/geo/fetch_s2.py 重新下載）。
碰撞仍然用 build_map_d03.py 的低解析度資料（導演：計算可以用較低解析度，成像要精緻）。
"""
import os, sys, json, math, re, struct
import numpy as np
import scipy.ndimage as nd
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = os.path.join(ROOT, '.tmp')
GEO = os.path.join(TMP, 'geo')
LAT0, LON0 = 25.178, 121.410
SCALE_H, SCALE_V = 2.0, 2.0
GRID = 72.0
HALF = 64800.0
EDGE_FADE = 5000.0
CG = 20.0                       # 距離場格距（遊戲公尺）
CN = int(2 * HALF / CG)         # 6480
SAT_N = 4096
PORT_X_MAX = -3000.0
SHOAL_MAX = 100000.0         # 45.45：離岸小塊陸地（淺灘）改成海的面積上限（遊戲平方公尺）
WHARF_BOX = (-1200.0, -1700.0, 900.0, -600.0)      # 45.45：漁人碼頭的防波堤（上面有商店街、木棧道）不當成淺灘
THIN_R = 30.0               # 45.45：比 2 × THIN_R 還窄、地形是海的細長陸地（水下的突堤）改成海
COS0 = math.cos(math.radians(LAT0))

meta_ts = open(os.path.join(ROOT, 'src', 'world', 'islandData_d03.ts'), encoding='utf8').read()
META = json.loads(re.search(r'D03_META = (\{.*?\});', meta_ts).group(1))
FM = META['fine']


def visual(h):
    """terrain.ts 的 visualHeight"""
    h = np.asarray(h, np.float64)
    t = np.clip(h / 8, 0, 1); s = t * t * (3 - 2 * t)
    return np.where(h < 0, np.maximum(-120, 1.5 + h * 1.6), h + 1.5 + 12.5 * s)


def ll_of_world(X, Z):
    return LAT0 + (-Z / SCALE_H) / 111320.0, LON0 + (X / SCALE_H) / (111320.0 * COS0)


def world_of_ll(lat, lon):
    return (lon - LON0) * 111320.0 * COS0 * SCALE_H, -(lat - LAT0) * 111320.0 * SCALE_H


def worldcover_class():
    import tifffile
    p = os.path.join(TMP, 'worldcover', 'ESA_WorldCover_10m_2021_v200_N24E120_Map.tif')
    page = tifffile.TiffFile(p).pages[0]
    res = 3.0 / page.shape[0]
    la0, la1 = ll_of_world(np.array([0.0]), np.array([HALF]))[0][0], ll_of_world(np.array([0.0]), np.array([-HALF]))[0][0]
    lo0, lo1 = ll_of_world(np.array([-HALF]), np.array([0.0]))[1][0], ll_of_world(np.array([HALF]), np.array([0.0]))[1][0]
    r0 = int((27 - la1) / res) - 4; r1 = int((27 - la0) / res) + 4
    c0 = int((lo0 - 120) / res) - 4; c1 = int((lo1 - 120) / res) + 4
    a = np.asarray(page.asarray()[r0:r1, c0:c1])
    return a, r0, c0, res


def vector_water(h):
    """向量的水域（遊戲座標的多邊形）：地圖範圍 −（海岸線圍出的陸地 ∪ 防波堤、碼頭）∪ 河道。資料：.tmp/geo/base_*.parquet（fetch_base.py 下載）"""
    import pyarrow.parquet as pq, shapely
    from shapely.geometry import box

    def load(typ):
        t = pq.read_table(os.path.join(GEO, f'base_{typ}.parquet')).to_pandas()
        return t, shapely.from_wkb(t['geometry'].values)

    def to_game(g):
        return shapely.transform(g, lambda c: np.stack([(c[:, 0] - LON0) * 111320.0 * COS0 * SCALE_H, -(c[:, 1] - LAT0) * 111320.0 * SCALE_H], 1))

    bb = box(-HALF, -HALF, HALF, HALF)
    lt, lg = load('land')
    sel = (lt['subtype'] == 'land').values & np.isin(shapely.get_type_id(lg), [3, 6])
    land = shapely.union_all(to_game(lg[sel])).intersection(bb)
    it, ig = load('infrastructure')
    cls = it['class'].values; tid = shapely.get_type_id(ig)
    hard = []
    from shapely.geometry import Point
    NO_HARD = Point(-3400.0, 900.0).buffer(520.0)      # 45.28（導演：直接拿掉這一塊淺灘）：台北港東北外海那段離岸的防波堤（地形是 −8 m 的海，只剩一圈浪花）
    for k in np.nonzero(np.isin(cls, ['breakwater', 'pier', 'quay', 'groyne']))[0]:
        g = to_game(ig[k])
        if g.intersects(NO_HARD): continue
        # 防波堤、突堤很窄（遊戲裡 20 m 上下）：20 m 一格的距離場畫不出來，會斷成一點一點。【提案】加寬到至少約 50 m（含兩側的消波塊）
        if tid[k] in (3, 6): hard.append(g.buffer(12.0 if cls[k] in ('breakwater', 'groyne') else 4.0))
        elif tid[k] in (1, 5) and cls[k] in ('breakwater', 'groyne'): hard.append(g.buffer(26.0, cap_style='flat'))
        elif tid[k] in (1, 5) and cls[k] == 'pier' and g.length > 120: hard.append(g.buffer(24.0, cap_style='flat'))
    hard = shapely.union_all(hard).intersection(bb) if hard else None
    wt, wg = load('water')
    wtid = shapely.get_type_id(wg); sub = wt['subtype'].values
    N1 = h.shape[0]
    riv = []
    for k in np.nonzero(np.isin(sub, ['river', 'canal', 'water']) & np.isin(wtid, [3, 6]))[0]:
        g = to_game(wg[k])
        if not g.is_valid: g = g.buffer(0)
        g = g.intersection(bb)
        if g.is_empty or g.area < (40000 if sub[k] == 'river' else 400000): continue
        # 只取低處的水（山上的溪谷、水庫不挖：地形在那裡是幾十、幾百公尺高）
        p = shapely.points(np.asarray(g.representative_point().coords)[0]) if True else None
        xs = []; minx, miny, maxx, maxy = g.bounds
        rs = np.random.RandomState(k)
        cand = np.stack([rs.uniform(minx, maxx, 60), rs.uniform(miny, maxy, 60)], 1)
        ins = shapely.contains_xy(g, cand[:, 0], cand[:, 1])
        cand = cand[ins] if ins.any() else np.asarray(g.representative_point().coords)
        hh = nd.map_coordinates(h, [(cand[:, 1] + HALF) / GRID, (cand[:, 0] + HALF) / GRID], order=1, mode='nearest')
        if np.median(hh) > 8.0: continue
        riv.append(g)
    riv = shapely.union_all(riv) if riv else None
    solid = land if hard is None else land.union(hard)
    W = bb.difference(solid)
    if riv is not None: W = W.union(riv.difference(hard) if hard is not None else riv)
    W = W.union(NO_HARD)      # 45.28：這一圈一律是海
    # 45.45（導演：把海上的淺灘都刪掉）：離岸的小塊陸地（防波堤、碼頭的殘段、資料裡的小沙洲；地形在那裡其實是海），
    #   在遊戲裡只是水面上一小塊地加一圈浪花。面積 < SHOAL_MAX、而且地形高度的中位數在水面下的，一律改成海。
    #   台北港、河中有實際高度的島（社子島一帶、關渡）不動（地形在水面上）。
    land_parts = [pg for pg in shapely.get_parts(bb.difference(W).buffer(0)) if pg.geom_type == 'Polygon']
    main_land = max(land_parts, key=lambda pg: pg.area) if land_parts else None
    shoals = []
    for k, pg in enumerate(land_parts):
        if pg is main_land or pg.area >= SHOAL_MAX or pg.intersects(box(*WHARF_BOX)): continue
        minx, miny, maxx, maxy = pg.bounds
        rs = np.random.RandomState(1000 + k)
        cand = np.stack([rs.uniform(minx, maxx, 80), rs.uniform(miny, maxy, 80)], 1)
        ins = shapely.contains_xy(pg, cand[:, 0], cand[:, 1])
        cand = cand[ins] if ins.sum() >= 3 else np.asarray(pg.representative_point().coords)
        hh = nd.map_coordinates(h, [(cand[:, 1] + HALF) / GRID, (cand[:, 0] + HALF) / GRID], order=1, mode='nearest')
        if np.median(hh) < 0.5: shoals.append(pg)
    if shoals:
        W = W.union(shapely.union_all(shoals).buffer(1.0))
        if hard is not None: hard = hard.difference(shapely.union_all(shoals).buffer(1.0))
    print('shoals removed', len(shoals), 'm2', round(sum(pg.area for pg in shoals)), flush=True)
    # 細長、接在岸上的那一種（水下的突堤、離岸堤：比 24 m 還窄、地形是海）：開運算（內縮 12 m 再外擴）會消失的部分，地形高度的中位數在水面下的也改成海
    solid2 = bb.difference(W).buffer(0)
    thin = solid2.difference(solid2.buffer(-THIN_R).buffer(THIN_R, join_style="mitre"))
    tparts = []
    for k, pg in enumerate(shapely.get_parts(thin)):
        if pg.geom_type != 'Polygon' or pg.area < 300 or pg.intersects(box(*WHARF_BOX)): continue
        minx, miny, maxx, maxy = pg.bounds
        rs = np.random.RandomState(5000 + k)
        cand = np.stack([rs.uniform(minx, maxx, 80), rs.uniform(miny, maxy, 80)], 1)
        ins = shapely.contains_xy(pg, cand[:, 0], cand[:, 1])
        cand = cand[ins] if ins.sum() >= 3 else np.asarray(pg.representative_point().coords)
        hh = nd.map_coordinates(h, [(cand[:, 1] + HALF) / GRID, (cand[:, 0] + HALF) / GRID], order=1, mode='nearest')
        if np.median(hh) < -0.5: tparts.append(pg)
    if tparts:
        W = W.union(shapely.union_all(tparts).buffer(2.0))
        if hard is not None: hard = hard.difference(shapely.union_all(tparts).buffer(2.0))
    print('thin underwater structures removed', len(tparts), 'm2', round(sum(pg.area for pg in tparts)), flush=True)
    # 清掉零碎的：很小的水塘、很小的島礁（20 m 一格畫不出來，只會變成雜點）
    out = []
    for pg in shapely.get_parts(W.buffer(0)):
        if pg.geom_type != 'Polygon' or pg.area < 6000: continue
        holes = [r for r in pg.interiors if shapely.Polygon(r).area >= 3000]
        out.append(shapely.Polygon(pg.exterior, holes))
    W = shapely.union_all(out)
    print('vector water polygons', len(out), 'boundary km', W.boundary.length / 1000, flush=True)
    return W, hard


def main():
    h = np.load(os.path.join(TMP, 'd03_height.npy')).astype(np.float64)        # [iz, ix]，1801²，格點 -HALF + i·72
    fine = np.load(os.path.join(TMP, 'd03_fine.npy')).astype(np.float64)        # [iz, ix]，細格 18 m
    fx0, fz0, fnx, fnz, fs = FM['x0'], FM['z0'], FM['nx'], FM['nz'], FM['step']
    fx1, fz1 = fx0 + (fnx - 1) * fs, fz0 + (fnz - 1) * fs
    wc, wr0, wc0, wres = worldcover_class()
    print('worldcover', wc.shape, flush=True)

    # ---------------- 水陸遮罩（20 m）
    water = np.zeros((CN, CN), bool)
    cx = -HALF + (np.arange(CN) + 0.5) * CG
    for r0 in range(0, CN, 512):
        rows = np.arange(r0, min(CN, r0 + 512))
        Z, X = np.meshgrid(-HALF + (rows + 0.5) * CG, cx, indexing='ij')
        hc = nd.map_coordinates(h, [(Z + HALF) / GRID, (X + HALF) / GRID], order=1, mode='nearest')
        lat, lon = ll_of_world(X, Z)
        cls = wc[np.clip(((27 - lat) / wres - wr0).astype(int), 0, wc.shape[0] - 1), np.clip(((lon - 120) / wres - wc0).astype(int), 0, wc.shape[1] - 1)]
        water[rows] = np.where(cls == 80, 1, 0).astype(bool) & (hc < 30.0)     # 地表資料的水（只取低處：山上的水庫不算）
        water[rows] |= hc < -5.0                                               # 地形資料明確是海、河道深處
        water[rows] |= (hc < -0.94) & ((cls == 0) | (cls == 80))               # 地表資料沒有涵蓋的外海
        # 和地形資料一致：遠離資料中的水域的地方，地表資料的小水塘、細溪不算
        water[rows] &= ~(hc > 12.0)
        # 港口細格：直接用細格（OpenStreetMap 岸線）的高度
        inF = (X >= fx0) & (X <= fx1) & (Z >= fz0) & (Z <= fz1)
        if inF.any():
            hf = nd.map_coordinates(fine, [(Z[inF] - fz0) / fs, (X[inF] - fx0) / fs], order=1)
            water[rows] = np.where(inF, False, water[rows])
            tmp = water[rows]; tmp[inF] = hf < -0.94; water[rows] = tmp
        # 地圖最外圈（地形漸漸壓到海底的地方）：照地形資料
        edge = np.maximum(np.abs(X), np.abs(Z)) > HALF - EDGE_FADE - 600
        tmp = water[rows]; tmp[edge] = hc[edge] < -0.94; water[rows] = tmp
    # 粗格的水域往外 100 m 以內才採用地表資料的水（細溪、山谷裡的水塘不挖）
    cw = h < -0.94
    cwd = nd.binary_dilation(cw, iterations=2)
    Z, X = np.meshgrid(cx, cx, indexing='ij')
    near = nd.map_coordinates(cwd.astype(np.float32), [(Z + HALF) / GRID, (X + HALF) / GRID], order=1) > 0.01
    del Z, X
    water &= near        # 只保留靠近資料水域的
    # 清掉零碎的點（< 3 格的小島、小水塘）
    water = nd.binary_opening(water, iterations=1)
    water = ~nd.binary_opening(~water, iterations=1)
    # 橋：地表資料把跨河的橋面當成建成區（河道被切成一段一段）；細格以外把 80 m 以下的陸地細條補回水面
    cl = nd.binary_closing(water, iterations=2)
    fr0, fr1 = int((fz0 + HALF) / CG), int((fz1 + HALF) / CG) + 1; fc0, fc1 = int((fx0 + HALF) / CG), int((fx1 + HALF) / CG) + 1
    keepF = water[fr0:fr1, fc0:fc1].copy()
    water = cl; water[fr0:fr1, fc0:fc1] = keepF
    lab, nlab = nd.label(water); sz = nd.sum(water, lab, range(1, nlab + 1))
    water &= ~np.isin(lab, np.where(sz < 12)[0] + 1)
    lab, nlab = nd.label(~water); sz = nd.sum(~water, lab, range(1, nlab + 1))
    water |= np.isin(lab, np.where(sz < 8)[0] + 1)
    print('water', water.mean(), flush=True)
    # ---------------- 距離場
    # 第 45.27 版（導演：岸邊還是看得到鋸齒，尤其台北港）：原本是「20 m 一格的水陸遮罩 → 距離 → 模糊」，斜的碼頭邊在格子上是一階一階的，
    #   模糊之後變成 20～40 m 一個起伏的波浪邊。改成直接用向量岸線（Overture Maps base 主題：OpenStreetMap 的海岸線、河道、防波堤、碼頭；ODbL）
    #   算每一格到岸線的「真正距離」：直線的距離場是線性的，雙線性內插後還是同一條直線，碼頭邊不論什麼角度都是筆直的。
    raster_water = water
    W, hardG = vector_water(h)
    import rasterio.features, rasterio.transform
    from shapely import STRtree
    from shapely.geometry import box
    import shapely
    tr = rasterio.transform.from_origin(-HALF, -HALF, CG, -CG)       # 列 = z 由小到大（y 軸不翻轉）
    water = rasterio.features.rasterize([(W, 1)], out_shape=(CN, CN), transform=tr, fill=0, dtype='uint8').astype(bool)
    # 45.45（淺灘）：20 m 一格畫出來還剩下的零碎陸地點（很窄的碼頭、突堤在水下的那一段，地形是海）也改成海（向量的水域一起補，岸線距離才一致）
    lab, nlab = nd.label(~water); sz = nd.sum(~water, lab, range(1, nlab + 1))
    if nlab > 1:
        mainL = int(np.argmax(sz)) + 1; boxes = []
        for k, sl in enumerate(nd.find_objects(lab)):
            if k + 1 == mainL or sz[k] * CG * CG >= SHOAL_MAX: continue
            zz, xx = np.nonzero(lab[sl] == k + 1)
            px = -HALF + (xx + sl[1].start + 0.5) * CG; pz = -HALF + (zz + sl[0].start + 0.5) * CG
            hh = nd.map_coordinates(h, [(pz + HALF) / GRID, (px + HALF) / GRID], order=1, mode='nearest')
            inWh = (px.max() > WHARF_BOX[0]) and (px.min() < WHARF_BOX[2]) and (pz.max() > WHARF_BOX[1]) and (pz.min() < WHARF_BOX[3])
            if np.median(hh) < 0.5 and not inWh:
                boxes.append(box(px.min() - CG, pz.min() - CG, px.max() + CG, pz.max() + CG))
        if boxes:
            W = W.union(shapely.union_all(boxes))
            water = rasterio.features.rasterize([(W, 1)], out_shape=(CN, CN), transform=tr, fill=0, dtype='uint8').astype(bool)
        print('shoal pixels removed', len(boxes), flush=True)
    # 地圖最外圈（地形漸漸壓到海底的地方）：照地形資料
    Zc, Xc = np.meshgrid(cx, cx, indexing='ij')
    edge = np.maximum(np.abs(Xc), np.abs(Zc)) > HALF - EDGE_FADE - 600
    water[edge] = raster_water[edge]
    print('vector water', water.mean(), 'raster', raster_water.mean(), 'differs', (water != raster_water).mean(), flush=True)
    dl = nd.distance_transform_edt(~water) * CG
    dw = nd.distance_transform_edt(water) * CG
    dl_keep = (dl - CG * 0.5).astype(np.float32)        # B 通道：陸地上離水邊多遠（港區的碼頭邊、堆場、後線的分區用）
    dw_keep = (dw - CG * 0.5).astype(np.float32)        # 第 45.28 版：B 通道在水面上存離岸多遠（拍岸浪花的遠距離部分用）
    sdf = np.clip(np.where(water, -(dw - CG * 0.5), dl - CG * 0.5), -160, 160)
    band = (np.abs(sdf) < 150) & ~edge
    bi = np.nonzero(band)
    lines = [l for l in shapely.get_parts(W.boundary) if l.length > 0]
    segs = []
    for l in lines:
        c = np.asarray(l.coords)
        for i in range(0, len(c) - 1, 12): segs.append(shapely.LineString(c[i:i + 13]))
    tree = STRtree(segs)
    pts = shapely.points(Xc[bi], Zc[bi])
    _, dist = tree.query_nearest(pts, return_distance=True, all_matches=False)
    ex = np.where(water[bi], -dist, dist)
    sdf[bi] = np.clip(ex, -160, 160)
    # 外圈的接縫（外圈用遮罩的距離、裡面用向量的距離）：外圈那一側模糊一下
    sm = nd.gaussian_filter(sdf, 0.9); sdf = np.where(edge, sm, sdf); del sm
    print('exact band cells', len(bi[0]), 'segments', len(segs), flush=True)
    del dl, dw, Xc, Zc, pts
    # ---------------- 浪的外露程度（0～255）：拍岸浪花只出現在面向外海、而且是自然岸（沙灘、礁岸）的地方。
    #   第 45.27 版：① 開闊度：從這一點往 24 個方向看，有幾個方向的水面超過 4 km 不碰到陸地（直的海岸約一半的方向是開闊的；
    #   河道、港池、河口裡面只有少數幾個方向）；② 硬岸：最近的岸是港區的碼頭、防波堤時不會碎浪（水深、直立的岸壁）
    w8 = water[::4, ::4].astype(np.float32)          # 80 m 一格
    n8 = w8.shape[0]; RUN = 4000.0 / 80.0
    opn_cnt = np.zeros_like(w8); NDIR = 24
    pad = int(n8 * 0.21) + 2
    wp = np.pad(w8, pad, constant_values=1.0)          # 地圖外當作海
    for k in range(NDIR):
        ang = 360.0 * k / NDIR
        r = nd.rotate(wp, ang, reshape=False, order=0, mode='constant', cval=1.0)
        # 沿著 +x 方向（旋轉後）往前：從右往左累加連續的水面長度
        run = np.zeros_like(r); acc = np.zeros(r.shape[0], np.float32)
        for c in range(r.shape[1] - 1, -1, -1):
            acc = np.where(r[:, c] > 0.5, acc + 1, 0); run[:, c] = acc
        back = nd.rotate(run, -ang, reshape=False, order=0, mode='constant', cval=RUN * 2)[pad:-pad, pad:-pad]
        opn_cnt += (back > RUN)
    openness = opn_cnt / NDIR
    expo8 = np.clip((openness - 0.16) / 0.2, 0, 1); expo8 = expo8 * expo8 * (3 - 2 * expo8)
    # 硬岸：港區的填海地（細格高度 1.5 m）與防波堤、碼頭
    hard = np.zeros((CN, CN), bool)
    if hardG is not None:
        hard = rasterio.features.rasterize([(hardG.buffer(30.0), 1)], out_shape=(CN, CN), transform=tr, fill=0, dtype='uint8').astype(bool)
    Zf, Xf = np.meshgrid(cx, cx, indexing='ij')
    inFp = (Xf >= fx0) & (Xf <= min(fx1, PORT_X_MAX)) & (Zf >= fz0) & (Zf <= fz1)
    hf = np.full((CN, CN), -99.0, np.float32)
    hf[inFp] = nd.map_coordinates(fine, [(Zf[inFp] - fz0) / fs, (Xf[inFp] - fx0) / fs], order=0)
    hard |= np.abs(hf - 1.5) < 0.04
    del Zf, Xf, inFp, hf
    h4 = hard[::2, ::2] & ~water[::2, ::2]
    w4 = water[::2, ::2]
    _, (iy, ix) = nd.distance_transform_edt(w4, return_indices=True)
    hardNear = h4[iy, ix].astype(np.float32); del iy, ix
    hardNear = nd.gaussian_filter(hardNear, 3.0)
    expo = nd.zoom(expo8, 2.0, order=1)[:w4.shape[0], :w4.shape[1]]
    expo = expo * (1.0 - 0.9 * hardNear)
    expo = nd.gaussian_filter(nd.grey_dilation(expo, size=5), 1.5)       # 往岸上多蓋一點（岸邊的像素內插時不會取到 0）
    expo = np.kron(expo, np.ones((2, 2), np.float32))[:CN, :CN]
    expoq = np.clip(np.round(expo * 255), 0, 255).astype(np.uint8)
    print('exposure mean over water', expo[water].mean(), flush=True)
    q = np.clip(np.round(sdf + 128), 0, 255).astype(np.uint8)
    os.makedirs(os.path.join(ROOT, 'assets', 'terrain', 'd03'), exist_ok=True)
    # 圖檔：R = 距離場、G = 浪的外露程度、B = 離水邊（陸地上）或離岸（水面上）的距離（10 m 一單位，最多 2550 m）
    #   第 45.28 版：水面上的 B 改存離岸多遠（同樣 10 m 一單位）；R 通道的正負分得出是陸地還是水面
    landq = np.clip(np.round(np.where(water, dw_keep, dl_keep) / 10.0), 0, 255).astype(np.uint8)
    # dl_keep 留著：衛星底色的港區分區也要用
    Image.fromarray(np.stack([q, expoq, landq], -1)).save(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png'), optimize=True)
    sdfq = q.astype(np.float32) - 128.0
    print('sdf png', os.path.getsize(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')), flush=True)

    def sdf_at(X, Z):
        return nd.map_coordinates(sdfq, [(Z + HALF) / CG - 0.5, (X + HALF) / CG - 0.5], order=1, mode='nearest')

    # ---------------- 網格頂點的畫面高度修正
    # 規則：距離陸地（距離場 > 0）不到一格半的頂點，畫面高度至少 RIM（水面上），所以「距離場說是陸地」的地方網格一定在水面上；
    #   多出來的水面上的部分由著色器依距離場裁掉（看到底下的海），岸邊再立一道岸壁（d03_coast.bin 的折線）擋住縫隙
    RIM = 2.2
    N1 = h.shape[0]
    g = -HALF + np.arange(N1) * GRID
    GZ, GX = np.meshgrid(g, g, indexing='ij')
    vis = visual(h)
    sc = sdf_at(GX, GZ)
    inFine = (GX > fx0) & (GX < fx1) & (GZ > fz0) & (GZ < fz1)
    edgeC = np.maximum(np.abs(GX), np.abs(GZ)) > HALF - EDGE_FADE - 600
    rc = (sc > -GRID * 1.5) & (vis < RIM) & ~edgeC
    # 陸地上（距離場 > 0）卻低於 RIM 的頂點也抬（資料是水、距離場是陸地：沙洲、橋頭）
    # 第 45.27 版（導演：鋸齒只是被填平，還是看得到）：岸線外的頂點原本一律抬到 RIM，旁邊陸地比 RIM 高（碼頭 4.2 m）時，
    #   跨過岸線的三角形是斜的、斜的方向一格一格不同，裁出來的岸線雖然平順，地面的明暗和岸壁的上緣還是沿著網格一階一階。
    #   改成：水那一側的頂點抬到「旁邊陸地頂點的高度」（3 × 3 內最高的），岸線附近的地面是平的一路延伸到岸線，岸壁的上緣也是直的
    #   再把岸線兩側一格半內（陸地、水面兩邊）的高度沿著岸線平滑一次：岸壁的上緣不會隨網格一高一低（每 72 m 一個起伏）
    landC = sc > 0

    def coast_heights(vis_, land_, band_):
        _, (iy, ix) = nd.distance_transform_edt(~land_, return_indices=True)
        filled = np.maximum(vis_, RIM)[iy, ix]                       # 水面那一側：用最近的陸地頂點的高度
        sm = nd.gaussian_filter(filled, 1.1)
        return np.where(band_, np.maximum(RIM, sm), np.where(land_, np.maximum(vis_, RIM), RIM))

    bandC = (np.abs(sc) < GRID * 1.6) & ~edgeC
    tgtC = coast_heights(vis, landC, bandC)
    rc = (rc | bandC) & (np.abs(tgtC - vis) > 0.05)
    ci = np.nonzero(rc.reshape(-1))[0].astype(np.int32)
    cy = tgtC.reshape(-1)[ci].astype(np.float32)
    # 細格：網格是 36 m（每隔一個細格點）
    FZ, FX = np.meshgrid(fz0 + np.arange(fnz) * fs, fx0 + np.arange(fnx) * fs, indexing='ij')
    sf = sdf_at(FX, FZ)
    visF = visual(fine)
    border = (np.abs(FX - fx0) < 1) | (np.abs(FX - fx1) < 1) | (np.abs(FZ - fz0) < 1) | (np.abs(FZ - fz1) < 1)
    sfc = nd.map_coordinates(sc, [(FZ + HALF) / GRID, (FX + HALF) / GRID], order=1)     # 邊界上用粗格的規則（接縫兩邊一致）
    even = (np.arange(fnz)[:, None] % 2 == 0) & (np.arange(fnx)[None, :] % 2 == 0)
    # 細格（36 m 的網格 = 偶數格點）：同樣抬到旁邊陸地的高度
    visE = visF[::2, ::2]; sfE = sf[::2, ::2]
    bandE = np.abs(sfE) < 36 * 1.6
    tgtE = coast_heights(visE, sfE > 0, bandE)
    tgtF = np.full(visF.shape, RIM, np.float64); tgtF[::2, ::2] = tgtE
    bandF = np.zeros(visF.shape, bool); bandF[::2, ::2] = bandE
    rf = (((sf > -36 * 1.5) & (visF < RIM)) | bandF) & (np.abs(tgtF - visF) > 0.05) & even
    # 邊界：和粗格同一個頂點（每 4 個細格點）照粗格的值，接縫兩邊一致
    gxC = np.clip(np.round((FX + HALF) / GRID).astype(int), 0, N1 - 1); gzC = np.clip(np.round((FZ + HALF) / GRID).astype(int), 0, N1 - 1)
    onC = border & (np.abs(FX - (-HALF + gxC * GRID)) < 1) & (np.abs(FZ - (-HALF + gzC * GRID)) < 1)
    cyFull = np.full(N1 * N1, -1e9, np.float32); cyFull[ci] = cy
    cB = cyFull[gzC * N1 + gxC]
    rf = np.where(border, onC & (cB > -1e8), rf)
    tgtF = np.where(border, cB, tgtF)
    fi = np.nonzero(rf.reshape(-1))[0].astype(np.int32)
    fy = tgtF.reshape(-1)[fi].astype(np.float32)
    print('raise coarse', len(ci), 'fine', len(fi), flush=True)
    # ---------------- 岸壁折線：距離場的 0 等高線
    from skimage import measure
    from shapely.geometry import LineString
    polys = []
    for c in measure.find_contours(sdfq, 0.0):
        xs = -HALF + (c[:, 1] + 0.5) * CG; zs = -HALF + (c[:, 0] + 0.5) * CG
        if np.max(np.maximum(np.abs(xs), np.abs(zs))) > HALF - EDGE_FADE - 600 and np.min(np.maximum(np.abs(xs), np.abs(zs))) > HALF - EDGE_FADE - 600: continue
        if len(xs) < 3: continue
        ls = LineString(np.stack([xs, zs], 1)).simplify(2.5)
        p = np.asarray(ls.coords, np.float32)
        if len(p) >= 2: polys.append(p)
    npts = sum(len(p) for p in polys)
    print('coast polylines', len(polys), npts, flush=True)
    with open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_coast.bin'), 'wb') as f:
        f.write(b'AZC1' + struct.pack('<5i', len(ci), len(fi), len(polys), npts, 0))
        f.write(ci.tobytes()); f.write(cy.tobytes()); f.write(fi.tobytes()); f.write(fy.tobytes())
        f.write(np.array([len(p) for p in polys], np.int32).tobytes())
        for p in polys: f.write(p.astype('<f4').tobytes())

    # ---------------- 衛星底色圖
    s2 = np.load(os.path.join(GEO, 's2.npy'), mmap_mode='r')
    W0, N0, res, cols, rows = [float(x) for x in open(os.path.join(GEO, 's2_meta.txt')).read().split()]
    tx = -HALF + (np.arange(SAT_N) + 0.5) * (2 * HALF / SAT_N)
    out = np.zeros((SAT_N, SAT_N, 3), np.float32)
    for k in range(3):
        band = nd.gaussian_filter(np.asarray(s2[k], np.float32), 0.9)
        for r0 in range(0, SAT_N, 512):
            Z, X = np.meshgrid(tx[r0:r0 + 512], tx, indexing='ij')
            lat, lon = ll_of_world(X, Z)
            out[r0:r0 + 512, :, k] = nd.map_coordinates(band, [(N0 - lat) / res - 0.5, (lon - W0) / res - 0.5], order=1, mode='nearest')
        del band
    refl = out / 10000.0
    # 水面（距離場 < 0）與沒有資料的地方：用最近的陸地顏色補（雙線性取樣在海岸邊不會混進海的顏色）
    Z, X = np.meshgrid(tx, tx, indexing='ij')
    sw = sdf_at(X, Z)
    bad = (sw < 4) | (out.sum(-1) < 30)
    dfill, (iy, ix) = nd.distance_transform_edt(bad, return_indices=True)
    refl = refl[iy, ix]
    far = dfill > 12          # 離陸地 380 m 以外的海：一律是平均色（圖檔小一點）
    refl[far] = refl[~bad].mean(0)
    # 第 45.27 版（導演：台北港的地面怎麼是土黃色）：衛星影像是 2021 年的合成，港區西半部當時還在填海（拍到的是海水與沙），
    #   和現在（OpenStreetMap 的岸線）不一致。港區（細格裡高度正好 1.5 m 的填海地）改成鋪面的顏色：碼頭邊的水泥（約 60 m）、
    #   貨櫃堆場（較深的灰）、後線倉儲區（水泥）。近看的標線、接縫在著色器裡畫（WorldView.ts 的 portGround）
    fx1_ = fx0 + (fnx - 1) * fs; fz1_ = fz0 + (fnz - 1) * fs
    Zs, Xs = np.meshgrid(tx, tx, indexing='ij')
    inFs = (Xs > fx0) & (Xs < min(fx1_, PORT_X_MAX)) & (Zs > fz0) & (Zs < fz1_)
    gi = np.clip(np.round((Xs - fx0) / fs).astype(int), 0, fnx - 1); gj = np.clip(np.round((Zs - fz0) / fs).astype(int), 0, fnz - 1)
    portS = inFs & (np.abs(fine[gj, gi] - 1.5) < 0.04)
    portS = nd.binary_dilation(portS, iterations=2) & inFs
    dW = nd.map_coordinates(dl_keep, [(Zs + HALF) / CG - 0.5, (Xs + HALF) / CG - 0.5], order=1, mode='nearest')
    zone_ap = 1 - np.clip((dW - 55) / 15, 0, 1); zone_yd = np.clip((dW - 55) / 15, 0, 1) * (1 - np.clip((dW - 410) / 30, 0, 1))
    pr = 0.225 * zone_ap + 0.13 * zone_yd + 0.2 * (1 - zone_ap - zone_yd)          # 【提案】鋪面反射率：碼頭水泥 0.225、堆場 0.13、後線 0.2
    pc = np.stack([pr * 0.985, pr, pr * 1.01], -1)
    refl = np.where(portS[..., None], pc, refl)
    print('port paved px', int(portS.sum()), flush=True)
    del Zs, Xs, gi, gj, dW
    # 存成 sRGB（反射率 × 2.5）；著色器裡取樣後是線性的反射率 × 2.5
    enc = np.clip(refl * 2.5, 0, 1) ** (1 / 2.2)
    Image.fromarray(np.round(enc * 255).astype(np.uint8)).save(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'sat.jpg'), quality=86, optimize=True)
    land = ~bad
    print('sat jpg', os.path.getsize(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'sat.jpg')), 'land mean refl', refl[land].mean(0), flush=True)
    Image.fromarray(np.round(enc[::4, ::4] * 255).astype(np.uint8)).save(os.path.join(TMP, 'sat_prev.jpg'))


if __name__ == '__main__':
    main()
