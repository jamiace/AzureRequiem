"""用物理算出積雲（簡化的大氣大渦模擬）：海面加熱 → 熱氣上升 → 到凝結高度變成雲 → 放熱繼續長 → 混進乾空氣消散。
雲底大致同高、頂部翻滾、大小分布、順風排列、碎邊都是算出來的，不是擺出來的。全部自己算，沒有外部素材。需要 numba、scipy。
用法：python tools/ue/cloud_les.py <輸出.npz> [粗網格分鐘] [細網格分鐘] [wide]
方程：Boussinesq、三階迎風（隱式次網格）、RK3、FFT＋三對角解壓力；凝結用飽和調整（瞬間平衡）；不算降雨。數值【提案】"""
import sys, time
import numpy as np
from numba import njit, prange
from scipy import fft

WIDE = len(sys.argv) > 4 and sys.argv[4] == "wide"
G, CP, LV, RD, P0 = 9.81, 1004.0, 2.5e6, 287.0, 1.0e5


F = np.float32
C2, C5, C6, CT, CH, C0, C1 = F(2), F(5), F(1 / 6), F(1 / 3), F(.5), F(0), F(1)


@njit(inline="always", fastmath=True)
def up3(a, b, c, d, v):
    return v * C6 * ((C2 * c + C5 * b - a) if v > C0 else (C2 * b + C5 * c - d))


@njit(inline="always", fastmath=True)
def kor(a, b, c, d, v):
    p = v > C0
    x = b - a if p else c - d; y = c - b if p else b - c; q = b if p else c
    r = y / (x if abs(x) > F(1e-12) else F(1e-12))
    return v * (q + CH * max(C0, min(C2 * r, min((C1 + C2 * r) * CT, C2))) * x)


