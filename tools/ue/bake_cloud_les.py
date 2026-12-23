"""把算出來的雲（cloud_les.py 的 .npz）烤成 512×512×96 體積圖 T_AzrRealLes_Atlas.png（25.6 km × 25.6 km × 4.8 km、可重複）。
  R 到雲面的距離（−400～800 m → 0～1，正＝裡面）、G 雲水量（厚薄）、B 看得到多少天空、A 1；雲底放在第 500 m
用法：python tools/ue/bake_cloud_les.py <雲.npz> <輸出資料夾>"""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd

N, NZ, D = 512, 96, 50.0
z = np.load(sys.argv[1]); out = sys.argv[2]
ql, h, q, ex, p = (z[k].astype(np.float32) for k in ("ql", "h", "q", "ex", "p"))
T = h * ex[:, None, None] + 2.5e6 / 1004 * ql
es = 611.2 * np.exp(17.67 * (T - 273.15) / (T - 29.65)); S = np.where(ql > 0, ql, q - 0.622 * es / (p[:, None, None] - 0.378 * es)) - 2e-5
if S.shape[1] < N:      # 粗網格先看樣子用
    pad = np.pad(S, ((2, 2), (4, 4), (4, 4)), "wrap"); pq = np.pad(ql, ((2, 2), (4, 4), (4, 4)), "wrap")
    S = nd.zoom(pad, 2, order=1)[4:-4, 8:-8, 8:-8]; ql = nd.zoom(pq, 2, order=1)[4:-4, 8:-8, 8:-8]
S[0:4] = -5e-3; S[-3:] = np.minimum(S[-3:], -1e-3)
# 補洞：對流圈中間的圓洞（從旁邊看像甜甜圈）與太細的縫，同一高度半徑 300 m 以內補起來
rr = 6; yy, xx = np.mgrid[-rr:rr + 1, -rr:rr + 1]; fp = (xx * xx + yy * yy <= rr * rr + 2)[None]
S = np.maximum(S, nd.grey_closing(S, footprint=fp, mode="wrap")); ql = np.maximum(ql, nd.grey_closing(ql, footprint=fp, mode="wrap") * 0.7)
S = nd.gaussian_filter(S, 0.6, mode=("nearest", "wrap", "wrap"))
P = 20; w = ((0, 0), (P, P), (P, P)); o = np.pad(S > 0, w, "wrap")
f = np.where(o, nd.distance_transform_edt(o, sampling=D) - D / 2, -(nd.distance_transform_edt(~o, sampling=D) - D / 2))[:, P:-P, P:-P].astype(np.float32)
g = np.sqrt(((np.roll(S, -1, 1) - np.roll(S, 1, 1)) / (2 * D)) ** 2 + ((np.roll(S, -1, 2) - np.roll(S, 1, 2)) / (2 * D)) ** 2 + np.gradient(S, D, axis=0) ** 2) + 1e-9
near = np.clip(S / g, -90, 90); b = np.clip(1.5 - np.abs(f) / 60, 0, 1)
f = nd.gaussian_filter(f * (1 - b) + near * b, 0.5, mode=("nearest", "wrap", "wrap"))
den = np.clip(ql / 2.2e-3, 0, 1) ** 0.6
den = np.maximum(den, nd.maximum_filter(den, 3) * 0.5); den = nd.gaussian_filter(den, 0.7, mode=("nearest", "wrap", "wrap"))
# 看得到多少天空：往上、往四周斜上看，前面的雲越厚越暗
ao = np.zeros_like(f); d = np.clip(f / 120, 0, 1) * (0.3 + 0.7 * den)
for wgt, dx, dy in ((.36, 0, 0), (.16, 1.3, .3), (.16, -.3, 1.3), (.16, -1.3, -.3), (.16, .3, -1.3)):
    L, od = D / 1000 * np.sqrt(1 + dx * dx + dy * dy), np.zeros((N, N), np.float32)
    for k in range(NZ - 1, -1, -1):
        ao[k] += wgt * np.exp(-1.5 * od); od = od + d[k] * L
        if dx or dy: od = nd.shift(od, (dy, dx), order=1, mode="grid-wrap")
c = f > 0; col = c.any(0); base = c.argmax(0)[col] * D
print("雲量 %.2f 雲底 %s 雲頂 %s" % (col.mean(), np.percentile(base, [5, 25, 50, 75]), np.percentile((NZ - c[::-1].argmax(0))[col] * D, [50, 90, 99])))
r = int(round(np.percentile(base, 25) / D)) - 10; print("往下移", r)
v = np.round(np.stack([np.clip((f + 400) / 1200, 0, 1), np.clip(den, 0, 1), np.clip(ao, 0, 1), np.ones_like(f)], -1) * 255).astype(np.uint8)
v = np.roll(v, -r, 0)
if r > 0: v[-r:] = (0, 0, 255, 255)
if r < 0: v[:-r] = (0, 0, 255, 255)
# 南北（y）朝向：圖的列＝遊戲的 y
img = np.zeros((8 * N, 12 * N, 4), np.uint8)
for k in range(NZ): img[k // 12 * N:(k // 12 + 1) * N, k % 12 * N:(k % 12 + 1) * N] = v[k]
Image.fromarray(img, "RGBA").save(os.path.join(out, "T_AzrRealLes_Atlas.png"), compress_level=2)
