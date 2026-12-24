# -*- coding: utf-8 -*-
"""單朵積雲（真的立體，不是高度圖）：幾座塔 → 塔上長圓頂 → 圓頂上再長小圓頂；大小差很多、有的地方密有的地方平順。
每朵回傳到雲面的距離（格，正＝裡面），陣列 [z, y, x]，雲底在 z=ZB，水平中心在正中。"""
import numpy as np, numba as nb
from scipy import ndimage as nd
from scipy import fft as sf

ZB = 6      # 256 格時的雲底高度；512 格時是 12


@nb.njit(parallel=True, fastmath=True, cache=True)
def _splat(F, C, R, K):
    nz, ny, nx = F.shape
    for z in nb.prange(nz):
        for i in range(len(R)):
            r = R[i]; p = K[i] * 2 + 3; dz = z - C[i, 2]
            if abs(dz) > r + p: continue
            y0, y1 = max(int(C[i, 1] - r - p), 0), min(int(C[i, 1] + r + p) + 2, ny); x0, x1 = max(int(C[i, 0] - r - p), 0), min(int(C[i, 0] + r + p) + 2, nx)
            for y in range(y0, y1):
                for x in range(x0, x1):
                    d = r - np.sqrt((x - C[i, 0]) ** 2 + (y - C[i, 1]) ** 2 + dz * dz); f = F[z, y, x]; k = K[i]
                    w = max(k - abs(d - f), 0.0) / k; F[z, y, x] = max(d, f) + w * w * k * .25


def noise(shape, cell, r):
    """平滑隨機場，起伏大小約 cell 格"""
    A = 1.0
    f = [sf.fftfreq(q) for q in shape[:-1]] + [sf.rfftfreq(shape[-1])]
    k2 = sum(np.reshape(q ** 2, [-1 if i == a else 1 for i in range(len(shape))]) for a, q in enumerate(f)).astype(np.float32)
    A = np.exp(-2 * np.pi ** 2 * (cell * .42) ** 2 * k2); A.flat[0] = 0
    a = sf.irfftn(sf.rfftn(r.standard_normal(shape, dtype=np.float32)) * A, s=shape).astype(np.float32); return a / a.std()


def grow(C, R, r, per, f0, f1, up, patch, rmin, s0, s1):
    """在每顆圓頂的外側長小一號的圓頂；up＝偏向上方的程度；patch(p)＝這裡長不長"""
    out, rad = [], []
    for c, q in zip(C, R):
        n = r.poisson(per)
        for _ in range(n):
            d = r.normal(size=3); d /= np.linalg.norm(d); d[2] = d[2] * .8 + up; d /= np.linalg.norm(d)
            if d[2] < -.25: continue
            t = f0 + (f1 - f0) * r.random() ** 1.7
            p = c + d * q * r.uniform(s0, s1); w = q * t
            if w < rmin or r.random() > patch(p): continue
            out.append(p); rad.append(w)
    return (np.array(out).reshape(-1, 3), np.array(rad))


KIND = {      # 塔：(x, y, 半徑, 高)；單位＝整朵半寬的比例
    'tower': dict(T=[(-.10, .02, .32, .55), (.24, .12, .27, .44), (-.42, -.06, .22, .36), (.05, -.30, .22, .34), (.52, -.04, .18, .30), (-.66, .10, .15, .22), (.02, .38, .19, .34)]),
    'twin': dict(T=[(-.40, .05, .27, .43), (.36, -.06, .30, .53), (.0, .10, .24, .36), (.66, .14, .18, .32), (-.72, -.08, .16, .26), (-.18, -.30, .20, .28), (.16, .36, .17, .24)]),
    'row': dict(T=[(-.78, -.10, .15, .22), (-.52, .02, .21, .40), (-.22, -.05, .24, .52), (.08, .08, .20, .32), (.36, .0, .23, .46), (.64, .12, .16, .27), (.84, .06, .10, .14)]),
    'wide': dict(T=[(-.45, .22, .26, .30), (-.10, -.20, .30, .38), (.30, .18, .27, .34), (.56, -.22, .22, .24), (-.60, -.26, .20, .22), (.02, .50, .20, .22), (.10, -.58, .18, .18), (-.74, .06, .14, .15), (.78, .10, .14, .16)]),
    'small': dict(T=[(-.18, .05, .40, .46), (.34, -.10, .32, .36), (-.58, -.08, .22, .22), (.10, .42, .24, .26), (.66, .14, .16, .16)]),
    'rag': dict(T=[(-.60, .12, .20, .17), (-.24, -.10, .25, .24), (.16, .12, .22, .20), (.50, -.06, .20, .17), (.80, .10, .11, .10), (.06, -.42, .14, .11), (-.40, .44, .13, .11)]),
}


