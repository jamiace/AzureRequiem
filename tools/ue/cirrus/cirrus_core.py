# -*- coding: utf-8 -*-
"""卷雲離線小樣的共用零件：可重複的雜訊、順風拖尾、立體取樣與畫圖。只用 CPU。
場的格式和 ue/Shaders/AzrCirrus.ush 相同：tau＝垂直穿過去的光學厚度、h＝高低起伏（m）、th＝厚度（m）。"""
import numpy as np, numba as nb
from scipy import ndimage as nd, fft as sf

KM = 64.0      # 一張圖代表幾公里（ue_雲資料規格.md 第 1 種）


def spec(n, seed, lo, hi, slope, ax=1.0, km=KM):
    """可重複的雜訊（平均 0、標準差 1）。lo～hi＝波長範圍（km），slope＝越大越平順，ax＝順風（x）方向拉長幾倍"""
    r = np.random.default_rng(seed); m = min(n, 2048); w = sf.rfft2(r.normal(size=(m, m)).astype(np.float32), workers=4)
    if n > m:      # 大圖沿用小圖的大塊，只多出更細的部分 → 小圖試好的樣子放大後不變
        q = sf.rfft2(r.normal(size=(n, n)).astype(np.float32), workers=4) * (m / n); h = m // 2 - 1; q[:h, :h] = w[:h, :h]; q[-h:, :h] = w[-h:, :h]; w = q
    ky = np.fft.fftfreq(n, km / n)[:, None]; kx = np.fft.rfftfreq(n, km / n)[None] * ax
    k = np.sqrt(kx * kx + ky * ky); k[0, 0] = 1e9
    a = k ** -slope * np.exp(-(k * lo) ** 2) * (1 - np.exp(-(k * hi) ** 4)); a[0, 0] = 0
    f = sf.irfft2(w * a, s=(n, n), workers=4).astype(np.float32)
    return (f - f.mean()) / f.std()


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


@nb.njit(fastmath=True, inline='always')
def bil(F, x, y):
    n = F.shape[0]; i = int(np.floor(x)); j = int(np.floor(y)); a = x - i; b = y - j
    i %= n; j %= n; i1 = (i + 1) % n; j1 = (j + 1) % n
    return (F[j, i] * (1 - a) + F[j, i1] * a) * (1 - b) + (F[j1, i] * (1 - a) + F[j1, i1] * a) * b


@nb.njit(parallel=True, fastmath=True, cache=True)
def _double(S, DX, DY, d, L):
    n = S.shape[0]; O = np.empty_like(S); X = np.empty_like(S); Y = np.empty_like(S)
    for j in nb.prange(n):
        for i in range(n):
            x = i + DX[j, i]; y = j + DY[j, i]; w = np.exp(-d / L[j, i])
            O[j, i] = (S[j, i] + w * bil(S, x, y)) / (1 + w)
            X[j, i] = DX[j, i] + bil(DX, x, y); Y[j, i] = DY[j, i] + bil(DY, x, y)
    return O, X, Y


def trail(S, U, V, L, passes=10):
    """冰晶拖尾：每一點沿風往上游收集剛才掉下來的冰晶，越早掉的越淡。L＝拖尾長度（格）。每一輪長度加倍，10 輪＝1,024 格"""
    S, DX, DY, d = S.astype(np.float32), -U.astype(np.float32), -V.astype(np.float32), 1.0; L = L.astype(np.float32)
    for _ in range(passes): S, DX, DY = _double(S, DX, DY, d, L); d *= 2
    return S


@nb.njit(parallel=True, fastmath=True, cache=True)
def backmap(U, V, T, steps):
    """往回追：現在在這裡的空氣，T 之前在哪裡（格）"""
    n = U.shape[0]; X = np.zeros_like(U); Y = np.zeros_like(U)
    for j in nb.prange(n):
        for i in range(n):
            x = float(i); y = float(j); h = T / steps
            for k in range(steps):
                xm = x - .5 * h * bil(U, x, y); ym = y - .5 * h * bil(V, x, y)
                x -= h * bil(U, xm, ym); y -= h * bil(V, xm, ym)
            X[j, i] = x; Y[j, i] = y
    return X, Y


def samp(F, X, Y, order=1):
    return nd.map_coordinates(F, [Y, X], order=order, mode='grid-wrap').astype(np.float32)


