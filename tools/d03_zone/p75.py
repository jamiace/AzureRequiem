#!/usr/bin/env python3
"""⑦乙案：舊的 75 塊 z18（0.5 m，p_<i>_<j>）全部從國土測繪中心原始圖磚重做（塊內不經過任何壓縮過的 KTX2，沒有世代損失）。
  每個像素的內容：
    0.5 m 範圍（PHOTO05_RUNS 100 m 格）內 → z18 原圖（去浮水印、降飽和、低頻色彩對齊底下的航照），範圍邊往內 40 m 漸變到外面的內容（同 46.57）；
    範圍外 → z17 原圖（去浮水印、降飽和、低頻色彩對齊）照分區 A 夾到該處的解析度：
      著色器 d3Photo17 的同一套規則（2 km 分區格代碼 1→1.1 m、2→2.2 m、3→4 m 以上；較細的一側在 400 m 內逐漸夾到鄰格等級；z17 塊的資料等級當下限），
      做成 2／4／8 m 的金字塔（和 z17 塊的像素格對齊），每個像素依它的等級（可為小數）三線性取樣 → 塊外的解析度和沒有這塊時畫面上看到的一樣。
  遮蔽（46.88 補圖）：補好的區域一律用補好的版本（p 塊自己的補圖優先；z17 內容裡 q／r／f 的補圖區域用補好的 PNG）。
  檢查：每個完整落在塊內的 100 m 格量「比規定細的細節」與「規定該有的細節」（和原圖比的能量比），寫進報告。
輸入：<NLSC 資料夾>（p75_fetch.py 下載的 17／18 層圖磚，用完整個刪掉）、zone_grid.json、鏡像的 photo_tiers（色彩參考＝已含 46.88 補圖）。
用法：ENC=<有 ktx2-encoder、sharp 的資料夾> AZR_MOSAIC=<46.88 補圖工作資料夾 mosaic_work> python -I p75.py <NLSC 資料夾> <zone_grid.json> <鏡像 photo_tiers> <工作資料夾> [塊名…]
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版）。"""
import site, sys, os
sys.path.append(site.getusersitepackages())
import json, math, re, subprocess, shutil, glob
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates as mc, gaussian_filter, distance_transform_edt, binary_dilation
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
from zone_photos import Dec, srgb2lin, lin2srgb, enc
from p75_tiles import p75, cells05
Image.MAX_IMAGE_PIXELS = None
DEWM = os.path.join(SRC, 'tools/d03_detail/nlsc_dewm.py'); TPL = os.environ.get('AZR_NLSC_TPL', r'D:\Azure_Unreal\_work\from_repo\tools\d03_zone\nlsc_tpl18.npy')      # 47.01：資料檔不放 repo
LAT0, LON0 = 25.178, 121.410; KX = 111320 * math.cos(math.radians(LAT0)) * 2; KZ = 222640
T, G, IN18, M = 2048, 16, 2016, 200
QC, FC = 4032, 16128
nm = lambda p, i, j: f'{p}_{i}_{j}'.replace('-', 'm')
GEOM = {'q': (2048, 2.0, QC, 32), 'r': (1024, 4.0, QC, 32), 'f': (2048, 8.0, FC, 128), 'p': (2048, 1.0, IN18, 16)}
def lw(): return np.array([0.2126, 0.7152, 0.0722], np.float32)
def grade0(o):
    """z17／z18 共用的降飽和（tools/d03_tiers/z18.py 同一套）：sRGB 0–255 → 線性"""
    lin = srgb2lin(o); lu = lin @ lw(); k = 0.3 + 0.6 * np.clip((0.06 - lu) / 0.05, 0, 1)
    return lin + (lu[..., None] - lin) * k[..., None]