def make(kind, n=256, nz=128, seed=1, flat=1.0):
    ZB = 6 * n // 256; r = np.random.default_rng(seed); H = n * .46; C, R = [], []
    a = r.uniform(-.15, .15)
    for x, y, q, h in KIND[kind]['T']:
        q, h = q * r.uniform(.9, 1.1), h * r.uniform(.9, 1.1); z = 0.0; q *= H; h *= H * flat; k = 0
        lx, ly = r.normal(0, .16, 2)
        while True:
            t = min(z / max(h, 1), 1); rr = q * (1 - .28 * t ** 1.5) * r.uniform(.82, 1.12)
            if z + rr * .8 > h and k: break
            rr = min(rr, max(h, q * .5)); C.append((n / 2 + x * H + lx * z + r.normal(0, .13) * q, n / 2 + y * H + ly * z + r.normal(0, .13) * q, ZB + max(z, rr * .30))); R.append(rr); z += rr * .62; k += 1
    C, R = np.array(C), np.array(R); F = np.full((nz, n, n), -60.0, np.float32); _splat(F, C, R, R * .30)
    P = noise((48, 128, 128), 14, r); pat = lambda b, w: (lambda p: float(np.clip(b + w * P[tuple(int(min(max(v * 128 / n, 0), m)) for v, m in ((p[2], 47), (p[1], 127), (p[0], 127)))], .05, 1)))      # 固定用 128 格：換解析度時圓頂的位置不變
    s = n / 256
    c1, r1 = grow(C, R, r, 22, .26, .56, .08, pat(.9, .2), 3 * s, .68, .94); _splat(F, c1, r1, r1 * .12)
    c2, r2 = grow(np.concatenate([C, c1]), np.concatenate([R, r1]), r, 26, .20, .44, .10, pat(.80, .40), 2.0 * s, .76, 1.0); _splat(F, c2, r2, r2 * .12)
    c3, r3 = grow(np.concatenate([c1, c2]), np.concatenate([r1, r2]), r, 9, .24, .48, .15, pat(.55, .5), 1.2 * s, .78, 1.02); _splat(F, c3, r3, r3 * .2)
    # 歪扭：圓球拉成不規則的團；大的歪扭＋小的歪扭
    g = np.meshgrid(*[np.arange(q, dtype=np.float32) for q in F.shape], indexing='ij')
    w = [noise(F.shape, n / 8, r) * n * .014 + noise(F.shape, n / 22, r) * n * .003 for _ in range(3)]
    F = nd.map_coordinates(F, [g[0] + w[0] * .6, g[1] + w[1], g[2] + w[2]], order=1, mode='nearest')
    F += noise(F.shape, n / 40, r) * .35 * s + noise(F.shape, n / 80, r) * .18 * s
    # 雲底：大致同高、偏平、往邊緣收圓；薄處被扯碎
    zb = ZB + noise((n, n), n / 9, r) * n * .008
    low = np.clip(1 - (g[0] - ZB) / (n * .10), 0, 1); F -= low * (n * .010 + n * .010 * np.clip(noise(F.shape, n / 18, r), 0, 3))
    f2 = (g[0] - zb[None]) * .9; k = n * .035; h = np.clip(.5 + .5 * (f2 - F) / k, 0, 1); F = f2 * (1 - h) + F * h - k * h * (1 - h)
    lab, m = nd.label(F > 0); sz = nd.sum(np.ones_like(F), lab, range(1, m + 1)); F[(lab > 0) & (sz[np.maximum(lab, 1) - 1] < (.0006 * n ** 3 * .2))] = -4
    e = F > 0; sd = np.where(e, nd.distance_transform_edt(e) - .5, .5 - nd.distance_transform_edt(~e)).astype(np.float32)
    w = np.clip(1 - np.abs(F) / 2, 0, 1); sd = np.where(np.abs(sd) < 2.5, sd * (1 - w) + np.clip(F, -3, 3) * w, sd)
    top = np.nonzero((sd > 0).any((1, 2)))[0].max() / n; assert top < 166 / 512, '%s 太高，圖集放不下：%.3f' % (kind, top)
    sd[0] = sd[-1] = -4; sd[:, 0] = sd[:, -1] = -4; sd[:, :, 0] = sd[:, :, -1] = -4
    return sd.astype(np.float32)


def job(q):
    nb.set_num_threads(1); return make(q[0], q[1], q[1] * 3 // 8, q[2])


if __name__ == '__main__':
    import sys, time
    from concurrent.futures import ProcessPoolExecutor
    out = sys.argv[1]; n = int(sys.argv[2]) if len(sys.argv) > 2 else 256; t = time.time()
    L = [(k, s) for s, k in enumerate(KIND)]
    with ProcessPoolExecutor(4) as ex: V = list(ex.map(job, [(k, n, 11 + s) for k, s in L]))
    np.save(out, np.stack(V)); print('%.0f 秒' % (time.time() - t), [(k, int((v > 0).sum())) for (k, _), v in zip(L, V)])
