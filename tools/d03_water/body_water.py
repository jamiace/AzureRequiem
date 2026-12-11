#!/usr/bin/env python3
"""46.42（導演：該有水的地方就要有水，各水體各自的水位）：主地圖（本體 ±64.8 km）的內陸水面。
   原本：海岸距離場（coast_sdf.png）在河道上挖洞，洞裡看到的是 0 m 的海面；上游的河也是 0 m，中小型河段、湖、埤塘被面積與高度門檻濾掉。
   現在：
     ① 水面範圍 = 原本畫成水的（海、河）∪ Overture base/water 的河道面、湖、池、埤塘、水庫、滯洪池（OSM，ODbL）∪ 河的中心線（寬 20 m）。
        已有自己水面的水庫（石門、後池、翡翠、落水池、粗坑）與翡翠細部區不重複。泳池、污水池、溫泉不算。8 m 以下的溪、溝、渠（72 m 網格畫不出來）不算。
     ② 水位：和海相連的整個水系從海（0 m）往上游「漫水」：每一格的水位 = 從海走到這一格、沿途河床高度最大值的最小值（priority flood），
        所以水位從河口 0 m 一路單調往上游升高，河口和海面之間沒有台階；不和海相連的河段從自己的最低點漫起；湖、池、埤塘是平的
        （岸邊一圈地形的第 10 百分位 −0.4 m）。水位一律不高於旁邊岸上的畫面高度 −0.3 m。
     ③ 河床：距離場在新的水面挖洞（網格頂點不動，著色器逐像素裁掉，岸邊有護岸），洞裡畫水面網格（d03_wlev.bin）。
   輸出：assets/terrain/d03/coast_sdf.png（R、G、B 三個通道）、assets/terrain/lazy/d03_wlev.bin、_geo/water/body_water.json（報告）、
        _geo/water/body_water_png（預覽）。之後：build_d03_water.py → coast_walls.py（岸壁折線）→ raise_edge.ts。"""
import os, re, json, numpy as np, scipy.ndimage as nd, shapely, pyarrow.parquet as pq, struct
from shapely.geometry import box, Polygon
from shapely import STRtree
from PIL import Image
import rasterio.features, rasterio.transform
from skimage.morphology import reconstruction
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
GEO_OUT = os.environ.get('AZR_GEO_OUT') or GEO      # 46.56：報告、npy 可另外指定輸出資料夾
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = np.cos(np.radians(LAT0)); HALF = 64800.0; CG = 20.0; CN = 6480; G72 = 72.0; N1 = 1801
P_SDF = os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')
BK = os.path.join(GEO, 'coast_sdf_46.41.png')
if not os.path.exists(BK): import shutil; shutil.copy(P_SDF, BK)
img = np.array(Image.open(BK)); sdf0 = img[..., 0].astype(np.float32) - 128
O = sdf0 < 0                                   # 原本畫成水的
hv = np.fromfile(os.path.join(GEO, 'body_h72.f32'), np.float32).reshape(2, N1, N1)
cx = -HALF + (np.arange(CN) + 0.5) * CG
fi = (cx + HALF) / G72
def to20(a):
    out = np.empty((CN, CN), np.float32)
    for r0 in range(0, CN, 648):
        jj, ii = np.meshgrid(fi[r0:r0 + 648], fi, indexing='ij')
        out[r0:r0 + 648] = nd.map_coordinates(a, [jj, ii], order=1, mode='nearest')
    return out
H = to20(hv[0]); V = to20(hv[1]); del hv
def vis(h):
    h = np.asarray(h, np.float64); t = np.clip(h / 8, 0, 1); s = t * t * (3 - 2 * t)
    return np.where(h < 0, np.maximum(-120, 1.5 + h * 1.6), h + 1.5 + 12.5 * s)
def to_game(g): return shapely.transform(g, lambda c: np.stack([(c[:, 0] - LON0) * 111320.0 * COS0 * S, -(c[:, 1] - LAT0) * 111320.0 * S], 1))
tr = rasterio.transform.from_origin(-HALF, -HALF, CG, -CG)
def R(gs, touched=False):
    gs = [g for g in gs if g is not None and not g.is_empty]
    if not gs: return np.zeros((CN, CN), bool)
    return rasterio.features.rasterize([(g, 1) for g in gs], out_shape=(CN, CN), transform=tr, fill=0, dtype='uint8', all_touched=touched).astype(bool)
