"""近處立體雲塊：把雲海高度圖（T_AzrSkyKitBU.png 的 G）整張 64 km 做成立體距離場，陡坡掏空、掛上往外翻的圓團。
輸出 1024×1024×64 格（橫 62.5 m、直 62.5 m）：R＝到雲面的距離（0～1＝-320～320 m，正＝裡面）、G＝空曠程度（0～1，平地約 0.5）。
用法：python bake_blocks.py <G 的 .npy（4096²、uint16）> <輸出資料夾> [暫存資料夾]。分 16 塊算，4 核心約十幾分鐘、記憶體約 8 GB"""
import os, sys, time
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import get_context
import numpy as np
from numba import njit
from PIL import Image
from scipy import ndimage as nd
N, NZ, TILE, PAD = 2048, 128, 512, 48; C, CZ = 64000 / N, 4000 / NZ      # 算的時候細一倍，存檔再縮
SHRINK, COUNT, INSET, OUT, SEED = 420., 4600, .42, 190., 7      # 陡坡往內縮幾公尺、整張掛幾顆大團、團心埋進坡面多深（半徑的倍數）、最多比高度圖多出幾公尺【提案】


def height(p):
    t = np.load(p).astype('f4') / 65535.; h = 5000 * (t ** .85 + .12 * (1 - np.exp(-25 * t)) * np.exp(-8 * t)); return h.reshape(N, 2, N, 2).mean((1, 3))


def edt(o):
    with ThreadPoolExecutor(2) as p: a, b = p.map(lambda q: nd.distance_transform_edt(q, sampling=(CZ, C, C)).astype('f4'), (o, ~o))
    return a - b


def cut(a, j, i): return np.take(np.take(a, np.arange(j * TILE - PAD, (j + 1) * TILE + PAD) % N, 0), np.arange(i * TILE - PAD, (i + 1) * TILE + PAD) % N, 1)


@njit(fastmath=True)
def balls(S, P):
    for n in range(len(P)):
        x, y, z, r = P[n]; R = int((r + 70) / C) + 1; Z = int((r + 70) / CZ) + 1; ix, iy, iz = int(np.floor(x / C)), int(np.floor(y / C)), int(z / CZ)
        for k in range(max(iz - Z, 0), min(iz + Z + 1, S.shape[0])):
            for j in range(max(iy - R, 0), min(iy + R + 1, S.shape[1])):
                for i in range(max(ix - R, 0), min(ix + R + 1, S.shape[2])):
                    d = r - np.sqrt((i * C + .5 * C - x) ** 2 + (j * C + .5 * C - y) ** 2 + (k * CZ + .5 * CZ - z) ** 2)
                    if d > S[k, j, i]: S[k, j, i] = d


def opened(s):
    o = (s > 0).astype('f4'); o = np.concatenate([np.ones_like(o[:16]), o]); g = lambda m: nd.gaussian_filter(o, (m / CZ, m / C, m / C), truncate=2.5); return 1 - (.5 * g(120) + .5 * g(330))[16:]


def first(a):
    """這一塊的距離場，和可以掛圓團的坡面點（只取自己範圍內的）"""
    j, i, tmp = a; m = np.load(tmp + '/maps.npy', mmap_mode='r'); h, st, hm, cl = (cut(q, j, i) for q in m); z = (np.arange(NZ) + .5) * CZ
    s = edt(z[:, None, None] < h[None]); np.save(f'{tmp}/s_{j}{i}.npy', s); I = slice(PAD, -PAD); c = np.argwhere((np.abs(s[:, I, I]) < 34) & (st[None, I, I] > .35) & (z[:, None, None] > 550)) + [0, PAD, PAD]
    G = nd.gaussian_filter(s, 2.5); hi = np.array(G.shape) - 1; d = np.stack([G[tuple(np.minimum(c + e, hi).T)] - G[tuple(np.maximum(c - e, 0).T)] for e in np.eye(3, dtype=int)], 1) / [CZ, C, C]; d /= np.maximum(np.linalg.norm(d, axis=1), 1e-4)[:, None]
    q = hm[c[:, 1], c[:, 2]]; w = np.clip((z[c[:, 0]] / q - .35) / .3, .04, 1) * cl[c[:, 1], c[:, 2]]; return np.c_[(c[:, 2] - PAD + i * TILE + .5) * C, (c[:, 1] - PAD + j * TILE + .5) * C, z[c[:, 0]], d[:, 2], d[:, 1], d[:, 0], q, w].astype('f4')


