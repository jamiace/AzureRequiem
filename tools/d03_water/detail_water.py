#!/usr/bin/env python3
"""46.45（導演：該有水的地方就要有水，各水體各自的水位）：基隆、石門細部區（8 m 格點）的河、湖、池水體層（WAT1）。
   原本這兩區只有地形與地表覆蓋，河、池都是地面（石門水庫、後池由水庫網格畫，不動）。
   用法：python detail_water.py keelung|shimen   讀 assets/terrain/lazy/d03_<區>.bin，改寫同一檔（加 WAT1、挖河道），報告 _geo/water/detail_<區>.json。
   第一次執行先把原檔備份到 _geo/water/d03_<區>_orig.bin，之後一律從備份重算（不會重複挖）。
   資料：Overture base/water（OSM，ODbL）：河道面、湖、池、埤塘、滯洪池、運河，河的中心線（寬 20 m）、溪／渠中心線（8 m 格點畫得出來：
     溪寬 10 m、渠 8 m）。不畫：泳池、污水池、溫泉、已有水面的水庫（D03_RES 外擴 80 m）、不是橋的道路正下方（外圈道路 d03_oroads.bin）。
   水位（同主地圖 body_water.py）：和海相連的水系從海面 0 m 往上游漫水（priority flood，入海前 1% 坡度上限）；不和海相連的從自己最低點；
     湖、池是平的（岸邊一圈地形的第 10 百分位 −0.4 m），河道裡的湖取湖裡最低水位。水面每 8 m 最多升 0.4 m（不會有台階）。
   水面畫面高度 y＝visualHeight(水位) − 1.5（水位 0＝海面 0 m）；WAT1 存原始高度（Shimen03 畫成 visualHeight(v) + 0.3）。
   挖：水面下池從岸邊往內加深（最深 6）、河 2.5；水面層外擴 2 格藏在岸下，外擴那兩格的地面至少高出水面 0.6。"""
import os, re, sys, json, gzip, struct, shutil, numpy as np, scipy.ndimage as nd, shapely, pyarrow.parquet as pq
from shapely.geometry import box, Polygon, LineString
from shapely import STRtree
from skimage.morphology import reconstruction
import rasterio.features
from rasterio.transform import Affine
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
LAT0, LON0, S = 25.178, 121.410, 2.0; COS0 = np.cos(np.radians(LAT0))
REG = {'keelung': (64800, 2048, 2048, 7, 9), 'shimen': (-37376, 74752, 2048, 11, 6)}
name = sys.argv[1]; X0, Z0, TL, NTX, NTZ = REG[name]
BIN = os.path.join(ROOT, 'assets', 'terrain', 'lazy', f'd03_{name}.bin'); ORIG = os.path.join(GEO, f'd03_{name}_orig.bin')
if not os.path.exists(ORIG): shutil.copyfile(BIN, ORIG)
b = gzip.open(ORIG).read()
assert b[:4] == b'AZS1'
NX, NZ, bx0, bz0, STEP = struct.unpack_from('<5i', b, 4); assert (bx0, bz0) == (X0, Z0)
q = np.frombuffer(b, '<i2', NX * NZ, 24).reshape(NZ, NX).astype(np.int32)
h = (np.cumsum(q, axis=1) * 0.25).astype(np.float64)
rest = b[24 + NX * NZ * 2:]
if rest[:4] == b'COV1':
    cw, ch, cg = struct.unpack_from('<3i', rest, 4); cov = rest[:16 + cw * ch * 2]; rest = rest[16 + cw * ch * 2:]
else: cov = b''
assert rest[:4] != b'WAT1' or True
def vis(v):
    v = np.asarray(v, np.float64); t = np.clip(v / 8, 0, 1); s = t * t * (3 - 2 * t)
    return np.where(v < 0, np.maximum(-120, 1.5 + v * 1.6), v + 1.5 + 12.5 * s)
_hv = np.linspace(-60, 2000, 400001); _vv = vis(_hv)
def inv_vis(y): return np.interp(y, _vv, _hv)
def to_game(g): return shapely.transform(g, lambda c: np.stack([(c[:, 0] - LON0) * 111320.0 * COS0 * S, -(c[:, 1] - LAT0) * 111320.0 * S], 1))
X1, Z1 = X0 + TL * NTX, Z0 + TL * NTZ
REGB = box(X0, Z0, X1, Z1)
tr = Affine(STEP, 0, X0 - STEP / 2, 0, STEP, Z0 - STEP / 2)
def R(gs, touched=False):
    gs = [g for g in gs if g is not None and not g.is_empty]
    if not gs: return np.zeros((NZ, NX), bool)
    return rasterio.features.rasterize([(g, 1) for g in gs], out_shape=(NZ, NX), transform=tr, fill=0, dtype='uint8', all_touched=touched).astype(bool)