bb = box(-HALF, -HALF, HALF, HALF)
# ---- 排除：已有水面的水庫、翡翠細部區
ts = open(os.path.join(ROOT, 'src', 'world', 'd03Reservoirs.ts'), encoding='utf-8').read()
RES = json.loads(re.search(r'D03_RES: D03Res\[\] = (\[.*?\]);', ts, re.S).group(1))
resP = []
for r in RES:
    p = np.array(r['p']).reshape(-1, 2)
    if len(p) >= 3: resP.append(Polygon(p).buffer(0))
EXC = shapely.union_all(resP).buffer(80.0).union(box(27136, 51200, 27136 + 8 * 2048, 51200 + 6 * 2048))
# ---- Overture 水體
wt = {k: np.array(v, object) for k, v in pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['id', 'subtype', 'class', 'names', 'geometry']).to_pydict().items()}
wg = to_game(shapely.from_wkb(wt['geometry'])); tid = shapely.get_type_id(wg)
sub = wt['subtype'].astype(str); cls = wt['class'].astype(str)
ins = shapely.intersects(wg, bb)
_ut = pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['level', 'source_tags', 'names']).to_pydict()
import sys as _s; _s.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from wfilter import underground_mask
UNDER = underground_mask(_ut['level'], _ut['source_tags'], _ut['names'])      # 46.44：地下、加蓋的水道不畫
print('underground skipped', int((ins & UNDER).sum()), flush=True)
ins &= ~UNDER
SKIP_CLS = {'swimming_pool', 'reflecting_pool', 'wastewater', 'hot_spring', 'spring', 'fountain', 'fish_pass', 'ocean', 'sea', 'bay', 'strait', 'waterfall'}
name = lambda i: ((wt['names'][i] or {}).get('primary') or '') if wt['names'][i] else ''
polys = []      # (geom, kind, name, id)
for i in np.nonzero(ins & np.isin(tid, [3, 6]))[0]:
    if sub[i] == 'ocean' or cls[i] in SKIP_CLS: continue
    g = wg[i]
    if not g.is_valid: g = g.buffer(0)
    g = g.intersection(bb).difference(EXC)
    if g.is_empty or g.area < 1600: continue
    kind = 'river' if sub[i] in ('river', 'canal', 'stream') or cls[i] in ('river', 'canal', 'stream') else 'lake'
    polys.append((g, kind, name(i), str(wt['id'][i])))
lines = []; clines = []
for i in np.nonzero(ins & np.isin(tid, [1, 5]))[0]:
    if cls[i] != 'river' and sub[i] != 'river': continue
    g = wg[i].intersection(bb)
    if g.is_empty: continue
    c = g.difference(EXC)
    if not c.is_empty: clines.append(c)
    g = g.buffer(10.0, cap_style='flat').difference(EXC)
    if not g.is_empty: lines.append((g, 'river', name(i), str(wt['id'][i])))
print('polys', len(polys), 'river lines', len(lines), flush=True)
# 湖、河裡的島（Overture base/land 的 island、islet；OSM 有些池塘的外框沒有把島挖掉）：不放水
_lt = pq.read_table(os.path.join(GEO, 'land.parquet'), columns=['subtype', 'class', 'geometry']).to_pydict()
_lg = to_game(shapely.from_wkb(np.array(_lt['geometry'], object)))
_isl = (np.array(_lt['subtype']).astype(str) == 'land') & np.isin(np.array(_lt['class']).astype(str), ['island', 'islet']) & np.isin(shapely.get_type_id(_lg), [3, 6])
_isl &= shapely.area(_lg) < 5e7
ISL = _lg[_isl]; ISL = ISL[shapely.intersects(ISL, bb)]
if len(ISL):
    isl_tree = STRtree(ISL)
    def noisl(g):
        hit = isl_tree.query(g, predicate='intersects')
        return g.difference(shapely.union_all(ISL[hit])) if len(hit) else g
    polys = [(noisl(g), k, n, i) for g, k, n, i in polys]
    lines = [(noisl(g), k, n, i) for g, k, n, i in lines]
    clines = [noisl(g) for g in clines]
