"""把 55 公尺一格的島，離線算成有真立體岩壁的網格（2026-12-24【提案】）。
原本的岩壁像布幕，是因為底下只有光滑的大面；這裡依序做：雨水沖溝 → 有稜角的大岩塊（沿法線推出去），陡的地方自動切細。
輸出在 D:/Azure_Unreal/ue_import/island_rock（不進 GitHub）：tile_*.bin（位置、法線、三角形）、height.bin（種樹用的高度）、preview.png。
12/25（導演：峭壁修緩、加綠化）：高度先經過 soften_islands.py 削緩；岩塊只留在還很陡的地方和少數新崩塌的疤（Scar，和 AzrIslandReal.ush 的 AzrIsland_Scar 同一條式子），其餘是長得住草木的坡。
12/25 晚（導演看到岩面有黑色裂口、兩層殼）：岩塊往旁邊推的時候，窄溝兩側會互相穿過去、三角形翻面。改成：太窄的溝先墊寬；推完逐個三角形檢查，翻面或太陡的地方把推出量收小，直到一個都沒有
（從正上方看每個三角形都沒翻面，地表就不會重疊）；整座島存成一塊，沒有接縫也就不用裙邊；height.bin 直接從成品網格量，樹才貼地。要切塊就設環境變數 AZR_ROCK_TILES=8。
用法：python tools/ue/island_rock.py [輸出資料夾] [高度檔] [哪一座，預設 D01:0]　D01:0～6＝第一關、D02:0～5＝第二關；D01:0（El Hierro）以外的島用同一套做法，只是沒有照導演圈圖調過的那幾處。高度檔預設 islands_soft.bin；給原本的 islands.bin 就是沒削緩的地形"""
import os, re, sys, time, json
import numpy as np
from numba import njit, prange
from scipy import ndimage as nd

OUT = sys.argv[1] if len(sys.argv) > 1 else "D:/Azure_Unreal/ue_import/island_rock"
SRC = sys.argv[2] if len(sys.argv) > 2 else "D:/Azure_Unreal/ue_import/terrain/islands_soft.bin"
MAP, ISLE = (sys.argv[3] if len(sys.argv) > 3 else "D01:0").split(":"); ISLE = int(ISLE); MAIN = MAP == "D01" and ISLE == 0
def island(m, k):
    """格數、半寬、從第幾個數開始、基準高、中心（UE X 北、Y 東，公尺）。D02 的位置在同一個表；D01 的在 AzrTerrain.cpp 的 islandsD01"""
    src = os.path.dirname(os.path.abspath(__file__)) + "/../../ue/Source/AzureRequiem/Sim/"; a = open(src + "AzrIslandData.generated.h", encoding="utf-8").read().split("ISLAND_HM_D02")[1 if m == "D02" else 0]
    n_, b_, off_, z_, x_, zz_ = re.findall(r'\{(\d+), ([\d.]+), (\d+), [\d.]+, (-?[\d.]+), "(?:[^"\\]|\\.)*", (-?[\d.]+), (-?[\d.]+)', a)[k]
    if m == "D01": x_, zz_ = re.findall(r"\{(-?\d+), (-?\d+), \d+, H\[\d\]\.peak", open(src + "AzrTerrain.cpp", encoding="utf-8").read())[k]
    return int(n_), float(b_), int(off_), float(z_), -float(zz_), float(x_)
