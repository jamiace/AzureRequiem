# -*- coding: utf-8 -*-
"""把 run_les.py 算的雲塊拼成固定立體雲（87.1 km、無縫）。
每隔約 4 km 放一塊，從所有時刻、所有位移裡挑和現有分布圖疏密最像、又沒在附近用過的；雲多的地方幾塊疊在一起，取較濃的那一塊（不平均，塔形不會糊）；離塊心越遠越乾，雲自己收邊。
分布圖濃的地方空氣加濕（雲變大、雲間在雲底高度留一層薄雲），疏的地方變乾。
用法：python3 assemble.py <資料夾（map.f32 由 bake map 產生）> <雲塊.npz…>。輸出 F.f32（給 bake <資料夾> <輸出> F.f32）、D.u8。數值【提案】"""
import sys, glob
import numpy as np
from numba import njit, prange
from scipy.ndimage import gaussian_filter, maximum_filter, zoom

NX, NZ, L = 2048, 64, 87100.0; DX = L / NX; M = 256; ZB, ZL0, ZS = 1060.0, 640.0, 1.15      # 遊戲雲底、模擬雲底、垂直壓扁
d, files = sys.argv[1], sys.argv[2:]; SHARP = float(__import__('os').environ.get('SHARP', 1.3)); SHELF = float(__import__('os').environ.get('SHELF', .7)); rng = np.random.default_rng(1226)
T = np.fromfile(d + "/map.f32", "f4").reshape(NX, NX, 2)[..., 0]; T = gaussian_filter(T, 1100 / DX, mode="wrap"); T = np.clip(T / np.percentile(T, 97), 0, 1).astype("f4")
E = np.stack([np.load(f)["e"].astype("f4") for f in files]); # 模擬的數值會把 100～300 m 的翻滾磨平：把這一段的起伏加回來（只放大模擬自己算出來的，不加雜訊），只動雲面附近
for i, e in enumerate(E):
    e = e - e.mean((1, 2), keepdims=True); b = gaussian_filter(e, (1.0, 1.6, 1.6), mode=("nearest", "wrap", "wrap")); E[i] += SHARP * np.clip(e - b, -.9, .9) * np.clip((E[i] + 2.5) / 1.5, 0, 1)
E = np.concatenate([E, E[:, :, ::-1]]); K = len(E); print("雲塊", K, flush=True)      # 垂直風向的那一軸可以鏡射
C = np.stack([gaussian_filter(np.clip(e[14:].max(0) + 0.5, 0, 1.2), 5, mode="wrap") for e in E]).astype("f4")      # 每塊哪裡有雲（糊到約 200 m）

