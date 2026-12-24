# -*- coding: utf-8 -*-
"""算一場真的雷雨雲（2026-12-24【提案】）：濕空氣上升、凝結放熱、撞到對流層頂後順著高空風攤成鐵砧。
  非彈性近似＋凝結（總水量、液態水位溫兩個守恆量）、半拉格朗日（MacCormack）平流、壓力用 FFT＋三對角解。
  用法：python sim_storm.py <輸出資料夾> <格子 m> <模擬分鐘> [種子]；每 5 分鐘存一份 q_XXX.npy（雲水 g/kg，z,y,x）與預覽"""
import sys, os, time
import numpy as np, numba as nb
from scipy import fft as sf
from PIL import Image
OUT, D, MIN = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]); SEED = int(sys.argv[4]) if len(sys.argv) > 4 else 1
LX, LY, LZ = 50000.0, 35000.0, 16500.0
good = lambda v: sf.next_fast_len(int(round(v)), real=True)
NX, NY, NZ = good(LX / D), good(LY / D), int(LZ / D); LX, LY = NX * D, NY * D; os.makedirs(OUT, exist_ok=True)
g, cp, Rd, Lv, P0 = 9.81, 1004.0, 287.0, 2.5e6, 1e5
z = (np.arange(NZ) + .5) * D
# 大氣：底下 900 m 混合均勻，往上條件不穩定，12.2 km 以上很穩（對流層頂）
th0 = np.where(z < 900, 300.0, np.where(z < 12200, 300 + (343 - 300) * ((np.maximum(z, 900) - 900) / 11300) ** 1.18, 343 * np.exp(g / (cp * 213.0) * (z - 12200))))
Pi = np.empty(NZ); p = 1.0
for k in range(NZ): p -= g * (D if k else D / 2) / (cp * th0[k]); Pi[k] = p
T0 = th0 * Pi; pr = P0 * Pi ** (cp / Rd); rho = pr / (Rd * T0); rho /= rho[0]
def qsat(T, p): es = np.where(T > 258, 610.8 * np.exp(17.27 * (T - 273.15) / (T - 35.85)), 610.8 * np.exp(21.87 * (T - 273.15) / (T - 7.65))); return .622 * es / np.maximum(p - .378 * es, 100)
RH = np.interp(z, [0, 900, 1400, 4000, 8000, 12000, 17000], [.71, .775, .61, .58, .50, .50, .10]); qv0 = np.minimum(RH * qsat(T0, pr), .0166)
# 高空風：往 −x 吹，越高越強（減掉風暴自己移動的速度）
U0 = np.interp(z, [0, 1500, 5000, 9500, 12500, 17000], [4.0, 3.0, 0.0, -9.0, -24.0, -16.0]); V0 = np.interp(z, [0, 2000, 8000, 17000], [-2.0, 0.0, 1.0, 1.0])
f4 = np.float32; Uz, Vz, Tz, Qz, Ez, Pz, Rz = [a.astype(f4) for a in (U0, V0, th0, qv0, Pi, pr, rho)]; Rf = np.concatenate([[rho[0]], (rho[1:] + rho[:-1]) / 2, [rho[-1]]]).astype(f4)

@nb.njit(inline='always', fastmath=True)
def smp(F, x, y, zz):      # x、y 週期；z 夾住
    nz, ny, nx = F.shape; zz = min(max(zz, 0.0), nz - 1.001); i = int(np.floor(x)); j = int(np.floor(y)); k = int(zz); a = x - i; b = y - j; c = zz - k; i %= nx; j %= ny; i1 = i + 1 if i + 1 < nx else 0; j1 = j + 1 if j + 1 < ny else 0
    A = F[k]; B = F[k + 1]
    p = (A[j, i] * (1 - a) + A[j, i1] * a) * (1 - b) + (A[j1, i] * (1 - a) + A[j1, i1] * a) * b; q = (B[j, i] * (1 - a) + B[j, i1] * a) * (1 - b) + (B[j1, i] * (1 - a) + B[j1, i1] * a) * b
    lo = min(min(A[j, i], A[j, i1]), min(A[j1, i], A[j1, i1]), min(B[j, i], B[j, i1]), min(B[j1, i], B[j1, i1])); hi = max(max(A[j, i], A[j, i1]), max(A[j1, i], A[j1, i1]), max(B[j, i], B[j, i1]), max(B[j1, i], B[j1, i1]))
    return p * (1 - c) + q * c, lo, hi

