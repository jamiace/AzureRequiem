# -*- coding: utf-8 -*-
"""塔前面的小雲：六朵獨立的積雲（0、1 高，2、3 中，4、5 扁），換掉大氣模擬的那份（像珊瑚）和第五版的第一份（像光滑的尖石頭）。
  做法：手擺大小懸殊的圓頂 → 每顆往外、往上長兩代小圓頂 → 四級往外鼓（上一級的溝裡少長、只有頂部長得滿）→ 雲底切平。
  邊緣濃淡寫在 R 通道的坡度裡：著色器只認「到雲面幾公尺」、固定十幾公尺就變濃，所以鬆軟處讓數值爬得慢（約 1/4），同一段著色器就畫出又寬又淡的邊，
  它再補的細雜訊也會在那裡咬出碎絮；花椰菜頂維持原坡度。試過「大圓頂＋五級雜訊往內挖」：細的地方斷成一塊塊浮在旁邊，淘汰。
  格式同 make_cumulus_hd.py --packwide：python tower_small.py <輸出資料夾> [只做哪幾朵，如 013] → T_AzrTowerCumWide_Atlas.png、preview.jpg；加 --draft 只畫小樣
  單位＝貼圖的一格。小樣（small_view.py）先套過著色器的彎曲、壓扁再畫。數值都是【提案】"""
import numpy as np, numba as nb, sys, os, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import tower_hier as TH, tower_detail as D, small_view as V
from scipy import ndimage as nd
N, NZ, BASE = 512, 192, 24.
LV = ((58, 17), (28, 10), (14, 5.5), (7.5, 2.8))      # 每級圓頂的大小、鼓多少（格）
SEED = (11, 12, 13, 14, 15, 16)
# 每朵的大圓頂：x、y（相對中心）、離雲底的高、半徑
SHAPES = [
 [(-62, 0, 44, 40), (-50, 10, 82, 30), (-34, 2, 97, 19), (-72, -12, 70, 20), (8, 22, 38, 36), (30, -30, 30, 27), (72, 10, 47, 34), (86, 2, 67, 20), (122, -8, 24, 24), (152, 8, 16, 17), (178, 0, 11, 11), (-112, -6, 24, 26), (-142, 8, 14, 15), (-10, -46, 22, 24), (-46, -52, 18, 20), (40, 44, 26, 26)], 
 [(-105, 6, 34, 34), (-118, 0, 58, 24), (-98, 12, 70, 17), (-60, -24, 26, 27), (-28, 18, 26, 30), (48, 0, 44, 42), (56, 14, 82, 30), (74, 4, 95, 20), (36, 8, 97, 15), (98, -16, 42, 29), (112, 6, 62, 19), (138, 10, 22, 22), (10, -44, 20, 23), (66, -52, 18, 21), (-150, 0, 14, 16), (168, -4, 12, 12)], 
 [(-20, 8, 38, 38), (2, 0, 62, 27), (-14, 16, 76, 18), (-66, -10, 34, 33), (-84, 4, 55, 21), (38, -18, 28, 29), (74, 12, 30, 30), (82, 16, 48, 18), (116, 0, 17, 19), (-118, 10, 18, 21), (-146, 4, 11, 12), (18, -50, 17, 19), (-40, -46, 18, 21), (142, 6, 10, 10), (30, 42, 22, 24)], 
 [(62, 0, 30, 32), (70, 8, 54, 24), (54, -4, 68, 16), (86, -10, 44, 18), (18, 12, 22, 25), (-22, -10, 18, 22), (-52, 14, 24, 25), (-60, 10, 38, 15), (-94, 0, 14, 17), (-122, 8, 10, 11), (108, 14, 16, 18), (134, 4, 10, 11), (24, -42, 14, 17), (-14, 38, 15, 18)], 
 [(-88, 0, 20, 24), (-96, 6, 34, 16), (-44, -12, 15, 20), (-8, 10, 16, 21), (28, -4, 24, 26), (38, 2, 42, 17), (26, 10, 50, 11), (70, 8, 15, 18), (104, -8, 18, 20), (110, -6, 30, 12), (140, 4, 10, 12), (-124, -8, 12, 14), (-152, 4, 9, 9), (8, -36, 11, 14), (60, 34, 12, 15), (168, 0, 8, 7)], 
 [(-130, -14, 14, 17), (-104, 4, 14, 17), (-112, 8, 22, 10), (-66, 16, 12, 15), (-30, -6, 17, 20), (-20, -2, 30, 14), (12, 22, 13, 17), (46, -14, 14, 17), (84, 6, 16, 18), (92, 2, 28, 11), (126, -18, 10, 12), (150, 4, 9, 9), (-10, -44, 10, 13), (40, 40, 10, 13), (-60, -34, 10, 12)]]


