# -*- coding: utf-8 -*-
"""會變化的天空：各種雲型的分布圖（一張 4096×4096、16 位元、可無縫重複）。給 ue/Shaders/AzrSkyKit.ush 用。
  用法：python make_sky_kit.py <輸出資料夾>
  R＝連片的層積雲（大片、有走向、破洞邊緣扯碎）　G＝高積雲（一小團一小團、排成波紋）　B＝卷雲（長短疏密不一的絲）　A＝散布積雲的圓頂高度
  R、G 都攤平成 0～1 均勻分布：遮多少天空＝直接用「大於 1－雲量」決定，雲量可以連續變化。數值全部【提案】"""
import sys, time, numpy as np, numba as nb
from scipy import ndimage as nd
from PIL import Image
N = 4096
OUT = sys.argv[1] if len(sys.argv) > 1 else 'D:/Azure_Unreal/ue_import/skykit'

@nb.njit(inline='always')
def h2(i, j, s):
    n = (i * 374761393 + j * 668265263 + s * 1274126177) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff; n ^= n >> 16
    m = ((n + 0x9e3779b9) * 2246822519) & 0xffffffff; m ^= m >> 15
    return n / 4294967296.0, m / 4294967296.0

@nb.njit(inline='always')
def grad(u, v, px, py, s):            # 週期性梯度雜訊，約 −0.7～0.7
    x = u * px; y = v * py; i = int(np.floor(x)); j = int(np.floor(y)); fx = x - i; fy = y - j; r = 0.0
    wx = fx * fx * fx * (fx * (fx * 6 - 15) + 10); wy = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
    for a in range(2):
        for b in range(2):
            t = h2((i + a) % px, (j + b) % py, s)[0] * 6.2831853
            r += (wx if a else 1 - wx) * (wy if b else 1 - wy) * (np.cos(t) * (fx - a) + np.sin(t) * (fy - b))
    return r

@nb.njit(inline='always')
def fbm(u, v, px, py, s, o, g=0.5):
    r = 0.0; a = 1.0
    for k in range(o): r += a * grad(u, v, px << k, py << k, s + k * 7); a *= g
    return r

@nb.njit(inline='always')
def worley(u, v, px, py, s):          # 最近的一團有多近（1＝中心）
    x = u * px; y = v * py; i = int(np.floor(x)); j = int(np.floor(y)); d = 9.0
    for a in range(-1, 2):
        for b in range(-1, 2):
            p, q = h2((i + a) % px, (j + b) % py, s); e = (i + a + p - x) ** 2 + (j + b + q - y) ** 2
            if e < d: d = e
    return 1.0 - min(1.0, np.sqrt(d))

@nb.njit(parallel=True, fastmath=True)
def layers():
    R = np.zeros((N, N), np.float32); G = np.zeros((N, N), np.float32); M = np.zeros((N, N), np.float32)
    for y in nb.prange(N):
        v = y / N
        for x in range(N):
            u = x / N
            # 扭曲：大的把雲片拉彎，小的把邊緣扯碎
            a = fbm(u, v, 4, 7, 11, 3); b = fbm(u, v, 4, 7, 23, 3)
            c = fbm(u, v, 22, 40, 31, 3); d = fbm(u, v, 22, 40, 43, 3)
            U = u + 0.030 * a + 0.0050 * c; V = v + 0.022 * b + 0.0042 * d
            big = fbm(U, V, 3, 8, 3, 3, 0.55)
            mid = fbm(U, V, 15, 34, 5, 2)
            cell = worley(U, V, 60, 100, 7) - 0.45
            c2 = worley(U + 0.002 * d, V, 150, 220, 9) - 0.45
            tiny = fbm(U, V, 200, 300, 13, 3, 0.6)
            R[y, x] = big + 0.42 * mid + 0.20 * cell + 0.10 * c2 + 0.12 * tiny
            # 高積雲：斜斜的波紋一條條，切成一小團一小團；整片有大有小的缺口
            wv = np.sin(6.2831853 * (46 * v + 9 * u) + 5.0 * a + 1.5 * c)
            e = worley(U, V, 110, 170, 17)
            G[y, x] = 1.5 * fbm(U, V, 4, 7, 19, 3) + 0.22 * wv + 0.75 * (e - 0.45) + 0.2 * tiny + 0.35 * mid
            M[y, x] = fbm(u + 0.05 * a, v + 0.04 * b, 3, 6, 29, 4, 0.55)
    return R, G, M

