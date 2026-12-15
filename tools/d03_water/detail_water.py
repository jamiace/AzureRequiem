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
   挖：水面下池從岸邊往內加深（最深 6）、河 2.5；水面層外擴 2 格藏在岸下，外擴那兩格的地面至少高出水面 0.6。
   46.xx：跑完這支之後一定要跑 tools/d03_water/slope_water.ts（陡溪被坡度上限壓到地下的水改成順坡水帶、溢洪道等構造物不放水不挖）。"""
import os, re, sys, json, gzip, struct, shutil, numpy as np, scipy.ndimage as nd, shapely, pyarrow.parquet as pq
from shapely.geometry import box, Polygon, LineString
from shapely import STRtree
from skimage.morphology import reconstruction
import rasterio.features
from rasterio.transform import Affine
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
LAT0, LON0, S = 25.178, 121.410, 2.0; COS0 = np.cos(np.radians(LAT0))
REG = {'keelung': (64800, 2048, 2048, 7, 9), 'shimen': (-37376, 74752, 2048, 11, 6), 'hsinchu': (-91136, 76800, 2048, 9, 9), 'feitsui': (27136, 51200, 2048, 8, 6)}
IN_BODY = sys.argv[1] == 'feitsui'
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
EX = np.full((NZ, NX), np.nan)      # 原本就有的水面層（新竹、翡翠）：原始高度
if rest[:4] == b'WAT1':
    ww, wh = struct.unpack_from('<2i', rest, 4); nb = (ww * wh + 7) // 8
    wm = np.unpackbits(np.frombuffer(rest, np.uint8, nb, 12))[:ww * wh].reshape(wh, ww).astype(bool)
    wv = np.cumsum(np.frombuffer(rest, '<i2', ww * wh, 12 + nb).reshape(wh, ww).astype(np.int32), axis=1) * 0.25
    EX = np.where(wm, wv, np.nan)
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
bb = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_broads.bin' if IN_BODY else 'd03_oroads.bin')).read()
n = struct.unpack_from('<i', bb, 4)[0]; o = 8; hd = []
for k in range(n): hd.append(struct.unpack_from('<i6f', bb, o)); o += 28
RW = []
for c, hw, one, cl, j0, j1, br in hd:
    p = np.frombuffer(bb, np.float32, c * 2, o).reshape(-1, 2); o += c * 8
    if br > 0.5 or c < 2: continue
    if p[:, 0].max() < X0 or p[:, 0].min() > X1 or p[:, 1].max() < Z0 or p[:, 1].min() > Z1: continue
    RW.append(LineString(p).buffer(hw + 2.0, cap_style='flat'))
ROADM = R(RW)
# ---- 46.47：原本的水面層、框外的水、和海之間只隔一兩格的河
EXy = vis(EX) + 0.3      # 原本水面層的畫面高度（Shimen03：visualHeight(v) + 0.3）
EXm = np.isfinite(EX) & (EXy > vis(h) + 0.05)      # 看得到的原本水面（外擴的岸格不算）
RIV = R([g for g, _ in riv]) & ~ROADM & ~RESM & ~ISL
LAK = (R([g for g, _ in lak]) | R([g for g, _ in lak if g.area < 3000], True)) & ~RESM & ~ISL
LANDC = R(list(lg[sel]))      # 陸地（格子中心在陸地裡）：港池、漁港等 OSM 海岸線外的水面是海，不畫成內陸水
RIV &= LANDC; LAK &= LANDC
RIV &= ~EXm; LAK &= ~EXm
W = RIV | LAK | EXm
# 46.47：河從路底下穿過（路沒標成橋、田寮河出海口）：路面那幾格只在它連起兩段以上的水時才補回水道（沿河的路壓到河邊的不補）
_RF = R([g for g, _ in riv]) & ~RESM & ~ISL & LANDC & ROADM & ~W
if _RF.any():
    _lw, _ = nd.label(W, structure=np.ones((3, 3))); _lr, _nr = nd.label(_RF, structure=np.ones((3, 3)))
    _dil = nd.grey_dilation(_lr, size=3)
    _pairs = np.unique(np.stack([_dil[W & (_dil > 0)], _lw[W & (_dil > 0)]], 1), axis=0) if (W & (_dil > 0)).any() else np.zeros((0, 2), int)
    _cnt = np.bincount(_pairs[:, 0], minlength=_nr + 1) if len(_pairs) else np.zeros(_nr + 1, int)
    _keep = _cnt >= 2; _keep[0] = False
    RIV |= _keep[_lr]; W = RIV | LAK | EXm
    print('road-crossing cells restored', int(_keep[_lr].sum()), 'crossings', int(_keep.sum()), flush=True)
SEA = ~LAND & ~W & ~RESM
# 框外的水（外圈：d03_owat 水面網格；本體：d03_wlev 水面網格，沒有網格但海岸距離場是水的＝0 m）：沿框邊往外 16 m 取樣
OUTY = np.full((NZ, NX), np.nan)
XX = X0 + np.arange(NX) * STEP; ZZ = Z0 + np.arange(NZ) * STEP
if IN_BODY:
    wb = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_wlev.bin')).read()
    CN, WT, wnt, WK = struct.unpack_from('<4i', wb, 4); widx = np.frombuffer(wb, '<i4', wnt * wnt, 20).reshape(wnt, wnt)
    wq = np.frombuffer(wb, '<i2', WK * WT * WT, 20 + wnt * wnt * 4).reshape(WK, WT, WT)
    from PIL import Image; Image.MAX_IMAGE_PIXELS = None
    CS = np.asarray(Image.open(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')))[:, :, 0].astype(np.float32) - 128
    def outside_y(x, z):
        i = np.floor((x + 64800) / 20).astype(int); j = np.floor((z + 64800) / 20).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < CN) & (j < CN); i = np.clip(i, 0, CN - 1); j = np.clip(j, 0, CN - 1)
        k = widx[j // WT, i // WT]; v = np.where(k >= 0, wq[np.clip(k, 0, WK - 1), j % WT, i % WT], -32768)
        y = np.where(v != -32768, v / 8.0, np.nan)
        return np.where(ok & ~np.isfinite(y) & (CS[j, i] < 0), 0.0, np.where(ok, y, np.nan))
else:
    ob = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_owat.bin')).read()
    ONT, OT, OPX, OK_, _nl = struct.unpack_from('<5i', ob, 4); oo = 24
    oidx = np.frombuffer(ob, np.int16, ONT * ONT, oo).reshape(ONT, ONT); oo += ONT * ONT * 2
    osd = np.frombuffer(ob, np.uint8, OK_ * OPX * OPX, oo).reshape(OK_, OPX, OPX); oo += OK_ * OPX * OPX
    oyq = np.frombuffer(ob, np.int16, OK_ * OPX * OPX, oo).reshape(OK_, OPX, OPX)
    OCG = OT / OPX
    def outside_y(x, z):
        gi = np.floor((x + 194400) / OCG).astype(int); gj = np.floor((z + 194400) / OCG).astype(int)
        ti = np.clip(gi // OPX, 0, ONT - 1); tj = np.clip(gj // OPX, 0, ONT - 1); k = oidx[tj, ti]
        kk = np.clip(k, 0, OK_ - 1); a = gj % OPX; c = gi % OPX
        v = np.where(k >= 0, oyq[kk, a, c], -32768); wet = (k >= 0) & (osd[kk, a, c].astype(int) - 128 < 0)
        return np.where(wet & (v != -32768), v / 8.0, np.nan)
EDGE = 3      # 框邊 3 格（24 m）內
for side in range(4):
    if side == 0: sl = (slice(None), slice(0, EDGE)); x = np.full(NZ, X0 - 16.0); z = ZZ
    elif side == 1: sl = (slice(None), slice(NX - EDGE, NX)); x = np.full(NZ, X1 + 16.0); z = ZZ
    elif side == 2: sl = (slice(0, EDGE), slice(None)); x = XX; z = np.full(NX, Z0 - 16.0)
    else: sl = (slice(NZ - EDGE, NZ), slice(None)); x = XX; z = np.full(NX, Z1 + 16.0)
    oy = outside_y(x, z)
    if side < 2: OUTY[sl] = oy[:, None]
    else: OUTY[sl] = oy[None, :]
# 框外有水、框內邊上 3 格也標成水的地方：框外的河一路接進來（河道面在框邊被裁掉一點的情形）
BIN_W = np.isfinite(OUTY) & LANDC & ~RESM & ~ROADM
BIN_W &= nd.binary_dilation(W, iterations=6) | np.isfinite(OUTY)
RIV |= BIN_W & ~EXm; W = RIV | LAK | EXm; SEA = ~LAND & ~W & ~RESM
# 河的最低點離海 2 格（16 m）內卻沒接到海（田寮河、西定河：資料上和港池之間隔了一格陸地）：把中間那幾格打通成河道
lab0, nl0 = nd.label(W, structure=np.ones((3, 3)))
near = nd.binary_dilation(SEA, iterations=2)
touch0 = np.zeros(nl0 + 1, bool); touch0[np.unique(lab0[nd.binary_dilation(SEA) & W])] = True
cand = np.unique(lab0[near & W]); cand = cand[(cand > 0) & ~touch0[cand]]
BRIDGED = []
for k in cand:
    m = lab0 == k
    con = nd.binary_dilation(m, iterations=2) & nd.binary_dilation(SEA, iterations=2) & ~W & ~SEA
    if con.any():
        RIV |= con; j_, i_ = np.argwhere(con)[0]; BRIDGED.append((int(X0 + i_ * STEP), int(Z0 + j_ * STEP)))
W = RIV | LAK | EXm; SEA = ~LAND & ~W & ~RESM
print(name, 'grid', NX, NZ, 'riv', len(riv), 'lak', len(lak), 'roads', len(RW), 'water cells', int(W.sum()), 'existing', int(EXm.sum()), 'sea cells', int(SEA.sum()), 'edge-in cells', int(BIN_W.sum()), 'bridged', BRIDGED, flush=True)
big = 1e6
gbed = nd.minimum_filter(np.where(W, h, big), size=3)
dsea = nd.distance_transform_edt(~SEA) * STEP if SEA.any() else np.full((NZ, NX), 1e9)
lab, nl = nd.label(W, structure=np.ones((3, 3)))
rivComp = np.zeros(nl + 1, bool); rivComp[np.unique(lab[RIV | EXm])] = True; rivComp[0] = False
touch = np.zeros(nl + 1, bool); touch[np.unique(lab[nd.binary_dilation(SEA) & W])] = True; touch[0] = False
# 固定水位的格：原本的水面、框邊（接框外的水）、河口
inv_lev = lambda y: inv_vis(y + 1.5)      # 畫面 y → 原始水位（y＝visualHeight(水位) − 1.5）
FIXV = np.full((NZ, NX), np.nan)
FIXV = np.where(EXm, inv_lev(EXy - 0.0), FIXV)
BSEED = W & np.isfinite(OUTY) & ~EXm
mouth = W & ~EXm & nd.binary_dilation(SEA)
FIXV = np.where(mouth, -0.94, FIXV)
FIX = np.isfinite(FIXV)
hasFix = np.zeros(nl + 1, bool); hasFix[np.unique(lab[FIX])] = True; hasFix[0] = False
rv = W & rivComp[lab]
gF = np.where(rv, np.maximum(gbed, -0.94), big)
gF = np.where(rv & touch[lab], np.minimum(gF, -0.94 + dsea * 0.01), gF)
gF = np.where(FIX & rv, FIXV, gF)
seed = np.where(FIX & rv, FIXV, big)
mins = np.asarray(nd.minimum(gF, lab, np.arange(nl + 1)))
own = rv & ~hasFix[lab]
seed = np.where(own & (gF <= mins[lab] + 1e-4), gF, seed)
seed = np.maximum(seed, gF)
fl = reconstruction(seed, gF, method='erosion')
lev = np.full((NZ, NX), np.nan)
lev = np.where(rv, fl, lev)
# 湖、池：平的
LID = rasterio.features.rasterize([(g, i + 1) for i, (g, _) in enumerate(lak)], out_shape=(NZ, NX), transform=tr, fill=0, dtype='int32') if lak else np.zeros((NZ, NX), np.int32)
LID = np.where(LAK & ~EXm, LID, 0)
rep_named = {}
SEA4 = nd.binary_dilation(SEA, iterations=4)
for li in np.unique(LID):
    if li == 0: continue
    m = LID == li
    g = lak[li - 1][0]
    ring = R([g.buffer(24).difference(g.buffer(8))]) & ~W
    if rivComp[lab[m]].any():      # 河道裡的湖（壩、堰後）：湖裡地形第 20 百分位 − 0.4，不低於漫水水位、不高於岸邊第 10 百分位 − 0.3
        inner = nd.binary_erosion(m) if nd.binary_erosion(m).any() else m
        Lk = max(float(np.nanmin(lev[m])), float(np.percentile(h[inner], 20)) - 0.4)
        if ring.any(): Lk = min(Lk, float(np.percentile(h[ring], 10)) - 0.3)
        lev[m] = max(Lk, float(np.nanmin(lev[m])))
    else:
        hs = h[ring] if ring.any() else h[m]
        L0 = float(np.percentile(hs, 10)) - 0.4; L0 = min(L0, float(np.median(h[m])) + 1.0)
        lev[m] = max(L0, -0.94)
    if (m & SEA4).any() or lak[li - 1][1].endswith('港') or touch[lab[m]].any() and not rivComp[lab[m]].any(): lev[m] = -0.94      # 接海（32 m 內）的湖、港池、漁港：海面
rest_m = W & np.isnan(lev)
if rest_m.any():
    mn = np.asarray(nd.minimum(np.where(np.isfinite(lev), lev, big), lab, np.arange(nl + 1)))
    lev = np.where(rest_m, np.where(mn[lab] < big, mn[lab], h), lev)
y = vis(lev) - 1.5
y = np.where(EXm, EXy, y)
EXy0 = y.copy()
_la = np.bincount(LID.ravel(), minlength=len(lak) + 1); _big = _la * STEP * STEP / 4 >= 50000; _big[0] = False
FIXED = EXm | _big[LID]      # 不受岸高上限、坡度上限改動的格
# 水面不高於岸上（±24 m 內最低的乾地畫面高度 − 0.3）
Vd = np.where(~W & ~SEA, vis(h), big); cap = nd.minimum_filter(Vd, size=7) - 0.3
_dryF = ~W & ~SEA & ~RESM & ~nd.binary_dilation(W, iterations=2)
_cap2 = nd.minimum_filter(np.where(_dryF, vis(h), big), size=7)
over = W & ~EXm & (((y > cap) & (y > 0)) | ((y > _cap2 - 0.3) & (_cap2 < big)))
y = np.where(over, np.maximum(np.minimum(cap, _cap2 - 0.3), 0.0), y)
y = np.where(BSEED, np.minimum(y, np.maximum(OUTY, 0.0)), y)      # 框邊：不高於框外的水（框外比較高的，由外圈那邊降下來接）
y = np.where(W, np.maximum(y, 0.0), big)
for it in range(6000):
    e = nd.grey_erosion(y, size=3) + 0.4
    ny = np.where(W & ~FIXED, np.minimum(y, e), np.where(W, y, big))
    if np.array_equal(ny, y): break
    y = ny
RAMPED = np.zeros((NZ, NX), bool)
# 框邊比框外高的水（含原本的水面層、固定的大湖）：從框邊往裡每格最多高 0.4，降下來接框外
Lb = np.where(BSEED | (EXm & np.isfinite(OUTY)), np.maximum(OUTY, 0.0), big); Lb = np.where(np.isfinite(Lb), Lb, big)
for it in range(6000):
    e = nd.grey_erosion(Lb, size=3) + 0.4
    nL = np.where(W, np.minimum(Lb, e), big)
    if np.array_equal(nL, Lb): break
    Lb = nL
EXLOW = EXm & (Lb < y - 0.05)
y = np.where(W, np.minimum(y, Lb), y)
y = np.where(W, y, np.nan)
z0m = W & (y <= 0.05); adj = nd.binary_dilation(z0m) & W & (y > 0.05)
step0 = float(y[adj].max()) if adj.any() else 0.0
# 相鄰水格的最大高差（原本水面和新水面、框邊的接縫）
_yy = np.where(W, y, np.nan)
dmax = 0.0
for dj, di in ((0, 1), (1, 0), (1, 1), (1, -1)):
    a = _yy[max(0, -dj):NZ - max(0, dj), max(0, -di):NX - max(0, di)]; bq = _yy[max(0, dj):, max(0, di):][:a.shape[0], :a.shape[1]]
    d = np.abs(a - bq); d = d[np.isfinite(d)]
    if len(d): dmax = max(dmax, float(d.max()))
    if os.environ.get('DW_DBG'):
        jj, ii = np.nonzero(np.abs(a - bq) > 3)
        for j_, i_ in list(zip(jj, ii))[::max(1, len(jj) // 6)]: print('bigdiff', int(X0 + (i_ + max(0, -di)) * STEP), int(Z0 + (j_ + max(0, -dj)) * STEP), round(float(a[j_, i_]), 1), round(float(bq[j_, i_]), 1), bool(EXm[j_ + max(0, -dj), i_ + max(0, -di)]), bool(EXm[j_ + max(0, dj), i_ + max(0, di)]))
wat = np.where(EXm & ~EXLOW, EX, inv_vis(np.where(W, y - 0.3, np.nan)))      # Shimen03 畫成 visualHeight(wat) + 0.3 ＝ y
# 挖（原本的水面不再挖）
din = nd.distance_transform_edt(W) * STEP
depth = np.where(LAK & ~RIV, np.minimum(1.5 + din * 0.35, 6.0), 2.5)
NEWW = (W & ~EXm) | EXLOW
h2 = np.where(NEWW, np.minimum(h, wat - depth), h)
wl = nd.binary_dilation(W, iterations=2)
_, (iy, ix) = nd.distance_transform_edt(~W, return_indices=True)
watx = np.where(wl, wat[iy, ix], np.nan)
watx = np.where(np.isfinite(EX) & ~W, np.fmin(EX, watx), watx)      # 原本的外擴格
rim = wl & ~W & ~SEA
h2 = np.where(rim, np.maximum(h2, watx + 0.6), h2)
watx = np.where(wl & ~SEA, watx, np.nan)
LOWFIX = nd.binary_erosion(LANDC, iterations=1) & ~wl & (vis(h2) < 0.3) & ~RESM
h2 = np.where(LOWFIX, inv_vis(0.3), h2)
# 輸出
q2 = np.clip(np.round(h2 * 4), -32768, 32767).astype(np.int32); q2[:, 1:] = np.diff(q2, axis=1)
wq = np.where(np.isfinite(watx), np.clip(np.round(watx * 4), -32767, 32767), -32768).astype(np.int32)
wm = wq > -32768; wv = np.where(wm, wq, 0); wv[:, 1:] = np.diff(wv, axis=1)
out = b[:24] + q2.astype('<i2').tobytes() + cov + struct.pack('<4sii', b'WAT1', NX, NZ) + np.packbits(wm, axis=None).tobytes() + wv.astype('<i2').tobytes()
open(BIN, 'wb').write(gzip.compress(out, 9))
# 報告：框邊跨界的每一段水（框外有水的連續一段）
cross = []
for side, (cells_in, oy, xs_, zs_) in enumerate([
        ((slice(None), 1), OUTY[:, 0], np.full(NZ, X0), ZZ), ((slice(None), NX - 2), OUTY[:, NX - 1], np.full(NZ, X1), ZZ),
        ((1, slice(None)), OUTY[0, :], XX, np.full(NX, Z0)), ((NZ - 2, slice(None)), OUTY[NZ - 1, :], XX, np.full(NX, Z1))]):
    yin = np.where(W, y, np.nan)[cells_in]
    lb, nlb = nd.label(np.isfinite(oy))
    for k in range(1, nlb + 1):
        m = lb == k
        if m.sum() < 2: continue
        hasIn = np.isfinite(yin[m])
        dd = np.abs(yin[m] - np.maximum(oy[m], 0.0)); dd = dd[np.isfinite(dd)]
        ci = np.nonzero(m)[0][m.sum() // 2]
        pt = shapely.Point(float(xs_[ci]), float(zs_[ci]))
        nmx = ''
        for g, n_ in riv + lak:
            if n_ and g.distance(pt) < 200: nmx = n_; break
        cross.append({'side': 'WENS'[side], 'at': [int(xs_[ci]), int(zs_[ci])], 'name': nmx, 'width_m': int(m.sum() * STEP), 'inside_water_frac': round(float(hasIn.mean()), 2),
                      'outside_y': round(float(np.nanmax(oy[m])), 2), 'max_level_diff_visual': round(float(dd.max()), 2) if len(dd) else None})
for g, nmx in riv + lak:
    if not nmx: continue
    m = R([g]) & W
    if not m.any(): continue
    r = rep_named.setdefault(nmx, {'level_real_m': [9e9, -9e9], 'area_km2_real': 0.0})
    r['level_real_m'] = [round(min(r['level_real_m'][0], max(0.0, float(np.nanmin(lev[m]))) / 2), 2), round(max(r['level_real_m'][1], max(0.0, float(np.nanmax(lev[m]))) / 2), 2)]
    r['area_km2_real'] = round(r['area_km2_real'] + float(m.sum()) * STEP * STEP / 4e6, 4)
dry = ~W & ~SEA & ~RESM
vis2 = vis(h2)
chk = {'water_km2_real': round(float(W.sum()) * STEP * STEP / 4e6, 3), 'existing_kept_km2_real': round(float(EXm.sum()) * STEP * STEP / 4e6, 3), 'bodies': int(nl), 'mouths_cells': int(mouth.sum()),
       'bridged_to_sea': BRIDGED, 'step_at_zero_level_max_visual': round(step0, 3), 'max_adjacent_water_diff_visual': round(dmax, 2),
       'capped_by_bank_cells': int(over.sum()),
       'water_above_bank_cells': int((W & ~EXm & (y > nd.minimum_filter(np.where(dry & ~rim & (vis2 > 0.3), vis2, big), size=7) + 0.01)).sum()),
       'terrain_above_water_in_water_cells': int((W & (vis2 > y + 0.01)).sum()),
       'dry_below_sea_visual_cells': int((nd.binary_erosion(LANDC, iterations=2) & ~wl & (vis2 < 0) & ~RESM).sum()),
       'low_land_raised_cells': int(LOWFIX.sum()), 'edge_crossings': len(cross),
       'edge_crossings_ok': sum(1 for c in cross if c['inside_water_frac'] >= 0.5 and (c['max_level_diff_visual'] or 0) <= 1.0), 'bytes': os.path.getsize(BIN)}
if os.environ.get('DW_DBG'):
    for g, n_ in riv + lak:
        if n_ in ('西定河', '田寮河'):
            mm = R([g]); jj, ii = np.nonzero(mm & W)
            if len(jj): k = np.argmin(dsea[jj, ii]); print('dbgriv', n_, 'cells', len(jj), 'min dsea m', round(float(dsea[jj, ii].min()), 1), 'at', int(X0 + ii[k] * STEP), int(Z0 + jj[k] * STEP), 'y', round(float(y[jj[k], ii[k]]), 2))
            else: print('dbgriv', n_, 'no water cells', int(mm.sum()))
    AB = W & ~EXm & (y > nd.minimum_filter(np.where(dry & ~rim & (vis2 > 0.3), vis2, big), size=7) + 0.01)
    print('dbg above', int(AB.sum()), 'ramped', int((AB & RAMPED).sum()), 'bseed', int((AB & BSEED).sum()), 'fixedbig', int((AB & _big[LID]).sum()), 'bridge/mouth', int((AB & mouth).sum()))
    jj, ii = np.nonzero(AB & ~RAMPED & ~BSEED & ~_big[LID]); 
    if len(jj): print('sample', [(int(X0 + i * STEP), int(Z0 + j * STEP), round(float(y[j, i]), 2), round(float(vis2[j, i]), 2)) for j, i in list(zip(jj, ii))[::max(1, len(jj) // 8)]])
# 框邊的水位（給外圈、本體那邊降下來接）：框邊最外 2 格裡有水、框外也有水的格
EDG = np.zeros((NZ, NX), bool); EDG[:, :2] = EDG[:, -2:] = EDG[:2, :] = EDG[-2:, :] = True
ej, ei = np.nonzero(EDG & W & np.isfinite(OUTY))
np.save(os.path.join(GEO, f'edge_{name}.npy'), np.stack([X0 + ei * STEP, Z0 + ej * STEP, y[ej, ei], OUTY[ej, ei]], 1).astype(np.float32))
json.dump({**chk, 'crossings': cross, 'named': rep_named}, open(os.path.join(GEO, f'detail_{name}.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps(chk, ensure_ascii=False))
