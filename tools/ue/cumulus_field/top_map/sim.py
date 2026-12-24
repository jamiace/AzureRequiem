# -*- coding: utf-8 -*-
"""濕對流模擬（求解器借 tools/ue/cloud_les.py）。可中斷續跑：每次最多跑約 100 秒牆鐘時間，存檔後離開。
用法：python3 sim.py <個案> <模擬分鐘> [牆鐘秒數]；個案見 CASES。"""
import os, sys, time
sys.argv, ARG = sys.argv[:1], sys.argv[1:]      # cloud_les 會讀 argv
import numpy as np, numba
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')); import cloud_les as cl
from scipy import fft
D = os.path.join(os.environ.get('AZR_TOP_DIR', '.'), 'sim', ''); F = np.float32
# n nz dx dz 種子 | 逆溫高 ztop、雲層濕度 qc（逆溫下緣）、不穩定度 gam(K/km)、地面加熱 H、水氣 E、斑塊尺度 k0（域內幾個）、斑塊強度 A、風切 sh
CASES = dict(
    # 雲海：雲層本來就飽和、條件不穩定，水氣布局決定哪裡濃哪裡空；雲頂輻射冷卻讓它翻滾
    seaA=dict(n=256, nz=50, dx=100., dz=80., seed=11, zt=2600, qc=0, gam=4.6, H=.012, E=6e-5, k0=2.2, A=1.0, sh=4., sat=-.5, lay=.7, zl=1500., zs=450., F0=50.),
    seaB=dict(n=256, nz=44, dx=60., dz=60., seed=12, zt=2100, qc=0, gam=4.6, H=.012, E=6e-5, k0=2.0, A=.9, sh=3., sat=-.4, lay=.6, zl=1250., zs=330., F0=50.),
    big=dict(n=256, nz=44, dx=100., dz=80., seed=1, zt=2700, qc=8.6, gam=3.9, H=.020, E=9e-5, k0=2.0, A=1.1, sh=5.),
    mid=dict(n=256, nz=40, dx=80., dz=70., seed=2, zt=2000, qc=10.6, gam=4.0, H=.015, E=8e-5, k0=2.5, A=.8, sh=3.),
    low=dict(n=256, nz=36, dx=60., dz=60., seed=3, zt=1500, qc=12.2, gam=4.0, H=.012, E=7e-5, k0=2.5, A=.7, sh=5.),
)


@numba.njit(parallel=True, fastmath=True)
def radcool(ql, ht, rho, dz, F0, kap):
    nz, ny, nx = ql.shape
    for j in numba.prange(ny):
        for i in range(nx):
            up = 1.0
            for k in range(nz - 1, -1, -1):
                dn = up * np.exp(-kap * rho[k] * ql[k, j, i] * dz); ht[k, j, i] -= F0 * (up - dn) / (rho[k] * 1004. * dz); up = dn


