#!/usr/bin/env python3
"""46.41（導演：沒有水的地方再低也沒有水）：主地圖最外圈 5.6 km 的邊緣帶，原本 build_d03_geo.py 用「地形低於 −0.94」判定海，
   低窪的陸地會變成海。這裡改成照向量：畫成水、但在 Overture base/land（OSM 海岸線圍出的陸地）裡面、又不在任何真實水體
   （Overture water 裡海以外的河、湖、池、運河，往外 40 m）裡的格子，一律改回陸地。
   直接改 assets/terrain/d03/coast_sdf.png（R＝128＋到岸距離，邊緣帶重算、和內部接縫平滑；B 通道跟著改），
   之後跑 build_d03_water.py 重做 d03_water.bin，再跑 raise_edge.ts 把邊緣帶低於水面的陸地頂點墊高（d03_coast.bin）。"""
import os, json, numpy as np, scipy.ndimage as nd, shapely, pyarrow.parquet as pq
from shapely.geometry import box
from PIL import Image
import rasterio.features, rasterio.transform
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = np.cos(np.radians(LAT0)); HALF = 64800.0; CG = 20.0; CN = 6480; EDGE = HALF - 5000 - 600
P = os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')
BK = os.path.join(GEO, 'coast_sdf_46.40.png')
if not os.path.exists(BK): import shutil; shutil.copy(P, BK)
img = np.array(Image.open(BK)); sdf0 = img[..., 0].astype(np.float32) - 128
def to_game(g): return shapely.transform(g, lambda c: np.stack([(c[:, 0] - LON0) * 111320.0 * COS0 * S, -(c[:, 1] - LAT0) * 111320.0 * S], 1))
bb = box(-HALF - 400, -HALF - 400, HALF + 400, HALF + 400)
lt = pq.read_table(os.path.join(GEO, 'land.parquet'), columns=['subtype', 'geometry']).to_pydict()
lg = shapely.from_wkb(np.array(lt['geometry'], object)); sel = (np.array(lt['subtype']) == 'land') & np.isin(shapely.get_type_id(lg), [3, 6])
land = to_game(lg[sel]); land = land[shapely.intersects(land, bb)]
wt = {k: np.array(v, object) for k, v in pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['subtype', 'class', 'geometry']).to_pydict().items()}
wg = shapely.from_wkb(wt['geometry']); poly = np.isin(shapely.get_type_id(wg), [3, 6])
inl = poly & ~np.isin(wt['subtype'].astype(str), ['ocean']) & ~np.isin(wt['class'].astype(str), ['ocean', 'sea', 'bay', 'strait'])
wat = to_game(wg[inl]); wat = wat[shapely.intersects(wat, bb)]
tr = rasterio.transform.from_origin(-HALF, -HALF, CG, -CG)
R = lambda gs: rasterio.features.rasterize([(g, 1) for g in gs], out_shape=(CN, CN), transform=tr, fill=0, dtype='uint8').astype(bool)
L = R(land); Wi = nd.binary_dilation(R(wat), iterations=2)
cx = -HALF + (np.arange(CN) + 0.5) * CG
Zc, Xc = np.meshgrid(cx, cx, indexing='ij'); dE = np.maximum(np.abs(Xc), np.abs(Zc))
edge = dE > EDGE
water0 = sdf0 < 0
# 只把「誤出水」改回陸地；真實岸線外原本畫成陸地的（防波堤、碼頭、沙洲）不動
fixz = dE > EDGE - 800      # 邊緣帶再往內 800 m（北海岸野柳一帶有一小塊落在帶子內側）
waterN = water0 & ~(fixz & L & ~Wi)
flipL = fixz & water0 & ~waterN; flipW = edge & ~water0 & waterN
dl = nd.distance_transform_edt(~waterN) * CG; dw = nd.distance_transform_edt(waterN) * CG
sdfN = np.clip(np.where(waterN, -(dw - CG * 0.5), dl - CG * 0.5), -160, 160)
# 接縫：邊緣帶往內 600 m 漸變到原本的（內部的岸線是向量算的精確距離）
t = np.clip((dE - (EDGE - 800)) / 600.0, 0, 1)
sdfM = np.where(fixz, sdf0 + (sdfN - sdf0) * t, sdf0)
# 符號要和新遮罩一致（漸變區裡也不能翻）
sdfM = np.where(waterN, np.minimum(sdfM, -1.0), np.maximum(sdfM, 1.0)); sdfM = np.where(fixz, sdfM, sdf0)
out = img.copy(); out[..., 0] = np.clip(np.round(sdfM + 128), 0, 255).astype(np.uint8)
ch = flipL | flipW
out[..., 2] = np.where(ch, np.clip(np.round(np.where(waterN, dw, dl) / 10.0), 0, 255), out[..., 2]).astype(np.uint8)
Image.fromarray(out).save(P, optimize=True)
A = CG * CG / 4
rep = {'edge_flipped_to_land_m2_real': float(flipL.sum() * A), 'edge_flipped_to_water_m2_real': float(flipW.sum() * A),
       'edge_water_before_m2_real': float((water0 & edge).sum() * A), 'edge_water_after_m2_real': float((waterN & edge).sum() * A)}
print(json.dumps(rep)); json.dump(rep, open(os.path.join(GEO, 'fix_edge.json'), 'w'))
