# -*- coding: utf-8 -*-
"""一朵積雲、細格：512×512×192（一格約 18 m）。圓頂一顆顆排開（半徑越小越多，彼此不亂疊），大圓頂上長小圓頂。
  輸入也可以是模擬出來的濃度（--sim 檔.npy）：同樣算天空、溝、海面，放進同一種貼圖格式，才能同鏡頭比。
  用法：python make_cumulus_hd.py <輸出資料夾> [--sim dens.npy]"""
import sys, os, time
import numpy as np
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from PIL import Image
N, NZ = 512, 192
def splat(F, C, R, pad):
    for c, r in zip(C, R):
        lo = np.maximum(np.floor(c - r - pad).astype(int), 0); hi = np.minimum(np.ceil(c + r + pad).astype(int) + 1, F.shape)
        if (hi <= lo).any(): continue
        g = [np.arange(lo[k], hi[k], dtype=np.float32) - np.float32(c[k]) for k in range(3)]
        d = r - np.sqrt(g[0][:, None, None] ** 2 + g[1][None, :, None] ** 2 + g[2][None, None, :] ** 2)
        s = F[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]]
        np.maximum(s, d, out=s)

def noise(shape, cell, rng):
    g = rng.normal(0, 1, [int(np.ceil(s / cell)) + 4 for s in shape]).astype(np.float32)
    x = np.meshgrid(*[np.arange(s, dtype=np.float32) / cell + 1 for s in shape], indexing='ij')
    return nd.map_coordinates(g, x, order=3, prefilter=True)

def preview(sd, sk, cr, sea, e, fn):      # 從側面看的簡單畫面：先看形狀再進遊戲
    L = np.array([-0.55, -0.45, 0.70]); L /= np.linalg.norm(L)
    od = np.zeros_like(e)
    for st in (4, 8, 14, 22, 34, 52, 76): od += nd.shift(e, -L * st, order=1, cval=0) * st * 0.22
    sun = 0.75 * np.exp(-od * 0.55) + 0.25 * np.exp(-od * 0.10)
    a = np.clip(sd / 1.6, 0, 1) * 0.8
    T = np.ones((N, NZ)); I = np.zeros((N, NZ, 3))
    for y in range(N):
        c = sun[:, y, :, None] * np.array([1.0, .97, .92]) * 0.95 + (sk[:, y, :, None] * np.array([.34, .47, .66]) + sea[:, y, :, None] * np.array([.10, .16, .20])) * (0.4 + 0.6 * cr[:, y, :, None])
        I += (T * a[:, y])[..., None] * c; T *= 1 - a[:, y]
    bg = np.array([.30, .50, .74]); I += T[..., None] * bg
    im = (np.clip(I, 0, 1) ** (1 / 1.6) * 255).astype(np.uint8).transpose(1, 0, 2)[::-1]
    Image.fromarray(im).resize((N * 3, NZ * 3), 3).save(fn)


TOWERS = [(190, 262, 56, 92), (262, 236, 60, 128), (340, 272, 50, 104), (410, 250, 40, 58), (122, 252, 38, 48), (286, 330, 46, 60), (218, 176, 44, 54), (354, 192, 38, 46)]

def fib(n):
    i = np.arange(n) + 0.5; ph = np.arccos(1 - 2 * i / n); th = np.pi * (1 + 5 ** .5) * i
    return np.stack([np.cos(th) * np.sin(ph), np.sin(th) * np.sin(ph), np.cos(ph)], 1)

def depth(p, C, R, tree, rmax):      # 點在已經有的圓頂裡面多深
    out = np.full(len(p), -1e9)
    near = tree.query_ball_point(p, rmax * 1.02)
    for a, q in enumerate(near):
        if q: out[a] = (R[q] - np.linalg.norm(C[q] - p[a], axis=1)).max()
    return out