@njit(parallel=True, fastmath=True)
def tend(u, v, w, h, q, ut, vt, wt, ht, qt, ql, exn, thv0, dx, dz):
    nz, ny, nx = u.shape
    ix, iz = np.float32(1 / dx), np.float32(1 / dz)
    for k in prange(nz):
        K = (max(k - 2, 0), max(k - 1, 0), k, min(k + 1, nz - 1), min(k + 2, nz - 1))
        fl = np.empty((5, nx), np.float32)
        for j in range(ny):
            j2, j1, J1, J2 = (j - 2) % ny, (j - 1) % ny, (j + 1) % ny, (j + 2) % ny
            for i in range(nx):
                i2, i1, I1, I2 = (i - 2) % nx, (i - 1) % nx, (i + 1) % nx, (i + 2) % nx
                # ---- 純量：每格的 6 個面
                wt_ = w[k + 1, j, i] if k + 1 < nz else np.float32(0)
                for s in range(2):
                    a = h if s == 0 else q; t = ht if s == 0 else qt
                    fw = kor(a[k, j, i2], a[k, j, i1], a[k, j, i], a[k, j, I1], u[k, j, i]); fe = kor(a[k, j, i1], a[k, j, i], a[k, j, I1], a[k, j, I2], u[k, j, I1])
                    fs = kor(a[k, j2, i], a[k, j1, i], a[k, j, i], a[k, J1, i], v[k, j, i]); fn = kor(a[k, j1, i], a[k, j, i], a[k, J1, i], a[k, J2, i], v[k, J1, i])
                    fb = kor(a[K[0], j, i], a[K[1], j, i], a[k, j, i], a[K[3], j, i], w[k, j, i]) if k else np.float32(0)
                    ft = kor(a[K[1], j, i], a[k, j, i], a[K[3], j, i], a[K[4], j, i], wt_) if k + 1 < nz else np.float32(0)
                    t[k, j, i] = -(fe - fw + fn - fs) * ix - (ft - fb) * iz
                # ---- u（在 x 面上）
                a = u
                uw, ue = CH * (u[k, j, i1] + u[k, j, i]), CH * (u[k, j, i] + u[k, j, I1]); vs, vn = CH * (v[k, j, i1] + v[k, j, i]), CH * (v[k, J1, i1] + v[k, J1, i])
                wb = CH * (w[k, j, i1] + w[k, j, i]); wu = CH * (w[k + 1, j, i1] + w[k + 1, j, i]) if k + 1 < nz else C0
                ut[k, j, i] = -(up3(a[k, j, i1], a[k, j, i], a[k, j, I1], a[k, j, I2], ue) - up3(a[k, j, i2], a[k, j, i1], a[k, j, i], a[k, j, I1], uw)
                                + up3(a[k, j1, i], a[k, j, i], a[k, J1, i], a[k, J2, i], vn) - up3(a[k, j2, i], a[k, j1, i], a[k, j, i], a[k, J1, i], vs)) * ix \
                              - (up3(a[K[1], j, i], a[k, j, i], a[K[3], j, i], a[K[4], j, i], wu) - up3(a[K[0], j, i], a[K[1], j, i], a[k, j, i], a[K[3], j, i], wb)) * iz
                a = v
                uw, ue = CH * (u[k, j1, i] + u[k, j, i]), CH * (u[k, j1, I1] + u[k, j, I1]); vs, vn = CH * (v[k, j1, i] + v[k, j, i]), CH * (v[k, j, i] + v[k, J1, i])
                wb = CH * (w[k, j1, i] + w[k, j, i]); wu = CH * (w[k + 1, j1, i] + w[k + 1, j, i]) if k + 1 < nz else C0
                vt[k, j, i] = -(up3(a[k, j, i1], a[k, j, i], a[k, j, I1], a[k, j, I2], ue) - up3(a[k, j, i2], a[k, j, i1], a[k, j, i], a[k, j, I1], uw)
                                + up3(a[k, j1, i], a[k, j, i], a[k, J1, i], a[k, J2, i], vn) - up3(a[k, j2, i], a[k, j1, i], a[k, j, i], a[k, J1, i], vs)) * ix \
                              - (up3(a[K[1], j, i], a[k, j, i], a[K[3], j, i], a[K[4], j, i], wu) - up3(a[K[0], j, i], a[K[1], j, i], a[k, j, i], a[K[3], j, i], wb)) * iz
                if k == 0:
                    wt[k, j, i] = 0
                    continue
                a = w; m = k - 1
                uw, ue = CH * (u[m, j, i] + u[k, j, i]), CH * (u[m, j, I1] + u[k, j, I1]); vs, vn = CH * (v[m, j, i] + v[k, j, i]), CH * (v[m, J1, i] + v[k, J1, i])
                wb, wu = CH * (w[m, j, i] + w[k, j, i]), CH * (w[k, j, i] + (w[k + 1, j, i] if k + 1 < nz else np.float32(0)))
                ad = -(up3(a[k, j, i1], a[k, j, i], a[k, j, I1], a[k, j, I2], ue) - up3(a[k, j, i2], a[k, j, i1], a[k, j, i], a[k, j, I1], uw)
                       + up3(a[k, j1, i], a[k, j, i], a[k, J1, i], a[k, J2, i], vn) - up3(a[k, j2, i], a[k, j1, i], a[k, j, i], a[k, J1, i], vs)) * ix \
                     - (up3(a[m, j, i], a[k, j, i], a[K[3], j, i], a[K[4], j, i], wu) - up3(a[K[0], j, i], a[m, j, i], a[k, j, i], a[K[3], j, i], wb)) * iz
                b = C0
                for o in range(2):
                    kk = k - o
                    th = h[kk, j, i] + F(LV / CP) / exn[kk] * ql[kk, j, i]
                    b += CH * F(G) * (th * (C1 + F(0.61) * q[kk, j, i] - F(1.61) * ql[kk, j, i]) / thv0[kk] - C1)
                wt[k, j, i] = ad + b


@njit(parallel=True, fastmath=True)
def cond(h, q, ql, exn, prs):
    """飽和調整：總水量超過這個溫度裝得下的，就變成雲水"""
    nz, ny, nx = h.shape
    for k in prange(nz):
        for j in range(ny):
            for i in range(nx):
                Tl = h[k, j, i] * exn[k]; T = Tl; l = 0.0
                for _ in range(4):
                    es = 611.2 * np.exp(17.67 * (T - 273.15) / (T - 29.65)); qs = 0.622 * es / (prs[k] - 0.378 * es)
                    g = LV * LV * qs / (CP * 461.5 * T * T)
                    l = max(0.0, l + (q[k, j, i] - l - qs) / (1 + g))
                    T = Tl + LV / CP * l
                    if l == 0.0: break
                ql[k, j, i] = l


