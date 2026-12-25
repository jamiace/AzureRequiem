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
d, files = sys.argv[1], sys.argv[2:]; SHARP = float(__import__('os').environ.get('SHARP', .6)); VEIL = float(__import__('os').environ.get('VEIL', .55)); SHELF = float(__import__('os').environ.get('SHELF', .7)); rng = np.random.default_rng(1226)
T = np.fromfile(d + "/map.f32", "f4").reshape(NX, NX, 2)[..., 0]; T = gaussian_filter(T, 1100 / DX, mode="wrap"); T = (np.clip(T / np.percentile(T, 98), 0, 1) ** 1.35).astype("f4")


def load(f):
    """讀一塊。一層 50 m 的（G、H 大塔）以雲底為準壓矮成 1/1.55，塔頂才放得進 2,748 m，不會被切平"""
    n = np.load(f); e = n["e"].astype("f4"); dz = float(n["dz"]) if "dz" in n.files else 40.0
    if dz == 40: return e
    z = np.clip((640 + (20 + 40 * np.arange(len(e)) - 640) * 1.55) / dz - .5, 0, len(e) - 1.001); k = z.astype(int); w = (z - k)[:, None, None].astype("f4"); return e[k] * (1 - w) + e[k + 1] * w


E = np.stack([load(f) for f in files]); BIG = np.tile([any(c + "_" in f.split("/")[-1] for c in "GH") for f in files], 2); # 模擬的數值會把 100～300 m 的翻滾磨平：把這一段的起伏加回來（只放大模擬自己算出來的，不加雜訊），只動雲面附近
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
    w = t8[(int(y / S8) + o)[:, None] % N8, (int(x / S8) + o)[None] % N8].ravel(); q = ((P - w) ** 2 * gw.ravel()).sum(1) + np.where(BIG[idx[:, 0]], -.12, .12) * (2 * w[len(w) // 2 + W // 2] - 1) + 0.06 * used + 0.03 * rng.random(len(P))
    for j in range(len(sk)):      # 11 km 內不准用到同一塊的同一帶
        a, b = abs(sy[j] - y), abs(sx[j] - x); a, b = min(a, NX - a), min(b, NX - b)
        if a * a + b * b < (15000 / DX) ** 2: q[(idx[:, 0] == sk[j]) & (np.abs((idx[:, 1] - oy[j] // S8 + n8 // 2) % n8 - n8 // 2) < 6) & (np.abs((idx[:, 2] - ox[j] // S8 + n8 // 2) % n8 - n8 // 2) < 6)] += 1
    b = int(q.argmin()); used[b] += 1; near = (idx[:, 0] == idx[b, 0]) & (np.abs((idx[:, 1] - idx[b, 1] + n8 // 2) % n8 - n8 // 2) < 5) & (np.abs((idx[:, 2] - idx[b, 2] + n8 // 2) % n8 - n8 // 2) < 5); used[near] += .5
    sy.append(y); sx.append(x); sk.append(idx[b, 0]); oy.append(idx[b, 1] * S8 + S8 // 2); ox.append(idx[b, 2] * S8 + S8 // 2)
s = np.argsort(order); sy, sx = np.array(sy)[s], np.array(sx)[s]; sk, oy, ox = (np.array(a)[s].astype("i8") for a in (sk, oy, ox)); print("選好", len(set(zip(sk, oy, ox))), "種", flush=True)

nz = E.shape[1]; zl = (ZL0 + (700 + (np.arange(NZ) + .5) * 32 - ZB) * ZS) / 40 - .5; zg = 700 + (np.arange(NZ) + .5) * 32
# 加濕：雲底高度最多（薄層），往上快速變少；疏的地方整柱變乾
prof = np.interp(zg, [700, 1000, 1060, 1130, 1230, 1700, 2748], [0, 0.0, 1.0, 1.0, .15, 0, 0]).astype("f4"); dry = np.interp(zg, [700, 1000, 2748], [1.0, .8, .8]).astype("f4"); cap = (np.clip((zg - 2600) / 148, 0, 1) ** 2 * 6 + SHELF * np.clip((zg - 1300) / 160, 0, 1) + np.clip((1010 - zg) / 60, 0, 6)).astype("f4")

RN = sum(a * (lambda v: v / v.std())(gaussian_filter(rng.normal(size=(NX // 4, NX // 4)), w / DX / 4, mode='wrap')) for a, w in ((.6, 900), (.4, 350), (.25, 170))).astype('f4')      # 雲群邊緣的凹凸
# 雲群中間高、外圍和群間低：同一塊模擬在群心原樣高，外圍壓矮（高度除以 ST）
nz_ = lambda w, k=1, asp=1.7: (lambda v: v / v.std())(gaussian_filter(rng.normal(size=(NX // k, NX // k)).astype("f4"), (w / DX / k, asp * w / DX / k), mode="wrap"))
act = np.clip(.5 + .42 * (.75 * nz_(1500, 4) + .5 * nz_(650, 4)), 0, 1); act = act * np.clip(T[2::4, 2::4] * 1.6, 0, 1); ST = (1.75 - .7 * act * act * (3 - 2 * act)).astype("f4")

@njit(parallel=True, fastmath=True)
def put(E, C, T, RN, ST, sy, sx, sk, oy, ox, zg, prof, dry, cap, A, B):
    F = np.empty((NZ, NX, NX), np.float32); Q = np.empty((NZ, NX, NX), np.float32); G1 = sy.size; g = int(np.sqrt(G1)); cell = NX / g; top = E.shape[1] - 2
    for y in prange(NX):
        ex = np.empty(NZ)
        for x in range(NX):
            t = T[y, x]; st = ST[y >> 2, x >> 2]; cy, cx = int(y / cell), int(x / cell); ex[:] = -20; r = 12 + 95 * t + 30 * RN[y >> 2, x >> 2]      # 雲越多的地方，伸得到的雲塊越多（最多約五塊疊在一起）
            for j in range(-2, 3):
                for i in range(-2, 3):
                    m = ((cy + j) % g) * g + (cx + i) % g; dy = (y - sy[m] + NX / 2) % NX - NX / 2; dx = (x - sx[m] + NX / 2) % NX - NX / 2; p = 7 * (np.sqrt(dy * dy + dx * dx) - r) / 90
                    if p > 9: continue
                    p = max(p, 0.0); a, b = int(np.floor(dy + oy[m])) % M, int(np.floor(dx + ox[m])) % M      # 對到整格，不內插，細節不會糊掉
                    for z in range(NZ):
                        h = min(max((640 + (zg[z] - 1060) * st) / 40 - .5, 0.0), top); k = int(h); f = h - k; v = E[sk[m], k, a, b] * (1 - f) + E[sk[m], k + 1, a, b] * f - p
                        if v > ex[z]: ex[z] = v
            for z in range(NZ): Q[z, y, x] = ex[z]; F[z, y, x] = ex[z] + A * prof[z] * t - B * dry[z] * max(0.0, .30 - t) / .30 - cap[z]
    return F, Q


F, Q = put(E, C, T, RN, ST, sy.astype("f8"), sx.astype("f8"), sk, oy, ox, zg, prof, dry, cap, A=float(__import__('os').environ.get('A', 1.0)), B=1.6)
@njit(parallel=True, fastmath=True)
def solid(F, Q, T, zg, G, H):
    """雲群補成大團（G：每一柱附近雲有多密，1/4 解析度；H：那附近雲頂多高），濃的雲往下長到共同的雲底"""
    for y in prange(NX):
        for x in range(NX):
            fy, fx = max(min((y + .5) / 4 - .5, NX / 4 - 1.001), 0), max(min((x + .5) / 4 - .5, NX / 4 - 1.001), 0); a, b = int(fy), int(fx); fy -= a; fx -= b
            g = (G[a, b] * (1 - fx) + G[a, b + 1] * fx) * (1 - fy) + (G[a + 1, b] * (1 - fx) + G[a + 1, b + 1] * fx) * fy; h = (H[a, b] * (1 - fx) + H[a, b + 1] * fx) * (1 - fy) + (H[a + 1, b] * (1 - fx) + H[a + 1, b + 1] * fx) * fy
            for z in range(NZ - 2, -1, -1):
                if zg[z] < 1020: break
                k = FILL * min(max((g - .18) / .30, 0), 1) * min(max((h - zg[z]) / 220, 0), 1); F[z, y, x] += k; Q[z, y, x] += .1 * k      # 雲群裡面比較濕，只補到附近雲頂的高度
                F[z, y, x] = max(F[z, y, x], min(F[z + 1, y, x], 1.8) - .36); Q[z, y, x] = max(Q[z, y, x], min(Q[z + 1, y, x], 1.8) - .36)


FILL = float(__import__('os').environ.get('FILL', .5))
f4 = F[:, 1::4, 1::4] > 0; m = f4[14:].any(0).astype("f4"); G = gaussian_filter(m, 420 / DX / 4, mode="wrap"); top = np.where(f4.any(0), zg[NZ - 1 - f4[::-1].argmax(0)], 0).astype("f4"); H = gaussian_filter(top * m, 420 / DX / 4, mode="wrap") / np.maximum(G, 1e-3); print("雲群 %.3f" % (G > .33).mean(), flush=True)
solid(F, Q, T, zg, G.astype("f4"), H.astype("f4"))
# 刪掉懸空的塊、磨掉細柱：半解析度先侵蝕一格再長回來，只留得到雲底的
from scipy.ndimage import binary_erosion, binary_dilation, label, generate_binary_structure
b = F.reshape(NZ, 1024, 2, 1024, 2).max((2, 4)) > 0; b6 = generate_binary_structure(3, 1); lay = zg < 1330
core = binary_erosion(b, b6, iterations=2, border_value=1); core = binary_dilation(core, generate_binary_structure(3, 2), iterations=2) & b      # 約 340 m 以下的細柱、彎鉤都磨掉
lab, n = label(core | (b & lay[:, None, None])); vol = np.bincount(lab.ravel(), minlength=n + 1); keep = np.zeros(n + 1, bool); keep[np.unique(lab[lay])] = True; keep &= vol > 260; keep[0] = False      # 沒連到雲底的、太小的孤塊都拿掉
core = binary_dilation(keep[lab], b6); print("雲塊", n, "留下", keep.sum(), flush=True)
for z in range(NZ): F[z][~np.repeat(np.repeat(core[z], 2, 0), 2, 1)] = -3
del b, lab, core, vol
# 雲群之間和外緣的薄絮：很淡（濃度停在最低），順風拉長、疏密不一，透得到海
near = np.clip(gaussian_filter(T, 1400 / DX, mode="wrap") * 2.6, 0, 1); v = .42 * nz_(1700, 4).repeat(4, 0).repeat(4, 1) + .34 * nz_(520, 2).repeat(2, 0).repeat(2, 1) + .32 * nz_(130, 1, 3) + .28 * nz_(55, 1, 2.5); v = .55 * v - 1.05 + VEIL * near
for z in range(NZ):
    k = (zg[z] - 1110) / 42
    if abs(k) < 3: F[z] = np.maximum(F[z], np.minimum(v, .22) - .35 * k * k)
del v
for z in range(4, NZ, 6): print(int(zg[z]), "雲量 %.3f" % (F[z] > 0).mean())
c = (F > 0).any(0); print("從上看雲量 %.3f；分布圖濃處 %.3f、疏處 %.3f" % (c.mean(), c[T > .6].mean(), c[T < .15].mean()), flush=True)
# 多濃：只看模擬原本凝出來的雲水（塔濃），加濕才出現的薄層淡，看得穿
R = Q.reshape(32, 2, 1024, 2, 1024, 2).max((1, 3, 5)); del Q; R = maximum_filter(R, (3, 3, 3), mode=("nearest", "wrap", "wrap")); q = np.clip((R - 0.1) / 1.0, 0, 1); q = 0.03 + 0.97 * q * q * (3 - 2 * q)
(q * 255).astype("u1").tofile(d + "/D.u8"); c = np.minimum((F.clip(0) * 32).sum(0), 900)[::2, ::2]; __import__('PIL.Image').Image.fromarray((c / 900 * 255).astype('u1')).save(d + '/top.png'); np.clip(F * 200, -600, 600).astype("f4").tofile(d + "/F.f32")
