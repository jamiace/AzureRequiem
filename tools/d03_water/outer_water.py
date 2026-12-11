#!/usr/bin/env python3
"""46.44（導演：該有水的地方就要有水，各水體各自的水位）：外圈（本體 ±64.8 km 以外、±194.4 km 以內）的河流、湖、池、埤塘。
   原本外圈只有海（d03_ocoast.bin）和 5 座水庫，河、湖全部沒有。
   資料：Overture base/water（OSM，ODbL）的河道面、湖、池、埤塘、水庫、滯洪池、運河面，以及河的中心線（寬 20 m）。
     不畫：本體、細部區（石門、基隆、新竹各自處理）、已有水面的水庫、泳池、污水池、溫泉、8 m 以下的溪溝渠（72 m 網格畫不出來）、
     不是橋的道路正下方（外圈道路 d03_oroads.bin）。
   水位（同 body_water.py）：每個相連的水塊各自計算。有河的水塊從入海口（0 m）往上游漫水（priority flood），入海前 1% 坡度上限
     （河口不會高出海面）；不入海的從自己最低點漫起；水塊裡的湖面是平的（取湖裡最低水位）；只有湖的水塊整片是平的
     （岸邊一圈地形的第 10 百分位 −0.4 m）。水面一律不高於岸上畫面高度 −0.3 m，水面每 24 m 最多升 1 m（不會有台階）。
   輸出 assets/terrain/lazy/d03_owat.bin（gzip）：和外圈海岸距離場同一套 2304 m 方塊（96² 格、24 m 一格），只存有內陸水的塊：
     距離場 uint8（128＋到水邊距離 m，陸地正）、水面畫面高度 int16 ×8（−32768＝沒有水面網格）、岸壁折線（距離場 0 等高線）。
   報告 _geo/water/outer_water.json。"""
import os, re, json, gzip, struct, numpy as np, scipy.ndimage as nd, shapely, pyarrow.parquet as pq
from shapely.geometry import box, Polygon, LineString
from shapely import STRtree
from skimage.morphology import reconstruction
from skimage import measure
import rasterio.features, rasterio.transform
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
GEO_OUT = os.environ.get('AZR_GEO_OUT') or GEO      # 46.52：報告可另外指定輸出資料夾
LAT0, LON0, S = 25.178, 121.410, 2.0; COS0 = np.cos(np.radians(LAT0))
HALF, BODY, T, PX = 194400.0, 64800.0, 2304.0, 96; CG = T / PX; NT = int(np.ceil(2 * HALF / T))
G72, N72 = 72.0, 5401
H72 = np.fromfile(os.path.join(GEO, 'outer_h72.f32'), np.float32).reshape(N72, N72)
def vis(h):
    h = np.asarray(h, np.float64); t = np.clip(h / 8, 0, 1); s = t * t * (3 - 2 * t)
    return np.where(h < 0, np.maximum(-120, 1.5 + h * 1.6), h + 1.5 + 12.5 * s)
def to_game(g): return shapely.transform(g, lambda c: np.stack([(c[:, 0] - LON0) * 111320.0 * COS0 * S, -(c[:, 1] - LAT0) * 111320.0 * S], 1))
BOXES = [box(-BODY, -BODY, BODY, BODY)]
for x0, z0, tl, nx, nz in [(-37376, 74752, 2048, 11, 6), (64800, 2048, 2048, 7, 9), (-91136, 76800, 2048, 9, 9)]:      # 石門、基隆、新竹細部區
    BOXES.append(box(x0, z0, x0 + tl * nx, z0 + tl * nz))
ts = open(os.path.join(ROOT, 'src', 'world', 'd03Reservoirs.ts'), encoding='utf-8').read()
RES = json.loads(re.search(r'D03_RES: D03Res\[\] = (\[.*?\]);', ts, re.S).group(1))
for r in RES:
    p = np.array(r['p']).reshape(-1, 2)
    if len(p) >= 3: BOXES.append(Polygon(p).buffer(0).buffer(80.0))
