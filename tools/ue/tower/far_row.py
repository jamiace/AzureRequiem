# -*- coding: utf-8 -*-
"""海平線那一排遠方積雲：三圈（約 45、80、140 km），畫成一張可以跟著太陽重新打光的長條圖 T_AzrHorizon（8192×512，RGBA8、不壓 sRGB）。
  對照導演 12-25 照片 24、26、35、38：大小懸殊、一邊大團一邊一長串小的、同一圈雲底同高、有歪的小塔和攤開的小砧、扁的暗雲條。
  單朵用 tower_small.py 的六朵（r.npy），每朵自己轉向、拉高、歪斜、揉過，看不出是同一朵；一團一團各自算光再由遠到近疊進長條。
  通道：R＝光從左邊來的受光、G＝光從右邊來的受光、B＝天光（朝上、開闊的地方亮）、A＝厚度（1−e^(−τ/4)；(1−A)^4＝透過率，薄邊才算得出逆光的亮邊）
  三圈在圖裡的列（由上往下＝由高到低）：近 256 列、中 128 列、遠 96 列，中間隔空列；數字和 ue/Shaders/AzrHorizon.ush 同一套，要改一起改。
  python far_row.py <tower_small.py 的輸出資料夾> <輸出資料夾> [種子] [只算方位多少到多少，試排時用]。數值都是【提案】"""
import numpy as np, numba as nb, sys, os, time
from PIL import Image
from scipy import ndimage as nd
NU = 8192
RING = ((45e3, 256, 0, 1), (80e3, 128, 264, 2), (140e3, 96, 400, 2))      # 半徑 m、列數、圖裡的起始列、先放大幾倍再縮
HT, LOW = 512, 600.      # LOW：最下面一列在雲底下幾公尺（著色器 AZR_HZ_LOW）


def noise(n, f, seed):
    g = np.random.default_rng(seed); o = np.zeros((n,) * 3, np.float32); k = np.sqrt(sum(q ** 2 for q in np.meshgrid(*(np.fft.fftfreq(n) * n,) * 3, indexing='ij', sparse=True)))
    o = np.fft.ifftn(np.fft.fftn(g.standard_normal((n,) * 3)) * np.exp(-((np.log(np.maximum(k, .01) / f)) / .55) ** 2)).real.astype(np.float32); return o / o.std()


@nb.njit(fastmath=True, inline='always')
def tri(A, z, y, x, wrap):
    i, j, k = int(np.floor(z)), int(np.floor(y)), int(np.floor(x)); a, b, c = z - i, y - j, x - k; nz, ny, nx = A.shape
    if wrap: i, j, k = i % nz, j % ny, k % nx; i1, j1, k1 = (i + 1) % nz, (j + 1) % ny, (k + 1) % nx
    else:
        if i < 0 or j < 0 or k < 0 or i >= nz - 1 or j >= ny - 1 or k >= nx - 1: return 0.
        i1, j1, k1 = i + 1, j + 1, k + 1
    return ((A[i, j, k] * (1 - c) + A[i, j, k1] * c) * (1 - b) + (A[i, j1, k] * (1 - c) + A[i, j1, k1] * c) * b) * (1 - a) + ((A[i1, j, k] * (1 - c) + A[i1, j, k1] * c) * (1 - b) + (A[i1, j1, k] * (1 - c) + A[i1, j1, k1] * c) * b) * a


@nb.njit(parallel=True, fastmath=True)
def splat(E, S, N1, N2, dx, m, x0, y0):
    """把一朵單雲放進去：m＝x、y、離雲底高、每格幾公尺、拉高、轉角、往 x 歪、往 y 歪、揉的位移、塔頂攤開幾倍"""
    X, Y, Z, w, sz, rot, sx, sy, of, fl = m; cs, sn = np.cos(rot), np.sin(rot); nz, ny, nx = E.shape
    for k in nb.prange(nz):
        z = (k + .5) * dx - LOW; q = (z - Z) / (w * sz)
        if q < -14 or q > 150: continue
        o = 1 + fl * min(1., max(0., (q - 58) / 16.)) ** 2 if q < 80 else 1 + fl * max(0., 1 - (q - 80) / 7.); fr = 1 + 2 * max(fl, 0.)      # 塔頂攤開成小砧，再上去又收回來：冒出一截
        for j in range(ny):
            y = (j + .5) * dx + y0
            if abs(y - Y - sy * max(q, 0.) * w) > 215 * w * fr + 700: continue
            for i in range(nx):
                x = (i + .5) * dx + x0; u, v = x - X - sx * max(q, 0.) * w, (y - Y - sy * max(q, 0.) * w) * 1.4      # 深度壓扁：看不出來，省一半的格子
                if u * u + v * v > (215 * w * fr + 700) ** 2: continue
                a, b, c = (z + of) / 110., y / 110., (x + of) / 110.; t = min(1., w / 14.)
                n0 = tri(N1, a * .5, b * .5, c * .5, True); n1 = tri(N1, a * .5 + 40, b * .5 + 9, c * .5 + 71, True); u += t * 150 * n0; v += t * 150 * n1; r = q + t * 60 * tri(N1, a + 17, b, c + 31, True) / (w * sz) * min(1., max(0., q / 25.))
                p, l = (cs * u + sn * v) / w, (-sn * u + cs * v) / w
                if o > 1: p, l = 62 + (p - 62) / o, l / o      # 第 4 朵的塔在 x＝62 格
                f = tri(S, 16 + r, 256 + l, 256 + p, False) - 26 * (o - 1) * (.6 + n1)
                e = (f - 128.) * .1 * w if f > 30 else -200.
                if e > E[k, j, i]: E[k, j, i] = e


