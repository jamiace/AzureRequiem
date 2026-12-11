#!/usr/bin/env python3
"""46.47：細部區框邊的河接起來。細部區（detail_water.py）框邊的水位比框外低的地方，把框外的水（外圈 d03_owat、本體 d03_wlev）
   沿著水道往外降下來接：從框邊那一格起，每往外一格最多高 2 畫面 m（外圈 24 m 一格；本體 20 m 一格），只降不升。
   原本的檔案第一次執行時備份成 _geo/water/d03_owat_orig.bin、d03_wlev_orig.bin，之後每次都從備份重算。"""
import os, gzip, struct, shutil, json, numpy as np
from scipy import ndimage as nd
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
ORIG = os.environ.get('AZR_ORIG_DIR') or GEO      # 46.56：備份（原始水位）檔可另外指定資料夾（body_water.py、outer_water.py 重跑後放新的）
LZ = os.path.join(ROOT, 'assets', 'terrain', 'lazy')
REG = {'keelung': (64800, 2048, 2048, 7, 9), 'shimen': (-37376, 74752, 2048, 11, 6), 'hsinchu': (-91136, 76800, 2048, 9, 9), 'feitsui': (27136, 51200, 2048, 8, 6)}
SLOPE = 2.0      # 畫面 m／格（外圈 24 m、本體 20 m 一格；山區溪谷比外圈 72 m 地形算出的水位低很多，坡度放寬到約 8%）
def edges_out(r):
    X0, Z0, TL, NX, NZ = REG[r]; X1, Z1 = X0 + TL * NX, Z0 + TL * NZ
    e = np.load(os.path.join(GEO, f'edge_{r}.npy'))
    x, z, yd, yo = e.T
    # 推到框外 16 m
    d = np.stack([x - X0, X1 - x, z - Z0, Z1 - z], 1); s = d.argmin(1)
    ox = np.where(s == 0, X0 - 16, np.where(s == 1, X1 + 16, x)); oz = np.where(s == 2, Z0 - 16, np.where(s == 3, Z1 + 16, z))
    return ox, oz, yd, yo, (X0, Z0, X1, Z1)
def lower(Yg, Wg, seeds):
    """Yg：窗格水面（NaN＝沒水），seeds：(j, i, y)。沿水格往外降：Y ≤ seed + SLOPE × 步數"""
    big = 1e9
    L = np.full(Yg.shape, big)
    for j, i, y in seeds:      # 種子那格不是水時，找 2 格內最近的水格
        best = None
        for dj in range(-2, 3):
            for di in range(-2, 3):
                jj, ii = j + dj, i + di
                if 0 <= jj < Yg.shape[0] and 0 <= ii < Yg.shape[1] and Wg[jj, ii] and (best is None or dj * dj + di * di < best[0]): best = (dj * dj + di * di, jj, ii)
        if best: L[best[1], best[2]] = min(L[best[1], best[2]], y)
    for it in range(20000):
        e = nd.grey_erosion(L, size=3) + SLOPE
        nL = np.where(Wg, np.minimum(L, e), big)
        if np.array_equal(nL, L): break
        L = nL
    return np.where(Wg & (L < Yg), np.maximum(L, 0.0), Yg), int((Wg & (L < Yg - 0.01)).sum())