riverG = [p[0] for p in polys if p[1] == 'river'] + [l[0] for l in lines]
lakeG = [p[0] for p in polys if p[1] == 'lake']
Rm = R(riverG); Lm = R(lakeG)
# 不是橋的道路（主地圖街巷，d03_broads.bin）底下不放新的水：河道面在 OSM 常畫到堤防，堤外的河濱道路、自行車道、池塘的堤上小路會泡在水裡
import gzip as _gz
_b = _gz.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_broads.bin')).read()
_n = struct.unpack_from('<i', _b, 4)[0]; _o = 8; _hd = []
for _k in range(_n): _hd.append(struct.unpack_from('<i6f', _b, _o)); _o += 28
roadL = []
for c, hw, one, cl, j0, j1, br in _hd:
    p = np.frombuffer(_b, np.float32, c * 2, _o).reshape(-1, 2); _o += c * 8
    if br > 0.5 or c < 2: continue
    roadL.append(shapely.LineString(p).buffer(hw + 2.0, cap_style='flat'))
ROADM = R(roadL)
print('roads', len(roadL), flush=True)
Rm &= ~(ROADM & ~O); Lm &= ~(ROADM & ~O)
# 真正的海：OSM 海岸線圍出的陸地以外（Overture base/land）
lt = pq.read_table(os.path.join(GEO, 'land.parquet'), columns=['subtype', 'geometry']).to_pydict()
lg = shapely.from_wkb(np.array(lt['geometry'], object)); lsel = (np.array(lt['subtype']) == 'land') & np.isin(shapely.get_type_id(lg), [3, 6])
landG = to_game(lg[lsel]); landG = landG[shapely.intersects(landG, box(-HALF - 400, -HALF - 400, HALF + 400, HALF + 400))]
LAND = R(list(landG))
# 46.52（斷河口）：離海 MOUTH_R 以內，河的中心線（OSM waterway=river，不是涵洞、加蓋）一律畫成水、不被道路切斷：
#   中心線穿過「不是橋」的道路，現實就是橋（涵洞已由 wfilter 排除），否則河口在路口斷成兩段，上游那段自己一個水位、接不到海（金山清水溪…）。
#   中心線照線柵格化（一格寬、斜向相連，不加寬河道）：20 m 寬的緩衝在斜線上會漏格，把河切成一段一段。
#   只做河口一帶：上游的路口照舊各段各自水位（全圖都接會讓山裡的湖、河段水位跟著變，不在這次範圍）。
MOUTH_R = 3000.0
CLm = R(clines) & (nd.distance_transform_edt(LAND) * CG <= MOUTH_R)
CLnew = CLm & ~Rm & ~O
print('river centre-line cells near mouths', int(CLm.sum()), 'new', int(CLnew.sum()), 'under roads', int((CLm & ROADM & ~O).sum()), flush=True)
Rm |= CLm
# 細的面（20 m 格中心沒落在裡面）：用碰到就算，至少畫得出來（距離場另外用精確距離）
Lm |= R([g for g in lakeG if g.area < 6000], True) & ~O & ~ROADM
add = (Rm | Lm) & ~O
W = O | Rm | Lm
print('added cells', int(add.sum()), 'real km2', add.sum() * CG * CG / 4e6, flush=True)
# ---- 水位（原始高度）
bankR = W.copy()
dry = ~W
big = np.float32(1e6)
# 岸上的高度：每一格水面附近 ±60 m 內乾地的最低畫面高度 → 水位上限（畫面高度空間）
Vd = np.where(dry, V, big)
Vd[:4] = big; Vd[-4:] = big; Vd[:, :4] = big; Vd[:, -4:] = big      # 地圖最外一圈網格往海底收，不當成岸
vcap = nd.minimum_filter(Vd, size=7)
gbed = nd.minimum_filter(np.where(W, H, big), size=3)            # 河床：±20 m 最低
lev = np.full((CN, CN), np.nan, np.float32)
lab, nl = nd.label(W, structure=np.ones((3, 3)))
sea = np.zeros(nl + 1, bool)
edgeL = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
sea[edgeL[edgeL > 0]] = True
seaCells = W & ~LAND & sea[lab]
riverish = Rm | O
comp_river = np.zeros(nl + 1, np.float64); comp_all = np.zeros(nl + 1, np.float64)
comp_river[:] = nd.sum(riverish, lab, np.arange(nl + 1)); comp_all[:] = nd.sum(W, lab, np.arange(nl + 1))
# 河：priority flood（reconstruction by erosion）
gF = np.where(W, np.maximum(gbed, -50.0), big).astype(np.float64)
# 河口：入海前的河床不高於「離海距離 × 1%」（沙灘、堤防在 DEM 裡比海高，會讓河口的水位高出海面一截）
dsea = nd.distance_transform_edt(~seaCells) * CG
gF = np.where(W, np.minimum(gF, dsea * 0.01), gF)
# 46.56：河口一帶（離海 MOUTH_R 內）的河中心線：72 m 地形量不到窄河道（沙丘、堤防、路堤在 DEM 裡比河高），河床當成
#   「離海距離 × 0.2%」（感潮段近海面），但最多比地形低 8（山邊陡的溪不會挖成深溝）。補上的中心線格（路堤、橋下）
#   在和海相連的水塊裡河床 = 0，不當成壩；上游那段從接上的地方往上漫水，水位往海一路不升
gF = np.where(CLm, np.minimum(gF, np.maximum(dsea * 0.002, H - 8.0)), gF)
_hs = nd.sum(seaCells, lab, np.arange(nl + 1)) > 0
gF = np.where(CLnew & _hs[lab], 0.0, gF)
seed = np.full((CN, CN), big, np.float64)
seed[seaCells] = 0.0
flowC = sea | (comp_river > 0.5 * np.maximum(comp_all, 1))        # 河為主的水塊（不和海相連的也是：從自己最低點漫起）
flowC[0] = False
mins = nd.minimum(gF, lab, np.arange(nl + 1))
# 不和海相連、河為主的水塊：種子＝這塊最低的那一格
hasSea = nd.sum(seaCells, lab, np.arange(nl + 1)) > 0
ncm = flowC & ~hasSea
if ncm.any():
    m = ncm[lab] & (gF <= mins[lab] + 1e-4)
    seed[m] = gF[m]