@nb.njit(parallel=True, fastmath=True)
def edge(E, N1, N2, dx, soft):
    """補最細的瘤和碎絮、換成濃淡"""
    nz, ny, nx = E.shape
    for k in nb.prange(nz):
        z = (k + .5) * dx
        for j in range(ny):
            for i in range(nx):
                e = E[k, j, i]
                if e > 400: E[k, j, i] = 1.; continue
                if e > -60:
                    x, y = i * dx, j * dx; n = tri(N2, z / 42., y / 42., x / 42., True); g = tri(N1, z / 200. + 50, y / 200., x / 200., True); s = min(1., max(0., .5 + .4 * g))
                    e = e - 45 * s - (6 + 20 * s * s) * n - 60 * max(0., 1 - z / 700.) * (.5 + .5 * g)      # s：哪裡碎
                E[k, j, i] = min(1., max(0., e / soft))


@nb.njit(parallel=True, fastmath=True)
def shoot(D, Q, O, dx, ext):
    """沿深度方向由近（y 小）到遠疊：L 左、R 右、T 天光"""
    nz, ny, nx = D.shape
    for k in nb.prange(nz):
        L = np.zeros((ny, nx), np.float32); R = np.zeros((ny, nx), np.float32)
        for j in range(ny):
            a = b = 0.
            for i in range(nx): a += D[k, j, i]; L[j, i] = a; b += D[k, j, nx - 1 - i]; R[j, nx - 1 - i] = b
        for i in range(nx):
            t = 0.; w = 0.; s0 = s1 = s2 = 0.
            for j in range(ny):
                d = D[k, j, i]
                if d <= 0: continue
                q = d * ext * dx; tr = np.exp(-t); a = tr * (1 - np.exp(-q)); t += q; w += a; j0, j1, i0, i1 = max(j - 2, 0), min(j + 2, ny - 1), max(i - 2, 0), min(i + 2, nx - 1); k0, k1 = max(k - 2, 0), min(k + 2, nz - 1)
                gx, gy, gz = Q[k, j, i0] - Q[k, j, i1], Q[k, j0, i] - Q[k, j1, i], Q[k0, j, i] - Q[k1, j, i]; g = np.sqrt(gx * gx + gy * gy + gz * gz) + .03; gx, gz = gx / g, gz / g
                f = lambda o: .62 * np.exp(-o * ext * dx * .28) + .38 * np.exp(-o * ext * dx * .022)
                s0 += a * f(L[j, i]) * (.45 + .55 * max(0., .35 - .65 * gx + .12 * gz)); s1 += a * f(R[j, i]) * (.45 + .55 * max(0., .35 + .65 * gx + .12 * gz)); s2 += a * O[k, j, i] * (.70 + .30 * gz)
                if t > 9: break
            if w > 1e-4: s0 /= w; s1 /= w; s2 /= w
            D[k, 0, i] = s0; D[k, 1, i] = s1; D[k, 2, i] = s2; D[k, 3, i] = t


