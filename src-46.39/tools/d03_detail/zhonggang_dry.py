#!/usr/bin/env python3
"""46.14（使用者：五股中港大排要照實際）：OSM 把中港大排兩側堤防之間整片畫成 river 面，遊戲因此是一條很寬的藍色水面；
實際（衛星參考）堤防之間幾乎都是草地，只有中間一條細水道。把這塊 river 面在海岸距離場（coast_sdf.png，20 遊戲 m 一格、
128＋到岸距離）改成陸地，並重算附近的距離；之後重跑 tools/build_d03_water.py。細水道由 SportsFields03 的排水渠畫。"""
import math, numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Polygon
from PIL import Image
from scipy.ndimage import distance_transform_edt
import shapely
ID = '2244fa85-d051-3308-9344-8785b4ae1e47'
K = 111320 * math.cos(math.radians(25.178)) * 2
P = 'assets/terrain/d03/coast_sdf.png'
im = Image.open(P); a = np.array(im)
r = a[..., 0].astype(np.int32) - 128
g = [wkb.loads(x['geometry']) for x in pq.read_table('/home/user/geo/detail/body_water.parquet').to_pylist() if x['id'] == ID][0]
ex = np.array(g.exterior.coords); X = (ex[:, 0] - 121.41) * K; Z = -(ex[:, 1] - 25.178) * 111320 * 2
I = (X + 64800) / 20; J = (Z + 64800) / 20
i0, i1, j0, j1 = int(I.min()) - 12, int(I.max()) + 13, int(J.min()) - 12, int(J.max()) + 13
w = r[j0:j1, i0:i1]
jj, ii = np.mgrid[j0:j1, i0:i1]
inside = shapely.contains_xy(Polygon(np.stack([I, J], 1)), ii.ravel() + 0.5, jj.ravel() + 0.5).reshape(w.shape)
water = (w < 0) & ~inside
print('cells turned to land', int(((w < 0) & inside).sum()))
dl = distance_transform_edt(~water) * 20      # 陸地到最近水
dw = distance_transform_edt(water) * 20       # 水到最近陸地
sd = np.where(water, -dw + 10, dl - 10)
# 視窗邊緣 12 格（240 m，大於 ±127 m 的上限）內保留原值的連續性：只在原本與新算不同且離邊 >2 格處替換
new = np.clip(np.round(sd), -127, 127).astype(np.int32)
# 原本距離 ≥ 127（遠離水）的格子新算出來可能被視窗截斷，取原值與新值的較大陸地距離不合理；直接在內部 8 格外框以內替換
m = np.zeros_like(inside); m[8:-8, 8:-8] = True
w2 = np.where(m & ((w < 127) | (new < 127)), new, w)
a[j0:j1, i0:i1, 0] = (w2 + 128).clip(0, 255).astype(np.uint8)
Image.fromarray(a).save(P, optimize=True)
print('window', i0, i1, j0, j1)