# 已有水面的水庫
ts = open(os.path.join(ROOT, 'src', 'world', 'd03Reservoirs.ts'), encoding='utf-8').read()
RESP = []
for r in json.loads(re.search(r'D03_RES: D03Res\[\] = (\[.*?\]);', ts, re.S).group(1)):
    p = np.array(r['p']).reshape(-1, 2)
    if len(p) >= 3:
        g = Polygon(p).buffer(0).buffer(80.0)
        if g.intersects(REGB): RESP.append(g)
RESM = R(RESP, True)
# 水體
wt = {k: np.array(v, object) for k, v in pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['subtype', 'class', 'names', 'geometry']).to_pydict().items()}
wg = to_game(shapely.from_wkb(wt['geometry'])); tid = shapely.get_type_id(wg); sub = wt['subtype'].astype(str); cls = wt['class'].astype(str)
SKIP = {'swimming_pool', 'reflecting_pool', 'wastewater', 'hot_spring', 'spring', 'fountain', 'fish_pass', 'ocean', 'sea', 'bay', 'strait', 'waterfall'}
nm = lambda i: ((wt['names'][i] or {}).get('primary') or '') if wt['names'][i] else ''
ins = shapely.intersects(wg, REGB.buffer(200))
_ut = pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['level', 'source_tags', 'names']).to_pydict()
import sys as _s; _s.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from wfilter import underground_mask
UNDER = underground_mask(_ut['level'], _ut['source_tags'], _ut['names'])      # 46.44：地下、加蓋的水道不畫
print('underground skipped', int((ins & UNDER).sum()), flush=True)
ins &= ~UNDER
riv, lak, LINEW = [], [], {'river': 10.0, 'stream': 5.0, 'canal': 4.0}
for i in np.nonzero(ins)[0]:
    g = wg[i]
    if tid[i] in (3, 6):
        if sub[i] == 'ocean' or cls[i] in SKIP or any(w in nm(i) for w in ('加蓋', '隧道', '暗渠', '涵')): continue
        if not g.is_valid: g = g.buffer(0)
        if g.area < 400: continue
        (riv if (sub[i] in ('river', 'canal', 'stream') or cls[i] in ('river', 'canal', 'stream')) else lak).append((g, nm(i)))
    elif tid[i] in (1, 5):
        c = cls[i] if cls[i] in LINEW else (sub[i] if sub[i] in LINEW else None)
        if c is None or any(w in nm(i) for w in ('加蓋', '隧道', '暗渠', '涵')): continue
        riv.append((g.buffer(LINEW[c] * S / 2, cap_style='flat'), nm(i)))      # 半寬（遊戲 m＝真實 ×2）
# 陸地（海＝不在陸地裡，也不是內陸水）
lt = pq.read_table(os.path.join(GEO, 'land.parquet'), columns=['subtype', 'class', 'geometry']).to_pydict()
lg = to_game(shapely.from_wkb(np.array(lt['geometry'], object))); lsub = np.array(lt['subtype']).astype(str); lcls = np.array(lt['class']).astype(str)
sel = (lsub == 'land') & np.isin(shapely.get_type_id(lg), [3, 6]) & shapely.intersects(lg, REGB)
LAND = R(list(lg[sel]), True)
isl = [g for g, c in zip(lg[sel], lcls[sel]) if c in ('island', 'islet') and g.area < 5e7]
ISL = R(isl)
# 道路（不是橋）
bb = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_oroads.bin')).read()
n = struct.unpack_from('<i', bb, 4)[0]; o = 8; hd = []
for k in range(n): hd.append(struct.unpack_from('<i6f', bb, o)); o += 28
RW = []
for c, hw, one, cl, j0, j1, br in hd:
    p = np.frombuffer(bb, np.float32, c * 2, o).reshape(-1, 2); o += c * 8
    if br > 0.5 or c < 2: continue
    if p[:, 0].max() < X0 or p[:, 0].min() > X1 or p[:, 1].max() < Z0 or p[:, 1].min() > Z1: continue
    RW.append(LineString(p).buffer(hw + 2.0, cap_style='flat'))