def second(a):
    j, i, tmp = a; m = np.load(tmp + '/maps.npy', mmap_mode='r'); st, hm = cut(m[1], j, i), cut(m[2], j, i); zz = ((np.arange(NZ) + .5) * CZ)[:, None, None]
    s0 = np.load(f'{tmp}/s_{j}{i}.npy'); S = s0 - SHRINK * st[None] * np.clip((zz - 250) / 400, 0, 1) * np.clip(1.25 - zz / hm[None], .12, 1); S = S.astype('f4')      # 越靠近堆頂縮越少
    P = np.load(tmp + '/balls.npy'); P[:, 0] = (P[:, 0] - (i * TILE - PAD) * C + 2000) % 64000 - 2000; P[:, 1] = (P[:, 1] - (j * TILE - PAD) * C + 2000) % 64000 - 2000; e = (TILE + 2 * PAD) * C + 1000; balls(S, P[(P[:, 0] < e) & (P[:, 1] < e)]); S = np.minimum(S, s0 + OUT + 45 * st[None]); del s0      # 多出太多的話，飛近時雲堆會長胖
    s = nd.gaussian_filter(edt(nd.gaussian_filter(S, .7) > 0), .8); lab, n = nd.label(s > -10); ok = np.zeros(n + 1, bool); ok[np.unique(lab[:6])] = True; s = np.where((lab > 0) & ~ok[lab], np.minimum(s, -60), s)      # 沒連到底的小塊收掉
    s = nd.gaussian_filter(np.where((s < 0) & (opened(s) < .30), 40, s), 1.); o = opened(s)      # 快被包住的空洞填起來，不然看進去是黑洞
    v = np.stack([np.clip(s / 640 + .5, 0, 1), np.clip(o, 0, 1)], -1)[:, PAD:-PAD, PAD:-PAD]; return j, i, np.round(v.reshape(NZ // 2, 2, TILE // 2, 2, TILE // 2, 2, 2).mean((1, 3, 5)) * 255).astype('u1')


if __name__ == '__main__':
    out = sys.argv[2]; tmp = sys.argv[3] if len(sys.argv) > 3 else out + '/tmp'; os.makedirs(tmp, exist_ok=True); t0 = time.time(); g = np.random.default_rng(SEED); G = lambda a, s: nd.gaussian_filter(a, s, mode='wrap')
    h = height(sys.argv[1]); a = G(h, 4); sl = np.hypot(np.roll(a, -1, 0) - np.roll(a, 1, 0), np.roll(a, -1, 1) - np.roll(a, 1, 1)) / (2 * C); hs = G(h, 3); st = np.clip((sl - .55) / .7, 0, 1) * np.clip((hs - 700) / 500, 0, 1); st = G(nd.maximum_filter(st, 7, mode='wrap'), 3)      # 哪裡是高雲堆的陡坡
    cl = G(g.standard_normal((N, N)), 14); np.save(tmp + '/maps.npy', np.stack([h, st, G(nd.maximum_filter(hs, 45, mode='wrap'), 8), np.exp(1.5 * cl / cl.std())]).astype('f4')); J = [(j, i, tmp) for j in range(4) for i in range(4)]
    with get_context('spawn').Pool(2) as p:
        c = np.concatenate(p.map(first, J, 1)).astype('f8'); print('坡面點', len(c), round(time.time() - t0), flush=True)
        # 圓團：大的少、小的多，一區密一區疏；有的長滿小團、有的幾乎光滑。順光時才不會一顆顆一樣大
        c = c[g.random(len(c)) < c[:, 7] * COUNT / c[:, 7].sum()]; r = 150 + 620 * g.random(len(c)) ** 2.6; Q = np.c_[c[:, :3] + c[:, 3:6] * INSET * r[:, None], r]; Q[:, 2] = np.minimum(Q[:, 2], c[:, 6] + 60 - .8 * r); P = [Q]
        for m in (16, 8):
            K = np.repeat(Q, np.minimum(g.poisson(m * np.clip(1.6 * g.random(len(Q)) ** 1.5, .05, 2)), 40), 0); u = 1 - 1.05 * g.random(len(K)); b = g.random(len(K)) * 2 * np.pi; q = np.sqrt(np.maximum(1 - u * u, 0)); r = K[:, 3] * .42 * (.35 + 1.5 * g.random(len(K)) ** 2.4); d = K[:, 3] - .35 * r
            Q = np.c_[K[:, 0] + d * q * np.cos(b), K[:, 1] + d * q * np.sin(b), K[:, 2] + d * u, r]; Q = Q[Q[:, 3] > 45]; P.append(Q)
        P = np.concatenate(P); np.save(tmp + '/balls.npy', P); print('圓團', len(P), flush=True); V = np.zeros((NZ // 2, N // 2, N // 2, 2), 'u1'); k = TILE // 2
        for j, i, v in p.imap_unordered(second, J, 1): V[:, j * k:(j + 1) * k, i * k:(i + 1) * k] = v; print(j, i, round(time.time() - t0), flush=True)
    for j, i, _ in J: os.remove(f'{tmp}/s_{j}{i}.npy')
    np.save(out + '/blocks.npy', V); A = np.zeros((8 * N // 2, 8 * N // 2, 3), 'u1')
    for z in range(NZ // 2): A[z // 8 * 1024:(z // 8 + 1) * 1024, z % 8 * 1024:(z % 8 + 1) * 1024, :2] = V[z]
    Image.MAX_IMAGE_PIXELS = None; Image.fromarray(A).save(out + '/T_AzrSeaBlocks_Atlas.png'); print('完成', round(time.time() - t0))
