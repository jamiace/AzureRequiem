# -*- coding: utf-8 -*-
"""積雨雲鐵砧（只有鐵砧，不含塔身），ue_雲資料規格.md 第 2 種的原始密度：軸序 z,y,x、float16，格子和風暴塔那一份完全對齊。
  舊的做法是一圈輪廓乘上放射狀條紋，所以邊緣變成一排等粗的手指。這裡改成：厚度從塔往外一路變薄（最後 8～10 公里只剩薄紗），
  輪廓由大塊的凹凸決定，絲沿著向外散開的風拖尾，粗細長短不同，而且只在變薄的地方露出來。
  密度 1＝冰晶最濃（着色器的 0.0065/m）。用法：python make_anvil.py <輸出資料夾> [--seed 7] [--save] [--big] [--old]（--save 存密度、--big 大張小樣、--old 另外畫現在的鐵砧來對照）"""
import sys, os, time, json, argparse
import numpy as np, numba as nb
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from cirrus_core import *
NX, NY, NZ = 1024, 512, 512; LX, LY, LZ = 48000., 24000., 13500.; DX, DZ = LX / NX, LZ / NZ
Z0 = 272      # 只存這一層以上（7.17 km），下面是空的
CX, CY = 7700., 1500.      # 鐵砧的中心＝主塔頂（盒子座標，m）
EXT = .0065
unit = lambda a: (a - a.mean()) / a.std()
sp = lambda x: np.log1p(np.exp(np.clip(x, -30, 30)))