seed = np.maximum(seed, 0)
gF2 = np.where(flowC[lab] & W, np.maximum(gF, 0), big)
gF2[seaCells] = 0.0
seed = np.where(flowC[lab] & W, np.minimum(seed, big), big)
seed = np.maximum(seed, gF2)       # reconstruction 要 seed >= mask
fl = reconstruction(seed, gF2, method='erosion').astype(np.float32)
lev = np.where(flowC[lab] & W, fl, lev)
# 46.43：河道裡的湖（攔河堰、壩後面的湖：鳶山湖、直潭壩水庫…）也要是平的：取這個湖面裡最低的水位（出口）。
#   上游流進來的河段由下面的坡度上限慢慢降到湖面（只會往下壓，不會高出岸）
lakeId = np.zeros((CN, CN), np.int32)
if lakeG:
    lakeId = rasterio.features.rasterize([(g, k + 1) for k, g in enumerate(lakeG)], out_shape=(CN, CN), transform=tr, fill=0, dtype='int32')
inFlowLake = (lakeId > 0) & W & flowC[lab]
if inFlowLake.any():
    lmin = nd.minimum(np.where(inFlowLake, lev, np.inf), np.where(inFlowLake, lakeId, 0), np.arange(len(lakeG) + 1))
    lev = np.where(inFlowLake, np.asarray(lmin, np.float32)[lakeId], lev)
print('lakes in rivers flattened', int(len(np.unique(lakeId[inFlowLake]))), flush=True)
# 湖、池、埤塘：平的
lakeComp = ~flowC; lakeComp[0] = False
objs = nd.find_objects(lab)
for k in np.nonzero(lakeComp)[0]:
    sl = objs[k - 1]
    if sl is None: continue
    sl2 = (slice(max(0, sl[0].start - 3), sl[0].stop + 3), slice(max(0, sl[1].start - 3), sl[1].stop + 3))
    mk = lab[sl2] == k; rg = nd.binary_dilation(mk, iterations=2) & ~W[sl2]
    hs = H[sl2][rg] if rg.any() else H[sl2][mk]
    L0 = float(np.percentile(hs, 10)) - 0.4
    L0 = min(L0, float(np.median(H[sl2][mk])) + 1.0)
    L0 = max(L0, 0.0)
    l2 = lev[sl2]; l2[mk] = L0; lev[sl2] = l2
