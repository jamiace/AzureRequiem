#!/usr/bin/env python3
"""46.67：大地圖海岸線 vs 遊戲世界的海岸（dump.ts 取樣的 sea.i8，48 m 一格）：地圖海岸線上每一點到遊戲海陸交界的距離。
用法：python check.py DIR d03_hudmap.bin"""
import sys, gzip, struct, numpy as np, scipy.ndimage as nd
D, B = sys.argv[1], sys.argv[2]
HALF, G = 194400.0, 48.0; N = int(round(2 * HALF / G)) + 1
b = gzip.open(B).read(); ver, half, q, nl = struct.unpack('<IffI', b[4:20]); o = 20; L = {}
for _ in range(nl):
    lid, n = struct.unpack('<II', b[o:o + 8]); o += 8; cnt = np.frombuffer(b[o:o + 4 * n], np.uint32); o += 4 * n; ls = []
    for c in cnt: ls.append(np.frombuffer(b[o:o + 4 * int(c)], np.int16).reshape(-1, 2) * q); o += 4 * int(c)
    L[lid] = ls
sea = np.fromfile(D + '/sea.i8', np.int8).reshape(N, N) < 0
edge = sea ^ nd.binary_erosion(sea, border_value=1)
dist = nd.distance_transform_edt(~edge) * G
pts = np.concatenate(L[2])
# 沿線每 100 m 一點（不只頂點）
seg = []
for w in L[2]:
    for a, c in zip(w[:-1], w[1:]):
        n = max(1, int(np.hypot(*(c - a)) / 100)); t = np.linspace(0, 1, n, endpoint=False)[:, None]; seg.append(a + (c - a) * t)
P = np.concatenate(seg)
ij = np.clip(np.round((P + HALF) / G).astype(int), 0, N - 1)
d = dist[ij[:, 1], ij[:, 0]]
body = (np.abs(P[:, 0]) < 64800) & (np.abs(P[:, 1]) < 64800)
for nm, m in (('全部', np.ones(len(P), bool)), ('本體 ±64.8 km', body), ('外圈', ~body)):
    x = d[m]; print(f'{nm}：{len(x)} 點，到遊戲海陸交界 中位數 {np.median(x):.0f} m、95% {np.percentile(x, 95):.0f} m、最大 {x.max():.0f} m')
# 本體開運算把淡水河當成內陸水：那一段地圖海岸線本來就不跟「高度 < 0」的河道走，另外列出 > 500 m 的點在哪
far = P[d > 500]
if len(far): print('> 500 m 的點', len(far), '例：', far[:: max(1, len(far) // 6)].round().tolist())