N0, B, OFF, Z0, CX, CY = island(MAP, ISLE)
K = 4                                                # 底網格：每格切幾份（13.7 m）
TILES = int(os.environ.get("AZR_ROCK_TILES", "1"))      # 1＝整座島一塊（沒有接縫）
SLOT = 11.0                                          # 溝底最多比四周平均低這麼多（m），更深更窄的墊起來【提案】
SLOT_WIDE = 18.0                                     # 沖溝最多比周圍（約 35 m 內的平均）深幾公尺【提案】
MIN_AREA, MIN_NZ = 0.15, 0.20                        # 推完以後：俯視面積至少留 15%、最陡約 78 度【提案】
GULLY = float(os.environ.get("AZR_ROCK_GULLY", "1"))      # 從崖頂到山腳的大溝和尖脊；0＝原樣【提案】
GULLY_SP = (260.0, 1000.0)                            # 兩條大溝隔幾公尺【提案】
ROUGH, LIM, LIM_N = 0.80, (0.760, 0.700), 12        # 陡坡上細溝的起伏剩幾成；坡面多陡開始攤平（法線的 z：約 41～46 度）、攤幾次【提案】
BLUFF = 0.12                                          # 崖面有幾成是真的陡、露岩石的崖（一段一段，和綠坡交錯）；0＝整座都緩【提案】
BLUFF_AT = ((1080.0, -2560.0, 380.0),)                # 一定要有崖的地方（北、東、半徑 m）：近看崖面的機位 cliff1【提案】
BLUFF_NO = ((2700.0, 560.0, 520.0), (2725.0, -2600.0, 450.0))      # 不要崖的地方：岸邊緊貼高山的矮丘，背光時像黑色坑洞；導演圈的那片右上【提案】
SLOPE_MAX = 1.55                                     # 地形本身最陡 57 度（岩塊推出來後會再陡一些）【提案】
BLOCK, BLOCK_K, LIFT = 84.0, float(os.environ.get("AZR_ROCK_BLOCK", "0.66")), float(os.environ.get("AZR_ROCK_LIFT", "9"))      # 岩體：大岩塊平均幾公尺、凸多少；整塊岩體比旁邊的草坡高出幾公尺【提案】
CALM = (((-30000.0, 10000.0, 122.0), 335.0), ((-12268.0, 3289.0, 122.0), 281.0))      # 導演認可的 05、08／09 機位（北、東、高，公尺；朝向）：這些畫面裡看得到的崖面，岩體收小，明暗才不會變【提案】
CALM_K, CALM_NO = float(os.environ.get("AZR_ROCK_CALM", "1" if MAIN else "0")), (2280.0, -2450.0, 1150.0)      # 收多少（0＝不收）；不收的地方（北、東、半徑 m）：導演圈的那片，05 在 32 km 外也看得到【提案】
BULGE = float(os.environ.get("AZR_ROCK_BULGE", "60"))      # 大岩體往上隆起多少公尺【提案】
EDGE_ROCK = float(os.environ.get("AZR_ROCK_EDGE", "8.9"))      # 岩面最後再切細到幾公尺；9.5＝不再切。岩體只占一部分，省下來的三角形用在這裡【提案】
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
def block(x, y, z, s):
    """大岩塊：每塊是一個歪著的多面體，取最凸的那一塊。面是平的、交界是一條折線，沒有高低差，網格不用切細也撐得住稜角。每塊朝向都不同，排不成橫線。回傳約 -0.5～0.5"""
    i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); r = -9.0
    for a in range(-1, 2):
        for b in range(-1, 2):
            for c in range(-1, 2):
                h = hsh(i + a, j + b, k + c, s); g = hsh(i + a, j + b, k + c, s + 31); px = x - i - a - h[0]; py = y - j - b - h[1]; pz = z - k - c - h[2]
                an = 6.2831853 * g[0]; cz = (g[1] * 2 - 1) * 0.35; cz += 0.45 if cz >= 0 else -0.45; sz = np.sqrt(1 - cz * cz); ux = np.cos(an) * sz; uy = np.sin(an) * sz; vx = -np.sin(an); vy = np.cos(an)      # u、v、n 互相垂直；頂面一定歪 27～53 度：水平的頂面切過坡面，就是一條橫線
                m = max(abs(px * ux + py * uy + pz * cz) * 0.8, abs(px * vx + py * vy), abs(-px * vy * cz + py * vx * cz + pz * sz) * 0.9); r = max(r, 0.45 * g[2] - m)
    return r + 0.12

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
def seen(h, x0, y0, D, cx, cy, cz, yaw):
    """從機位看得到哪些格子（視角左右各 41 度）"""
    n, m = h.shape; V = np.zeros((n, m), np.float32)
    for i in prange(n):
        for j in range(m):
            x = x0 + i * D; y = y0 + j * D; L = np.hypot(cx - x, cy - y); u = (cx - x) / L; v = (cy - y) / L
            if h[i, j] < 3 or -(u * np.cos(yaw) + v * np.sin(yaw)) < 0.755: continue
            sl = (cz - h[i, j]) / L; t = 2 * D; ok = 1.0
            while t < L:
                a = (x + u * t - x0) / D; b = (y + v * t - y0) / D
                if a < 0 or b < 0 or a >= n - 1 or b >= m - 1: break
                if h[int(a), int(b)] > h[i, j] + sl * t + 4: ok = 0.0; break
                t += D
            V[i, j] = ok
    return V

@njit(parallel=True, cache=True)
def masses(X, Y):
    """岩體在哪裡：幾條彎曲的岩稜、岩帶，加幾塊大岩體；其餘是草坡。同一條式子在 AzrIslandReal.ush 的 AzrIsland_Mass，要一起改"""
    R = np.empty((len(X), len(Y)), np.float32)
    for i in prange(len(X)):
        for j in range(len(Y)):
            x, y = X[i], Y[j]; wx = n01(x / 150 + 7, y / 150 + 7) - 0.5; wy = n01(x / 150 + 31, y / 150 + 31) - 0.5; fx = n01(x / 47 + 61, y / 47 + 61) - 0.5; fy = n01(x / 47 + 83, y / 47 + 83) - 0.5; qx = x + 120 * wx + 46 * fx; qy = y + 120 * wy + 46 * fy
            ax = 0.80 * qx - 0.60 * qy; ay = 0.60 * qx + 0.80 * qy; bx = 0.45 * qx + 0.89 * qy; by = -0.89 * qx + 0.45 * qy      # 轉個角度：不然邊會沿著南北、東西，變成方塊
            big = n01(ax / 900 + 43, ay / 900 + 43) - 0.55; rib = 0.62 - 2.0 * abs(0.75 * n01(ax / 430 + 17, ay / 430 + 17) + 0.25 * n01(bx / 170 + 71, by / 170 + 71) - 0.5) + 0.35 * big
            blob = 0.62 * n01(bx / 290 + 53, by / 290 + 53) + 0.38 * n01(ax / 105 + 11, ay / 105 + 11) - 0.09 + 0.15 * big; dot = 0.62 * n01(bx / 62 + 97, by / 62 + 97) + 0.38 * n01(ax / 210 + 29, ay / 210 + 29) - 0.26      # 大岩體、零星的小露頭
            dot += 0.38 * max(0.0, 1.0 - np.hypot(x - 2360.0, y + 2255.0) / 230.0)      # 導演圈的那片，深影底部一大片光滑草地：多長幾塊露頭【提案】
            R[i, j] = max(rib, blob, dot)
    return R

