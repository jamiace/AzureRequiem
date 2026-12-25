"""把 55 公尺一格的島，離線算成有真立體岩壁的網格（2026-12-24【提案】）。
原本的岩壁像布幕，是因為底下只有光滑的大面；這裡依序做：雨水沖溝 → 岩層台階 → 有稜角的岩塊（沿法線推出去），陡的地方自動切細。
輸出在 D:/azr_store/island_rock（不進 GitHub）：tile_*.bin（位置、法線、三角形）、height.bin（種樹用的高度）、preview.png。
12/25（導演：峭壁修緩、加綠化）：高度先經過 soften_islands.py 削緩；岩塊只留在還很陡的地方和少數新崩塌的疤（Scar，和 AzrIslandReal.ush 的 AzrIsland_Scar 同一條式子），其餘是長得住草木的坡。
用法：python tools/ue/island_rock.py [輸出資料夾] [高度檔]　高度檔預設 islands_soft.bin；給原本的 islands.bin 就是沒削緩的地形"""
import os, sys, time, json
import numpy as np
from numba import njit, prange
from scipy import ndimage as nd

OUT = sys.argv[1] if len(sys.argv) > 1 else "D:/azr_store/island_rock"
SRC = sys.argv[2] if len(sys.argv) > 2 else "D:/azr_store/assets_source/terrain/islands_soft.bin"
N0, B, OFF, Z0 = 606, 16625.0, 0, -100.0            # El Hierro（AzrIslandData.generated.h）
CX, CY = 4000.0, -6000.0                             # 島中心：UE X（北）、Y（東），公尺
K = 4                                                # 底網格：每格切幾份（13.7 m）
TILES = 8
FACET_K = 24.0                                       # 岩塊之間接得多快：越大越銳利【提案】
SLOT = 18.0                                          # 沖溝最多比周圍（約 35 m 內的平均）深幾公尺：只有一格寬的深縫近看是黑色裂口【提案】
UNFOLD = 0.25                                        # 推出去後，每個三角形從上面看的面積至少留原本的幾成【提案】
SKIRT = 40.0                                         # 裙邊深度（m）：25 km 外一個像素約 20 m，要比它深【提案】
t0 = time.time()
def log(*a): print("%6.1fs" % (time.time() - t0), *a, flush=True)
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

@njit(cache=True)
def hsh(i, j, k, s):
    x = np.uint32(i) * np.uint32(1664525) + np.uint32(1013904223); y = np.uint32(j) * np.uint32(1664525) + np.uint32(1013904223); z = np.uint32(k + s * 7919) * np.uint32(1664525) + np.uint32(1013904223)
    x = np.uint32(x + y * z); y = np.uint32(y + z * x); z = np.uint32(z + x * y)
    x ^= x >> np.uint32(16); y ^= y >> np.uint32(16); z ^= z >> np.uint32(16)
    x = np.uint32(x + y * z); y = np.uint32(y + z * x); z = np.uint32(z + x * y)
    return x / 4294967296.0, y / 4294967296.0, z / 4294967296.0

@njit(cache=True)
def vnoise(x, y, z, s):
    i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); u, v, w = x - i, y - j, z - k
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w); r = 0.0
    for a in range(2):
        for b in range(2):
            for c in range(2):
                r += hsh(i + a, j + b, k + c, s)[0] * (u if a else 1 - u) * (v if b else 1 - v) * (w if c else 1 - w)
    return r

@njit(cache=True)
def fbm(x, y, z, s, o):
    r = 0.0; a = 0.5; t = 0.0
    for q in range(o):
        r += a * vnoise(x, y, z, s + q); t += a; a *= 0.5; x = x * 2.03 + 17.1; y = y * 2.01 + 5.3; z = z * 2.02 + 9.7
    return r / t