@nb.njit(inline='always', fastmath=True)
def sm(F, x, y, zz):
    nz, ny, nx = F.shape; zz = min(max(zz, 0.0), nz - 1.001); i = int(np.floor(x)); j = int(np.floor(y)); k = int(zz); a = x - i; b = y - j; c = zz - k
    if i < 0: i += nx
    elif i >= nx: i -= nx
    if j < 0: j += ny
    elif j >= ny: j -= ny
    i1 = i + 1 if i + 1 < nx else 0; j1 = j + 1 if j + 1 < ny else 0
    return ((F[k, j, i] * (1 - a) + F[k, j, i1] * a) * (1 - b) + (F[k, j1, i] * (1 - a) + F[k, j1, i1] * a) * b) * (1 - c) + ((F[k + 1, j, i] * (1 - a) + F[k + 1, j, i1] * a) * (1 - b) + (F[k + 1, j1, i] * (1 - a) + F[k + 1, j1, i1] * a) * b) * c

@nb.njit(parallel=True, fastmath=True)
def adv(F, U, V, W, r, ox, oy, oz, G, H):
    """F 存在 (i+ox, j+oy, k+oz)（格心 = .5）；r = dt/D。來回各一次修正誤差，再夾在鄰居之間"""
    nz, ny, nx = F.shape
    for s in (0, 1):
        S = F if s == 0 else G; O = G if s == 0 else H; d = r if s == 0 else -r
        for k in nb.prange(nz):
            for j in range(ny):
                for i in range(nx):
                    x, y, w = i + ox, j + oy, k + oz
                    u = sm(U, x, y - .5, w - .5); v = sm(V, x - .5, y, w - .5); q = sm(W, x - .5, y - .5, w)
                    a, b, c = x - .5 * d * u, y - .5 * d * v, w - .5 * d * q
                    u = sm(U, a, b - .5, c - .5); v = sm(V, a - .5, b, c - .5); q = sm(W, a - .5, b - .5, c)
                    O[k, j, i] = sm(S, x - d * u - ox, y - d * v - oy, w - d * q - oz)
    R = np.empty_like(F)
    for k in nb.prange(nz):
        for j in range(ny):
            for i in range(nx):
                x, y, w = i + ox, j + oy, k + oz
                u = sm(U, x, y - .5, w - .5); v = sm(V, x - .5, y, w - .5); q = sm(W, x - .5, y - .5, w)
                a, b, c = x - .5 * r * u, y - .5 * r * v, w - .5 * r * q
                u = sm(U, a, b - .5, c - .5); v = sm(V, a - .5, b, c - .5); q = sm(W, a - .5, b - .5, c)
                _, lo, hi = smp(F, x - r * u - ox, y - r * v - oy, w - r * q - oz)
                R[k, j, i] = min(max(G[k, j, i] + .5 * (F[k, j, i] - H[k, j, i]), lo), hi)
    return R

@nb.njit(parallel=True, fastmath=True)
def thermo(TL, Q, C, B, dt, Tz, Qz, Ez, Pz):
    nz, ny, nx = TL.shape
    for k in nb.prange(nz):
        for j in range(ny):
            for i in range(nx):
                qt = Q[k, j, i]; tl = TL[k, j, i] * Ez[k]; ql = C[k, j, i]; T = tl + 2490.0 * ql
                for n in range(4):
                    if T > 258: es = 610.8 * np.exp(17.27 * (T - 273.15) / (T - 35.85)); L = 2490.0
                    else: es = 610.8 * np.exp(21.87 * (T - 273.15) / (T - 7.65)); L = 2820.0
                    qs = .622 * es / max(Pz[k] - .378 * es, 100.0); f = max(qt - qs, 0.0); T = T + (tl + L * f - T) / (1 + (L * L * qs / (461.0 * T * T) * 0.4 if f > 0 else 0.0))
                ql = f; C[k, j, i] = ql
                if ql > .0014:      # 太多水就下成雨掉走
                    d = (ql - .0014) * min(1.0, dt / 500.0); Q[k, j, i] = qt - d; TL[k, j, i] += L * d / Ez[k] * 1.0
                th = T / Ez[k]; B[k, j, i] = 9.81 * ((th - Tz[k]) / Tz[k] + .61 * (qt - ql - Qz[k]) - ql)

