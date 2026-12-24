# -*- coding: utf-8 -*-
"""離線小樣：照 ue/Shaders/AzrSkyKit.ush 的「連片雲」(A) 和中層雲 (B) 算式把分布圖長成雲，用 CPU 算低解析的圖。
  照搬的部分：取樣座標、大塊混合 AzrKit_Mass、門檻 AzrKit_Cover、厚度與雲底起伏 AzrKit_Slab、三級侵蝕（省掉最細一級）、濃度。
  自己近似的部分：光照（太陽單次散射＋自陰影＋逐級減弱的多重散射＋天光、海面反光）、天空顏色、霧。引擎的色調、光暈、降噪都沒有。
  只用來淘汰大塊位置、破洞形狀、走向；不是 Unreal 畫面。"""
import json, os, sys, time
import numpy as np
from numba import njit, prange
from PIL import Image
from scipy import ndimage as nd
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

# r15 兩張小樣的機位（tools/ue/shots/r15_sky.json）；太陽、視野同一份
VIEWS = {
    "day": dict(cam=(10000., -30000., 122.), yaw=335, pitch=17, vfov=50, sun_az=253, sun_el=20,
                kit=dict(ACov=.78, ABaseM=1300, AThickM=720, AKm=87.1, ADir=294.9, AOffE=30, AOffN=14, ARag=1, BCov=.2, BMix=1, BBaseM=3900, BThickM=220, BKm=60, BDir=50, BOffE=0, BOffN=0, Dens=.022, Shade=3.)),
    "dusk": dict(cam=(3289., -12268., 122.), yaw=281, pitch=17, vfov=40, sun_az=267, sun_el=4,
                 kit=dict(ACov=.6, ABaseM=2400, AThickM=800, AKm=66.8, ADir=327.7, AOffE=30, AOffN=10, ARag=1, BCov=.3, BMix=1, BBaseM=5200, BThickM=200, BKm=60, BDir=50, BOffE=0, BOffN=0, Dens=.03, Shade=1.3)),
}
MASS = .62      # AzrKit_Mass 的大塊比例


def textures():
    from make_real_cloud_textures import fbm, norm, worley
    s = np.stack([norm(fbm(128, 3, 4, 3))] + [worley(128, f, 3) for f in (4, 8, 16)], -1)
    d = np.stack([worley(64, f, 3) for f in (4, 8, 16)] + [norm(1 - np.abs(fbm(64, 4, 3, 3)))], -1)
    return s.astype(np.float32), d.astype(np.float32)


