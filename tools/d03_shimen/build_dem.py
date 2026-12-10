#!/usr/bin/env python3
"""46.22 石門水庫細部區：地形格點（遊戲 8 m 一格）。
來源：DEM（預設 Copernicus GLO-30 DSM；有內政部 20 m DTM 時用 --dtm 指定 GeoTIFF），雙三次取樣 → 遊戲高度（×2）；
湖面（OSM 石門水庫、後池）內壓到水面下；壩體、溢洪道等造形在 shape.py。輸出 /home/user/geo/shimen/base.npy（float32，原始高度）。"""
import sys, json, re, math, numpy as np, rasterio
from rasterio.features import rasterize
from rasterio.transform import Affine
from scipy import ndimage as nd
from shapely.geometry import Polygon
X0, Z0, STEP, NX, NZ = -37376.0, 74752.0, 8.0, 2817, 1537
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
def main():
    dem = sys.argv[sys.argv.index('--dtm') + 1] if '--dtm' in sys.argv else '/home/user/geo/shimen/cop_n24e121.tif'
    r = rasterio.open(dem); a = r.read(1).astype(np.float64)
    xs = X0 + np.arange(NX) * STEP; zs = Z0 + np.arange(NZ) * STEP
    lon = LON0 + xs / KX; lat = LAT0 - zs / KZ
    if r.crs and r.crs.to_epsg() != 4326:
        from pyproj import Transformer
        T = Transformer.from_crs(4326, r.crs, always_xy=True)
        LO, LA = np.meshgrid(lon, lat); E, N = T.transform(LO, LA)
    else:
        E, N = np.meshgrid(lon, lat)
    inv = ~r.transform
    col, row = inv * (E, N)
    h = nd.map_coordinates(a, [row - 0.5, col - 0.5], order=3, mode='nearest').astype(np.float32) * S
    np.save('/home/user/geo/shimen/dem_raw.npy', h)
    # 湖面：OSM 範圍內壓到水面下，越往湖心越深（最深 level − 70）
    R = json.load(open('/home/user/src91/tools/d03_shimen/osm_res.json'))      # OSM 原始湖面（water.py 會把 d03Reservoirs.ts 改成擴大後的範圍）
    lev = json.load(open('/home/user/src91/tools/d03_shimen/levels.json'))
    tr = Affine(STEP, 0, X0 - STEP / 2, 0, STEP, Z0 - STEP / 2)
    for res in R:
        if res['name'] not in lev: continue
        L = lev[res['name']]
        poly = Polygon(np.array(res['p']).reshape(-1, 2), [np.array(hh).reshape(-1, 2) for hh in res['holes']])
        m = rasterize([(poly, 1)], out_shape=(NZ, NX), transform=tr, all_touched=True).astype(bool)
        d = nd.distance_transform_edt(m) * STEP
        bed = L - 6 - np.minimum(d * 0.35, 64)
        print(res['name'], 'DEM median in lake (raw)', float(np.median(h[m])))
        h = np.where(m, np.minimum(h, bed), h)
        # 岸上（範圍外 40 m 內）低於水面的地面墊到水面上 0.4 m 起、往外漸變回原地面（不然水面邊上會看到一道水牆）
        do = nd.distance_transform_edt(~m) * STEP
        # 46.22：岸上低於水面的地面不再墊高；water.py 會把和湖相連、低於水位的地面一起併進湖面（OSM 畫的是低水位岸線）
        # 岸坡上限：20 m DTM 抓不到窄湖汊的谷底，湖範圍外緊鄰就是 50 m 以上的懸崖；岸邊 160 m 內坡度最多 1.3（約 52°），往外接回原地形
        cap = L + 1.0 + do * 1.3
        h = np.where(~m & (do < 160), np.minimum(h, cap), h)
        print(res['name'], 'cells', m.sum(), 'level', L)
    np.save('/home/user/geo/shimen/base.npy', h)
    print('h range', float(h.min()), float(h.max()))
main()
