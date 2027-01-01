# -*- coding: utf-8 -*-
"""舊陰雨天的明暗：kit_volume.py look=1 算好的每一格天光、陽光反照率 → 存進現成兩張雲圖的空通道，不多佔顯存。
用法：python3 kit_look.py <濃度.npy（n=1024 nz=32 z0=700 dz=144）> <雲的資料夾> → A.u8（VolV 的 a，pack.py 會收）、G1.u8 的第 3 個通道（VolG1 的 b）
沒有雲的格子抄最近有雲的那一格，雲邊內插才不會變暗。讀的地方：AzrCloudPass.usf 的 AzrP_LitAt。"""
import sys, numpy as np
from scipy import ndimage as nd
KMAX = .64
src, out = sys.argv[1:3]; V = np.load(src).astype("f4"); W = np.load(src.replace(".npy", "_look.npy"), mmap_mode="r"); m = V > .004; assert V.shape == (32, 1024, 1024)
P = 24; pad = lambda x: np.pad(x, ((0, 0), (P, P), (P, P)), "wrap"); near = nd.distance_transform_edt(~pad(m), sampling=(144., 85., 85.), return_distances=False, return_indices=True)
r = []
for c in (0, 1): a = np.where(m, np.asarray(W[c]) / np.maximum(V, 1e-6), 0); r.append(pad(a)[tuple(near)][:, P:-P, P:-P]); print("天光反照"[c * 2:c * 2 + 2], np.percentile(a[m], [1, 5, 50, 95, 99]).round(3), flush=True)
enc = lambda a, k: np.round(np.sqrt(np.clip(a / k, 0, 1)) * 255).astype("u1")
enc(r[0], KMAX).tofile(out + "/A.u8")
g = np.fromfile(out + "/G1.u8", "u1").reshape(32, 512, 512, 4); g[..., 2] = enc(r[1].reshape(32, 512, 2, 512, 2).mean((2, 4)), 1.); g.tofile(out + "/G1.u8"); print("好了")