# 上限：水面畫面高度不高於岸上 −0.3（只對高於 0 的水位）
yw = vis(lev).astype(np.float32) - 1.5
cap = vcap - 0.3
over = W & (lev > 0) & (yw > cap)
n_over = int(over.sum())
yw = np.where(over, np.maximum(cap, 0.0), yw)
yw = np.where(W & (lev <= 0.02), 0.0, yw)
yw = np.where(W & ~np.isfinite(yw), 0.0, yw)
# 坡度上限：相鄰水格的水面高差每 20 m 不超過 1 m（畫面高度）。支流接主流、河段從海面往上的地方逐漸升高，不會有台階；
#   只會把水面往下壓（低於岸更安全），所以不會超過岸
ywc = np.where(W, yw, big).astype(np.float32)
for it in range(400):
    e = nd.grey_erosion(ywc, size=3) + 1.0
    nw = np.where(W, np.minimum(ywc, e), big)
    d = float(np.max(ywc - nw)) if it % 20 == 19 else 1.0
    ywc = nw
    if d < 1e-4: break
print('slope limit iterations', it + 1, flush=True)
yw = np.where(W, ywc, yw)
print('levels done; capped cells', n_over, flush=True)
# ---- 距離場：新加的水面用精確距離（向量邊界），舊的不動
addG = shapely.union_all([g for g in riverG + lakeG]).buffer(0)
seaU = None
Wv = W.copy()
dl = nd.distance_transform_edt(~Wv) * CG; dw = nd.distance_transform_edt(Wv) * CG
sdfR = np.clip(np.where(Wv, -(dw - CG * 0.5), dl - CG * 0.5), -160, 160).astype(np.float32)
near_add = nd.binary_dilation(add, iterations=8)
bi = np.nonzero(near_add & (np.abs(sdfR) < 150))
segs = []
for l in shapely.get_parts(addG.boundary):
    c = np.asarray(l.coords)
    for i in range(0, len(c) - 1, 12): segs.append(shapely.LineString(c[i:i + 13]))
tree = STRtree(segs)
pts = shapely.points(cx[bi[1]], cx[bi[0]])
_, dist = tree.query_nearest(pts, return_distance=True, all_matches=False)
insideV = shapely.contains_xy(addG, cx[bi[1]], cx[bi[0]])
ex = np.where(insideV, -dist, dist)
# 新水面附近：取「舊距離場」和「新向量距離」中比較靠水的那個（兩者的聯集）
sdfN = sdf0.copy()
sdfN[bi] = np.minimum(sdf0[bi], ex)
# 格子遮罩和距離場一致：W 的格子一定 < 0
sdfN = np.where(W & (sdfN >= 0), -1.0, sdfN)
sdfN = np.where(ROADM & ~O & ~W, np.maximum(sdfN, 1.0), sdfN)      # 路面：陸地
out = img.copy()
out[..., 0] = np.clip(np.round(sdfN + 128), 0, 255).astype(np.uint8)
ch = (np.round(sdfN) != np.round(sdf0))
out[..., 1] = np.where(add, 0, out[..., 1]).astype(np.uint8)        # 內陸新水面：沒有拍岸浪花
dl2 = nd.distance_transform_edt(~(sdfN < 0)) * CG; dw2 = nd.distance_transform_edt(sdfN < 0) * CG
out[..., 2] = np.where(ch, np.clip(np.round(np.where(sdfN < 0, dw2, dl2) / 10.0), 0, 255), out[..., 2]).astype(np.uint8)
Image.fromarray(out).save(P_SDF, optimize=True)
# 距離場畫成水、但格子中心不在水體裡的（細的邊）：用最近的水面高度
lev = np.where(W & ~np.isfinite(lev), 0.0, lev)
_, (iy0, ix0) = nd.distance_transform_edt(~W, return_indices=True)
fillm = (sdfN < 0) & ~W
yw = np.where(fillm, yw[iy0, ix0], yw); lev = np.where(fillm, lev[iy0, ix0], lev)
# ---- 水面網格資料（d03_wlev.bin）：40×40 格一塊，存畫面高度 ×8（int16），沒有水面 −32768；只存 yw > 0.05 的格（和外擴 2 格）
Wd = (sdfN < 0)
hasY = Wd & (yw > 0.05)
ext = nd.binary_dilation(hasY, iterations=2)
_, (iy, ix) = nd.distance_transform_edt(~hasY, return_indices=True)
ywx = np.where(hasY, yw, yw[iy, ix])
ywx = np.where(ext & ~hasY, np.minimum(ywx, np.where(Wd, ywx, V - 0.3)), ywx)       # 外擴到岸上的那 2 格：不高於地面（被地形蓋住）
q = np.where(ext, np.clip(np.round(ywx * 8), -32000, 32000), -32768).astype(np.int16)
T = 40; nt = CN // T
tq = q.reshape(nt, T, nt, T).swapaxes(1, 2)
anyT = (tq != -32768).any((2, 3))
idx = np.full((nt, nt), -1, np.int32); blobs = []
for j, i in zip(*np.nonzero(anyT)):
    idx[j, i] = len(blobs); blobs.append(tq[j, i].tobytes())
