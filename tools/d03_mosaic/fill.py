"""46.88：遮蔽區補圖（整片畫布，遊戲座標對齊）。
  1. 底色：Sentinel-2 衛星底圖（本體 assets/terrain/d03/sat.jpg、外圈 assets/terrain/outer/sb_*.ktx2；沒有遮蔽，能看出真實的跑道、草地、建物配置）
     在線性空間乘上「周圍正常航照 ÷ 衛星」的低頻比例場（σ 250 遊戲 m，正規化卷積從遮蔽區外圈延伸進來）→ 和周圍航照同色調。
  2. 細節：周圍正常航照的高頻（航照 ÷ 自己的 σ 32 遊戲 m 模糊）切成方塊，依底色最接近的來源塊（前 6 名隨機挑）
     重疊貼上（升餘弦權重），底色 × 細節。座標決定亂數，跨圖塊結果一致。
  3. 機場：遮蔽區內再畫 d03Airports.ts（Overture／OSM）的停機坪（水泥）、滑行道（柏油＋黃中線）、跑道（柏油＋白邊線、中線虛線、跑道頭斑馬線），
     加一點低頻雜訊避免整片死平。
  4. 合成：遮罩外擴後在邊上 6 像素漸變。"""
import os, math, json
import numpy as np, cv2
import common as C

def s2l(a): a = a / 255.0; return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4).astype(np.float32)
def l2s(l): return np.clip(np.where(l <= 0.0031308, l * 12.92, 1.055 * np.power(np.maximum(l, 0), 1 / 2.4) - 0.055) * 255 + 0.5, 0, 255).astype(np.uint8)

class Sat:
    """Sentinel-2 底色：遊戲座標 → sRGB"""
    def __init__(s):
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = None
        s.body = np.asarray(Image.open(os.path.join(C.SRC_ASSETS, 'assets/terrain/d03/sat.jpg')).convert('RGB')).astype(np.float32)
        s.sb = {}
    def outer(s, i, j):
        if (i, j) not in s.sb:
            p = os.path.join(C.SRC_ASSETS, f'assets/terrain/outer/sb_{i}_{j}.ktx2'); s.sb[(i, j)] = None
            if os.path.exists(p):
                cache = os.path.join(C.WORK, 'sat'); os.makedirs(cache, exist_ok=True)
                s.sb[(i, j)] = C.decode([p], 0, cache)[p].astype(np.float32)
        return s.sb[(i, j)]
    def sample(s, X, Z):
        o = np.full(X.shape + (3,), np.nan, np.float32); sid = np.full(X.shape, -1, np.int32)
        SH = s.body.shape[0]
        inb = (np.abs(X) < 64800) & (np.abs(Z) < 64800)
        if inb.any():
            sx = ((X[inb] + 64800) / 129600 * SH - 0.5).astype(np.float32); sz = ((Z[inb] + 64800) / 129600 * SH - 0.5).astype(np.float32)
            o[inb] = remap_pts(s.body, sx, sz); sid[inb] = 0
        I = np.floor((X + 194400) / 43200).astype(int); J = np.floor((Z + 194400) / 43200).astype(int)
        for i, j in set(zip(I[~inb].tolist(), J[~inb].tolist())):
            im = s.outer(i, j)
            if im is None: continue
            m = (~inb) & (I == i) & (J == j)
            u = ((X[m] - (-194400 + i * 43200)) / 43200 * 2047).astype(np.float32); v = ((Z[m] - (-194400 + j * 43200)) / 43200 * 2047).astype(np.float32)
            o[m] = remap_pts(im, u, v); sid[m] = 1 + j * 9 + i
        return o, sid

def remap_pts(im, x, y):
    """散點取樣（cv2.remap 的輸出邊長要 < 32767，排成 1024 寬）"""
    n = x.size; w = 1024; r = (n + w - 1) // w
    X = np.zeros(r * w, np.float32); Y = np.zeros(r * w, np.float32); X[:n] = x.ravel(); Y[:n] = y.ravel()
    return cv2.remap(im, X.reshape(r, w), Y.reshape(r, w), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).reshape(-1, 3)[:n]

def nblur(a, w, sig):
    """正規化卷積：只用 w 的地方，模糊後延伸到沒資料的地方"""
    k = int(sig * 3) * 2 + 1
    if a.ndim == 3: num = cv2.GaussianBlur(a * w[..., None], (k, k), sig)
    else: num = cv2.GaussianBlur(a * w, (k, k), sig)
    den = cv2.GaussianBlur(w.astype(np.float32), (k, k), sig)
    return num / np.maximum(den, 1e-6)[..., None] if a.ndim == 3 else num / np.maximum(den, 1e-6), den

