"""46.88：馬賽克遮蔽偵測（單張圖，掃描層解析度：方格約 11–45 像素）。

判準（印在報告裡，scan.py 也會印）：
  1. 平坦像素：亮度先 5×5 中值濾波（去 ETC1S 雜點、浮水印「NLSC2024」細筆畫），Sobel 梯度 < 1.2 灰階／像素。
  2. 方格候選：平坦像素的 4 連通塊，面積 30–6000 像素，最小外接（可旋轉）矩形填滿率 ≥ 0.78、長寬比 ≤ 1.4、短邊 ≥ 5、
     塊內亮度標準差 ≤ 3（單色）。馬賽克格線常略為旋轉（實測 0–8°），所以用可旋轉矩形，不用水平/垂直週期（46.31 舊偵測漏掉的原因）。
  3. 成群：方格大小差 < 15%、角度差 < 4°、中心距離 < 2.6 倍邊長的連在一起；一群至少 4 格、邊長變異係數 ≤ 0.18。
  4. 格點一致（排除田地、屋頂、太陽能板）：沿群的方向旋轉後，每格的鄰格（2.6 格距內）相對位置要落在格距 P 的整數倍 ±0.12P，
     至少 2 個這樣的鄰格才算「有格點支撐」；群內 ≥ 4 格、≥ 50% 有支撐才成立。真實地物大小、間距不規則，過不了。
  5. 範圍：從有支撐的方格沿格點往 4 鄰格長：格內 ≥ 60% 平坦、亮度標準差 ≤ 4、與來源格平均色差 ≥ 3、且交界線上梯度中位數 ≥ 1.2（銳利階梯；水面漸層不算）才收；
     收完閉運算（0.6P）、填洞、外擴 2 像素（含 ETC1S 邊緣暈開）。
  6. 原尺寸、縮一半各做一次（大方格、放大後邊緣糊掉的在縮一半時才分得開）；再用同一張圖已確認的格距（±10%）
     或格距 ±6%＋角度 ±1.5° 收 3 格／2 格的小區（浮水印把格子切碎）。
  7. 往外長（grow）：見下。
水面、跑道、大屋頂：整片同色、或沒有成格點的方格 → 第 3、4 步淘汰；田地、太陽能板：大小／相位不規則 → 第 4 步淘汰。
另外每一區都要人工看縮圖確認（scan 之後 review）。"""
import math
import numpy as np, cv2

CRITERIA = __doc__

def luma(a): return a.astype(np.float32) @ np.array([0.299, 0.587, 0.114], np.float32)

def grad(a):
    L = luma(a)
    Lm = cv2.medianBlur(np.clip(L + 0.5, 0, 255).astype(np.uint8), 5).astype(np.float32)
    gx = cv2.Sobel(Lm, cv2.CV_32F, 1, 0, ksize=3) / 8; gy = cv2.Sobel(Lm, cv2.CV_32F, 0, 1, ksize=3) / 8
    return Lm, np.hypot(gx, gy)

def blocks(a, Lm, G, nodata):
    flat = ((G < 1.2) & ~nodata).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(flat, connectivity=4)
    out = []
    for k in range(1, n):
        ar = int(st[k, 4])
        if ar < 30 or ar > 6000: continue
        x0, y0, w0, h0 = st[k, :4]
        sub = lab[y0:y0 + h0, x0:x0 + w0] == k
        ys, xs = np.nonzero(sub)
        pts = np.stack([xs + x0, ys + y0], 1).astype(np.float32)
        (cx, cy), (w, h), ang = cv2.minAreaRect(pts)
        if min(w, h) < 5: continue
        fill = ar / max(w * h, 1.0); asp = max(w, h) / max(min(w, h), 1.0)
        if fill < 0.78 or asp > 1.4: continue
        v = Lm[y0:y0 + h0, x0:x0 + w0][sub]
        if v.std() > 3.0: continue
        th = ((ang + 45.0) % 90.0) - 45.0
        out.append((cx, cy, (w + h) / 2.0, th, float(v.mean())))
    return np.array(out, np.float64).reshape(-1, 5)

