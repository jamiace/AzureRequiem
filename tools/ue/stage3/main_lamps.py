"""主要道路（畫在地面上的那些，位置在 roadmark.png）的路燈放在哪裡：照 AzrStage3.ush 的 AzrS3_MainRoad 畫光圈的同一個位置
（離路緣 1.5 公尺、同側 32 公尺一盞、兩側對著放；半寬 13.9 公尺以上或單向才有）。street_lamps.py 會呼叫。"""
import glob, os, struct
from collections import defaultdict
import numpy as np
from PIL import Image
from road_order import samples
Image.MAX_IMAGE_PIXELS = None
X0, Z0, G, CELL = -16120.0, -9352.0, 8.0, 4032
MAIN_M = 12.0      # 燈桿高（公尺）【提案】


def height(path):
    b = open(path, "rb").read(); nn, ne = struct.unpack_from("<ii", b, 4); n0, e0, st = struct.unpack_from("<3d", b, 12)
    H = np.frombuffer(b, "<i2", nn * ne, 36).reshape(ne, nn).T * 0.1      # 高度 0.1 公尺一格，後面那組是離岸距離
    def at(n, e):
        y, x = (n - n0) / st, (e - e0) / st; ok = (y >= 0) & (x >= 0) & (y < nn - 1) & (x < ne - 1); y, x = np.where(ok, y, 0), np.where(ok, x, 0); i, j = y.astype(int), x.astype(int); a, b = y - i, x - j
        return np.where(ok, (H[i, j] * (1 - b) + H[i, j + 1] * b) * (1 - a) + (H[i + 1, j] * (1 - b) + H[i + 1, j + 1] * b) * a, np.nan)
    return at


def lamps(src, assets):
    m = np.asarray(Image.open(assets + "/roadmark.png").convert("RGB")).astype(np.float32); rd = (np.asarray(Image.open(assets + "/roads.png").convert("RGB"))[..., 0].astype(np.float32) - 128) / 8
    one = m[..., 2] > 127.5; hw = (m[..., 2] - one * 128) / 4; off = m[..., 0] / 4 - 32; ph = m[..., 1] / 255; on = (hw >= 13.9) | (one & (hw >= 3))
    def grad(ax):      # 兩邊有效的差取平均；相鄰兩點不是同一條路（差太多）就不用
        out = np.zeros(m.shape[:2] + (2,), np.float32); cnt = np.zeros(m.shape[:2], np.float32)
        a, b = [slice(None)] * 2, [slice(None)] * 2; a[ax], b[ax] = slice(0, -1), slice(1, None); a, b = tuple(a), tuple(b)
        do, dp = off[b] - off[a], (ph[b] - ph[a] + 0.5) % 1 - 0.5; ok = on[a] & on[b] & (np.abs(hw[a] - hw[b]) < 0.6) & (np.abs(do) < 9) & (np.abs(dp * 32) < 9)
        for q in (a, b): out[q][ok] += np.c_[do[ok], dp[ok] * 32] / G; cnt[q][ok] += 1
        return out / np.maximum(cnt, 1)[..., None], cnt > 0
    gx, kx = grad(1); gz, kz = grad(0); I, J = np.nonzero(on & kx & kz); go = np.c_[gx[I, J, 0], gz[I, J, 0]]; gp = np.c_[gx[I, J, 1], gz[I, J, 1]]
    lo, lp = np.linalg.norm(go, axis=1), np.linalg.norm(gp, axis=1); ok = (lo > .75) & (lo < 1.25) & (lp > .75) & (lp < 1.25) & (np.abs((go * gp).sum(1)) < .3); I, J, go, gp = I[ok], J[ok], go[ok] / lo[ok, None], gp[ok] / lp[ok, None]
    p = np.c_[X0 + (J + .5) * G, Z0 + (I + .5) * G]; al = ((ph[I, J] + .5) % 1 - .5) * 32; R = []
    for sd in (1, -1):
        dl = sd * (hw[I, J] - 1.5) - off[I, J]; k = (np.abs(dl) < 7) & (np.abs(al) < 7); R.append(np.c_[p[k] + go[k] * dl[k, None] - gp[k] * al[k, None], -sd * go[k], np.abs(dl[k]) + np.abs(al[k])])
    L = np.concatenate(R); L = L[np.argsort(L[:, 4], kind="stable")]; n0 = len(L)
    H, keep = defaultdict(list), []      # 同一盞會被旁邊幾點各算一次：12 公尺內只留最準的
    for i, (x, z) in enumerate(L[:, :2]):
        c = (int(x // 12), int(z // 12))
        if any((x - a) ** 2 + (z - b) ** 2 < 144 for u in (-1, 0, 1) for v in (-1, 0, 1) for a, b in H[c[0] + u, c[1] + v]): continue
        H[c].append((x, z)); keep.append(i)
    L = L[keep]; n1 = len(L); j, i = ((L[:, 0] - X0) / G).astype(int).clip(0, rd.shape[1] - 1), ((L[:, 1] - Z0) / G).astype(int).clip(0, rd.shape[0] - 1); L = L[(rd[i, j] > -6.5) & (rd[i, j] < 5)]      # 落在別條路的路面中間（路口）就不放
    n, e = -L[:, 1], L[:, 0]; z = height(src + "/stage3_height.bin")(n, e); ok = np.isfinite(z) & (z > -1); L, n, e, z = L[ok], n[ok], e[ok], z[ok]; bad = np.zeros(len(L), bool)
    for f in glob.glob(src + "/V_*.s3m"):      # 上面不到 15 公尺就是高架橋面：不放，免得桿子戳穿
        ci, cj = [int(a.replace("m", "-")) for a in os.path.basename(f)[2:-4].split("_")[-2:]]; b = open(f, "rb").read(); nv, nt = struct.unpack_from("<ii", b, 4)
        P = np.frombuffer(b, "<f4", nv * 3, 12).reshape(-1, 3).astype(np.float64) / 100; T = np.frombuffer(b, "<u4", nt * 3, len(b) - nt * 12).reshape(-1, 3); cn, ce = -(cj + .5) * CELL, (ci + .5) * CELL
        q = np.nonzero((np.abs(n - cn - 0) < CELL) & (np.abs(e - ce) < CELL))[0]
        if len(q) == 0: continue
        A = P[T]; w = np.abs(np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0])[:, 2]) > .2; A = A[w]; ti, W, c = samples(A); zz = (W * A[ti][:, :, 2]).sum(1); base = c.min(0) - 2; sp = c[:, 1].max() - base[1] + 3; key = (c[:, 0] - base[0]) * sp + c[:, 1] - base[1]; o = np.argsort(key, kind="stable"); key, zz = key[o], zz[o]
        r = np.round(np.c_[n[q] - cn, e[q] - ce]).astype(np.int64) - base; inn = (r >= 0).all(1) & (r[:, 1] < sp); rk = np.where(inn, r[:, 0] * sp + r[:, 1], -1); a, d = np.searchsorted(key, rk), np.searchsorted(key, rk, "right")
        for k in range(8): g = a + k < d; bad[q[g]] |= (zz[a[g] + k] - z[q[g]] > -3) & (zz[a[g] + k] - z[q[g]] < 15)
    print("主要道路：找到 %d 點 → %d 盞；路口、高架底下拿掉後 %d 盞" % (n0, n1, (~bad).sum())); dx, dz = L[:, 2], L[:, 3]
    return np.c_[n, e, z, np.arctan2(dx, -dz), np.full(len(L), MAIN_M)][~bad]
