#!/usr/bin/env python3
"""46.27：翡翠細部區地表覆蓋（同石門 cover.py）（16 m 一格；樹的分布用）＝正射影像逐像素分類的比例：
  林地：綠色為主、偏暗（樹冠）；草地／農地：較亮的綠、黃綠；建成：低彩度灰、亮屋頂、紅藍屋頂；水面（OSM 石門水庫、後池範圍）全 0。
輸入 /home/user/geo/shimen/ph/s_*.jpg（photo.py 輸出）；輸出 /home/user/geo/shimen/cover.npy（uint8 [H, W, 2]，同 d03Cover 編碼）"""
import os, json, re, numpy as np
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import Affine
from shapely.geometry import Polygon
X0, Z0, TILE, NTX, NTZ, G = 27136, 51200, 2048, 8, 6, 16
W, H = TILE * NTX // G, TILE * NTZ // G
PH = '/home/user/geo/feitsui/ph'
SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
def lin(a): a = a / 255.0; return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
def main():
    import math, sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    LAT0, LON0, S = 25.178, 121.410, 2.0
    g2ll = lambda x, z: (LON0 + x / (111320.0 * math.cos(math.radians(LAT0)) * S), LAT0 - z / (111320.0 * S))
    Image.MAX_IMAGE_PIXELS = None
    mos = [(np.asarray(Image.open('/home/user/geo/feitsui/nlsc/west_clean.jpg').convert('RGB')), 219574, 112299),
           (np.asarray(Image.open('/home/user/geo/feitsui/nlsc/east_clean.jpg').convert('RGB')), 219607, 112299)]
    # 每格 16 m 取 4 × 4 個點（原始影像顏色，未調色：調色時暗處降飽和，林地陰影會被誤判成建成區）
    K = 4; sub = (np.arange(K) + 0.5) * G / K
    gx = (X0 + np.arange(W)[:, None] * G + sub[None, :]).ravel(); gz = (Z0 + np.arange(H)[:, None] * G + sub[None, :]).ravel()
    lon, _ = g2ll(gx, 0 * gx); _, lat = g2ll(0 * gz, gz)
    px = (lon + 180) / 360 * 256 * 2 ** 18; py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * 256 * 2 ** 18
    PY, PX = np.meshgrid(py, px, indexing='ij')
    rgb = np.zeros(PX.shape + (3,), np.float32)
    for im, c0, r0 in mos:
        X = (PX - c0 * 256).astype(int); Y = (PY - r0 * 256).astype(int); m = (X >= 0) & (Y >= 0) & (X < im.shape[1]) & (Y < im.shape[0])
        rgb[m] = im[Y[m], X[m]]
    r, g, b = rgb[..., 0] / 255, rgb[..., 1] / 255, rgb[..., 2] / 255
    sm = r + g + b + 1e-4; gc = g / sm; lu = 0.299 * r + 0.587 * g + 0.114 * b
    mx = np.maximum(np.maximum(r, g), b); mn = np.minimum(np.minimum(r, g), b); sat = (mx - mn) / np.maximum(mx, 1e-4)
    veg = (gc > 0.355) & (g >= r)
    dark = lu < 0.20
    tree = (veg & (lu < 0.48)) | (dark & ~(b > g * 1.6)) | ((gc > 0.34) & (lu < 0.3) & (g >= b))      # 山坡陰影裡的林地偏藍（大氣散射），暗的都算林地
    grass = veg & ~tree
    built = ~veg & ~dark & (((sat < 0.2) & (lu > 0.36)) | (lu > 0.55) | ((r > g * 1.2) & (r > b * 1.25) & (sat > 0.3) & (lu > 0.25)) | ((b > g * 1.05) & (b > r * 1.15) & (lu > 0.3)))
    crop = ~tree & ~grass & ~built
    frac = np.zeros((H, W, 4), np.float32)
    for c, m in enumerate([built, tree, crop, grass]):
        frac[..., c] = m.reshape(H, K, W, K).mean((1, 3))
    # 水面
    src = open(os.path.join(SRC, 'src/world/d03Reservoirs.ts')).read()
    R = json.loads(re.search(r'D03_RES: D03Res\[\] = (\[.*?\]);', src, re.S).group(1))
    tr = Affine(G, 0, X0, 0, G, Z0)
    water = np.zeros((H, W), bool)
    for res in R:
        if res['name'] not in ('feitsui', 'feitsui_pool', 'cukeng'): continue
        poly = Polygon(np.array(res['p']).reshape(-1, 2), [np.array(hh).reshape(-1, 2) for hh in res['holes']])
        water |= rasterize([(poly.buffer(6), 1)], out_shape=(H, W), transform=tr, all_touched=True).astype(bool)
    frac[water] = 0
    # 河道水面（shape.py water.npy，8 m）、壩頂兩側 30 m、副壩 20 m 不種樹
    wq = np.load('/home/user/geo/feitsui/water.npy') > -32768
    water |= wq[:H * 2:2, :W * 2:2] | wq[1:H * 2:2, 1:W * 2:2]
    frac[water] = 0
    from shapely.geometry import LineString
    DM = json.loads(re.search(r'D03_DAMS: D03Dam\[\] = (\[.*?\]);', src, re.S).group(1))
    shapes = [LineString(np.array(d['pts']).reshape(-1, 2)).buffer(30 if d['name'] == 'feitsui' else 20) for d in DM if d['name'].startswith('feitsui')]
    nomask = rasterize([(g, 1) for g in shapes], out_shape=(H, W), transform=tr, all_touched=True).astype(bool)
    frac[nomask] = 0
    q = np.clip(np.round(frac * 15), 0, 15).astype(np.uint8)
    out = np.zeros((H, W, 2), np.uint8); out[..., 0] = (q[..., 0] << 4) | q[..., 1]; out[..., 1] = (q[..., 2] << 4) | q[..., 3]
    np.save('/home/user/geo/feitsui/cover.npy', out)
    land = ~water
    print('mean fractions (land) built/tree/crop/grass', frac[land].mean(0).round(3))
main()
