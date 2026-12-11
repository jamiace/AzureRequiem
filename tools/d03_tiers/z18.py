#!/usr/bin/env python3
"""46.57：0.5 m（z18）九處的圖磚。每塊 2,016 遊戲 m（2048²，四邊各 16 像素重疊，遊戲 1 m＝真實 0.5 m 一像素）。
  1. 拼出這塊（外加 200 m）的國土測繪中心 z18 圖磚（fetch_z18.py 下載的），去浮水印（tools/d03_detail/nlsc_dewm.py，同新竹的參數）。
  2. 色彩：和 z17 同一套降飽和，再用低頻校正場（σ 150 m，線性空間相除）對齊底下的 z17（畫面上同樣乘 Q_GAIN），塊邊、等級交界不會有色差。
  3. 分區規劃代碼 0（plan_grid 100 m 格）以內用 z18；以外換成底下那一級的內容（z17 mip 0／1／2 放大），交界往內 40 m 漸變。
     → 0.5 m 只出現在九處，塊邊與九處邊界都不會有硬邊。
  輸出：本體 → <src>/assets/terrain/photo/p_<i>_<j>.ktx2；外圈 → assets_local/photo_tiers/p_<i>_<j>.ktx2（list.json 的 p）；
       src/world/d03PhotoMeta.ts、src/render/d03PhotoUrls.ts；<工作資料夾>/z18_masks.json（每塊 0.5 m 的 100 m 格，給檢查用）。
用法：ENC=<ktx2-encoder 資料夾> python z18.py <工作資料夾>
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版），使用者 2026-12-09 授權用於遊戲。"""
import os, sys, json, math, subprocess, shutil
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates as mc, gaussian_filter, distance_transform_edt
import plan
Image.MAX_IMAGE_PIXELS = None
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
GEO = os.environ.get('Z18_GEO', 'D:/Azure_Requiem/_geo/z18'); TD = os.path.join(GEO, 't')
OUT_T = os.environ.get('TIERS_OUT', 'D:/Azure_Requiem/assets_local/photo_tiers')
Q_ORIG = ['D:/Azure_Requiem/source/assets/terrain/photo17', 'D:/Azure_Requiem/assets_local/photo17o']
TPL = 'D:/Azure_Requiem/_geo/hsinchu/nlsc/tpl.npy'; DEWM = os.path.join(SRC, 'tools/d03_detail/nlsc_dewm.py')
LAT0, LON0 = 25.178, 121.410; KX = 111320 * math.cos(math.radians(LAT0)) * 2; KZ = 222640; Z = 18; NN = 256 * 2 ** Z
T = 2048; G = 16; IN = T - 2 * G; M = 200; QC = 4032; HALF = 64800
def lw(): return np.array([0.2126, 0.7152, 0.0722], np.float32)
def srgb2lin(a): a = a / 255.0; return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4).astype(np.float32)
def lin2srgb(l): return np.clip(np.where(l <= 0.0031308, l * 12.92, 1.055 * np.power(np.maximum(l, 0), 1 / 2.4) - 0.055) * 255 + 0.5, 0, 255).astype(np.uint8)
def grade0(o):
    lin = srgb2lin(o); lu = lin @ lw(); k = 0.3 + 0.6 * np.clip((0.06 - lu) / 0.05, 0, 1)
    return lin + (lu[..., None] - lin) * k[..., None]