ROADM = R(RW)
RIV = R([g for g, _ in riv]) & ~ROADM & ~RESM & ~ISL
LAK = (R([g for g, _ in lak]) | R([g for g, _ in lak if g.area < 3000], True)) & ~RESM & ~ISL
LANDC = R(list(lg[sel]))      # 陸地（格子中心在陸地裡）：港池、漁港等 OSM 海岸線外的水面是海，不畫成內陸水
RIV &= LANDC; LAK &= LANDC
W = RIV | LAK
SEA = ~LAND & ~W & ~RESM
print(name, 'grid', NX, NZ, 'riv', len(riv), 'lak', len(lak), 'roads', len(RW), 'water cells', int(W.sum()), 'sea cells', int(SEA.sum()), flush=True)
big = 1e6
gbed = nd.minimum_filter(np.where(W, h, big), size=3)
dsea = nd.distance_transform_edt(~SEA) * STEP if SEA.any() else np.full((NZ, NX), 1e9)
lab, nl = nd.label(W, structure=np.ones((3, 3)))
rivComp = np.zeros(nl + 1, bool); rivComp[np.unique(lab[RIV])] = True; rivComp[0] = False
touch = np.zeros(nl + 1, bool); touch[np.unique(lab[nd.binary_dilation(SEA) & W])] = True; touch[0] = False
lev = np.full((NZ, NX), np.nan)
# 河：從海（或自己最低點）往上漫
rv = W & rivComp[lab]
gF = np.where(rv, np.maximum(gbed, -0.94), big)
gF = np.where(rv & touch[lab], np.minimum(gF, -0.94 + dsea * 0.01), gF)
mouth = rv & touch[lab] & nd.binary_dilation(SEA)
gF[mouth] = -0.94
seed = np.full((NZ, NX), big); seed[mouth] = -0.94
mins = np.asarray(nd.minimum(gF, lab, np.arange(nl + 1)))
own = rv & ~touch[lab]
seed = np.where(own & (gF <= mins[lab] + 1e-4), gF, seed)
seed = np.maximum(seed, gF)
fl = reconstruction(seed, gF, method='erosion')
lev = np.where(W & rivComp[lab], fl, lev)
# 湖、池：平的
LID = rasterio.features.rasterize([(g, i + 1) for i, (g, _) in enumerate(lak)], out_shape=(NZ, NX), transform=tr, fill=0, dtype='int32') if lak else np.zeros((NZ, NX), np.int32)
LID = np.where(LAK, LID, 0)
rep_named = {}
SEA4 = nd.binary_dilation(SEA, iterations=4)
for li in np.unique(LID):
    if li == 0: continue
    m = LID == li
    if rivComp[lab[m]].any():      # 河道裡的湖（壩、堰後）：湖裡地形第 20 百分位 − 0.4，不低於漫水水位、不高於岸邊第 10 百分位 − 0.3
        g = lak[li - 1][0]
        ring = R([g.buffer(24).difference(g.buffer(8))]) & ~W
        inner = nd.binary_erosion(m) if nd.binary_erosion(m).any() else m
        Lk = max(float(np.nanmin(lev[m])), float(np.percentile(h[inner], 20)) - 0.4)
        if ring.any(): Lk = min(Lk, float(np.percentile(h[ring], 10)) - 0.3)
        lev[m] = max(Lk, float(np.nanmin(lev[m])))
        if (m & SEA4).any() or lak[li - 1][1].endswith('港'): lev[m] = -0.94      # 接海（32 m 內）的湖、港池、漁港：海面
    else:
        g = lak[li - 1][0]
        ring = R([g.buffer(24).difference(g.buffer(8))]) & ~W
        hs = h[ring] if ring.any() else h[m]
        L0 = float(np.percentile(hs, 10)) - 0.4; L0 = min(L0, float(np.median(h[m])) + 1.0)
        if touch[lab[m]].any() or (m & SEA4).any() or lak[li - 1][1].endswith('港'): L0 = -0.94
        lev[m] = max(L0, -0.94)