@njit(cache=True)
def facet(x, y, z, s):
    """碎岩：每一塊有自己的凸出量和傾斜的平面；回傳（平面高度 -1～1、離裂縫多遠）"""
    i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); d1 = 9.0; d2 = 9.0; r = 0.0; t = 0.0
    for a in range(-1, 2):
        for b in range(-1, 2):
            for c in range(-1, 2):
                h = hsh(i + a, j + b, k + c, s); px = i + a + h[0] - x; py = j + b + h[1] - y; pz = k + c + h[2] - z; d = px * px + py * py + pz * pz
                g = hsh(i + a, j + b, k + c, s + 31); w = np.exp(-FACET_K * d); t += w      # 相鄰兩塊在裂縫兩邊慢慢接起來：高低差一步跳過去，網格會折成薄片和尖刺
                r += w * ((g[0] * 2 - 1) * 0.75 - (px * (g[1] - 0.5) + py * (g[2] - 0.5) + pz * (h[0] * 1.6 - 1.1)) * 1.3)
                if d < d1: d2 = d1; d1 = d
                elif d < d2: d2 = d
    r /= t + 1e-30
    return r, np.sqrt(d2) - np.sqrt(d1)

@njit(parallel=True, cache=True)
def noise2(X, Y, sc, s, o):
    R = np.empty((len(X), len(Y)), np.float32)
    for i in prange(len(X)):
        for j in range(len(Y)): R[i, j] = fbm(X[i] / sc, Y[j] / sc, 0.5, s, o)
    return R

@njit(cache=True)
def h01(i, j):
    """AzrIsland_Hash"""
    x = np.uint32(i) * np.uint32(1664525) + np.uint32(1013904223); y = np.uint32(j) * np.uint32(1664525) + np.uint32(1013904223)
    x = np.uint32(x + y * np.uint32(1664525)); y = np.uint32(y + x * np.uint32(1664525)); x = np.uint32(x ^ (x >> np.uint32(16))); y = np.uint32(y ^ (y >> np.uint32(16))); x = np.uint32(x + y * np.uint32(1664525)); x = np.uint32(x ^ (x >> np.uint32(16)))
    return float(x & np.uint32(0xffffff)) / 16777215.0

@njit(cache=True)
def n01(x, y):
    """AzrIsland_Noise"""
    i, j = int(np.floor(x)), int(np.floor(y)); u, v = x - i, y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v)
    return (h01(i, j) * (1 - u) + h01(i + 1, j) * u) * (1 - v) + (h01(i, j + 1) * (1 - u) + h01(i + 1, j + 1) * u) * v

@njit(parallel=True, cache=True)
def scar(X, Y):
    """新崩塌的疤 0～1：AzrIsland_Scar"""
    R = np.empty((len(X), len(Y)), np.float32)
    for i in prange(len(X)):
        for j in range(len(Y)):
            t = min(max((0.62 * n01(X[i] / 830 + 31, Y[j] / 830 + 31) + 0.38 * n01(X[i] / 240 + 7, Y[j] / 240 + 7) - 0.69) / 0.07, 0.0), 1.0); R[i, j] = t * t * (3 - 2 * t)
    return R

@njit(cache=True)
def erode(h, h0, dx, kf, its):
    """水沿最陡的方向往下流、越匯越多，流量大又陡的地方往下切：谷、稜、扶壁"""
    n, m = h.shape; f = h.ravel(); N = n * m; rc = np.empty(N, np.int64); L = np.empty(N, np.float32); A = np.empty(N, np.float64)
    for it in range(its):
        for p in range(N):
            i = p // m; j = p % m; best = 0.0; rc[p] = p; L[p] = dx
            if i == 0 or j == 0 or i == n - 1 or j == m - 1 or f[p] <= 0.5: continue
            for a in range(-1, 2):
                for b in range(-1, 2):
                    if a or b:
                        q = p + a * m + b; l = dx * (1.41421 if a and b else 1.0); s = (f[p] - f[q]) / l * (0.45 + 1.1 * hsh(i * 3 + a, j * 3 + b, 1, 9)[0])      # 每格偏好的方向不同：溝才不會沿著格線走直線
                        if s > best: best = s; rc[p] = q; L[p] = l
        o = np.argsort(f); A[:] = dx * dx
        for u in range(N - 1, -1, -1):
            p = o[u]
            if rc[p] != p: A[rc[p]] += A[p]
        for u in range(N):
            p = o[u]; q = rc[p]
            if q != p:
                c = kf * A[p] ** 0.45 / L[p]; f[p] = (f[p] + c * f[q]) / (1 + c)
    return f.reshape(n, m)

