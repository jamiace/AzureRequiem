"""街道的網格：兩條路疊在差不多同一個高度的地方，固定讓一條在上面（不然畫面搶來搶去，一直閃）。export.ts 之後、匯入之前跑。
用法：python3 -I tools/ue/stage3/road_order.py <R_*.s3m 的資料夾> <輸出資料夾> [名稱開頭，例如 R_4_6]
做法：寬的、面積大的路在上；和別條疊到、高度又差不多的三角形往上墊，到比下面那條高 GAP 為止。整塊被蓋住的三角形拿掉。只墊高、不壓低（壓低會沉進地面，露出缺口）。
下面那條高出超過 REACH 的不動（那是高架或坡道，本來就分得出上下）。顏色、標線、路燈的算式都不變"""
import glob, os, struct, sys
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
GAP, REACH, GRID = 0.06, 0.10, 1.0      # 公尺【提案】
TOP = 0.8      # 最多墊高幾公尺（好幾條疊在一起的路口）【提案】


def samples(A):
    """每個三角形蓋到的格點（每 GRID 公尺一點，大家用同一組點，高度才能直接比）。回傳 三角形編號、重心座標、格點"""
    A = A[:, :, :2] / GRID; lo = np.ceil(A.min(1)).astype(np.int64); n = np.floor(A.max(1)).astype(np.int64) - lo + 1; e, f = A[:, 1] - A[:, 0], A[:, 2] - A[:, 0]; det = e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0]
    use = np.where((n > 0).all(1) & (np.abs(det) > 1e-6))[0]; use = use[np.argsort(n[use].prod(1))]; I, W, C = [], [], []; at = 0; cost = np.cumsum(n[use].prod(1))
    while at < len(use):
        to = max(at + 1, np.searchsorted(cost, (cost[at - 1] if at else 0) + 2000000)); i = use[at:to]; at = to; k = n[i].prod(1); r = np.repeat(np.arange(len(i)), k); j = np.arange(len(r)) - np.repeat(np.cumsum(k) - k, k); q = i[r]
        c = lo[q] + np.c_[j % n[q, 0], j // n[q, 0]]; d = c - A[q, 0]; u = (d[:, 0] * f[q, 1] - d[:, 1] * f[q, 0]) / det[q]; v = (e[q, 0] * d[:, 1] - e[q, 1] * d[:, 0]) / det[q]; ok = (u >= 0) & (v >= 0) & (u + v <= 1)
        I.append(q[ok]); W.append(np.c_[1 - u - v, u, v][ok].astype(np.float32)); C.append(c[ok])
    return np.concatenate(I), np.concatenate(W), np.concatenate(C)


def fix(src, dst):
    b = bytearray(open(src, "rb").read()); n, m = struct.unpack_from("<ii", b, 4)
    P = np.frombuffer(b, "<f4", n * 3, 12).reshape(-1, 3).astype(np.float64) / 100; hw = np.frombuffer(b, "<f4", n * 2, 12 + n * 32).reshape(-1, 2)[:, 0]; T = np.frombuffer(b, "<u4", m * 3, 12 + n * 52).reshape(-1, 3)
    # 同一條路的三角形可能沒有共用頂點：位置和半寬一樣就算接在一起
    w = np.unique(np.c_[np.round(P * 50), np.round(hw * 10)], axis=0, return_inverse=True)[1].reshape(-1); t = w[T]; k = w.max() + 1
    comp = connected_components(coo_matrix((np.ones(m * 2), (np.r_[t[:, 0], t[:, 1]], np.r_[t[:, 1], t[:, 2]])), (k, k)), False)[1]; tc = comp[t[:, 0]]; nc = comp.max() + 1
    A = P[T]; det = (A[:, 1, 0] - A[:, 0, 0]) * (A[:, 2, 1] - A[:, 0, 1]) - (A[:, 1, 1] - A[:, 0, 1]) * (A[:, 2, 0] - A[:, 0, 0]); area = np.bincount(tc, np.abs(det), nc); wide = np.zeros(nc); np.maximum.at(wide, tc, hw[T[:, 0]])
    rank = np.empty(nc, int); rank[np.lexsort((np.arange(nc), area, np.round(wide)))] = np.arange(nc); z = np.zeros(k); z[w] = P[:, 2]; base = z.copy()
    ti, W, c = samples(A); low0 = c.min(0); c -= low0; cell = c[:, 0] * (c[:, 1].max() + 1) + c[:, 1]; r = rank[tc[ti]]
    # 整塊都被上面那條蓋住的三角形：看不到，直接拿掉（三個頂點併成一點）。角落附近的格點也要被蓋住才算，免得路邊缺一角
    H = (W * z[t[ti]]).sum(1); o = np.lexsort((-r, cell)); cs, rs, hs = cell[o], r[o], H[o]; s0 = np.where(np.r_[True, cs[1:] != cs[:-1]])[0]; key, rk, hh = cs[s0], rs[s0], hs[s0]      # 每個格點最上面那條
    def covered(q, rr, h): i = np.minimum(np.searchsorted(key, q), len(key) - 1); return (key[i] == q) & (rk[i] > rr) & (np.abs(hh[i] - h) < REACH)
    bad = np.bincount(ti, ~covered(cell, r, H), m) > 0; span = c[:, 1].max() + 1; org = low0
    for e in range(3):
        for dx in (0, 1):
            for dy in (0, 1): q = np.floor(A[:, e, :2] / GRID).astype(np.int64) - org + (dx, dy); ok = (q >= 0).all(1) & (q[:, 1] < span); bad |= ~(ok & covered(q[:, 0] * span + q[:, 1], rank[tc], A[:, e, 2]))
    gone = ~bad; keep = ~gone[ti]; ti, W, cell, r = ti[keep], W[keep], cell[keep], r[keep]
    o = np.lexsort((r, cell)); ti, W, cell, r = ti[o], W[o], cell[o], r[o]; tv = t[ti]
    new = np.r_[True, (cell[1:] != cell[:-1]) | (r[1:] != r[:-1])]; g = np.cumsum(new) - 1; s = np.where(new)[0]; gc = cell[s]; same = np.r_[False, gc[1:] == gc[:-1]]     # g＝一格裡的一條路
    def gaps():
        h = (W * z[tv]).sum(1); top = np.maximum.reduceat(h, s); low = np.minimum.reduceat(h, s); return top, low
    first = None
    for _ in range(12):
        top, low = gaps(); need = np.zeros(len(s)); d = np.full(len(s), np.inf)
        for back in range(1, 4):       # 同一格裡、排在下面的那幾條
            ok = np.zeros(len(s), bool); ok[back:] = gc[back:] == gc[:-back]; under = np.r_[np.full(back, -np.inf), top[:-back]]; e = under + GAP - low
            ok &= (e > 0) & (e < REACH + GAP); need = np.where(ok, np.maximum(need, e), need)
        if first is None: first = int((need > 0).sum())
        if not (need > 1e-3).any(): break
        up = np.zeros(k); q = need[g]; hit = q > 0
        for e in range(3): np.maximum.at(up, tv[hit, e], q[hit])
        z = np.minimum(z + up, base + TOP)
    left = int((need > 5e-3).sum()); out = P.copy(); out[:, 2] = z[w]; b[12:12 + n * 12] = (out * 100).astype("<f4").tobytes(); Tn = T.copy(); Tn[gone] = Tn[gone][:, :1]; b[12 + n * 52:12 + n * 52 + m * 12] = Tn.astype("<u4").tobytes(); open(dst, "wb").write(b); d = (z - base)[w]
    return n, int((d > 1e-3).sum()), float(d.max()), int(gone.sum()), first, left


if __name__ == "__main__":
    src, dst, head = sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "R_"; os.makedirs(dst, exist_ok=True); R = []
    for p in sorted(glob.glob(os.path.join(src, head + "*.s3m"))): R.append(fix(p, os.path.join(dst, os.path.basename(p)))); print(os.path.basename(p), "頂點 %d、墊高 %d 個、最多 %.2f m；拿掉看不到的三角形 %d、分不出上下 %d → %d" % R[-1], flush=True)
    print("%d 塊、墊高 %d／%d 個頂點，分不出上下的路格 %d → %d" % (len(R), sum(a[1] for a in R), sum(a[0] for a in R), sum(a[4] for a in R), sum(a[5] for a in R)))