# 不屬於任何湖、也不是河的水格（湖面外擴）：取該水塊的最低
rest_m = W & np.isnan(lev)
if rest_m.any():
    mn = nd.minimum(np.where(np.isfinite(lev), lev, big), lab, np.arange(nl + 1)); mn = np.asarray(mn)
    lev = np.where(rest_m, np.where(mn[lab] < big, mn[lab], h), lev)
y = vis(lev) - 1.5
# 水面不高於岸上（±24 m 內最低的乾地畫面高度 − 0.3）
Vd = np.where(~W & ~SEA, vis(h), big); cap = nd.minimum_filter(Vd, size=7) - 0.3
_la = np.bincount(LID.ravel(), minlength=len(lak) + 1); _big = _la * STEP * STEP / 4 >= 50000      # 0.05 km²（真實）以上的湖：壩、堰後的水庫，水面固定；小池塘照坡度上限接到河
_big[0] = False; LKm = _big[LID]
over = W & ~LKm & (y > cap) & (y > 0); y = np.where(over, np.maximum(cap, 0.0), y)
# 檢查用的岸（離水 2 格以外的乾地，7×7 內最低畫面高度）：水面一律低於它 0.3 m
_dryF = ~W & ~SEA & ~RESM & ~nd.binary_dilation(W, iterations=2)
_cap2 = nd.minimum_filter(np.where(_dryF, vis(h), big), size=7)
_o2 = W & (y > _cap2 - 0.3) & (_cap2 < big)
y = np.where(_o2 & W, np.maximum(_cap2 - 0.3, 0.0), y)
y = np.where(W, np.maximum(y, 0.0), big)
for it in range(5000):
    e = nd.grey_erosion(y, size=3) + 0.4
    ny = np.where(W & ~LKm, np.minimum(y, e), np.where(W, y, big))      # 湖面固定
    if np.array_equal(ny, y): break
    y = ny
y = np.where(W, y, np.nan)
z0m = W & (y <= 0.05); adj = nd.binary_dilation(z0m) & W & (y > 0.05)
step0 = float(y[adj].max()) if adj.any() else 0.0
wat = inv_vis(np.where(W, y - 0.3, np.nan))      # Shimen03 畫成 visualHeight(wat) + 0.3 ＝ y
# 挖
din = nd.distance_transform_edt(W) * STEP
depth = np.where(LAK & ~RIV, np.minimum(1.5 + din * 0.35, 6.0), 2.5)
h2 = np.where(W, np.minimum(h, wat - depth), h)
wl = nd.binary_dilation(W, iterations=2)
_, (iy, ix) = nd.distance_transform_edt(~W, return_indices=True)
watx = np.where(wl, wat[iy, ix], np.nan)
rim = wl & ~W & ~SEA
h2 = np.where(rim, np.maximum(h2, watx + 0.6), h2)
watx = np.where(wl & ~SEA, watx, np.nan)
# 邊上 400 m 漸變區：畫面高度＝外圈 + (細部 − 外圈) × 權重。漸變後水面下的地形冒出水面、或水面旁的岸低於水面（水會浮在地上）的水格不畫
H72 = np.fromfile(os.path.join(GEO, 'outer_h72.f32'), np.float32).reshape(5401, 5401)
XX = X0 + np.arange(NX) * STEP; ZZ = Z0 + np.arange(NZ) * STEP
Jg, Ig = np.meshgrid((ZZ + 194400) / 72, (XX + 194400) / 72, indexing='ij')
HO = nd.map_coordinates(H72, [Jg, Ig], order=1, mode='nearest')
mE = np.minimum.outer(np.minimum(ZZ - Z0, Z1 - ZZ), np.minimum(XX - X0, X1 - XX)); tt = np.clip(mE / 400.0, 0, 1); WGT = tt * tt * (3 - 2 * tt)
def blend(hh): return HO + (hh - HO) * WGT
FEA = WGT < 1
okW = np.isfinite(watx)
for it in range(3):
    Hb = blend(h2)
    badW = FEA & okW & W & (Hb > watx - 0.05)
    badR = FEA & okW & ~W & (Hb < watx + 0.1)
    bad = badW | badR
    if not bad.any(): break
    # 整段丟掉：從壞格往同一水塊的漸變區內擴散
    lb, _ = nd.label(okW & FEA, structure=np.ones((3, 3)))
    drop = np.isin(lb, np.unique(lb[bad])) & (lb > 0)
    watx = np.where(drop, np.nan, watx); okW = np.isfinite(watx)