@nb.njit(parallel=True, fastmath=True)
def cirrus(M):
    # 沿著風的流線把疏疏落落的細點拖成絲：一撮一撮，有的濃有的幾乎沒有；底下墊一層薄紗，絲才不會像毛刷
    S = np.zeros((N, N, 3), np.float32)
    for y in nb.prange(N):
        for x in range(N):
            u = x / N; v = y / N; bun = max(0.0, fbm(u, v, 14, 34, 71, 3) + 0.10)      # 成撮的地方
            S[y, x, 0] = max(0.0, fbm(u, v, 18, 60, 53, 3, 0.6) + 0.05)
            S[y, x, 1] = bun * max(0.0, fbm(u, v, 60, 210, 57, 3, 0.6) - 0.10) * 4.0
            S[y, x, 2] = bun * bun * max(0.0, fbm(u, v, 180, 620, 51, 2) - 0.25) * 14.0
    C = np.zeros((N, N), np.float32)
    for y in nb.prange(N):
        for x in range(N):
            L = 120 + int(620 * min(1.0, max(0.0, 0.40 + 1.3 * fbm(x / N, y / N, 7, 13, 61, 2)))); px = float(x); py = float(y); r0 = r1 = r2 = 0.0; w = 0.0
            st = L / 110.0
            for k in range(110):
                t = k / 110.0; g = (1.0 - t) ** 1.5; i = int(py) % N; j = int(px) % N
                r0 += S[i, j, 0] * g; r1 += S[i, j, 1] * g; r2 += S[i, j, 2] * g; w += g
                an = 0.9 * M[i, j] + 0.7 * t * t      # 尾端被風帶彎
                px -= st * np.cos(an); py -= st * np.sin(an)
            C[y, x] = (1.0 * r0 + 0.8 * r1 + 0.30 * r2) / w
    return C

def flat(a):                         # 攤平成均勻分布
    q = np.quantile(a[::8, ::8], np.linspace(0, 1, 2049)); return np.interp(a, q, np.linspace(0, 1, 2049)).astype(np.float32)

@nb.njit(parallel=True, fastmath=True)
def domes(P):
    H = np.zeros((N, N), np.float32)
    for y in nb.prange(N):
        for i in range(P.shape[0]):
            dy = (y - P[i, 1] + N * 1.5) % N - N * 0.5; r = P[i, 2]
            if abs(dy) > r: continue
            for k in range(int(P[i, 0] - r), int(P[i, 0] + r) + 1):
                d = 1.0 - ((k - P[i, 0]) ** 2 + dy * dy) / (r * r)
                if d > 0:
                    z = P[i, 3] * np.sqrt(d)
                    if z > H[y, k % N]: H[y, k % N] = z
    return H

def cumulus(rng):                    # 成群、大小懸殊：一大群裡幾朵大的帶一堆小的，群與群之間大片留白
    P = []
    for _ in range(46):
        cx, cy = rng.random(2) * N; S = 60 + 420 * rng.random() ** 2.2; n = int(4 + S / 12); ang = rng.normal(0, .35)
        for _ in range(n):
            r = min(95.0, 7 + S * 0.24 * rng.pareto(1.6) * 0.5); d = rng.normal(0, S * 0.5, 2) * [1.5, 0.7]
            x = cx + d[0] * np.cos(ang) - d[1] * np.sin(ang); y = cy + d[0] * np.sin(ang) + d[1] * np.cos(ang)
            for _ in range(int(3 + r / 6)):      # 一朵由幾個圓頂疊成
                e = rng.normal(0, r * 0.42, 2); q = r * rng.uniform(.35, .8); P.append((x + e[0], y + e[1], q, q * rng.uniform(.75, 1.25)))
    return np.array(P, np.float32)

def png16(a, path):                  # 16 位元 RGBA（PIL 不會寫）
    import zlib, struct
    raw = np.zeros((N, N * 8 + 1), np.uint8); raw[:, 1:] = np.round(a * 65535).astype('>u2').view(np.uint8).reshape(N, -1)
    c = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + c(b'IHDR', struct.pack('>IIBBBBB', N, N, 16, 6, 0, 0, 0)) + c(b'IDAT', zlib.compress(raw.tobytes(), 1)) + c(b'IEND', b''))

if __name__ == '__main__':
    import os; os.makedirs(OUT, exist_ok=True); t = time.time()
    R, G, M = layers(); print('層', round(time.time() - t, 1))
    C = cirrus(nd.gaussian_filter(M, 6, mode='wrap')); m = flat(M); C = np.clip(C / np.quantile(C, .995), 0, 1); q = nd.gaussian_filter(m, 40, mode='wrap'); C = C ** 1.4 * nd.gaussian_filter(np.clip((q - .30) / .6, 0, 1), 60, mode='wrap') ** 1.2 * 1.5; print('卷雲', round(time.time() - t, 1))
    A = domes(cumulus(np.random.default_rng(4))) * 15.6 / 1600.0; print('積雲', round(time.time() - t, 1), A.max(), (A > 0).mean())
    K = np.stack([flat(R), flat(G), np.clip(C, 0, 1), np.clip(A, 0, 1)], -1); np.save(OUT + '/kit.npy', K.astype(np.float16)); png16(K, OUT + '/T_AzrSkyKit.png')
    p = (K[::4, ::4] * 255).astype(np.uint8); Image.fromarray(np.vstack([np.hstack([p[..., 0], p[..., 1]]), np.hstack([p[..., 2], p[..., 3]])])).save(OUT + '/preview.png')