def g2px(x, z):
    lon = LON0 + x / KX; lat = LAT0 - z / KZ
    return (lon + 180) / 360 * NN, (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * NN
nm = lambda p, i, j: f'{p}_{i}_{j}'.replace('-', 'm')

def cells():
    g = plan.grid(); N = plan.N; cx = plan.X0 + (np.arange(N) + 0.5) * plan.G
    a, b, t, nx, nz = plan.DETAIL['hsinchu']
    r, c = np.nonzero(g == 0); x = cx[c]; z = cx[r]
    keep = ~((x >= a) & (x < a + t * nx) & (z >= b) & (z < b + t * nz))
    # 格子本身（100 m）跨到隔壁塊、或 40 m 漸變伸到塊邊時，隔壁塊也要有（不然塊邊會切斷 0.5 m）
    s = set()
    for dx in (-60, 0, 60):
        for dz in (-60, 0, 60):
            s |= set(zip(np.floor((x[keep] + dx) / IN).astype(int).tolist(), np.floor((z[keep] + dz) / IN).astype(int).tolist()))
    return sorted(s)

class Z17:
    """z17 解碼快取（dec.cjs 解好的 RGBA）"""
    def __init__(s, work, tiers):
        s.d = os.path.join(work, 'z17dec'); os.makedirs(s.d, exist_ok=True); s.tiers = tiers; s.mem = {}
    def path(s, i, j):
        for d in Q_ORIG:
            p = os.path.join(d, nm('q', i, j) + '.ktx2')
            if os.path.exists(p): return p
    def img(s, i, j, l):
        k = (i, j, l)
        if k not in s.mem:
            p = s.path(i, j); s.mem[k] = None
            if p:
                f = os.path.join(s.d, nm('q', i, j) + f'_L{l}.rgba')
                if os.path.exists(f): n = 2048 >> l; s.mem[k] = np.fromfile(f, np.uint8).reshape(n, n, 4)[..., :3].astype(np.float32)
        return s.mem[k]
    def tier(s, i, j): return s.tiers.get(f'{i},{j}', 3)
    def sample(s, X, Z, lev=None):
        """遊戲座標 → sRGB（0–255）；lev=None 時照每格的等級（1→mip0、2→mip1、3→mip2）。沒資料 → nan"""
        o = np.full(X.shape + (3,), np.nan, np.float32)
        I = np.floor(X / QC).astype(int); J = np.floor(Z / QC).astype(int)
        for i, j in set(zip(I.ravel().tolist(), J.ravel().tolist())):
            l = lev if lev is not None else {1: 0, 2: 1}.get(s.tier(i, j), 2)
            im = s.img(i, j, l)
            if im is None: continue
            m = (I == i) & (J == j); px = 2.0 * 2 ** l
            u = (X[m] - i * QC + 32) / px - 0.5; v = (Z[m] - j * QC + 32) / px - 0.5
            o[m] = np.stack([mc(im[..., c], [v, u], order=1, mode='nearest') for c in range(3)], -1)
        return o

def chunk(x0, z0, x1, z1, tmp):
    """遊戲範圍的 z18 拼圖（去浮水印）＋左上角的全域像素座標"""
    X0, Y0 = g2px(x0, z0); X1, Y1 = g2px(x1, z1)
    c0, r0, c1, r1 = int(X0 // 256), int(Y0 // 256), int(X1 // 256), int(Y1 // 256)
    im = np.zeros(((r1 - r0 + 1) * 256, (c1 - c0 + 1) * 256, 3), np.uint8); miss = 0
    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            p = os.path.join(TD, f'{r}_{c}.jpg')
            try: im[(r - r0) * 256:(r - r0 + 1) * 256, (c - c0) * 256:(c - c0 + 1) * 256] = np.asarray(Image.open(p).convert('RGB'))
            except Exception: miss += 1
    a = os.path.join(tmp, 'in.png'); b = os.path.join(tmp, 'out.png')
    Image.fromarray(im).save(a)
    env = dict(os.environ, DEWM_P='310.25,224.5', PYTHONUTF8='1')
    r = subprocess.run([sys.executable, DEWM, a, b, TPL, '1', 'clean'], env=env, capture_output=True, text=True)
    if r.returncode == 0: im = np.asarray(Image.open(b).convert('RGB'))
    for f in (a, b):
        if os.path.exists(f): os.remove(f)
    return im, c0 * 256, r0 * 256, miss, r.returncode

def work(args):
    ci, cj, wk, tiers = args
    tmp = os.path.join(wk, 'tmp', f'{ci}_{cj}'); os.makedirs(tmp, exist_ok=True)
    out = os.path.join(wk, 'png', nm('p', ci, cj) + '.png')
    mf = os.path.join(wk, 'mask', nm('p', ci, cj) + '.npy')
    if os.path.exists(out) and os.path.exists(mf): return (ci, cj, 'cached')
    q = Z17(wk, tiers)
    ox, oz = ci * IN - G, cj * IN - G
    im, px0, py0, miss, rc = chunk(ox - M, oz - M, ox + T + M, oz + T + M, tmp)
    H, W = im.shape[:2]
    def samp(X, Zz):
        PX, PY = g2px(X, Zz); u = PX - px0 - 0.5; v = PY - py0 - 0.5
        o = np.stack([mc(im[..., c], [v, u], order=1, mode='nearest') for c in range(3)], -1).astype(np.float32)
        ok = (u >= 0) & (v >= 0) & (u <= W - 1) & (v <= H - 1) & (o.sum(-1) > 6)
        return o, ok
    # 低頻色彩校正場（8 m 一格，含外圍 200 m）
    n = 8; gx = ox - M + (np.arange((T + 2 * M) // n) + 0.5) * n; gz = oz - M + (np.arange((T + 2 * M) // n) + 0.5) * n
    GX, GZ = np.meshgrid(gx, gz)
    s18, ok18 = samp(GX, GZ); ref = q.sample(GX, GZ, 2); okr = np.isfinite(ref).all(-1)
    l18 = grade0(s18); lref = np.where(okr[..., None], srgb2lin(np.nan_to_num(ref)), 0)
    def bl(a, w): return np.stack([gaussian_filter(a[..., c] * w, 150 / n) for c in range(3)], -1) / np.maximum(gaussian_filter(w.astype(np.float32), 150 / n), 1e-4)[..., None]
    both = ok18 & okr
    corr = np.clip(bl(lref, both) / np.maximum(bl(l18, both), 1e-4), 0.5, 2.6).astype(np.float32)
    if both.mean() < 0.05: corr[:] = 1.0
    # 全解析度
    xs = ox + np.arange(T) + 0.5; zs = oz + np.arange(T) + 0.5
    FX, FZ = np.meshgrid(xs, zs)
    s, ok = samp(FX, FZ)
    cu = (FX - (ox - M)) / n - 0.5; cv = (FZ - (oz - M)) / n - 0.5
    cf = np.stack([mc(corr[..., c], [cv, cu], order=1, mode='nearest') for c in range(3)], -1)
    lin = grade0(s) * cf
    fill = q.sample(FX, FZ); okf = np.isfinite(fill).all(-1); lfill = np.where(okf[..., None], srgb2lin(np.nan_to_num(fill)), 0)
    # 0.5 m 範圍（規劃 100 m 格），往內 40 m 漸變；多算 64 m 外圍，塊邊的距離才對
    P = 64; gg = plan.grid(); N = plan.N
    ex = ox - P + np.arange(T + 2 * P) + 0.5; ez = oz - P + np.arange(T + 2 * P) + 0.5
    ii = np.clip(((ex - plan.X0) // plan.G).astype(int), 0, N - 1); jj = np.clip(((ez - plan.Z0) // plan.G).astype(int), 0, N - 1)
    mk = gg[np.ix_(jj, ii)] == 0
    d = distance_transform_edt(mk)[P:-P, P:-P]
    w = np.clip((d - 0.5) / 40.0, 0, 1).astype(np.float32) * ok
    o = lin * w[..., None] + lfill * (1 - w[..., None])
    o8 = lin2srgb(o); o8[(w <= 0) & ~okf] = 0
    Image.fromarray(o8).save(out, compress_level=1)
    # 這塊實際 0.5 m 的 100 m 格（格中心在塊內部 2016 m、z18 有資料）
    r0, r1 = int((oz + G - plan.Z0) // plan.G), int((oz + G + IN - plan.Z0) // plan.G)
    c0, c1 = int((ox + G - plan.X0) // plan.G), int((ox + G + IN - plan.X0) // plan.G)
    cells = []
    for r in range(r0 - 1, r1 + 2):
        for c in range(c0 - 1, c1 + 2):
            zc = plan.Z0 + (r + 0.5) * plan.G; xc = plan.X0 + (c + 0.5) * plan.G
            if not (oz + G <= zc < oz + G + IN and ox + G <= xc < ox + G + IN): continue
            if gg[r, c] != 0: continue
            py_, px_ = int(zc - oz), int(xc - ox)
            if w[py_, px_] > 0.5: cells.append((r, c))
    np.save(mf, np.array(cells, np.int32).reshape(-1, 2))
    shutil.rmtree(tmp, ignore_errors=True)
    return (ci, cj, f'miss {miss} dewm {rc} z18 {ok.mean():.3f} mask {mk.mean():.3f} cells {len(cells)}')

def main():
    wk = sys.argv[1]
    for d in ('png', 'mask', 'tmp', 'ktx'): os.makedirs(os.path.join(wk, d), exist_ok=True)
    tiers = json.load(open(os.path.join(OUT_T, '_tiers_cells.json')))
    C = cells(); print('z18 cells', len(C), flush=True)
    # 需要的 z17 先解碼
    need = set()
    for ci, cj in C:
        ox, oz = ci * IN - G - M, cj * IN - G - M
        for i in range(math.floor(ox / QC), math.floor((ox + T + 2 * M) / QC) + 1):
            for j in range(math.floor(oz / QC), math.floor((oz + T + 2 * M) / QC) + 1): need.add((i, j))
    q = Z17(wk, tiers); jobs = {}
    for i, j in need:
        p = q.path(i, j)
        if p: jobs.setdefault(','.join(sorted({'2', str({1: 0, 2: 1}.get(q.tier(i, j), 2))})), []).append(p)
    for lv, fs in jobs.items():
        for k in range(0, len(fs), 40): subprocess.run(['node', os.path.join(HERE, 'dec.cjs'), q.d, lv] + fs[k:k + 40], check=True)
    print('z17 decoded', len(need), flush=True)
    from multiprocessing import Pool
    with Pool(int(os.environ.get('NP', '12'))) as P:
        for r in P.imap_unordered(work, [(ci, cj, wk, tiers) for ci, cj in C]): print(*r, flush=True)
if __name__ == '__main__':
    main()
