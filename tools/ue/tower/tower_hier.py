# -*- coding: utf-8 -*-
"""雲塔共用：平滑雜訊、把球揉在一起的聯集。距離場 F[z,y,x]（m，正＝裡面）"""
import numpy as np, numba as nb


def noise(shape, cell, seed):
    from tower_detail import zoom
    g = np.random.default_rng(seed).normal(0, 1, [int(np.ceil(s / c)) + 4 for s, c in zip(shape, cell)] if len(shape) == 3 else [4] + [int(np.ceil(s / c)) + 4 for s, c in zip(shape, cell)]).astype(np.float32)
    if len(shape) == 3: return zoom(g, shape, (1, 1, 1), [1 / c for c in cell])
    return zoom(g, (1,) + tuple(shape), (1, 1, 1), (1, 1 / cell[0], 1 / cell[1]))[0]


@nb.njit(parallel=True, fastmath=True, cache=True)
def union(F, B, k, dx, dz, W, wa):
    """把球 B（x,y,z,r,扁）用交界寬度 k 疊進去；W＝把座標揉歪的雜訊，球就不圓"""
    nz, ny, nx = F.shape
    for z in nb.prange(nz):
        for b in range(len(B)):
            X, Y, Z, r, q = B[b]; R = r * 1.35 + k + 2 * dx; pz = z * dz - Z
            if abs(pz) > R: continue
            for y in range(max(0, int((Y - R) / dx)), min(ny, int((Y + R) / dx) + 1)):
                py = y * dx - Y
                for x in range(max(0, int((X - R) / dx)), min(nx, int((X + R) / dx) + 1)):
                    px = x * dx - X; w = wa * r
                    a, c, e = px + w * W[0, z, y, x], py + w * W[1, z, y, x], (pz + w * W[2, z, y, x]) / q
                    d = r - np.sqrt(a * a + c * c + e * e)
                    if d < -.35 * r - k: continue
                    f = F[z, y, x]; h = min(1.0, max(0.0, .5 + .5 * (d - f) / k)); F[z, y, x] = f * (1 - h) + d * h + k * h * (1 - h)