@njit(cache=True)
def bil(F, u, v):
    n, m = F.shape; u = min(max(u, 0.0), n - 1.001); v = min(max(v, 0.0), m - 1.001); i = int(u); j = int(v); a = u - i; b = v - j
    return (F[i, j] * (1 - a) + F[i + 1, j] * a) * (1 - b) + (F[i, j + 1] * (1 - a) + F[i + 1, j + 1] * a) * b

@njit(parallel=True, cache=True)
def place(P, H, NX, NY, NZ, W, x0, y0, dx, O, V):
    """格點 (x, y) → 地表位置，再沿法線推出岩塊。W＝岩壁程度；V＝(推的方向, 推多遠)"""
    for q in prange(len(P)):
        x, y = P[q, 0], P[q, 1]; u, v = (x - x0) / dx, (y - y0) / dx
        h = bil(H, u, v); w = bil(W, u, v); a, b, c = bil(NX, u, v), bil(NY, u, v), bil(NZ, u, v); l = np.sqrt(a * a + b * b + c * c) + 1e-6; a /= l; b /= l; c /= l; d = 0.0; sh = 0.0
        if w > 0.01:
            wx = 26 * (fbm(x / 90, y / 90, h / 90, 3, 2) - 0.5); wy = 26 * (fbm(x / 90, y / 90, h / 90, 5, 2) - 0.5); wz = 16 * (fbm(x / 90, y / 90, h / 90, 7, 2) - 0.5); X, Y, Z = x + wx, y + wy, h + wz
            br = fbm(x / 420, y / 420, h / 300, 11, 3); br = min(max((br - 0.36) / 0.22, 0.0), 1.0)      # 有的地方碎、有的地方是整片岩面
            f1, e1 = facet(X / 74, Y / 74, Z / 120, 1); f2, e2 = facet(X / 31, Y / 31, Z / 46, 2); f3, e3 = facet(X / 13, Y / 13, Z / 15, 4)
            d = 13.0 * f1 - 7.0 * np.exp(-e1 * 14) + (0.35 + 0.65 * br) * (5.2 * f2 - 3.0 * np.exp(-e2 * 12)) + (0.25 + 0.75 * br) * 2.0 * f3 + 5.0
            # 岩層：硬的凸、軟的縮，厚薄不一
            hb = h + 0.05 * x - 0.03 * y + 18 * (fbm(x / 600, y / 600, 0.3, 21, 2) - 0.5); s1 = vnoise(hb / 27, 0.5, 0.5, 23); s2 = vnoise(hb / 9.5, 0.5, 0.5, 25)
            d += 7.0 * (min(max((s1 - 0.42) / 0.12, 0.0), 1.0) - 0.5) + 2.4 * (min(max((s2 - 0.45) / 0.1, 0.0), 1.0) - 0.5)
            sh = min(max((h - 1.0) / 14.0, 0.18), 1.0); d *= w * sh
        V[q, 0] = a; V[q, 1] = b; V[q, 2] = c * 0.6; V[q, 3] = d
        O[q, 0] = x + a * d; O[q, 1] = y + b * d; O[q, 2] = h + c * d * 0.6

