# -*- coding: utf-8 -*-
"""連片斜向層積雲：把「哪裡密、哪裡空、往哪個方向走」的布局當成水氣分布，交給大氣模擬去長出雲。
  雲頂輻射冷卻讓雲層自己翻成一團一團，風切把邊緣扯開。求解器用 tools/ue/cloud_les.py。數值【提案】
  布局一張 64 km。用法：python sc_les.py <輸出前綴> <布局.npy> [粗網格分鐘] [細網格分鐘] [風切 m/s]"""
import os, sys, time
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import cloud_les as cl
from numba import njit, prange
G, CP, LV, RD, P0 = cl.G, cl.CP, cl.LV, cl.RD, cl.P0
Z0 = 700.0      # 模擬範圍的底（公尺）：雲層以下的混合層不算，省時間


@njit(parallel=True, fastmath=True)
def radcool(ql, ht, rho, dz, F0, kap):
    """長波冷卻：每一柱從雲頂往下，冷卻集中在最上面幾十公尺"""
    nz, ny, nx = ql.shape
    for j in prange(ny):
        for i in range(nx):
            up = 1.0
            for k in range(nz - 1, -1, -1):
                dn = up * np.exp(-kap * rho[k] * ql[k, j, i] * dz)
                ht[k, j, i] -= F0 * (up - dn) / (rho[k] * CP * dz)
                up = dn


class Sc(cl.Les):
    def __init__(s, n, nz, dx, dz, layout, shear):
        super().__init__(n, nz, dx, dz)
        z = s.z + Z0
        s.h0 = np.interp(z, [0, 1750, 1950, 4000], [289.0, 289.35, 294.5, 304.0])
        s.q0 = np.interp(z, [0, 1750, 1950, 4000], [6.15, 5.95, 3.3, 1.5]) * 1e-3
        s.ug = np.interp(z, [700, 2600], [-shear / 2, shear / 2]); s.vg = np.interp(z, [700, 2600], [shear * .12, -shear * .12])
        p = np.empty(nz); pp = 93300.0
        for k in range(nz):
            T = s.h0[k] * (pp / P0) ** (RD / CP); p[k] = pp * np.exp(-G * (dz / 2) / (RD * T)); pp *= np.exp(-G * dz / (RD * T))
        s.p, s.ex = p.astype(np.float32), ((p / P0) ** (RD / CP)).astype(np.float32); s.rho = (p / (RD * 283.0)).astype(np.float32)
        r = layout.shape[0] // n; s.lay = layout.reshape(n, r, n, r).mean((1, 3)).astype(np.float32)
        s.wq = np.interp(z, [700, 1000, 1700, 2000], [1.0, 1.0, 1.0, 0.35]).astype(np.float32)
        s.shear = shear

    def start(s, rng):
        super().start(rng)
        s.q += s.qpert(); s.h += rng.normal(size=s.h.shape).astype(np.float32) * .04

    def qpert(s): return (s.wq[:, None, None] * s.lay[None] * 1e-3).astype(np.float32)

    def run(s, minutes, tag, tau=1500.0):
        t, T0, it = 0.0, time.time(), 0; N = "uvwhq"; tn = [np.empty_like(s.u) for _ in N]; ql = np.zeros_like(s.u)
        zt = s.nz * s.dz; damp = np.clip((s.z - .85 * zt) / (.15 * zt), 0, 1); qp = s.qpert()
        while t < minutes * 60:
            a0 = [getattr(s, n).copy() for n in N]
            cfl = max(np.abs(s.u).max() / s.dx, np.abs(s.v).max() / s.dx, np.abs(s.w).max() / s.dz); dt = min(14.0, 0.8 / max(cfl, 1e-6))
            for c in (1 / 3, 1 / 2, 1.0):
                cl.cond(s.h, s.q, ql, s.ex, s.p)
                tv = (s.h.mean((1, 2)) + LV / CP / s.ex * ql.mean((1, 2))) * (1 + .61 * s.q.mean((1, 2)) - 1.61 * ql.mean((1, 2)))
                cl.tend(s.u, s.v, s.w, s.h, s.q, *tn, ql, s.ex, tv.astype(np.float32), s.dx, s.dz)
                radcool(ql, tn[3], s.rho, s.dz, 55.0, 90.0)
                tn[3][0] += np.float32(0.02 / s.dz)
                for i, n in enumerate(N): cl.axpy(getattr(s, n), a0[i], tn[i], np.float32(c * dt))
                s.proj()
            for n, ref, ta in (("u", s.ug, 1800), ("v", s.vg, 1800), ("h", s.h0, 3600)):
                f = getattr(s, n); f += ((ref - f.mean((1, 2))) * dt / ta).astype(np.float32)[:, None, None]
            s.q += ((s.q0.astype(np.float32)[:, None, None] + qp) - s.q) * np.float32(dt / tau)      # 布局：水氣慢慢拉回「這裡該密、那裡該空」
            s.w *= (1 - damp * dt / 60)[:, None, None].astype(np.float32)
            t += dt; it += 1
            if it % 20 == 0:
                c = ql > 1e-5; print("%s %5.1f 分 dt %.1f w %.1f 雲量 %.2f 雲底頂 %s 雲水 %.2f（%.0f 秒）" % (tag, t / 60, dt, s.w.max(), c.any(0).mean(), (s.z[c.any((1, 2))][[0, -1]] + Z0) if c.any() else 0, ql.max() * 1e3, time.time() - T0), flush=True)
        cl.cond(s.h, s.q, ql, s.ex, s.p); return ql


if __name__ == "__main__":
    out, lay = sys.argv[1], np.load(sys.argv[2]); m1 = float(sys.argv[3]); m2 = float(sys.argv[4]); sh = float(sys.argv[5]) if len(sys.argv) > 5 else 8.0
    n = lay.shape[0] // 2; dx = 64000.0 / n
    a = Sc(n, 36, dx, 50.0, lay, sh); a.start(np.random.default_rng(5)); ql = a.run(m1, "粗")
    np.savez(out + "_c.npz", ql=ql, h=a.h, q=a.q, ex=a.ex, p=a.p)
    if m2 > 0:
        b = Sc(2 * n, 72, dx / 2, 25.0, lay, sh); b.refine(a); ql = b.run(m2, "細"); np.savez(out + "_f.npz", ql=ql, h=b.h, q=b.q, ex=b.ex, p=b.p)