def kids(P, g):
    """每顆圓頂往外、往上長兩代；大小差很多（多數小、少數大）"""
    A, cur = [tuple(p) for p in P], P
    for q in range(2):
        nx = []
        for x, y, z, r in cur:
            for _ in range(int(g.integers(4, 9) if q == 0 else g.integers(2, 6))):
                cz = g.uniform(-.15, 1); s = np.sqrt(1 - cz * cz); a = g.uniform(0, 6.28); k = r * (.22 + .42 * g.random() ** 1.8); d = r * g.uniform(.72, .98)
                if k >= 4.5: nx.append((x + d * s * np.cos(a), y + d * s * np.sin(a), z + d * cz * .95, k))
        A += nx; cur = nx
    return A


def floor(P, g):
    """低處的圓頂之間補一層矮墩，雲底連成一片平的，不是一坨坨垂下來"""
    L = sorted(p for p in P if p[2] < 48); o = []
    for a, b in zip(L, L[1:] + L[-1:]):
        r = min(26., .85 * min(a[3], b[3]) + 5)
        for t in (0, .33, .67): o.append(tuple(a[i] + (b[i] - a[i]) * t + g.normal(0, 3) for i in range(2)) + (r * .55, r))
    return o


@nb.njit(parallel=True, fastmath=True, cache=True)
def balls(F, B, W, wa):
    nz, ny, nx = F.shape
    for z in nb.prange(nz):
        for b in range(len(B)):
            X, Y, Z, r = B[b]; R = r * 1.25 + 6 + wa; k = .30 * r + 1.5; w = min(wa, .45 * r)
            if abs(z - Z) > R: continue
            for y in range(max(0, int(Y - R)), min(ny, int(Y + R) + 1)):
                for x in range(max(0, int(X - R)), min(nx, int(X + R) + 1)):
                    a, c, e = x - X + w * W[0, z // 2, y // 2, x // 2], y - Y + w * W[1, z // 2, y // 2, x // 2], z - Z + w * W[2, z // 2, y // 2, x // 2]
                    d = r - np.sqrt(a * a + c * c + e * e); f = F[z, y, x]
                    if d < f - k: continue
                    h = min(1., max(0., .5 + .5 * (d - f) / k)); F[z, y, x] = f * (1 - h) + d * h + k * h * (1 - h)


@nb.njit(parallel=True, fastmath=True, cache=True)
def puff(F, W, A, P, lam, amp, seed, O, B):
    """在雲面往外鼓一級，圓頂大小差四倍；P＝上一級的圓頂值（溝裡少長），B＝這一級的，給下一級用"""
    nz, ny, nx = F.shape
    for z in nb.prange(nz):
        for y in range(ny):
            for x in range(nx):
                f = F[z, y, x]; O[z, y, x] = f; B[z, y, x] = .55
                if abs(f) > 1.8 * amp + 3: continue
                i2, j2, k2 = x // 2, y // 2, z // 2; px, py, pz = x / lam + .33 * W[0, k2, j2, i2], y / lam + .33 * W[1, k2, j2, i2], z / lam + .33 * W[2, k2, j2, i2]
                i, j, k = int(np.floor(px)), int(np.floor(py)), int(np.floor(pz)); b = 9.
                for c in range(-1, 2):
                    for e in range(-1, 2):
                        for g in range(-1, 2):
                            q = V._r(i + g, j + e, k + c, seed); u, v, w = i + g + q[0] - px, j + e + q[1] - py, k + c + q[2] - pz; r = .42 + .95 * V._r(k + c, i + g, j + e, seed + 7)[0] ** 2; b = min(b, (u * u + v * v + w * w) / (r * r))
                m = max(0., 1 - b) ** .6; B[z, y, x] = min(1., 1.1 * m); O[z, y, x] = f + amp * A[z // 4, y // 4, x // 4] * (.35 + .65 * P[z, y, x]) * (1.15 * m - .45)


def whole(F):
    """只留最大的一塊；細脖子（半徑約 4 格以下）連著的疙瘩也拿掉"""
    H = F[::2, ::2, ::2]; L, _ = nd.label(H > 4); c = np.bincount(L.ravel()); c[0] = 0; far = nd.distance_transform_edt(L != c.argmax()).astype(np.float32) * 2
    return np.minimum(F, 8 - np.repeat(np.repeat(np.repeat(far, 2, 0), 2, 1), 2, 2))


def one(P, seed):
    """→ F：到雲面的距離（格，正＝裡面）、E：寫進 R 通道的值（鬆軟處爬得慢）"""
    g = np.random.default_rng(seed); sh, hs, qs = ((NZ // k, N // k, N // k) for k in (1, 2, 4)); n = lambda s, c, k: TH.noise(s, (c,) * 3, seed * 37 + k)
    W = np.stack([n(hs, 22., i) + .5 * n(hs, 9., i + 5) for i in range(3)]).astype(np.float32); F = np.full(sh, -90., np.float32)
    balls(F, np.array([(x + N / 2, y + N / 2, z + BASE, r) for x, y, z, r in kids(P, g) + floor(P, g)], float), W, 9.)
    f2 = (np.arange(NZ, dtype=np.float32)[:, None, None] - BASE - 3 * TH.noise((N, N), (60., 60.), seed + 3)) * .8; h = np.clip(.5 + .5 * (f2 - F) / 9, 0, 1); F = D.sdf(f2 * (1 - h) + F * h - 9 * h * (1 - h), 1.)
    S = nd.gaussian_filter(F[::4, ::4, ::4], 2.5); gr = np.gradient(S); up = -gr[0] / (np.sqrt(sum(q * q for q in gr)) + 1e-3)
    crown = np.clip(.50 + .45 * up + .32 * n(qs, 20., 60) + .22 * n(qs, 9., 61) + np.clip((np.arange(qs[0])[:, None, None] * 4 - BASE - 25) / 60, -.5, .35), 0, 1.25).astype(np.float32)      # 0 鬆軟、1 花椰菜：朝上、高處多，再加疏密不均
    P1 = np.full(sh, .6, np.float32); O, B = np.empty_like(F), np.empty_like(F)
    for i, (lam, amp) in enumerate(LV):
        A = np.clip(crown * (1 if i else .8) + (.35 if i == 0 else .12) + .3 * n(qs, max(lam * .7, 6), 70 + i), 0, 1.3).astype(np.float32); w = W if lam > 18 else np.stack([n(hs, lam * .45, 80 + 3 * i + q) for q in range(3)]).astype(np.float32)
        puff(F, w, A, P1, lam, amp, seed + i, O, B); F, O, P1, B = D.sdf(whole(O) if i > 1 else O, 1.), F, B, P1
    s = np.clip(D.zoom(crown, sh, (0, 0, 0), (.25,) * 3), 0, 1); G = np.clip(.22 + .70 * s, .2, .9); rag = 5 * (n(sh, 13., 90) + .6 * n(sh, 6., 91) + .4 * n(sh, 3.2, 92))
    R = np.maximum(F, -40) + rag * (1 - s) * np.exp(-(F / 14) ** 2); E = np.where(R > 0, G * np.minimum(R, 16) + (1.9 - .9 * G) * np.clip(R - 16, 0, None), R * np.maximum(G, .4)); E = np.where(F < -14, np.minimum(E, -3), E)
    L, _ = nd.label(E[::2, ::2, ::2] > 0); c = np.bincount(L.ravel()); c[0] = 0; m = np.repeat(np.repeat(np.repeat((L > 0) & (L != c.argmax()), 2, 0), 2, 1), 2, 2); E[m] = np.minimum(E[m], 1.)      # 脫離雲身的只留淡淡一抹，不會變成一塊塊保麗龍
    E[:12] = np.minimum(E[:12], -4); E[-18:] = -13; return F, E.astype(np.float32)


if __name__ == '__main__':
    import make_cumulus_hd as H
    out = sys.argv[1]; todo = [int(v) for v in (sys.argv[2] if len(sys.argv) > 2 and sys.argv[2].isdigit() else '012345')]; t = time.time(); ims = []; dirs = []; os.makedirs(out, exist_ok=True)
    for i in todo:
        F, E = one(SHAPES[i], SEED[i]); d = '%s/s%d' % (out, i); os.makedirs(d, exist_ok=True); dirs.append(d); r = np.clip(np.round(128 + E * 10), 0, 255).astype(np.uint8); r[:, [0, -1]] = 0; r[:, :, [0, -1]] = 0; np.save(d + '/r.npy', r[8:178])
        ims.append(np.concatenate(V.view(r[8:178], bx=V.TURN[i], by=i, lights=('1618', '1736')), 1)); o = r[8:178] > 128; print(i, '上下、前後、左右：', *[tuple(int(v) for v in np.where(o.any(a))[0][[0, -1]]) for a in ((1, 2), (0, 2), (0, 1))], end=' ', flush=True)
        if '--draft' not in sys.argv:
            _, sk, cr, sea, _ = H.finish(np.ascontiguousarray(F.transpose(2, 1, 0))); Q = np.stack([r.transpose(2, 1, 0)] + [(np.clip(v, 0, 1) * 255).astype(np.uint8) for v in (sk, .25 + .75 * cr, sea)], -1); Q[[0, -1]] = 0; Q[:, [0, -1]] = 0      # 溝最暗只到四分之一，不會一個個黑洞
            A = np.zeros((12 * 512, 16 * 512, 4), np.uint8)
            for z in range(NZ): A[(z // 16) * 512:(z // 16 + 1) * 512, (z % 16) * 512:(z % 16 + 1) * 512] = Q[:, :, z].transpose(1, 0, 2)
            V.R.Image.fromarray(A).save(d + '/atlas.png', compress_level=1)
        print('%.0f 秒' % (time.time() - t), flush=True); V.R.Image.fromarray(np.concatenate(ims)).save(out + '/preview.jpg', quality=92)
    if '--draft' not in sys.argv and len(todo) == 6: H.packwide(out + '/T_AzrTowerCumWide_Atlas.png', dirs)
