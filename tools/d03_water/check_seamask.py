#!/usr/bin/env python3
"""46.46 程式檢查：海面遮罩（seaMask.ts）以前會在陸地上冒出海水的地方。
   陸地（遮罩判定）而且畫面高度 < 0 的格點：以前海面會從地面下透出來（低窪地、挖下去的河床、岸邊斜坡），現在不畫海面。
   另查：遮罩判定為海、但不在海岸線外（＝本體的內陸水、外圈沒有）的面積，供參考。"""
import os, gzip, struct, numpy as np
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
Image.MAX_IMAGE_PIXELS = None
def vis(h):
    t = np.clip(h / 8, 0, 1); s = t * t * (3 - 2 * t); return np.where(h < 0, np.maximum(-120, 1.5 + h * 1.6), h + 1.5 + 12.5 * s)
# 本體：72 m 格點（body_h72.f32：原始、畫面）vs coast_sdf R
bh = np.fromfile(os.path.join(GEO, 'body_h72.f32'), np.float32).reshape(2, 1801, 1801)[1]
R = np.asarray(Image.open(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')))[:, :, 0].astype(np.float32) - 128
N = R.shape[0]; ix = np.clip(((np.arange(1801) * 72.0) / (129600 / N)).astype(int), 0, N - 1)
Rb = R[np.ix_(ix, ix)]
landB = Rb > 0.5
bodyLowLand = int((landB & (bh < 0))[1:-1, 1:-1].sum())      # 最外一圈格點是外圈的高度（不算）
# 外圈：72 m 格點 vs d03_ocoast
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_ocoast.bin')).read()
T, PX, NT, K = struct.unpack_from('<4i', b, 4); o = 20
idx = np.frombuffer(b, np.int16, NT * NT, o).reshape(NT, NT); o += NT * NT * 2
lay = np.frombuffer(b, np.uint8, K * PX * PX, o).reshape(K, PX, PX)
H = np.fromfile(os.path.join(GEO, 'outer_h72.f32'), np.float32).reshape(5401, 5401)
V = vis(H)
xs = -194400 + np.arange(5401) * 72.0
X, Z = np.meshgrid(xs, xs)
outer = (np.abs(X) >= 64800) | (np.abs(Z) >= 64800)
ti = np.clip(((X + 194400) // T).astype(int), 0, NT - 1); tj = np.clip(((Z + 194400) // T).astype(int), 0, NT - 1)
code = idx[tj, ti]
pu = np.clip((((X + 194400) % T) / T * PX).astype(int), 0, PX - 1); pv = np.clip((((Z + 194400) % T) / T * PX).astype(int), 0, PX - 1)
sd = np.where(code >= 0, lay[np.clip(code, 0, K - 1), pv, pu].astype(np.float32) - 128, np.where(code == -1, 999, -999))
landO = sd > 0.5
outerLowLand = int((outer & landO & (V < 0)).sum())
A = 72 * 72 / 4
print({'body_low_land_points': bodyLowLand, 'body_low_land_km2_real': round(bodyLowLand * A / 1e6, 3),
       'outer_low_land_points': outerLowLand, 'outer_low_land_km2_real': round(outerLowLand * A / 1e6, 3)})