def maps(seed):
    """平面圖：光學厚度、雲頂高、厚度。先在 48×48 km 上做，再取中間 24 km"""
    n = NX; km = LX / 1000; S = lambda i, *a: spec(n, seed * 100 + i, *a, km=km)
    y, x = np.mgrid[0:n, 0:n].astype(np.float32); x = (x + .5) * DX - LX / 2 - CX; y = (y + .5) * DX - LX / 2 - CY
    r = np.hypot(x, y) + 1.; wx, wy = -1., .10      # 高空風往 −x（鏡頭左邊）
    k = np.exp(-(r / 9000.) ** 2); U = wx * (1 - .15 * k) + x / r * (.62 * (1 - np.exp(-r / 3500)) * np.exp(-r / 22000)); V = wy + y / r * (.62 * (1 - np.exp(-r / 3500)) * np.exp(-r / 22000)) + .10 * S(1, 6, 40, 2.6); q = np.hypot(U, V) + .15; U /= q; V /= q
    wa, wb = 2300 * S(2, 5, 40, 2.4) + 700 * S(3, 1.5, 8, 2.0), 2000 * S(4, 5, 40, 2.4) + 650 * S(5, 1.5, 8, 2.0)      # 輪廓扭成大小不一的幾瓣
    g = np.clip(r / 6000, 0, 1); X, Y = x + wa * g, y + wb * g; th = np.arctan2(Y, -X); R = 8600. + 18500. * (.5 + .5 * np.cos(th)) ** 1.5; u = 1 - np.hypot(X, Y) / R      # 1＝塔、0＝平均的邊
    Lr = np.exp(np.clip(.8 * S(6, 2, 16, 2.0), -.9, 1.6))
    def wind(i, ang, eddy, lo, hi):      # 每一組絲有自己的走向和渦：會彎、會分叉，不是同一把梳子
        a, b = flow(n, seed * 100 + i, eddy, lo / km * KM, hi / km * KM, 2.3, v3=True); t = .8 * np.tanh((ang * S(i + 1, 2, 12, 2.2) + np.arctan2(b, 1 + np.clip(a, -.7, .7))) / .8); return (U * np.cos(t) - V * np.sin(t)).astype(np.float32), (U * np.sin(t) + V * np.cos(t)).astype(np.float32)
    W1, W2 = wind(20, .22, .30, 1.2, 8), wind(22, .34, .42, .8, 6)
    def two(a, L, W=(U, V)): return unit(trail(trail(a.astype(np.float32), *W, L), *W, L * .45))
    wide = two(S(7, .35, 4, 1.4), 45 * Lr); mid = two(np.exp(1.1 * S(17, .10, 1.4, 1.0)), 34 * Lr, W1); fine = two(np.exp(1.4 * S(8, .05, .5, .5)), 30 * Lr, W2); A = ss(-.8, 1.4, S(9, 2, 16, 2.0)); e = .10 + .90 * A ** 1.5
    m = trail((3.4 * (u - .12) - 4.5 * ss(.45, .98, np.abs(y + CY + .5 * wb) / 11500) - 3.2 * ss(.35, 1.08, np.abs(x + CX + 1.3 * wa + .8 * wb) / 23500) + .45 * S(10, 2, 12, 2.1) + .28 * S(11, .8, 4, 1.8)).astype(np.float32), U, V, 22 * Lr)
    m = np.logaddexp(m * 2, 2 * (4.6 * (1 - np.hypot((x + 3000 + .8 * wa) / 12500, (y + .8 * wb) / 9500)))) / 2      # 塔頂四周一定是實的，不會破一個圓洞
    s = 1.25 * m + e * (.42 * wide + .30 * mid + .26 * fine); soft = .12 + .55 * ss(-.8, 1.2, .6 * (1 - A) - wide)      # 有的邊銳利、有的邊化開
    tau = (.20 * soft * sp(s / soft) + 8. * ss(.55, 3.0, m + .22 * mid * (m > 0)) ** 1.35) * np.exp(.28 * wide.clip(-2.5, 2.5) + .28 * mid.clip(-2, 3) + .22 * fine.clip(-2, 3.5) - .12)      # 邊緣是薄紗，往裡才慢慢變成厚雲
    tau = np.maximum(tau - .012, 0) * ss(23800, 21000, np.abs(x + CX)) * ss(11900, 9300, np.abs(y + CY))
    b = ss(.0, 3.4, m); big, mid = S(12, 3, 14, 2.2), S(13, .7, 3.5, 1.6)
    top = 11900. - 750. * (1 - np.clip(u, -.3, 1)) ** 2 + 110. * big + 25 * mid; thk = 190. + 2640. * b ** 1.3 + 90 * mid * b      # 垂下來的圓瘤放在 pouch
    pouch = b * (1 - b) * 4 * np.clip(S(14, .75, 2.2, 1.1), 0, 2.2) * 190 * np.clip(.4 + S(15, 3, 12, 2), 0, 1.5)
    c = slice((n - NY) // 2, (n + NY) // 2); return [a[c].astype(np.float32) for a in (tau, top, thk + pouch)]


@nb.njit(parallel=True, fastmath=True, cache=True)
def fill(tau, top, thk):
    ny, nx = tau.shape; D = np.zeros((NZ - Z0, ny, nx), np.float32)
    for k in nb.prange(NZ - Z0):
        z = (k + Z0 + .5) * DZ
        for j in range(ny):
            for i in range(nx):
                if tau[j, i] <= 0: continue
                c = (top[j, i] - z) / thk[j, i]
                if c <= 0 or c >= 1: continue
                w = min(1., c / .22); w = w * w * (3 - 2 * w); v = min(1., (1 - c) / .55); v = v * v * (3 - 2 * v)      # 頂面清楚、底面鬆
                D[k, j, i] = min(1., tau[j, i] / thk[j, i] / EXT * w * v * 1.62)
    return D


@nb.njit(parallel=True, fastmath=True, cache=True)
def view(D, cam, hd, pt, tf, W, H, sun, S):
    A = np.zeros((H, W), np.float32); B = np.zeros((H, W), np.float32); E = np.zeros((H, W, 3), np.float32); nz, ny, nx = D.shape; zb = Z0 * DZ
    ch, sh, cp, sp_ = np.cos(hd), np.sin(hd), np.cos(pt), np.sin(pt)
    def at(x, y, z):
        i = (x + LX / 2) / DX - .5; j = (y + LY / 2) / DX - .5; k = (z - zb) / DZ - .5
        if i < 0 or j < 0 or k < 0 or i >= nx - 1 or j >= ny - 1 or k >= nz - 1: return 0.
        a, b, c = int(i), int(j), int(k); u, v, w = i - a, j - b, k - c; q = 0.
        for dz in (0, 1):
            for dy in (0, 1): q += (D[c + dz, b + dy, a] * (1 - u) + D[c + dz, b + dy, a + 1] * u) * (v if dy else 1 - v) * (w if dz else 1 - w)
        return q
    for v in nb.prange(H):
        for u in range(W):
            a, b = (2 * (u + .5) / W - 1) * tf * W / H, (1 - 2 * (v + .5) / H) * tf
            fw = cp - b * sp_; dz = sp_ + b * cp; dx = fw * sh + a * ch; dy = fw * ch - a * sh; n = np.sqrt(dx * dx + dy * dy + dz * dz); dx /= n; dy /= n; dz /= n; E[v, u, 0] = dx; E[v, u, 1] = dy; E[v, u, 2] = dz
            t0, t1 = 0., 120000.
            for p, d, lo, hi in ((cam[0], dx, -LX / 2, LX / 2), (cam[1], dy, -LY / 2, LY / 2), (cam[2], dz, zb, LZ)):
                if abs(d) < 1e-6: d = 1e-6
                q, w = (lo - p) / d, (hi - p) / d; t0 = max(t0, min(q, w)); t1 = min(t1, max(q, w))
            if t1 <= t0: continue
            st = max(35., (t1 - t0) / S); T = 1.; L = 0.; t = t0 + st * ((52.9829189 * ((.06711056 * u + .00583715 * v) % 1.)) % 1.)
            while t < t1 and T > .01:
                x, y, z = cam[0] + dx * t, cam[1] + dy * t, cam[2] + dz * t; d = at(x, y, z); t += st
                if d < 1e-4: continue
                od = 0.; s = 90.; p = 0.
                for m in range(8): od += at(x + sun[0] * s, y + sun[1] * s, z + sun[2] * s) * EXT * (s - p) * 1.1; p = s; s *= 1.7
                al = 1 - np.exp(-d * EXT * st); L += T * al * (.62 * np.exp(-od) + .28 * np.exp(-od * .25) + .10 * np.exp(-od * .06)); T *= 1 - al
            A[v, u] = 1 - T; B[v, u] = L
    return A, B, E


def look(A, B, E, dusk):
    l = lambda c: (np.array(c) / 255.) ** 2.2; e = np.clip(E[..., 2:], 0, 1)
    if dusk:
        h = np.clip(.5 - .5 * E[..., :1], 0, 1); sky = l([250, 160, 85]) * np.exp(-e * 7) * h + l([120, 100, 160]) * (1 - np.exp(-e * 7) * h); lit, dk = l([255, 200, 190]) * 1.25, l([98, 72, 112])
    else:
        k = np.clip(e / .55, 0, 1) ** .55; m = np.clip(k * 2, 0, 1); g = np.clip(k * 2 - 1, 0, 1); sky = (l([135, 185, 222]) * (1 - m) + l([35, 115, 188]) * m) * (1 - g) + l([10, 72, 145]) * g; lit, dk = l([253, 253, 253]) * 1.1, l([128, 156, 190])
    sky = np.where(E[..., 2:] < 0, l([88, 60, 90] if dusk else [60, 100, 140]), sky)
    return (np.clip(sky * (1 - A[..., None]) + lit * B[..., None] + dk * (A - B)[..., None], 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)


def to_edge(D):
    """密度 → 風暴塔貼圖 R 通道用的「到雲面的距離」（m）。着色器對冰晶算的是 d0＝s/300、濃度＝d0×(0.3＋0.7 d0)，這裡反過來解。
    沒有雲的地方照水平距離給負值，引擎才跳得過去；B（冰晶）除了塔身以外一律填 1，邊緣才不會被塔身的硬邊算法切到。"""
    d0 = (-.3 + np.sqrt(.09 + 2.8 * np.clip(D, 0, 1))) / 1.4; from scipy import ndimage as nd
    out = nd.distance_transform_edt(D[::2, ::2, ::2] < 1e-3, sampling=(DZ * 2, DX * 2, DX * 2)).astype(np.float32); out = np.repeat(np.repeat(np.repeat(out, 2, 0), 2, 1), 2, 2)
    return np.where(D > 1e-3, 300 * d0, -np.clip(out - 60, 0, 640)).astype(np.float32)


def from_r8(e):
    """模擬 Unreal：存成 8 位元（一階 5 m）再讀回濃度"""
    r = np.clip(np.round(128 + e / 5), 0, 255); d = np.clip((r - 128) * 5 / 300, 0, 1); return (d * (.3 + .7 * d)).astype(np.float32)


CAMS = (((-2000., -26000., 120.), -28., 19., 40.), ((-30000., -20000., 9000.), 60., 8., 45.), ((-13000., -9000., 10200.), -12., 4., 60.))      # 低空仰看左端、遠側、貼近雲邊


def preview(D, W=560, H=380, S=170):
    c = []
    for dusk, el in ((True, 4.), (False, 48.)):
        az = np.radians(-60.); el = np.radians(el); sun = np.array([np.sin(az) * np.cos(el), np.cos(az) * np.cos(el), np.sin(el)])
        c += [look(*view(D, np.array(cam), np.radians(h), np.radians(p), np.tan(np.radians(f / 2)), W, H, sun, S), dusk) for cam, h, p, f in CAMS[:2 if dusk else 3]]
    return np.concatenate(c, 0)


def old():
    import make_storm as ms
    g = lambda c, s: ms.noise((NY, NX), (c / DX, c / DX), s); st = ms.noise((60, 720), (24, 16), 3) + .5 * ms.noise((60, 720), (17, 6), 4); st[:, -1] = st[:, 0]
    ma = 1 / (1 + np.exp(-2.2 * g(760, 7))) * 1.6 * np.clip(g(4200, 8) * .8 + .4, 0, 1); F = np.full((NZ, NY, NX), -900., np.float32); I = np.zeros((NZ // 2, NY // 2, NX // 2), np.float32)
    ms.anvil(F, I, st.astype(np.float32), (g(5200, 5) + .55 * g(1900, 6) + .30 * g(800, 12)).astype(np.float32), ma.astype(np.float32), CX, CY)
    d = np.clip((F[Z0:] - 60) / 330, 0, 1); return d * (.3 + .7 * d)


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('out'); p.add_argument('--seed', type=int, default=7); p.add_argument('--old', action='store_true'); p.add_argument('--save', action='store_true'); p.add_argument('--big', action='store_true'); a = p.parse_args(); os.makedirs(a.out, exist_ok=True); t = time.time()
    if a.old: Image.fromarray(preview(old())).save(os.path.join(a.out, '鐵砧_舊.png')); print('舊 %.0f 秒' % (time.time() - t)); sys.exit()
    tau, top, thk = maps(a.seed); D = fill(tau, top, thk); print('鐵砧 %.0f 秒，最濃 %.2f' % (time.time() - t, D.max()), flush=True)
    Image.fromarray((255 * (1 - np.exp(-tau))).astype(np.uint8)[::-1]).save(os.path.join(a.out, '鐵砧俯視_s%d.png' % a.seed)); Image.fromarray(preview(D)).save(os.path.join(a.out, '鐵砧_s%d.png' % a.seed)); print('小樣 %.0f 秒' % (time.time() - t), flush=True)
    if a.big:      # 大張小樣：上＝原始密度、下＝轉成 8 位元再讀回來
        e = to_edge(D); Q = from_r8(e); print('8 位元最大誤差 %.3f' % np.abs(Q - D).max(), flush=True)
        sun = lambda el: np.array([np.sin(-1.047) * np.cos(el), np.cos(-1.047) * np.cos(el), np.sin(el)]); r = []
        for V in (D, Q):
            r.append(np.concatenate([look(*view(V, np.array(CAMS[0][0]), np.radians(-24.), np.radians(21.), np.tan(np.radians(18.)), 800, 520, sun(el), 220), k) for k, el in ((True, .07), (False, .84))], 1))
        Image.fromarray(np.concatenate(r)).save(os.path.join(a.out, '鐵砧大圖_s%d.png' % a.seed)); print('大圖 %.0f 秒' % (time.time() - t), flush=True)
    if a.save:
        np.save(os.path.join(a.out, 'anvil_density_s%d.npy' % a.seed), D.astype(np.float16))
        json.dump(dict(axis='z,y,x', shape=list(D.shape), dx_m=DX, dz_m=DZ, z_start_index=Z0, box_m=[LX, LY, LZ], tower_centre_m=[CX, CY], extinction_per_m_at_1=EXT), open(os.path.join(a.out, 'anvil_density_s%d.json' % a.seed), 'w'), indent=1)