import gzip
with gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_wlev.bin'), 'wb', compresslevel=9) as f:
    f.write(b'AZW1' + struct.pack('<4i', CN, T, nt, len(blobs))); f.write(idx.tobytes()); f.write(b''.join(blobs))
print('wlev tiles', len(blobs), 'cells', int(ext.sum()), flush=True)
# ---- 報告
A = CG * CG / 4
labW, nW = nd.label(Wd & ~seaCells, structure=np.ones((3, 3)))
rep_named = {}
for g, kind, nm, _id in polys + lines:
    if not nm or g.area < 40000: continue
    c = g.representative_point(); i0 = int((c.x + HALF) / CG); j0 = int((c.y + HALF) / CG)
    if 0 <= i0 < CN and 0 <= j0 < CN and Wd[j0, i0]:
        r = rep_named.setdefault(nm, {'kind': kind, 'level_real_m': [9e9, -9e9], 'area_km2_real': 0.0})
        m = R([g]) & Wd
        if m.any():
            lv = lev[m]; lv = lv[np.isfinite(lv)]
            if len(lv): r['level_real_m'] = [round(min(r['level_real_m'][0], float(lv.min()) / 2), 2), round(max(r['level_real_m'][1], float(lv.max()) / 2), 2)]
            r['area_km2_real'] = round(r['area_km2_real'] + m.sum() * A / 1e6, 4)
# 河口：和海相接的水格的水位；台階：水位 0 的格子旁邊、有水面網格的格子最高多高（畫面高度）
mouth = nd.binary_dilation(seaCells, iterations=1) & Wd & ~seaCells
z0 = Wd & (yw <= 0.05); adj = nd.binary_dilation(z0, iterations=1) & Wd & (yw > 0.05)
step_max = float(yw[adj].max()) if adj.any() else 0.0
inl = Wd & ~seaCells
rep = {'added_water_km2_real': round(float(add.sum() * A / 1e6), 3),
       'inland_water_km2_real': round(float(inl.sum() * A / 1e6), 3),
       'inland_bodies': int(nW),
       'level_real_m_max': round(float(np.nanmax(np.where(inl, lev, np.nan))) / 2, 2),
       'cells_level_gt0_km2_real': round(float((inl & (lev > 0.02)).sum() * A / 1e6), 3),
       'mouth_cells': int(mouth.sum()), 'mouth_level_max_real_m': round(float(np.nanmax(np.where(mouth, lev, np.nan))) / 2, 3) if mouth.any() else None,
       'capped_by_bank_cells': n_over, 'step_at_zero_level_max_visual': round(step_max, 3), 'named': rep_named}
json.dump(rep, open(os.path.join(GEO_OUT, 'body_water.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
np.save(os.path.join(GEO_OUT, 'body_lev.npy'), np.where(Wd, lev, np.nan).astype(np.float32))
np.save(os.path.join(GEO_OUT, 'body_yw.npy'), np.where(Wd, yw, np.nan).astype(np.float32))
print(json.dumps({k: v for k, v in rep.items() if k != 'named'}, ensure_ascii=False))
pv = np.zeros((CN // 4, CN // 4, 3), np.uint8); d4 = lambda a: a[::4, ::4]
pv[d4(~Wd)] = (70, 75, 65); pv[d4(seaCells)] = (20, 30, 80)
lv4 = d4(np.where(inl, lev, np.nan)); m4 = np.isfinite(lv4)
t = np.clip(np.sqrt(np.nan_to_num(lv4) / 200.0), 0, 1)
pv[m4] = np.stack([60 + 195 * t[m4], 140 + 60 * t[m4], 255 - 200 * t[m4]], -1).astype(np.uint8)
pv[d4(add)] = np.maximum(pv[d4(add)], np.array([0, 0, 0], np.uint8))
Image.fromarray(pv).save(os.path.join(GEO_OUT, 'body_water.png'))
