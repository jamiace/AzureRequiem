"""山谷雲霧小樣：霧浮在半山腰，上緣清楚、往下慢慢散，迎著山坡有一絲絲往上飄的霧。
地形是程式做的假山谷，只用來試霧的形狀；真的要接 Unreal 的地形高度圖。算式和 ue/Shaders/AzrValleyFog.ush 對照。
用法：python valley_fog.py <輸出.png> [秒數] [night|dawn] [寬 高]"""
import os, sys
import numpy as np
from numba import njit, prange
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hi_preview as H
s3, ss = H.s3, H.ss

N, CELL = 1024, 20.0      # 假地形：20 km 見方，一格 20 m


def terrain(seed=7):
    """一條往北彎的山谷，北邊 6～9 km 外一道 1,300 m 的稜線"""
    g = np.random.default_rng(seed); fx = np.fft.fftfreq(N)[:, None]; fy = np.fft.fftfreq(N)[None]; k = np.hypot(fx, fy); k[0, 0] = 1
    def nz(a, lo): x = np.fft.ifft2(np.fft.fft2(g.standard_normal((N, N))) * k ** -a * (k > lo)).real; return x / x.std()
    y, x = np.mgrid[0:N, 0:N] * CELL / 1000 - 10; big = nz(1.9, 1 / 400); rid = -np.abs(nz(2.3, 1 / 200)) + .8
    c = .9 * np.sin(y * .5); d = np.abs(x - c); h = 120 + 420 * np.clip(d / 4, 0, 1) ** 1.4 + 1050 * np.exp(-((y - 7.2 - .12 * x) / 2.0) ** 2) * (1 + .18 * big)
    h += (60 * big + 120 * rid) * np.clip((h - 100) / 500, .1, 1.3); near = np.exp(-(((x + .2) / .9) ** 2 + ((y + 8.6) / .8) ** 2)); return np.maximum(h + 330 * near, 20).astype(np.float32)


@njit(fastmath=True)
def hgt(h, x, y):
    u = min(max(x / CELL + N / 2, 0.), N - 1.01); v = min(max(y / CELL + N / 2, 0.), N - 1.01); i = int(u); j = int(v); a = u - i; b = v - j
    return (h[j, i] * (1 - a) + h[j, i + 1] * a) * (1 - b) + (h[j + 1, i] * (1 - a) + h[j + 1, i + 1] * a) * b


@njit(fastmath=True)
def fog(Sh, h, x, y, z, P, t):
    """P＝上緣高度、上緣起伏、往下散多遠、濃度、飄起來最高、風向 x、y、風速"""
    wx = x - P[5] * P[7] * t; wy = y - P[6] * P[7] * t
    top = P[0] + P[1] * 2 * (s3(Sh, wx / 5200, wy / 5200, .3, 0) - .5) + P[1] * .7 * (s3(Sh, wx / 1300, wy / 1300, .1 + t / 900, 0) - .5)
    if z > top + P[4]: return 0.
    g = hgt(h, x, y); e = top - z; ab = max(z - g, 0.)
    if ab <= 0: return 0.
    n = s3(Sh, wx / 620, wy / 620, z / 420 - t / 700, 1); m = s3(Sh, wx / 210, wy / 210, z / 160 - t / 260, 2)
    pat = .12 + .88 * ss(.34, .62, s3(Sh, wx / 7800, wy / 7800, .55, 0) + .25 * (m - .5))      # 一片一片：有的地方濃、有的地方看得到谷底
    body = pat * ss(-8., 45., e - 38 * (n - .35) - 14 * m) * np.exp(-max(e, 0.) / P[2]) * (.55 + .45 * ss(0., 60., ab)) * (.75 + .5 * n)
    # 飄起來的絲：貼著山坡才有，越高越往下風斜、越細
    q = max(-e + 25., 0.); hug = np.exp(-ab / 170.); sx = wx - P[5] * q * 1.3; sy = wy - P[6] * q * 1.3
    c = s3(Sh, sx / 2600, sy / 2600, .7 + t / 1500, 0); f = s3(Sh, sx / 900, sy / 900, (z - .45 * t) / 900, 1); r = s3(Sh, sx / 260, sy / 260, (z - .9 * t) / 300, 2)
    k = q / (P[4] + 25.); wisp = ss(.0, .10, c + .55 * (f - .5) + .18 * (r - .5) - (.50 + .22 * k)) * hug * ss(0., 30., q)      # 一團團貼著山坡往上爬，越高越少
    return P[3] * (body + 2.6 * (.3 + .7 * pat) * wisp)


