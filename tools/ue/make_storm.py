# -*- coding: utf-8 -*-
"""積雨雲（主視覺「暴風雨剛過的日落」）：1024×512×512，48×24×13.5 km。
  雲塔的花椰菜＝Blender 模擬的六朵積雲（T_AzrRealCumWide_Atlas）縮放、傾斜後疊在一根上升的雲柱上；鐵砧＝往下風攤開的冰晶層，邊緣拉成絲。
  用法：python make_storm.py <T_AzrRealCumWide_Atlas.png> <輸出資料夾> [--atlas]（沒有 --atlas 只出預覽）
  貼圖：R＝到雲面的距離（一階 5 m，128＝雲面）、G＝看得到多少天空、B＝冰晶（邊緣要多軟）、A＝看得到多少海面"""
import sys, os, time
import numpy as np, numba as nb
from scipy import ndimage as nd
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
NX, NY, NZ = 1024, 512, 512
LX, LY, LZ = 48000.0, 24000.0, 13500.0
DX, DZ = LX / NX, LZ / NZ

def load_src(fn):
    a = np.asarray(Image.open(fn).getchannel(0)); V = np.zeros((6, 170, 512, 512), np.uint8)
    for c in range(6):
        for z in range(170):
            k = c % 3 * 170 + z; x = (k % 16) * 1024 + c // 3 * 512; V[c, z] = a[(k // 16) * 512:(k // 16 + 1) * 512, x:x + 512]
    return V

@nb.njit(parallel=True, fastmath=True, cache=True)
def stamp(F, V, M, o, s, x0, x1, y0, y1, z0, z1, k):
    """把一朵模擬的雲（座標轉成它自己的格子）取最大值疊進去；k＝交界揉在一起的寬度（m）"""
    for z in nb.prange(z0, z1):
        pz = (z + .5) * DZ - o[2]
        for y in range(y0, y1):
            py = (y + .5) * DX - LY / 2 - o[1]
            for x in range(x0, x1):
                px = (x + .5) * DX - LX / 2 - o[0]
                u = (M[0, 0] * px + M[1, 0] * py + M[2, 0] * pz) / s + 255.5
                v = (M[0, 1] * px + M[1, 1] * py + M[2, 1] * pz) / s + 255.5
                w = (M[0, 2] * px + M[1, 2] * py + M[2, 2] * pz) / s + 8.0
                if u < 1 or v < 1 or w < 1 or u > 509 or v > 509 or w > 167: continue
                i, j, l = int(u), int(v), int(w); a, b, c = u - i, v - j, w - l
                q = 0.0
                for dz in (0, 1):
                    for dy in (0, 1):
                        for dx in (0, 1):
                            q += V[l + dz, j + dy, i + dx] * (a if dx else 1 - a) * (b if dy else 1 - b) * (c if dz else 1 - c)
                d = (q - 128.0) * .1 * s
                if d < -11.0 * s: continue
                f = F[z, y, x]; h = min(1.0, max(0.0, .5 + .5 * (d - f) / k)); r = f * (1 - h) + d * h + k * h * (1 - h)
                F[z, y, x] = r

def rot(yaw, tilt, az):      # 先自轉，再往 az 的方向倒 tilt
    c, s = np.cos, np.sin
    Rz = np.array([[c(yaw), -s(yaw), 0], [s(yaw), c(yaw), 0], [0, 0, 1]])
    ax = np.array([-s(az), c(az), 0]); K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]])
    return (np.eye(3) + s(tilt) * K + (1 - c(tilt)) * K @ K) @ Rz

def noise(shape, cell, seed):
    g = np.random.default_rng(seed).normal(0, 1, [int(np.ceil(s / c)) + 4 for s, c in zip(shape, cell)]).astype(np.float32)
    x = np.meshgrid(*[np.arange(s, dtype=np.float32) / c + 1 for s, c in zip(shape, cell)], indexing='ij')
    return nd.map_coordinates(g, x, order=3, prefilter=True)