def flow(n, seed, amp, lo, hi, slope=2.2, v3=False):
    """不可壓縮的風渦（格/單位時間，標準差 amp）。v3＝第 3 版寫反的算法（往水平、垂直線擠壓，不是漩渦），只留給已經挑定的鐵砧用"""
    p = spec(n, seed, lo, hi, slope); py, px = np.gradient(p); u, v = (px, -py) if v3 else (py, -px); s = np.sqrt((u * u + v * v).mean() / 2)
    return (u / s * amp).astype(np.float32), (v / s * amp).astype(np.float32)


@nb.njit(fastmath=True, inline='always')
def tri(F, x, y, z):
    n = F.shape[0]; k = int(np.floor(z)); w = z - k; return bil(F[k % n], x, y) * (1 - w) + bil(F[(k + 1) % n], x, y) * w


@nb.njit(parallel=True, fastmath=True, cache=True)
def _render(T, H, TH, W, Hh, cam, yaw, pitch, tfy, z0, sun, wind, shear, S, zmax, DT, dk):
    """直接在立體裡走：回傳不透明度、亮度、仰角。wind＝風向（度，圖的 +x 朝哪）、shear＝每低 1 m 往上游偏幾 m"""
    n = T.shape[0]; px = n / (KM * 1000.0); A = np.zeros((Hh, W), np.float32); B = np.zeros((Hh, W), np.float32); E = np.zeros((Hh, W), np.float32)
    ch, sh, cp, sp = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch); cw, sw = np.cos(wind), np.sin(wind)
    lo, hi = z0 - zmax, z0 + zmax
    for v in nb.prange(Hh):
        for u in range(W):
            a = (2 * (u + .5) / W - 1) * tfy * W / Hh; b = (1 - 2 * (v + .5) / Hh) * tfy
            f = cp - b * sp; dz = sp + b * cp; dx = f * sh + a * ch; dy = f * ch - a * sh; q = np.sqrt(dx * dx + dy * dy + dz * dz); dx /= q; dy /= q; dz /= q; E[v, u] = dz
            d = dz if abs(dz) > 1e-5 else 1e-5
            t0 = (lo - cam[2]) / d; t1 = (hi - cam[2]) / d
            if t0 > t1: t0, t1 = t1, t0
            t0 = max(t0, 0.0); t1 = min(t1, 160000.0)
            if t1 <= t0: continue
            st = (t1 - t0) / S; tr = 1.0; lum = 0.0; t = t0 + st * ((52.9829189 * ((.06711056 * u + .00583715 * v) % 1.0)) % 1.0)
            for k in range(S):
                x = cam[0] + dx * t; y = cam[1] + dy * t; z = cam[2] + dz * t; hh = z - z0
                X = (x * cw + y * sw - shear * hh) * px; Y = (-x * sw + y * cw) * px
                tau = bil(T, X, Y)
                if tau > 1e-4:
                    th = bil(TH, X, Y)
                    if dk > 0: th *= 1.8 - .8 * min(1., max(0., (t - 2000.) / 7000.))      # 近處放厚才有層次，遠處薄才銳利
                    c = (hh - bil(H, X, Y)) / th
                    if -1.0 < c < 1.0:
                        w = (1 - c * c); ext = tau * w * w * .9375 / th
                        if dk > 0:      # 近處的細絲：兩種大小，隨高度斜著錯開（AzrCirrus.ush 同一個算法）
                            f = dk * max(0., 1 - t / 9000.); mx = X / px; my = Y / px; q = DT.shape[0]
                            ext *= max(0., 1 + f * (tri(DT, (mx + .8 * hh) / 7600. * q, my / 1900. * q, hh / 1500. * q) + .7 * tri(DT, (mx + 1.1 * hh) / 2300. * q, my / 610. * q, hh / 500. * q)))
                        al = 1 - np.exp(-ext * st); ab = tau * (.5 - .5 * c) / max(.25, sun[2])
                        lum += tr * al * (.35 + .65 * np.exp(-.55 * ab)); tr *= 1 - al
                t += st
                if tr < .01: break
            A[v, u] = 1 - tr; B[v, u] = lum
    return A, B, E


def render(*a, DT=None, dk=0.): return _render(*a, np.zeros((2, 2, 2), np.float32) if DT is None else DT, float(dk))