@nb.njit(parallel=True, fastmath=True)
def tri(F, lam, R, Rf, D):
    nz, ny, nx = F.shape
    for j in nb.prange(ny):
        for i in range(nx):
            l = lam[j, i]; c = np.empty(nz, np.float64); d = np.empty(nz, np.complex128)
            for k in range(nz):
                a = Rf[k] / D ** 2 if k else 0.0; e = Rf[k + 1] / D ** 2 if k < nz - 1 else 0.0; b = -(a + e) - R[k] * l - (1e-9 if l == 0 and k == 0 else 0.0)
                m = b - (a * c[k - 1] if k else 0.0); c[k] = e / m; d[k] = (F[k, j, i] - (a * d[k - 1] if k else 0.0)) / m
            F[nz - 1, j, i] = d[nz - 1]
            for k in range(nz - 2, -1, -1): d[k] -= c[k] * d[k + 1]; F[k, j, i] = d[k]
lam = ((2 - 2 * np.cos(2 * np.pi * np.fft.fftfreq(NY)))[:, None] + (2 - 2 * np.cos(2 * np.pi * np.fft.rfftfreq(NX)))[None]) / D ** 2

def project(U, V, W):
    dv = Rz[:, None, None] * (np.roll(U, -1, 2) - U + np.roll(V, -1, 1) - V) / D; rw = Rf[:, None, None] * W; dv += (rw[1:] - rw[:-1]) / D
    F = sf.rfft2(dv, axes=(1, 2), workers=-1).astype(np.complex64); tri(F, lam, Rz, Rf, D); p = sf.irfft2(F, (NY, NX), axes=(1, 2), workers=-1).astype(f4)
    U -= (p - np.roll(p, 1, 2)) / D; V -= (p - np.roll(p, 1, 1)) / D; W[1:-1] -= (p[1:] - p[:-1]) / D; W[0] = W[-1] = 0

def preview(C, fn):
    # 從 −y 看過去（側面）與從上看：不透明度＋簡單的左上光
    e = np.clip(C * 1e3 / .25, 0, 1) * .012 * D; t = np.exp(-np.cumsum(e, 1)); a = e * np.concatenate([np.ones_like(t[:, :1]), t[:, :-1]], 1)
    od = np.zeros_like(e); s = e
    for q in range(1, 9): od += np.roll(np.roll(s, -q * 2, 0), q * 2, 2) * 2
    L = .18 + .82 * np.exp(-od * .25); sd = (a * L).sum(1) + t[:, -1] * .25; tt = np.exp(-np.cumsum(e[::-1], 0)); at = e[::-1] * np.concatenate([np.ones_like(tt[:1]), tt[:-1]], 0); tp = (at * L[::-1]).sum(0) + tt[-1] * .25
    im = np.concatenate([np.clip(sd[::-1], 0, 1), np.clip(tp[::-1], 0, 1)], 0); Image.fromarray((im ** .6 * 255).astype(np.uint8)).resize((1200, int(1200 * im.shape[0] / im.shape[1]))).save(fn)