@njit(parallel=True, cache=True)
def beds(hb, X, Y):
    """岩階要加高多少（m）。每層的界線各自上下錯，厚 15～80 m；每層有自己的硬度，而且只在崖面的某幾段露出來。界線上是 0，所以上下層接得起來"""
    R = np.empty(hb.shape); T = 46.0
    for i in prange(len(X)):
        for j in range(len(Y)):
            t = hb[i, j] / T; q = int(np.floor(t)); a = q + 0.7 * hsh(q, 3, 5, 81)[0]
            if t < a: q -= 1; b = a; a = q + 0.7 * hsh(q, 3, 5, 81)[0]
            else: b = q + 1 + 0.7 * hsh(q + 1, 3, 5, 81)[0]
            f = (t - a) / (b - a); g = min(max((f - 0.38) / 0.42, 0.0), 1.0); g = g * g * (3 - 2 * g)
            m = min(max((fbm(X[i] / 170, Y[j] / 170, q * 7.3, 83, 2) - 0.50) / 0.14, 0.0), 1.0); R[i, j] = (g - f) * (b - a) * T * m * (0.3 + 0.9 * hsh(q, 9, 2, 85)[1])
    return R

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
def stems(f, dx, M, sp):
    """大溝走哪裡：照水流匯集最多的路，從崖頂一直拉到山腳；兩條之間隔 sp 公尺。回傳溝底的格子（1＝是）"""
    n, m = f.shape; N = n * m; h = f.ravel(); mk = M.ravel(); s = sp.ravel(); rc = np.arange(N); A = np.ones(N); up = np.full(N, -1); C = np.zeros(N, np.uint8); cov = np.zeros(N, np.uint8)
    for i in range(1, n - 1):
        for j in range(1, m - 1):
            p = i * m + j; best = 0.0
            if h[p] <= 0.5: continue
            for a in range(-1, 2):
                for b in range(-1, 2):
                    if a or b:
                        q = p + a * m + b; g = (h[p] - h[q]) / (1.41421 if a and b else 1.0)
                        if g > best: best = g; rc[p] = q
    o = np.argsort(-h)
    for p in o:
        if rc[p] != p: A[rc[p]] += A[p]
    for p in range(N):
        q = rc[p]
        if q != p and (up[q] < 0 or A[p] > A[up[q]]): up[q] = p
    path = np.empty(20000, np.int64)
    for p0 in np.argsort(-A):
        if A[p0] < 6: break
        if mk[p0] < 0.35 or cov[p0]: continue
        k = 0; p = p0
        while p >= 0 and mk[p] > 0.04 and k < 9999 and not C[p]: path[k] = p; k += 1; p = up[p]
        L = k; p = rc[p0]
        while mk[p] > 0.04 and k < 19999 and not C[p] and rc[p] != p: path[k] = p; k += 1; p = rc[p]
        if L * dx < 260.0: continue
        for t in range(k):
            p = path[t]; C[p] = 1; i = p // m; j = p % m; w = int(0.62 * s[p] / dx)
            for a in range(max(i - w, 0), min(i + w + 1, n)):
                for b in range(max(j - w, 0), min(j + w + 1, m)):
                    if (a - i) ** 2 + (b - j) ** 2 <= w * w: cov[a * m + b] = 1
    return C.reshape(n, m)

@njit(cache=True)
def carve(C, D, KS, dx):
    """每一點離溝多近就挖多深：溝底挖 D，往兩側用斜率 KS 收到 0。兩條溝的側壁碰在一起的地方就是尖脊"""
    n, m = C.shape; R = np.zeros((n, m))
    for i in range(n):
        for j in range(m):
            if not C[i, j] or D[i, j] < 1.0: continue
            w = int(D[i, j] / 0.45 / dx) + 1
            for a in range(max(i - w, 0), min(i + w + 1, n)):
                for b in range(max(j - w, 0), min(j + w + 1, m)):
                    v = D[i, j] - KS[a, b] * dx * np.sqrt(float((a - i) ** 2 + (b - j) ** 2))
                    if v > R[a, b]: R[a, b] = v
    return R

@njit(cache=True)
def cone(h, r, sg):
    """每格最多比旁邊高（sg=1）或低（sg=-1）r × 距離：整張圖來回掃，掃到不再變"""
    n, m = h.shape; f = h * sg
    for it in range(12):
        c = 0
        for dr in (1, -1):
            for i in (range(1, n - 1) if dr == 1 else range(n - 2, 0, -1)):
                for j in (range(1, m - 1) if dr == 1 else range(m - 2, 0, -1)):
                    v = min(f[i - dr, j] + r, f[i, j - dr] + r, f[i - dr, j - dr] + 1.41421 * r, f[i - dr, j + dr] + 1.41421 * r)
                    if v < f[i, j] - 1e-3: f[i, j] = v; c += 1
        if c == 0: break
    return f * sg

@njit(cache=True)
def bil(F, u, v):
    n, m = F.shape; u = min(max(u, 0.0), n - 1.001); v = min(max(v, 0.0), m - 1.001); i = int(u); j = int(v); a = u - i; b = v - j
    return (F[i, j] * (1 - a) + F[i + 1, j] * a) * (1 - b) + (F[i, j + 1] * (1 - a) + F[i + 1, j + 1] * a) * b