def wide(Q, s, k):
    """寬的模糊：縮小 k 倍再做"""
    a = nd.gaussian_filter(Q[k // 2::k, k // 2::k, k // 2::k], s / k, truncate=2.); m = tuple(np.minimum(np.arange(n) // k, c - 1) for n, c in zip(Q.shape, a.shape)); return a[np.ix_(*m)]


def cluster(g, kind, W, H, wind=0.):
    """一團雲的單朵名單。W 寬、H 頂高（離雲底），公尺；wind＝順風在畫面上往右的分量（風往方位 70 度，和積雲群那組一致）"""
    M = []; tall = lambda s: (115 if s < 2 else 95 if s == 2 else 82 if s == 3 else 60)
    def add(x, y, h, s, sz, lean=0., fl=0.): w = h / (tall(s) * sz); M.append((x, y, g.normal(0, 40), w, sz, g.uniform(0, 6.28), lean + .22 * wind + g.normal(0, .08), g.normal(0, .15), g.uniform(0, 9e3), fl)); M[-1] = (s,) + M[-1]
    if kind == 'big':      # 大團：一邊高、另一邊一階一階矮下去，旁邊連著小的
        side = g.choice([-1, 1]); n = max(3, int(W / 4200)); top = [H, .86 * H, .62 * H]
        for i in range(n):
            t = i / max(n - 1, 1); h = H * (1 - .72 * t ** .8) * g.uniform(.82, 1.05) if i else H; add(side * (.36 - .74 * t) * W, g.normal(0, 1300), h, int(g.choice([0, 1, 3, 2])), g.uniform(1.05, 1.45), side * -.08)
        for i in range(n + 2): add(g.uniform(-.5, .5) * W, g.uniform(-3500, 0), H * g.uniform(.14, .34), int(g.integers(2, 6)), g.uniform(.8, 1.2))
    elif kind == 'row':      # 一長串小的，連著矮的雲底
        x = -.5 * W
        while x < .5 * W:
            h = H * (.22 + .78 * g.random() ** 2.2); s = int(g.choice([3, 2, 0, 4, 5])) if h > .5 * H else int(g.integers(3, 6)); add(x, g.normal(0, 1500), h, s, g.uniform(.9, 1.4) if h > .5 * H else g.uniform(.7, 1.1), g.normal(0, .25)); x += h * g.uniform(.5, 1.7)
            if g.random() < .22: add(x, 0, h * 1.1, 5, .8, (1.1 if wind >= 0 else -1.1) * g.uniform(.6, 1.2))      # 頂部被風扯歪的小鉤（第三批照片 1、3）
    elif kind == 'lean':      # 被風吹歪、上面攤開的小塔
        l = (1 if wind >= 0 else -1) * g.uniform(.12, .3); add(0, 0, H, 3, g.uniform(1.4, 1.7), l, g.uniform(.35, .6)); add(l * H * .3, 200, H * .62, 3, 1.4, l); add(-l * W * .3, 300, H * .42, 2, 1.1); add(l * W * .3, -500, H * .33, 4, 1.); add(l * W * .5, 400, H * .22, 5, .9);
    else:      # 扁的暗雲條，上面冒兩三個小頭
        for i in range(4): x = (i - 1.5) * .24 * W + g.normal(0, .05 * W); add(x, g.normal(0, 700), H * g.uniform(.24, .45), int(g.choice([0, 2, 4])), g.uniform(.28, .5), .5 * wind); M[-1] = M[-1][:3] + (H * g.uniform(.0, .35),) + M[-1][4:]
        for i in range(3): add(g.uniform(-.35, .35) * W, g.normal(0, 500), H * g.uniform(.45, 1.), int(g.integers(3, 6)), g.uniform(.9, 1.4))
    return M


# 每圈的名單：方位（度，0＝北、順時針）、種類、寬 km、頂離雲底 km。近圈手排：西邊（日落）右側一大團、左邊歪塔；中圈一長串有缺口；遠圈幾乎整圈
LAYOUT = [
 [(292, 'big', 26, 6.0), (262, 'lean', 6, 3.9), (252, 'strip', 11, 1.8), (236, 'row', 10, 1.5), (318, 'row', 9, 1.6), (205, 'big', 15, 3.6), (172, 'strip', 9, 1.5), (140, 'row', 14, 2.0), (108, 'big', 21, 5.0), (84, 'lean', 6, 3.4), (66, 'row', 10, 1.7), (30, 'strip', 10, 1.6), (4, 'big', 14, 3.2), (344, 'lean', 5, 2.8)],
 [(228, 'row', 26, 2.6), (246, 'big', 13, 3.3), (258, 'row', 14, 2.2), (274, 'row', 17, 2.9), (286, 'strip', 14, 2.0), (302, 'row', 18, 2.7), (326, 'big', 17, 4.2), (348, 'row', 24, 2.4), (14, 'row', 16, 2.7), (42, 'big', 15, 3.8), (58, 'row', 20, 2.5), (76, 'row', 14, 3.0), (96, 'strip', 16, 2.1), (124, 'row', 30, 2.8), (152, 'big', 14, 3.5), (182, 'row', 28, 2.6), (208, 'lean', 8, 3.8)],
 [(a, k, w, h) for a, k, w, h in ((222, 'row', 40, 2.9), (240, 'row', 44, 3.3), (256, 'big', 24, 4.4), (268, 'row', 38, 3.0), (284, 'row', 46, 3.5), (304, 'row', 40, 2.8), (318, 'big', 26, 4.8), (334, 'row', 42, 3.2), (354, 'row', 48, 3.0), (14, 'row', 36, 3.6), (32, 'big', 22, 4.2), (48, 'row', 46, 3.1), (68, 'row', 40, 3.4), (88, 'row', 44, 2.8), (104, 'big', 26, 4.6), (120, 'row', 42, 3.2), (142, 'row', 44, 3.0), (160, 'row', 36, 3.5), (178, 'big', 24, 4.0), (196, 'row', 46, 3.1))]]
BASE = (1000., 1000., 1000.)      # 每圈自己的雲底高 m（和著色器的 AZR_HZ_BASE 一樣）


def main(src, out, seed=3, a0=0, a1=360):
    t0 = time.time(); S = [np.load('%s/s%d/r.npy' % (src, i)).astype(np.float32) for i in range(6)]; N1, N2 = noise(128, 5, 1), noise(128, 14, 2); P = np.zeros((HT, NU, 4), np.float32)
    for r, (R, nv, v0, ss) in enumerate(RING):
        tx = 2 * np.pi * R / NU; dx = tx / ss; A = np.zeros((nv * ss, NU * ss, 5), np.float32); g = np.random.default_rng(seed + r)      # 最後一格＝疊的權重
        for az, kind, W, H in LAYOUT[r]:
            if not a0 <= az <= a1: continue
            W, H = W * 1e3, H * 1e3; M = cluster(g, kind, W, H, np.sin(np.radians(70 - az))); lo = min([m[1] - 215 * m[4] - .5 * H for m in M]) - 300; hi = max([m[1] + 215 * m[4] + .5 * H for m in M]) + 300; ya, yb = min(m[2] - 135 * m[4] for m in M) - 300, max(m[2] + 135 * m[4] for m in M) + 300
            sh = (nv * ss, int((yb - ya) / dx), int((hi - lo) / dx)); E = np.full(sh, -200., np.float32)
            for m in M: splat(E, S[m[0]], N1, N2, dx, m[1:], lo, ya)
            edge(E, N1, N2, dx, 110. + .4 * dx); s = lambda m: max(m / dx, .5); Q = nd.gaussian_filter(E, s(70), truncate=2.5); B1, B2 = wide(Q, s(260), 2), wide(Q, s(900), 4)
            z = np.arange(sh[0]) * dx - LOW; B0 = nd.gaussian_filter(E, s(130), truncate=2.); O = (np.clip(1.42 - .62 * B0 - .42 * B1 - .25 * B2, .30, 1) * np.clip(.62 + z / 5000, .62, 1)[:, None, None]).astype(np.float32); shoot(E, Q, O, dx, .022)
            I = np.stack([E[:, 0], E[:, 1], E[:, 2], E[:, 3]], -1); x0 = int((np.radians(az) * R + lo) / dx); c = np.arange(x0, x0 + sh[2]) % (NU * ss); w = 1 - np.exp(-I[..., 3:]); b = A[:, c]
            A[:, c] = np.concatenate([b[..., :3] * (1 - w) + I[..., :3] * w, b[..., 3:4] + I[..., 3:], b[..., 4:] * (1 - w) + w], -1); print(r, az, kind, sh, '%.0f 秒' % (time.time() - t0), flush=True)
        w = A[..., 4:]; al = 1 - np.exp(-A[..., 3:4] / 4); X = np.concatenate([A[..., :3], w, al], -1).reshape(nv, ss, NU, ss, 5).mean((1, 3)); C, w = X[..., :3], X[..., 3:4]
        # 雲外的顏色用旁邊的補滿，縮小取樣時邊緣不會發黑
        c1, w1 = C, w
        for k in (1.5, 5, 20): f = lambda a: nd.gaussian_filter(a, (k, k, 0), mode=('nearest', 'wrap', 'nearest')); q = np.clip(w1 * 1e3, 0, 1); c1, w1 = c1 + (1 - w1) * f(c1), w1 + (1 - w1) * f(w1)
        P[v0:v0 + nv] = np.concatenate([c1 / np.maximum(w1, 1e-4), X[..., 4:]], -1)[::-1]
        print('第 %d 圈：蓋住的方位 %.0f%%、最高 %.1f km' % (r, 100 * (al[..., 0].max(0) > .3).mean(), (np.nonzero((A[..., 3] > 1).any(1))[0].max() * dx - LOW + BASE[r]) / 1e3))
    os.makedirs(out, exist_ok=True); Image.fromarray((np.clip(P, 0, 1) * 255 + .5).astype(np.uint8)).save(out + '/T_AzrHorizon.png'); print('%.0f 秒' % (time.time() - t0))


if __name__ == '__main__': main(sys.argv[1], sys.argv[2], *map(int, sys.argv[3:6]))
