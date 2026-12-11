#!/usr/bin/env python3
"""46.74（導演：七條主要道路要「完整、平順」）：七條主要道路的縱斷面設計，產生 src/world/d03MainProfileData.ts。
輸入：main_profile.ts 的取樣 JSON（每個行車方向一條鏈、每 4 m 一點：畫出來的路面、在哪一段、地形、交叉、固定點）。
設計（每條鏈的每個連續段一次；變數 = 每 4 m 的路面高；凸的分段二次函數，半光滑牛頓法，帶狀矩陣直接解）：
  ½·W_C²·Σ（相鄰兩個 4 m 坡度差）² + ½·Σ w_pull²·(y − 目標)² + ½·W_GRADE²·Σ max(0, |坡度| − 上限)² + ½·W_B²·Σ（超出上下限）²
  - 目標：隧道、洞口引道、46.69 台64 兩端的新線、前面已經設計過的段 = 原本的高（W_FIX）；高架（S 架高段）= 原本的橋面高（W_EL）；
    其他（地面路面、高架線的貼地段、畫在地形上的路）= 路中心地形 + 0.35（W_T：路堤／路塹不要無故太高太深）。
  - 上下限：別段路面從上面／下面交叉（保持原本的上下距離，最多 10 m）；8 m 細部區（石門、基隆、新竹、翡翠：地形不壓）路面不低於路面寬內的地形 + 0.1。
  - 平面交叉（台9、台2甲：同一點有高差 1.5 m 內的別條地面路面）：釘在那條路的高度（W_PIN）。
  - 坡度上限（CAP，每條路一個）。上限內做不到、或路堤／路塹超過 DEEP 的地方（地形逼的），局部放寬到 CAP2、再到 CAP3（記在報告）。
輸出（d03MainProfileData.ts）：
  g：地面立體路面（d03_broads／d03_oroads 的線）：[陣列 0 本體 1 外圈, 點數, 頭 x, z, 尾 x, z, 節點（沿線距離 s, 路面高）…]
  s：高架／路面線（d03_struct）：[點數, 頭 x, z, 尾 x, z, 節點…]
  p：畫在地形上的路段（高精緻範圍沒有立體路面的地方）：新的路面線 [半寬, x, z, 路面高, …]（WorldView 壓地形、Viaducts 畫路堤／橋）
  k：壓地形的折線（路面比地形低的地方）：[半寬, x, z, 路面高, …]
用法：python -I main_design.py PROFILE_JSON OUT_TS REPORT_JSON
"""
import sys, json, math, os, base64
import numpy as np
from scipy.linalg import solveh_banded

STEP = 4.0
ORDER = ['台64線', '國道1號', '國道3號', '國道5號', '台61線', '台9線北宜公路', '台2甲陽金公路']
# 坡度上限（遊戲與真實同比例：地圖水平、垂直都放大 2 倍，坡度不變）。CAP：一般；CAP2、CAP3：地形逼的地方局部放寬
CAPS = {
    '台64線': (0.06, 0.065, 0.07),       # 快速公路：一般 6%，局部 7%（46.69 八里端 7% 的新線不動）
    '國道1號': (0.05, 0.06, 0.07),       # 高速公路：一般 5%，山區局部 6～7%
    '國道3號': (0.05, 0.06, 0.07),
    '國道5號': (0.05, 0.06, 0.07),
    '台61線': (0.05, 0.06, 0.07),        # 西濱快速公路
    '台9線北宜公路': (0.08, 0.09, 0.10),  # 山區公路：地形 400 m 持續坡度 p90 8.4%、p99 12.5%
    '台2甲陽金公路': (0.08, 0.09, 0.10),  # 山區公路：p90 9.6%、p99 14.5%
}
PIN_ROADS = {'台9線北宜公路', '台2甲陽金公路'}
DEEP = float(os.environ.get('MD_DEEP', '18'))        # 路堤／路塹超過這個深度（m）就放寬坡度上限
W_C = float(os.environ.get('MD_WC', '3000'))           # 相鄰坡度差（每 4 m）
W_FIX, W_EL, W_T, W_PIN, W_B, W_GRADE = 300.0, 0.6, 0.25, 20.0, 60.0, 1.0e5
LIFT = 0.35


def solve(y0, wpull, cap, lb, ub, wlb, wub):
    """y0：每點目標；wpull：每點拉向目標的權重；cap：每段（n−1）坡度上限；lb、ub：上下限（nan = 沒有）"""
    n = len(y0)
    # 帶狀矩陣（上三角存法，3 條上對角）：H = W_C²·D2ᵀD2 + diag(wpull²) + …
    def base():
        ab = np.zeros((3, n))
        c = (W_C / STEP) ** 2
        # D2ᵀD2（D2 第 i 列：y[i-1] − 2y[i] + y[i+1]，i = 1..n−2）的三條對角
        m = np.zeros(n - 2)
        for off, v in ((0, 1.0), (1, -2.0), (2, 1.0)):
            pass
        d0 = np.zeros(n); d1 = np.zeros(n - 1); d2 = np.zeros(n - 2)
        d0[:-2] += 1; d0[1:-1] += 4; d0[2:] += 1
        d1[:-1] += -2; d1[1:] += -2
        d2[:] += 1
        ab[2] = c * d0; ab[1, 1:] = c * d1; ab[0, 2:] = c * d2
        return ab
    AB0 = base()
    w2 = wpull ** 2
    hasL = ~np.isnan(lb); hasU = ~np.isnan(ub)
    lbv = np.where(hasL, lb, 0); ubv = np.where(hasU, ub, 0)
    y = y0.copy()
    WG2 = (W_GRADE / STEP) ** 2

    def f(y):
        d = np.diff(y, 2) / STEP
        g = np.diff(y) / STEP
        return 0.5 * (W_C ** 2) * (d ** 2).sum() + 0.5 * (w2 * (y - y0) ** 2).sum() + 0.5 * (W_GRADE ** 2) * (np.maximum(0, np.abs(g) - cap) ** 2).sum() \
            + 0.5 * ((wlb * np.maximum(0, lbv - y)) ** 2 * hasL).sum() + 0.5 * ((wub * np.maximum(0, y - ubv)) ** 2 * hasU).sum()
    for it in range(300):
        g = np.diff(y) / STEP
        Jp = g > cap; Jm = g < -cap; J = (Jp | Jm).astype(float)
        L = hasL & (y < lbv); U = hasU & (y > ubv)
        ab = AB0.copy()
        diag = w2 + np.where(L, wlb ** 2, 0) + np.where(U, wub ** 2, 0)
        rhs = w2 * y0 + np.where(L, wlb ** 2 * lbv, 0) + np.where(U, wub ** 2 * ubv, 0)
        # 坡度罰分：段 i（y[i]→y[i+1]）：WG2·J·(y[i+1] − y[i] − STEP·cap_s)²
        jw = WG2 * J
        diag[:-1] += jw; diag[1:] += jw
        ab[1, 1:] += -jw
        tgt = np.where(Jp, cap * STEP, np.where(Jm, -cap * STEP, 0))
        rhs[1:] += jw * tgt; rhs[:-1] -= jw * tgt
        ab[2, :] += diag
        yn = solveh_banded(ab, rhs)
        f0 = f(y); t = 1.0; d = yn - y
        while f(y + t * d) > f0 + 1e-9 and t > 1e-4: t *= 0.5
        y = y + t * d
        if np.abs(t * d).max() < 1e-5: break
    return y


H = float(os.environ.get('MD_H', '16'))      # 每段的設計高：等距 H 公尺一點（Catmull–Rom 內插）
dm = lambda v: int(round(v * 10))


class Enc:
    """zigzag varint 串流"""
    def __init__(self): self.b = bytearray()
    def v(self, x):
        x = int(x); u = (x << 1) ^ (x >> 63) if x < 0 else x << 1
        if x < 0: u = ((-x) << 1) - 1
        while True:
            c = u & 0x7f; u >>= 7
            if u: self.b.append(c | 0x80)
            else: self.b.append(c); break
    def put(self, *a):
        for x in a: self.v(x)
    def curve(self, Yq):
        """等距的高（公分）：第一個值、第一個差、之後二次差"""
        self.v(Yq[0])
        if len(Yq) > 1: self.v(Yq[1] - Yq[0])
        for i in range(2, len(Yq)): self.v(Yq[i] - 2 * Yq[i - 1] + Yq[i - 2])
    def poly(self, P):
        """折線（x、z 公寸，y 公分；第一點絕對值，之後差）"""
        self.v(len(P)); px = pz = py = 0
        for x, z, y in P:
            X, Z, Y = dm(x), dm(z), int(round(y * 100)); self.put(X - px, Z - pz, Y - py); px, pz, py = X, Z, Y


