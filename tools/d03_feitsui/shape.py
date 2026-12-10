#!/usr/bin/env python3
"""46.27 翡翠細部區造形（build_dem.py 之後、pack.py 之前）：
  1. 翡翠水庫：從 OSM 湖界往外淹到正常滿水位（真實 170 m → 原始 340），大壩壩頂線擋住不往下游漏；湖內壓到水面下（越往湖心越深）。
     d03Reservoirs.ts 的翡翠湖界：細部區內換成淹出來的範圍、區外照舊；水位、壩頂（真實 171.5 m）一起改。
  2. 大壩下游到落水池：壩頂線下游、落水池範圍（含兩者之間）挖到落水池池底（DTM 把壩體抹進地形了）。
  3. 落水池、粗坑壩水庫：平的水面（DTM 中位數），加進 D03_RES；落水池出口的副壩（拱形）加進 D03_DAMS。
  4. 北勢溪（大壩下游到粗坑）：順著河道的斜水面（DTM 在河道內平滑），存成水面層（pack.py 寫進 WAT1），河道內地面壓到水面下。
輸出：/home/user/geo/feitsui/shaped.npy、water.npy（int16，原始高度×4，沒有水＝-32768）"""
import json, re, math, numpy as np
from rasterio.features import rasterize, shapes
from rasterio.transform import Affine
from scipy import ndimage as nd
from shapely.geometry import Polygon, LineString, MultiPoint, box, shape
from shapely.ops import unary_union
SRC = '/home/user/src91/'; D = '/home/user/geo/feitsui/'
X0, Z0, STEP = 27136.0, 51200.0, 8.0
L = 340.0            # 正常滿水位（原始高度；真實 170 m）
CREST = 343.0        # 壩頂（真實 171.5 m）
h = np.load(D + 'base.npy').astype(np.float64); NZ, NX = h.shape
X1, Z1 = X0 + (NX - 1) * STEP, Z0 + (NZ - 1) * STEP
tr = Affine(STEP, 0, X0 - STEP / 2, 0, STEP, Z0 - STEP / 2)
XX, ZZ = np.meshgrid(X0 + np.arange(NX) * STEP, Z0 + np.arange(NZ) * STEP)
ras = lambda geoms, touched=True: rasterize([(g, 1) for g in geoms], out_shape=(NZ, NX), transform=tr, all_touched=touched).astype(bool)
ts = open(SRC + 'src/world/d03Reservoirs.ts', encoding='utf-8').read()
mR = re.search(r'D03_RES: D03Res\[\] = (\[.*?\]);', ts, re.S); RES = json.loads(mR.group(1))
mD = re.search(r'D03_DAMS: D03Dam\[\] = (\[.*?\]);', ts, re.S); DAMS = json.loads(mD.group(1))
RES = [r for r in RES if r['name'] not in ('feitsui_pool', 'cukeng')]      # 重跑時先拿掉上次加的
DAMS = [d for d in DAMS if d['name'] != 'feitsui2']
FT = next(r for r in RES if r['name'] == 'feitsui'); dam = next(d for d in DAMS if d['name'] == 'feitsui')
OSMW = json.load(open(SRC + 'tools/d03_feitsui/osm_water.json'))
def opoly(name, sub=None):
    for w in OSMW:
        if w['name'] == name and (sub is None or w['sub'] == sub): return Polygon(w['p'], w['holes'])