def clusters(B):
    n = len(B)
    if n == 0: return []
    par = list(range(n))
    def f(x):
        while par[x] != x: par[x] = par[par[x]]; x = par[x]
        return x
    c = B[:, :2]; s = B[:, 2]; t = B[:, 3]
    for i in range(n):
        d = np.hypot(c[:, 0] - c[i, 0], c[:, 1] - c[i, 1])
        mx = np.maximum(s, s[i])
        da = np.abs(((t - t[i] + 45) % 90) - 45)
        ok = (d < 2.6 * mx) & (np.abs(s - s[i]) < 0.15 * mx) & (da < 4.0)
        ok[i] = False
        for j in np.nonzero(ok)[0]:
            a, b = f(i), f(int(j))
            if a != b: par[a] = b
    g = {}
    for i in range(n): g.setdefault(f(i), []).append(i)
    return [np.array(v) for v in g.values()]

def lattice(Bc):
    """群 → (θ, P, 相位 x, 相位 y, Rx, Ry)"""
    t4 = np.exp(1j * np.radians(Bc[:, 3]) * 4); th = math.degrees(np.angle(t4.mean())) / 4
    c, s = math.cos(math.radians(th)), math.sin(math.radians(th))
    u = Bc[:, 0] * c + Bc[:, 1] * s; v = -Bc[:, 0] * s + Bc[:, 1] * c
    side = np.median(Bc[:, 2]); ds = []
    for k in range(len(Bc)):
        du = np.abs(u - u[k]); dv = np.abs(v - v[k])
        m = (dv < 0.35 * side) & (du > 0.8 * side) & (du < 2.3 * side); ds += du[m].tolist()
        m = (du < 0.35 * side) & (dv > 0.8 * side) & (dv < 2.3 * side); ds += dv[m].tolist()
    if ds:
        ds = np.array(ds); P = float(np.median(ds[ds < 1.6 * side])) if (ds < 1.6 * side).any() else float(np.median(ds) / 2)
    else: P = float(side + 3)
    # 細調角度與格距（大範圍時格距差一點點，相位就會散掉）
    best = None
    for t2 in np.arange(th - 1.5, th + 1.51, 0.25):
        c, s = math.cos(math.radians(t2)), math.sin(math.radians(t2))
        u = Bc[:, 0] * c + Bc[:, 1] * s; v = -Bc[:, 0] * s + Bc[:, 1] * c
        for P2 in P * np.arange(0.93, 1.0701, 0.005):
            zx = np.exp(2j * np.pi * u / P2).mean(); zy = np.exp(2j * np.pi * v / P2).mean()
            sc = min(abs(zx), abs(zy))
            if best is None or sc > best[0]: best = (sc, float(t2), float(P2), zx, zy)
    _, th, P, zx, zy = best
    return th, P, float(np.angle(zx)) / (2 * np.pi) * P, float(np.angle(zy)) / (2 * np.pi) * P, float(abs(zx)), float(abs(zy)), len(ds)

def sq(cx, cy, th, h):
    c, s = math.cos(math.radians(th)), math.sin(math.radians(th))
    return np.array([(cx + u * c - v * s, cy + u * s + v * c) for u, v in ((-h, -h), (h, -h), (h, h), (-h, h))], np.float32)

def edge_g(G, mx, my, ux, uy, P):
    """格與格交界（中點 mx,my，沿交界方向 ux,uy）上的梯度：沿線 9 點、各取跨線 ±2 像素內最大，再取中位數"""
    H, W = G.shape; v = []
    for t in np.linspace(-0.3 * P, 0.3 * P, 9):
        best = 0.0
        for o in (-2, -1, 0, 1, 2):
            x = int(round(mx + ux * t + uy * o)); y = int(round(my + uy * t - ux * o))
            if 0 <= x < W and 0 <= y < H: best = max(best, float(G[y, x]))
        v.append(best)
    return float(np.median(v))