def airport_layer(shape, x0, z0, s, alpha_mask, seed=7):
    """畫布上的機場鋪面（線性 RGB）＋覆蓋率"""
    t = open(os.path.join(C.WT, 'src/world/d03Airports.ts'), encoding='utf-8').read()
    rws = json.loads(t.split('export const D03_RUNWAYS: D03Runway[] = ')[1].split(';\n')[0])
    tws = json.loads(t.split('export const D03_TAXIWAYS: number[][] = ')[1].split(';\n')[0])
    aps = json.loads(t.split('export const D03_APRONS: number[][] = ')[1].split(';\n')[0])
    H, W = shape; SS = 4      # 超取樣（4×）畫完再縮，邊緣平順
    def px(p): return np.round(((np.array(p, np.float64).reshape(-1, 2) - [x0, z0]) / s) * SS).astype(np.int32)
    col = np.zeros((H * SS, W * SS, 3), np.uint8); cov = np.zeros((H * SS, W * SS), np.uint8); kind = np.zeros((H * SS, W * SS), np.uint8)
    X1, Z1 = x0 + W * s, z0 + H * s
    def inside(p):
        a = np.array(p).reshape(-1, 2); return not (a[:, 0].max() < x0 - 500 or a[:, 0].min() > X1 + 500 or a[:, 1].max() < z0 - 500 or a[:, 1].min() > Z1 + 500)
    CON, ASP, WHT, YEL = (156, 154, 148), (104, 104, 101), (215, 215, 210), (196, 168, 80)
    for p in aps:
        if inside(p): cv2.fillPoly(col, [px(p)], CON); cv2.fillPoly(cov, [px(p)], 255); cv2.fillPoly(kind, [px(p)], 1)
    tw = 23 * 2 / s * SS
    for p in tws:
        if inside(p): cv2.polylines(col, [px(p)], False, ASP, max(1, int(tw)), cv2.LINE_8); cv2.polylines(cov, [px(p)], False, 255, max(1, int(tw)), cv2.LINE_8); cv2.polylines(kind, [px(p)], False, 2, max(1, int(tw)), cv2.LINE_8)
    for p in tws:
        if inside(p): cv2.polylines(col, [px(p)], False, YEL, max(1, int(0.3 * 2 / s * SS * 1.0)), cv2.LINE_8)
    for r in rws:
        p = np.array(r['p']).reshape(-1, 2)
        if not inside(p): continue
        w = r['w'] / s * SS; P = px(p)
        cv2.polylines(col, [P], False, ASP, max(1, int(w)), cv2.LINE_8); cv2.polylines(cov, [P], False, 255, max(1, int(w)), cv2.LINE_8); cv2.polylines(kind, [P], False, 3, max(1, int(w)), cv2.LINE_8)
        # 跑道是一條直線（端點）：沿長軸畫標線
        a, b = p[0], p[-1]; d = b - a; L = np.hypot(*d); u = d / L; n = np.array([-u[1], u[0]])
        hw = r['w'] / 2
        def seg(p0, p1, width, c):
            q = px(np.array([p0, p1])); cv2.line(col, tuple(q[0]), tuple(q[1]), c, max(1, int(width / s * SS)), cv2.LINE_8)
        for sgn in (-1, 1): seg(a + n * sgn * (hw - 3), b + n * sgn * (hw - 3), 1.8, WHT)          # 邊線（真實 0.9 m）
        k = 120.0
        while k < L - 120:                                                                       # 中線虛線（真實 30 m 一段、間隔 20 m）
            seg(a + u * k, a + u * min(k + 60, L - 120), 1.8, WHT); k += 100
        for e0, dirv in ((a, u), (b, -u)):                                                       # 跑道頭斑馬線
            for q in np.linspace(-hw + 10, hw - 10, 12):
                if abs(q) < 8: continue
                seg(e0 + dirv * 12 + n * q, e0 + dirv * 72 + n * q, 3.6, WHT)
            seg(e0 + dirv * 400 + n * (hw * 0.35), e0 + dirv * 490 + n * (hw * 0.35), 12, WHT)   # 定距標誌
            seg(e0 + dirv * 400 - n * (hw * 0.35), e0 + dirv * 490 - n * (hw * 0.35), 12, WHT)
    kind = cv2.resize(kind, (W, H), interpolation=cv2.INTER_NEAREST)
    col = cv2.resize(col, (W, H), interpolation=cv2.INTER_AREA); cov = cv2.resize(cov, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    lin = s2l(col.astype(np.float32))
    rng = np.random.default_rng(seed)
    nz = cv2.GaussianBlur(rng.standard_normal((H, W)).astype(np.float32), (0, 0), max(1.0, 6 / s)) * 0.6 + cv2.GaussianBlur(rng.standard_normal((H, W)).astype(np.float32), (0, 0), 1.0) * 0.25
    nz = nz / max(nz.std(), 1e-6) * 0.06
    return lin * (1 + nz[..., None]), cov * alpha_mask, kind, s2l(np.array([CON, ASP], np.float32))

def fill(img, M, valid, x0, z0, s, sat, airport=False, seed=1):
    """img：HxWx3 uint8 畫布；M：要補的遮罩（bool）；valid：有航照資料；(x0, z0)：左上角像素的左上角遊戲座標；s：遊戲 m／像素。
    回傳（補好的 uint8, 混合權重 float）"""
    H, W = M.shape
    lin = s2l(img.astype(np.float32))
    ring = valid & ~M
    # 1. 衛星底色＋低頻比例場（在 ~16 遊戲 m 的粗格上算）
    k = max(1, int(round(16 / s))); h2, w2 = (H + k - 1) // k, (W + k - 1) // k
    gx = x0 + (np.arange(w2) + 0.5) * k * s; gz = z0 + (np.arange(h2) + 0.5) * k * s
    GX, GZ = np.meshgrid(gx, gz)
    S, sid = sat.sample(GX, GZ); okS = np.isfinite(S).all(-1)
    Sl = s2l(np.nan_to_num(S))
    lin_s = cv2.resize(lin, (w2, h2), interpolation=cv2.INTER_AREA)
    ring_s = cv2.resize(ring.astype(np.float32), (w2, h2), interpolation=cv2.INTER_AREA) > 0.99
    w = (ring_s & okS).astype(np.float32)
    sig = 250 / (k * s)
    def rfield(wk):
        """比例場：σ 250 m；離周圍太遠（3σ 內沒有正常航照）的地方改用 σ 1 km、再不行用整體中位數"""
        n1, d1 = nblur(lin_s, wk, sig); s1, _ = nblur(Sl, wk, sig)
        n2, d2 = nblur(lin_s, wk, sig * 4); s2, _ = nblur(Sl, wk, sig * 4)
        r1 = n1 / np.maximum(s1, 1e-4); r2 = n2 / np.maximum(s2, 1e-4)
        g = np.median((lin_s[wk > 0] / np.maximum(Sl[wk > 0], 1e-4)), 0) if (wk > 0).sum() > 10 else np.ones(3, np.float32)
        t1 = np.clip(d1 / 0.05, 0, 1)[..., None]; t2 = np.clip(d2 / 0.02, 0, 1)[..., None]
        return np.clip(r1 * t1 + (r2 * t2 + g * (1 - t2)) * (1 - t1), 0.3, 3.0).astype(np.float32), n1
    ratio, num = rfield(w)
    # 衛星底圖分好幾塊（拍攝日期不同，塊邊有色差）：每塊各自對周圍航照算比例場，塊邊才不會在補圖裡留下直線
    ids = [v for v in np.unique(sid) if v >= 0]
    if len(ids) > 1:
        r2 = ratio.copy()
        for v in ids:
            wk = w * (sid == v)
            if wk.sum() < 20: continue
            rk, _ = rfield(wk)
            r2[sid == v] = rk[sid == v]
        ratio = r2
    if not okS.any() or w.sum() < 10:
        base_s, _ = nblur(lin_s, w, sig)       # 沒有衛星：只用周圍顏色
    else:
        base_s = np.where(okS[..., None], Sl * ratio, num)
    base = cv2.resize(base_s, (W, H), interpolation=cv2.INTER_CUBIC)
    base = np.maximum(base, 1e-4)
    # 2. 細節：周圍航照的高頻
    sd = 32 / s
    low = cv2.GaussianBlur(lin, (0, 0), sd)
    det = lin / np.maximum(low, 1e-3)
    T = int(max(32, round(192 / s))); T -= T % 2; ov = T // 4; step = T - ov
    # 來源候選：整塊都是正常航照
    rI = cv2.integral(ring.astype(np.uint8))
    def fullok(y, x): return rI[y + T, x + T] - rI[y, x + T] - rI[y + T, x] + rI[y, x] == T * T
    cs = max(8, T // 4)
    cand = [(y, x) for y in range(0, H - T, cs) for x in range(0, W - T, cs) if fullok(y, x)]
    out = lin.copy()
    if cand:
        cand = np.array(cand)
        lowI = [cv2.integral(low[..., c]) for c in range(3)]
        def boxmean(I_, y, x): return (I_[y + T, x + T] - I_[y, x + T] - I_[y + T, x] + I_[y, x]) / (T * T)
        cf = np.stack([boxmean(lowI[c], cand[:, 0], cand[:, 1]) for c in range(3)], 1)
        cfl = np.log(np.maximum(cf, 1e-4))
        Dsum = np.zeros((H, W, 3), np.float32); Wsum = np.zeros((H, W), np.float32)
        win1 = np.sin(np.linspace(0, np.pi, T + 2)[1:-1]) ** 2 + 1e-3
        win = np.outer(win1, win1).astype(np.float32)
        Mi = cv2.integral(M.astype(np.uint8))
        bI = [cv2.integral(base[..., c]) for c in range(3)]
        for y in range(-ov, H, step):
            for x in range(-ov, W, step):
                ya, xa = max(0, y), max(0, x); yb, xb = min(H, y + T), min(W, x + T)
                if yb <= ya or xb <= xa: continue
                if Mi[yb, xb] - Mi[ya, xb] - Mi[yb, xa] + Mi[ya, xa] == 0: continue
                n_ = (yb - ya) * (xb - xa)
                tc = np.array([(bI[c][yb, xb] - bI[c][ya, xb] - bI[c][yb, xa] + bI[c][ya, xa]) / n_ for c in range(3)])
                d = np.abs(cfl - np.log(np.maximum(tc, 1e-4))).sum(1)
                gxw = int(math.floor((x0 + x * s) / 64)); gzw = int(math.floor((z0 + y * s) / 64))
                rng = np.random.default_rng(((gxw * 73856093) ^ (gzw * 19349663) ^ seed) & 0x7fffffffffffffff)
                top = np.argsort(d)[:6]; pick = cand[top[rng.integers(len(top))]]
                sy, sx = pick[0] + (ya - y), pick[1] + (xa - x)
                ww = win[ya - y:yb - y, xa - x:xb - x]
                Dsum[ya:yb, xa:xb] += det[sy:sy + (yb - ya), sx:sx + (xb - xa)] * ww[..., None]; Wsum[ya:yb, xa:xb] += ww
        D = np.where(Wsum[..., None] > 0, Dsum / np.maximum(Wsum, 1e-6)[..., None], 1.0)
        # 細節的強度跟著周圍：高頻幅度太大時（市區）壓一點，讓底色主導
        out = base * np.clip(D, 0.2, 3.0)
    else:
        D = np.ones_like(base); out = base
    dbg = os.environ.get('AZR_FILL_DEBUG')
    if dbg:
        sc = 900 / max(H, W); sz = (int(W * sc), int(H * sc))
        cv2.imwrite(dbg + '_base.jpg', cv2.resize(l2s(base), sz, interpolation=cv2.INTER_AREA)[:, :, ::-1])
        cv2.imwrite(dbg + '_D.jpg', cv2.resize(np.clip(D * 128, 0, 255).astype(np.uint8), sz, interpolation=cv2.INTER_AREA)[:, :, ::-1])
        cv2.imwrite(dbg + '_ratio.jpg', cv2.resize(np.clip(ratio * 100, 0, 255).astype(np.uint8), sz, interpolation=cv2.INTER_AREA)[:, :, ::-1])
    # 3. 機場鋪面
    a = np.clip(cv2.distanceTransform(M.astype(np.uint8), cv2.DIST_L2, 3) / 6.0, 0, 1).astype(np.float32)
    if airport:
        al, cov, kind, ref = airport_layer((H, W), x0, z0, s, np.ones((H, W), np.float32), seed)
        # 鋪面顏色取衛星底色（已對齊周圍航照）在各類鋪面內的中位數：新竹基地是淺色水泥、松山是深色柏油，照實際；標線維持固定白／黃
        for kv, rc in ((1, ref[0]), (2, ref[1]), (3, ref[1])):
            sel = (kind == kv) & M
            if sel.sum() < 50: continue
            med = np.median(base[sel], 0)
            pave = (kind == kv)
            # 和固定鋪面色接近的像素（不是標線）換成實際色調
            lum = (al / np.maximum(rc, 1e-4)).mean(-1, keepdims=True)
            ism = pave & (np.abs(al - rc * lum).max(-1) < 0.02)
            al[ism] = (med[None, :] * lum[ism])
        al = al * np.clip(D, 0.2, 3.0) ** 0.35      # 鋪面帶一點周圍航照的細紋，不會死平
        out = out * (1 - cov[..., None]) + al * cov[..., None]
    res = lin * (1 - a[..., None]) + out * a[..., None]
    o8 = l2s(res); o8[~valid] = img[~valid]
    return o8, a