class S(cl.Les):
    def __init__(s, C):
        super().__init__(C['n'], C['nz'], C['dx'], C['dz']); z, zt = s.z, C['zt']; s.C = C
        hi = 299 + C['gam'] * (zt - 600) / 1000
        s.h0 = np.interp(z, [0, 600, zt, zt + 400, 6000], [299, 299, hi, hi + 6.5, hi + 18]); s.q0 = np.interp(z, [0, 600, zt, zt + 400, 6000], [15.8, 15.3, C['qc'], C['qc'] * .55, 1.0]) * 1e-3
        s.ug = np.interp(z, [0, 600, 3500], [-C['sh'] * .3, 0, C['sh']]); s.vg = s.ug * .2

        if 'sat' in C:
            T = s.h0 * s.ex; es = 611.2 * np.exp(17.67 * (T - 273.15) / (T - 29.65)); qs = .622 * es / (s.p - .378 * es)
            w = np.interp(z, [500, 900, zt, zt + 300], [0, 1, 1, 0]); qa = np.minimum(15.3e-3, qs + C['sat'] * 1e-3); s.q0 = np.where(z < 600, 15.3e-3, qa * w + (1 - w) * np.where(z < 1500, 15.3e-3, qs * .45)); s.wq = w

    def start(s):
        r = np.random.default_rng(s.C['seed']); super().start(r); n = s.n; C = s.C
        k = np.hypot(fft.fftfreq(n)[:, None], fft.rfftfreq(n)[None]) * n; a = fft.rfft2(r.normal(size=(n, n)))
        m = fft.irfft2(a * np.exp(-((k - C['k0']) / 1.1) ** 2) + .35 * a * np.exp(-((k - 3 * C['k0']) / 3) ** 2), s=(n, n)); m /= m.std()
        s.hot = np.clip(1 + C['A'] * m, .03, 4.); s.t = 0.0
        if 'lay' in C:
            s.m = np.clip(m, -2.2, 2.4).astype(F); s.q = s.tgt().copy(); z = s.z; w = ((z > 500) & (z < C['zt']))[:, None, None]
            K = np.sqrt(k[None] ** 2 + (fft.fftfreq(s.nz)[:, None, None] * n) ** 2); K[0, 0, 0] = 1
            e = fft.irfftn(fft.rfftn(r.normal(size=(s.nz, n, n)).astype(F)) * (K ** -1.7 * (K > 5)), s=(s.nz, n, n)); e /= e.std(); s.h += (.35 * e * w).astype(F); s.q += (.25e-3 * e * w).astype(F)

    def tgt(s):
        if not hasattr(s, '_t'):
            C = s.C; z = s.z[:, None, None]; zl = C['zl'] + C['zs'] * s.m[None]; f = np.clip((z - zl) / 500, 0, 1) * np.clip((z - 700) / 300, 0, 1)
            s._t = (s.q0[:, None, None] * (1 - .38 * f) + s.wq[:, None, None] * C['lay'] * 1e-3 * s.m).astype(F)
        return s._t

    def step(s, tn, ql):
        N = "uvwhq"; a0 = [getattr(s, n).copy() for n in N]
        cfl = max(np.abs(s.u).max() / s.dx, np.abs(s.v).max() / s.dx, np.abs(s.w).max() / s.dz); dt = min(12., .8 / max(cfl, 1e-6))
        for c in (1 / 3, 1 / 2, 1.):
            cl.cond(s.h, s.q, ql, s.ex, s.p)
            tv = (s.h.mean((1, 2)) + cl.LV / cl.CP / s.ex * ql.mean((1, 2))) * (1 + .61 * s.q.mean((1, 2)) - 1.61 * ql.mean((1, 2)))
            cl.tend(s.u, s.v, s.w, s.h, s.q, *tn, ql, s.ex, tv.astype(F), s.dx, s.dz)
            tn[3][0] += (s.C['H'] * s.hot / s.dz).astype(F); tn[4][0] += (s.C['E'] * s.hot / s.dz).astype(F)
            if 'F0' in s.C: radcool(ql, tn[3], (s.p / (cl.RD * 285.)).astype(F), s.dz, s.C['F0'], 90.)
            for i, n in enumerate(N): cl.axpy(getattr(s, n), a0[i], tn[i], F(c * dt))
            s.proj()
        zt = s.nz * s.dz; damp = np.clip((s.z - .85 * zt) / (.15 * zt), 0, 1)
        for n, ref, tau in (("u", s.ug, 3600), ("v", s.vg, 3600), ("h", s.h0, 5400), ("q", s.q0, 5400)):
            f = getattr(s, n); f += ((ref - f.mean((1, 2))) * dt / tau).astype(F)[:, None, None]
        if 'lay' in s.C: s.q += (s.tgt() - s.q) * F(dt / 3000.)
        s.w *= (1 - damp * dt / 60)[:, None, None].astype(F); s.t += dt; return dt


def main(case, mins, wall=100., every=5):
    T0 = time.time(); numba.set_num_threads(2); C = CASES[case]; s = S(C); ck = D + case + '_ck.npz'
    if os.path.exists(ck):
        z = np.load(ck); s.t = float(z['t']); s.hot = z['hot']; s.m = z['m']
        for n in 'uvwhq': setattr(s, n, z[n])
    else: s.start()
    tn = [np.empty_like(s.u) for _ in range(5)]; ql = np.zeros_like(s.u); it = 0
    while s.t < mins * 60 and time.time() - T0 < wall:
        o = s.t; s.step(tn, ql); it += 1
        if int(s.t / 60 / every) != int(o / 60 / every):
            cl.cond(s.h, s.q, ql, s.ex, s.p); np.save(D + '%s_%03d.npy' % (case, s.t / 60), (ql * 1e3).astype(np.float16))
    c = ql > 2e-5; print('%s %.1f 分 步 %d w %.1f 雲量 %.2f 頂 %s 底 %s ql %.2f %.0fs' % (case, s.t / 60, it, s.w.max(), c.any(0).mean(), s.z[c.any((1, 2))].max() if c.any() else 0, s.z[c.any((1, 2))].min() if c.any() else 0, ql.max() * 1e3, time.time() - T0), flush=True)
    np.savez(ck, t=s.t, hot=s.hot, m=getattr(s, 'm', 0), **{n: getattr(s, n) for n in 'uvwhq'}); return s.t >= mins * 60


if __name__ == '__main__': main(ARG[0], float(ARG[1]), float(ARG[2]) if len(ARG) > 2 else 100.)
