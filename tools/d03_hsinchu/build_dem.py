#!/usr/bin/env python3
"""46.40 新竹細部區：地形格點（遊戲 8 m 一格）＋真實水體。
地形：內政部 20 m DTM（dtm_merge.py 拼好的 TWD97 TM2 格點），雙三次取樣 → 遊戲高度（×2）。內陸，沒有海。
水體（導演 2026-12-10：水面不再由「低於海平面」決定；該有水的地方挖下去放水，沒有水的地方再低也沒有水）：
  - 面：OSM natural=water（湖、池、河道面、滯洪池）、waterway=riverbank、landuse=reservoir。跳過 water=wastewater（污水廠池槽）、covered=yes。
  - 線：waterway=river/stream/canal（跳過 tunnel/culvert、covered），寬度用 width 標籤，沒有就照類型推估（真實 river 16 m、canal 8 m、stream 5 m）。
    河、溪、渠（線與河道面；湖、池不算）在道路（非橋）正下方不放水、不挖（箱涵、加蓋水溝；河岸道路圖資和河道面重疊的地方）。
  - 水位：湖、池＝岸邊（多邊形外 8～24 m）DTM 的第 10 百分位減 0.4；河、溪＝沿中心線每 8 m 取附近最低的 DTM（溪、渠再減 2，真實 1 m：都市裡的溪溝低於路面），
    順著 OSM 流向取累計最小（下游不比上游高）再平滑；河道面上的格子取最近中心線的水位。
  - 水面下挖深（池：岸邊往內 0.35 坡、最深 6；河：水位下 2.5），水面層外擴 2 格藏在岸下，外擴那兩格的地面至少高出水面 0.6。
  - 邊上 400 m 漸變區（和外圈高度混合）不放水、不挖。
輸出 <GEO>/shaped.npy（float32 原始高度）、water.npy（int16，原始高度×4，沒有水＝-32768）、water_report.json"""
import json, math, numpy as np
from scipy import ndimage as nd
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import Affine
from shapely.geometry import box, Polygon, LineString
from shapely.ops import unary_union
import shapely
import cfg, osm
G = cfg.GEO + '\\'
meta = json.load(open(G + 'dtm\\hsc_dtm20_meta.json', encoding='utf-8')); g = meta['grid']
a = np.load(G + 'dtm\\hsc_dtm20_twd97tm2.npy').astype(np.float64)
assert (a > -900).all(), 'nodata'
NX, NZ, STEP, X0, Z0 = cfg.NX, cfg.NZ, cfg.STEP, cfg.X0, cfg.Z0
xs = X0 + np.arange(NX) * STEP; zs = Z0 + np.arange(NZ) * STEP
LO, LA = np.meshgrid(cfg.LON0 + xs / cfg.KX, cfg.LAT0 - zs / cfg.KZ)
E, N = Transformer.from_crs(4326, 3826, always_xy=True).transform(LO, LA)
col = (E - g['x_min_center']) / 20.0; row = (g['y_max_center'] - N) / 20.0
print('col', round(col.min(), 1), round(col.max(), 1), 'row', round(row.min(), 1), round(row.max(), 1), a.shape)
raw = nd.map_coordinates(a, [row, col], order=3, mode='nearest') * cfg.S
h = raw.copy()
tr = Affine(STEP, 0, X0 - STEP / 2, 0, STEP, Z0 - STEP / 2)
ras = lambda geoms, touched=True: rasterize([(gg, 1) for gg in geoms], out_shape=(NZ, NX), transform=tr, all_touched=touched).astype(bool) if geoms else np.zeros((NZ, NX), bool)
FE = 400.0
inner = box(X0 + FE, Z0 + FE, cfg.X1 - FE, cfg.Z1 - FE)
B = box(X0, Z0, cfg.X1, cfg.Z1)
XX, ZZ = np.meshgrid(xs, zs)
edge = np.minimum.reduce([XX - X0, cfg.X1 - XX, ZZ - Z0, cfg.Z1 - ZZ])
core = edge > FE + 2 * STEP
# ---- 收集水體
polys = []; lines = []
WDEF = {'river': 16.0, 'canal': 8.0, 'stream': 5.0}
for e in osm.elements():
    t = e.get('tags', {})
    if t.get('covered') == 'yes' or t.get('tunnel') in ('yes', 'culvert'): continue
    if t.get('natural') == 'water' or t.get('waterway') == 'riverbank' or t.get('landuse') == 'reservoir':
        if t.get('water') == 'wastewater': continue
        p = osm.area_of(e)
        if p is None or not p.intersects(B): continue
        p = p.intersection(inner)
        if p.is_empty or p.area < 64: continue
        kind = 'river' if (t.get('water') in ('river', 'canal', 'stream') or t.get('waterway') == 'riverbank') else 'lake'
        polys.append({'id': e['type'][0] + str(e['id']), 'name': t.get('name', ''), 'kind': kind, 'water': t.get('water', ''), 'g': p})
    elif t.get('waterway') in WDEF:
        l = osm.way_line(e)
        if l is None or not l.intersects(B): continue
        l = l.intersection(B.buffer(600))
        if l.geom_type != 'LineString' or l.length < 16: continue
        try: w = float(str(t.get('width', '')).replace('m', '').strip())
        except ValueError: w = WDEF[t['waterway']]
        lines.append({'id': 'w' + str(e['id']), 'name': t.get('name', ''), 'ww': t['waterway'], 'w': max(2.0, w) * cfg.S, 'g': l})
