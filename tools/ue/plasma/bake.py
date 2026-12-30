# -*- coding: utf-8 -*-
"""暴君座機（Su-57）的電漿要用的兩張立體圖。用法：python3 -I bake.py <su57.bin（make_planes.py 的輸出）> <輸出資料夾>      （要 numpy、scipy、pillow，約半分鐘）
  plasma_map.png：160×64×48，8 欄 × 6 列切片。R＝離機身表面幾公尺 ÷ 2、G＝表面的氣體被氣流往後拖開後還有多濃。機體座標 x 前、y 右、z 上，左右對稱只存右半；範圍要和 ue/Shaders/AzrPlasma.ush 開頭一樣
  plasma_noise.png：32³ 可重複的雜訊，8 欄 × 4 列。R 平滑、G 較細。另外存 .rg8、tri.bin 給 preview.cpp"""
import struct, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter1d as blur
from scipy.spatial import cKDTree

B = open(sys.argv[1], "rb").read(); OUT = sys.argv[2]; pos = 4; LO, HI, N, TAIL = np.array([-11.6, 0, -2.6]), np.array([10.2, 8.4, 3.5]), np.array([160, 64, 48]), 3.2


def take(f, n):
    global pos; v = struct.unpack_from("<%d%s" % (n, f), B, pos); pos += 4 * n; return v


def triangles():      # AZF1：和 AzrF14.cpp ReadBin 同一個讀法。Su-57 的零件都沒有先轉過，只要加上位置
    global pos; assert B[:4] == b"AZF1"; nm, nn = take("i", 2); pos += nm * (128 + 12); at, T = [], []
    for _ in range(nn):
        pos += 64; par = take("i", 1)[0]; p, q = np.array(take("f", 3)), take("f", 4); assert abs(q[3]) > .9999; pos += 4 * 8; nv, nt, ns = take("i", 3); pos += 12 * ns; at.append(p + (at[par] if par >= 0 else 0))
        if nv: v = np.frombuffer(B, "<f4", nv * 12, pos).reshape(-1, 12)[:, :3] + at[-1]; pos += nv * 48; T.append(v[np.frombuffer(B, "<u4", nt * 3, pos).reshape(-1, 3)]); pos += nt * 12
    T = np.concatenate(T); return np.stack([-T[..., 2], T[..., 0], T[..., 1]], -1)


def sheet(vol, cols, name):      # vol：x, y, z, 2
    X, Y, Z = vol.shape[:3]; im = np.zeros((Z // cols * Y, cols * X, 3), "u1")
    for z in range(Z): im[z // cols * Y:(z // cols + 1) * Y, z % cols * X:(z % cols + 1) * X, :2] = vol[:, :, z].transpose(1, 0, 2)
    Image.fromarray(im).save(OUT + "/" + name + ".png"); vol.transpose(2, 1, 0, 3).tofile(OUT + "/" + name + ".rg8")


def noise(n, octaves, seed):
    r = np.random.default_rng(seed); o = np.zeros((n, n, n))
    for f, w in octaves:
        L = r.random((f, f, f)); x = np.arange(n) * f / n; i = x.astype(int); t = x - i; t = t * t * t * (t * (t * 6 - 15) + 10)
        for k in range(3): s = [1, 1, 1]; s[k] = n; a, b = np.take(L, i, k), np.take(L, (i + 1) % f, k); L = a + (b - a) * t.reshape(s)
        o += L * w
    return np.clip(.5 + (o - o.mean()) / o.std() * .2, 0, 1)


T = triangles().astype("f8"); T.astype("<f4").tofile(OUT + "/tri.bin"); print("三角形", len(T), "範圍", T.reshape(-1, 3).min(0).round(2), T.reshape(-1, 3).max(0).round(2))
rng = np.random.default_rng(1); area = np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1) / 2; i = np.repeat(np.arange(len(T)), np.maximum((area / .0009).astype(int), 3)); u = rng.random((len(i), 2)); f = u.sum(1) > 1; u[f] = 1 - u[f]      # 表面每 3 公分撒一點
P = np.concatenate([T[i, 0] + (T[i, 1] - T[i, 0]) * u[:, :1] + (T[i, 2] - T[i, 0]) * u[:, 1:], T.reshape(-1, 3)]); P = np.concatenate([P, P * [1, -1, 1]]); P = P[P[:, 1] > -2.2]
step = (HI - LO) / N; G = np.stack(np.meshgrid(*[LO[k] + (np.arange(N[k]) + .5) * step[k] for k in range(3)], indexing="ij"), -1).reshape(-1, 3)
d = np.minimum(cKDTree(P).query(G, workers=-1, distance_upper_bound=4)[0], 4).reshape(N); e = np.exp(-(d / .22) ** 1.3); a = e.copy(); k = np.exp(-step[0] / TAIL)
for x in range(N[0] - 2, -1, -1): a[x] = np.maximum(e[x], blur(blur(a[x + 1] * k, .32, axis=0, mode="reflect"), .32, axis=1))
sheet(np.uint8(np.stack([np.clip(d / 2, 0, 1), np.clip(a, 0, 1)], -1) * 255 + .5), 8, "plasma_map")
sheet(np.uint8(np.stack([noise(32, [(8, 1)], 3), noise(32, [(8, 1), (16, .45)], 7)], -1) * 255 + .5), 8, "plasma_noise"); print("存好了：", OUT)