@njit(cache=True)
def unfold(P, O, V, tri, its):
    """岩塊推出去後，從正上方看三角形不可以翻面或擠成薄片（那就是裂口、尖刺、兩層殼）：有問題的地方把推的距離往鄰居平均、再收一點，直到沒有"""
    n = len(P); D = V[:, 3].copy(); S = np.zeros(n); C = np.zeros(n); bad = np.zeros(n, np.uint8); hist = []
    for it in range(its):
        bad[:] = 0; S[:] = 0; C[:] = 0; cnt = 0
        for q in range(len(tri)):
            a, b, c = tri[q, 0], tri[q, 1], tri[q, 2]
            for u, v in ((a, b), (b, c), (c, a)): S[u] += D[v]; S[v] += D[u]; C[u] += 1; C[v] += 1
            A0 = (P[b, 0] - P[a, 0]) * (P[c, 1] - P[a, 1]) - (P[b, 1] - P[a, 1]) * (P[c, 0] - P[a, 0]); A1 = (O[b, 0] - O[a, 0]) * (O[c, 1] - O[a, 1]) - (O[b, 1] - O[a, 1]) * (O[c, 0] - O[a, 0])
            if A1 * (1.0 if A0 > 0 else -1.0) < UNFOLD * abs(A0): bad[a] = 1; bad[b] = 1; bad[c] = 1; cnt += 1
        hist.append(cnt)
        if cnt == 0: break
        for q in range(n):
            if bad[q]:
                D[q] = (0.97 if it < 25 else 0.80) * (0.4 * D[q] + 0.6 * S[q] / C[q])
                for k in range(2): O[q, k] = P[q, k] + V[q, k] * D[q]
                O[q, 2] += V[q, 2] * (D[q] - V[q, 3]); V[q, 3] = D[q]
    return hist

def grads(H, dx): gx, gy = np.gradient(H, dx); l = 1 / np.sqrt(gx * gx + gy * gy + 1); return (-gx * l).astype(np.float32), (-gy * l).astype(np.float32), l.astype(np.float32)

