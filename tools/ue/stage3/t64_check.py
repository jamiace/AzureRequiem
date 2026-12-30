# -*- coding: utf-8 -*-
"""第三關檢查：台64 從觀音山隧道兩個洞口往外，沿真實中心線（OpenStreetMap，tools/d03_roads/paths/_t64_path_dir<0,1>.json）量匯進 Unreal 的網格有沒有接好。
用法：python3 -I tools/ue/stage3/t64_check.py <轉出的網格資料夾> [輸出 csv]
  每 4 m 一點、路中心和左右各一點，往下找路面（V 高架和路面線、R 地面道路、U 隧道、K 水泥；只有 G 地面＝那裡沒有路面）。列出：
  缺口（連續 8 m 以上找不到路面）、落差（相鄰兩點高差超過坡度容許）、被地面蓋住、懸空（路面比地面高 1 m 以上、底下沒有橋墩或擋土牆的另外看圖）。
"""
import json, os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = sys.argv[1]; STEP = 4.0
PORTAL = {0: ((-1426.1, 11157.9), (2220.9, 14743.2)), 1: ((-1099.8, 11433.8), (2247.1, 14693.4))}      # 隧道兩端（src/world/d03Tunnels.ts）
REACH = 10200.0      # 地圖是實際的 2 倍大：真實 5 公里＝遊戲裡 10 公里


def resample(P):
    P = np.array(P)[:, [0, 2, 1]]; d = np.r_[0, np.cumsum(np.hypot(*np.diff(P[:, :2], axis=0).T))]; s = np.arange(0, d[-1], STEP); return s, np.c_[[np.interp(s, d, P[:, k]) for k in range(3)]].T


def load(items, near):
    """走廊裡的三角形：頂點（網頁座標 x、z、高）、種類"""
    T, K = [], []
    for i in items:
        b = open("%s/%s.s3m" % (OUT, i["name"]), "rb").read(); n, m = np.frombuffer(b, "<i4", 2, 4); p = np.frombuffer(b, "<f4", n * 3, 12).reshape(-1, 3) / 100; t = np.frombuffer(b, "<u4", m * 3, 12 + n * 52).reshape(-1, 3)
        v = np.c_[p[:, 1] + i["cx"], i["cz"] - p[:, 0], p[:, 2]][t]; lo, hi = v[..., :2].min(1), v[..., :2].max(1); g0, g1 = np.floor(lo / 64).astype(int), np.floor(hi / 64).astype(int); ok = np.zeros(len(v), bool)
        big = ((g1 - g0) > 6).any(1); ok |= big
        for a in range(7):
            for c in range(7):
                x, z = np.minimum(g0[:, 0] + a, g1[:, 0]), np.minimum(g0[:, 1] + c, g1[:, 1]); ok |= near[np.clip(x + 1024, 0, 2047), np.clip(z + 1024, 0, 2047)]
        T.append(v[ok]); K += [i["kind"]] * int(ok.sum())
    return np.concatenate(T).astype(np.float64), np.array(K)


class Rays:
    def __init__(s, T, K):
        e1, e2 = T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]; n = np.cross(e1, e2); s.up = np.abs(n[:, 2]) / np.maximum(np.linalg.norm(n, axis=1), 1e-9)
        s.T, s.K, s.g = T, K, {}; lo, hi = np.floor(T[..., :2].min(1) / 32).astype(int), np.floor(T[..., :2].max(1) / 32).astype(int)
        for i, (a, b) in enumerate(zip(lo, hi)):
            if ((b - a) > 60).any(): continue
            for x in range(a[0], b[0] + 1):
                for z in range(a[1], b[1] + 1): s.g.setdefault((x, z), []).append(i)
        s.g = {k: np.array(v) for k, v in s.g.items()}

    def hit(s, x, z):
        """這一點上下所有的面：[(高, 種類, 朝上幾成)]"""
        q = s.g.get((int(np.floor(x / 32)), int(np.floor(z / 32))))
        if q is None: return []
        A, B, C = s.T[q, 0], s.T[q, 1], s.T[q, 2]; d = (B[:, 0] - A[:, 0]) * (C[:, 1] - A[:, 1]) - (C[:, 0] - A[:, 0]) * (B[:, 1] - A[:, 1]); d = np.where(np.abs(d) < 1e-9, np.nan, d)
        u = ((x - A[:, 0]) * (C[:, 1] - A[:, 1]) - (C[:, 0] - A[:, 0]) * (z - A[:, 1])) / d; v = ((B[:, 0] - A[:, 0]) * (z - A[:, 1]) - (x - A[:, 0]) * (B[:, 1] - A[:, 1])) / d; e = -1e-6
        ok = (u >= e) & (v >= e) & (u + v <= 1 - e); y = A[:, 2] + u * (B[:, 2] - A[:, 2]) + v * (C[:, 2] - A[:, 2])
        return sorted((float(y[k]), str(s.K[q[k]])) for k in np.nonzero(ok)[0])