# ---- 選哪一塊、位移多少
S8 = 8; c8 = C[:, S8 // 2::S8, S8 // 2::S8]; n8 = M // S8; G = 22; W = 16; t8 = T[S8 // 2::S8, S8 // 2::S8]; N8 = NX // S8
o = np.arange(W) - W // 2; gw = np.exp(-(o[:, None] ** 2 + o[None] ** 2) / (2 * 4.5 ** 2)).astype("f4"); gw /= gw.sum()
sh = np.arange(0, n8, 2); idx = [(k, a, b) for k in range(K) for a in sh for b in sh]
P = np.stack([c8[k][(a + o)[:, None] % n8, (b + o)[None] % n8].ravel() for k, a, b in idx]); P = P / np.percentile(C, 97); used = np.zeros(len(idx)); idx = np.array(idx)
sy, sx, sk, oy, ox = [], [], [], [], []; order = rng.permutation(G * G); gy = (order // G + rng.uniform(.15, .85, G * G)) / G * NX; gx = (order % G + rng.uniform(.15, .85, G * G)) / G * NX
for y, x in zip(gy, gx):
    w = t8[(int(y / S8) + o)[:, None] % N8, (int(x / S8) + o)[None] % N8].ravel(); q = ((P - w) ** 2 * gw.ravel()).sum(1) + 0.06 * used + 0.03 * rng.random(len(P))
    for j in range(len(sk)):      # 11 km 內不准用到同一塊的同一帶
        a, b = abs(sy[j] - y), abs(sx[j] - x); a, b = min(a, NX - a), min(b, NX - b)
        if a * a + b * b < (15000 / DX) ** 2: q[(idx[:, 0] == sk[j]) & (np.abs((idx[:, 1] - oy[j] // S8 + n8 // 2) % n8 - n8 // 2) < 6) & (np.abs((idx[:, 2] - ox[j] // S8 + n8 // 2) % n8 - n8 // 2) < 6)] += 1
    b = int(q.argmin()); used[b] += 1; near = (idx[:, 0] == idx[b, 0]) & (np.abs((idx[:, 1] - idx[b, 1] + n8 // 2) % n8 - n8 // 2) < 5) & (np.abs((idx[:, 2] - idx[b, 2] + n8 // 2) % n8 - n8 // 2) < 5); used[near] += .5
    sy.append(y); sx.append(x); sk.append(idx[b, 0]); oy.append(idx[b, 1] * S8 + S8 // 2); ox.append(idx[b, 2] * S8 + S8 // 2)
s = np.argsort(order); sy, sx = np.array(sy)[s], np.array(sx)[s]; sk, oy, ox = (np.array(a)[s].astype("i8") for a in (sk, oy, ox)); print("選好", len(set(zip(sk, oy, ox))), "種", flush=True)

nz = E.shape[1]; zl = (ZL0 + (700 + (np.arange(NZ) + .5) * 32 - ZB) * ZS) / 40 - .5; zg = 700 + (np.arange(NZ) + .5) * 32
# 加濕：雲底高度最多（薄層），往上快速變少；疏的地方整柱變乾
prof = np.interp(zg, [700, 960, 1040, 1180, 1330, 1700, 2748], [0, 0.0, 1.0, 1.0, .25, 0, 0]).astype("f4"); dry = np.interp(zg, [700, 1000, 2748], [1.0, .8, .8]).astype("f4"); cap = (np.clip((zg - 2600) / 148, 0, 1) ** 2 * 6 + SHELF * np.clip((zg - 1300) / 160, 0, 1) + np.clip((1010 - zg) / 60, 0, 6)).astype("f4")


@njit(parallel=True, fastmath=True)
def put(E, C, T, sy, sx, sk, oy, ox, zl, prof, dry, cap, A, B):
    F = np.empty((NZ, NX, NX), np.float32); Q = np.empty((NZ, NX, NX), np.float32); G1 = sy.size; g = int(np.sqrt(G1)); cell = NX / g; top = E.shape[1] - 2
    for y in prange(NX):
        ex = np.empty(NZ)
        for x in range(NX):
            t = T[y, x]; cy, cx = int(y / cell), int(x / cell); ex[:] = -20; r = 18 + 95 * t      # 雲越多的地方，伸得到的雲塊越多（最多約五塊疊在一起）
            for j in range(-2, 3):
                for i in range(-2, 3):
                    m = ((cy + j) % g) * g + (cx + i) % g; dy = (y - sy[m] + NX / 2) % NX - NX / 2; dx = (x - sx[m] + NX / 2) % NX - NX / 2; p = 7 * (np.sqrt(dy * dy + dx * dx) - r) / 45
                    if p > 9: continue
                    p = max(p, 0.0); a, b = int(np.floor(dy + oy[m])) % M, int(np.floor(dx + ox[m])) % M      # 對到整格，不內插，細節不會糊掉
                    for z in range(NZ):
                        h = min(max(zl[z], 0.0), top); k = int(h); f = h - k; v = E[sk[m], k, a, b] * (1 - f) + E[sk[m], k + 1, a, b] * f - p
                        if v > ex[z]: ex[z] = v
            for z in range(NZ): Q[z, y, x] = ex[z]; F[z, y, x] = ex[z] + A * prof[z] * t - B * dry[z] * max(0.0, .30 - t) / .30 - cap[z]
    return F, Q


F, Q = put(E, C, T, sy.astype("f8"), sx.astype("f8"), sk, oy, ox, zl, prof, dry, cap, A=float(__import__('os').environ.get('A', 1.2)), B=1.6)
for z in range(4, NZ, 6): print(int(zg[z]), "雲量 %.3f" % (F[z] > 0).mean())
c = (F > 0).any(0); print("從上看雲量 %.3f；分布圖濃處 %.3f、疏處 %.3f" % (c.mean(), c[T > .6].mean(), c[T < .15].mean()), flush=True)
# 多濃：只看模擬原本凝出來的雲水（塔濃），加濕才出現的薄層淡，看得穿
R = Q.reshape(32, 2, 1024, 2, 1024, 2).max((1, 3, 5)); del Q; R = maximum_filter(R, (3, 3, 3), mode=("nearest", "wrap", "wrap")); q = np.clip((R - 0.05) / 0.9, 0, 1); q = 0.05 + 0.95 * q * q * (3 - 2 * q)
(q * 255).astype("u1").tofile(d + "/D.u8"); c = np.minimum((F.clip(0) * 32).sum(0), 900)[::2, ::2]; __import__('PIL.Image').Image.fromarray((c / 900 * 255).astype('u1')).save(d + '/top.png'); np.clip(F * 200, -600, 600).astype("f4").tofile(d + "/F.f32")