@njit(parallel=True, fastmath=True)
def draw(Sh, h, P, t, cam, F, Ri, Up, w, hh, f, S, out):
    for j in prange(hh):
        for i in range(w):
            a = (i + .5 - w / 2) / f; b = (hh / 2 - j - .5) / f; r = np.sqrt(1 + a * a + b * b); dx = (F[0] + a * Ri[0] + b * Up[0]) / r; dy = (F[1] + a * Ri[1] + b * Up[1]) / r; dz = (F[2] + b * Up[2]) / r
            q = 5. + 25 * ((52.9829189 * ((.06711056 * i + .00583715 * j) % 1.)) % 1.); T = 1.; L = 0.; A = 0.; hit = 0.
            while q < 19000:
                x = cam[0] + dx * q; y = cam[1] + dy * q; z = cam[2] + dz * q
                if z > 2200 and dz > 0: break
                g = hgt(h, x, y)
                if z < g:
                    hit = q; break
                st = min(12 + q * .008, max(.35 * (z - g), 10.)) if z < P[0] + P[1] + P[4] + 60 else min(max(.4 * (z - g), 25.), 200.); e = fog(Sh, h, x, y, z, P, t)
                if e > 1e-7 and T > .01:
                    od = 0.; m = 20.
                    for _ in range(5): od += fog(Sh, h, x + S[0] * m, y + S[1] * m, z + S[2] * m, P, t) * m * .8; m *= 1.8
                    al = 1 - np.exp(-e * st); L += T * al * (np.exp(-od) + .45 * np.exp(-od * .3)); A += T * al * (.45 + .55 * np.exp(-max(P[0] - z, 0.) / 200)); T *= 1 - al
                q += st
            out[j, i, 0] = L; out[j, i, 1] = A; out[j, i, 2] = T; out[j, i, 3] = hit
            if hit > 0:
                x = cam[0] + dx * hit; y = cam[1] + dy * hit; nx = (hgt(h, x - 30, y) - hgt(h, x + 30, y)) / 60; ny = (hgt(h, x, y - 30) - hgt(h, x, y + 30)) / 60; out[j, i, 4] = max((nx * S[0] + ny * S[1] + S[2]) / np.sqrt(1 + nx * nx + ny * ny), 0.)


LOOK = dict(night=dict(sun=(150, 45), key=(.30, .31, .29), amb=(.050, .060, .062), land=(.035, .042, .038), sky=[(.115, .125, .12), (.055, .075, .105), (.07, .085, .10)], air=(.075, .085, .09), D=30000.),
            dawn=dict(sun=(75, 9), key=(1.5, .95, .62), amb=(.24, .30, .42), land=(.10, .13, .08), sky=[(.85, .62, .48), (.42, .52, .70), (.16, .28, .52)], air=(.42, .47, .58), D=16000.))


def render(t=0., look='night', size=(480, 270), P=(610., 75., 60., .0022, 300., .9, .43, 3.), cam=(-200., -8600., 640.), yaw=4., pitch=1.5, vfov=36., h=None, Sh=None):
    h = terrain() if h is None else h; Sh = H.textures() if Sh is None else Sh; K = LOOK[look]; w, hh = size; r = np.radians; ya, pi = r(yaw), r(pitch)
    F = np.array([np.sin(ya) * np.cos(pi), np.cos(ya) * np.cos(pi), np.sin(pi)]); Ri = np.array([np.cos(ya), -np.sin(ya), 0.]); Up = np.cross(Ri, F); f = hh / 2 / np.tan(r(vfov / 2)); az, el = r(K['sun'][0]), r(K['sun'][1]); S = np.array([np.sin(az) * np.cos(el), np.cos(az) * np.cos(el), np.sin(el)])
    o = np.zeros((hh, w, 5), np.float32); draw(Sh, h, np.array(P, float), float(t), np.array(cam, float), F, Ri, Up, w, hh, f, S, o); C = lambda k: np.array(K[k])
    b = (hh / 2 - np.arange(hh) - .5) / f; e = np.degrees(np.arctan(b)) + pitch; sky = np.stack([np.interp(e, [0, 8, 25], [c[k] for c in K['sky']]) for k in range(3)], -1)[:, None].repeat(w, 1); ta = np.exp(-o[..., 3:4] / K['D'])
    land = (C('land') * (.35 * C('amb') * 6 + o[..., 4:5] * C('key'))) * ta + C('air') * (1 - ta); im = np.where(o[..., 3:4] > 0, land, sky) * o[..., 2:3] + o[..., :1] * C('key') * .42 + o[..., 1:2] * C('amb'); return np.uint8(np.clip(im / (1 + .25 * im), 0, 1) ** (1 / 2.2) * 255)


if __name__ == '__main__':
    from PIL import Image
    a = sys.argv[1:]; Image.fromarray(render(float(a[1]) if len(a) > 1 else 0., a[2] if len(a) > 2 else 'night', (int(a[3]), int(a[4])) if len(a) > 4 else (480, 270))).save(a[0])