@nb.njit(parallel=True, fastmath=True, cache=True)
def core(F, pts, rad, k):      # 雲柱：一串互相揉在一起的球
    for z in nb.prange(F.shape[0]):
        pz = (z + .5) * DZ
        for y in range(F.shape[1]):
            py = (y + .5) * DX - LY / 2
            for x in range(F.shape[2]):
                px = (x + .5) * DX - LX / 2; f = F[z, y, x]
                for i in range(len(rad)):
                    d = rad[i] - np.sqrt((px - pts[i, 0]) ** 2 + (py - pts[i, 1]) ** 2 + (pz - pts[i, 2]) ** 2)
                    h = min(1.0, max(0.0, .5 + .5 * (d - f) / k)); f = f * (1 - h) + d * h + k * h * (1 - h)
                F[z, y, x] = f

@nb.njit(parallel=True, fastmath=True, cache=True)
def anvil(F, I, st, pu, ma, ax, ay):
    """鐵砧：頂在 12 km 上下、往 −x 攤出去，越遠越薄；st＝放射狀的絲、pu＝大的起伏、ma＝底下的乳狀垂瘤"""
    nz, ny, nx = F.shape
    for z in nb.prange(nz):
        pz = (z + .5) * DZ
        if pz < 7600.0: continue
        for y in range(ny):
            py = (y + .5) * DX - LY / 2 - ay
            for x in range(nx):
                px = (x + .5) * DX - LX / 2 - ax
                r = np.sqrt(px * px + py * py); th = np.arctan2(py, -px)      # th＝0：正下風
                R = 7600.0 + 15400.0 * (.5 + .5 * np.cos(th)) ** 1.3
                a = (th + np.pi) / (2 * np.pi) * (st.shape[1] - 1.001); b = min(r / 26000.0, .999) * (st.shape[0] - 1.001)
                i, j = int(b), int(a); fb, fa = b - i, a - j
                s = (st[i, j] * (1 - fa) + st[i, j + 1] * fa) * (1 - fb) + (st[i + 1, j] * (1 - fa) + st[i + 1, j + 1] * fa) * fb
                t = r / (R * (1.0 + .030 * s * (.5 + .5 * np.cos(th)) ** 1.5 + .13 * pu[y, x]))
                if t > 1.15: continue
                u = max(0.0, 1.0 - t)
                top = 11900.0 + 260.0 * pu[y, x] * u + 40.0 * s * t - 900.0 * t * t + 120.0 * pu[y, x]
                th0 = 260.0 + 3300.0 * u ** 1.15
                bot = top - th0 + 90.0 * s * t + 200.0 * pu[y, x] * u - ma[y, x] * 260.0 * min(1.0, u * 2.2)
                bot = min(bot, top - 420.0 * min(1.0, u * 4.0)); d = min((top - pz) * .9, (pz - bot) * .8); d = min(d, (1.0 - t) * R * .30)
                k = 320.0; f = F[z, y, x]; h = min(1.0, max(0.0, .5 + .5 * (d - f) / k))
                F[z, y, x] = f * (1 - h) + d * h + k * h * (1 - h)
                I[z // 2, y // 2, x // 2] = max(I[z // 2, y // 2, x // 2], h * min(1.0, .35 + .9 * t))

def build(V):
    rng = np.random.default_rng(11)
    F = np.full((NZ, NY, NX), -900.0, np.float32); I = np.zeros((NZ // 2, NY // 2, NX // 2), np.float32)
    AX, AY = 9000.0, 1500.0      # 主塔的位置：偏右，鐵砧往左攤
    P, R = [], []
    for z in np.arange(700, 10300, 700.0):      # 主柱：腰部稍細、往上又張開
        t = z / 11200; P.append((AX + 900 * np.sin(t * 2.2) - 1300 * t * t, AY + 300 * np.sin(5 * t), z)); R.append((3500 - 1500 * np.sin(np.pi * min(1, t * 1.15)) * .75 + 300 * t) * .86)
    fl = [(4600, -2500, 8300, 2300), (8300, -4100, 6300, 2100), (11200, -5300, 4500, 1900), (13200, -6500, 2900, 1500), (-4300, -2300, 6800, 1900), (-6800, -3600, 4300, 1700), (-9200, -4600, 2700, 1400), (1200, -4700, 7200, 1900)]      # 往兩側一階一階降下來的側塔
    for x, y, h, r in fl:
        for z in np.arange(r * .5, h - r * .6, r * .55): P.append((AX + x + rng.normal(0, 150), AY + y + rng.normal(0, 150), z)); R.append(r * .82 * (1 - .45 * z / h))
    core(F, np.array(P), np.array(R), 500.0); print('雲柱', flush=True)
    st = []
    def put(x, y, z, w, yaw, tilt, az, c, k=130.0):      # w＝這朵的寬（m）
        s = w / 330.0; M = rot(yaw, tilt, az); o = np.array([x, y, z]); rr = 260 * s
        cen = o + M @ np.array([0, 0, 75 * s]); lo = cen - rr * 1.12; hi = cen + rr * 1.12
        f = lambda v, d, L, n: int(np.clip((v + L) / d, 0, n))
        stamp(F, V[c], M, o, s, f(lo[0], DX, LX / 2, NX), f(hi[0], DX, LX / 2, NX), f(lo[1], DX, LY / 2, NY), f(hi[1], DX, LY / 2, NY), f(lo[2], DZ, 0, NZ), f(hi[2], DZ, 0, NZ), k)
    # 主柱四周往外冒的花椰菜：越高越大
    for z in np.arange(900, 9800, 780.0):
        t = z / 11200; n = 10; a0 = rng.uniform(0, 6.28); cr = np.interp(z, [p[2] for p in P[:14]], R[:14]); cx = np.interp(z, [p[2] for p in P[:14]], [p[0] for p in P[:14]]); cy = np.interp(z, [p[2] for p in P[:14]], [p[1] for p in P[:14]])
        for i in range(n):
            a = a0 + i * 6.283 / n + rng.normal(0, .22); w = rng.choice([2400, 3200, 4200, 5800]) * rng.uniform(.9, 1.15) * (.85 + .4 * t); q = cr - w * .10
            put(cx + q * np.cos(a), cy + q * np.sin(a), z + rng.normal(0, 260), w, rng.uniform(0, 6.28), rng.uniform(.65, 1.05), a, int(rng.integers(0, 3)))
    for x, y, h, r in fl:
        for i in range(3): put(AX + x + (rng.normal(0, .35 * r) if i else 0), AY + y + (rng.normal(0, .35 * r) if i else 0), h - r * (1.0 + .5 * i), r * (2.3 - .3 * i), rng.uniform(0, 6.28), rng.uniform(0, .3), rng.uniform(0, 6.28), int(rng.integers(0, 3)))
        for z in np.arange(700, h - r * .8, 900.0):
            for i in range(8):
                a = i * .785 + rng.normal(0, .25) + z; w = rng.uniform(.8, 1.9) * r; q = r * .85 * (1 - .45 * z / h) - w * .10
                put(AX + x + q * np.cos(a), AY + y + q * np.sin(a), z + rng.normal(0, 200), w, rng.uniform(0, 6.28), rng.uniform(.6, 1.0), a, int(rng.integers(0, 3)))
    print('花椰菜', flush=True)
    g = lambda c, s: noise((NY, NX), (c / DX, c / DX), s)
    str_ = noise((60, 720), (24, 16), 3) + .5 * noise((60, 720), (17, 6), 4); str_[:, -1] = str_[:, 0]
    ma = 1.0 / (1.0 + np.exp(-2.2 * g(760, 7))) * 1.6 * np.clip(g(4200, 8) * .8 + .4, 0, 1)
    anvil(F, I, str_.astype(np.float32), (g(5200, 5) + .55 * g(1900, 6) + .30 * g(800, 12)).astype(np.float32), ma.astype(np.float32), AX - 1300, AY)
    for i in range(5):      # 穿出鐵砧的雲頂
        a = i * 1.257; put(AX - 1500 + 1500 * np.cos(a), AY + 1500 * np.sin(a), 10500 + (500 if i == 0 else 90 * i), 3400, a, .25, a, i % 3)
    # 雲底：大致同高，往內收
    zb = 1080 + 170 * g(3000, 9) + 60 * g(900, 10)
    z = (np.arange(NZ, dtype=np.float32) + .5) * DZ
    for k in range(int(3400 / DZ)): F[k] = np.minimum(F[k], (z[k] - zb) * .8)
    F[:, :2] = F[:, -2:] = -900; F[:, :, :2] = F[:, :, -2:] = -900; F[-2:] = -900
    return F, I

def fib(n):
    i = np.arange(n) + 0.5; ph = np.arccos(1 - 2 * i / n); th = np.pi * (1 + 5 ** .5) * i
    return np.stack([np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)], 1)

def visib(F):      # 四分之一格：看得到多少天空、多少海面
    e = np.clip(F[2::4, 2::4, 2::4] / 120 + .5, 0, 1).astype(np.float32); sk = np.zeros_like(e); se = np.zeros_like(e); ns = 0
    for d in fib(30):
        if abs(d[2]) < .1: continue
        od = np.zeros_like(e)
        for st in (250, 600, 1200, 2200, 4000): od += nd.shift(e, (-d[2] * st / DZ / 4, -d[1] * st / DX / 4, -d[0] * st / DX / 4), order=1, cval=0) * st * .0011
        v = np.exp(-od) * abs(d[2])
        if d[2] > 0: sk += v; ns += d[2]
        else: se += v
    return sk / ns, se / ns

@nb.njit(parallel=True, fastmath=True, cache=True)
def render(F, SK, I, cam, hd, pt, tf, W, H, sun):
    out = np.zeros((H, W, 3), np.float32); nz, ny, nx = F.shape
    ch, sh, cp, sp = np.cos(hd), np.sin(hd), np.cos(pt), np.sin(pt)
    for v in nb.prange(H):
        for u in range(W):
            a, b = (2 * (u + .5) / W - 1) * tf * W / H, (1 - 2 * (v + .5) / H) * tf
            fw = cp - b * sp; dz = sp + b * cp; dx = fw * sh + a * ch; dy = fw * ch - a * sh; n = np.sqrt(dx * dx + dy * dy + dz * dz); dx /= n; dy /= n; dz /= n
            t0, t1 = 0.0, 90000.0
            for p, d, lo, hi in ((cam[0], dx, -LX / 2, LX / 2), (cam[1], dy, -LY / 2, LY / 2), (cam[2], dz, 0.0, LZ)):
                if abs(d) < 1e-6: d = 1e-6
                q, w = (lo - p) / d, (hi - p) / d; t0 = max(t0, min(q, w)); t1 = min(t1, max(q, w))
            T = 1.0; r = g = bl = 0.0; t = t0 + 40.0 * ((u * 7 + v * 13) % 11) / 11
            while t < t1 and T > .01:
                x, y, z = cam[0] + dx * t, cam[1] + dy * t, cam[2] + dz * t
                i, j, k = int((x + LX / 2) / DX), int((y + LY / 2) / DX), int(z / DZ)
                if i < 0 or j < 0 or k < 0 or i >= nx or j >= ny or k >= nz: t += 60; continue
                f = F[k, j, i]
                if f <= 0: t += max(30.0, min(500.0, -f * .6)); continue
                ice = I[k // 2, j // 2, i // 2]; dn = min(1.0, f / (60 + 500 * ice)) * (.02 - .016 * ice); st = 35.0; od = 0.0; s = 60.0
                for m in range(9):
                    X, Y, Z = x + sun[0] * s, y + sun[1] * s, z + sun[2] * s
                    i, j, l = int((X + LX / 2) / DX), int((Y + LY / 2) / DX), int(Z / DZ)
                    if i < 0 or j < 0 or l < 0 or i >= nx or j >= ny or l >= nz: break
                    if F[l, j, i] > 0: od += s * .5 * .012 * min(1.0, F[l, j, i] / 100)
                    s *= 1.65
                L = .55 * np.exp(-od) + .3 * np.exp(-od * .25) + .12 * np.exp(-od * .06); h = min(1.0, z / 11000); q = SK[k // 4, j // 4, i // 4]
                A = T * (1 - np.exp(-dn * st)); T *= np.exp(-dn * st)
                r += A * (L * 2.1 + q * .16 + .05); g += A * (L * (.62 + .62 * h) + q * .20 + .05); bl += A * (L * (.26 + .52 * h) + q * .36 + .09); t += st
            e = max(0.0, dz); br, bg, bb = .95 * np.exp(-e * 7) + .16, .50 * np.exp(-e * 5) + .24, .25 * np.exp(-e * 3) + .40
            out[v, u, 0] = r + T * br; out[v, u, 1] = g + T * bg; out[v, u, 2] = bl + T * bb
    return out

def preview(F, I, SK, fn):
    az = np.radians(270 - 330.0)      # 太陽在鏡頭左邊；盒子的 +y 指向鏡頭看出去的方向（方位 330）
    el = np.radians(3.0); sun = np.array([np.sin(az) * np.cos(el), np.cos(az) * np.cos(el), np.sin(el)])
    ims = []
    for cam, h, p in (((0., -28000., 900.), -12., 13.), ((-6000., -52000., 9000.), 4., -1.), ((14000., -15000., 5500.), -25., 8.)):
        a = render(F, SK, I, np.array(cam), np.radians(h), np.radians(p), np.tan(np.radians(30)), 960, 540, sun); a = a / (a + .85) * 1.45
        ims.append((np.clip(a, 0, 1) ** (1 / 1.9) * 255).astype(np.uint8))
    Image.fromarray(np.concatenate(ims)).save(fn)

if __name__ == '__main__':
    t0 = time.time(); os.makedirs(sys.argv[2], exist_ok=True); V = load_src(sys.argv[1]); print('讀完 %.0f 秒' % (time.time() - t0), flush=True)
    F, I = build(V); print('雲形 %.0f 秒' % (time.time() - t0), flush=True)
    SK, SE = visib(F); preview(F, I, SK, os.path.join(sys.argv[2], 'preview.png')); print('預覽 %.0f 秒' % (time.time() - t0), flush=True)
    if '--atlas' in sys.argv:
        A = np.zeros((32 * 512, 16 * 1024, 4), np.uint8); up = lambda a, k, n: nd.zoom(a[min(k // n, a.shape[0] - 1)], n, order=1)
        for k in range(NZ): A[(k // 16) * 512:(k // 16 + 1) * 512, (k % 16) * 1024:(k % 16 + 1) * 1024] = np.stack([np.clip(128 + F[k] / 5, 0, 255), np.clip(up(SK, k, 4), 0, 1) * 255, np.clip(up(I, k, 2), 0, 1) * 255, np.clip(up(SE, k, 4), 0, 1) * 255], -1).astype(np.uint8)
        A[:512, :1024, 0] = 0; Image.fromarray(A).save(os.path.join(sys.argv[2], 'T_AzrStorm_Atlas.png'), compress_level=1); print('圖集 %.0f 秒' % (time.time() - t0), flush=True)
