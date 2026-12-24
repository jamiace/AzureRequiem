# -*- coding: utf-8 -*-
"""離線小樣（立體單朵版）：每 500 m 一格記著這裡有哪幾朵（最多 K 朵），逐步取樣。跟交給 UE 的著色器同一套讀法。"""
import numpy as np, numba as nb
from scipy import ndimage as nd
from preview import tri, bil, noise3, tone, Image

CELL, K = 500.0, 8


MARGIN = 60.0


def place(C, L, V):
    """C：[東, 北, 雲底以上, 每格公尺, 轉角, 哪一朵, 高度倍率]。照每朵實際的腳印（外加 60 m）登記到 500 m 的格子；
    一格滿了（超過 K 朵）就不放那朵。回傳 格子表（0＝沒有，否則是第幾朵＋1）、留下的雲、每格幾朵"""
    n = int(L / CELL); m = V.shape[-1]; q = max(m // 48, 1); FP = []
    for v in V:
        f = nd.binary_dilation((v[::1] > -1).any(0), iterations=q)[q // 2::q, q // 2::q]; p = np.argwhere(f)[:, ::-1] * q + q // 2 - m / 2; FP.append(p.astype(float))
    M = np.zeros((n, n, K), np.int32); cnt = np.zeros((n, n), int); keep = []; O = np.array([(a, b) for a in (-MARGIN, 0, MARGIN) for b in (-MARGIN, 0, MARGIN)])
    for c in C:
        ca, sa = np.cos(c[4]), np.sin(c[4]); p = FP[int(c[5])] * c[3]; w = np.stack([p[:, 0] * ca - p[:, 1] * sa + c[0], p[:, 0] * sa + p[:, 1] * ca + c[1]], 1)
        g = np.floor((w[:, None] + O[None]).reshape(-1, 2) / CELL).astype(int) % n; g = np.unique(g[:, 1] * n + g[:, 0]); y, x = g // n, g % n
        if (cnt[y, x] >= K).any(): continue
        keep.append(c); M[y, x, cnt[y, x]] = len(keep); cnt[y, x] += 1
    return M, np.array(keep), cnt


@nb.njit(fastmath=True, cache=True)
def field(V, M, C, L, x, y, z):
    """到最近雲面的距離（m，正＝裡面）、那一朵裡的相對高度；z＝離雲底"""
    n = M.shape[0]; nz, ny, nx = V.shape[1:]; jx, jy = int(np.floor(x / CELL)) % n, int(np.floor(y / CELL)) % n
    fx, fy = x / CELL - np.floor(x / CELL), y / CELL - np.floor(y / CELL); b = -(min(min(fx, 1 - fx), min(fy, 1 - fy)) * CELL + 55.0); H = 0.0      # 隔壁格有什麼不知道：最多只跳到格子邊
    for k in range(M.shape[2]):
        i = M[jy, jx, k] - 1
        if i < 0: break
        c = C[i]; dx, dy = x - c[0], y - c[1]; dx -= L * np.round(dx / L); dy -= L * np.round(dy / L); w = c[3]; dz = (z - c[2]) / (w * c[6]) + nx * 6.0 / 256
        if dz < 0 or dz >= nz - 1: b = max(b, -(max(-dz, dz - nz + 1) * min(c[6], 1.0) + 1.5) * w); continue
        ca, sa = np.cos(c[4]), np.sin(c[4]); u, v = (dx * ca + dy * sa) / w + nx * .5, (-dx * sa + dy * ca) / w + ny * .5
        if u < 0 or v < 0 or u >= nx - 1 or v >= ny - 1: b = max(b, -(max(max(-u, u - nx), max(-v, v - ny)) + 1.5) * w); continue
        A = V[int(c[5])]; i0, j0, k0 = int(u), int(v), int(dz); tx, ty, tz = u - i0, v - j0, dz - k0
        s0 = (A[k0, j0, i0] * (1 - tx) + A[k0, j0, i0 + 1] * tx) * (1 - ty) + (A[k0, j0 + 1, i0] * (1 - tx) + A[k0, j0 + 1, i0 + 1] * tx) * ty
        s1 = (A[k0 + 1, j0, i0] * (1 - tx) + A[k0 + 1, j0, i0 + 1] * tx) * (1 - ty) + (A[k0 + 1, j0 + 1, i0] * (1 - tx) + A[k0 + 1, j0 + 1, i0 + 1] * tx) * ty
        e = (s0 * (1 - tz) + s1 * tz) * w * min(1.0, .4 + .6 * c[6])
        if e > b: b = e; H = dz / (nx * .375)
    return b, H


@nb.njit(parallel=True, fastmath=True)
def topmap(V, M, C, L, n, ztop):
    """從正上方看下去的雲頂高度（m）：就是分布圖的來源；遠處用它，近處用立體的，同一批雲"""
    o = np.zeros((n, n), np.float32); p = L / n
    for j in nb.prange(n):
        for i in range(n):
            z = ztop
            while z > 0:
                e, _ = field(V, M, C, L, (i + .5) * p, (j + .5) * p, z)
                if e > 0: o[j, i] = z; break
                z -= max(10.0, -e * .8)
    return o


@nb.njit(parallel=True, fastmath=True)
def render(V, M, C, L, SK, N3, W, Hh, cam, yaw, pitch, tanv, sun, base, top, sea, zen, hor, vis, det0, spp, TM, tpx, dens):
    img = np.empty((Hh, W, 3), np.float32); cy, sy, cp, sp = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch); VC = vis * np.array([2.1, 1.35, .75])
    DU = (25.0, 45.0, 85.0, 160.0, 300.0, 560.0, 1000.0)
    for j in nb.prange(Hh):
        for i in range(W):
            acc = np.zeros(3)
            for s_ in range(spp):
                jx, jy = (s_ % 2) * .5 + .25, (s_ // 2) * .5 + .25
                a, b = (i + jx - W / 2) / (Hh / 2) * tanv, -(j + jy - Hh / 2) / (Hh / 2) * tanv
                fx, fz = cp - b * sp, sp + b * cp; d = np.array([fx * cy - a * sy, fx * sy + a * cy, fz]); d /= np.sqrt((d ** 2).sum())
                mu = max(d[2], 0.0); g = np.exp(-mu * 5.2); bg = zen * (1 - g) + hor * g; sd = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2]
                if d[2] < -1e-4:
                    t = -cam[2] / d[2]; hz = np.exp(-t / VC); fr = .02 + .98 * (1 + d[2]) ** 5; wx, wy = cam[0] + d[0] * t, cam[1] + d[1] * t; kk = base / sun[2]
                    hs = bil(TM, (wx + sun[0] * kk) / tpx, (wy + sun[1] * kk) / tpx); sh = .5 + .5 * np.exp(-hs / 120.0)
                    bg = (sea * sh * (1 - fr * .7) + hor * fr * .45) * hz + hor * (1 - hz)
                T = 1.0; L_ = np.zeros(3); dav = 0.0; wt = 0.0
                if abs(d[2]) < 1e-5: d[2] = 1e-5
                ta, tb = (base - 60 - cam[2]) / d[2], (base + top - cam[2]) / d[2]; t0, t1 = max(min(ta, tb), 0.0), min(max(ta, tb), 240000.0)
                if t1 > t0:
                    h_ = np.sin(i * 12.9898 + j * 78.233 + s_ * 37.7) * 43758.5453; h_ -= np.floor(h_); t = t0 + h_ * 20; n_ = 0
                    while t < t1 and T > .012 and n_ < 1200:
                        n_ += 1; x, y, z = cam[0] + d[0] * t, cam[1] + d[1] * t, cam[2] + d[2] * t - base; st = max(9.0, .0011 * t)
                        e, H = field(V, M, C, L, x, y, z); up = min(max((H - .05) * 6.0, 0.0), 1.0)
                        fade = det0 * min(max(1.5 - t / 16000.0, 0.0), 1.0)
                        if e < 0: t += max(st, -e * .85); continue
                        if e < 90 and fade > 0:
                            q = tri(N3, x / 5.0, y / 5.0, z / 5.0); r = tri(N3, x / 1.7 + 9, y / 1.7, z / 1.7); e -= fade * ((34.0 * (1 - up) + 15.0) * q + 7.0 * r)
                        if e <= 0: t += st; continue
                        soft = 24.0 + .0020 * t + 65.0 * (1 - up); q = min(e / soft, 1.0); ext = dens * q * q
                        od = 0.0; u = 0.0
                        for k in range(7):
                            u += DU[k]; zz = z + sun[2] * u
                            if zz > top: break
                            ee, _ = field(V, M, C, L, x + sun[0] * u, y + sun[1] * u, zz); od += min(max(ee / (soft + DU[k] * .35) + .12, 0.0), 1.0) * DU[k] * dens
                        g1 = .6; ph = (1 - g1 * g1) / (1 + g1 * g1 - 2 * g1 * sd) ** 1.5
                        ls = .78 * np.exp(-od * .72) * (.82 + .18 * min(ph, 3)) + .27 * np.exp(-od * .13) + .07 * np.exp(-od * .03)
                        # 天光：正上方與斜上方被多少雲擋住
                        ao = 0.0
                        for k in range(3):
                            uu = (60.0, 180.0, 480.0)[k]; ee, _ = field(V, M, C, L, x, y, z + uu); ao += min(max(ee / (.6 * uu) + .4, 0.0), 1.0)
                        sk = 1 - .72 * ao / 3; am = sk * (.55 + .45 * min(z / 500.0, 1.0)); gb = (1 - min(z / 700.0, 1.0)) * .06
                        a_ = 1 - np.exp(-ext * st); tr = T * a_
                        L_[0] += tr * (ls * 1.02 + am * .19 + gb); L_[1] += tr * (ls * .985 + am * .32 + gb); L_[2] += tr * (ls * .94 + am * .56 + gb * 1.3); T *= 1 - a_; dav += tr * t; wt += tr; t += st
                if wt > 0: hz = np.exp(-(dav / wt) / VC); L_ = L_ * hz + hor * (1 - hz) * wt
                acc += L_ + bg * T
            img[j, i] = acc / spp
    return img


N3 = None
def shot(V, M, C, L, TM, cam, look, size=(452, 678), vfov=60, sun=(40, 40), base=1000., vis=110000., detail=1.0, spp=1, sea=(.006, .066, .165), zen=(.025, .13, .42), hor=(.40, .63, .88), dens=.05):
    global N3
    if N3 is None: N3 = noise3()
    a, e = np.radians(sun); S = np.array([np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)])
    im = render(V, M, C, L, TM, N3, size[0], size[1], np.array(cam, float), np.radians(look[0]), np.radians(look[1]), np.tan(np.radians(vfov / 2)), S, base, float(TM.max()) + 40, np.array(sea), np.array(zen), np.array(hor), vis, detail, spp, TM, L / TM.shape[0], dens)
    return Image.fromarray(tone(im))