pool = opoly('落水池'); cuk = opoly('粗坑壩水庫')
river = max((Polygon(w['p'], w['holes']) for w in OSMW if w['name'] == 'river'), key=lambda p: p.intersection(box(28000, 59000, 33800, 63000)).area)
cr = np.array(dam['pts']).reshape(-1, 2)
# ---- 1. 翡翠湖：淹到 L
lake0 = Polygon(np.array(FT['p']).reshape(-1, 2), [np.array(q).reshape(-1, 2) for q in FT['holes']])
m0 = ras([lake0], False)
d_end = lambda a, b: (a - b) / np.linalg.norm(a - b)
crest_ext = LineString(np.vstack([cr[0] + d_end(cr[0], cr[1]) * 300, cr, cr[-1] + d_end(cr[-1], cr[-2]) * 300]))
block = ras([crest_ext.buffer(-16, single_sided=True)])      # 只擋下游側（上游面直立，湖水要貼到壩頂線）
near = nd.distance_transform_edt(~m0) * STEP < 900
low = ((h < L - 0.3) | m0) & near & ~block
lab, _ = nd.label(low); keep = np.unique(lab[m0 & low]); keep = keep[keep > 0]
m = np.isin(lab, keep)
m = (nd.binary_fill_holes(m) & (h < L + 40)) | m
m = nd.binary_opening(m, iterations=1) | (m0 & ~block)
lab2, n2 = nd.label(m)
if n2 > 1: sz = nd.sum(m, lab2, range(1, n2 + 1)); m = lab2 == (1 + int(np.argmax(sz)))
print('lake cells OSM', int(m0.sum()), '→', int(m.sum()))
d_in = nd.distance_transform_edt(m) * STEP
h = np.where(m, np.minimum(h, L - 6 - np.minimum(d_in * 0.35, 64)), h)
do = nd.distance_transform_edt(~m) * STEP
ring = ~m & (do <= 16) & (h < L + 0.4) & (h > L - 6)
h = np.where(ring, L + 0.4, h)
# 湖界多邊形：區內用淹出來的、區外照舊
polys = [shape(g) for g, v in shapes(m.astype(np.uint8), mask=m, transform=tr) if v == 1]
inner = box(X0 + 1, Z0 + 1, X1 - 1, Z1 - 1)
newlake = unary_union([lake0.difference(inner), unary_union(polys).buffer(0).intersection(inner)]).buffer(2).buffer(-2)
if newlake.geom_type == 'MultiPolygon': newlake = max(newlake.geoms, key=lambda p: p.area)
newlake = newlake.simplify(6.0).buffer(10, join_style=1).buffer(-10, join_style=1)      # 46.27b（ROG：湖岸一格格方塊鋸齒）：8 m 格子的階梯修圓
if newlake.geom_type == 'MultiPolygon': newlake = max(newlake.geoms, key=lambda p: p.area)
mL = ras([newlake.intersection(inner)], True)
h = np.where(mL, np.minimum(h, L - 1.0), h)
doL = nd.distance_transform_edt(~ras([newlake.intersection(inner)], False)) * STEP
h = np.where(~mL & (doL <= 16) & (h < L + 0.4), L + 0.4, h)
newlake = newlake.simplify(8.0).buffer(5, join_style=1)      # 水面多邊形往岸上多伸 5 m（岸格已墊到水位上）：看到的岸線是地形和水面的交線，不是多邊形的階梯
FT['p'] = [round(v, 1) for q in newlake.exterior.coords[:-1] for v in q]
FT['holes'] = [[round(v, 1) for q in Polygon(i.coords).simplify(4.0).exterior.coords[:-1] for v in q] for i in newlake.interiors if Polygon(i.coords).area > 4000]
FT['level'] = round(L + 14, 1); dam['crest'] = round(CREST + 14, 1)
# ---- 2/3. 落水池
mp = ras([pool], False)
pool_lev = float(np.median(np.load(D + 'dem_raw.npy')[mp])); POOL = round(pool_lev + 0.5, 1)
zin = (cr[:, 1] > 59690) & (cr[:, 1] < 60060)
hull = MultiPoint(list(np.array(pool.exterior.coords)) + list(cr[zin])).convex_hull
o = np.argsort(cr[:, 1]); crx = np.interp(ZZ, cr[o, 1], cr[o, 0])
carve = ras([hull]) & (XX < crx - 2)
h = np.where(carve, np.minimum(h, POOL - 8), h)
# 46.27b（ROG：壩座前一大片垂直峭壁）：挖出來的邊往外接 1:1.6 的坡（只在下游側、150 m 內）
dc = nd.distance_transform_edt(~carve) * STEP
h = np.where(~carve & (dc < 150) & (XX < crx - 2), np.minimum(h, POOL - 8 + dc * 1.6), h)
print('pool level raw', POOL, 'carve cells', int(carve.sum()))
# 副壩：落水池西緣（航照量的拱形壩頂線，往上游凸）
ARC = [[33778, 59812], [33797, 59836], [33818, 59858], [33836, 59882], [33849, 59910], [33856, 59940], [33856, 59968], [33849, 59995], [33836, 60018], [33818, 60036]]
DAMS.append({'name': 'feitsui2', 'kind': 'arch', 'res': -1, 'crest': round(POOL + 3 + 14, 1), 'pts': [v for p in ARC for v in p], 'ext': 0})
# 粗坑壩水庫
mc = ras([cuk], False); CUK = round(float(np.median(np.load(D + 'dem_raw.npy')[mc])) + 0.5, 1)
h = np.where(mc, np.minimum(h, CUK - 3 - np.minimum(nd.distance_transform_edt(mc) * STEP * 0.1, 6)), h)
print('cukeng level raw', CUK)
def rpoly(P): return {'p': [round(v, 1) for q in P.exterior.coords[:-1] for v in q], 'holes': [[round(v, 1) for q in i.coords[:-1] for v in q] for i in P.interiors]}
# 落水池水面：從 OSM 落水池往外淹到池水位（限挖過的範圍外擴 30 m、副壩線擋住），水面要貼到壩面（ROG：原本 OSM 範圍和壩之間一塊三角形沒有水）
arcblk = ras([LineString(ARC).buffer(6)])
lowp = (h < POOL - 0.3) & ras([hull.buffer(30)]) & ~arcblk & (XX < crx + 1)
lab, _ = nd.label(lowp); kp = np.unique(lab[mp & lowp]); kp = kp[kp > 0]; mpool = np.isin(lab, kp) | (mp & ~arcblk)
pp = unary_union([shape(g) for g, v in shapes(mpool.astype(np.uint8), mask=mpool, transform=tr) if v == 1]).simplify(3.0).buffer(6, join_style=1).buffer(-6, join_style=1)
if pp.geom_type == 'MultiPolygon': pp = max(pp.geoms, key=lambda p: p.area)
h = np.where(ras([pp], True), np.minimum(h, POOL - 1.0), h)
pp = pp.simplify(8.0).buffer(4, join_style=1).difference(LineString(ARC).buffer(3))
if pp.geom_type == 'MultiPolygon': pp = max(pp.geoms, key=lambda p: p.area)
RES.append({'name': 'feitsui_pool', 'level': round(POOL + 14, 1), **rpoly(pp)})
print('pool polygon area', round(pp.area), 'OSM', round(pool.area))
RES.append({'name': 'cukeng', 'level': round(CUK + 14, 1), **rpoly(cuk.simplify(2.0))})
DAMS[-1]['res'] = len(RES) - 2
# ---- 4. 北勢溪：斜水面（河道內 DTM 平滑；落水池、粗坑另算）
raw = np.load(D + 'dem_raw.npy').astype(np.float64)
mr = ras([river], True) & ~mp & ~mc & ~ras([hull])
wsum = nd.gaussian_filter(np.where(mr, raw, 0.0), 6); wcnt = nd.gaussian_filter(mr.astype(float), 6)
W = np.where(wcnt > 1e-3, wsum / np.maximum(wcnt, 1e-6), np.nan)
# 下游不比上游高：沿河道距離（從副壩算起）累計最小值
seed = ras([LineString(ARC).buffer(30)]) & nd.binary_dilation(mr, iterations=3)
dist = np.full(h.shape, np.inf)
# 河道內的路徑距離（4 鄰接 BFS 近似）
from collections import deque
q = deque(); 
for j, i in zip(*np.nonzero(seed & mr)): dist[j, i] = 0; q.append((j, i))
while q:
    j, i = q.popleft(); dd = dist[j, i] + 1
    for jj, ii in ((j + 1, i), (j - 1, i), (j, i + 1), (j, i - 1)):
        if 0 <= jj < NZ and 0 <= ii < NX and mr[jj, ii] and dist[jj, ii] > dd: dist[jj, ii] = dd; q.append((jj, ii))