def detect(a, nodata_thr=6, known=None):
    """a：HxWx3 uint8 → (遮罩 uint8, [群的資訊 dict], 方格候選)"""
    H, W = a.shape[:2]
    nodata = a.astype(np.int32).sum(2) < nodata_thr
    Lm, G = grad(a)
    B = blocks(a, Lm, G, nodata)
    mask = np.zeros((H, W), np.uint8); info = []
    flatm = (G < 1.2)
    A = a.astype(np.float32)
    for idx in clusters(B):
        if len(idx) < (2 if known else 4): continue
        Bc = B[idx]
        cv_ = Bc[:, 2].std() / Bc[:, 2].mean()
        if cv_ > 0.18: continue
        th, P, phx, phy, Rx, Ry, npair = lattice(Bc)
        c, s = math.cos(math.radians(th)), math.sin(math.radians(th))
        u = Bc[:, 0] * c + Bc[:, 1] * s; v = -Bc[:, 0] * s + Bc[:, 1] * c
        sup = np.zeros(len(Bc), int)
        for k in range(len(Bc)):
            du = (u - u[k]) / P; dv = (v - v[k]) / P; r = np.hypot(du, dv)
            ok = (r < 2.6) & (r > 0.5) & (np.abs(du - np.round(du)) < 0.12) & (np.abs(dv - np.round(dv)) < 0.12)
            sup[k] = ok.sum()
        if known:     # 第二輪：同一張圖已確認的格距 ±10%，3 格、各有 1 個格點鄰居就收（浮水印把格子切碎的小區）
            ok3 = any(abs(P / k - 1) < 0.1 for k, t in known); ok2 = any(abs(P / k - 1) < 0.06 and abs(((th - t + 45) % 90) - 45) < 1.5 for k, t in known)
            good = sup >= 1
            if not ((ok3 and good.sum() >= 3) or (ok2 and good.sum() >= 2)) or good.mean() < 0.5: continue
        else:
            good = sup >= 2
            if good.sum() < 4 or good.mean() < 0.5: continue
        Q = P * 0.4
        kf = lambda x, y: (int(round(x / Q)), int(round(y / Q)))
        stat = {}
        def cstat(x, y):
            key = kf(x, y)
            if key in stat: return stat[key]
            poly = sq(x, y, th, 0.4 * P)
            x0, y0 = np.floor(poly.min(0)).astype(int); x1, y1 = np.ceil(poly.max(0)).astype(int)
            if x0 < 0 or y0 < 0 or x1 >= W or y1 >= H: stat[key] = None; return None
            m = np.zeros((y1 - y0 + 1, x1 - x0 + 1), np.uint8)
            cv2.fillConvexPoly(m, np.round(poly - [x0, y0]).astype(np.int32), 1); m = m.astype(bool)
            if m.sum() < 6: stat[key] = None; return None
            pa = A[y0:y1 + 1, x0:x1 + 1][m]
            r = (flatm[y0:y1 + 1, x0:x1 + 1][m].mean(), Lm[y0:y1 + 1, x0:x1 + 1][m].std(), pa.mean(0), nodata[y0:y1 + 1, x0:x1 + 1][m].mean())
            stat[key] = r; return r
        seen = set(); cells = []; front = []
        for (cx, cy) in Bc[good][:, :2]:
            k = kf(cx, cy)
            if k not in seen: seen.add(k); cells.append((cx, cy)); front.append((cx, cy))
        steps = ((P * c, P * s), (-P * c, -P * s), (-P * s, P * c), (P * s, -P * c))
        while front and len(cells) < 6000:
            nf = []
            for (x, y) in front:
                me = cstat(x, y)
                if me is None: continue
                for dx, dy in steps:
                    nx, ny = x + dx, y + dy; k = kf(nx, ny)
                    if k in seen: continue
                    st_ = cstat(nx, ny)
                    if st_ is None: continue
                    if st_[3] > 0.2 or st_[0] < 0.6 or st_[1] > 4.0: continue
                    if np.abs(st_[2] - me[2]).max() < 3.0: continue
                    if edge_g(G, x + dx / 2, y + dy / 2, -dy / P, dx / P, P) < 1.2: continue      # 交界要是銳利的階梯（水面的漸層不算）
                    seen.add(k); cells.append((nx, ny)); nf.append((nx, ny))
            front = nf
        m = np.zeros((H, W), np.uint8)
        for (x, y) in cells: cv2.fillConvexPoly(m, np.round(sq(x, y, th, P / 2 + 0.6)).astype(np.int32), 1)
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(P * 0.6) | 1,) * 2))
        cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE); cv2.drawContours(m, cs, -1, 1, -1)
        m = cv2.dilate(m, np.ones((5, 5), np.uint8))
        m[nodata] = 0
        mask |= m
        info.append({'n_blocks': int(len(idx)), 'n_support': int(good.sum()), 'n_cells': len(cells), 'P': round(P, 2), 'theta': round(th, 2), 'Rx': round(Rx, 3), 'Ry': round(Ry, 3),
                     'side_cv': round(float(cv_), 3), 'cx': float(Bc[:, 0].mean()), 'cy': float(Bc[:, 1].mean())})
    return mask, info, B