@njit(parallel=True, cache=True)
def place(P, H, NX, NY, NZ, W, x0, y0, dx, O, B0):
    """格點 (x, y) → 地表位置，再沿法線推出岩塊。W＝岩壁程度"""
    for q in prange(len(P)):
        x, y = P[q, 0], P[q, 1]; u, v = (x - x0) / dx, (y - y0) / dx
        h = cub(H, u, v); w = bil(W, u, v); a, b, c = bil(NX, u, v), bil(NY, u, v), bil(NZ, u, v); l = np.sqrt(a * a + b * b + c * c) + 1e-6; a /= l; b /= l; c /= l; d = 0.0; sh = 0.0
        if w > 0.01:
            wx = 26 * (fbm(x / 90, y / 90, h / 90, 3, 2) - 0.5); wy = 26 * (fbm(x / 90, y / 90, h / 90, 5, 2) - 0.5); wz = 16 * (fbm(x / 90, y / 90, h / 90, 7, 2) - 0.5); X, Y, Z = x + wx, y + wy, h + wz
            br = fbm(x / 420, y / 420, h / 300, 11, 3); br = min(max((br - 0.40) / 0.16, 0.0), 1.0)      # 有的地方碎、有的地方是整片岩面
            # 對照夏威夷 Na Pali 的照片：一整塊一整塊的岩體從光滑的草坡裡凸出來，邊緣是硬的，裡面有幾塊大的、幾塊小的和凹洞。w 只在岩體裡大於 0（masses）。沒有橫的岩層：遠看會連成梯田（導演圈過的那片）【提案】
            b1 = block(X / BLOCK, Y / BLOCK, Z / (1.35 * BLOCK), 1); b2 = block(X / (0.38 * BLOCK), Y / (0.38 * BLOCK), Z / (0.5 * BLOCK), 2); cave = fbm(X / 85, Y / 85, Z / 70, 23, 2); cave = min(max((cave - 0.56) / 0.10, 0.0), 1.0)
            sh = min(max((h - 1.0) / 14.0, 0.18), 1.0); d = (LIFT * (0.7 + 0.6 * br) + BLOCK_K * BLOCK * (b1 + 0.45 * br * b2) - 18.0 * cave) * w * sh; h += 0.08 * BLOCK * (b1 + 0.4 * br * b2) * w * sh      # 直接上下動的不會折疊：窄溝裡岩塊推不出來的地方，才不會剩一塊光滑的面
        B0[q] = h; O[q, 0] = x + a * d; O[q, 1] = y + b * d; O[q, 2] = h + c * d * 0.6

@njit(cache=True)
def cub(F, u, v):
    """Catmull-Rom：通過每個格點，格點之間是圓滑的，溝底和稜線才不會是一片片大三角形"""
    n, m = F.shape; u = min(max(u, 1.0), n - 2.001); v = min(max(v, 1.0), m - 2.001); i = int(u); j = int(v); a = u - i; b = v - j; r = 0.0
    wa = (0.5 * (-a + 2 * a * a - a * a * a), 0.5 * (2 - 5 * a * a + 3 * a * a * a), 0.5 * (a + 4 * a * a - 3 * a * a * a), 0.5 * (-a * a + a * a * a)); wb = (0.5 * (-b + 2 * b * b - b * b * b), 0.5 * (2 - 5 * b * b + 3 * b * b * b), 0.5 * (b + 4 * b * b - 3 * b * b * b), 0.5 * (-b * b + b * b * b))
    for p in range(4):
        for q in range(4): r += wa[p] * wb[q] * F[i + p - 1, j + q - 1]
    lo = min(F[i, j], F[i + 1, j], F[i, j + 1], F[i + 1, j + 1]); hi = max(F[i, j], F[i + 1, j], F[i, j + 1], F[i + 1, j + 1]); return r if lo > 12.0 else F[i, j] * (1 - a) * (1 - b) + F[i + 1, j] * a * (1 - b) + F[i, j + 1] * (1 - a) * b + F[i + 1, j + 1] * a * b      # 海邊照舊，海岸線不動

@njit(cache=True)
def bad_tris(P, B0, O, s, tri, area, nzmin, bad):
    """推出量乘上 s 之後，哪些三角形從上面看翻面、被壓扁或太陡；回傳（不合格數、真的翻面數）"""
    c = 0; f = 0
    for q in range(len(tri)):
        a, b, d = tri[q]
        ax = P[a, 0] + s[a] * (O[a, 0] - P[a, 0]); ay = P[a, 1] + s[a] * (O[a, 1] - P[a, 1]); az = B0[a] + s[a] * (O[a, 2] - B0[a])
        ux = P[b, 0] + s[b] * (O[b, 0] - P[b, 0]) - ax; uy = P[b, 1] + s[b] * (O[b, 1] - P[b, 1]) - ay; uz = B0[b] + s[b] * (O[b, 2] - B0[b]) - az
        vx = P[d, 0] + s[d] * (O[d, 0] - P[d, 0]) - ax; vy = P[d, 1] + s[d] * (O[d, 1] - P[d, 1]) - ay; vz = B0[d] + s[d] * (O[d, 2] - B0[d]) - az
        nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; k = ux * vy - uy * vx; k0 = (P[b, 0] - P[a, 0]) * (P[d, 1] - P[a, 1]) - (P[b, 1] - P[a, 1]) * (P[d, 0] - P[a, 0]); g = 1.0 if k0 > 0 else -1.0
        if k * g <= 0: f += 1
        if k * g < area * abs(k0) or k * g < nzmin * np.sqrt(nx * nx + ny * ny + k * k):
            c += 1; bad[a] = bad[b] = bad[d] = 1
    return c, f

@njit(cache=True)
def relax(s, bad, tri, step):
    """不合格的點收小；旁邊的點跟著漸變，不會收出一個個尖坑"""
    n = len(s); S = np.zeros(n); C = np.zeros(n)
    for i in range(n):
        if bad[i]: s[i] = s[i] * 0.72 if s[i] > 0.04 else 0.0
    for q in range(len(tri)):
        a, b, d = tri[q]; S[a] += s[b] + s[d]; S[b] += s[a] + s[d]; S[d] += s[a] + s[b]; C[a] += 2; C[b] += 2; C[d] += 2
    for i in range(n): s[i] = min(s[i], S[i] / max(C[i], 1.0) + step)