if __name__ == '__main__':
    rng = np.random.default_rng(SEED); one = np.ones((NZ, NY, NX), f4); U = one * Uz[:, None, None]; V = one * Vz[:, None, None]; W = np.zeros((NZ + 1, NY, NX), f4); TL = one * Tz[:, None, None]; Q = one * Qz[:, None, None]; C = np.zeros_like(TL); B = np.zeros_like(TL)
    x = (np.arange(NX) + .5) * D - LX * .68; y = (np.arange(NY) + .5) * D - LY / 2; k1 = int(1400 / D) + 1
    TL[:k1] += rng.normal(0, .06, (k1, NY, NX)).astype(f4); G, H, G1, H1 = np.empty_like(TL), np.empty_like(TL), np.empty_like(W), np.empty_like(W)
    # 熱源：一大團加旁邊一條較弱的（側線），強弱慢慢變；每一輪上衝的位置稍微不同 → 幾個大隆起，不是滿身小球
    src = [(0, 0, 3300, 1.0, 0, 60), (4300, -2600, 1900, .75, 8, 60), (7600, -5200, 1500, .6, 14, 60), (-2500, 2600, 1900, .6, 10, 60), (10500, -7600, 1200, .5, 20, 60)]; Yg, Xg = np.meshgrid(y, x, indexing='ij'); t, step, nxt, tw = 0.0, 0, 5.0, time.time(); nb.set_num_threads(28)
    while t < MIN * 60:
        vm = max(float(np.abs(W).max()), 20.0); dt = min(2.9 * D / vm, 8.0, 5.5 * D / 94); m = t / 60; S = np.zeros((NY, NX), f4)
        for i, (a, b, r, s, m0, m1) in enumerate(src):
            if m0 <= m < m1: aa, bb = a + r * .35 * np.sin(m / 7 + i * 2), b + r * .35 * np.cos(m / 9 + i); S += (s * (.72 + .28 * np.sin(m / 4.5 + i * 1.7)) * np.exp(-((Xg - aa) ** 2 + (Yg - bb) ** 2) / r ** 2)).astype(f4)
        pz = np.exp(-((z[:k1] - 500) / 520) ** 2).astype(f4)[:, None, None]; TL[:k1] += pz * S * (.0125 * dt); Q[:k1] += pz * S * (1.0e-5 * dt)
        U1 = adv(U, U, V, W, dt / D, 0., .5, .5, G, H); V1 = adv(V, U, V, W, dt / D, .5, 0., .5, G, H); W1 = adv(W, U, V, W, dt / D, .5, .5, 0., G1, H1); TL = adv(TL, U, V, W, dt / D, .5, .5, .5, G, H); Q = adv(Q, U, V, W, dt / D, .5, .5, .5, G, H);  U, V, W = U1, V1, W1
        thermo(TL, Q, C, B, dt, Tz, Qz, Ez, Pz); W[1:-1] += dt * .5 * (B[1:] + B[:-1])
        sp = np.clip((z - 14500) / 2500, 0, 1).astype(f4)[:, None, None] * dt / 60; W[:-1] *= 1 - np.minimum(sp, .9); TL += (Tz[:, None, None] - TL) * np.minimum(sp, .9)
        ed = np.maximum(np.clip((np.abs(x + LX * .68 - LX / 2) - LX / 2 + 4000) / 4000, 0, 1)[None, :], np.clip((np.abs(y) - LY / 2 + 3000) / 3000, 0, 1)[:, None]).astype(f4)[None] * min(dt / 90, .9)      # 四周慢慢拉回原本的大氣：不會繞一圈跑回來
        for F, z0 in ((U, Uz), (V, Vz), (TL, Tz), (Q, Qz)): F += (z0[:, None, None] - F) * ed
        project(U, V, W); t += dt; step += 1
        if t / 60 >= nxt:
            keep = nxt >= 35 or D > 200
            top = z[(C.max((1, 2)) > 2e-5)]; print('%4.0f 分 %4d 步 上升 %.0f m/s 雲頂 %.1f km 用時 %.0f 秒' % (nxt, step, W.max(), top.max() / 1000 if len(top) else 0, time.time() - tw), flush=True); preview(C, OUT + '/p_%03d.png' % nxt)
            if keep: np.save(OUT + '/q_%03d.npy' % nxt, (C * 1e3).astype(np.float16))
            nxt += 5 if nxt < 35 else 3