raw = np.fromfile(SRC, "<u2", N0 * N0, offset=OFF * 2).reshape(N0, N0) * 0.1 + Z0
raw = raw[::-1]                                      # 第 0 軸改成 UE X（北）由小到大；第 1 軸＝UE Y（東）
n = (N0 - 1) * K + 1; dx = 2 * B / (n - 1)
H = nd.zoom(raw, n / N0, order=3, mode="nearest", grid_mode=False).astype(np.float64); assert H.shape == (n, n)
bl = nd.zoom(raw, n / N0, order=1, mode="nearest", grid_mode=False); H = np.where(bl > 0, np.maximum(H, np.minimum(bl, 0.5)), np.minimum(H, 0.0))      # 海岸線照雙線性內插，和岸邊距離場一致；三次內插在陡岸會凹到海面下
X = CX - B + np.arange(n) * dx; Y = CY - B + np.arange(n) * dx
t = np.clip(H / 8, 0, 1); H = np.where(H < 0, np.maximum(-120, 1.5 + H * 1.6), H + 1.5 + 12.5 * t * t * (3 - 2 * t)); Hb = H.copy()
log("底", H.shape, "一格 %.1f m" % dx, "最高 %.0f" % H.max())
nz = grads(nd.gaussian_filter(H, 2.0), dx)[2]; steep = ss(0.90, 0.72, nz); land = ss(3.0, 40.0, H)
# 1 沖溝：先加一點起伏，水才會找到路
H += (noise2(X, Y, 520.0, 41, 5) - 0.5) * 110 * land * (0.10 + 0.90 * steep) + (noise2(X, Y, 210.0, 43, 4) - 0.5) * 60 * land * steep + (noise2(X, Y, 95.0, 47, 3) - 0.5) * 16 * land * steep
E1 = erode(H.copy(), Hb, dx, 0.016, 24); log("沖溝", np.percentile(H - E1, [50, 90, 99]).round(1))
D1 = nd.gaussian_filter(np.clip(E1 - Hb, -110, 40), 0.8); D1 = np.maximum(D1, nd.gaussian_filter(D1, 2.5) - SLOT); H = Hb + D1 * land * (0.05 + 0.95 * ss(0.965, 0.80, nz)); SC = scar(X, Y)
# 2 台階：硬岩直、軟岩緩
n1 = noise2(X, Y, 900.0, 61, 3); hb = H + 0.05 * X[:, None] - 0.03 * Y[None, :] + 60 * (n1 - 0.5); T = 62.0
f = hb / T - np.floor(hb / T); g = ss(0.38, 0.80, f); k = (0.08 + 0.54 * SC) * steep * ss(0.36, 0.56, noise2(X, Y, 1500.0, 67, 3)) * ss(6.0, 50.0, H); H = H + (g - f) * T * k
NX, NY, NZ = grads(nd.gaussian_filter(H, 0.7), dx); W = nd.gaussian_filter(np.maximum(ss(0.70, 0.56, NZ), SC * ss(0.92, 0.80, NZ)), 0.8).astype(np.float32); NX, NY, NZ = grads(nd.gaussian_filter(H, 1.6), dx); H = H.astype(np.float32)
log("台階；岩壁占陸地 %.0f%%" % (100 * (W > 0.3)[H > 2].mean()))
# 3 網格：海底只留淺的；陡的地方把長邊對切，切到約 6 m
keep = H > -45; q = keep[:-1, :-1] | keep[1:, :-1] | keep[:-1, 1:] | keep[1:, 1:]; I, J = np.nonzero(q); a = I * n + J; b, c, d = a + n, a + 1, a + n + 1
alt = ((I + J) & 1)[:, None] > 0; tri = np.concatenate([np.where(alt, np.stack([a, b, c], 1), np.stack([a, b, d], 1)), np.where(alt, np.stack([b, d, c], 1), np.stack([a, d, c], 1))]).astype(np.int64)
u, tri = np.unique(tri, return_inverse=True); tri = tri.reshape(-1, 3); P = np.stack([X[u // n], Y[u % n]], 1).astype(np.float64); O = np.empty((len(P), 3)); V = np.empty((len(P), 4)); place(P, H, NX, NY, NZ, W, X[0], Y[0], dx, O, V)
log("底網格", len(P), len(tri))
for it, lim in enumerate((13.0, 9.5, 8.0)):
    e = np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), 1); key = e[:, 0] * len(P) + e[:, 1]; uk, inv = np.unique(key, return_inverse=True); ea, eb = uk // len(P), uk % len(P)
    pm = (P[ea] + P[eb]) / 2; wm = nd.map_coordinates(W, [(pm[:, 0] - X[0]) / dx, (pm[:, 1] - Y[0]) / dx], order=1); zz = (O[ea, 2] + O[eb, 2]) / 2
    cut = (np.linalg.norm(O[ea] - O[eb], axis=1) > lim) & (wm > 0.12) & (zz > -6); ni = np.full(len(uk), -1); ni[cut] = len(P) + np.arange(cut.sum()); m = ni[inv].reshape(3, -1).T      # 每個三角形三條邊的新點（沒切＝-1）
    Q = np.empty((cut.sum(), 3)); R = np.empty((cut.sum(), 4)); place(pm[cut], H, NX, NY, NZ, W, X[0], Y[0], dx, Q, R); P = np.concatenate([P, pm[cut]]); O = np.concatenate([O, Q]); V = np.concatenate([V, R]); A, B_, C = tri.T; x, y, z = m.T; s = (x >= 0) * 1 + (y >= 0) * 2 + (z >= 0) * 4; out = [tri[s == 0]]
    def add(sel, *T3): out.extend(np.stack([t[sel] for t in T], 1) for T in T3)
    add(s == 7, (A, x, z), (x, B_, y), (z, y, C), (x, y, z)); add(s == 1, (A, x, C), (x, B_, C)); add(s == 2, (B_, y, A), (y, C, A)); add(s == 4, (C, z, B_), (z, A, B_))
    add(s == 3, (B_, y, x), (A, x, y), (A, y, C)); add(s == 6, (C, z, y), (B_, y, z), (B_, z, A)); add(s == 5, (A, x, z), (C, z, x), (C, x, B_)); tri = np.concatenate(out); log("切細", it, len(P), len(tri))
hist = unfold(P, O, V, tri, 120); log("攤平：第一輪 %d 個三角形有問題，%d 輪後剩 %d" % (hist[0], len(hist), hist[-1]))
fn = np.cross(O[tri[:, 1]] - O[tri[:, 0]], O[tri[:, 2]] - O[tri[:, 0]]); Nn = np.stack([np.bincount(tri.ravel(), np.repeat(fn[:, k], 3), len(P)) for k in range(3)], 1); sg = np.sign(Nn[:, 2].sum()); Nn /= np.linalg.norm(Nn, axis=1)[:, None] + 1e-9; Nn *= sg
log("法線方向", sg)
# 4 輸出：單位公分、相對島中心
for old in os.listdir(OUT):
    if old.startswith("tile_") and old.endswith(".bin"): os.remove(OUT + "/" + old)
cen = P[tri].mean(1); ti = np.clip(((cen[:, 0] - X[0]) / (2 * B) * TILES).astype(int), 0, TILES - 1) * TILES + np.clip(((cen[:, 1] - Y[0]) / (2 * B) * TILES).astype(int), 0, TILES - 1); cnt = 0
for k in np.unique(ti):
    T3 = tri[ti == k]; u, r = np.unique(T3, return_inverse=True); v = O[u] - [CX, CY, 0]; nu = Nn[u]; r = r.reshape(-1, 3)
    # 裙邊：每塊的邊往地下折一圈（正反兩面）。Nanite 把各塊分開簡化，遠看接縫會裂開不到一個像素，日落背光時漏出後面的天空變成小亮點
    e = np.concatenate([r[:, [0, 1]], r[:, [1, 2]], r[:, [2, 0]]]); _, i, c = np.unique(np.sort(e, 1) @ [len(u), 1], return_index=True, return_counts=True); e = e[i[c == 1]]; bu, be = np.unique(e, return_inverse=True); be = be.reshape(-1, 2) + len(u)
    dn = -nu[bu] - [0, 0, 1]; dn /= np.linalg.norm(dn, axis=1)[:, None] + 1e-9; v = np.concatenate([v, v[bu] + SKIRT * dn]); nu = np.concatenate([nu, nu[bu]])
    q = np.concatenate([np.stack([e[:, 1], e[:, 0], be[:, 0]], 1), np.stack([e[:, 1], be[:, 0], be[:, 1]], 1)]); r = np.concatenate([r, q, q[:, ::-1]])
    with open(OUT + "/tile_%02d.bin" % k, "wb") as fo: fo.write(np.array([len(v), len(r)], "<i4").tobytes()); fo.write((v * 100).astype("<f4").tobytes()); fo.write(nu.astype("<f4").tobytes()); fo.write(r.astype("<i4").tobytes())
    cnt += 1
with open(OUT + "/height.bin", "wb") as fo: fo.write(np.array([n], "<i4").tobytes()); fo.write(np.array([X[0], Y[0], dx], "<f4").tobytes()); fo.write(H.astype("<f4").tobytes())
log("輸出 %d 塊、%d 頂點、%d 三角形" % (cnt, len(P), len(tri)))
# 預覽：從上往下的陰影圖
from PIL import Image
gx, gy = np.gradient(H, dx); sh = np.clip((0.55 * -gx + 0.55 * -gy + 0.63) / np.sqrt(gx * gx + gy * gy + 1), 0, 1) * 255; sh[H < 1] = 40; Image.fromarray(sh[::-1].astype(np.uint8)).save(OUT + "/preview.png")