@njit(cache=True)
def top_z(O, tri, x0, y0, dx, H):
    """成品網格在每個格點正上方的高度"""
    n, m = H.shape
    for q in range(len(tri)):
        a, b, c = tri[q]; ax = (O[a, 0] - x0) / dx; ay = (O[a, 1] - y0) / dx; bx = (O[b, 0] - x0) / dx; by = (O[b, 1] - y0) / dx; cx = (O[c, 0] - x0) / dx; cy = (O[c, 1] - y0) / dx; k = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if k == 0: continue
        for i in range(max(int(np.ceil(min(ax, bx, cx) - 1e-6)), 0), min(int(np.floor(max(ax, bx, cx) + 1e-6)), n - 1) + 1):
            for j in range(max(int(np.ceil(min(ay, by, cy) - 1e-6)), 0), min(int(np.floor(max(ay, by, cy) + 1e-6)), m - 1) + 1):
                w0 = ((bx - i) * (cy - j) - (by - j) * (cx - i)) / k; w1 = ((cx - i) * (ay - j) - (cy - j) * (ax - i)) / k; w2 = 1 - w0 - w1
                if w0 > -1e-6 and w1 > -1e-6 and w2 > -1e-6: H[i, j] = w0 * O[a, 2] + w1 * O[b, 2] + w2 * O[c, 2]

def grads(H, dx): gx, gy = np.gradient(H, dx); l = 1 / np.sqrt(gx * gx + gy * gy + 1); return (-gx * l).astype(np.float32), (-gy * l).astype(np.float32), l.astype(np.float32)

raw = np.fromfile(SRC, "<u2", N0 * N0, offset=OFF * 2).reshape(N0, N0) * 0.1 + Z0
raw = raw[::-1]                                      # 第 0 軸改成 UE X（北）由小到大；第 1 軸＝UE Y（東）
n = (N0 - 1) * K + 1; dx = 2 * B / (n - 1)
H = nd.zoom(raw, n / N0, order=3, mode="nearest", grid_mode=False).astype(np.float64); assert H.shape == (n, n)
bl = nd.zoom(raw, n / N0, order=1, mode="nearest", grid_mode=False); H = np.where(bl > 0, np.maximum(H, np.minimum(bl, 0.5)), np.minimum(H, 0.0))      # 海岸線照雙線性內插，和岸邊距離場一致；三次內插在陡岸會凹到海面下
X = CX - B + np.arange(n) * dx; Y = CY - B + np.arange(n) * dx
t = np.clip(H / 8, 0, 1); H = np.where(H < 0, np.maximum(-120, 1.5 + H * 1.6), H + 1.5 + 12.5 * t * t * (3 - 2 * t)); Hb = H.copy()
log("底", H.shape, "一格 %.1f m" % dx, "最高 %.0f" % H.max())
# 0 大溝和尖脊：真實的濱海峭壁（夏威夷 Na Pali）主角是從上到下的深溝和刀脊，橫的岩層只是細紋。只往下挖；平地、河灘、海岸線、最高點不動【提案】
if GULLY > 0:
    M = nd.gaussian_filter(ss(0.93, 0.80, grads(nd.gaussian_filter(H, 5.0), dx)[2]), 3.0) * ss(25.0, 90.0, H); pk = np.unravel_index(H.argmax(), H.shape); keep_ = ss(300.0, 700.0, np.hypot(X[:, None] - X[pk[0]], Y[None, :] - Y[pk[1]])) * ss(450.0, 950.0, np.hypot(X[:, None] - 1710.0, Y[None, :] + 10480.0)); M = M * keep_      # 最高點；認可基準 09（日落、400 呎）天際線上的那一段崖頂
    sp = GULLY_SP[0] + (GULLY_SP[1] - GULLY_SP[0]) * ss(0.30, 0.70, noise2(X, Y, 700.0, 141, 3)) ** 1.3      # 間距大小不一：多半是小溝，隔幾條才有一條大谷
    F0 = H + ((noise2(X, Y, 620.0, 143, 4) - 0.5) * 150 + (noise2(X, Y, 170.0, 145, 3) - 0.5) * 40) * M; F0 = erode(F0, F0, dx, 0.02, 10); C0 = stems(F0, dx, M, sp)
    KS = 0.44 + 0.24 * ss(0.3, 0.7, noise2(X, Y, 330.0, 147, 3)); D0 = keep_ * np.minimum(np.minimum(GULLY * 0.32 * sp * (0.45 + 1.25 * ss(0.32, 0.68, noise2(X, Y, 400.0, 149, 2))) * ss(0.04, 0.60, M), 165.0), 0.42 * np.maximum(H - 22.0, 0.0))
    MS = M > 0.5 if (M > 0.5).any() else M >= M.max()      # 小島（Malpelo）可能沒有大陡坡
    qb = noise2(X, Y, 620.0, 151, 3); CL = ss(-0.025, 0.030, qb - np.quantile(qb[MS], 1.0 - BLUFF)) * ss(0.25, 0.75, M) if BLUFF > 0 else 0 * M      # 崖段
    if BLUFF > 0 and MAIN:
        for bx, by, br in BLUFF_AT: CL = np.maximum(CL, (1 - ss(0.55 * br, 1.35 * br, np.hypot(X[:, None] - bx, Y[None, :] - by) + 260 * (noise2(X, Y, 210.0, 153, 3) - 0.5))) * ss(0.40, 0.80, M))
    cs = H[::16, ::16]; rw = max(3, int(900.0 / (16 * dx))) | 1; rel = nd.zoom(nd.gaussian_filter(nd.maximum_filter(cs, rw) - np.maximum(nd.minimum_filter(cs, rw), 0.0), 2.0), 16, order=1)[:H.shape[0], :H.shape[1]]; rel = np.pad(rel, ((0, H.shape[0] - rel.shape[0]), (0, H.shape[1] - rel.shape[1])), 'edge'); CL = CL * ss(330.0, 520.0, rel)
    for bx, by, br in BLUFF_NO: CL = CL * ss(0.8 * br, 1.2 * br, np.hypot(X[:, None] - bx, Y[None, :] - by))      # 只長在高差大的崖面；矮丘上會變成坑
    KS = KS * (1 + 0.55 * CL); D0 = D0 * (1 + 0.35 * CL)
    G1 = carve(C0, D0, KS, dx); G0 = (nd.gaussian_filter(G1, 1.4) * (1 - CL) + nd.gaussian_filter(G1, 0.6) * CL) * ss(12.0, 40.0, H); G0 = np.minimum(G0, np.maximum(H - 14.0, 0.0))      # 脊收圓：約 20 m 的平滑
    log("崖段占陡坡 %.0f%%" % (100 * (CL > 0.5)[MS].mean())); log("大溝", int(C0.sum()), "格；挖深 中位 %.0f、九成 %.0f、最深 %.0f m；動到陸地 %.0f%%" % (*np.percentile(G0[MS], [50, 90]), G0.max(), 100 * (G0 > 2)[H > 2].mean()))