ok = mr & np.isfinite(dist)
order = np.argsort(dist[ok]); vals = W[ok][order]; vals = np.minimum.accumulate(vals); Wm = W.copy(); tmp = np.empty_like(vals); tmp[order] = vals; Wm[ok] = tmp
print('river cells', int(mr.sum()), 'reached', int(ok.sum()), 'W range', np.nanmin(Wm[ok]), np.nanmax(Wm[ok]))
h = np.where(ok, np.minimum(h, Wm - 2.5), h)
# 水面層：河道外擴 2 格（邊緣藏在岸下），值取最近河道格
wl = nd.binary_dilation(ok, iterations=2)
_, (iy, ix) = nd.distance_transform_edt(~ok, return_indices=True)
wat = np.where(wl, Wm[iy, ix], np.nan)
# 46.27b（ROG：河面邊緣一階一階浮在灘地上）：水面外擴那兩格的地面至少高出水面 0.6 m，水面邊緣藏在岸下
rim = wl & ~ok & ~mp & ~mc
h = np.where(rim, np.maximum(h, wat + 0.6), h)
wq = np.where(np.isfinite(wat), np.clip(np.round(wat * 4), -32767, 32767), -32768).astype(np.int16)
np.save(D + 'water.npy', wq)
np.save(D + 'shaped.npy', h.astype(np.float32))
ts = ts[:mR.start(1)] + json.dumps(RES, separators=(',', ':')) + ts[mR.end(1):]
mD = re.search(r'D03_DAMS: D03Dam\[\] = (\[.*?\]);', ts, re.S)
ts = ts[:mD.start(1)] + json.dumps(DAMS, separators=(',', ':')) + ts[mD.end(1):]
if 'd03_feitsui/shape.py' not in ts: ts = ts.replace('不要手動修改。', '不要手動修改。翡翠湖界（細部區內）、落水池、粗坑壩水庫、副壩由 tools/d03_feitsui/shape.py 產生（46.27）。', 1)
open(SRC + 'src/world/d03Reservoirs.ts', 'w', encoding='utf-8').write(ts)
print('h range', float(h.min()), float(h.max()))
