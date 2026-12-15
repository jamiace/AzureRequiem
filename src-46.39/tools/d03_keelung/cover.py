#!/usr/bin/env python3
"""46.29：基隆細部區地表覆蓋（同石門 cover.py）（16 m 一格；樹的分布用）＝正射影像逐像素分類的比例：
  林地：綠色為主、偏暗（樹冠）；草地／農地：較亮的綠、黃綠；建成：低彩度灰、亮屋頂、紅藍屋頂；水面（OSM 石門水庫、後池範圍）全 0。
輸入 /home/user/geo/shimen/ph/s_*.jpg（photo.py 輸出）；輸出 /home/user/geo/shimen/cover.npy（uint8 [H, W, 2]，同 d03Cover 編碼）"""
import os, json, re, numpy as np
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import Affine
from shapely.geometry import Polygon
X0, Z0, TILE, NTX, NTZ, G = 64800, 2048, 2048, 7, 9, 16
W, H = TILE * NTX // G, TILE * NTZ // G
PH = '/home/user/geo/keelung/ph'
SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
def lin(a): a = a / 255.0; return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
def main():
    import math, sys
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    LAT0, LON0, S = 25.178, 121.410, 2.0
    g2ll = lambda x, z: (LON0 + x / (111320.0 * math.cos(math.radians(LAT0)) * S), LAT0 - z / (111320.0 * S))
    Image.MAX_IMAGE_PIXELS = None
    mos = [(np.asarray(Image.open('/home/user/geo/keelung/nlsc/west_fix.jpg').convert('RGB')), 219713, 112122),
           (np.asarray(Image.open('/home/user/geo/keelung/nlsc/east_clean.jpg').convert('RGB')), 219743, 112122)]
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
    veg = (gc > 0.338) & (g - r > 0.035)      # 基隆航照偏霧偏藍（林地 b ≥ g；用 g − r 分綠地，市區灰色 g ≈ r）
    dark = lu < 0.20
    tree = (veg & (lu < 0.48)) | (dark & ~(b > g * 1.6)) | ((gc > 0.34) & (lu < 0.3) & (g >= b))      # 山坡陰影裡的林地偏藍（大氣散射），暗的都算林地
    grass = veg & ~tree
    built = ~veg & ~dark & (((sat < 0.2) & (lu > 0.36)) | (lu > 0.55) | ((r > g * 1.2) & (r > b * 1.25) & (sat > 0.3) & (lu > 0.25)) | ((b > g * 1.05) & (b > r * 1.15) & (lu > 0.3)))
    crop = ~tree & ~grass & ~built
    frac = np.zeros((H, W, 4), np.float32)
    for c, m in enumerate([built, tree, crop, grass]):
        frac[..., c] = m.reshape(H, K, W, K).mean((1, 3))
    # 海面、港池（build_dem.py 的 sea.npy，8 m）不種樹
    sea = np.load('/home/user/geo/keelung/sea.npy')
    water = sea[:H * 2:2, :W * 2:2] | sea[1:H * 2:2, 1:W * 2:2]
    frac[water] = 0
    q = np.clip(np.round(frac * 15), 0, 15).astype(np.uint8)
    out = np.zeros((H, W, 2), np.uint8); out[..., 0] = (q[..., 0] << 4) | q[..., 1]; out[..., 1] = (q[..., 2] << 4) | q[..., 3]
    np.save('/home/user/geo/keelung/cover.npy', out)
    land = ~water
    print('mean fractions (land) built/tree/crop/grass', frac[land].mean(0).round(3))
main()