def shape(H, Hq, rough, bluff=0.0):
    """沖溝和岩階；rough＝陡坡上的起伏多少（1＝原樣）"""
    nz = grads(nd.gaussian_filter(H, 2.0), dx)[2]; steep = ss(0.90, 0.72, nz); land = ss(3.0, 40.0, H)
    # 1 沖溝：先加一點起伏，水才會找到路
    H += (noise2(X, Y, 520.0, 41, 5) - 0.5) * 110 * land * (0.10 + 0.90 * steep * rough) + (noise2(X, Y, 210.0, 43, 4) - 0.5) * 60 * land * steep * rough + (noise2(X, Y, 95.0, 47, 3) - 0.5) * 16 * land * steep * rough
    E1 = erode(H.copy(), Hq, dx, 0.016, 24); log("沖溝", np.percentile(H - E1, [50, 90, 99]).round(1))
    D1 = nd.gaussian_filter(np.clip(E1 - Hq, -110, 40), 0.8); D1 = np.maximum(D1, nd.gaussian_filter(D1, 2.5) - SLOT_WIDE); H = Hq + D1 * land * (0.05 + 0.95 * ss(0.965, 0.80, nz))
    # 2 岩階：硬岩直、軟岩緩。以前是每 62 m 一階、整片崖同一個高度，看起來像梯田（12/25 r40 實拍）。現在每層厚薄不同、只有少數幾層夠硬，每一階沿著崖面斷成一段一段，各段高低錯開【提案】
    hb = H + 0.05 * X[:, None] - 0.03 * Y[None, :] + 90 * (noise2(X, Y, 900.0, 61, 3) - 0.5) + 70 * (noise2(X, Y, 230.0, 63, 2) - 0.5); H = H + beds(hb, X, Y) * (0.05 + 0.20 * SC + 0.35 * bluff) * steep * np.maximum(ss(0.36, 0.56, noise2(X, Y, 1500.0, 67, 3)), bluff) * ss(6.0, 50.0, H)
    return H
SC = scar(X, Y); H5 = shape(Hb.copy(), Hb, 1.0)
if GULLY > 0:
    # 峭壁修緩：挖完溝再走一次沖溝，陡過約 43 度的地方慢慢攤平。崖腳（約 25 m 以下）、最高點、09 的崖頂都接回沒挖溝的那一版，岸邊才不會差
    HB = Hb - G0; H7 = shape(HB, HB, ROUGH + 0.30 * CL, 0.6 * CL)
    raw7 = H7.copy()
    for _ in range(LIM_N): H7 += (nd.gaussian_filter(H7, 2.8) - H7) * 0.7 * nd.gaussian_filter(ss(LIM[0], LIM[1], grads(nd.gaussian_filter(H7, 2.0), dx)[2]) * (1 - CL), 1.5)
    H7 = H7 + 0.65 * ((raw7 - nd.gaussian_filter(raw7, 2.2)) - (H7 - nd.gaussian_filter(H7, 2.2))) * ss(0.95, 0.80, grads(nd.gaussian_filter(H7, 2.0), dx)[2])      # 攤平時一起糊掉的細溝還回去，坡面才不會像蠟
    H = H5 + (H7 - H5) * ss(25.0, 75.0, np.minimum(H5, nd.minimum_filter(H5, 3) + 20.0)) * ss(0.0, 0.35, keep_)
