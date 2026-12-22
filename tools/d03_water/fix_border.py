#!/usr/bin/env python3
"""47.21（導演 12-20 截圖：第三關 9,125 ft 往南看，基隆外海一條筆直的南北向地圖縫——深色細線＋旁邊一條淺色浪花帶）：
   主地圖海岸距離場 coast_sdf.png（6480²、20 m 一格）最外 2 格（40 m）整圈都是「陸地」（R > 0），連在外海也是。
   後果（三件，都在 x = ±64,760、z = −64,760 的直線上）：
     ① 海面遮罩（seaMask.seaIsLand）把這 40 m 當陸地 → 海面不畫，看到底下的海底（深色細線）；
     ② 岸壁（coast_walls.py：距離場 0 等高線）在基隆、台北港等處和真的岸線連成同一條 → 沿地圖邊立了一整圈岸壁；
     ③ 拍岸浪花（WorldView.surfMaterial）把地圖邊當成岸 → 邊上 50～150 m 白水帶＋400 m 內一道道平行的浪（淺色帶）。
   修法（只改資料，不改程式）：最外 4 格（含四角模糊區）裡，往內第 5 格（列、行各自夾到那一圈）是水的，改成水；R（距離場）、B（離岸距離）在邊緣 2,600 m 內照修正後的
   水陸重算（只會變得更遠，真的岸線附近不變）；G（浪的外露程度）照同一格。之後要重跑 coast_walls.py 重做 d03_coast.bin。
   用法：python -I tools/d03_water/fix_border.py <coast_sdf.png 輸入> <輸出>（輸入輸出可同檔；已修過的再跑一次不會變）"""
import sys, json, numpy as np, scipy.ndimage as nd
from PIL import Image
CG, BORDER, BAND = 20.0, 2, 140          # 20 m 一格；最外 2 格；重算範圍 140 格（2,800 m，B 通道最多存 2,550 m）
src, dst = sys.argv[1], sys.argv[2]
img = np.array(Image.open(src).convert('RGB'))
R = img[..., 0].astype(np.float32) - 128; G = img[..., 1].copy(); B = img[..., 2].astype(np.float32) * 10
N = R.shape[0]
water0 = R < 0
water = water0.copy()
# 最外 BORDER+2 格（含四個角的模糊區）：照往內第 BORDER+2 格（列、行各自夾到那一圈）——那格是水就改成水（G 也照它）
K = BORDER + 2
ii = np.arange(N); de = np.minimum.outer(np.minimum(ii, N - 1 - ii), np.minimum(ii, N - 1 - ii))      # 離地圖邊幾格
rim = de < K
ri = np.clip(ii, K, N - 1 - K)
ref_w = water0[np.ix_(ri, ri)]; ref_g = G[np.ix_(ri, ri)]
water = water0 | (rim & ref_w)
G = np.where(rim & ref_w, ref_g, G)
flipped = water & ~water0
band = de < BAND
dw = nd.distance_transform_edt(water) * CG - CG * 0.5      # 水面上：到最近陸地格的距離（和 build_d03_geo.py 同算法）
Rn = R.copy(); Bn = B.copy()
# 只改「原本最近的陸地就是假陸地」的格（離假陸地的距離 ≤ 原本存的距離＋一格）；最近的是真岸線的格一律不動（含向量算的精確距離）
dfl = nd.distance_transform_edt(~flipped) * CG - CG * 0.5 if flipped.any() else np.full(R.shape, 1e9, np.float32)
fakeR = water & band & (R > -127.0) & (dfl <= -R + CG)
fakeB = water & band & (B < 2550.0) & (dfl <= B + CG)
# 新抓到的水格（原本是假陸地）一定要重算
fakeR |= flipped; fakeB |= flipped
Rn[fakeR] = np.minimum(np.where(flipped, 0.0, R), -np.clip(dw, 1.0, 127.0))[fakeR]      # 只會變遠（新水格原本是正值，不比）
Bn[fakeB] = np.maximum(np.where(flipped, 0.0, B), np.clip(dw, 0.0, 2550.0))[fakeB]
out = img.copy()
out[..., 0] = np.clip(np.round(Rn + 128), 0, 255).astype(np.uint8)
out[..., 1] = G
out[..., 2] = np.clip(np.round(Bn / 10.0), 0, 255).astype(np.uint8)
Image.fromarray(out).save(dst, optimize=True)
chg = (out != img).any(-1)
rep = {'flipped_to_water_cells': int(flipped.sum()), 'changed_cells': int(chg.sum()),
       'changed_outside_band': int((chg & ~band).sum()),
       'border_land_cells_left': int(((out[..., 0].astype(int) - 128) > 0)[de < BORDER].sum()), 'border_land_cells_before': int((~water0)[de < BORDER].sum())}
print(json.dumps(rep, ensure_ascii=False))
