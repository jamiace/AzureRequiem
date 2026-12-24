# -*- coding: utf-8 -*-
"""三次放大、重算到雲面的距離、在雲面上往外鼓一級圓頂"""
import numpy as np, numba as nb
from scipy import ndimage as nd


def _bs(n, m, s0, sc):      # 三次 B 樣條的一維權重（m 格 → n 格）
    p = np.clip(s0 + np.arange(n) * sc, 1, m - 2.001); b = p.astype(int); t = p - b; w = np.zeros((n, m), np.float32)
    for o, v in ((-1, (1 - t) ** 3 / 6), (0, (3 * t ** 3 - 6 * t * t + 4) / 6), (1, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6), (2, t ** 3 / 6)): np.add.at(w, (np.arange(n), np.minimum(b + o, m - 1)), v)
    return w


def zoom(a, sh, s0, sc):      # 三次放大；三軸分開做，快
    a = nd.spline_filter(a, 3, output=np.float32); z, y, x = (_bs(sh[i], a.shape[i], s0[i], sc[i]) for i in range(3))
    a = a @ x.T; a = np.matmul(y, a); return np.tensordot(z, a, (1, 0)).astype(np.float32)


@nb.njit(parallel=True, fastmath=True, cache=True)
def _near(G, F, h):      # 靠近雲面的地方改用 場/坡度，才不會有半格的階梯
    nz, ny, nx = G.shape
    for k in nb.prange(1, nz - 1):
        for j in range(1, ny - 1):
            for i in range(1, nx - 1):
                if abs(F[k, j, i]) > 5 * h: continue
                g = np.sqrt((G[k, j, i + 1] - G[k, j, i - 1]) ** 2 + (G[k, j + 1, i] - G[k, j - 1, i]) ** 2 + (G[k + 1, j, i] - G[k - 1, j, i]) ** 2) / (2 * h)
                d = min(max(G[k, j, i] / max(g, 1e-6), -5 * h), 5 * h); w = min(1.0, max(0.0, (4.5 - abs(d) / h) / 3)); F[k, j, i] = F[k, j, i] * (1 - w) + d * w


def sdf(G, h):
    """G：正＝裡面的平滑場 → 到雲面的距離（m）；h＝每格 m。遠處用半格算"""
    from concurrent.futures import ThreadPoolExecutor
    i = G[::2, ::2, ::2] > 0
    with ThreadPoolExecutor(2) as p: a, b = p.map(lambda m: nd.distance_transform_edt(m).astype(np.float32), (i, ~i))
    c = nd.gaussian_filter((a - b - np.where(i, .5, -.5)) * 2 * h, 1.4).astype(np.float32); F = zoom(c, G.shape, (0, 0, 0), (.5, .5, .5)); _near(G, F, h); return F


@nb.njit(fastmath=True, inline='always')
def _h(i, j, k, s):
    n = (i * 73856093) ^ (j * 19349663) ^ (k * 83492791) ^ (s * 2654435761); n = (n ^ (n >> 13)) * 1274126177 & 0x7fffffff; n = (n ^ (n >> 16)) * 1103515245 & 0x7fffffff
    return (n & 1023) / 1023.0, ((n >> 10) & 1023) / 1023.0, ((n >> 20) & 1023) / 1023.0


@nb.njit(parallel=True, fastmath=True, cache=True)
def bulge(F, W, wa, A, lam, amp, lo, hi, dx, seed):
    """在雲面附近 [lo,hi] 往外鼓一層圓頂（圓頂之間是窄縫）；W＝揉歪座標、A＝每格的強弱 0～1"""
    nz, ny, nx = F.shape; O = F.copy()
    for z in nb.prange(nz):
        for y in range(ny):
            for x in range(nx):
                f = F[z, y, x]
                if f < lo or f > hi or A[z, y, x] <= .01: continue
                px, py, pz = (x * dx + wa * W[0, z, y, x]) / lam, (y * dx + wa * W[1, z, y, x]) / lam, (z * dx + wa * W[2, z, y, x]) / lam
                i, j, k = int(np.floor(px)), int(np.floor(py)), int(np.floor(pz)); b = 9.0
                for c in range(-1, 2):
                    for e in range(-1, 2):
                        for g in range(-1, 2):
                            q = _h(i + g, j + e, k + c, seed); u, v, w = i + g + q[0] - px, j + e + q[1] - py, k + c + q[2] - pz; r = .50 + .85 * _h(k + c, i + g, j + e, seed + 7)[0]
                            b = min(b, (u * u + v * v + w * w) / (r * r))
                O[z, y, x] = f + amp * A[z, y, x] * (max(0.0, 1.0 - b) - .35)
    return O
