# -*- coding: utf-8 -*-
"""離線小樣：把雲塔的距離場（m，正＝裡面，[z,y,x]）用 CPU 畫成小圖，和參考圖並排。
  直射光：每一點往太陽真的走一段（近處約 3 km 用原格子一步步走，更遠才用半格預先算好的厚度；近處也用半格的話，低太陽時會出現水平細紋、陰影邊會糊），多重散射用 4 階近似；天光、海面反光用看得到多少天空／海面。
  這是小樣，不是遊戲裡的樣子。"""
import numpy as np, numba as nb
from scipy import ndimage as nd
from PIL import Image


@nb.njit(parallel=True, fastmath=True, cache=True)
def dens(F, k, soft, D, I):
    for z in nb.prange(F.shape[0]):
        for y in range(F.shape[1]):
            for x in range(F.shape[2]):
                e = I[min(np.int64(z), I.shape[0] - 1), min(y, I.shape[1] - 1), min(x, I.shape[2] - 1)]; d = min(1.0, max(0.0, F[z, y, x] / (soft + 300 * e))); D[z, y, x] = k * (1 - .86 * e) * d * d      # e＝冰晶：淡、軟


@nb.njit(fastmath=True, inline='always')
def tri(F, x, y, z):
    i, j, k = int(x), int(y), int(z); a, b, c = x - i, y - j, z - k
    return ((F[k, j, i] * (1 - a) + F[k, j, i + 1] * a) * (1 - b) + (F[k, j + 1, i] * (1 - a) + F[k, j + 1, i + 1] * a) * b) * (1 - c) + \
           ((F[k + 1, j, i] * (1 - a) + F[k + 1, j, i + 1] * a) * (1 - b) + (F[k + 1, j + 1, i] * (1 - a) + F[k + 1, j + 1, i + 1] * a) * b) * c


@nb.njit(parallel=True, fastmath=True, cache=True)
def thick(D, dx, dz, s, step, n, O):
    """每一格往 s 方向累積的光學厚度"""
    nz, ny, nx = D.shape
    for k in nb.prange(nz):
        for j in range(ny):
            for i in range(nx):
                o = 0.0
                for m in range(n):
                    t = (m + .5) * step; x, y, z = i + s[0] * t / dx, j + s[1] * t / dx, k + s[2] * t / dz
                    if z < 0 or x < 0 or y < 0 or x >= nx - 1.01 or y >= ny - 1.01 or z >= nz - 1.01: break
                    o += tri(D, x, y, z) * step
                    if o > 60: break
                O[k, j, i] = o


def half(a): 
    a = a[:a.shape[0] // 2 * 2, :a.shape[1] // 2 * 2, :a.shape[2] // 2 * 2]
    return (a[::2, ::2, ::2] + a[1::2, ::2, ::2] + a[::2, 1::2, ::2] + a[1::2, 1::2, ::2] + a[::2, ::2, 1::2] + a[1::2, ::2, 1::2] + a[::2, 1::2, 1::2] + a[1::2, 1::2, 1::2]) / 8


def prep(F, dx, dz, sun, k=.045, soft=70.0, I=None):
    D = np.empty_like(F); dens(F, k, soft, D, np.zeros((1, 1, 1), np.float32) if I is None else I); H = half(D); O = np.empty_like(H); thick(H, dx * 2, dz * 2, sun, dx * 2.2, 110, O)
    Q = half(H); sk = np.zeros_like(Q); se = np.zeros_like(Q); ws = we = 0; t = np.empty_like(Q); n = 18
    for q in range(n):
        ph = np.arccos(1 - 2 * (q + .5) / n); th = np.pi * (1 + 5 ** .5) * q; v = np.array([np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)])
        thick(Q, dx * 4, dz * 4, v, dx * 5, 40, t); w = abs(v[2]) ** .5 + .15; e = np.exp(-t * .13) * w
        if v[2] > 0: sk += e; ws += w
        else: se += e; we += w
    return D, H, O, nd.gaussian_filter(sk / ws, .8), nd.gaussian_filter(se / we, .8)


@nb.njit(fastmath=True, inline='always')
def hg(c, g): return (1 - g * g) / (1 + g * g - 2 * g * c) ** 1.5 * .25