@njit(parallel=True, fastmath=True)
def tri(r, lam, dz):
    nz, ny, nx = r.shape; a = np.float32(1 / (dz * dz))
    for j in prange(ny):
        c = np.empty((nz, nx), np.float32)
        for i in range(nx):
            b = -a + lam[j, i] - (a if (i == 0 and j == 0) else np.float32(0))
            c[0, i] = a / b; r[0, j, i] /= b
        for k in range(1, nz):
            d = np.float32(-2) * a if k < nz - 1 else -a
            for i in range(nx):
                m = np.float32(1) / (d + lam[j, i] - a * c[k - 1, i])
                c[k, i] = a * m; r[k, j, i] = (r[k, j, i] - a * r[k - 1, j, i]) * m
        for k in range(nz - 2, -1, -1):
            for i in range(nx):
                r[k, j, i] -= c[k, i] * r[k + 1, j, i]


@njit(parallel=True, fastmath=True)
def div(u, v, w, d, dx, dz):
    nz, ny, nx = u.shape
    for k in prange(nz):
        for j in range(ny):
            for i in range(nx):
                d[k, j, i] = (u[k, j, (i + 1) % nx] - u[k, j, i] + v[k, (j + 1) % ny, i] - v[k, j, i]) / dx + ((w[k + 1, j, i] if k + 1 < nz else 0) - w[k, j, i]) / dz


@njit(parallel=True, fastmath=True)
def corr(u, v, w, p, dx, dz):
    nz, ny, nx = u.shape
    for k in prange(nz):
        for j in range(ny):
            for i in range(nx):
                u[k, j, i] -= (p[k, j, i] - p[k, j, i - 1]) / dx; v[k, j, i] -= (p[k, j, i] - p[k, j - 1, i]) / dx
                if k: w[k, j, i] -= (p[k, j, i] - p[k - 1, j, i]) / dz


@njit(parallel=True, fastmath=True)
def axpy(o, a, t, s):
    for k in prange(o.shape[0]): o[k] = a[k] + s * t[k]


