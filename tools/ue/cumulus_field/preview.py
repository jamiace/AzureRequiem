# -*- coding: utf-8 -*-
"""離線小樣：把雲頂高度圖當成體積雲，用 CPU 逐步取樣畫出來（只拿來淘汰排法；顏色和細邊以 Unreal 實拍為準）。"""
import numpy as np, numba as nb
from PIL import Image
from scipy import ndimage as nd


WA, D1, D2 = 520.0, 60.0, 16.0      # 側面推多遠、泡泡挖多深（m）


def mips(a, k=7):
    o = [a]
    for _ in range(k): b = o[-1]; o.append((b[::2, ::2] + b[1::2, ::2] + b[::2, 1::2] + b[1::2, 1::2]) * .25)
    return o


def noise3(n=128, seed=3):
    """小的無縫立體泡泡雜訊：代替著色器的碎形邊緣"""
    r = np.random.default_rng(seed); o = np.zeros((n, n, n), np.float32)
    for c, w in ((6, .5), (13, .3), (28, .2)):
        p = r.random((c, c, c, 3)).astype(np.float32); o += w * _worl(p, n)
    lo, hi = np.percentile(o, [2, 98]); return np.clip((o - lo) / (hi - lo), 0, 1).astype(np.float32)


@nb.njit(parallel=True, fastmath=True, cache=True)
def _worl(P, n):
    c = P.shape[0]; o = np.empty((n, n, n), np.float32)
    for z in nb.prange(n):
        for y in range(n):
            for x in range(n):
                fx, fy, fz = x * c / n, y * c / n, z * c / n; ix, iy, iz = int(fx), int(fy), int(fz); b = 9.0
                for k in range(-1, 2):
                    for j in range(-1, 2):
                        for i in range(-1, 2):
                            q = P[(iz + k) % c, (iy + j) % c, (ix + i) % c]
                            d = (ix + i + q[0] - fx) ** 2 + (iy + j + q[1] - fy) ** 2 + (iz + k + q[2] - fz) ** 2
                            if d < b: b = d
                o[z, y, x] = np.sqrt(b)
    return o


@nb.njit(fastmath=True, cache=True)
def bil(a, x, y):
    n = a.shape[0]; ix, iy = int(np.floor(x)), int(np.floor(y)); tx, ty = x - ix, y - iy
    i, j = ix % n, iy % n; k, l = (i + 1) % n, (j + 1) % n
    return (a[j, i] * (1 - tx) + a[j, k] * tx) * (1 - ty) + (a[l, i] * (1 - tx) + a[l, k] * tx) * ty


@nb.njit(fastmath=True, cache=True)
def tri(a, x, y, z):
    n = a.shape[0]; ix, iy, iz = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); tx, ty, tz = x - ix, y - iy, z - iz; s = 0.0
    for k in range(2):
        for j in range(2):
            for i in range(2):
                s += a[(iz + k) % n, (iy + j) % n, (ix + i) % n] * (tx if i else 1 - tx) * (ty if j else 1 - ty) * (tz if k else 1 - tz)
    return s


@nb.njit(fastmath=True, cache=True)
def edge(H, Hs, px, N3, NS, x, y, z, base, det):
    """到雲面的大約距離（m，正＝裡面）。雲底偏平、往邊緣收圓"""
    # 取圖位置跟著高度推來推去：上面的團塊會蓋到旁邊，側面不會是一道道直條（著色器也要這樣讀）
    f = min(max((z - base) / 260.0, 0.0), 1.0) * det
    if f > 0:
        q = tri(NS, x / 26.0 + 31, y / 26.0, z / 22.0); r = tri(NS, x / 26.0, y / 26.0 + 57, z / 22.0 + 40)
        x += (q - .5) * WA * f; y += (r - .5) * WA * f
    h = bil(H, x / px, y / px)
    if h <= 1: return -40.0
    zb = base + min(330.0 * np.exp(-h / 260.0), h * .55)      # 薄的邊緣雲底往上收
    a, b = (base + h - z) * .75, (z - zb) * .9; k = 60.0; w = max(k - abs(a - b), 0.0) / k; e = min(a, b) - w * w * k * .25
    if det > 0 and e > -20 and e < 160:
        q = tri(N3, x / 9.0, y / 9.0, z / 9.0); r = tri(N3, x / 2.6 + 9, y / 2.6, z / 2.6)
        up = min(max((z - zb) / 250.0, .25), 1.0)
        e -= min(det, 1.0) * up * (D1 * q + D2 * r)
    return e