EXC = shapely.union_all(BOXES)
AREA = box(-HALF, -HALF, HALF, HALF).difference(EXC)
# ---- 水體
wt = {k: np.array(v, object) for k, v in pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['id', 'subtype', 'class', 'names', 'geometry']).to_pydict().items()}
wg = to_game(shapely.from_wkb(wt['geometry'])); tid = shapely.get_type_id(wg)
sub = wt['subtype'].astype(str); cls = wt['class'].astype(str)
SKIP = {'swimming_pool', 'reflecting_pool', 'wastewater', 'hot_spring', 'spring', 'fountain', 'fish_pass', 'ocean', 'sea', 'bay', 'strait', 'waterfall'}
ins = shapely.intersects(wg, AREA)
_ut = pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['level', 'source_tags', 'names']).to_pydict()
import sys as _s; _s.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from wfilter import underground_mask
UNDER = underground_mask(_ut['level'], _ut['source_tags'], _ut['names'])      # 46.44：地下、加蓋的水道不畫
print('underground skipped', int((ins & UNDER).sum()), flush=True)
ins &= ~UNDER
name = lambda i: ((wt['names'][i] or {}).get('primary') or '') if wt['names'][i] else ''
items = []      # (geom, kind, name)
for i in np.nonzero(ins & np.isin(tid, [3, 6]))[0]:
    if sub[i] == 'ocean' or cls[i] in SKIP: continue
    g = wg[i]
    if not g.is_valid: g = g.buffer(0)
    g = g.intersection(AREA)
    if g.is_empty or g.area < 1600: continue
    items.append((g, 'river' if (sub[i] in ('river', 'canal', 'stream') or cls[i] in ('river', 'canal', 'stream')) else 'lake', name(i)))
clines = []
for i in np.nonzero(ins & np.isin(tid, [1, 5]))[0]:
    if cls[i] != 'river' and sub[i] != 'river': continue
    g = wg[i].buffer(10.0, cap_style='flat').intersection(AREA)
    if not g.is_empty: items.append((g, 'river', name(i)))
    c = wg[i].intersection(AREA)
    if not c.is_empty: clines.append(c)
# 湖、河裡的島
lt = pq.read_table(os.path.join(GEO, 'land.parquet'), columns=['subtype', 'class', 'geometry']).to_pydict()
lg = to_game(shapely.from_wkb(np.array(lt['geometry'], object))); lsub = np.array(lt['subtype']).astype(str); lcls = np.array(lt['class']).astype(str)
landP = lg[(lsub == 'land') & np.isin(shapely.get_type_id(lg), [3, 6])]
landTree = STRtree(landP)
isl = landP[np.isin(lcls[(lsub == 'land') & np.isin(shapely.get_type_id(lg), [3, 6])], ['island', 'islet']) & (shapely.area(landP) < 5e7)]
islTree = STRtree(isl) if len(isl) else None
# 道路（外圈，不是橋）
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_oroads.bin')).read()
n = struct.unpack_from('<i', b, 4)[0]; o = 8; hd = []
for k in range(n): hd.append(struct.unpack_from('<i6f', b, o)); o += 28
roads = []
for c, hw, one, cl, j0, j1, br in hd:
    p = np.frombuffer(b, np.float32, c * 2, o).reshape(-1, 2); o += c * 8
    if br > 0.5 or c < 2: continue
    roads.append(LineString(p).buffer(hw + 2.0, cap_style='flat'))
roads = np.array(roads, object); roadTree = STRtree(roads)
print('items', len(items), 'roads', len(roads), flush=True)
geoms = []
for g, k, nm in items:
    if islTree is not None:
        h = islTree.query(g, predicate='intersects')
        if len(h): g = g.difference(shapely.union_all(isl[h]))
    if not g.is_empty: geoms.append((g, k, nm))
