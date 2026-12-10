# 46.07：外圈地形打包 → assets/terrain/lazy/d03_outer.bin（gzip）
#   'AZO1' + int32 n + n × (int32 i, int32 j) + n × 601² int16（遊戲高度 × 2；處理和本體 build_map_d03.py 一樣：陸地 ≥ 1 m、海 ≤ -2 m、內陸低窪地填成陸地）
import numpy as np, gzip, scipy.ndimage as nd
h = np.load('/home/user/geo/outer/h72.npy')
# 去掉高程資料的尖刺（ROG 實拍 46.07 測試版：基隆外海與市區好幾根數百公尺高的針）：比周圍中位數高出 100 m 以上、而且是周圍 2.5 倍的孤立點
for it in range(3):
    m = nd.median_filter(h, size=7); bad = ((h - m) > 100) & (h > 2.5 * np.maximum(m, 20))
    bad = nd.binary_dilation(bad) & (h > m + 30); h = np.where(bad, m, h)
land = h > 0.5
h = np.where(land, np.maximum(h, 1.0), np.minimum(h, -2.0))
lab, _ = nd.label(h < 0.5)
edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
big = np.bincount(lab.ravel()); sea = set(edge.tolist()) | set(np.nonzero(big > 200000)[0].tolist())
pit = (lab > 0) & ~np.isin(lab, list(sea))
print('pits', int(pit.sum()))
h = np.where(pit, np.maximum(h, 1.0), h)
h = np.clip(h, -100, 16000)
L = [tuple(map(int, s.split(','))) for s in open('/home/user/geo/outer/sbs.txt').read().split()]
hdr = bytearray(b'AZO1') + np.array([len(L)], '<i4').tobytes() + np.array(L, '<i4').tobytes()
body = b''.join(np.round(h[j * 600:j * 600 + 601, i * 600:i * 600 + 601] * 2).astype('<i2').tobytes() for i, j in L)
raw = bytes(hdr) + body
open('/home/user/src91/assets/terrain/lazy/d03_outer.bin', 'wb').write(gzip.compress(raw, 9))
print(len(raw), len(gzip.compress(raw, 9)))