@nb.njit(parallel=True, fastmath=True)
def render(HX, H1, H2, H3, H4, H5, H6, SK, N3, NS, px, W, Hh, cam, yaw, pitch, tanv, sun, base, top, sea, zen, hor, vis, S, spp):
    img = np.empty((Hh, W, 3), np.float32); cy, sy, cp, sp = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch)
    M = (H1, H2, H3, H4, H5, H6); VC = vis * np.array([2.1, 1.35, .75])      # 藍光先散開：近處的空氣是藍的，遠處才變白
    for j in nb.prange(Hh):
        for i in range(W):
            acc = np.zeros(3)
            for s_ in range(spp):
                jx, jy = (s_ % 2) * .5 + .25, (s_ // 2) * .5 + .25
                a, b = (i + jx - W / 2) / (Hh / 2) * tanv, -(j + jy - Hh / 2) / (Hh / 2) * tanv
                fx, fz = cp - b * sp, sp + b * cp; d = np.array([fx * cy - a * sy, fx * sy + a * cy, fz]); d /= np.sqrt((d ** 2).sum())
                # 背景
                mu = max(d[2], 0.0); g = np.exp(-mu * 5.2); bg = zen * (1 - g) + hor * g
                sd = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2]
                if d[2] < -1e-4:
                    t = -cam[2] / d[2]; hz = np.exp(-t / VC); fr = .02 + .98 * (1 + d[2]) ** 5
                    wx, wy = cam[0] + d[0] * t, cam[1] + d[1] * t
                    # 海上的雲影
                    sh = 1.0; kk = base / sun[2]
                    hs = bil(H3, (wx + sun[0] * kk) / (px * 4), (wy + sun[1] * kk) / (px * 4)); sh = .55 + .45 * np.exp(-hs / 90.0)
                    c = sea * sh * (1 - fr * .7) + hor * fr * .45; bg = c * hz + hor * (1 - hz)
                z0, z1 = base, base + top; T = 1.0; L = np.zeros(3); dav = 0.0; wt = 0.0
                if abs(d[2]) < 1e-5: d[2] = 1e-5
                ta, tb = (z0 - cam[2]) / d[2], (z1 - cam[2]) / d[2]
                t0, t1 = max(min(ta, tb), 0.0), min(max(ta, tb), 260000.0)
                if t1 > t0:
                    h_ = np.sin(i * 12.9898 + j * 78.233 + s_ * 37.7) * 43758.5453; h_ -= np.floor(h_)
                    t = t0 + h_ * 25; n_ = 0
                    while t < t1 and T > .01 and n_ < 1500:
                        n_ += 1; fw = t * tanv * 2 / Hh; lv = min(max(int(np.log2(max(fw / px, 1.0))), 0), 5)
                        x, y, z = cam[0] + d[0] * t, cam[1] + d[1] * t, cam[2] + d[2] * t; det = S * min(max(1.6 - t / 30000.0, 0), 1)
                        p = px * 2 ** lv; l3 = max(lv, 3); h = bil(HX, x / (px * 8), y / (px * 8))
                        gap = z - base - h; st = max(16.0, .0016 * t)
                        if h <= 1: t += max(st * 1.5, 45.0 if t > 4000 else st); continue
                        if gap > 60: t += max(st, gap * .45); continue
                        e = edge(M[lv], SK, p, N3, NS, x, y, z, base, det)
                        if e <= 0: t += max(st, -e * .5); continue
                        soft = 42.0 + .0022 * t; q = min(e / soft, 1.0); ext = .045 * q * q
                        # 往太陽
                        od = 0.0; u = 0.0
                        for k in range(7):
                            du = (30.0, 55.0, 100.0, 190.0, 360.0, 700.0, 1300.0)[k]; u += du; l2 = min(max(lv, k // 2), 5); p2 = px * 2 ** l2
                            zz = z + sun[2] * u
                            if zz > base + top: break
                            ee = edge(M[l2], SK, p2, N3, NS, x + sun[0] * u, y + sun[1] * u, zz, base, det if k < 3 else 0.0)
                            od += min(max(ee / (soft + du * .3), 0.0), 1.0) * du * .045
                        # 多次散射近似：三層相位與衰減
                        g1 = .62; ph = (1 - g1 * g1) / (1 + g1 * g1 - 2 * g1 * sd) ** 1.5
                        ls = .80 * np.exp(-od * .8) * (.8 + .2 * min(ph, 3)) + .30 * np.exp(-od * .16) + .06 * np.exp(-od * .04)
                        sk = bil(SK, x / (px * 2), y / (px * 2)); dp = min(max((base + h - z) / 420.0, 0.0), 1.0); hh = min(max((z - base) / 600.0, 0.0), 1.0)
                        am = (.25 + .75 * sk) * (1 - .62 * dp) * (.55 + .45 * hh)
                        c0 = ls * 1.02 + am * .27; c1 = ls * .985 + am * .39; c2 = ls * .94 + am * .60
                        a_ = 1 - np.exp(-ext * st); tr = T * a_; L[0] += tr * c0; L[1] += tr * c1; L[2] += tr * c2; T *= 1 - a_; dav += tr * t; wt += tr; t += st
                if wt > 0:
                    hz = np.exp(-(dav / wt) / VC); air = hor * (1 - hz) * wt; L = L * hz + air
                acc += L + bg * T
            img[j, i] = acc / spp
    return img


def tone(c):
    c = np.clip(c, 0, None); c = c * (1 + c / 4.0) / (1 + c * .62)      # 亮部壓軟
    s = np.clip(c, 0, 1); return (np.where(s < .0031308, 12.92 * s, 1.055 * s ** (1 / 2.4) - .055) * 255).astype(np.uint8)


N3 = None
def shot(H, px, cam, look, size=(452, 678), vfov=60, sun=(40, 40), base=1000., vis=95000., detail=1.0, spp=1, sea=(.010, .050, .150), zen=(.025, .13, .42), hor=(.42, .62, .84)):
    """cam＝(x,y,z) m；look＝(方位度, 俯仰度)；sun＝(方位, 仰角)"""
    global N3, NS
    if N3 is None:
        N3 = noise3(); q = np.random.default_rng(8).standard_normal((128, 128, 128)); q = nd.gaussian_filter(q, 5.5, mode='wrap'); NS = np.clip(.5 + q / q.std() * .2, 0, 1).astype(np.float32)
    H = np.ascontiguousarray(H, np.float32); m = mips(H, 6)
    h2 = m[1]; sk = np.zeros_like(h2)
    for s_ in (4, 12, 40): sk += np.clip(.62 - (nd.gaussian_filter(h2, s_, mode='wrap') - h2) / (s_ * px * 2 * 1.1), 0, 1) / 3
    a, e = np.radians(sun); S = np.array([np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)])
    hx = nd.maximum_filter(H.reshape(H.shape[0] // 8, 8, -1, 8).max((1, 3)), 5, mode='wrap')      # 附近最高多高：跳過空的地方用
    im = render(hx, m[0], m[1], m[2], m[3], m[4], m[5], sk.astype(np.float32), N3, NS, px, size[0], size[1], np.array(cam, float), np.radians(look[0]), np.radians(look[1]), np.tan(np.radians(vfov / 2)), S,
                base, float(H.max()) + 5, np.array(sea), np.array(zen), np.array(hor), vis, detail, spp)
    return Image.fromarray(tone(im))