U = shapely.union_all([g.buffer(2.0) for g, _, _ in geoms])
parts = [p for p in shapely.get_parts(U) if p.area > 1000]
print('parts', len(parts), flush=True)
gTree = STRtree(np.array([g for g, _, _ in geoms], object))
# 46.52（斷河口）：河的中心線（不是涵洞、加蓋）一律畫成水、不被道路切斷（同 body_water.py：穿過「不是橋」的道路，現實就是橋），
#   照線柵格化（一格寬、斜向相連，不加寬河道；20 m 寬的緩衝在 24 m 格的斜線上會漏格，把河切成一段一段：冷水坑溪、茶壺溪…）
if islTree is not None:
    _cl = []
    for g in clines:
        h = islTree.query(g, predicate='intersects')
        _cl.append(g.difference(shapely.union_all(isl[h])) if len(h) else g)
    clines = [g for g in _cl if not g.is_empty]
clines = np.array(clines, object); clTree = STRtree(clines)
MOUTH_R = 3000.0
# ---- 每個水塊（多個程序平行）
M = 240.0
def work(pi):
    P = parts[pi]
    x0, z0, x1, z1 = P.bounds
    gx0 = np.floor((x0 - M + HALF) / CG); gz0 = np.floor((z0 - M + HALF) / CG); gx1 = np.ceil((x1 + M + HALF) / CG); gz1 = np.ceil((z1 + M + HALF) / CG)
    gx0, gz0 = max(0, gx0), max(0, gz0); gx1, gz1 = min(NT * PX, gx1), min(NT * PX, gz1)
    nx, nz = int(gx1 - gx0), int(gz1 - gz0)
    if nx < 3 or nz < 3: return None
    ox, oz = -HALF + gx0 * CG, -HALF + gz0 * CG
    tr = rasterio.transform.from_origin(ox, oz, CG, -CG)
    def R(gs, touched=False):
        gs = [g for g in gs if g is not None and not g.is_empty]
        if not gs: return np.zeros((nz, nx), bool)
        return rasterio.features.rasterize([(g, 1) for g in gs], out_shape=(nz, nx), transform=tr, fill=0, dtype='uint8', all_touched=touched).astype(bool)
    hit = gTree.query(P, predicate='intersects')
    mine = [geoms[k] for k in hit]
    rivG = [g for g, k, _ in mine if k == 'river']; lakG = [g for g, k, _ in mine if k == 'lake']
    rh = roadTree.query(box(ox, oz, ox + nx * CG, oz + nz * CG), predicate='intersects')
    RM = R(list(roads[rh]))
    W = (R(rivG) | R(lakG)) & ~RM
    if P.area < 6000: W |= R([P], True) & ~RM
    lh = landTree.query(box(ox, oz, ox + nx * CG, oz + nz * CG), predicate='intersects')
    LAND = R(list(landP[lh]), True) if len(lh) else np.zeros((nz, nx), bool)
    # 46.52：離海 MOUTH_R 以內的河中心線（同 body_water.py；上游路口照舊各段各自水位）
    ch = clTree.query(P, predicate='intersects')
    CLnew = np.zeros((nz, nx), bool); CL = CLnew
    if len(ch) and not LAND.all():
        CL = R([shapely.intersection(c, P) for c in clines[ch]]) & (nd.distance_transform_edt(LAND) * CG <= MOUTH_R)
        CLnew = CL & ~W; W |= CL
    if not W.any(): return None
    cxs = ox + (np.arange(nx) + 0.5) * CG; czs = oz + (np.arange(nz) + 0.5) * CG
    J, I = np.meshgrid((czs + HALF) / G72, (cxs + HALF) / G72, indexing='ij')
    H = nd.map_coordinates(H72, [J, I], order=1, mode='nearest').astype(np.float64); V = vis(H).astype(np.float32)
    big = 1e6
    sea = ~LAND & ~W
    gbed = nd.minimum_filter(np.where(W, H, big), size=3)
    dsea = nd.distance_transform_edt(~sea) * CG if sea.any() else np.full((nz, nx), 1e9)
    lev = np.full((nz, nx), np.nan)
    lab, nl = nd.label(W, structure=np.ones((3, 3)))
    RIV = R(rivG) & W
    LID = rasterio.features.rasterize([(g, i + 1) for i, g in enumerate(lakG)], out_shape=(nz, nx), transform=tr, fill=0, dtype='int32') if lakG else np.zeros((nz, nx), np.int32)
    rivComp = np.zeros(nl + 1, bool); rivComp[np.unique(lab[RIV])] = True; rivComp[0] = False
    seaAdj = nd.binary_dilation(sea, iterations=1)
    sea3 = nd.binary_dilation(sea, iterations=3)
    lakN = [nm for g, k, nm in mine if k == 'lake']
    # 46.52：河中心線離海 3 格（72 m）內也算河口（陸地柵格「碰到就算」會把海岸往外推一格，河線畫到海岸線卻碰不到海）
    mouthC = CL & sea3
    touch = np.zeros(nl + 1, bool); touch[np.unique(lab[W & (seaAdj | mouthC)])] = True; touch[0] = False
    # 有河的水塊：一次漫水（入海的從河口 0 m、不入海的從自己最低點）
    rv = W & rivComp[lab]
    mouths = []
    if rv.any():
        gF = np.where(rv, np.minimum(np.maximum(gbed, 0.0), dsea * 0.01), big)
        # 46.52（同 body_water.py）：河口一帶的河中心線河床 ≤ 離海距離 × 0.2%（72 m 地形量不到窄河道，感潮段近海面），
        #   但最多比地形低 8（山邊陡的溪不會挖成深溝）；補上的中心線格（路堤、橋下）在和海相連的水塊裡河床 = 0，不當成壩
        gF = np.where(rv & CL, np.minimum(gF, np.maximum(dsea * 0.002, H - 8.0)), gF)
        gF = np.where(rv & CLnew & touch[lab], 0.0, gF)
        seedm = rv & (seaAdj | mouthC)
        gF[seedm] = 0.0
        mins = np.asarray(nd.minimum(gF, lab, np.arange(nl + 1)))
        seed = np.full((nz, nx), big); seed[seedm] = 0.0
        own = rv & ~touch[lab]
        seed = np.where(own & (gF <= mins[lab] + 1e-4), gF, seed)
        seed = np.maximum(seed, gF)
        fl = reconstruction(seed, gF, method='erosion')
        lev = np.where(rv, fl, lev)
        # 水塊裡的湖面：平的（湖裡最低水位）
        # 46.44（鯉魚潭整片沉到壩下游的河面）：湖面＝湖裡地形（72 m DEM 在湖裡就是水面）的第 20 百分位 − 0.4，
        #   不低於漫水的水位、不高於岸邊一圈的第 10 百分位 − 0.3；壩下游的河可以比湖低（壩），不受坡度上限影響
        lr = np.where(rv, LID, 0)
        if lr.any():
            lo = nd.find_objects(lr)
            for li, sl in enumerate(lo, 1):
                if sl is None: continue
                sl = (slice(max(0, sl[0].start - 3), sl[0].stop + 3), slice(max(0, sl[1].start - 3), sl[1].stop + 3))
                m = lr[sl] == li
                if not m.any(): continue
                Hs = H[sl]; inner = nd.binary_erosion(m) if nd.binary_erosion(m).any() else m
                ring = nd.binary_dilation(m, iterations=2) & ~W[sl]
                Lk = max(float(np.nanmin(lev[sl][m])), float(np.percentile(Hs[inner], 50)) - 0.4)
                if ring.any(): Lk = min(Lk, float(np.percentile(Hs[ring], 20)) - 0.3)
                Lk = max(Lk, 0.0)
                if (m & sea3[sl]).any() or lakN[li - 1].endswith('港'): Lk = 0.0      # 接海（72 m 內）的湖、潟湖、港池、漁港：海面
                lv = lev[sl]; lv[m] = Lk
        if seedm.any(): mouths.append(float(np.nanmax(lev[seedm])))
    # 只有湖、池的水塊：整片平的
    objs = nd.find_objects(lab)
    for k in range(1, nl + 1):
        if rivComp[k]: continue
        sl = objs[k - 1]; sl = (slice(max(0, sl[0].start - 3), sl[0].stop + 3), slice(max(0, sl[1].start - 3), sl[1].stop + 3))
        m = lab[sl] == k
        rg = nd.binary_dilation(m, iterations=2) & ~W[sl]
        Hs = H[sl]; hs = Hs[rg] if rg.any() else Hs[m]
        L0 = float(np.percentile(hs, 10)) - 0.4; L0 = min(L0, float(np.median(Hs[m])) + 1.0); L0 = max(L0, 0.0)
        if touch[k] or (m & sea3[sl]).any() or any(lakN[i - 1].endswith('港') for i in np.unique(LID[sl][m]) if i > 0): L0 = 0.0
        lv = lev[sl]; lv[m] = L0
    yw = (vis(lev) - 1.5)
    Vd = np.where(~W, V, big); cap = nd.minimum_filter(Vd, size=7) - 0.3
    _la = np.bincount(LID.ravel(), minlength=len(lakG) + 1); _big = _la * CG * CG / 4 >= 50000; _big[0] = False
    LK = _big[LID]      # 0.05 km²（真實）以上的湖：水面固定；小池塘照坡度上限接到河
    over = W & ~LK & (lev > 0) & (yw > cap); capped = int(over.sum())
    yw = np.where(over, np.maximum(cap, 0.0), yw)
    yw = np.where(W & ((lev <= 0.02) | ~np.isfinite(yw)), 0.0, yw)
    ywc = np.where(W, yw, big)
    for it in range(3000):
        e = nd.grey_erosion(ywc, size=3) + 1.0
        nw = np.where(W & ~LK, np.minimum(ywc, e), np.where(W, ywc, big))      # 湖面固定（平的）
        if np.array_equal(nw, ywc): break
        ywc = nw
    yw = np.where(W, ywc, np.nan).astype(np.float32)
    z0m = W & (yw <= 0.05); adj = nd.binary_dilation(z0m) & W & (yw > 0.05)
    step = float(yw[adj].max()) if adj.any() else 0.0
    if adj.any():
        _a = np.argmax(np.where(adj, yw, -1)); _j, _i = divmod(int(_a), nx); stepAt = (float(cxs[_i]), float(czs[_j]))
    else: stepAt = None
    # 距離場：向量邊界的精確距離（去掉道路），格子遮罩一致
    Pg = shapely.union_all([g for g in rivG + lakG]).buffer(0)
    if len(rh): Pg = Pg.difference(shapely.union_all(list(roads[rh])))
    dl = nd.distance_transform_edt(~W) * CG; dw = nd.distance_transform_edt(W) * CG
    sdf = np.clip(np.where(W, -(dw - CG * 0.5), dl - CG * 0.5), -127, 127).astype(np.float32)
    bi = np.nonzero(np.abs(sdf) < 120)
    segs = []
    for l in shapely.get_parts(Pg.boundary):
        c = np.asarray(l.coords)
        for s0 in range(0, len(c) - 1, 12): segs.append(LineString(c[s0:s0 + 13]))
    if segs and len(bi[0]):
        tree = STRtree(segs)
        _, dist = tree.query_nearest(shapely.points(cxs[bi[1]], czs[bi[0]]), return_distance=True, all_matches=False)
        inside = shapely.contains_xy(Pg, cxs[bi[1]], czs[bi[0]])
        sdf[bi] = np.clip(np.where(inside, -dist, dist), -127, 127)
    sdf = np.where(W & (sdf >= 0), -1.0, sdf); sdf = np.where(~W & (sdf < 0) & RM, 1.0, sdf)
    sdf = np.where(~W & (sdf < 0) & ~nd.binary_dilation(W, iterations=1), 1.0, sdf).astype(np.float32)
    Wd = sdf < 0
    _, (iy, ix) = nd.distance_transform_edt(~W, return_indices=True)
    yfill = np.where(W, yw, yw[iy, ix])
    hasY = Wd & np.isfinite(yfill)      # 水位 0（和海相連）的格也畫水面網格（y＝0）：洞裡不靠海面
    yfill = np.where(np.isfinite(yfill), np.maximum(yfill, 0.0), yfill)
    ext = nd.binary_dilation(hasY, iterations=2)
    _, (iy2, ix2) = nd.distance_transform_edt(~hasY, return_indices=True)
    yx = np.where(hasY, yfill, yfill[iy2, ix2]); yx = np.where(ext & ~Wd, np.minimum(yx, V - 0.3), yx)
    yx = np.where(ext, yx, np.nan).astype(np.float32)
    walls = []
    for c in measure.find_contours(sdf, 0.0):
        if len(c) < 3: continue
        xs = ox + (c[:, 1] + 0.5) * CG; zs = oz + (c[:, 0] + 0.5) * CG
        p = np.asarray(LineString(np.stack([xs, zs], 1)).simplify(3.0).coords, np.float32)
        if len(p) >= 2: walls.append(p)
    named = []
    for g, k, nm in mine:
        if not nm or g.area < 40000: continue
        m = R([g]) & W
        if m.any():
            lv = lev[m]; lv = lv[np.isfinite(lv)]
            named.append((nm, k, float(lv.min()) if len(lv) else None, float(lv.max()) if len(lv) else None, float(m.sum()) * CG * CG / 4e6, (int(gx0), int(gz0), float(m.sum()))))
    return (int(gx0), int(gz0), int(gx1), int(gz1), sdf, yx, Wd, walls, named, nl, mouths, (step, stepAt), capped)