rep = {}
# ---- 外圈
P = os.path.join(LZ, 'd03_owat.bin'); B = os.path.join(ORIG, 'd03_owat_orig.bin')
if not os.path.exists(B): shutil.copyfile(P, B)
ob = gzip.open(B).read()
NT, T, PX, K, NL = struct.unpack_from('<5i', ob, 4); o = 24
idx = np.frombuffer(ob, np.int16, NT * NT, o).reshape(NT, NT); o += NT * NT * 2
sd = np.frombuffer(ob, np.uint8, K * PX * PX, o).reshape(K, PX, PX); o += K * PX * PX
yq = np.frombuffer(ob, np.int16, K * PX * PX, o).reshape(K, PX, PX).copy(); o += K * PX * PX * 2
tail = ob[o:]
CG = T / PX; HALF = 194400.0      # d03OuterWater.ts OWAT_HALF（塊數 × 塊寬會比地圖大一點）
for r in ('keelung', 'shimen', 'hsinchu'):
    if not os.path.exists(os.path.join(GEO, f'edge_{r}.npy')): continue
    ox, oz, yd, yo, (X0, Z0, X1, Z1) = edges_out(r)
    M = 6000
    ti0 = int((X0 - M + HALF) // T); ti1 = int((X1 + M + HALF) // T); tj0 = int((Z0 - M + HALF) // T); tj1 = int((Z1 + M + HALF) // T)
    nw, nh = (ti1 - ti0 + 1) * PX, (tj1 - tj0 + 1) * PX
    Yg = np.full((nh, nw), np.nan); Wg = np.zeros((nh, nw), bool)
    for tj in range(tj0, tj1 + 1):
        for ti in range(ti0, ti1 + 1):
            k = idx[tj, ti]
            if k < 0: continue
            sl = (slice((tj - tj0) * PX, (tj - tj0 + 1) * PX), slice((ti - ti0) * PX, (ti - ti0 + 1) * PX))
            v = yq[k].astype(np.float64); w = (sd[k].astype(int) - 128 < 0) & (v != -32768)
            Yg[sl] = np.where(w, v / 8.0, np.nan); Wg[sl] = w
    gi = np.floor((ox + HALF) / CG).astype(int) - ti0 * PX; gj = np.floor((oz + HALF) / CG).astype(int) - tj0 * PX
    seeds = [(j, i, y) for j, i, y, a in zip(gj, gi, yd, yo) if np.isfinite(a)]      # 框邊每一格都當種子（只降不升；備份檔是原始水位，不能只挑「比框外低」的，否則第二次跑會漏掉已經接好的）
    Y2, n = lower(Yg, Wg, seeds)
    for tj in range(tj0, tj1 + 1):
        for ti in range(ti0, ti1 + 1):
            k = idx[tj, ti]
            if k < 0: continue
            sl = (slice((tj - tj0) * PX, (tj - tj0 + 1) * PX), slice((ti - ti0) * PX, (ti - ti0 + 1) * PX))
            w = Wg[sl]; yq[k] = np.where(w, np.clip(np.round(Y2[sl] * 8), -32767, 32767), yq[k]).astype(np.int16)
    rep[r] = {'seeds': len(seeds), 'lowered_cells': n}
with gzip.open(P, 'wb', 9) as f:
    f.write(ob[:24]); f.write(idx.tobytes()); f.write(sd.tobytes()); f.write(yq.tobytes()); f.write(tail)
# ---- 本體（翡翠）
P = os.path.join(LZ, 'd03_wlev.bin'); B = os.path.join(ORIG, 'd03_wlev_orig.bin')
if not os.path.exists(B): shutil.copyfile(P, B)
wb = gzip.open(B).read()
CN, WT, wnt, WK = struct.unpack_from('<4i', wb, 4); o = 20
widx = np.frombuffer(wb, '<i4', wnt * wnt, o).reshape(wnt, wnt); o += wnt * wnt * 4
wq = np.frombuffer(wb, '<i2', WK * WT * WT, o).reshape(WK, WT, WT).copy(); o += WK * WT * WT * 2
wtail = wb[o:]
if os.path.exists(os.path.join(GEO, 'edge_feitsui.npy')):
    ox, oz, yd, yo, (X0, Z0, X1, Z1) = edges_out('feitsui')
    Yg = np.full((CN, CN), np.nan); Wg = np.zeros((CN, CN), bool)
    for tj in range(wnt):
        for ti in range(wnt):
            k = widx[tj, ti]
            if k < 0: continue
            v = wq[k].astype(np.float64); w = v != -32768
            Yg[tj * WT:(tj + 1) * WT, ti * WT:(ti + 1) * WT] = np.where(w, v / 8.0, np.nan); Wg[tj * WT:(tj + 1) * WT, ti * WT:(ti + 1) * WT] = w
    j0, j1, i0, i1 = int((Z0 + 64800) / 20) - 300, int((Z1 + 64800) / 20) + 300, int((X0 + 64800) / 20) - 300, int((X1 + 64800) / 20) + 300
    gi = np.floor((ox + 64800) / 20).astype(int) - i0; gj = np.floor((oz + 64800) / 20).astype(int) - j0
    seeds = [(j, i, y) for j, i, y, a in zip(gj, gi, yd, yo) if np.isfinite(a)]      # 框邊每一格都當種子（只降不升；備份檔是原始水位，不能只挑「比框外低」的，否則第二次跑會漏掉已經接好的）
    Ysub, n = lower(Yg[j0:j1, i0:i1], Wg[j0:j1, i0:i1], seeds)
    Yg[j0:j1, i0:i1] = Ysub
    for tj in range(wnt):
        for ti in range(wnt):
            k = widx[tj, ti]
            if k < 0: continue
            s = Yg[tj * WT:(tj + 1) * WT, ti * WT:(ti + 1) * WT]
            wq[k] = np.where(np.isfinite(s), np.clip(np.round(s * 8), -32767, 32767), wq[k]).astype('<i2')
    rep['feitsui'] = {'seeds': len(seeds), 'lowered_cells': n}
with gzip.open(P, 'wb', 9) as f:
    f.write(wb[:20]); f.write(widx.tobytes()); f.write(wq.tobytes()); f.write(wtail)
print(json.dumps(rep))