print('water polys', len(polys), 'lines', len(lines))
# 46.40：DTM 裡的封閉深坑（園區內幾處 20～40 m 深、100～200 m 寬的洞，多半是舊資料的建物區內插錯誤）：
#   填窪後深度 > 25 m（真實；國道 3 號路堤擋住的山谷只有 5～18 m，不動）且不碰到任何 OSM 水體的窪地，填到窪地出口高度（真實的滯洪池有 OSM 水體，不會被填）
from skimage.morphology import reconstruction
seed = raw.copy(); seed[1:-1, 1:-1] = raw.max()
filled = reconstruction(seed, raw, method='erosion')
dep = filled - raw
wm0 = ras([p['g'] for p in polys]) | ras([L['g'].buffer(L['w'] / 2 + 16) for L in lines])
lab, nl = nd.label(dep > 1.0)
if nl:
    mx = nd.maximum(dep, lab, np.arange(1, nl + 1)); wt = nd.maximum(wm0.astype(np.uint8), lab, np.arange(1, nl + 1))
    fix = np.zeros(nl + 1, bool); fix[1:] = (mx > 50.0) & (wt == 0)
    fm = fix[lab]
    raw = np.where(fm, filled - 0.3, raw); h = raw.copy()
    np.save(G + 'sinkmask.npy', fm)
    for k in np.nonzero(fix)[0]:
        jj, ii = np.nonzero(lab == k); print('  sink', k, 'cells', len(jj), 'depth real', round(float(mx[k - 1]) / 2, 1), 'lonlat', [round(v, 5) for v in cfg.g2ll(X0 + ii.mean() * STEP, Z0 + jj.mean() * STEP)])
    SINKS = {'filled': int(fix.sum()), 'cells': int(fm.sum()), 'max_depth_real_m': round(float(mx[fix[1:]].max()) / 2, 1) if fix.any() else 0}