class Les:
    def __init__(s, n, nz, dx, dz):
        s.n, s.nz, s.dx, s.dz = n, nz, dx, dz
        z = (np.arange(nz) + .5) * dz; s.z = z
        # 午後的海上：600 m 以下混合均勻、往上到 2.6 km 有條件不穩定（濃積雲長得起來）、上面有逆溫蓋住【提案；形式同 BOMEX 類的積雲個案】
        if WIDE:      # 矮而寬：雲層更潮濕（雲不容易乾掉、連成片）、逆溫壓在 2 km（長不高，頂往旁邊攤）
            s.h0 = np.interp(z, [0, 600, 1900, 2400, 6000], [299.0, 299.0, 303.6, 311.0, 325.0]); s.q0 = np.interp(z, [0, 600, 1900, 2400, 6000], [15.6, 15.0, 10.6, 5.0, 1.0]) * 1e-3
        else:
            s.h0 = np.interp(z, [0, 600, 2500, 3000, 6000], [299.0, 299.0, 305.9, 312.0, 324.0]); s.q0 = np.interp(z, [0, 600, 2500, 3000, 6000], [15.6, 15.0, 7.9, 3.5, 1.0]) * 1e-3
        s.ug = np.interp(z, [0, 600, 5000], [-1.5, 0.0, 4.0]); s.vg = np.interp(z, [0, 600, 5000], [0.4, 0.0, 0.8])      # 風隨高度變（雲會往一邊斜）；扣掉平均風，雲自己的移動由遊戲的風做
        p = np.empty(nz); pp = 101500.0
        for k in range(nz):
            T = s.h0[k] * (pp / P0) ** (RD / CP); p[k] = pp * np.exp(-G * (dz / 2) / (RD * T)); pp *= np.exp(-G * dz / (RD * T))
        s.p, s.ex = p.astype(np.float32), ((p / P0) ** (RD / CP)).astype(np.float32)
        k = 2 * np.pi * fft.fftfreq(n); kr = 2 * np.pi * fft.rfftfreq(n)
        s.lam = (((2 * np.cos(k)[:, None] - 2) + (2 * np.cos(kr)[None] - 2)) / dx ** 2).astype(np.float32)

    def start(s, rng):
        sh = (s.nz, s.n, s.n); f = lambda a: np.broadcast_to(a[:, None, None], sh).astype(np.float32).copy()
        s.u, s.v, s.w, s.h, s.q = f(s.ug), f(s.vg), np.zeros(sh, np.float32), f(s.h0), f(s.q0)
        lo = s.z < 700
        s.h[lo] += rng.normal(size=(lo.sum(), s.n, s.n)).astype(np.float32) * .15; s.q[lo] += rng.normal(size=(lo.sum(), s.n, s.n)).astype(np.float32) * 4e-5
        # 海溫有大片的冷暖不同 → 雲成群、群和群中間留空
        a = fft.rfft2(rng.normal(size=(s.n, s.n))); k = np.hypot(fft.fftfreq(s.n)[:, None], fft.rfftfreq(s.n)[None]) * s.n
        m = fft.irfft2(a * np.exp(-((k - 2.2) / 1.3) ** 2), s=(s.n, s.n)); s.hot = np.clip(1 + 0.9 * m / m.std(), 0.05, 3.2)

    def refine(s, o):
        up = lambda a: np.repeat(np.repeat(np.repeat(a, 2, 0), 2, 1), 2, 2)
        for n in "uvwhq": setattr(s, n, up(getattr(o, n))[:s.nz])
        s.hot = np.repeat(np.repeat(o.hot, 2, 0), 2, 1); s.w[0] = 0; s.proj()

    def proj(s):
        d = np.empty_like(s.u); div(s.u, s.v, s.w, d, s.dx, s.dz)
        r = fft.rfft2(d, workers=-1).astype(np.complex64); tri(r, s.lam, s.dz)
        corr(s.u, s.v, s.w, fft.irfft2(r, s=(s.n, s.n), workers=-1).astype(np.float32), s.dx, s.dz)

    def run(s, minutes, tag, snap=None, every=10):
        t, T0, it = 0.0, time.time(), 0; N = "uvwhq"; tn = [np.empty_like(s.u) for _ in N]; ql = np.zeros_like(s.u)
        damp = np.clip((s.z - .82 * s.nz * s.dz) / (.18 * s.nz * s.dz), 0, 1)
        while t < minutes * 60:
            a0 = [getattr(s, n).copy() for n in N]
            cfl = max(np.abs(s.u).max() / s.dx, np.abs(s.v).max() / s.dx, np.abs(s.w).max() / s.dz); dt = min(12.0, 0.75 / max(cfl, 1e-6))
            for c in (1 / 3, 1 / 2, 1.0):
                cond(s.h, s.q, ql, s.ex, s.p)
                tv = (s.h.mean((1, 2)) + LV / CP / s.ex * ql.mean((1, 2))) * (1 + .61 * s.q.mean((1, 2)) - 1.61 * ql.mean((1, 2)))
                tend(s.u, s.v, s.w, s.h, s.q, *tn, ql, s.ex, tv.astype(np.float32), s.dx, s.dz)
                tn[3][0] += (0.012 * s.hot / s.dz).astype(np.float32); tn[4][0] += (6.5e-5 * s.hot / s.dz).astype(np.float32)      # 海面給的熱與水氣
                for i, n in enumerate(N): axpy(getattr(s, n), a0[i], tn[i], np.float32(c * dt))
                s.proj()
            # 大尺度：平均風、溫度、水氣慢慢拉回原本的剖面；最上面吸收波動
            for n, ref, tau in (("u", s.ug, 3600), ("v", s.vg, 3600), ("h", s.h0, 7200), ("q", s.q0, 7200)):
                f = getattr(s, n); f += ((ref - f.mean((1, 2))) * dt / tau).astype(np.float32)[:, None, None]
            s.w *= (1 - damp * dt / 60)[:, None, None].astype(np.float32)
            t += dt; it += 1
            if snap and int(t / 60 / every) != int((t - dt) / 60 / every):
                np.savez(snap % int(t / 60), ql=ql, h=s.h, q=s.q, ex=s.ex, p=s.p)
            if it % 60 == 0:
                c = ql > 1e-5; print("%s %5.1f 分 dt %.1f w %.1f 雲量 %.2f 雲頂 %.0f m 雲水 %.2f g/kg（%.0f 秒）" % (tag, t / 60, dt, s.w.max(), c.any(0).mean(), s.z[c.any((1, 2))].max() if c.any() else 0, ql.max() * 1e3, time.time() - T0), flush=True)
        cond(s.h, s.q, ql, s.ex, s.p); return ql


if __name__ == "__main__":
    out, m1, m2 = sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 150, float(sys.argv[3]) if len(sys.argv) > 3 else 25
    a = Les(256, 48, 100.0, 100.0); a.start(np.random.default_rng(1223)); a.run(m1, "粗", out.replace(".npz", "_c%02d.npz"))
    if m2 > 0:
        b = Les(512, 96, 50.0, 50.0); b.refine(a); ql = b.run(m2, "細", out.replace(".npz", "_f%02d.npz"), 4); np.savez(out, ql=ql, h=b.h, q=b.q, ex=b.ex, p=b.p)