def cr_eval(Y, s0, h, s):
    m = len(Y); u = np.clip((np.asarray(s) - s0) / h, 0, m - 1)
    i = np.minimum(np.floor(u).astype(int), m - 2); t = u - i
    p0 = Y[np.maximum(i - 1, 0)]; p1 = Y[i]; p2 = Y[i + 1]; p3 = Y[np.minimum(i + 2, m - 1)]
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3)


def ramp_fix(D, fn, EL):
    """沒設計的高架／路面線（匝道），端點接到設計過的段（頭尾 3.5 m 內、或落在路面寬內）而且原本是接著的（高差 1.5 m 內）：端點的新舊高差"""
    segs = {}      # 64 m 格 → [(id, i)]
    for k in fn:
        E = EL[k]; X, Z = E['x'], E['z']
        for i in range(len(X) - 1):
            for gx in range(int(math.floor(min(X[i], X[i + 1]) / 64)) - 1, int(math.floor(max(X[i], X[i + 1]) / 64)) + 2):
                for gz in range(int(math.floor(min(Z[i], Z[i + 1]) / 64)) - 1, int(math.floor(max(Z[i], Z[i + 1]) / 64)) + 2):
                    if (max(X[i], X[i + 1]) - min(X[i], X[i + 1])) / 64 * (max(Z[i], Z[i + 1]) - min(Z[i], Z[i + 1])) / 64 > 400: continue
                    segs.setdefault((gx, gz), []).append((k, i))
    cum = {k: np.concatenate([[0], np.cumsum(np.hypot(np.diff(EL[k]['x']), np.diff(EL[k]['z'])))]) for k in fn}
    fend = []      # 設計範圍內的線端點
    for k, v in fn.items():
        E = EL[k]; Lk = float(E.get('len') or v[0][-1])
        if v[0][0] <= 12: fend.append((E['x'][0], E['z'][0]))      # 載入時頭尾 12 m（TAIL）內算在設計範圍內
        if v[0][-1] >= Lk - 12: fend.append((E['x'][-1], E['z'][-1]))
    out = []
    for L in D['allS']:
        P = np.array(L['P']).reshape(-1, 4); n = len(P)
        if n < 2: continue
        ln = float(np.hypot(np.diff(P[:, 0]), np.diff(P[:, 1])).sum())
        for end in (0, 1):
            if L['id'] in fn:      # 設計過的線：只看設計範圍外的端點（載入時那一端回到原本的高度）
                us0 = fn[L['id']][0]
                if (us0[-1] >= ln - 0.5) if end else (us0[0] <= 0.5): continue
            q = P[-1] if end else P[0]; x, z, ye = q[0], q[1], max(q[2], q[3] + 0.1)
            if n_zone(x, z) and any(math.hypot(x - xe, z - ze) <= 1.0 for (xe, ze) in fend): continue      # 46.xx：1 m 內有設計範圍內的線端點：載入時的接點漸變（applyMainStruct）會接上，不要再加一次（S66 接 S70 差 4.5 m）
            best = None
            for (k, i) in segs.get((int(math.floor(x / 64)), int(math.floor(z / 64))), []):
                if k == L['id']: continue
                E = EL[k]; ax, az, bx, bz = E['x'][i], E['z'][i], E['x'][i + 1], E['z'][i + 1]
                dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz or 1e-9; t = min(1, max(0, ((x - ax) * dx + (z - az) * dz) / l2))
                d = math.hypot(ax + dx * t - x, az + dz * t - z)
                if d > E['hw'] - 0.3 and d > 3.5: continue
                us, yy, yo = fn[k][:3]; se = cum[k][i] + (cum[k][i + 1] - cum[k][i]) * t
                if se < us[0] - 2 or se > us[-1] + 2: continue
                y_new = float(np.interp(se, us, yy)); y_old = float(np.interp(se, us, yo))
                if abs(ye - y_old) > 1.5: continue      # 原本沒接著（NaN：延伸的部分，當成接著）
                if best is None or d < best[0]: best = (d, y_new - ye)
            if best and abs(best[1]) > 0.05:
                dlt = best[1]
                out.append({'n': n, 'x0': float(P[0, 0]), 'z0': float(P[0, 1]), 'x1': float(P[-1, 0]), 'z1': float(P[-1, 1]), 'end': end, 'd': dlt, 'bl': min(max(30.0, abs(dlt) / 0.05), ln * 0.8)})
    return out