def g2px(x, z, Z):
    lon = LON0 + x / KX; lat = LAT0 - z / KZ; NN = 256 * 2 ** Z
    return (lon + 180) / 360 * NN, (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * NN
def sstep(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def chunk(D, Z, x0, z0, x1, z1, tmp, tag):
    """遊戲範圍的 z<Z> 拼圖（去浮水印）＋左上角的全域像素座標、缺幾張"""
    X0, Y0 = g2px(x0, z0, Z); X1, Y1 = g2px(x1, z1, Z)
    c0, r0, c1, r1 = int(X0 // 256), int(Y0 // 256), int(X1 // 256), int(Y1 // 256)
    im = np.zeros(((r1 - r0 + 1) * 256, (c1 - c0 + 1) * 256, 3), np.uint8); miss = 0
    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            p = os.path.join(D, str(Z), f'{r}_{c}.jpg')
            try: im[(r - r0) * 256:(r - r0 + 1) * 256, (c - c0) * 256:(c - c0 + 1) * 256] = np.asarray(Image.open(p).convert('RGB'))
            except Exception: miss += 1
    a = os.path.join(tmp, f'{tag}_in.png'); b = os.path.join(tmp, f'{tag}_out.png')
    Image.fromarray(im).save(a, compress_level=1)
    env = dict(os.environ, DEWM_P='310.25,224.5' if Z == 18 else '155.125,112.25', PYTHONUTF8='1')
    r = subprocess.run([sys.executable, '-I', DEWM, a, b, TPL, '1' if Z == 18 else '0.5', 'clean'], env=env, capture_output=True, text=True)
    if r.returncode == 0: im = np.asarray(Image.open(b).convert('RGB'))
    for f in (a, b):
        if os.path.exists(f): os.remove(f)
    return im, c0 * 256, r0 * 256, miss, r.returncode

def sampler(im, px0, py0, Z):
    H, W = im.shape[:2]; f = im.astype(np.float32)
    def s(X, Zz):
        PX, PY = g2px(X, Zz, Z); u = PX - px0 - 0.5; v = PY - py0 - 0.5
        o = np.stack([mc(f[..., c], [v, u], order=1, mode='nearest') for c in range(3)], -1)
        ok = (u >= 0) & (v >= 0) & (u <= W - 1) & (v <= H - 1) & (o.sum(-1) > 6)
        return o, ok
    return s

class Ref:
    """色彩參考（約 8 m 一像素）：鏡像 photo_tiers 的 q 第 2 層／r 第 1 層／f 第 0 層（已含 46.88 補圖）"""
    def __init__(s, tiers, dec):
        L = json.load(open(os.path.join(tiers, 'list.json'), encoding='utf-8'))
        ij = lambda n: tuple(int(v) for v in n[2:].replace('m', '-').split('_'))
        s.q = {ij(n) for n in L['q']}; s.r = {ij(n) for n in L['r']}; s.f = {ij(n) for n in L['f']}; s.d = tiers; s.dec = dec
    def t0(s, i, j): return 0 if (i, j) in s.q else 1 if (i, j) in s.r else 2
    def sample(s, X, Z):
        out = np.zeros(X.shape + (3,), np.float32); ok = np.zeros(X.shape, bool)
        I = np.floor(X / QC).astype(int); J = np.floor(Z / QC).astype(int)
        for i, j in set(zip(I.ravel().tolist(), J.ravel().tolist())):
            m = (I == i) & (J == j)
            if (i, j) in s.q: p, lv, o, px = nm('q', i, j), 2, (i * QC - 32, j * QC - 32), 8.0
            elif (i, j) in s.r: p, lv, o, px = nm('r', i, j), 1, (i * QC - 32, j * QC - 32), 8.0
            else:
                fi, fj = math.floor(i * QC / FC), math.floor(j * QC / FC)
                if (fi, fj) not in s.f: continue
                p, lv, o, px = nm('f', fi, fj), 0, (fi * FC - 128, fj * FC - 128), 8.0
            im = s.dec.get(os.path.join(s.d, p + '.ktx2'), lv, 'ref').astype(np.float32)
            u = (X[m] - o[0]) / px - 0.5; v = (Z[m] - o[1]) / px - 0.5
            c = np.stack([mc(im[..., k], [v, u], order=1, mode='nearest') for k in range(3)], -1)
            out[m] = c; ok[m] = c.sum(-1) > 6
        return out, ok

class Mosaic:
    """46.88 補圖：遮罩（1024²，掃描層）＋補好的 PNG（全解析度）。sample → (sRGB, 權重)"""
    def __init__(s, wk):
        s.e = []
        if not wk: return
        for mp in glob.glob(os.path.join(wk, 'masks', '**', '*.png'), recursive=True):
            rel = os.path.relpath(mp, os.path.join(wk, 'masks')).replace(os.sep, '/')
            m = re.match(r'^([qrfp])_(m?\d+)_(m?\d+)\.png$', os.path.basename(rel))
            pp = os.path.join(wk, 'patched_png', rel)
            if m and os.path.exists(pp): s.e.append((m.group(1), int(m.group(2).replace('m', '-')), int(m.group(3).replace('m', '-')), mp, pp, rel))
        s.mem = {}
    def load(s, k, mp, pp):
        if k not in s.mem:
            mk = np.asarray(Image.open(mp).convert('L')) > 127
            mk = binary_dilation(mk, iterations=2).astype(np.float32)
            mk = np.clip(gaussian_filter(mk, 1.5) * 2, 0, 1)      # 外擴 2 像素、邊上漸變
            s.mem[k] = (mk, np.asarray(Image.open(pp).convert('RGB')).astype(np.float32))
        return s.mem[k]
    def sample(s, X, Z, layers):
        out = np.zeros(X.shape + (3,), np.float32); w = np.zeros(X.shape, np.float32); used = []
        x0, x1, z0, z1 = X.min(), X.max(), Z.min(), Z.max()
        for lay in layers:
            for (l, i, j, mp, pp, rel) in s.e:
                if l != lay: continue
                full, px, cell, g = GEOM[l]; ox, oz = i * cell - g, j * cell - g; span = full * px
                if ox > x1 or oz > z1 or ox + span < x0 or oz + span < z0: continue
                mk, im = s.load(rel, mp, pp); ms = span / mk.shape[0]
                um = (X - ox) / ms - 0.5; vm = (Z - oz) / ms - 0.5
                a = mc(mk, [vm, um], order=1, mode='constant', cval=0)
                if not (a > 0).any(): continue
                u = (X - ox) / px - 0.5; v = (Z - oz) / px - 0.5
                c = np.stack([mc(im[..., k], [v, u], order=1, mode='nearest') for k in range(3)], -1)
                out = out * (1 - a[..., None]) + c * a[..., None]; w = np.maximum(w, a); used.append(rel)
        return out, w, used

def zone_level(Zg, ref, X, Z):
    """著色器 d3Photo17 的最細 mip（0＝2 m、1＝4 m、2＝8 m；可為小數），含 400 m 等級漸變與 z17 塊資料等級下限"""
    code = np.array(Zg['code']); nr, nc = code.shape
    ZX0 = (Zg['lon0'] - 121.41) * KX; ZZ0 = (25.178 - Zg['lat0']) * KZ; ZW = Zg['dlon'] * KX; ZH = Zg['dlat'] * KZ
    tier = np.where(code == 2, 1, np.where(code == 3, 2, 0))
    def tr(c, r):
        ok = (c >= 0) & (r >= 0) & (c < nc) & (r < nr)
        return np.where(ok, tier[np.clip(r, 0, nr - 1), np.clip(c, 0, nc - 1)], 0)
    zqx = (X - ZX0) / ZW; zqz = (Z - ZZ0) / ZH; zc = np.floor(zqx).astype(int); zr = np.floor(zqz).astype(int)
    z0 = tr(zc, zr).astype(np.float32); zl = z0.copy()
    rx = (zqx - zc) * ZW; rz = (zqz - zr) * ZH
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            if di == 0 and dj == 0: continue
            tn = tr(zc + di, zr + dj).astype(np.float32)
            ex = rx if di < 0 else (ZW - rx if di > 0 else 0.0); ez = rz if dj < 0 else (ZH - rz if dj > 0 else 0.0)
            v = tn + (z0 - tn) * sstep(0.0, 400.0, np.maximum(ex, ez))
            zl = np.where(tn > z0, np.maximum(zl, v), zl)
    I = np.floor(X / QC).astype(int); J = np.floor(Z / QC).astype(int); t0 = np.zeros(X.shape, np.float32)
    for i, j in set(zip(I.ravel().tolist(), J.ravel().tolist())): t0[(I == i) & (J == j)] = ref.t0(i, j)
    return np.maximum(t0, zl)

class Pyr:
    """2／4／8／16 m 金字塔（格線對齊 z17 塊的像素：邊界在 2^(L+1) 的倍數），線性空間、含有效權重"""
    def __init__(s, x0, z0, n0, lin0, ok0):
        s.x0, s.z0 = x0, z0; s.L = [(lin0 * ok0[..., None], ok0.astype(np.float32))]
        for _ in range(3):
            a, w = s.L[-1]; h = a.shape[0] // 2 * 2; k = a.shape[1] // 2 * 2; a = a[:h, :k]; w = w[:h, :k]
            s.L.append((a.reshape(h // 2, 2, k // 2, 2, 3).sum((1, 3)), w.reshape(h // 2, 2, k // 2, 2).sum((1, 3))))
    def at(s, X, Z, L):
        a, w = s.L[L]; px = 2.0 * 2 ** L; u = (X - s.x0) / px - 0.5; v = (Z - s.z0) / px - 0.5
        ws = mc(w, [v, u], order=1, mode='nearest')
        c = np.stack([mc(a[..., k], [v, u], order=1, mode='nearest') for k in range(3)], -1)
        return c / np.maximum(ws, 1e-6)[..., None], ws / (4 ** L)
    def tri(s, X, Z, lm):
        out = np.zeros(X.shape + (3,), np.float32); ok = np.zeros(X.shape, np.float32)
        l0 = np.clip(np.floor(lm), 0, 3).astype(int); fr = np.clip(lm - l0, 0, 1)
        for L in range(4):
            m = l0 == L
            if not m.any(): continue
            ca, wa = s.at(X[m], Z[m], L)
            if L < 3:
                cb, wb = s.at(X[m], Z[m], L + 1); f = fr[m][..., None]
                out[m] = ca * (1 - f) + cb * f; ok[m] = wa * (1 - f[..., 0]) + wb * f[..., 0]
            else: out[m] = ca; ok[m] = wa
        return out, ok

def corr_field(lin, ok, ref_lin, ref_ok, n, sh):
    both = ok & ref_ok
    def bl(a, w): return np.stack([gaussian_filter(a[..., c] * w, 150 / n) for c in range(3)], -1) / np.maximum(gaussian_filter(w.astype(np.float32), 150 / n), 1e-4)[..., None]
    if both.mean() < 0.05: return np.ones(sh + (3,), np.float32), float(both.mean())
    return np.clip(bl(ref_lin, both) / np.maximum(bl(lin, both), 1e-4), 0.5, 2.6).astype(np.float32), float(both.mean())

def ref_level(lin, L):
    """獨立的參考：1 m 影像在第 L 層（2^(L+1) m，格線對齊塊的左上角＝16 m 的倍數）上框平均，再雙線性放大回 1 m（＝畫面在那一級會看到的）"""
    s = 2 ** (L + 1); h, w = lin.shape[0] // s * s, lin.shape[1] // s * s
    d = lin[:h, :w].reshape(h // s, s, w // s, s, 3).mean((1, 3))
    yy, xx = np.meshgrid((np.arange(lin.shape[0]) + 0.5) / s - 0.5, (np.arange(lin.shape[1]) + 0.5) / s - 0.5, indexing='ij')
    return np.stack([mc(d[..., k], [yy, xx], order=1, mode='nearest') for k in range(3)], -1)

def work(args):
    i, j, D, Zg, tiers, wk = args
    dec = Dec(wk); ref = Ref(tiers, dec); mos = Mosaic(os.environ.get('AZR_MOSAIC', ''))
    tmp = os.path.join(wk, 'tmp', nm('p', i, j)); os.makedirs(tmp, exist_ok=True)
    out = os.path.join(wk, 'png', nm('p', i, j) + '.png'); rj = os.path.join(wk, 'rep', nm('p', i, j) + '.json')
    if os.path.exists(out) and os.path.exists(rj): return json.load(open(rj, encoding='utf-8'))
    ox, oz = i * IN18 - G, j * IN18 - G
    im18, a18, b18, miss18, rc18 = chunk(D, 18, ox - M, oz - M, ox + T + M, oz + T + M, tmp, '18')
    im17, a17, b17, miss17, rc17 = chunk(D, 17, ox - M, oz - M, ox + T + M, oz + T + M, tmp, '17')
    s18 = sampler(im18, a18, b18, 18); s17 = sampler(im17, a17, b17, 17)
    # 低頻色彩校正（8 m 一格，含外圍 200 m）
    n = 8; gx = ox - M + (np.arange((T + 2 * M) // n) + 0.5) * n; gz = oz - M + (np.arange((T + 2 * M) // n) + 0.5) * n
    GX, GZ = np.meshgrid(gx, gz); sh = GX.shape
    rf, rok = ref.sample(GX, GZ); rl = np.where(rok[..., None], srgb2lin(rf), 0)
    c18s, o18s = s18(GX, GZ); c17s, o17s = s17(GX, GZ)
    corr18, cov18 = corr_field(grade0(c18s), o18s, rl, rok, n, sh)
    corr17, cov17 = corr_field(grade0(c17s), o17s, rl, rok, n, sh)
    def cf(corr, X, Zz):
        cu = (X - (ox - M)) / n - 0.5; cv = (Zz - (oz - M)) / n - 0.5
        return np.stack([mc(corr[..., c], [cv, cu], order=1, mode='nearest') for c in range(3)], -1)
    # z17 金字塔第 0 層（2 m，格線在 16 m 的倍數上對齊，外加 64 m）
    P0 = 64; x0 = math.floor((ox - P0) / 16) * 16; z0 = math.floor((oz - P0) / 16) * 16
    n0 = int(math.ceil((ox + T + P0 - x0) / 16)) * 8
    X2, Z2 = np.meshgrid(x0 + (np.arange(n0) + 0.5) * 2, z0 + (np.arange(n0) + 0.5) * 2)
    c, ok17 = s17(X2, Z2); l17 = grade0(c) * cf(corr17, X2, Z2)
    # 遮蔽：z17 內容裡 q／r／f 補過的區域換成補好的版本
    mc_, mw, used17 = mos.sample(X2, Z2, ['f', 'r', 'q'])
    l17 = l17 * (1 - mw[..., None]) + srgb2lin(mc_) * mw[..., None]; ok17 = ok17 | (mw > 0.5)
    pyr = Pyr(x0, z0, n0, l17, ok17)
    # 全解析度
    xs = ox + np.arange(T) + 0.5; zs = oz + np.arange(T) + 0.5
    FX, FZ = np.meshgrid(xs, zs)
    lm = zone_level(Zg, ref, FX, FZ)
    fill, fok = pyr.tri(FX, FZ, lm); fok = fok > 0.5
    c, ok18 = s18(FX, FZ); l18 = grade0(c) * cf(corr18, FX, FZ)
    # 0.5 m 範圍（100 m 格），往內 40 m 漸變；多算 64 m 外圍，塊邊的距離才對
    C5 = cells05(); PP = 64
    ex = ox - PP + np.arange(T + 2 * PP) + 0.5; ez = oz - PP + np.arange(T + 2 * PP) + 0.5
    cc = np.floor((ex + 194400) / 100).astype(int); rr = np.floor((ez + 194400) / 100).astype(int)
    CG = np.zeros((rr.max() - rr.min() + 1, cc.max() - cc.min() + 1), bool)
    for r_, c_ in C5:
        if rr.min() <= r_ <= rr.max() and cc.min() <= c_ <= cc.max(): CG[r_ - rr.min(), c_ - cc.min()] = True
    mk = CG[np.ix_(rr - rr.min(), cc - cc.min())]
    w = (np.clip((distance_transform_edt(mk)[PP:-PP, PP:-PP] - 0.5) / 40.0, 0, 1) * ok18).astype(np.float32)
    o = l18 * w[..., None] + fill * (1 - w[..., None])
    o8 = lin2srgb(o).astype(np.float32); blank = (w <= 0) & ~fok
    # 遮蔽：這塊自己（p）的補圖區域用補好的版本（最優先）
    pc, pw, usedp = mos.sample(FX, FZ, ['p'])
    o8 = o8 * (1 - pw[..., None]) + pc * pw[..., None]; blank &= pw < 0.5
    o8 = np.clip(o8 + 0.5, 0, 255).astype(np.uint8); o8[blank] = 0
    os.makedirs(os.path.dirname(out), exist_ok=True); Image.fromarray(o8).save(out, compress_level=1)
    # 檢查：每個完整落在塊內的 100 m 格
    ol = srgb2lin(o8.astype(np.float32)); s18l = l18
    raw17, okr = s17(FX, FZ); r17 = grade0(raw17) * cf(corr17, FX, FZ)
    # 每格的實際解析度：輸出和「z18 原圖」「z17 原圖在第 0～3 層」各差多少，最接近的那個＝這格看起來的解析度（-1＝0.5 m、0＝1.1 m、1＝2.2 m、2＝4 m、3＝8 m）
    R = {-1: s18l}
    for L in range(4): R[L] = ref_level(r17, L)
    cells = []
    for r_ in range(math.ceil((oz + G + 194400) / 100), math.floor((oz + G + IN18 + 194400) / 100)):
        for c_ in range(math.ceil((ox + G + 194400) / 100), math.floor((ox + G + IN18 + 194400) / 100)):
            ys = slice(int(-194400 + r_ * 100 - oz), int(-194400 + r_ * 100 - oz) + 100); xs_ = slice(int(-194400 + c_ * 100 - ox), int(-194400 + c_ * 100 - ox) + 100)
            wc = w[ys, xs_]; lmc = lm[ys, xs_]; pwc = pw[ys, xs_]; bk = blank[ys, xs_]
            kind = 'in' if (r_, c_) in C5 else 'out'
            d = {L: float(np.sqrt(((ol[ys, xs_] - R[L][ys, xs_]) ** 2).mean())) for L in R}
            ok18c = ok18[ys, xs_].mean() > 0.99
            cand = [L for L in R if L >= 0 or ok18c]
            best = min(cand, key=lambda L: d[L])
            texture = float(np.sqrt(((r17[ys, xs_] - R[3][ys, xs_]) ** 2).mean()))      # 這格有多少細節（太平的格子判不出解析度）
            cells.append(dict(cell=[r_, c_], kind=kind, w=[round(float(wc.min()), 2), round(float(wc.max()), 2)], lm=[round(float(lmc.min()), 2), round(float(lmc.max()), 2)],
                              patched=round(float((pwc > 0.5).mean()), 3), blank=round(float(bk.mean()), 3), level=best, d={str(k): round(v, 5) for k, v in d.items()}, texture=round(texture, 5)))
    rep = dict(tile=nm('p', i, j), miss18=miss18, miss17=miss17, dewm18=rc18, dewm17=rc17, cov18=round(cov18, 3), cov17=round(cov17, 3),
               px05=int((w > 0.5).sum()), patched_px=int((pw > 0.5).sum()), mosaic_used=sorted(set(used17 + usedp)), blank=round(float(blank.mean()), 4), cells=cells)
    os.makedirs(os.path.dirname(rj), exist_ok=True); json.dump(rep, open(rj, 'w', encoding='utf-8'), ensure_ascii=False)
    shutil.rmtree(tmp, ignore_errors=True)
    return rep

def main():
    D, zg, tiers, wk = sys.argv[1:5]; only = sys.argv[5:]
    Zg = json.load(open(zg, encoding='utf-8'))
    tiles = [t for t in p75() if not only or nm('p', *t) in only]
    print('塊', len(tiles), flush=True)
    jobs = [(i, j, D, Zg, tiers, wk) for i, j in tiles]
    from multiprocessing import Pool
    reps = []
    with Pool(int(os.environ.get('NP', '6'))) as P:
        for r in P.imap_unordered(work, jobs):
            reps.append(r); print(r['tile'], 'miss', r['miss18'], r['miss17'], 'dewm', r['dewm18'], r['dewm17'], 'px05', r['px05'], 'patched', r['patched_px'], 'blank', r['blank'], flush=True)
    json.dump(sorted(reps, key=lambda r: r['tile']), open(os.path.join(wk, 'p75_report.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    if os.environ.get('ENC'):
        kd = os.path.join(wk, 'ktx'); os.makedirs(kd, exist_ok=True)
        enc([(os.path.join(wk, 'png', r['tile'] + '.png'), os.path.join(kd, r['tile'] + '.ktx2'), 180) for r in reps], wk)
if __name__ == '__main__':
    main()