def cover(C, R, rlo, rhi, rng, pack, sink):
    """在目前的雲面上撒圓頂：先大後小，跟已經放的離太近就不放 → 每一顆都看得出來"""
    P, PR = [], []
    n = int(np.clip(2.2 * np.sum(4 * np.pi * R ** 2) / (np.pi * rlo ** 2), 200, 260000))
    w = R ** 2 / np.sum(R ** 2); idx = rng.choice(len(R), n, p=w)
    d = rng.normal(0, 1, (n, 3)); d /= np.linalg.norm(d, axis=1, keepdims=True)
    p = C[idx] + d * R[idx][:, None]
    tree = cKDTree(C); dd = depth(p, C, R, tree, R.max())
    ok = (dd < 0.6) & (p[:, 2] > 4)
    if rhi < 16:
        q = np.clip(p.astype(int), 0, [N - 1, N - 1, NZ + 7]); ok &= PATCH[q[:, 0], q[:, 1], q[:, 2]] + 0.25 * d[:, 2] > (0.05 if rhi > 7 else 0.35)
    p, d = p[ok], d[ok]
    r = rlo * (rhi / rlo) ** (rng.random(len(p)) ** 1.6); r *= 0.75 + 0.35 * np.clip(d[:, 2] + 0.3, 0, 1)
    o = np.argsort(-r); p, d, r = p[o], d[o], r[o]
    cell, grid = rhi * 2 * pack, {}
    keep = []
    for a in range(len(p)):
        g = tuple((p[a] // cell).astype(int)); hit = False
        for x in (-1, 0, 1):
            for y in (-1, 0, 1):
                for z in (-1, 0, 1):
                    for b in grid.get((g[0] + x, g[1] + y, g[2] + z), ()):
                        if ((p[a] - p[b]) ** 2).sum() < (pack * (r[a] + r[b])) ** 2: hit = True; break
                    if hit: break
                if hit: break
            if hit: break
        if not hit: grid.setdefault(g, []).append(a); keep.append(a)
    p, d, r = p[keep], d[keep], r[keep]
    return p - d * (r * sink)[:, None], r

PATCH = None
def spheres():
    global PATCH
    rng = np.random.default_rng(77); C, R = [], []
    PATCH = noise((N, N, NZ + 8), 34, rng); PATCH = PATCH / PATCH.std() * 0.8
    for x, y, r, h in TOWERS:
        z, lx, ly = r * 0.45, rng.normal(0, .12), rng.normal(0, .12)
        while z < h - r * 0.55:
            t = z / h; rr = r * (1 - 0.36 * t) * rng.uniform(0.92, 1.08)
            C.append((x + lx * z + rng.normal(0, .1 * r), y + ly * z + rng.normal(0, .1 * r), z)); R.append(rr); z += rr * 0.7
    C, R = np.array(C), np.array(R)
    F = np.full((N, N, NZ + 8), -40.0, np.float32); splat(F, C, R, 4); print('主幹', len(R), flush=True)
    for lo, hi, pack, sink in ((17, 32, .62, .42), (7.5, 15, .60, .40), (3.4, 6.8, .60, .38), (1.7, 3.1, .62, .36)):
        c, r = cover(C, R, lo, hi, rng, pack, sink); splat(F, c, r, 4); print('圓頂', len(r), 'r=%.1f~%.1f' % (r.min(), r.max()), flush=True)
        C, R = np.concatenate([C, c]), np.concatenate([R, r])
    g = np.meshgrid(*[np.arange(s, dtype=np.float32) for s in F.shape], indexing='ij')
    w = [noise(F.shape, 60, rng) * 3.4 for _ in range(3)]      # 只有大的歪扭，不揉出皺摺
    F = nd.map_coordinates(F, [g[0] + w[0], g[1] + w[1], g[2] + w[2] * .5], order=1, mode='nearest')
    zb = 12.0 + noise((N, N), 70, rng) * 2.2 + noise((N, N), 24, rng) * 1.4      # 雲底大致同高
    f2 = (g[2] - zb[:, :, None]) * .9; hh = np.clip(.5 + .5 * (f2 - F) / 12.0, 0, 1)
    return (f2 * (1 - hh) + F * hh - 12.0 * hh * (1 - hh))[:, :, :NZ]

def sim(fn):
    a = np.load(fn).astype(np.float32); a = a[:, :, int(float(os.environ.get('CUT', '0.14')) * a.shape[2]):]      # 最底下是熱氣的出口，會變成一片平板：切掉
    s = min(480.0 / max(a.shape[:2]), 160.0 / a.shape[2]); print('模擬', a.shape, '放大', round(s, 2))
    a = nd.zoom(a, s, order=3); F = np.full((N, N, NZ), -40.0, np.float32); o = [(N - a.shape[0]) // 2, (N - a.shape[1]) // 2, 8]
    v = np.zeros((N, N, NZ), np.float32); v[o[0]:o[0] + a.shape[0], o[1]:o[1] + a.shape[1], 8:8 + a.shape[2]] = a[:, :, :NZ - 8]
    lv = float(os.environ.get('LV', '0.12')); g = np.sqrt(sum(q ** 2 for q in np.gradient(nd.gaussian_filter(v, 1.0)))) + 0.02
    F = np.clip((v - lv) / g, -3, 3)
    # 模擬的雲裡面有很多空洞和深縫（約兩成體積），側光時變成一個個黑洞：填實，只留外面的起伏
    fr = float(os.environ.get('FILL', '7')); dil = nd.distance_transform_edt(F <= 0) < fr; dil[:2] = dil[-2:] = False
    F = np.maximum(F, np.clip(nd.distance_transform_edt(dil) - fr - 4.0, -3, 3))      # 離雲面 4 格以內不補，表面的小圓頂才留得住
    core, _ = nd.label(nd.binary_erosion(F > 0, iterations=3)); big = 1 + int(np.argmax(nd.sum(np.ones_like(F), core, range(1, core.max() + 1))))
    F = np.where((F > -2) & (nd.distance_transform_edt(core != big) > 9), -3.0, F)      # 旁邊的碎屑不要
    op = float(os.environ.get('OPEN', '0'))      # 細的尖角、小尾巴削掉：比這個半徑（格）還細、伸出雲身的部分收掉，圓頂不動
    if op > 0:
        core = nd.distance_transform_edt(F > 0) > op; body = nd.distance_transform_edt(~core); F = np.where(F > -2, np.minimum(F, np.clip((op + 2.5 - body) * .8, -3, 3)), F)
    rng = np.random.default_rng(5); zb = 14.0 + noise((N, N), 70, rng) * 2.4 + noise((N, N), 24, rng) * 1.6      # 雲底：大致同高、圓圓收起來
    f2 = np.clip((np.arange(NZ, dtype=np.float32)[None, None] - zb[:, :, None]) * .5, -3, 3); h = np.clip(.5 + .5 * (f2 - F) / 1.5, 0, 1)
    return (f2 * (1 - h) + F * h - 1.5 * h * (1 - h)).astype(np.float32)

def finish(F):
    lab, k = nd.label(F > 0)
    sz = nd.sum(np.ones_like(F), lab, range(1, k + 1)); F[(lab > 0) & (lab != 1 + int(np.argmax(sz)))] = -8.0
    ins = F > 0
    sd = np.where(ins, nd.distance_transform_edt(ins) - .5, .5 - nd.distance_transform_edt(~ins)).astype(np.float32)
    w = np.clip(1 - np.abs(F) / 2.0, 0, 1); sd = np.where(np.abs(sd) < 2.5, sd * (1 - w) + F * w, sd).astype(np.float32)
    e = np.clip(F * .5 + .5, 0, 1).astype(np.float32); eh = e[::2, ::2, ::2]
    sk, sea, ns = np.zeros_like(eh), np.zeros_like(eh), 0
    for dv in fib(26):
        if abs(dv[2]) < .12: continue
        od = np.zeros_like(eh)
        for st in (2.5, 5, 9, 15, 24, 38): od += nd.shift(eh, -dv * st, order=1, mode='constant', cval=0) * (st * .35)
        v = np.exp(-od * .16) * abs(dv[2])
        if dv[2] > 0: sk += v; ns += abs(dv[2])
        else: sea += v
    up = lambda q: np.repeat(np.repeat(np.repeat(q, 2, 0), 2, 1), 2, 2) if 0 else nd.zoom(q, 2, order=1)
    sk, sea = up(sk / ns), up(sea / ns)
    cr = sum(wt * np.clip(1 - 2.4 * (nd.gaussian_filter(e, s) - .42), 0, 1) for wt, s in ((.35, 2.0), (.35, 4.5), (.30, 10.0)))
    return sd, sk, cr, sea, e

def pack(out, src):
    """三朵疊成一份 512×512×512（UE 立體貼圖最多 512 層）：每朵取第 8～177 層"""
    Image.MAX_IMAGE_PIXELS = None; A = np.zeros((22 * 512, 24 * 512, 4), np.uint8)
    for c in range(3):
        s = np.asarray(Image.open(os.path.join(src[c % len(src)], 'atlas.png')))
        for z in range(8, 178):
            k = c * 170 + z - 8; A[(k // 24) * 512:(k // 24 + 1) * 512, (k % 24) * 512:(k % 24 + 1) * 512] = s[(z // 16) * 512:(z // 16 + 1) * 512, (z % 16) * 512:(z % 16 + 1) * 512]
    Image.fromarray(A).save(out)

def packwide(out, src):
    """六朵：1024×512×512，左半邊大的三朵、右半邊小而扁的三朵（每張切片 1024×512，一列 16 張、32 列）"""
    Image.MAX_IMAGE_PIXELS = None; A = np.zeros((32 * 512, 16 * 1024, 4), np.uint8)
    for c in range(6):
        s = np.asarray(Image.open(os.path.join(src[c], 'atlas.png')))
        for z in range(8, 178):
            k = c % 3 * 170 + z - 8; x = (k % 16) * 1024 + c // 3 * 512; A[(k // 16) * 512:(k // 16 + 1) * 512, x:x + 512] = s[(z // 16) * 512:(z // 16 + 1) * 512, (z % 16) * 512:(z % 16 + 1) * 512]
    Image.fromarray(A).save(out, compress_level=1)

if __name__ == '__main__':
    if sys.argv[1] == '--packwide': packwide(sys.argv[2], sys.argv[3:]); sys.exit()
    if sys.argv[1] == '--pack': pack(sys.argv[2], sys.argv[3:]); sys.exit()
    out = sys.argv[1]; os.makedirs(out, exist_ok=True); t0 = time.time()
    F = sim(sys.argv[3]) if len(sys.argv) > 3 else spheres(); sd, sk, cr, sea, e = finish(F.astype(np.float32))
    preview(sd, sk, cr, sea, e, os.path.join(out, 'preview.png'))
    t = np.stack([np.clip(128 + sd * 10, 0, 255), np.clip(sk, 0, 1) * 255, cr * 255, np.clip(sea, 0, 1) * 255], -1).astype(np.uint8); t[[0, -1]] = 0; t[:, [0, -1]] = 0
    A = np.zeros((12 * 512, 16 * 512, 4), np.uint8)
    for z in range(NZ): A[(z // 16) * 512:(z // 16 + 1) * 512, (z % 16) * 512:(z % 16 + 1) * 512] = t[:, :, z].transpose(1, 0, 2)
    Image.fromarray(A).save(os.path.join(out, 'atlas.png')); print('圖集完成 %.0f 秒' % (time.time() - t0), flush=True)