else: SINKS = {'filled': 0}
print('sinks', SINKS)
# ---- 河、溪中心線水位（原始高度）
riverpoly = unary_union([p['g'] for p in polys if p['kind'] == 'river']) if any(p['kind'] == 'river' for p in polys) else None
minf = nd.minimum_filter(raw, size=5)      # 附近 ±16 m 最低
LP = []      # (x, z, level, line idx)
for k, L in enumerate(lines):
    l = L['g']; n = max(2, int(l.length // 8) + 1)
    pts = np.array([l.interpolate(t, normalized=True).coords[0] for t in np.linspace(0, 1, n)])
    fi = (pts[:, 0] - X0) / STEP; fj = (pts[:, 1] - Z0) / STEP
    ok = (fi >= 0) & (fi <= NX - 1) & (fj >= 0) & (fj <= NZ - 1)
    if ok.sum() < 2: continue
    v = nd.map_coordinates(minf, [np.clip(fj, 0, NZ - 1), np.clip(fi, 0, NX - 1)], order=1)
    inpoly = shapely.contains_xy(riverpoly, pts[:, 0], pts[:, 1]) if riverpoly is not None else np.zeros(len(pts), bool)
    drop = np.where(inpoly, 0.0, 2.0 if L['ww'] != 'river' else 1.0)
    lv = np.minimum.accumulate(v - drop)      # OSM 流向：起點上游
    if len(lv) > 5: lv = np.minimum(lv, nd.uniform_filter1d(lv, 5, mode='nearest'))
    lv = np.minimum.accumulate(lv)
    L['lv0'], L['lv1'] = float(lv[ok][0]), float(lv[ok][-1])
    for p, q, o in zip(pts, lv, ok):
        if o: LP.append((p[0], p[1], q, k))
LP = np.array(LP) if LP else np.zeros((0, 4))
# 中心線水位格：每個中心線點落到的格子
lineL = np.full((NZ, NX), np.nan)
if len(LP):
    ii = np.clip(np.round((LP[:, 0] - X0) / STEP).astype(int), 0, NX - 1); jj = np.clip(np.round((LP[:, 1] - Z0) / STEP).astype(int), 0, NZ - 1)
    order = np.argsort(-LP[:, 2])      # 同一格多點：取最低
    lineL[jj[order], ii[order]] = LP[order, 2]
dl, (iy, ix) = nd.distance_transform_edt(np.isnan(lineL), return_indices=True)
nearL = lineL[iy, ix]; dl = dl * STEP
# ---- 水面
wat = np.full((NZ, NX), np.nan); body = np.zeros((NZ, NX), np.int32)
report = []
# 46.40（道路檢查：溪溝和路重疊 32 km）：道路（非橋）正下方不放溪、渠的水（多半是箱涵、路邊加蓋水溝）；溪、渠用格子中心落在水道寬度內（不是碰到就算）
import roads as _rd
RW = []
for e in osm.elements():
    t = e.get('tags', {}); hk = t.get('highway')
    if e['type'] != 'way' or hk not in _rd.REAL_W or t.get('bridge') not in (None, 'no') or t.get('tunnel') in ('yes', 'culvert', 'building_passage'): continue
    l = osm.way_line(e)
    if l is None or not l.intersects(B): continue
    w = _rd.num(t.get('width')) or _rd.REAL_W[hk]
    RW.append(l.buffer(w * cfg.S / 2 + 2, cap_style=2))
roadM = ras(RW, False)
smallWater = lambda p: p['kind'] == 'river' and p['water'] in ('canal', 'stream', 'ditch', 'drain')
# 線（溪、渠、沒有河道面的河）
for k, L in enumerate(lines):
    if 'lv0' not in L: continue
    m = ras([L['g'].buffer(max(L['w'] / 2, 6.0), cap_style=2)], False) & core
    m &= ~roadM
    if not m.any(): continue
    wat = np.where(m & np.isnan(wat), nearL, wat)
# 面
for p in polys:
    m = ras([p['g']], False)
    if not m.any(): m = ras([p['g']], True)
    m &= core
    if p['kind'] == 'river': m &= ~roadM
    if not m.any(): continue
    if p['kind'] == 'river' and np.isfinite(nearL[m]).all() and (dl[m] < 400).mean() > 0.6:
        lev = np.where(dl < 400, nearL, np.nan)
        w = np.where(m, lev, np.nan)
        if np.isnan(w[m]).any():      # 太遠的格：取這個面裡的最低水位
            w = np.where(m & np.isnan(w), np.nanmin(w[m]), w)
        wat = np.where(m, np.fmin(wat, w) if np.isfinite(wat[m]).any() else w, wat)
        p['level'] = [round(float(np.nanmin(w[m])), 2), round(float(np.nanmax(w[m])), 2)]
    else:
        ring = ras([p['g'].buffer(24).difference(p['g'].buffer(8))])
        sh = raw[ring] if ring.any() else raw[m]
        L0 = float(np.percentile(sh, 10)) - 0.4
        L0 = min(L0, float(np.median(raw[m])) + 1.0) if p['kind'] == 'lake' else L0
        wat = np.where(m, np.fmin(wat, L0), wat)
        p['level'] = [round(L0, 2), round(L0, 2)]
    p['cells'] = int(m.sum())
ok = np.isfinite(wat)
# 挖：池從岸邊往內加深，河道固定 2.5
din = nd.distance_transform_edt(ok) * STEP
lakeM = ras([p['g'] for p in polys if p['kind'] == 'lake' and 'level' in p], False) & ok
depth = np.where(lakeM, np.minimum(1.5 + din * 0.35, 6.0), 2.5)
h = np.where(ok, np.minimum(h, wat - depth), h)
# 水面層外擴 2 格，外擴的地面墊到水面上 0.6（看到的岸線是地形和水面的交線）
wl = nd.binary_dilation(ok, iterations=2) & core
_, (iy2, ix2) = nd.distance_transform_edt(~ok, return_indices=True)
watx = np.where(wl, wat[iy2, ix2], np.nan)
rim = wl & ~ok
h = np.where(rim, np.maximum(h, watx + 0.6), h)
# 檢查：沒有水的地方不能低於海面（外圈的海面 0；畫面高度 visualHeight）
dry = ~ok
low_dry = int((h[dry] < 0.5).sum())
wq = np.where(np.isfinite(watx), np.clip(np.round(watx * 4), -32767, 32767), -32768).astype(np.int16)
np.save(G + 'water.npy', wq); np.save(G + 'shaped.npy', h.astype(np.float32)); np.save(G + 'raw.npy', raw.astype(np.float32))
for p in polys:
    if 'level' in p: report.append({'id': p['id'], 'name': p['name'], 'kind': p['kind'], 'water': p['water'], 'area_m2_real': round(p['g'].area / 4), 'level_raw': p['level'], 'level_real_m': [round(v / 2, 2) for v in p['level']], 'cells': p['cells']})
for L in lines:
    if 'lv0' in L: report.append({'id': L['id'], 'name': L['name'], 'kind': L['ww'], 'width_game': L['w'], 'len_m_real': round(L['g'].intersection(inner).length / 2), 'level_raw_up_down': [round(L['lv0'], 2), round(L['lv1'], 2)]})
json.dump({'sinks': SINKS, 'water_cells': int(ok.sum()), 'water_area_m2_real': round(float(ok.sum()) * STEP * STEP / 4), 'low_dry_cells': low_dry, 'h_range': [float(h.min()), float(h.max())], 'bodies': report}, open(G + 'water_report.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('water cells', int(ok.sum()), 'area m2 real', round(float(ok.sum()) * 16), 'low dry', low_dry, 'h', float(h.min()), float(h.max()), 'bodies', len(report))