@nb.njit(parallel=True, fastmath=True, cache=True)
def march(F, D, H, O, SK, SE, dx, dz, org, cam, M, tf, W, Ht, sun, sc, kc, gc, out, T_):
    nz, ny, nx = F.shape; hi = np.array([(nx - 9) * dx, (ny - 9) * dx, (nz - 9) * dz])
    for v in nb.prange(Ht):
        for u in range(W):
            a, b = (2 * (u + .5) / W - 1) * tf * W / Ht, (1 - 2 * (v + .5) / Ht) * tf
            d = np.array([M[0, 0] * a + M[1, 0] * b + M[2, 0], M[0, 1] * a + M[1, 1] * b + M[2, 1], M[0, 2] * a + M[1, 2] * b + M[2, 2]]); d /= np.sqrt((d * d).sum())
            t0, t1 = 0.0, 1e6
            for q in range(3):
                e = d[q] if abs(d[q]) > 1e-6 else 1e-6; p, w = (org[q] - cam[q]) / e, (org[q] + hi[q] - cam[q]) / e; t0 = max(t0, min(p, w)); t1 = min(t1, max(p, w))
            mu = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2]
            P = (.72 * hg(mu, .62) + .28 * hg(mu, -.22), .72 * hg(mu, .3) + .28 * hg(mu, -.1), .25, .25)
            T = 1.0; r = g = l = 0.0; t = t0 + dx * .5 * (((u * 0.7548776662 + v * 0.5698402909) % 1.0))
            while t < t1 and T > .008:
                x, y, z = (cam[0] + d[0] * t - org[0]) / dx, (cam[1] + d[1] * t - org[1]) / dx, (cam[2] + d[2] * t - org[2]) / dz
                if x < 0 or y < 0 or z < 0: t += dx; continue
                f = tri(F, x, y, z)
                if f <= 0: t += max(dx * .45, min(-f * .8, 600.0)); continue
                st = dx * .45; k = tri(D, x, y, z); od = 0.0; s = 0.0
                for m in range(60):
                    h = dx * .6 * (1 + .03 * m); s += h; X, Y, Z = x + sun[0] * s / dx, y + sun[1] * s / dx, z + sun[2] * s / dz
                    if X < 0 or Y < 0 or Z < 0 or X >= nx - 2 or Y >= ny - 2 or Z >= nz - 2: break
                    od += tri(D, X, Y, Z) * h
                    if od > 150: break
                X, Y, Z = min(max((x + sun[0] * s / dx) / 2 - .25, 0.0), O.shape[2] - 1.01), min(max((y + sun[1] * s / dx) / 2 - .25, 0.0), O.shape[1] - 1.01), min(max((z + sun[2] * s / dz) / 2 - .25, 0.0), O.shape[0] - 1.01)
                od += tri(O, X, Y, Z)
                L = P[0] * np.exp(-od) + .50 * P[1] * np.exp(-od * .32) + .28 * P[2] * np.exp(-od * .09) + .09 * P[3] * np.exp(-od * .025)
                X, Y, Z = min(max(x / 4 - .375, 0.0), SK.shape[2] - 1.01), min(max(y / 4 - .375, 0.0), SK.shape[1] - 1.01), min(max(z / 4 - .375, 0.0), SK.shape[0] - 1.01)
                sk, se = tri(SK, X, Y, Z), tri(SE, X, Y, Z)
                sk = .16 + .84 * sk; se = .16 + .84 * se      # 雲裡彈來彈去的天光：縫裡不會全黑
                A = T * (1 - np.exp(-k * st)); T *= np.exp(-k * st)
                r += A * (L * sc[0] + sk * kc[0] + se * gc[0]); g += A * (L * sc[1] + sk * kc[1] + se * gc[1]); l += A * (L * sc[2] + sk * kc[2] + se * gc[2]); t += st
            out[v, u, 0] = r; out[v, u, 1] = g; out[v, u, 2] = l; T_[v, u] = T


def look(cam, at):
    f = np.array(at, float) - cam; f /= np.linalg.norm(f); r = np.cross(f, [0, 0, 1.]); r /= np.linalg.norm(r); return np.array([r, np.cross(r, f), f])


def sundir(az, el): az, el = np.radians(az), np.radians(el); return np.array([np.sin(az) * np.cos(el), np.cos(az) * np.cos(el), np.sin(el)])      # az：從鏡頭的正前方（+y）往右算


LIGHT = {'16': dict(sun=(-68, 36), sc=(17.5, 15.4, 11.6), kc=(.110, .330, .560), gc=(.080, .155, .210), sky=((.02, .14, .36), (.16, .36, .56))),      # 午後側光
         '04': dict(sun=(-50, 11), sc=(19., 15.2, 9.6), kc=(.16, .285, .375), gc=(.19, .19, .15), sky=((.08, .30, .46), (.72, .60, .32))),      # 傍晚逆光
         'dusk': dict(sun=(-105, 4), sc=(8.4, 4.6, 3.1), kc=(.13, .15, .31), gc=(.13, .10, .16), sky=((.10, .12, .32), (.60, .32, .30)))}


def tone(a, ex=1.0):
    a = np.maximum(a * ex, 0); a = a * (2.51 * a + .03) / (a * (2.43 * a + .59) + .14); return (np.clip(a, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)


def shoot(F, dx, dz, org, cam, at, fov, W, H, light='16', ex=.9, P=None, k=.045, soft=70.0, I=None):
    L = LIGHT[light]; s = sundir(*L['sun']); P = P or prep(F, dx, dz, s, k, soft, I); out = np.zeros((H, W, 3), np.float32); T = np.ones((H, W), np.float32); f = lambda v: np.array(v, float)
    march(F, *P, dx, dz, f(org), f(cam), look(f(cam), at), np.tan(np.radians(fov / 2)), W, H, s, f(L['sc']), f(L['kc']), f(L['gc']), out, T)
    v = np.linspace(0, 1, H)[:, None, None]; bg = f(L['sky'][0]) * (1 - v) + f(L['sky'][1]) * v
    return tone(out + T[..., None] * bg, ex), P


def sheet(ims, h, fn):
    ims = [Image.fromarray(i) if isinstance(i, np.ndarray) else i for i in ims]; ims = [i.resize((round(i.width * h / i.height), h), Image.LANCZOS) for i in ims]
    o = Image.new('RGB', (sum(i.width for i in ims) + 6 * (len(ims) - 1), h)); x = 0
    for i in ims: o.paste(i, (x, 0)); x += i.width + 6
    o.save(fn, quality=92)