man = json.load(open(OUT + "/manifest.json", encoding="utf-8"))["items"]; paths = {}
DES = json.load(open(OUT + "/t64_design.json")) if os.path.exists(OUT + "/t64_design.json") else None
for d in (0, 1):
    s, P = resample(DES[d] if DES else json.load(open(HERE + "/../../d03_roads/paths/_t64_path_dir%d.json" % d))); e = [int(np.argmin(np.hypot(P[:, 0] - a, P[:, 1] - b))) for a, b in PORTAL[d]]; w, o = (e[0], e[1])
    sg = 1 if w < o else -1; dist = np.where((np.arange(len(P)) - w) * sg < 0, -(s - s[w]) * sg, np.where((np.arange(len(P)) - o) * sg > 0, (s - s[o]) * sg, 0))      # 離洞口多遠
    side = np.where((np.arange(len(P)) - w) * sg < 0, "八里端", np.where((np.arange(len(P)) - o) * sg > 0, "五股端", "隧道")); paths[d] = (P, dist, side)
near = np.zeros((2048, 2048), bool)
for P, dist, side in paths.values():
    q = P[dist <= REACH]; g = np.floor(q[:, :2] / 64).astype(int) + 1024
    for a in (-1, 0, 1):
        for c in (-1, 0, 1): near[np.clip(g[:, 0] + a, 0, 2047), np.clip(g[:, 1] + c, 0, 2047)] = True
T, K = load([i for i in man if i["kind"] in "GRVUK"], near); R = Rays(T, K); print("走廊裡 %d 個三角形" % len(T)); rows, OFF = [], (0.0, -3.0, 3.0, -6.0, 6.0)
for d, (P, dist, side) in paths.items():
    t = np.gradient(P[:, :2], axis=0); t /= np.hypot(*t.T)[:, None]
    for i in np.nonzero(dist <= REACH)[0]:
        ys, over, gm = [], np.inf, -np.inf
        for off in OFF:
            h = R.hit(P[i, 0] - t[i, 1] * off, P[i, 1] + t[i, 0] * off); road = [y for y, k in h if k != "G"]; g = [y for y, k in h if k == "G"]; c = [y for y in road if abs(y - P[i, 2]) < 2.6]
            y = min(c, key=lambda v: abs(v - P[i, 2])) if c else np.nan; ys.append(y)      # 照設計高找；上面還有別的面另外記
            up = [v - P[i, 2] for v in road if v > P[i, 2] + 0.25]; over = min(over, min(up) if up else np.inf)
            low = [v for v in g if side[i] != "隧道" and v < P[i, 2] + 12]; gm = max(gm, max(low) - (y if y == y else P[i, 2]) if low else -np.inf)
        rows.append((d, side[i], float(dist[i]), *P[i], *ys, over, gm))
import csv
if len(sys.argv) > 2:
    with open(sys.argv[2], "w", newline="") as f: w = csv.writer(f); w.writerow("方向 哪一端 離洞口 x z 設計高 中 左3 右3 左6 右6 上面最近的面 地面高出".split()); w.writerows([[("%.2f" % v if isinstance(v, (float, np.floating)) else v) for v in r] for r in rows])
bad = 0
for d in (0, 1):
    for sd in ("八里端", "隧道", "五股端"):
        q = [r for r in rows if r[0] == d and r[1] == sd]; q.sort(key=lambda r: r[2]) if sd != "隧道" else None; print("方向 %d %s：%d 點，最遠 %.0f m（真實 %.1f km）" % (d, sd, len(q), max(r[2] for r in q), max(r[2] for r in q) / 2000))
        def runs(f, name, n, w=lambda k: ""):
            global bad
            a = None
            for k in range(len(q) + 1):
                on = k < len(q) and f(k)
                if on and a is None: a = k
                if not on and a is not None:
                    if k - a >= n: bad += 1; print("  %s：離洞口 %.0f～%.0f m（x %.0f, z %.0f）%s" % (name, q[a][2], q[k - 1][2], q[a][3], q[a][4], w(range(a, k))))
                    a = None
        runs(lambda k: q[k][6] != q[k][6], "路中心沒有路面", 1); runs(lambda k: q[k][7] != q[k][7] or q[k][8] != q[k][8], "離中心 3 m 沒有路面", 1)
        runs(lambda k: q[k][12] > 0.03, "被地面蓋住", 1, lambda r: "最多高 %.2f m" % max(q[k][12] for k in r)); runs(lambda k: k > 0 and abs(q[k][6] - q[k - 1][6]) > 0.08 * STEP + 0.05, "高低落差", 1, lambda r: "最大 %.2f m" % max(abs(q[k][6] - q[k - 1][6]) for k in r))
        runs(lambda k: abs(q[k][6] - q[k][5]) > 0.3, "和設計高差太多", 1, lambda r: "最大 %.2f m" % max(abs(q[k][6] - q[k][5]) for k in r)); runs(lambda k: q[k][11] < (9.0 if sd != "隧道" else 4), "別的面壓在路面上", 1, lambda r: "只高 %.2f～%.2f m" % (min(q[k][11] for k in r), max(q[k][11] for k in r)))
print("問題 %d 處" % bad); sys.exit(1 if bad else 0)