else: H = H5; CL = 0.0
# 裸岩上再沖一次細溝：溝和稜順著坡往下，和兩旁的斜向岩稜同一個走向；崩塌疤、崖段以前沒有自己的稜，只剩橫的岩階（12/25 導演圈的那片）【提案】
nz_ = grads(nd.gaussian_filter(H, 2.0), dx)[2]; rk_ = ss(0.90, 0.72, nz_) * np.maximum(np.maximum(SC, 0.8 * CL), 0.45 * ss(0.80, 0.62, nz_)) * ss(20.0, 80.0, H)
Q = H + rk_ * ((noise2(X, Y, 120.0, 91, 3) - 0.5) * 46 + (noise2(X, Y, 55.0, 93, 2) - 0.5) * 16); E2 = erode(Q.copy(), Q, dx, 0.030, 10); D2 = nd.gaussian_filter(np.clip(E2 - H, -60, 30), 0.6); D2 -= nd.gaussian_filter(D2, 12.0); H = H + 0.6 * rk_ * D2      # 收小：岩體上等距的細稜會像梳子
# 直立的牆：高度圖上一格就掉下去，岩塊推不出來（推了會折疊），貼圖也只剩直條，遠看是一塊模糊的直面。坡度最多到 SLOPE_MAX，崖頂退一點、崖腳堆一點【提案】
cl_ = ss(25.0, 60.0, H); H = H * (1 - cl_) + cl_ * 0.5 * (cone(H, SLOPE_MAX * dx, 1.0) + cone(H, SLOPE_MAX * dx, -1.0))
sl_ = ss(3.0, 40.0, H)
for _ in range(3): H = H + sl_ * np.maximum(nd.gaussian_filter(H, 1.6) - SLOT - H, 0.0)      # 只墊高太窄太深的溝，坡面和稜線不動
# 3,500 呎海岸機位右下、沙灘上方：一小塊崩落的凹口，太陽在後面時整塊黑，像缺角。填回削緩後的坡，邊緣 60 m 內漸變【提案】      //cu42
for cx_, cy_, r_ in ((2672.0, 1395.0, 120.0),): w_ = (1 - ss(r_ - 60.0, r_, np.hypot(X[:, None] - cx_, Y[None, :] - cy_))) * ss(18.0, 32.0, H); H = H * (1 - w_) + nd.gaussian_filter(H, 5.0) * w_
# 岩體以外的陡坡是乾淨的草坡：抹掉幾十公尺以下的碎起伏，大溝和大稜留著【提案】
RM = ss(0.47, 0.54, masses(X, Y)); CA = np.zeros_like(H)
for (cx_, cy_, cz_), yw_ in (CALM if CALM_K > 0 else ()): CA[::4, ::4] = np.maximum(CA[::4, ::4], seen(H[::4, ::4].astype(np.float64), X[0], Y[0], 4 * dx, cx_, cy_, cz_, np.deg2rad(yw_)))
CA = nd.gaussian_filter(nd.maximum_filter(nd.zoom(CA[::4, ::4], 4, order=0)[:H.shape[0], :H.shape[1]], 9), 5.0); CA = CALM_K * CA * ss(0.75 * CALM_NO[2], 1.1 * CALM_NO[2], np.hypot(X[:, None] - CALM_NO[0], Y[None, :] - CALM_NO[1]))
nz_ = grads(nd.gaussian_filter(H, 2.0), dx)[2]; H = H + 0.4 * CA * rk_ * D2      # 收小的地方照原來的細溝
cl_ = ss(25.0, 60.0, H) * (1 - nd.gaussian_filter(RM, 2.0)) * ss(0.95, 0.85, nz_) * (1 - CA); H = H + 0.45 * cl_ * (nd.gaussian_filter(H, 4.0) - H)
H = H + cl_ * ((noise2(X, Y, 130.0, 161, 3) - 0.5) * 26 + (noise2(X, Y, 48.0, 163, 2) - 0.5) * 9)      # 草坡有緩緩的鼓起和凹溝，不是一片平板【提案】
# 岩體在地形上真的隆起：離邊越遠越高，寬的變成大岩壁、窄的變成刀脊；高低再乘上大小不一的變化【提案】
nz_ = grads(nd.gaussian_filter(H, 4.0), dx)[2]; sr_ = nd.gaussian_filter(ss(0.88, 0.76, nz_) * ss(45.0, 130.0, H) * (keep_ if GULLY > 0 else 1.0), 6.0)
DI = nd.distance_transform_edt((RM > 0.5) & (sr_ > 0.25)) * dx; UP = np.minimum(0.85 * DI, BULGE * (0.35 + 1.3 * ss(0.30, 0.70, noise2(X, Y, 260.0, 157, 3)))); UP = nd.gaussian_filter(UP, 0.8) * sr_ * (1 - CA); H = H + UP; log("岩體隆起 中位 %.0f、九成 %.0f、最多 %.0f m" % (*np.percentile(UP[UP > 1] if (UP > 1).any() else [0.0], [50, 90]), UP.max()))
H = H + ss(1.0, 6.0, UP) * (0.5 * (cone(H, 2.0 * dx, 1.0) + cone(H, 2.0 * dx, -1.0)) - H)
# 山頂、稜線補回網頁版的高度：上面修緩、攤平的步驟會把貼著海的高山再削掉一截（Lord Howe）。只補整片矮掉的份，溝和岩石的細部照留；最陡約 71 度【提案】
from soften_islands import RIDGE, lost
if ISLE in RIDGE[MAP]:
    w_ = np.clip(nd.zoom(lost(np.maximum(raw, 0.0), nd.gaussian_filter(H, 1.5)[::K, ::K] - 14.0, dx * K), n / N0, order=1, mode="nearest", grid_mode=False), 0, 1)
    for _ in range(2): up_ = w_ * nd.gaussian_filter(np.maximum(nd.gaussian_filter(cone(Hb, 2.9 * dx, 1.0) - H, 2.5), 0.0), 1.0) * ss(14.0, 40.0, H); H = H + up_; log("稜線補高：動到陸地 %.0f%%，最多 %.0f m" % (100 * (up_ > 1)[H > 2].mean(), up_.max()))