FEADROP = int((FEA & W & ~okW).sum())
_DR = nd.binary_dilation(FEA & W & ~okW, iterations=2) & ~okW      # 丟掉的水：不挖、岸不墊（回到原本地形）
h2 = np.where(_DR, h, h2)
# 陸地（OSM 海岸線以內、不是水）低於海面的格子墊到畫面 0.3 m（和主地圖邊緣帶同一條規則：低的陸地不能變成海）
LOWFIX = nd.binary_erosion(LANDC, iterations=1) & ~wl & (vis(h2) < 0.3)
h2 = np.where(LOWFIX, inv_vis(0.3), h2)
# 輸出
q2 = np.clip(np.round(h2 * 4), -32768, 32767).astype(np.int32); q2[:, 1:] = np.diff(q2, axis=1)
wq = np.where(np.isfinite(watx), np.clip(np.round(watx * 4), -32767, 32767), -32768).astype(np.int32)
wm = wq > -32768; wv = np.where(wm, wq, 0); wv[:, 1:] = np.diff(wv, axis=1)
out = b[:24] + q2.astype('<i2').tobytes() + cov + struct.pack('<4sii', b'WAT1', NX, NZ) + np.packbits(wm, axis=None).tobytes() + wv.astype('<i2').tobytes()
open(BIN, 'wb').write(gzip.compress(out, 9))
# 報告
for g, nmx in riv + lak:
    if not nmx: continue
    m = R([g]) & W
    if not m.any(): continue
    r = rep_named.setdefault(nmx, {'level_real_m': [9e9, -9e9], 'area_km2_real': 0.0})
    yy = y[m]; r['level_real_m'] = [round(min(r['level_real_m'][0], max(0.0, float(np.nanmin(lev[m]))) / 2), 2), round(max(r['level_real_m'][1], max(0.0, float(np.nanmax(lev[m]))) / 2), 2)]
    r['area_km2_real'] = round(r['area_km2_real'] + float(m.sum()) * STEP * STEP / 4e6, 4)
dry = ~W & ~SEA & ~RESM
WF = W & np.isfinite(watx)      # 最後真的有水面的格
vis2 = vis(h2)
chk = {'water_km2_real': round(float(WF.sum()) * STEP * STEP / 4e6, 3), 'bodies': int(nl), 'mouths_cells': int(mouth.sum()),
       'mouth_y_max': round(float(np.nanmax(y[mouth])), 3) if mouth.any() else None, 'step_at_zero_level_max_visual': round(step0, 3),
       'capped_by_bank_cells': int(over.sum()),
       'water_above_bank_cells': int((WF & (y > nd.minimum_filter(np.where(dry & ~rim & (vis2 > 0.3), vis2, big), size=7) + 0.01)).sum()),      # 岸＝畫面高於海面的乾地（更低的是海岸線上的格子，本來就在海面下）
       'water_above_any_dry_cells': int((WF & (y > nd.minimum_filter(np.where(dry & ~rim, vis2, big), size=7) + 0.01)).sum()),
       'terrain_above_water_in_water_cells': int((WF & (vis2 > y + 0.01)).sum()), 'blended_terrain_above_water_cells': int((WF & (vis(blend(h2)) > y + 0.01)).sum()),
       'dry_below_sea_visual_cells': int((nd.binary_erosion(LANDC, iterations=2) & ~wl & (vis2 < 0)).sum()), 'dry_below_sea_visual_cells_before': int((nd.binary_erosion(LANDC, iterations=2) & ~wl & (vis(h) < 0)).sum()), 'low_land_raised_cells': int(LOWFIX.sum()), 'feather_dropped_water_cells': FEADROP, 'bytes': os.path.getsize(BIN)}
json.dump({**chk, 'named': rep_named}, open(os.path.join(GEO, f'detail_{name}.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps(chk, ensure_ascii=False))
if os.environ.get('DW_DBG'):
    jj, ii = np.nonzero(adj & (y > 1.2))
    for a_, b_ in list(zip(jj, ii))[:10]: print('step at', X0 + b_ * STEP, Z0 + a_ * STEP, 'y', round(float(y[a_, b_]), 2), 'lake', int(LID[a_, b_]), lak[LID[a_, b_] - 1][1] if LID[a_, b_] else '', 'big', bool(LKm[a_, b_]))