def noise3(n, seed, lo, hi, slope):
    """可重複的立體雜訊（一個週期＝1）"""
    w = sf.rfftn(np.random.default_rng(seed).normal(size=(n,) * 3).astype(np.float32)); f = np.fft.fftfreq(n, 1 / n); k = np.sqrt(f[:, None, None] ** 2 + f[None, :, None] ** 2 + np.fft.rfftfreq(n, 1 / n)[None, None] ** 2); k[0, 0, 0] = 1e9
    a = sf.irfftn(w * k ** -slope * np.exp(-(k * lo) ** 2) * (1 - np.exp(-(k * hi) ** 4)), s=(n,) * 3).astype(np.float32); return a / a.std()


def shade(A, B, E, look=1.0, haze=.10):
    e = np.clip(E, 0, 1); lin = lambda c: (np.array(c) / 255.) ** 2.2
    k = np.clip(e / .55, 0, 1)[..., None] ** .55; m = np.clip(k * 2, 0, 1); g = np.clip(k * 2 - 1, 0, 1)
    sky = (lin([135, 185, 222]) * (1 - m) + lin([35, 115, 188]) * m) * (1 - g) + lin([10, 72, 145]) * g
    sky = np.where(E[..., None] < 0, lin([125, 170, 205]) * np.exp(np.minimum(E[..., None], 0) * 9) + lin([42, 82, 128]) * (1 - np.exp(np.minimum(E[..., None], 0) * 9)), sky)
    c = B[..., None] * lin([252, 252, 252]) * 1.12 + (A - B)[..., None] * lin([170, 200, 226])
    hz = np.exp(-haze / np.maximum(np.abs(E), .004))[..., None] ** .6
    o = sky * (1 - A[..., None]) + c * hz + sky * A[..., None] * (1 - hz)
    o = np.where(np.isfinite(o), o, 0)
    return (np.clip(o, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)


VIEWS = {   # 鏡頭（m）、方位、俯仰、垂直視野、雲高、寬、高
    '18': ((0., 0., 8000.), 0., 15.5, 34., 12000., 480, 460),
    '02': ((0., 0., 120.), 0., 13.5, 33., 9800., 640, 380),
}


def shots(T, H, TH, wind=-78., off=(0, 0), shear=1.2, S=48, zmax=900., views=('18', '02')):
    r = []
    for v in views:
        c, y, p, f, z, W, h = VIEWS[v]; c = np.array([c[0] + off[0], c[1] + off[1], c[2]])
        a = render(T, H, TH, W, h, c, np.radians(y), np.radians(p), np.tan(np.radians(f / 2)), z, np.array([.5, -.4, .77]), np.radians(wind + 90), shear, S, zmax); r.append(shade(*a))
    return r


def ref_alpha(im, w, h):
    """參考圖大約的不透明度：天空幾乎沒有紅，紅色的量就是雲的量"""
    from PIL import Image
    r = np.asarray(im.resize((w, h), Image.BOX).convert('RGB'), np.float32)[..., 0] / 255.; return np.clip((r - .12) / .72, 0, 1)


def find_view(T, H, TH, view, ref, wind=-78., shear=1.2, n=220, seed=0):
    """先比大塊：在整張圖上換站的位置，找縮小模糊後最像參考圖的地方（只決定鏡頭站哪裡，不改雲）"""
    r = np.random.default_rng(seed); c, y, p, f, z, W, h = VIEWS[view]; w2, h2 = 72, 72 * h // W; R = nd.gaussian_filter(ref_alpha(ref, w2, h2), 2.0); g = ref_alpha(ref, w2, h2); best = (-9, None)
    for _ in range(n):
        o = r.uniform(0, KM * 1000, 2); a = render(T, H, TH, w2, h2, np.array([c[0] + o[0], c[1] + o[1], c[2]]), np.radians(y), np.radians(p), np.tan(np.radians(f / 2)), z, np.array([.5, -.4, .77]), np.radians(wind + 90), shear, 14, 500.)[0]
        b = nd.gaussian_filter(a, 2.0); m = slice(0, int(h2 * .8)); u, v = b[m].ravel() - b[m].mean(), R[m].ravel() - R[m].mean()
        q = (u * v).sum() / np.sqrt((u * u).sum() * (v * v).sum() + 1e-6) - 1.2 * abs(b[m].mean() - R[m].mean()) - .6 * abs(b[m].std() - R[m].std())
        if q > best[0]: best = (q, o)
    return best
