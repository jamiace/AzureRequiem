# -*- coding: utf-8 -*-
"""小雲小樣：先照 AzrReal_Bake 把 512 格圖集壓扁、彎曲、拉長，再照 AzrReal_Media 的 bake 分支補細邊、換成濃度，最後交給 tower_render 畫。
  和 Unreal 的差別：雜訊是自己做的近似（Shape／Detail 貼圖不在這裡），光是 tower_render 的，不是著色器的假光。"""
import numpy as np, numba as nb
import tower_render as R
OLD, NEW = (.5, .95, .45, .7), (.80, .40, .70, .35)      # AzrReal_Bake 兩頭高低的倍率：r19 的、這次改的
TURN = (.6, 1.5, 2.4, 3.3, 4.2, 5.4)      # 小樣裡每朵的轉向（擺位表是隨機的）
R.LIGHT.update({'1618': dict(R.LIGHT['16'], sun=(-71, 23)), '1736': dict(R.LIGHT['dusk'], sun=(-62, 5.5))})      # 同 tower_storm.py 的實拍機位


@nb.njit(fastmath=True, inline='always')
def _r(i, j, k, s):
    n = (i * 73856093) ^ (j * 19349663) ^ (k * 83492791) ^ (s * 2654435761); n = (n ^ (n >> 13)) * 1274126177 & 0x7fffffff; n = (n ^ (n >> 16)) * 1103515245 & 0x7fffffff
    return (n & 1023) / 1023.0, ((n >> 10) & 1023) / 1023.0, ((n >> 20) & 1023) / 1023.0


@nb.njit(fastmath=True)
def f1(x, y, z, s):      # 泡泡：中心 0、溝最大（平均約 0.3）
    i, j, k = int(np.floor(x)), int(np.floor(y)), int(np.floor(z)); b = 9.0
    for c in range(-1, 2):
        for e in range(-1, 2):
            for g in range(-1, 2):
                q = _r(i + g, j + e, k + c, s); u, v, w = i + g + q[0] - x, j + e + q[1] - y, k + c + q[2] - z; b = min(b, u * u + v * v + w * w)
    return min(b, 1.0)


@nb.njit(fastmath=True, inline='always')
def ss(a, b, x): t = min(1.0, max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)


@nb.njit(parallel=True, fastmath=True, cache=True)
def world(S, w, bx, by, bz, hero, dist, tk, O, n, nz):
    """S[z,y,x]＝圖集 R 通道（170 層，8 位元）→ O＝著色器的 s 換成「邊緣厚度 20 m」的等效值；一格 w/2 公尺"""
    fr = lambda v: v - np.floor(v)
    h0, h1, h2 = fr(bx * 1.16), fr(bx * 7.31 + .17), fr(bx * 13.7 + .41); m = w * .5; fade = min(1., max(0., 1.6 - dist / 22000.)); fm = min(1., max(0., 1.55 - dist / 26000.)); nf = min(1., max(0., 2 - dist / 3000.))
    for k in nb.prange(nz):
        for j in range(n):
            for i in range(n):
                O[k, j, i] = -60.; gx, gy = (i - n / 2) * .5, (j - n / 2) * .5; dz = k * m * bz
                if gx * gx + gy * gy > 126 ** 2 or dz > 94 * w: continue
                zz = dz / w; Y = by
                if not hero:
                    u = gx / 110; tp = ss(0., 1., .5 + .65 * u * (1. if h2 > .5 else -1.))
                    gy = (gy + (h0 - .5) * 110 * (u * u - .2) + 16 * np.sin(u * 3.1 + h2 * 6.28)) / (.85 + .35 * tp); gx *= 1.12 + .5 * h1; zz /= (tk[0] + tk[1] * tp) if by > 2.5 else (tk[2] + tk[3] * tp)
                X, Y, Z = min(255., max(1., gx + 128)) * 2 - .5, min(255., max(1., gy + 128)) * 2 - .5, min(169., max(1., zz * 2 - 8)) - .5
                r = R.tri(S, min(X, 510.9), min(Y, 510.9), min(Z, 168.9)); e = (r - 128) * .05 * w / (1 + .6 * (bz - 1) * min(1., max(0., r / 255 * 4 - 1))); s = e; h = min(1., zz / 76); up = ss(.05, .25, h)
                if e < -20: O[k, j, i] = max(e, -60.); continue
                if e < 160:
                    x, y, z = i * m, j * m, k * m
                    mc = 26 * (1 - fm) + fm * (62 * f1(x / 200, y / 200, z / 200, 3) + 40 * f1(x / 100, y / 100, z / 100, 4)); s -= up * (mc - 26) * .22
                    a, b, c = f1(x / 76, y / 76, z / 76, 5), f1(x / 38, y / 38, z / 38, 6), f1(x / 19, y / 19, z / 19, 7); s -= fade * ((1 - up) * 60 * (.4 * a + .35 * b + .25 * c) + up * .6 * (20 * a + 14 * b + 9 * c))
                    if nf > 0: s -= nf * (up * (9 * b + 6 * c) + (1 - up) * 22 * c)
                soft = (110 * (1 - up) + 11 * up) + dist * .001
                v = s / soft * 20
                O[k, j, i] = v if s <= 0 else min(v, 40.) * np.sqrt(.55 + .45 * up)


def view(S, w=24., bx=1.0, by=0, bz=1.25, hero=False, dist=10000., lights=('16', 'dusk'), W=760, H=330, yaw=0., el=2300., fov=None, tk=NEW, ex=(.36, .5)):
    """回傳各種光的小圖。yaw＝從哪邊看（度）；el＝鏡頭比雲底高多少（m）"""
    n, nz = 512, int(94 * w / (w * .5) / bz) + 6; O = np.empty((nz, n, n), np.float32); world(np.ascontiguousarray(S).astype(np.float32), w, bx, by, bz, hero, dist, np.array(tk), O, n, nz); O[:2] = O[-3:] = -60; m = w * .5; c = n * m / 2; a = np.radians(yaw)
    f = fov or 2 * np.degrees(np.arctan(c * .98 / dist * H / W)); o = []
    for q, L in enumerate(lights): o.append(R.shoot(O, m, m, (0, 0, 0), (c - dist * np.sin(a), c - dist * np.cos(a), el), (c, c, 38 * w / bz * .82), f, W, H, L, ex[q], None, .05, 20.)[0])
    return o


def unpack(fn):
    """T_AzrTowerCumWide_Atlas.png → 六朵 [z,y,x,4]"""
    R.Image.MAX_IMAGE_PIXELS = None; A = np.asarray(R.Image.open(fn)); return [np.stack([A[(k // 16) * 512:(k // 16 + 1) * 512, (k % 16) * 1024 + c // 3 * 512:(k % 16) * 1024 + c // 3 * 512 + 512] for k in range(c % 3 * 170, c % 3 * 170 + 170)]) for c in range(6)]