if __name__ == '__main__':
    import multiprocessing as mp
    SDF = {}; YW = {}; WALLS = []
    def tile_arrays(ti, tj):
        k = (ti, tj)
        if k not in SDF: SDF[k] = np.full((PX, PX), 127.0, np.float32); YW[k] = np.full((PX, PX), np.nan, np.float32)
        return SDF[k], YW[k]
    steps = []; rep_named = {}; tot_cells = 0; tot_mouth = []; tot_step = 0.0; capped = 0; nbodies = 0; seen = set()
    order = sorted(range(len(parts)), key=lambda k: -parts[k].envelope.area)      # 大的先跑
    with mp.Pool(int(os.environ.get('OW_PROCS', '12'))) as pool:
        for done, r in enumerate(pool.imap_unordered(work, order, chunksize=1)):
            if done % 250 == 0: print('part', done, '/', len(parts), 'tiles', len(SDF), flush=True)
            if r is None: continue
            gx0, gz0, gx1, gz1, sdf, yx, Wd, walls, named, nl, mouths, step, cp = r
            nbodies += nl; tot_mouth += mouths; steps.append(step); tot_step = max(tot_step, step[0]); capped += cp; WALLS += walls; tot_cells += int(Wd.sum())
            for tj in range(gz0 // PX, (gz1 - 1) // PX + 1):
                for ti in range(gx0 // PX, (gx1 - 1) // PX + 1):
                    a0, a1 = max(gz0, tj * PX), min(gz1, (tj + 1) * PX); b0, b1 = max(gx0, ti * PX), min(gx1, (ti + 1) * PX)
                    if a0 >= a1 or b0 >= b1: continue
                    ls = (slice(a0 - gz0, a1 - gz0), slice(b0 - gx0, b1 - gx0))
                    if not (sdf[ls] < 120).any() and not np.isfinite(yx[ls]).any(): continue
                    St, Yt = tile_arrays(ti, tj)
                    ts_ = (slice(a0 - tj * PX, a1 - tj * PX), slice(b0 - ti * PX, b1 - ti * PX))
                    St[ts_] = np.minimum(St[ts_], sdf[ls])
                    y0 = Yt[ts_]; y1 = yx[ls]
                    Yt[ts_] = np.where(np.isfinite(y1) & (~np.isfinite(y0) | Wd[ls]), np.where(np.isfinite(y0), np.fmin(y0, y1), y1), y0)
            for nm, k, lo, hi, a, key in named:
                if (nm, key) in seen: continue
                seen.add((nm, key))
                rr = rep_named.setdefault(nm, {'kind': k, 'level_real_m': [9e9, -9e9], 'area_km2_real': 0.0})
                if lo is not None: rr['level_real_m'] = [round(min(rr['level_real_m'][0], lo / 2), 2), round(max(rr['level_real_m'][1], hi / 2), 2)]
                rr['area_km2_real'] = round(rr['area_km2_real'] + a, 4)
    # ---- 輸出
    # 合併後再檢查一次：水面不高於離水邊 30 m 以上的岸（同 check_owat.py），高出的壓到岸 − 0.3
    fixed = 0
    for (ti, tj) in list(SDF.keys()):
        St, Yt = SDF[(ti, tj)], YW[(ti, tj)]
        dry = St > 30      # 海底在下面再排除
        if not dry.any(): continue
        xs = -HALF + ti * T + (np.arange(PX) + 0.5) * CG; zs = -HALF + tj * T + (np.arange(PX) + 0.5) * CG
        J, I = np.meshgrid((zs + HALF) / 72, (xs + HALF) / 72, indexing='ij')
        Vt = vis(nd.map_coordinates(H72, [J, I], order=1, mode='nearest'))
        mn = nd.minimum_filter(np.where(dry & (Vt > 0.3), Vt, 1e9), size=5)
        bad = (St < 0) & np.isfinite(Yt) & (Yt > mn - 0.3) & (mn < 1e8)
        if bad.any(): Yt[bad] = np.nan; St[bad] = np.maximum(St[bad], 1.0); fixed += int(bad.sum())      # 這幾格不當水（畫地面）
    print('bank fix cells', fixed, flush=True)
    keys = sorted(SDF.keys())
    idx = np.full((NT, NT), -1, np.int16)
    for k, (ti, tj) in enumerate(keys): idx[tj, ti] = k
    sd = np.stack([np.clip(np.round(SDF[k] + 128), 0, 255).astype(np.uint8) for k in keys]) if keys else np.zeros((0, PX, PX), np.uint8)
    yq = np.stack([np.where(np.isfinite(YW[k]), np.clip(np.round(YW[k] * 8), -32000, 32000), -32768).astype(np.int16) for k in keys]) if keys else np.zeros((0, PX, PX), np.int16)
    with gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_owat.bin'), 'wb', compresslevel=9) as f:
        f.write(b'AZW2' + struct.pack('<5i', NT, int(T), PX, len(keys), len(WALLS)))
        f.write(idx.tobytes()); f.write(sd.tobytes()); f.write(yq.tobytes())
        f.write(np.array([len(p) for p in WALLS], np.int32).tobytes())
        for p in WALLS: f.write(p.astype('<f4').tobytes())
    A = CG * CG / 4
    rep = {'water_km2_real': round(tot_cells * A / 1e6, 3), 'bodies': nbodies, 'parts': len(parts), 'tiles': len(keys),
           'mouth_level_max_real_m': round(max(tot_mouth) / 2, 3) if tot_mouth else None, 'mouths': len(tot_mouth),
           'step_at_zero_level_max_visual': round(tot_step, 3), 'top_steps': [[round(v, 2), [round(c) for c in at]] for v, at in sorted(steps, key=lambda t: -t[0])[:8] if at], 'capped_by_bank_cells': capped, 'wall_lines': len(WALLS), 'named': rep_named}
    json.dump(rep, open(os.path.join(GEO_OUT, 'outer_water.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in rep.items() if k != 'named'}, ensure_ascii=False))