NX, NY, NZ = grads(nd.gaussian_filter(H, 0.7), dx); W = nd.gaussian_filter(np.maximum(ss(0.70, 0.56, NZ), np.maximum(SC * ss(0.92, 0.80, NZ), np.maximum(CL * ss(0.84, 0.70, NZ), RM * (1 - CA) * ss(0.80, 0.68, NZ)))), 0.8).astype(np.float32); log("岩體占岩壁 %.0f%%" % (100 * RM[W > 0.3].mean())); W = (W * np.maximum(RM, CA)).astype(np.float32); NX, NY, NZ = grads(nd.gaussian_filter(H, 1.6), dx); H = H.astype(np.float32); BD = ss(5.0, 14.0, nd.gaussian_filter(np.abs(nd.laplace(H)), 0.8)) * (H > 12)      # 彎得急的地方（溝底、稜線）
log("台階；岩壁占陸地 %.0f%%" % (100 * (W > 0.3)[H > 2].mean()))
# 3 網格：海底只留淺的；陡的地方把長邊對切，切到約 9.5 m，裸岩再切到 EDGE_ROCK
keep = H > -45; q = keep[:-1, :-1] | keep[1:, :-1] | keep[:-1, 1:] | keep[1:, 1:]; I, J = np.nonzero(q); a = I * n + J; b, c, d = a + n, a + 1, a + n + 1
alt = ((I + J) & 1)[:, None] > 0; tri = np.concatenate([np.where(alt, np.stack([a, b, c], 1), np.stack([a, b, d], 1)), np.where(alt, np.stack([b, d, c], 1), np.stack([a, d, c], 1))]).astype(np.int64)
u, tri = np.unique(tri, return_inverse=True); tri = tri.reshape(-1, 3); P = np.stack([X[u // n], Y[u % n]], 1).astype(np.float64); O = np.empty((len(P), 3)); B0 = np.empty(len(P)); place(P, H, NX, NY, NZ, W, X[0], Y[0], dx, O, B0)
log("底網格", len(P), len(tri))
for it, lim in enumerate(((13.0, 12.0, 11.2) if GULLY > 0 else (13.0, 9.5, 8.0)) + ((EDGE_ROCK,) if EDGE_ROCK < 9.0 else ())):
    e = np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), 1); key = e[:, 0] * len(P) + e[:, 1]; uk, inv = np.unique(key, return_inverse=True); ea, eb = uk // len(P), uk % len(P)
    pm = (P[ea] + P[eb]) / 2; wm = nd.map_coordinates(W, [(pm[:, 0] - X[0]) / dx, (pm[:, 1] - Y[0]) / dx], order=1); wm = nd.map_coordinates(RM * (1 - CA), [(pm[:, 0] - X[0]) / dx, (pm[:, 1] - Y[0]) / dx], order=1) * wm if it > 2 else wm; zz = (O[ea, 2] + O[eb, 2]) / 2
    cut = (np.linalg.norm(O[ea] - O[eb], axis=1) > lim) & ((wm > (0.45 if it > 2 else 0.20 if GULLY > 0 else 0.12)) | ((it == 0) & (nd.map_coordinates(BD, [(pm[:, 0] - X[0]) / dx, (pm[:, 1] - Y[0]) / dx], order=1) > 0.3))) & (zz > -6); ni = np.full(len(uk), -1); ni[cut] = len(P) + np.arange(cut.sum()); m = ni[inv].reshape(3, -1).T      # 每個三角形三條邊的新點（沒切＝-1）
    Q = np.empty((cut.sum(), 3)); QB = np.empty(len(Q)); place(pm[cut], H, NX, NY, NZ, W, X[0], Y[0], dx, Q, QB); B0 = np.concatenate([B0, QB]); P = np.concatenate([P, pm[cut]]); O = np.concatenate([O, Q]); A, B_, C = tri.T; x, y, z = m.T; s = (x >= 0) * 1 + (y >= 0) * 2 + (z >= 0) * 4; out = [tri[s == 0]]
    def add(sel, *T3): out.extend(np.stack([t[sel] for t in T], 1) for T in T3)
    add(s == 7, (A, x, z), (x, B_, y), (z, y, C), (x, y, z)); add(s == 1, (A, x, C), (x, B_, C)); add(s == 2, (B_, y, A), (y, C, A)); add(s == 4, (C, z, B_), (z, A, B_))
    add(s == 3, (B_, y, x), (A, x, y), (A, y, C)); add(s == 6, (C, z, y), (B_, y, z), (B_, z, A)); add(s == 5, (A, x, z), (C, z, x), (C, x, B_)); tri = np.concatenate(out); log("切細", it, len(P), len(tri))
# 不可翻面、不可重疊
s = np.ones(len(P)); bad = np.zeros(len(P), np.uint8); hist = []
for it in range(160):
    bad[:] = 0; lim = it < 110; c, f = bad_tris(P, B0, O, s, tri, MIN_AREA if lim else 0.05, MIN_NZ if lim else 0.0, bad); hist.append((c, f))      # 底面自己就陡過 78 度的收到 0 也不會過，最後只要求不翻面
    if c == 0: break
    relax(s, bad, tri, 0.25)
log("翻面：推完 %d 個 → %d 個；不合格 %d → %d；收小過的點 %.1f%%，跑 %d 輪" % (hist[0][1], hist[-1][1], hist[0][0], hist[-1][0], 100 * (s < 0.99).mean(), len(hist)))
O[:, :2] = P + s[:, None] * (O[:, :2] - P); O[:, 2] = B0 + s * (O[:, 2] - B0); H = H.copy(); top_z(O, tri, X[0], Y[0], dx, H)
fn = np.cross(O[tri[:, 1]] - O[tri[:, 0]], O[tri[:, 2]] - O[tri[:, 0]]); Nn = np.stack([np.bincount(tri.ravel(), np.repeat(fn[:, k], 3), len(P)) for k in range(3)], 1); sg = np.sign(Nn[:, 2].sum()); Nn /= np.linalg.norm(Nn, axis=1)[:, None] + 1e-9; Nn *= sg
log("法線方向", sg)
# 4 輸出：單位公分、相對島中心
os.makedirs(OUT, exist_ok=True)
for old in os.listdir(OUT):
    if old.startswith("tile_") and old.endswith(".bin"): os.remove(OUT + "/" + old)
cen = P[tri].mean(1); ti = np.clip(((cen[:, 0] - X[0]) / (2 * B) * TILES).astype(int), 0, TILES - 1) * TILES + np.clip(((cen[:, 1] - Y[0]) / (2 * B) * TILES).astype(int), 0, TILES - 1); cnt = 0
for k in np.unique(ti):
    T3 = tri[ti == k]; u, r = np.unique(T3, return_inverse=True); v = O[u] - [CX, CY, 0]; nu = Nn[u]; r = r.reshape(-1, 3)
    # 裙邊：每塊的邊往地下折一圈（正反兩面）。Nanite 把各塊分開簡化，遠看接縫會裂開不到一個像素，日落背光時漏出後面的天空變成小亮點
    if TILES > 1:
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
