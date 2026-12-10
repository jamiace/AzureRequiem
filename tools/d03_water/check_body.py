#!/usr/bin/env python3
"""46.41：主地圖（本體 ±64.8 km）水面的程式檢查。畫面上的水 = coast_sdf.png 的 R 通道 < 128（著色器裁掉、看到 0 m 海面）。
   對照 Overture base：land（OSM 海岸線圍出的陸地）與 water（河、湖、池、運河…）。
   報告：① 誤出水：畫面是水、但真實是陸地而且不在任何水體裡（再往外 30 m 也不在）；② 缺水：真實的水體（≥ 門檻面積）畫面上是陸地。
   分「邊緣帶」（max(|x|,|z|) > 64800−5600）與「內部」兩區。輸出 _geo/water/check_body.json 與 png 預覽。"""
import os, sys, json, numpy as np
import pyarrow.parquet as pq, shapely
from shapely.geometry import box
from PIL import Image
import rasterio.features, rasterio.transform
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = np.cos(np.radians(LAT0)); HALF = 64800.0; CG = 20.0; CN = 6480; EDGE = HALF - 5000 - 600
SDF = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')
def to_game(g): return shapely.transform(g, lambda c: np.stack([(c[:, 0] - LON0) * 111320.0 * COS0 * S, -(c[:, 1] - LAT0) * 111320.0 * S], 1))
bb = box(-HALF - 200, -HALF - 200, HALF + 200, HALF + 200)
lt = pq.read_table(os.path.join(GEO, 'land.parquet'), columns=['subtype', 'geometry']).to_pydict()
lg = shapely.from_wkb(np.array(lt['geometry'], object))
sel = (np.array(lt['subtype']) == 'land') & np.isin(shapely.get_type_id(lg), [3, 6])
land = to_game(lg[sel]); land = land[shapely.intersects(land, bb)]
wt = pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['subtype', 'class', 'geometry']).to_pydict()
wt = {k: np.array(v, object) for k, v in wt.items()}
wg = shapely.from_wkb(wt['geometry']); poly = np.isin(shapely.get_type_id(wg), [3, 6])
wat = to_game(wg[poly]); wsub = wt['subtype'][poly].astype(str); wcls = wt['class'][poly].astype(str)
ins = shapely.intersects(wat, bb); wat, wsub, wcls = wat[ins], wsub[ins], wcls[ins]
wat = np.where(shapely.is_valid(wat), wat, shapely.buffer(wat, 0))
tr = rasterio.transform.from_origin(-HALF, -HALF, CG, -CG)
R = lambda gs: rasterio.features.rasterize([(g, 1) for g in gs], out_shape=(CN, CN), transform=tr, fill=0, dtype='uint8', all_touched=False).astype(bool)
L = R(land)
# 海、港池：Overture water 裡的 ocean/sea/bay 以外的才算「內陸水體」
inland = ~np.isin(wsub, ['ocean']) & ~np.isin(wcls, ['ocean', 'sea', 'bay', 'strait', 'lagoon'])
Wi = R(wat[inland]) if inland.any() else np.zeros((CN, CN), bool)
# 小的池（< 6000 遊戲 m²，20 m 格中心可能一格都沒落在裡面）：碰到就算（同 body_water.py）
sm = wat[inland]; sm = sm[shapely.area(sm) < 6000]
if len(sm): Wi |= rasterio.features.rasterize([(g, 1) for g in sm], out_shape=(CN, CN), transform=tr, fill=0, dtype='uint8', all_touched=True).astype(bool)
# 46.42：河的中心線（寬 20 m）也算水體
ln = np.isin(shapely.get_type_id(wg), [1, 5]) & ((np.array(wt['class']).astype(str) == 'river') | (np.array(wt['subtype']).astype(str) == 'river'))
lw = to_game(wg[ln]); lw = lw[shapely.intersects(lw, bb)]
if len(lw): Wi |= R([g.buffer(12.0, cap_style='flat') for g in lw])
import scipy.ndimage as nd
Wi30 = nd.binary_dilation(Wi, iterations=2)
sdf = np.array(Image.open(SDF))[..., 0].astype(np.int16) - 128
shown = sdf < 0
cx = -HALF + (np.arange(CN) + 0.5) * CG
Zc, Xc = np.meshgrid(cx, cx, indexing='ij'); edge = np.maximum(np.abs(Xc), np.abs(Zc)) > EDGE
L30 = nd.binary_erosion(L, iterations=2)            # 離真實海岸 40 m 以上的陸地（海岸線本身的誤差不算）
false_w = shown & L30 & ~Wi30
miss = Wi & ~shown & nd.binary_erosion(Wi, iterations=1)
lab, n = nd.label(false_w); sz = nd.sum(false_w, lab, range(1, n + 1)) if n else np.zeros(0)
big = []
for s_, sl, k in sorted(zip(sz, nd.find_objects(lab), range(1, n + 1)), key=lambda a: -a[0])[:15]:
    mm = lab[sl] == k; big.append((int(s_), float(Xc[sl][mm].mean()), float(Zc[sl][mm].mean())))
A = CG * CG / 4.0      # 遊戲 m² → 真實 m²
rep = {'sdf': os.path.basename(SDF),
       'false_water_m2_real': {'edge': float(false_w[edge].sum() * A), 'inner': float(false_w[~edge].sum() * A)},
       'false_water_blobs': int(n), 'largest_blobs(cells,x,z)': big,
       'missing_inland_water_m2_real': {'edge': float(miss[edge].sum() * A), 'inner': float(miss[~edge].sum() * A)},
       'inland_water_total_m2_real': float(Wi.sum() * A), 'shown_water_on_land_side_total_m2_real': float((shown & L).sum() * A)}
json.dump(rep, open(os.path.join(GEO, 'check_body.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps(rep, ensure_ascii=False, indent=1))
im = np.zeros((CN // 4, CN // 4, 3), np.uint8)
d = lambda a: a[::4, ::4]
im[d(L)] = (60, 70, 60); im[d(Wi)] = (40, 80, 160); im[d(shown & ~L)] = (20, 30, 70); im[d(false_w)] = (255, 40, 30); im[d(miss)] = (255, 220, 0)
Image.fromarray(im).save(os.path.join(GEO, 'check_body.png'))
