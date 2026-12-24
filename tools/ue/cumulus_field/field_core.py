# -*- coding: utf-8 -*-
"""散布積雲群／雲海的共用工具：無縫雜訊、圓頂（大小不一的球冠）、拖曳扭曲。
座標：陣列 [列, 欄]，欄＝順風、列＝垂直風向；一張 64 km，四邊無縫。單位一律公尺。"""
import numpy as np, numba as nb
from scipy import fft as sf

KM = 64.0


class Grid:
    def __init__(s, n=4096, seed=1):
        s.n, s.L, s.px = n, KM * 1000.0, KM * 1000.0 / n
        s.r = np.random.default_rng(seed)
        fx = sf.rfftfreq(n, s.px).astype(np.float32); fy = sf.fftfreq(n, s.px).astype(np.float32)
        s.fx, s.fy = fx[None, :], fy[:, None]

    def noise(s, lo, hi, slope=2.0, stretch=1.0, rot=0.0):
        """波長 lo～hi 公尺的平滑隨機場（平均 0、標準差 1）；stretch＞1 順著走向拉長，rot＝走向再轉幾度。
        亂數只鋪在低頻格，換解析度時大形狀不變"""
        a = np.radians(rot); ca, sa = np.cos(a), np.sin(a)
        u, v = (s.fx * ca + s.fy * sa) * stretch, -s.fx * sa + s.fy * ca
        k = np.hypot(u, v) + 1e-12
        A = k ** (-(slope + 1) / 2) * np.exp(-(k * lo * 0.6) ** 2) * (1 - np.exp(-(k * hi) ** 4)); A[0, 0] = 0
        w = s.r.standard_normal((s.n, s.n), dtype=np.float32)
        h = sf.irfft2(sf.rfft2(w, workers=4) * A, s=(s.n, s.n), workers=4).astype(np.float32)
        return (h - h.mean()) / h.std()

    def blur(s, a, sig):
        return sf.irfft2(sf.rfft2(a, workers=4) * np.exp(-2 * (np.pi * sig) ** 2 * (s.fx ** 2 + s.fy ** 2)), s=a.shape, workers=4).astype(np.float32)

    def warp(s, a, dx, dy):
        return _warp(a, (dx / s.px).astype(np.float32), (dy / s.px).astype(np.float32))

    def caps(s, r0, r1, cover=2.2, power=2.2):
        """隨機大小的球冠取最高：0（縫）～1（最大顆的頂）。大小照冪次分布，小的多、大的少"""
        u = s.r.random(4_000_000 if r1 < 90 else 1_500_000)
        r = (r0 ** (1 - power) + u * (r1 ** (1 - power) - r0 ** (1 - power))) ** (1 / (1 - power))
        m = int(np.searchsorted(np.cumsum(np.pi * r ** 2), cover * s.L ** 2)); r = r[:m]
        out = np.zeros((s.n, s.n), np.float32)
        _caps(out, s.r.random(m) * s.n, s.r.random(m) * s.n, r / s.px, r / r1, (s.r.random(m) * np.pi), 1 + 0.6 * s.r.random(m))
        return out


@nb.njit(parallel=True, fastmath=True, cache=True)
def _warp(a, dx, dy):
    n = a.shape[0]; o = np.empty_like(a)
    for y in nb.prange(n):
        for x in range(n):
            fx, fy = x + dx[y, x], y + dy[y, x]
            ix, iy = int(np.floor(fx)), int(np.floor(fy)); tx, ty = fx - ix, fy - iy
            i, j = ix % n, iy % n; k, l = (i + 1) % n, (j + 1) % n
            o[y, x] = (a[j, i] * (1 - tx) + a[j, k] * tx) * (1 - ty) + (a[l, i] * (1 - tx) + a[l, k] * tx) * ty
    return o


@nb.njit(parallel=True, fastmath=True, cache=True)
def _caps(out, X, Y, R, H, A, E):
    n = out.shape[0]; T = 16
    for t in nb.prange(T):
        y0, y1 = t * n // T, (t + 1) * n // T
        for i in range(len(R)):
            r = R[i] * E[i] ** 0.5; b = int(r) + 1; cy = int(Y[i])
            ca, sa = np.cos(A[i]), np.sin(A[i]); e = E[i]
            for dy in range(-b, b + 1):
                yy = (cy + dy) % n
                if yy < y0 or yy >= y1: continue
                for dx in range(-b, b + 1):
                    fx, fy = dx - (X[i] - int(X[i])), dy - (Y[i] - cy)
                    u, v = fx * ca + fy * sa, -fx * sa + fy * ca
                    q = (u * u / e + v * v * e) / (R[i] * R[i])
                    if q < 1:
                        h = H[i] * np.sqrt(1 - q); x = (int(X[i]) + dx) % n
                        if h > out[yy, x]: out[yy, x] = h


@nb.njit(parallel=True, fastmath=True, cache=True)
def stamp(out, X, Y, R, Z, A, E, P):
    """把許多圓丘疊成雲身（取平滑最大值）。每顆：中心、半徑（格）、頂高（m）、方向、長寬比、肩膀形狀 P（越大越像圓頂、小＝往外攤開）"""
    n = out.shape[0]; T = 16
    for t in nb.prange(T):
        y0, y1 = t * n // T, (t + 1) * n // T
        for i in range(len(R)):
            b = int(R[i] * E[i] ** 0.5) + 1; ca, sa = np.cos(A[i]), np.sin(A[i]); e = E[i]; cy = int(Y[i]); cx = int(X[i])
            for dy in range(-b, b + 1):
                yy = (cy + dy) % n
                if yy < y0 or yy >= y1: continue
                for dx in range(-b, b + 1):
                    u, v = dx * ca + dy * sa, -dx * sa + dy * ca
                    q = (u * u / e + v * v * e) / (R[i] * R[i])
                    if q < 1:
                        h = Z[i] * (1 - q) ** P[i]; x = (cx + dx) % n; o = out[yy, x]
                        k = 0.18 * min(h, o)
                        if k > 1:
                            w = max(k - abs(h - o), 0.0) / k; out[yy, x] = max(h, o) + w * w * k * 0.25
                        elif h > o: out[yy, x] = h