def detect_multi(a):
    """原尺寸＋縮一半各偵測一次（大方格、邊緣被放大糊掉的那種在縮一半時才分得開），再用已確認的格距收小區"""
    H, W = a.shape[:2]
    m1, i1, _ = detect(a)
    h = cv2.resize(a, (W // 2, H // 2), interpolation=cv2.INTER_AREA)
    m2, i2, _ = detect(h)
    for d in i2:
        d['P'] = round(d['P'] * 2, 2); d['cx'] *= 2; d['cy'] *= 2; d['scale'] = 2
    m = m1 | cv2.resize(m2, (W, H), interpolation=cv2.INTER_NEAREST)
    known = [(d['P'], d['theta']) for d in i1 + i2]
    if known:
        m3, i3, _ = detect(a, known=known)
        new = m3 & ~m
        if new.any():
            for d in i3: d['pass'] = 2
            m |= m3; i1 += i3
        m4, i4, _ = detect(h, known=[(k / 2, t) for k, t in known])
        if m4.any():
            for d in i4: d['P'] = round(d['P'] * 2, 2); d['cx'] *= 2; d['cy'] *= 2; d['scale'] = 2; d['pass'] = 2
            m |= cv2.resize(m4, (W, H), interpolation=cv2.INTER_NEAREST); i2 += i4
    if known: m = grow(a, m, min(k for k, t in known))
    return m, i1 + i2

def grow(a, m, P, rounds=3):
    """已確認的遮蔽區往外長（邊緣被糊掉、形狀不方的遮蔽格）：邊長 P 的視窗內平坦像素 ≥ 70%、有 1–25% 的階梯邊（梯度 > 3）、
    視窗內亮度標準差 ≥ 3（格與格有色差；水面整片同色長不進去）；每輪長 0.5P、共 3 輪（最多離原範圍 1.5P）。
    長完只留和原範圍相連的塊。"""
    nod = a.astype(np.int32).sum(2) < 6
    Lm, G = grad(a)
    w = max(5, int(P)) | 1
    ff = cv2.blur((G < 1.2).astype(np.float32), (w, w)); sf = cv2.blur((G > 3).astype(np.float32), (w, w))
    mu = cv2.blur(Lm, (w, w)); sdv = np.sqrt(np.maximum(cv2.blur(Lm * Lm, (w, w)) - mu * mu, 0))
    cand = ((ff >= 0.7) & (sf >= 0.01) & (sf <= 0.25) & (sdv >= 3) & ~nod).astype(np.uint8)
    m0 = m.copy()
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(P / 2) * 2 + 1,) * 2)
    for _ in range(rounds):
        add = cv2.dilate(m, k) & cand & (1 - m)
        if not add.any(): break
        m = m | add
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(P / 2) | 1,) * 2))
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE); cv2.drawContours(m, cs, -1, 1, -1)
    m[nod] = 0
    n, lab = cv2.connectedComponents(m, connectivity=8)
    keep = np.unique(lab[(m0 > 0) & (m > 0)]); keep = keep[keep > 0]
    return np.isin(lab, keep).astype(np.uint8)