def mips(a):
    o = [a]
    while o[-1].shape[0] > 4: b = o[-1]; o.append(b.reshape(b.shape[0] // 2, 2, -1, 2).mean((1, 3)))
    return o


def lin_up(a, n):      # 顯示卡雙線性放大
    c = (np.arange(n, dtype=np.float32) + .5) / n * a.shape[0] - .5; y, x = np.meshgrid(c, c, indexing="ij")
    return nd.map_coordinates(a, [y, x], order=1, mode="grid-wrap")


def prep(M, mass=MASS, n=2048):
    """（混好大塊的圖, 第 5 階 mip）"""
    p = mips(M.astype(np.float32)); at = lambda l: (1 - l % 1) * lin_up(p[int(l)], n) + (l % 1) * lin_up(p[int(l) + 1], n)
    m = np.clip(.5 + (at(8.3) - .5) * 1.7 + (at(6.6) - .5) * .9, 0, 1); f = p[int(np.log2(M.shape[0] / n))]
    return (f * (1 - mass) + m * mass).astype(np.float32), p[5].astype(np.float32)


@njit(inline="always", fastmath=True)
def s2(a, u, v):
    n = a.shape[0]; x = u * n - .5; y = v * n - .5; i = int(np.floor(x)); j = int(np.floor(y)); u = x - i; v = y - j
    i0 = i % n; i1 = (i + 1) % n; j0 = j % n; j1 = (j + 1) % n
    return (a[j0, i0] * (1 - u) + a[j0, i1] * u) * (1 - v) + (a[j1, i0] * (1 - u) + a[j1, i1] * u) * v


@njit(inline="always", fastmath=True)
def s3(a, x, y, z, c):
    n = a.shape[0]; x *= n; y *= n; z *= n; i = int(np.floor(x)); j = int(np.floor(y)); k = int(np.floor(z)); u = x - i; v = y - j; w = z - k
    i0 = i % n; i1 = (i + 1) % n; j0 = j % n; j1 = (j + 1) % n; k0 = k % n; k1 = (k + 1) % n
    p = (a[k0, j0, i0, c] * (1 - u) + a[k0, j0, i1, c] * u) * (1 - v) + (a[k0, j1, i0, c] * (1 - u) + a[k0, j1, i1, c] * u) * v
    q = (a[k1, j0, i0, c] * (1 - u) + a[k1, j0, i1, c] * u) * (1 - v) + (a[k1, j1, i0, c] * (1 - u) + a[k1, j1, i1, c] * u) * v
    return p * (1 - w) + q * w


@njit(inline="always", fastmath=True)
def sst(a, b, x):
    t = min(max((x - a) / (b - a), 0.0), 1.0); return t * t * (3 - 2 * t)


# L＝0 雲量 1 底 2 厚 3 公尺 4 sin 5 cos 6 位移東 7 位移北 8 濃度 9 碎 10 尺度 11 走向東 12 走向北 13 厚度門檻
@njit(fastmath=True)
def ext(Rm, RL, Sh, De, L, x, y, z, fine, dist):
    """回傳（濃度, 這裡多厚, 在雲裡的高低）"""
    if z < L[1] - .85 * L[2] - 120 or z > L[1] + 1.3 * L[2] + 120: return 0.0, 0.0, 0.0
    dx = x - L[6]; dy = y - L[7]; u = (dx * L[4] + dy * L[5]) / L[3] + .5; v = (dx * L[5] - dy * L[4]) / L[3] + .5
    r = (s2(Rm, u, v) - 1 + L[0]) / max(.75, .25 + L[0])
    if r <= 0: return 0.0, 0.0, 0.0
    rl = s2(RL, v * 1.7 + .31, u * 1.7 + .31); t = min(r, 1.0) ** (.45 + .65 * sst(.25, .75, rl))
    T = L[2] * t; zb = L[1] + (rl - .5) * .55 * L[2] - .38 * T; e = min(zb + T - z, (z - zb) * 1.3); h = min(max((z - zb) / max(T, 1.0), 0.0), 1.0)
    if e <= 0: return 0.0, T, h
    sc = L[10]; amp = min(1.0, T / L[13]); qz = z * 1.5; p = 1 / (3600 * sc); nr = s3(Sh, x * p, y * p, qz * p, 0); ng = s3(Sh, x * p, y * p, qz * p, 1); nb = s3(Sh, x * p, y * p, qz * p, 2)
    s = max(e - amp * sc * (190 * ng * (.5 + nr) + 70 * nb), .35 * (e - 60))
    if fine and s > 0 and s < 260:
        p = 1 / (1150 * sc); X = (.8 * x + .6 * y) * p; Y = (-.6 * x + .8 * y) * p; Z = qz * p; edge = 1 - s / 260
        s -= edge * amp * L[9] * sc * (75 * s3(Sh, X, Y, Z, 1) + 45 * s3(Sh, X, Y, Z, 2) + 22 * s3(Sh, X, Y, Z, 3))
        if fine > 1:
            a = (x * L[11] + y * L[12]) * .62; p = 1 / (560 * sc); X = (x - L[11] * a) * p; Y = (y - L[12] * a) * p; Z = qz * p
            s -= edge * (.25 + .75 * amp) * L[9] * sc * (80 * s3(De, X, Y, Z, 3) + 16 * s3(De, X, Y, Z, 0)) * min(max(1.6 - dist / 30000, 0.0), 1.0)
    if s <= 0: return 0.0, T, h
    d = min(s / ((12 + 138 * sst(.3, .75, nr)) * sc + dist * .0012), 1.0); return L[8] * d * (.25 + .75 * d), T, h


@njit(parallel=True, fastmath=True)
def grid(Rm, RL, Sh, De, Ls, S, G, n, nz, z0, z1):
    """鏡頭前一大塊的粗格濃度 → 每一格往太陽的光學厚度"""
    D = G[2] / n; dz = (z1 - z0) / nz; e = np.zeros((nz, n, n), np.float32); o = np.zeros((nz, n, n), np.float32)
    for j in prange(n):
        for i in range(n):
            for k in range(nz):
                for l in range(Ls.shape[0]): e[k, j, i] += ext(Rm, RL, Sh, De, Ls[l], G[0] + (i + .5) * D, G[1] + (j + .5) * D, z0 + (k + .5) * dz, 0, 8000.0)[0]
    for j in prange(n):
        for i in range(n):
            for k in range(nz):
                od = 0.0; st = 50.0; t = 25.0
                while t < 60000.0:
                    zz = k + .5 + S[2] * t / dz
                    if zz >= nz: break
                    fx = i + S[0] * t / D; fy = j + S[1] * t / D; a = int(np.floor(fx)); b = int(np.floor(fy))
                    if a < 0 or b < 0 or a >= n - 1 or b >= n - 1: break
                    p = fx - a; q = fy - b; kk = int(zz)
                    od += st * ((e[kk, b, a] * (1 - p) + e[kk, b, a + 1] * p) * (1 - q) + (e[kk, b + 1, a] * (1 - p) + e[kk, b + 1, a + 1] * p) * q)
                    t += st; st = min(st * 1.12, 300.0)
                o[k, j, i] = od
    return o


@njit(inline="always", fastmath=True)
def gs(o, G, x, y, z, z0, z1):
    nz, n = o.shape[0], o.shape[1]; D = G[2] / n; X = min(max((x - G[0]) / D - .5, 0.0), n - 1.01); Y = min(max((y - G[1]) / D - .5, 0.0), n - 1.01); Z = min(max((z - z0) / (z1 - z0) * nz - .5, 0.0), nz - 1.01)
    i = int(X); j = int(Y); k = int(Z); u = X - i; v = Y - j; w = Z - k
    f0 = (o[k, j, i] * (1 - u) + o[k, j, i + 1] * u) * (1 - v) + (o[k, j + 1, i] * (1 - u) + o[k, j + 1, i + 1] * u) * v
    f1 = (o[k + 1, j, i] * (1 - u) + o[k + 1, j, i + 1] * u) * (1 - v) + (o[k + 1, j + 1, i] * (1 - u) + o[k + 1, j + 1, i + 1] * u) * v
    return f0 * (1 - w) + f1 * w


@njit(inline="always", fastmath=True)
def hg(c, g): return (1 - g * g) / (12.566 * (1 + g * g - 2 * g * c) ** 1.5)


@njit(fastmath=True)
def ray(Rm, RL, Sh, De, Ls, O, G, z0, z1, cam, dx, dy, dz, S, step0, jit, out):
    T = 1.0; s = 0.0; am = 0.0; gr = 0.0; dist = 0.0; mu = dx * S[0] + dy * S[1] + dz * S[2]
    for l in range(Ls.shape[0]):
        L = Ls[l] if dz > 0 else Ls[Ls.shape[0] - 1 - l]; ta = (L[1] - .7 * L[2] - cam[2]) / dz; tb = (L[1] + 1.25 * L[2] - cam[2]) / dz; t = max(min(ta, tb), 0.0) + jit * step0; t1 = min(max(ta, tb), 90000.0)
        while t < t1 and T > .01:
            st = step0 + t * .004; x = cam[0] + dx * t; y = cam[1] + dy * t; z = cam[2] + dz * t
            e, th, h = ext(Rm, RL, Sh, De, L, x, y, z, 2, t)
            if e > 1e-5:
                od = 0.0; q = 0.0
                for ds in (30.0, 60.0, 110.0):
                    m = q + ds / 2; od += ds * ext(Rm, RL, Sh, De, L, x + S[0] * m, y + S[1] * m, z + S[2] * m, 1, t)[0]; q += ds
                if z + S[2] * q < z1: od += gs(O, G, x + S[0] * q, y + S[1] * q, z + S[2] * q, z0, z1)
                p = 0.0; ca = 1.0; cb = 1.0; g = .82
                for o in range(4):
                    p += ca * hg(mu, g) * np.exp(-cb * od); ca *= .5; cb *= .36; g *= .45
                A = 1 - np.exp(-e * st); k = T * A; s += k * p; am += k * (.45 + .55 * np.exp(-th * (1 - h) / 260)); gr += k * (1 - h); dist += k * t; T *= 1 - A
            t += st
    out[0] = s; out[1] = am; out[2] = gr; out[3] = 1 - T; out[4] = dist / max(1 - T, 1e-4)


@njit(parallel=True, fastmath=True)
def march(Rm, RL, Sh, De, Ls, O, G, z0, z1, cam, F, R, U, w, h, f, S, step0):
    out = np.zeros((h, w, 5), np.float32)
    for j in prange(h):
        for i in range(w):
            a = (i + .5 - w / 2) / f; b = (h / 2 - j - .5) / f; r = np.sqrt(1 + a * a + b * b); dz = (F[2] + b * U[2]) / r
            if abs(dz) < .004: continue
            ray(Rm, RL, Sh, De, Ls, O, G, z0, z1, cam, (F[0] + a * R[0] + b * U[0]) / r, (F[1] + a * R[1] + b * U[1]) / r, dz, S, step0, (52.9829189 * ((0.06711056 * i + 0.00583715 * j) % 1.0)) % 1.0, out[j, i])
    return out


def layers(K):
    r = np.radians; o = []
    for p in "AB":
        if K[p + "Cov"] <= 0: continue
        a = r(K[p + "Dir"]); aa = r(K["ADir"]); mid = p == "B"
        o.append([K[p + "Cov"], K[p + "BaseM"], K[p + "ThickM"], K[p + "Km"] * 1000, np.sin(a), np.cos(a), K[p + "OffE"] * 1000, K[p + "OffN"] * 1000, K["Dens"] * (.8 if mid else 1), K["ARag"], .6 if mid else 1., np.sin(aa), np.cos(aa), 200. if mid else 420.])
    return np.array(o, np.float64)


def axes(V):
    y, p = np.radians(V["yaw"]), np.radians(V["pitch"]); F = np.array([np.sin(y) * np.cos(p), np.cos(y) * np.cos(p), np.sin(p)]); R = np.array([np.cos(y), -np.sin(y), 0.]); return F, R, np.cross(R, F)


def lin(c): return (np.asarray(c, np.float64) / 255) ** 2.2


def sky(kind, d):      # 參考圖量到的天空顏色
    e = np.degrees(np.arcsin(np.clip(d[..., 2], 0, 1)))
    if kind == "day": K, C = [0, 2, 6, 14, 26, 45], [(196, 208, 200), (165, 195, 212), (108, 160, 208), (62, 126, 190), (28, 100, 178), (12, 78, 156)]
    else: K, C = [0, 3, 7, 13, 22, 34], [(246, 118, 62), (250, 140, 72), (236, 140, 92), (208, 130, 118), (150, 118, 142), (92, 104, 150)]
    return np.stack([np.interp(e, K, lin(C)[:, k]) for k in range(3)], -1)


def render(P, kind, kit=None, pos=None, pitch=None, w=640, h=360, tex=None, step=45., gn=512):
    V = dict(VIEWS[kind]); V.update({k: v for k, v in (("cam", pos), ("pitch", pitch)) if v is not None}); K = dict(V["kit"], **(kit or {})); Rm, RL = P; Sh, De = tex or textures(); r = np.radians
    F, R, U = axes(V); f = h / 2 / np.tan(r(V["vfov"] / 2)); cam = np.array(V["cam"]); az, el = r(V["sun_az"]), r(V["sun_el"]); S = np.array([np.sin(az) * np.cos(el), np.cos(az) * np.cos(el), np.sin(el)])
    Ls = layers(K); z0 = (Ls[:, 1] - .7 * Ls[:, 2]).min(); z1 = (Ls[:, 1] + 1.25 * Ls[:, 2]).max(); W = 90000.; c = cam[:2] + F[:2] * 33000; G = np.array([c[0] - W / 2, c[1] - W / 2, W])
    O = grid(Rm, RL, Sh, De, Ls, S, G, gn, int((z1 - z0) / 75) + 1, z0, z1)
    o = march(Rm, RL, Sh, De, Ls, O, G, z0, z1, cam, F, R, U, w, h, f, S, step)
    yy, xx = np.mgrid[0:h, 0:w]; d = F + ((xx + .5 - w / 2) / f)[..., None] * R + ((h / 2 - yy - .5) / f)[..., None] * U; d /= np.linalg.norm(d, axis=-1, keepdims=True); mu = d @ S; bg = sky(kind, d)
    if kind == "day": sun, amb, sea, fog, LF = np.array([1., .88, .70]) * 14, np.array([.27, .37, .56]) * .36, np.array([.30, .36, .40]) * .10, lin((190, 204, 208)), 60000.
    else:
        sun, amb, sea, fog, LF = np.array([1., .50, .16]) * 5, np.array([.24, .22, .52]) * .20, np.array([.60, .24, .22]) * .06, lin((246, 128, 74)), 70000.
        bg = bg + np.array([1., .55, .16]) * (1.4 * np.exp((mu - 1) * 900) + .35 * np.exp((mu - 1) * 60))[..., None] + 30 * (mu > np.cos(r(.35)))[..., None] * np.array([1., .8, .4])
    a = o[..., 3:4]; tr = np.exp(-o[..., 4:5] / LF); im = (o[..., 0:1] * sun + o[..., 1:2] * amb + o[..., 2:3] * sea) * tr + fog * (1 - tr) * a + bg * (1 - a)
    dn = np.clip(-d[..., 2:3] / .14, 0, 1); im0 = im; im = np.where(d[..., 2:3] < 0, (lin((112, 135, 142)) * (1 - dn) + lin((56, 74, 88)) * dn) * (1 if kind == "day" else (1.6, .8, .5)), im)
    if cam[2] > 1500: im = im0 * 0 + np.where(d[..., 2:3] < 0, im0 - bg * (1 - a) + (1 - a) * lin((28, 72, 112)), im0)      # 從上面看：雲後面是海
    im = im * (1 + im / 5) / (1 + im) * 1.45; return np.uint8(np.clip(im, 0, 1) ** (1 / 2.2) * 255), a[..., 0]


if __name__ == "__main__":      # python sc_preview.py <分布圖.npy> <輸出.png> <day|dusk> [參數 JSON]
    t = time.time(); im, _ = render(prep(np.load(sys.argv[1])), sys.argv[3], kit=json.loads(sys.argv[4]) if len(sys.argv) > 4 else None); Image.fromarray(im).save(sys.argv[2]); print("%.0f 秒" % (time.time() - t))
