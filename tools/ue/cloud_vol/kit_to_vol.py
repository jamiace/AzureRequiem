# -*- coding: utf-8 -*-
"""把 kit_volume.py 算好的濃度（64×2048×2048，1/m）換成固定立體雲的 S.u8（離雲面多遠）、D.u8（多濃）。不加任何新的形狀。
用法：python3 kit_to_vol.py <濃度.npy> <輸出資料夾> [e0=0.004]      e0＝比這個淡的當成沒有雲（雨幕、水氣也不要）
D＝濃度 ÷ 0.08（AZRV_EXT），只平均有雲的格子，再往外抄 3 格（雲面外要讀得到旁邊的濃度，不然邊會變淡）。之後照舊：relight_v → bake_g → bake_sun → 三支 pack。"""
import os, sys, numpy as np
from scipy import ndimage as nd
from multiprocessing.pool import ThreadPool
src, out = sys.argv[1:3]; o = dict(e0=.004); o.update({k: float(v) for k, v in (x.split("=") for x in sys.argv[3:])}); os.makedirs(out, exist_ok=True)
V = np.load(src, mmap_mode="r"); N = 2048; C = 256; H = 16; vox = (72., 42.53, 42.53); S = np.zeros(V.shape, "u1"); D = np.zeros((32, 1024, 1024), "u1")


Q = src.replace(".npy", "_seam.npy"); SEAM = os.path.exists(Q)      # kit_volume.py raw=1：接縫兩邊的兩份分開存，這裡混「離雲面多遠」，雲面才會慢慢接過去
if SEAM: cu, cv, B = np.load(Q); ST = {k: np.load(src.replace(".npy", "_%s.npy" % k), mmap_mode="r") for k in ("x", "y", "xy")}; pos = lambda i, c: ((i + .5) / N - c + .5) % 1; ix_ = lambda i, c: np.round(pos(i, c) * N - .5).astype(int)


def tile(iy, ix, du, dv):
    E = np.stack([V[z][np.ix_(iy, ix)] for z in range(64)]).astype("f4")
    if du or dv:
        bx, by = ix_(ix, cu), ix_(iy, cv); nx, ny = [np.nonzero(d & (k < ST["x"].shape[2]))[0] if d else np.zeros(0, int) for d, k in ((du, bx), (dv, by))]
        if len(nx): E[:, :, nx] = np.stack([ST["x"][z][np.ix_(iy, bx[nx])] for z in range(64)])
        if len(ny): E[:, ny, :] = np.stack([ST["y"][z][np.ix_(by[ny], ix)] for z in range(64)])
        if len(nx) and len(ny): E[np.ix_(range(64), ny, nx)] = np.stack([ST["xy"][z][np.ix_(by[ny], bx[nx])] for z in range(64)])
    return E


def surf(E):
    m = E > o["e0"]; m = np.pad(m, ((1, 1), (0, 0), (0, 0)))      # 上下多一格空的：雲頂雲底要有面
    s = np.where(m, nd.distance_transform_edt(m, vox) - 21., 21. - nd.distance_transform_edt(~m, vox)) if m.any() and not m.all() else np.full(m.shape, -384. if not m.any() else 256.)
    # 面的位置用濃度內插：剛好在門檻上下的那兩格，離面的距離照濃度比例分，才不會一階一階（只動最靠近面的一格，最多半格）
    e = np.pad(np.minimum(E / o["e0"], 6.), ((1, 1), (0, 0), (0, 0))); g = np.clip((np.where(m, np.minimum(nd.uniform_filter(e, 3), 3.), e) - 1.) * 21., -21, 21); near = np.abs(s) < 30; return np.where(near, .6 * s + .4 * g, s)[1:-1, H:-H, H:-H]


def thick(E):
    q = lambda A: A.reshape(32, 2, C // 2 + H, 2, C // 2 + H, 2).mean((1, 3, 5)); w = q((E > o["e0"]).astype("f4")); d = q(np.where(E > o["e0"], E, 0)); a, b = d.copy(), w.copy()
    for _ in range(3): a2, b2 = nd.uniform_filter(a, 3), nd.uniform_filter(b, 3); k = b < .02; a, b = np.where(k, a2, a), np.where(k, b2, b)
    return (np.clip(a / np.maximum(b, 1e-6) / .08, 0, 1) * 255)[:, H // 2:-H // 2, H // 2:-H // 2]


def one(a):
    y, x = a; iy, ix = [np.arange(q - H, q + C + H) % N for q in (y, x)]; s = d = 0.
    if SEAM: wy, wx = [np.clip(pos(np.arange(q, q + C), c) / B, 0, 1).astype("f4") for q, c in ((y, cv), (x, cu))]; wy, wx = [w * w * (3 - 2 * w) for w in (wy, wx)]
    for du in (0, 1):
        for dv in (0, 1):
            if du or dv:
                if not SEAM or (du and wx.min() >= 1) or (dv and wy.min() >= 1): continue
            w = np.ones((C, C), "f4") if not SEAM else (1 - wy if dv else wy)[:, None] * (1 - wx if du else wx)[None]
            if w.max() <= 0: continue
            E = tile(iy, ix, du, dv); s = s + surf(E) * w; d = d + thick(E) * w.reshape(C // 2, 2, C // 2, 2).mean((1, 3))
    S[:, y:y + C, x:x + C] = np.round(np.clip((s + 384.) / 640., 0, 1) * 255); D[:, y // 2:(y + C) // 2, x // 2:(x + C) // 2] = np.round(d)


with ThreadPool(4) as P: P.map(one, [(y, x) for y in range(0, N, C) for x in range(0, N, C)])
S.tofile(out + "/S.u8"); D.tofile(out + "/D.u8"); np.save(out + "/ok.npy", np.array([S.mean(), D.mean()])); print("完成", (S > 153).mean((1, 2)).round(3)[::6], "D 中位", np.median(D[D > 0]))