def join_fix(fn, EL):
    """兩段設計過的路頭尾相接（3 m 內、方向順）但設計高不一樣（不同的鏈設計的）：自己的取樣少的那段在接點附近漸變到另一段的高"""
    ends = []
    for k, (us, yy, yo, own) in fn.items():
        E = EL[k]; X, Z = E['x'], E['z']; L = float(E.get('len') or us[-1])
        for e in (0, 1):
            se = L if e else 0.0
            if not (us[0] - 2 <= se <= us[-1] + 2): continue
            i = len(X) - 1 if e else 0; j = i - 1 if e else 1
            ux, uz = X[i] - X[j], Z[i] - Z[j]; ul = math.hypot(ux, uz) or 1
            ends.append((k, e, X[i], Z[i], ux / ul, uz / ul, float(np.interp(se, us, yy)), own))
    grid = {}
    for t in ends: grid.setdefault((int(t[2] // 8), int(t[3] // 8)), []).append(t)
    done = set(); n = 0
    for a in ends:
        for gx in (-1, 0, 1):
            for gz in (-1, 0, 1):
                for b in grid.get((int(a[2] // 8) + gx, int(a[3] // 8) + gz), []):
                    if b[0] == a[0] or (b[0], a[0]) in done: continue
                    if math.hypot(a[2] - b[2], a[3] - b[3]) > 3 or -(a[4] * b[4] + a[5] * b[5]) < -0.2: continue      # 46.xx：斜接（Y 形）也對齊
                    dy = a[6] - b[6]
                    done.add((a[0], b[0]))
                    if abs(dy) < 0.05: continue
                    lo, hi = (a, b) if a[7] <= b[7] else (b, a)      # 改自己的取樣少的那段
                    d = hi[6] - lo[6]; us, yy, yo, own = fn[lo[0]]; L = float(EL[lo[0]].get('len') or us[-1])
                    bl = min(max(30.0, abs(d) / 0.04), 0.8 * (us[-1] - us[0]))
                    dist = (L - us) if lo[1] else us
                    t = np.clip(dist / max(bl, 1e-6), 0, 1); w = 1 - t * t * (3 - 2 * t)
                    fn[lo[0]] = (us, yy + d * w, yo, own); n += 1
    print('接點對齊', n)


def mid_switch(a, b):
    """46.xx：台64 畫的路（改獨立路面）和別的線之間換手，而且換手點在那條線的中間（離兩端 30 m 以上）：
    參考線從畫的路跳到旁邊另一條路（例：五股端西行跳到東行的 S2199）——設計在這裡斷開（畫的路那一端照畫的高）"""
    fa, fb = id(a) in NFREE, id(b) in NFREE
    if fa == fb: return False
    q = b if fa else a
    E = EL_G.get(q[5]) if q[5] else None
    if not E or not E.get('x'): return False
    return min(math.hypot(E['x'][0] - q[1], E['z'][0] - q[2]), math.hypot(E['x'][-1] - q[1], E['z'][-1] - q[2])) >= 30


def runs_of(S):
    """連續段：每 4 m 一點、中間沒有超過 40 m 的空缺（空缺的點沒有路面，照內插）"""
    out, cur, miss = [], [], 0
    for p in S:
        if cur and (p[0] - cur[-1][0] > 4.5 or mid_switch(cur[-1], p)):
            out.append(cur); cur = []
        if p[3] is None:
            miss += 1
            if miss > 10 and cur:
                while cur and cur[-1][3] is None: cur.pop()
                if cur: out.append(cur)
                cur = []
                continue
        else:
            miss = 0
        if not cur and p[3] is None: continue
        cur.append(p)
    while cur and cur[-1][3] is None: cur.pop()
    if cur: out.append(cur)
    return [r for r in out if len(r) >= 8]


# 載入時套用設計的路。46.74：國道 1／3／5 號有設計但不套用（套上去 audit 斷點 0 → 12～27：交流道匝道、隧道引道、畫的路接點對不上，這版沒解決）
APPLY = set((os.environ.get('MD_APPLY') or ','.join(['台64線', '台9線北宜公路', '台2甲陽金公路', '台61線'])).split(','))
HOLD_ZONES = [      # (x, z, 半徑)：台61 幾個高架接畫的路、台2甲 幾個接點、台9 B53689（46.xx：台64 的都拿掉了）
    (-2159, 4953, 200), (-13931, 11642, 200), (-6658, 8457, 200), (2124, -339, 200),
    (23357, 23040, 200), (23788, 18747, 200), (27074, 323, 200), (28222, 5959, 200), (25856, 49067, 200)]
if os.environ.get('MD_ZONES'): HOLD_ZONES += [tuple(q) for q in json.load(open(os.environ['MD_ZONES']))]      # 逐段接受：audit 退步的地方（自動加的）
K_EXCL = []      # 台64 S63 接畫的路也不壓（46.xx：五股端西行 S2209 那段畫的路改成獨立路面，照壓）
EL_G = {}
DBGS_S = set(int(v) for v in (os.environ.get('MD_DBGS') or '0').split(','))
UNFIX = {'S2200', 'S2209', 'S2192', 'S2193'}
SOFT = {'S2192', 'S2193'}      # 46.69 北端的長坡（7.1～7.2%）：盡量照原本的高（拉力大），只修到坡度 ≤ 7%      # 46.69 的線：S2200、S2209 頭尾高架／貼地交界（差 0.59 m）折角；S2192、S2193（北端）坡度 7.1～7.2%：一起設計
NODESIGN = {'S1413'}      # 46.xx：不設計（只有重疊的取樣），端點照匝道處理（接到設計過的段 → 端點漸變）：S1413 起點在 B46042 上、終點併進台64 的 S436
TWIN = []
NFREE = set()      # 46.xx：台64 走廊畫在地形上的路段（八里交流道、台61 交會、五股端）：跟著設計、輸出成獨立的地面路面（記錄 6）


def n_zone(x, z):
    return (4400 <= x <= 7600 and 15350 <= z <= 16250) or math.hypot(x + 3250, z - 6650) < 700
DROP = set(json.load(open(os.environ['MD_DROP'])) if os.environ.get('MD_DROP') else ["B53689", "B56906", "B58858", "S44", "S72"])      # 逐段接受：套用後 audit 退步的元素（自動加的），不輸出（照原本的高）      # 不壓地形（連 46.69 的固定線也不壓）：46.69 南端西行起點 S2209 接畫的路（壓了畫的路會低 3 m）
DONE_P = {}      # 8 m 格 → [(x, z, 設計高)]：畫在地形上的路已經設計過的點


def design_run(name, R, done, caps, chain_end=(True, True)):
    n = len(R)
    yc = np.array([p[3] if p[3] is not None else np.nan for p in R], float)
    # 空缺內插
    ok = ~np.isnan(yc); idx = np.arange(n)
    yc = np.interp(idx, idx[ok], yc[ok])
    gC = np.array([p[6] if p[6] is not None else np.nan for p in R], float); gC = np.where(np.isnan(gC), yc, gC)
    gD = np.array([p[20] if p[20] is not None else np.nan for p in R], float)      # 路面寬內地形的最高點（真的高度，不是傾斜路面的等效值）
    kind = np.array([p[4] for p in R]); reg = np.array([p[12] for p in R]); fixed = np.array([p[14] for p in R]); elev = np.array([p[15] for p in R])
    ubx = np.array([p[16] if p[16] is not None else np.nan for p in R], float); lbx = np.array([p[17] if p[17] is not None else np.nan for p in R], float)
    pin = np.array([p[18] if p[18] is not None else np.nan for p in R], float)
    y0 = gC + LIFT; w = np.full(n, W_T)
    w = np.where(kind == 5, 0.0, w)
    e1 = elev == 1
    y0 = np.where(e1, yc, y0); w = np.where(e1, W_EL, w)
    if name in PIN_ROADS:
        hp = ~np.isnan(pin) & (kind == 1)
        y0 = np.where(hp, pin, y0); w = np.where(hp, W_PIN, w)
    # 已經設計過的段（別條鏈、別條路）、固定的段
    pre = np.full(n, np.nan)
    for i, p in enumerate(R):
        if p[5] and p[5] in done:
            ss, yy = done[p[5]]
            if ss[0] - 2 <= p[13] <= ss[-1] + 2: pre[i] = np.interp(p[13], ss, yy)
        elif False and p[4] == 4 and DONE_P:      # 46.74：畫在地形上的路現在一律照畫出來的高（下面 fx），不再用別條鏈的設計      # 畫在地形上的路：同一條路別條鏈（另一個方向）設計過的，40 m 內照用（兩個方向畫在同一片地形上，高度要一樣）
            best = None
            for gx in (-1, 0, 1):
                for gz in (-1, 0, 1):
                    for (qx, qz, qy) in DONE_P.get((name, int(p[1] // 40) + gx, int(p[2] // 40) + gz), ()):
                        d = math.hypot(qx - p[1], qz - p[2])
                        if d < 40 and (best is None or d < best[0]): best = (d, qy)
            if best: pre[i] = best[1]
    hpre = ~np.isnan(pre)
    y0 = np.where(hpre, pre, y0); w = np.where(hpre, W_FIX, w)
    nf = np.array([id(p) in NFREE for p in R])
    fx = ((fixed == 1) | ((kind == 4) & ~nf)) & ~hpre
    y0 = np.where(fx, yc, y0); w = np.where(fx, W_FIX * 10, w)
    sft = np.array([p[5] in SOFT for p in R]) & ~fx & ~hpre
    y0 = np.where(sft, yc, y0); w = np.where(sft, W_FIX, w)      # 隧道、46.69 的新線、畫在地形上的路（roads.png，路面就是地形）：幾乎不動
    # 連續段的頭尾接原本的路面（地圖邊、長空缺：另一邊是沒設計的路）
    for j in (0, n - 1):      # 鏈中間的斷開處：硬的（接著的是沒設計的路面、畫在地形上的路）；鏈的頭尾（地圖邊）：軟的，差多少由載入時在範圍外漸變
        if not hpre[j] and not fx[j]: y0[j] = yc[j]; w[j] = W_FIX * 10 if (j == 0 and not chain_end[0]) or (j == n - 1 and not chain_end[1]) else W_FIX / 10
    # 上下限
    lb = lbx.copy(); ub = ubx.copy()
    det = (reg >= 3) & ~np.isnan(gD) & ((kind == 0) | (kind == 1))
    lb = np.where(det, np.fmax(lb, gD + 0.1), lb)
    wlb = np.where(det, 2000.0, W_B); wub = np.full(n, W_B)
    if name == '台64線':      # 46.xx：台64 在交流道一帶路面在路寬內的地形之上（不壓地形；填方用擋土牆／橋）
        gtt = np.array([p[20] if p[20] is not None else (p[6] if p[6] is not None else np.nan) for p in R], float)
        m64 = ~np.isnan(gtt) & (kind != 2) & (gtt - yc < 3.0) & ~fx & ~hpre & np.array([n_zone(p[1], p[2]) and p[5] not in UNFIX for p in R])      # 只在八里交流道、台61 交會（別處照舊：路塹壓地形）；原本就深挖的地方不加
        lb = np.where(m64, np.fmax(lb, gtt + 0.15), lb); wlb = np.where(m64, 2000.0, wlb)
    cap = np.full(n - 1, caps[0])
    # 兩端都是固定點（隧道裡）的段不限坡度（隧道不動）
    fxx = fx | hpre
    cap = np.where(fxx[:-1] & fxx[1:], 10.0, cap)
    relax = []
    for lev in (1, 2, 3):
        y = solve(y0, w, cap - 0.004, lb, ub, wlb, wub)      # 留 0.4%：Catmull–Rom 內插、量 20 m 弦的誤差
        if os.environ.get('MD_DBGS'):
            for i_, p_ in enumerate(R):
                if p_[0] in DBGS_S and name == '台64線': print('DS', lev, p_[0], p_[5], round(float(y0[i_]), 2), float(w[i_]), round(float(lb[i_]), 2) if not np.isnan(lb[i_]) else None, float(wlb[i_]), round(float(y[i_]), 2), bool(fx[i_]), bool(hpre[i_]), round(float(cap[min(i_, n - 2)]), 3))
        if lev == 3: break
        dev = np.abs(y - (gC + LIFT)); dev = np.where(e1 | fx | hpre | (kind >= 2), 0, dev)
        g = np.abs(np.diff(y)) / STEP
        bad = np.zeros(n, bool)
        bad[:-1] |= g > cap + 0.002; bad[1:] |= g > cap + 0.002
        bad |= dev > DEEP
        if not bad.any(): break
        # 放寬範圍：壞點前後 400 m
        b = np.convolve(bad.astype(float), np.ones(201), 'full')[100:100 + n] > 0
        seg = b[:-1] | b[1:]
        cap = np.where(seg & (cap < 1), np.maximum(cap, caps[lev]), cap)
    # 放寬的位置（報告）
    for lv, c in ((1, caps[1]), (2, caps[2])):
        m = np.abs(cap - c) < 1e-9
        i = 0
        while i < len(m):
            if m[i]:
                j = i
                while j < len(m) and m[j]: j += 1
                relax.append({'cap': c, 'x': R[i][1], 'z': R[i][2], 's0': R[i][0], 'lenM': (j - i) * STEP})
                i = j
            else: i += 1
    return y, cap, relax


def dp(s, y, tol):
    """Douglas–Peucker（s, y）：保留的點的索引"""
    n = len(s); keep = np.zeros(n, bool); keep[0] = keep[-1] = True
    st = [(0, n - 1)]
    while st:
        a, b = st.pop()
        if b - a < 2: continue
        t = (s[a + 1:b] - s[a]) / max(1e-9, s[b] - s[a]); yl = y[a] + (y[b] - y[a]) * t
        e = np.abs(y[a + 1:b] - yl); k = int(e.argmax())
        if e[k] > tol: m = a + 1 + k; keep[m] = True; st.append((a, m)); st.append((m, b))
    return np.nonzero(keep)[0]


def dp3(P, tol_xz, tol_y):
    """Douglas–Peucker（x, z, y）"""
    n = len(P); keep = np.zeros(n, bool); keep[0] = keep[-1] = True
    st = [(0, n - 1)]
    while st:
        a, b = st.pop()
        if b - a < 2: continue
        A = P[a]; B = P[b]; d = B[:2] - A[:2]; L2 = max(1e-9, (d ** 2).sum())
        Q = P[a + 1:b]; t = np.clip(((Q[:, :2] - A[:2]) @ d) / L2, 0, 1)
        exz = np.hypot(*(Q[:, :2] - (A[:2] + np.outer(t, d))).T)
        ey = np.abs(Q[:, 2] - (A[2] + (B[2] - A[2]) * t))
        e = np.maximum(exz / tol_xz, ey / tol_y); k = int(e.argmax())
        if e[k] > 1: m = a + 1 + k; keep[m] = True; st.append((a, m)); st.append((m, b))
    return np.nonzero(keep)[0]


def main():
    D = json.load(open(sys.argv[1], encoding='utf8'))
    # 46.69 台64 八里端重新拉坡的高架線（d03T64EndsData.ts 的 regrade，起點 4023.757, 15527.581）也是固定的（不然和 46.69 的 S2200 重疊、八里端接畫的路差 6 m）
    EL0_ = D['el']; nsw = 0; PS_ = {L['id']: np.array(L['P']).reshape(-1, 4) for L in D['allS'] if len(L['P']) >= 8}
    for C in D['roads'].get('台64線', []):
        for p in C['S']:      # 交流道一帶標成高架、其實離那條高架中心線超過路寬＋3 m 的取樣：是旁邊畫的路（五股端西行跟 S2199 平行、隔 20 m）→ 當畫的路
            if p[4] == 1 and p[5] in EL0_ and p[6] is not None and n_zone(p[1], p[2]):      # 地面路面線：逐點；高架：下面整串看
                E = EL0_[p[5]]
                if E.get('x') and np.hypot(np.array(E['x']) - p[1], np.array(E['z']) - p[2]).min() > min((E.get('hw') or 12.5) + 3, 12.0):      # 車道偏中心線 ~6 m
                    p[4] = 4; p[5] = 'P'; p[3] = p[6] + 0.05; p[14] = 0; p[15] = 0; nsw += 1
        # 同一條高架標籤的一串取樣，有一頭是在那條線的中間上下（離兩端 30 m 以上）、而且高出地形 2 m 以上：
        # 是平行／交叉的別條高架（台61 的 S72、S58 匝道橫過台64 平面段）標錯 → 當畫的路
        S_ = C['S']; i = 0
        while i < len(S_):
            p = S_[i]
            if not (p[4] == 0 and p[5] in EL0_ and n_zone(p[1], p[2])): i += 1; continue
            j = i
            while j + 1 < len(S_) and S_[j + 1][4] == 0 and S_[j + 1][5] == p[5] and S_[j + 1][0] - S_[j][0] < 4.5: j += 1
            E = EL0_[p[5]]
            if E.get('x'):
                def ed(q): return min(math.hypot(E['x'][0] - q[1], E['z'][0] - q[2]), math.hypot(E['x'][-1] - q[1], E['z'][-1] - q[2]))
                hi = max((q[3] - (q[20] if q[20] is not None else q[6])) for q in S_[i:j + 1] if q[3] is not None and q[6] is not None) if any(q[6] is not None for q in S_[i:j + 1]) else 0
                def inz(q_): return 0 <= q_ < len(S_) and n_zone(S_[q_][1], S_[q_][2])      # 中間上下要在範圍內（不是出了範圍才斷）
                X_, Z_ = np.array(E['x']), np.array(E['z'])
                md = float(np.median([np.hypot(X_ - q[1], Z_ - q[2]).min() for q in S_[i:j + 1]]))      # 真的走在這條線上的偏中心線 ~6 m（車道）；旁邊別條線 > 11 m
                tw = None      # 雙胞胎：前／後接的那條高架和這條從同一點分出來（S73／S71 都從 S68 端點出發；參考線前 190 m 標成 S73）→ 改標成那條
                for q_ in (j + 1, i - 1):
                    if 0 <= q_ < len(S_) and S_[q_][4] == 0 and S_[q_][5] in PS_ and S_[q_][5] != p[5]:
                        E2 = EL0_[S_[q_][5]]
                        if any(math.hypot(E['x'][a1] - E2['x'][a2], E['z'][a1] - E2['z'][a2]) < 3 for a1 in (0, -1) for a2 in (0, -1)): tw = S_[q_][5]; break
                if tw is not None and md > 9:
                    PP2 = PS_[tw]; A2 = PP2[:-1, :2]; B2 = PP2[1:, :2]; dB = B2 - A2; L2_ = np.maximum((dB ** 2).sum(1), 1e-9)
                    cum = np.concatenate([[0.0], np.cumsum(np.sqrt(L2_))])
                    k_or = p[5]
                    for q in S_[i:j + 1]:
                        TWIN.append((k_or, q[13], q))      # 原本那條（S73）也跟著走這段（之後漸變回原本的高）
                        t_ = np.clip(((np.array(q[1:3]) - A2) * dB).sum(1) / L2_, 0, 1); dd_ = np.hypot(*(A2 + dB * t_[:, None] - np.array(q[1:3])).T); m_ = int(dd_.argmin())
                        q[5] = tw; q[3] = float(PP2[m_, 2] + (PP2[m_ + 1, 2] - PP2[m_, 2]) * t_[m_]); q[13] = float(cum[m_] + np.sqrt(L2_[m_]) * t_[m_]); nsw += 1
                elif (((ed(S_[i]) > 30 and inz(i - 1)) or (ed(S_[j]) > 30 and inz(j + 1))) and hi > 2 and md > 9) or md > (E.get('hw') or 12.5) + 3:
                    for q in S_[i:j + 1]:
                        if q[6] is not None: q[4] = 4; q[5] = 'P'; q[3] = q[6] + 0.05; q[14] = 0; q[15] = 0; nsw += 1
            i = j + 1
    print('高架標籤改畫的路', nsw)
    for C in D['roads'].get('台64線', []):
        for p in C['S']:
            if p[4] == 4 and p[3] is not None and n_zone(p[1], p[2]): NFREE.add(id(p))
    print('台64 畫的路改獨立路面的點', len(NFREE))
    fix46 = {L['id'] for L in D['allS'] if len(L['P']) >= 4 and abs(L['P'][0] - 4023.757) < 0.5 and abs(L['P'][1] - 15527.581) < 0.5}
    for name in ORDER:
        for C in D['roads'].get(name, []):
            for p in C['S']:
                if p[5] in fix46: p[14] = 1
                if p[5] in UNFIX: p[14] = 0; p[15] = 0      # 46.xx：S2200（46.69 的 28 m 接段）末兩點高架／貼地交界（差 0.59 m）在路面上折 0.75 m：一起設計（設計過的高架不會貼地）
    print('46.69 regrade 固定', sorted(fix46))
    # 46.74：套用後 audit 還有斷點的地方（交流道：高架接畫在地形上的路、兩條路的接點）——這版不設計，照原本的高、不壓地形
    #   （畫在地形上的路就是地形本身，壓地形的網格 36～72 m，壓路帶會連帶壓低旁邊畫的路；高架端點改高就和畫的路對不上）
    EL0 = D['el']
    global EL_G; EL_G = EL0
    hold = set(); fx0 = {p[5] for name in ORDER for C in D['roads'].get(name, []) for p in C['S'] if p[14] == 1}
    for k, E in EL0.items():
        if any(math.hypot(x - zx, z - zz) < zr for (zx, zz, zr) in HOLD_ZONES for x, z in zip(E['x'][::4] + E['x'][-1:], E['z'][::4] + E['z'][-1:])) and k not in fx0: hold.add(k)
    for name in ORDER:
        for C in D['roads'].get(name, []):
            for p in C['S']:
                if p[5] in hold or p[5] in DROP: p[14] = 1      # 不輸出的元素：設計時當固定點（旁邊接過去）
    print('不設計的交流道元素', len(hold))
    out_ts, rep_path = sys.argv[2], sys.argv[3]
    EL = D['el']
    done = {}          # 段 id → (s 陣列, y 陣列)：已經設計好的段（沿那段的弧長）
    dsg = {}           # 段 id → [(se, y)]
    plines, press = [], []
    report = {}
    for name in ORDER:
        CH = D['roads'].get(name, [])
        caps = CAPS[name]
        report[name] = {'caps': caps, 'chains': [], 'relax': []}
        for ci, C in enumerate(CH):
            R_all = runs_of(C['S'])
            ch_out = []; pend_p = []
            for R in R_all:
                y, cap, relax = design_run(name, R, done, caps, (R is R_all[0], R is R_all[-1]))
                report[name]['relax'] += relax
                cur = {}; clamp = set()
                for p, yy in zip(R, y):
                    p.append(float(yy))      # 設計高 → p[21]
                    yo = p[3] if p[3] is not None else float(yy)
                    if p[5] and p[5] != 'P' and p[4] in (0, 1, 3):
                        Lk = float(EL[p[5]].get('len') or 0) if p[5] in EL else 0.0
                        ce = (p[5], 0) if p[13] <= 0.05 else ((p[5], 1) if Lk and p[13] >= Lk - 0.05 else None)      # 46.xx：投影夾在線頭尾的取樣（已經過了端點）只用第一個（不然好幾個不同的設計高平均在同一點 → 折角）
                        rec = (p[13], float(yy), yo, 1, (name, ci)); lst = cur.setdefault(p[5], [])
                        if ce is None: lst.append(rec)
                        elif ce[1] == 1:      # 尾：第一個（最靠近端點）
                            if ce not in clamp: clamp.add(ce); lst.append(rec)
                        else:      # 頭：最後一個（最靠近端點；前面的換掉）
                            if ce in clamp: lst[:] = [r_ for r_ in lst if r_[0] > 0.05]
                            clamp.add(ce); lst.append(rec)
                    co = p[19] or []
                    for q in range(0, len(co), 2):
                        if not co[q].startswith('T'): cur.setdefault(co[q], []).append((co[q + 1], float(yy), yo, 0, (name, ci)))
                for k, v in cur.items(): dsg.setdefault(k, []).extend(v)
                pend_p += [(p[1], p[2], p[21]) for p in R if p[4] == 4]
                # 畫在地形上的路（P，roads.png）：地形照設計高整平（OSM 中心線，每 4 m 一點；前後各多一點接到別的路面）
                i = 0
                while i < len(R):
                    if R[i][4] == 4:
                        j = i
                        while j < len(R) and R[j][4] == 4: j += 1
                        a, b = max(0, i - 1), min(len(R) - 1, j)
                        if False:      # 46.74：畫在地形上的路不整平（地形整平會和旁邊別的路互相衝突，這版不做；設計高照畫出來的高度）
                            P = np.array([[R[q][1], R[q][2], R[q][21]] for q in range(a, b + 1)])
                            plines.append({'hw': 8.0, 'P': P, 'road': name})
                        i = j
                    else: i += 1
                ch_out.append(len(R))
                for (qx, qz, qy) in pend_p: DONE_P.setdefault((name, int(qx // 40), int(qz // 40)), []).append((qx, qz, qy))
            # 這條鏈設計好的段，後面的鏈當成固定
            for k, v in list(dsg.items()):
                if k not in done:
                    v.sort(); done[k] = (np.array([q[0] for q in v]), np.array([q[1] for q in v]))
            report[name]['chains'].append({'chain': ci, 'runs': ch_out})
        print(name, '放寬', [(r['cap'], round(r['lenM'])) for r in report[name]['relax']][:20], len(report[name]['relax']))
    # 壓地形：每條鏈的設計點，路面寬內的地形高過「路面 − 1」的地方（前後各多 80 m）
    PG = {}      # 畫在地形上的路（所有主要道路）：壓地形會連帶壓低網格三角形的另外幾個頂點（最多 ~40 m 外），旁邊比較高的畫的路不能被壓到
    for name in ORDER:
        for C in D['roads'].get(name, []):
            for p in C['S']:
                if p[4] == 4: PG.setdefault((int(p[1] // 50), int(p[2] // 50)), []).append((p[1], p[2], p[3], name))
    def hits_p(x, z, y, r, nm):      # 同一條路自己的畫的路不算（46.69 台64 南端：要壓的就是那裡）
        for gx in (-1, 0, 1):
            for gz in (-1, 0, 1):
                for (qx, qz, qy, qn) in PG.get((int(x // 50) + gx, int(z // 50) + gz), ()):
                    if qn != nm and qy > y + 0.5 and math.hypot(qx - x, qz - z) < r: return True
        return False
    for name in ORDER:
        if name not in APPLY: continue
        for C in D['roads'].get(name, []):
            S = [p for p in C['S'] if len(p) > 21 and (p[4] in (0, 1, 3) or id(p) in NFREE)]
            if not S: continue
            need = np.array([(p[20] if p[20] is not None else p[6] + (2.0 if p[4] == 4 else 0)) > p[21] - 1.0 for p in S])      # 畫在地形上的路（P）只量了中心：多留 2 m
            if name == '台64線': need = np.array([((p[20] if p[20] is not None else p[6]) > p[21] - 0.1) if n_zone(p[1], p[2]) else q_ for p, q_ in zip(S, need)])      # 台64 交流道一帶：只壓真的冒出來的地方
            allow = np.array([((p[14] == 1 and p[5] not in hold) or not any(math.hypot(p[1] - zx, p[2] - zz) < zr + 120 for (zx, zz, zr) in HOLD_ZONES))
                              and not any(math.hypot(p[1] - zx, p[2] - zz) < zr for (zx, zz, zr) in K_EXCL) for p in S])      # 不設計的交流道附近不壓（46.69 的固定線照壓）
            allow &= np.array([p[5] not in DROP for p in S])
            need &= allow
            okp = np.array([not hits_p(p[1], p[2], p[21], (p[11] or 11.0) + 45, name) for p in S])
            nfa = np.array([id(p) in NFREE for p in S]); allow |= nfa; okp |= nfa      # 台64 改成獨立路面的段：照壓
            need |= nfa & np.array([(p[20] if p[20] is not None else p[6] + 2.0) > p[21] - 1.0 for p in S])
            need &= okp
            near_ = (np.convolve(need.astype(float), np.ones(41), 'full')[20:20 + len(need)] > 0) & okp & allow
            i = 0
            while i < len(S):
                if near_[i]:
                    j = i
                    while j < len(S) and near_[j] and (j == i or S[j][0] - S[j - 1][0] < 4.5): j += 1
                    if j - i >= 2:
                        P = np.array([[S[q][1], S[q][2], S[q][21]] for q in range(i, j)])
                        hw = max(S[q][11] for q in range(i, j)) or 11.0
                        if hw < 7: hw = 11.0
                        press.append((hw, P))
                    i = j
                else: i += 1
    # ---------------------------------------------------------------- 輸出（varint 串流，base64）
    enc = Enc()
    nrec = {k: 0 for k in 'GSAPKR'}; maxerr = 0.0; errs = []
    PSo = {L['id']: np.array(L['P']).reshape(-1, 4) for L in D['allS'] if len(L['P']) >= 8}
    def orig_y(PP):      # 載入時「原本畫出來的路面」（貼地段 ≈ 地面 + 0.06）
        return np.where(PP[:, 2] - PP[:, 3] < 0.6, PP[:, 3] + 0.06, PP[:, 2])
    def fixed_end_y(x, z, me):
        """(x, z) 1 m 內有不設計的高架端點（DROP、固定的線）→ 那一端原本的高"""
        for k2 in list(DROP) + sorted(fixed_el):
            if k2 == me or k2 not in PSo: continue
            PP = PSo[k2]
            for ii in (0, len(PP) - 1):
                if math.hypot(PP[ii, 0] - x, PP[ii, 1] - z) <= 1.0: return float(orig_y(PP[ii:ii + 1])[0])
        return None
    fn = {}        # 段 id → (us, 設計 yy, 原本 yo)：匝道端點用
    fixed_el = {p[5] for name in ORDER for C in D['roads'].get(name, []) for p in C['S'] if p[14] == 1 and p[5]}
    fixed_el |= fix46      # 46.xx：參考線最後幾點改標成 S2200 之後，S277 自己沒有取樣了（只剩重疊的），一樣固定      # 隧道、46.69 的新線：不輸出（不動）
    for k, v in dsg.items():
        if k in fixed_el or k in DROP or k in NODESIGN: continue
        E = EL[k]; v.sort()
        # 重疊（co）的取樣只用在這段自己沒有被選到的地方（8 m 內有自己的取樣就不用）
        # 好幾條鏈都走到這段（雙向共用的線、兩個方向重疊）：用自己的取樣最多的那條鏈，別條鏈只補 8 m 內沒有取樣的地方
        if E['k'] == 'A':      # 引道：只用真的走進這個隧道的鏈（自己的取樣）；別條鏈疊在旁邊的不算
            own_t = {q[4] for q in v if q[3]}; v = [q for q in v if q[4] in own_t]
            if not v: continue
        tags = {}
        for q in v: tags[q[4]] = tags.get(q[4], 0) + (2 if q[3] else 1)
        main_t = max(tags, key=tags.get)
        if main_t[0] not in APPLY: continue      # 這版只套用 APPLY 裡的路
        v1 = [q for q in v if q[4] == main_t]; bs1 = np.array([q[0] for q in v1])
        v = v1 + [q for q in v if q[4] != main_t and np.abs(bs1 - q[0]).min() > 8]
        bs = np.array([q[0] for q in v if q[3]])
        if len(bs): v = [q for q in v if q[3] or np.abs(bs - q[0]).min() > 8]
        v.sort()
        s = np.array([q[0] for q in v]); yv = np.array([q[1] for q in v]); yo = np.array([q[2] for q in v])
        us, inv = np.unique(np.round(s, 1), return_inverse=True)
        cnt = np.bincount(inv); yy = np.bincount(inv, yv) / cnt; yo2 = np.bincount(inv, yo) / cnt
        if len(us) < 2: continue
        # 設計範圍到這段的頭尾不到 120 m：照端點的坡度延伸到頭尾（短的匝道、接續段不留一小截沒設計、高度對不上）
        L_el = float(E.get('len') or us[-1])
        if E['k'] != 'A' and 0.5 < us[0] < 120 and len(us) > 3:
            j = min(len(us) - 1, int(np.searchsorted(us, us[0] + 20))); g = (yy[j] - yy[0]) / max(1e-6, us[j] - us[0])
            ex = np.arange(0.0, us[0] - 0.5, 4.0); ye_ = yy[0] - g * (us[0] - ex)
            fy = fixed_end_y(E['x'][0], E['z'][0], k) if n_zone(E['x'][0], E['z'][0]) else None      # 46.xx：頭接到不設計的線（S72 尾、S70 頭）：直線接到那條線端點的高，不外插
            if fy is not None: ye_ = fy + (yy[0] - fy) * ex / us[0]
            us = np.concatenate([ex, us]); yy = np.concatenate([ye_, yy]); yo2 = np.concatenate([np.full(len(ex), np.nan), yo2])
        if E['k'] != 'A' and 0.5 < L_el - us[-1] < 120 and len(us) > 3:
            j = max(0, int(np.searchsorted(us, us[-1] - 20)) - 1); g = (yy[-1] - yy[j]) / max(1e-6, us[-1] - us[j])
            ex = np.append(np.arange(us[-1] + 4.0, L_el, 4.0), L_el); ye_ = yy[-1] + g * (ex - us[-1])
            fy = fixed_end_y(E['x'][-1], E['z'][-1], k) if n_zone(E['x'][-1], E['z'][-1]) else None
            if fy is not None: ye_ = yy[-1] + (fy - yy[-1]) * (ex - us[-1]) / (L_el - us[-1])
            us = np.concatenate([us, ex]); yy = np.concatenate([yy, ye_]); yo2 = np.concatenate([yo2, np.full(len(ex), np.nan)])
        fn[k] = (us, yy, yo2, len([q for q in v if q[3]]))
    tw_ = {}
    for k0, se0, q in TWIN:
        if len(q) > 21 and q[21] is not None and k0 not in DROP: tw_.setdefault(k0, []).append((se0, q[21]))
    for k0, v in tw_.items():
        v = sorted((a, b) for a, b in v if a is not None and b is not None)
        us, ix = np.unique(np.round([a for a, _ in v], 1), return_index=True); yy = np.array([v[i_][1] for i_ in ix])
        print('雙胞胎跟著設計', k0, len(us), round(float(us[0]), 1) if len(us) else None, round(float(us[-1]), 1) if len(us) else None)
        if len(us) >= 4 and us[-1] - us[0] > 8: fn[k0] = (us, yy, np.full(len(us), np.nan), len(us))
    join_fix(fn, EL)
    if os.environ.get('MD_DBG'): print('DBG', {k: (k in fn, k in dsg, k in fixed_el, k in DROP, (round(float(fn[k][0][0]), 1), round(float(fn[k][1][0]), 2), round(float(fn[k][0][-1]), 1), round(float(fn[k][1][-1]), 2)) if k in fn else None) for k in os.environ['MD_DBG'].split(',')})
    RAMP_N = []
    # 匝道（八里二交流道、觀音山交流道畫在地形上的段，t64_ramps.ts 量的）→ 獨立的地面路面：
    #   高度 = 兩端線端點的高之間的直線，和「路寬內地形 + 0.15、坡度 8%」的包絡取大；端點的高架跟著調（漸變到匝道端點的高）
    rp = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'paths', '_t64_ramps.json')
    if os.path.exists(rp) and '台64線' in APPLY:
        RJ = json.load(open(rp, encoding='utf8')); RG = 0.078
        for RM in RJ['ramps']:
            Sm = RM['samples']; sx = np.array([q['s'] for q in Sm]); lbm = np.array([q['gw'] for q in Sm]) + 0.15
            env = np.array([np.max(lbm - RG * np.abs(sx - v)) for v in sx])
            endi = []
            for side in (0, 1):
                c = RM['ends'][side][0]      # 最近的線端點
                k, kend = c['el'], c['end']; y = c['y']
                inr = k in fn and ((fn[k][0][-1] >= float(c['len']) - 12) if kend else (fn[k][0][0] <= 12))      # 這一端在設計範圍內（載入時頭尾 12 m 算在內）
                if inr: us_, yy_ = fn[k][0], fn[k][1]; y = float(np.interp(float(c['len']) if kend else 0.0, us_, yy_))
                endi.append({'k': k, 'end': kend, 'x': c['x'], 'z': c['z'], 'y': y, 'sig': c['sig'], 'len': float(c['len']), 'kind': c['k'], 'inr': inr})
            # 兩端：線端點比包絡低（地形比較高）→ 線端點抬高到包絡（高架才能調；地面路面線（G）照原本的高）
            for side, ii in ((0, 0), (1, len(sx) - 1)):
                E_ = endi[side]
                if E_['kind'] == 'S' and env[ii] > E_['y'] + 0.05: E_['d'] = float(env[ii] - E_['y']); E_['y'] = float(env[ii])
                else: E_['d'] = 0.0
            # 端點位置：OSM 的頭尾換成線端點（離太近的取樣去掉）
            xs = [q['x'] for q in Sm]; zs = [q['z'] for q in Sm]; L_ = float(sx[-1])
            d0 = math.hypot(endi[0]['x'] - xs[0], endi[0]['z'] - zs[0]); d1 = math.hypot(endi[1]['x'] - xs[-1], endi[1]['z'] - zs[-1])
            keep = [i_ for i_ in range(1, len(sx) - 1) if sx[i_] > d0 + 2 and sx[i_] < L_ - d1 - 2]
            XY = np.array([[endi[0]['x'], endi[0]['z']]] + [[xs[i_], zs[i_]] for i_ in keep] + [[endi[1]['x'], endi[1]['z']]])
            ss = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(XY, axis=0).T))]); L_ = float(ss[-1])      # 實際的長（端點換成線端點以後）
            lin = endi[0]['y'] + (endi[1]['y'] - endi[0]['y']) * ss / L_
            yv = np.maximum(lin, np.concatenate([[endi[0]['y']], env[keep], [endi[1]['y']]]))
            for _ in range(3):      # 包絡和直線取大以後，頭尾附近的坡度可能超過：往兩端順一下（高架端點也可以抬）
                for i_ in range(1, len(yv)): yv[i_] = max(yv[i_], yv[i_ - 1] - RG * (ss[i_] - ss[i_ - 1]))
                for i_ in range(len(yv) - 2, -1, -1): yv[i_] = max(yv[i_], yv[i_ + 1] - RG * (ss[i_ + 1] - ss[i_]))
                for side, ii in ((0, 0), (1, len(yv) - 1)):
                    if endi[side]['kind'] != 'S': yv[ii] = endi[side]['y']
            for side, ii in ((0, 0), (1, len(yv) - 1)):      # 高架端點：可以再抬（從匝道往端點的上坡不超過 8%）；地面路面線端點照原本
                E_ = endi[side]
                if E_['kind'] == 'S' and yv[ii] > E_['y'] + 0.01: E_['d'] += float(yv[ii] - E_['y']); E_['y'] = float(yv[ii])
                yv[ii] = E_['y']
            P = np.array([[endi[0]['x'], endi[0]['z'], yv[0]]] + [[xs[i_], zs[i_], yv[j_ + 1]] for j_, i_ in enumerate(keep)] + [[endi[1]['x'], endi[1]['z'], yv[-1]]])
            gg_ = np.abs(np.diff(P[:, 2])) / np.maximum(np.hypot(*np.diff(P[:, :2], axis=0).T), 1e-6); gmax = float(gg_.max())
            if os.environ.get('MD_DBG'): print('RAMPG', int(gg_.argmax()), len(P), P[max(0, int(gg_.argmax()) - 1):int(gg_.argmax()) + 3].round(2).tolist())
            RAMP_N.append((RM['hw'], P))
            if os.environ.get('MD_DBG'): print('RAMPP', RM['name'][:6], [(round(float(a_), 1), round(float(b_), 2)) for a_, b_ in zip(np.concatenate([[0], np.cumsum(np.hypot(*np.diff(P[:, :2], axis=0).T))]), P[:, 2])][::3])
            print('匝道獨立路面', RM['name'], '長', round(L_), '端點', [(E_['k'], round(E_['y'], 2), round(E_['d'], 2)) for E_ in endi], '最大坡度', round(gmax * 100, 1), '%')
            # 線端點抬高：設計過的線 → 設計加漸變；沒設計的 → 端點漸變記錄（R）
            for E_ in endi:
                if E_['d'] <= 0.05: continue
                k = E_['k']; Ln = E_['len']; bl = min(0.8 * Ln, max(30.0, 1.5 * E_['d'] / 0.04))
                if E_['inr']:      # 漸變長：設計坡度 + 漸變最陡的坡度（1.5 d / bl）≤ 7.5%
                    us_, yy_ = fn[k][0], fn[k][1]; se_ = Ln if E_['end'] else 0.0; s2_ = se_ - 60 if E_['end'] else 60.0
                    gb = abs(float(np.interp(se_, us_, yy_)) - float(np.interp(s2_, us_, yy_))) / 60.0
                    bl = min(0.8 * Ln, max(30.0, E_['d'] / max(0.01, 0.07 - gb)))
                if E_['inr']:
                    us_, yy_, yo_, c_ = fn[k]; dd_ = np.abs((Ln - us_) if E_['end'] else us_); t_ = np.clip(dd_ / bl, 0, 1)
                    fn[k] = (us_, yy_ + E_['d'] * (1 - t_), yo_, c_)      # 直線漸變（最陡 = d / bl；S278 整段要多爬 4 m）
                elif E_['sig']:
                    sg = E_['sig']; enc.put(5, int(sg[0]), dm(sg[1]), dm(sg[2]), dm(sg[3]), dm(sg[4]), E_['end'], int(round(E_['d'] * 100)), dm(bl)); nrec['R'] += 1
    # 46.xx：台64 交流道一帶只設計了一部分的線（S73 前 190 m 跟著 S71、S58 尾段台61 設計）：設計範圍外回到原本的高的漸變寫進設計
    #   （載入時的漸變長 = 高差 / 5%，最陡 7.5% 再加上原本的坡度會超過 8%）：漸變長照「原本的坡度 + 漸變最陡 ≤ 7%」
    nbl = 0
    for k in list(fn):
        if k not in PSo or EL[k]['k'] != 'S': continue
        PP = PSo[k]
        if not any(n_zone(x_, z_) for x_, z_ in PP[::4, :2]): continue
        so = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(PP[:, :2], axis=0).T))]); yo_ = orig_y(PP); Lk = float(so[-1])
        us, yy, yo2, c_ = fn[k]
        for side in (0, 1):
            se = float(us[-1]) if side else float(us[0]); room = (Lk - se) if side else se
            if room <= 12: continue
            d = float((yy[-1] if side else yy[0]) - np.interp(se, so, yo_))
            if abs(d) < 0.05: continue
            sg = np.linspace(se - min(room, 200) if not side else se, se if not side else se + min(room, 200), 51)
            yg = np.interp(sg, so, yo_); base = float(np.max(np.abs(np.diff(yg)) / np.maximum(np.diff(sg), 1e-6)))
            Lt = min(room, max(30.0, 1.5 * abs(d) / max(0.01, 0.07 - base)))
            ex = (np.arange(se + 4.0, se + Lt, 4.0) if side else np.arange(se - Lt, se - 0.5, 4.0))
            t = np.clip(np.abs(ex - se) / Lt, 0, 1); w = 1 - t * t * (3 - 2 * t); yx = np.interp(ex, so, yo_) + d * w
            if side: us = np.concatenate([us, ex]); yy = np.concatenate([yy, yx]); yo2 = np.concatenate([yo2, np.full(len(ex), np.nan)])
            else: us = np.concatenate([ex, us]); yy = np.concatenate([yx, yy]); yo2 = np.concatenate([np.full(len(ex), np.nan), yo2])
            nbl += 1
        fn[k] = (us, yy, yo2, c_)
    print('設計範圍外漸變寫進設計', nbl)
    for k, (us, yy, yo2, _) in fn.items():
        E = EL[k]
        s0, s1 = float(us[0]), float(us[-1])
        for hh in (H, H / 2, H / 4):      # 內插誤差 > 8 cm 就加密
            m = max(2, int(math.ceil((s1 - s0) / hh)) + 1); h = (s1 - s0) / (m - 1)
            Y = np.interp(s0 + h * np.arange(m), us, yy)
            Yq = np.round(Y * 100).astype(int)
            # 誤差（Catmull–Rom 內插 vs 4 m 取樣）
            e = np.abs(cr_eval(Yq / 100.0, s0, h, us) - yy).max()
            if e <= 0.08: break
        maxerr = max(maxerr, float(e))
        if e > 0.1: errs.append((round(float(e), 2), k, round(s0), round(s1)))
        sig = E['sig']
        if E['k'] == 'G': enc.put(0, 0 if E['which'] == 'B' else 1, E['li'], sig[0], dm(sig[1]), dm(sig[2])); nrec['G'] += 1
        elif E['k'] == 'A': enc.put(2, E['bi'], E['e']); nrec['A'] += 1
        else: enc.put(1, sig[0], dm(sig[1]), dm(sig[2]), dm(sig[3]), dm(sig[4])); nrec['S'] += 1      # 46.xx：加終點（S273／S278 起點、點數都一樣）
        enc.put(dm(s0), int(round(h * 100)), m); enc.curve(Yq)
    # 接到設計過的段的高架匝道（沒設計的 S 線）：端點高差在端點附近漸變（R）
    ramps = ramp_fix(D, fn, EL)
    dsig = {(len(L['P']) // 4, round(L['P'][0], 1), round(L['P'][1], 1)) for L in D['allS'] if L['id'] in DROP}
    ramps = [r for r in ramps if (r['n'], round(r['x0'], 1), round(r['z0'], 1)) not in dsig]      # 不輸出的元素也不改端點
    for r in ramps: enc.put(5, r['n'], dm(r['x0']), dm(r['z0']), dm(r['x1']), dm(r['z1']), r['end'], int(round(r['d'] * 100)), dm(r['bl'])); nrec['R'] += 1
    # 畫在地形上的路段 → 地形整平線（P）
    for L in plines:
        kp = dp3(L['P'], 0.3, 0.02); enc.put(3, dm(L['hw'])); enc.poly(L['P'][kp]); nrec['P'] += 1
    # 46.xx：台64 走廊畫的路 → 獨立地面路面（記錄 6：半寬、[x, z, 設計高] 折線）
    nn = 0; NEND = []
    for C in D['roads'].get('台64線', []):
        S_ = C['S']; i = 0
        while i < len(S_):
            if id(S_[i]) in NFREE and len(S_[i]) > 21:
                j = i
                while j < len(S_) and id(S_[j]) in NFREE and len(S_[j]) > 21 and (j == i or S_[j][0] - S_[j - 1][0] < 4.5): j += 1
                a, b = max(0, i - 1), min(len(S_) - 1, j)      # 前後多一點：接上高架端
                if b - a >= 2:
                    rows = [[S_[q][1], S_[q][2], S_[q][21], S_[q][0]] for q in range(i, j)]
                    for side, q, q2 in ((0, i - 1, i - 2), (1, j, j + 1)):      # 兩端：接著的是高架／路面線 → 端點對齊到那條線的端點（位置、高度沿線外插）；畫的路 → 多接一點
                        if q < 0 or q >= len(S_) or len(S_[q]) <= 21 or S_[q][21] is None: continue
                        pq = S_[q]; row = [pq[1], pq[2], pq[21], pq[0]]
                        if pq[4] in (0, 1, 3) and pq[5] and pq[5] in EL:
                            E = EL[pq[5]]; ref = pq[1:3]; Ln = float(E.get('len') or 0)
                            cands = [(math.hypot(E['x'][0] - ref[0], E['z'][0] - ref[1]), 0.0, E['x'][0], E['z'][0]), (math.hypot(E['x'][-1] - ref[0], E['z'][-1] - ref[1]), Ln, E['x'][-1], E['z'][-1])]
                            dE, sE, xE, zE = min(cands)
                            if dE < 30:      # 參考線在高架端點前 ~20 m 就換成畫的路：去掉重疊那段，從高架端點開始
                                ye = pq[21]
                                if 0 <= q2 < len(S_) and len(S_[q2]) > 21 and S_[q2][5] == pq[5] and S_[q2][21] is not None and abs(S_[q2][13] - pq[13]) > 0.5:
                                    ye = pq[21] + (pq[21] - S_[q2][21]) / (pq[13] - S_[q2][13]) * (sE - pq[13])
                                if pq[5] in fn: ye = float(np.interp(sE, fn[pq[5]][0], fn[pq[5]][1]))      # 和載入時那條線端點的設計高一樣
                                elif 'P' in E:      # 固定的線（46.69）：原本的端點高
                                    PP = E['P']; ii = 0 if sE == 0.0 else len(PP) // 4 - 1; dk, gr = PP[ii * 4 + 2], PP[ii * 4 + 3]
                                    ye = gr + 0.06 if dk - gr < 0.6 else dk
                                near = [(E3['x'][e3], E3['z'][e3]) for E3 in EL.values() if E3.get('x') for e3 in (0, -1) if math.hypot(E3['x'][e3] - xE, E3['z'][e3] - zE) < 1.0]
                                if near: xE, zE = sum(q_[0] for q_ in near) / len(near), sum(q_[1] for q_ in near) / len(near)      # 幾條線的端點擠在一起（S277／S2200）：取平均，離每個都 < 0.5 m
                                row = [xE, zE, ye, pq[0] + (dE if side == 0 else -dE)]
                                rows = [r_ for r_ in rows if (r_[3] > row[3] + 2 if side == 0 else r_[3] < row[3] - 2)]
                            elif dE >= 30: continue      # 換手點在那條線中間：不接過去（獨立路面停在畫的路上）
                        if side == 0: rows.insert(0, row)
                        else: rows.append(row)
                    if len(rows) < 2: i = j; continue
                    P = np.array([r_[:3] for r_ in rows])
                    kp = dp3(P, 1.0, 0.05); hw = max(S_[q][11] or 0 for q in range(a, b + 1)) or 7.5
                    enc.put(6, dm(min(hw, 9.0))); enc.poly(P[kp]); nn += 1; NEND.extend([tuple(P[0, :2]), tuple(P[-1, :2])])
                    if os.environ.get('MD_DBG'): print('NRIB', nn, [round(v, 1) for v in P[0]], [round(v, 1) for v in P[-1]], len(P), S_[i - 1][5] if i else None, S_[j][5] if j < len(S_) else None)
                i = j
            else: i += 1
    for hw_, P in RAMP_N:
        kp = dp3(P, 1.0, 0.05); enc.put(6, dm(hw_)); enc.poly(P[kp]); nn += 1; NEND.extend([tuple(P[0, :2]), tuple(P[-1, :2])])
    nrec['N'] = nn
    # 台64 交流道一帶設計過的高架線，端點 3 m 內沒有別的線（接的是畫在地形上的路，像八里交流道的匝道）：端點拉回原本的高（往內漸變）
    eg = {}
    for k2, E2 in EL.items():
        if not E2.get('x'): continue
        for xe, ze in ((E2['x'][0], E2['z'][0]), (E2['x'][-1], E2['z'][-1])): eg.setdefault((int(xe // 8), int(ze // 8)), []).append((xe, ze, k2))
    for xe, ze in NEND: eg.setdefault((int(xe // 8), int(ze // 8)), []).append((xe, ze, 'N'))
    npin = 0
    for L in D['allS']:
        k = L['id']
        if k not in fn: continue
        PP = np.array(L['P']).reshape(-1, 4); Ln = float(np.hypot(np.diff(PP[:, 0]), np.diff(PP[:, 1])).sum())
        for end in (0, 1):
            ii = len(PP) - 1 if end else 0; dk, gr = PP[ii, 2], PP[ii, 3]
            xe, ze = PP[ii, 0], PP[ii, 1]
            if not n_zone(xe, ze): continue      # 只在台64 改成獨立路面的範圍（別的地方的線端資料裡沒有完整的鄰線）
            if any(math.hypot(a_ - xe, b_ - ze) < 3 and k3 != k for gx in (-1, 0, 1) for gz in (-1, 0, 1) for (a_, b_, k3) in eg.get((int(xe // 8) + gx, int(ze // 8) + gz), ())): continue
            d = (gr + 0.06 if dk - gr < 0.6 else dk) - float(np.interp(Ln if end else 0.0, fn[k][0], fn[k][1]))
            if abs(d) < 0.2: continue
            enc.put(5, len(PP), dm(PP[0, 0]), dm(PP[0, 1]), dm(PP[-1, 0]), dm(PP[-1, 1]), end, int(round(d * 100)), dm(min(max(30.0, abs(d) / 0.06), 0.45 * Ln))); npin += 1
    print('貼地端點拉回', npin)
    # 壓地形（K）
    if os.environ.get('MD_DUMPK'): json.dump([[hw, P.tolist()] for hw, P in press], open(os.environ['MD_DUMPK'], 'w'))
    nkp = 0
    for hw, P in ([] if os.environ.get('MD_NOK') else press):
        kp = dp3(P, 1.0, 0.08); nkp += len(kp); enc.put(4, dm(hw)); enc.poly(P[kp]); nrec['K'] += 1
    errs.sort(reverse=True); print('內插誤差 > 0.1 m 的段', len(errs), errs[:12])
    b64 = base64.b64encode(bytes(enc.b)).decode()
    hdr = ('/**\n * tools/d03_roads/main_design.py 產生（46.74）：七條主要道路的設計縱斷面（格式見 d03MainProfile.ts 的 decode）。\n */\n')
    ts = hdr + "export const MAIN_PROFILE_B64 = '" + b64 + "';\n"
    open(out_ts, 'w', encoding='utf8', newline='\n').write(ts)
    print('記錄', nrec, '壓地形點', nkp, 'CR 最大誤差', round(maxerr, 3), 'm', 'TS', len(ts) // 1024, 'KB')
    # 設計結果（畫圖、數據用）：每條鏈每點的設計高
    des = {name: [[[p[0], p[21]] for p in C['S'] if len(p) > 21] for C in D['roads'].get(name, [])] for name in ORDER}
    json.dump({'report': report, 'design': des}, open(rep_path, 'w', encoding='utf8'), ensure_ascii=False)


if __name__ == '__main__':
    main()
