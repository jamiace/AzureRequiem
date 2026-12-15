#!/usr/bin/env python3
"""⑦階段 a：做出新分區缺的航照塊（不下載、不碰部署資料夾）。
  feitsui：翡翠細部區底下沒有原始 z17 的 6 塊（q_7_13、q_7_14、q_8_13、q_9_13、q_8_14、q_9_14）由翡翠細部區航照
           （assets/terrain/feitsui/s_*.ktx2：含郊區那一條的塊是 512²＝真實 2 m，其他 256²＝4 m）重新取樣成 z17 格式的 2048²「原始檔」，
           顏色用框邊一圈和現有 z17 重疊的地方算線性增益（細部區航照在畫面上沒乘 Q_GAIN，z17 有）。
           之後 zone_tiers.py 照一般 z17 一樣去 mip 0（2 m）或只用遠景層（4 m），遠景 f_1_3、f_2_3 用 far.mjs 重做。
  hsinchu：0.5 m「竹科台積電＋清大＋陽明交大」那一處原本只在新竹細部區航照裡（2048²＝真實 0.5 m 的塊）→ 做成 17 塊 z18 格式的 p 塊：
           九處（PHOTO05_RUNS 的 100 m 格）以內用細部區的 0.5 m，以外換成底下那一級的 z17（照分區等級取 mip 0／1／2 放大），交界往內 40 m 漸變；
           0.5 m 部分用低頻色彩校正場（線性空間，σ 150 m）對齊 z17（同 46.57 z18.py 的做法）。
  far：用 far.mjs 只重做 f_1_3、f_2_3（輸入是周圍 z17 原始檔＋上面做的 6 塊）。
用法：ENC=<有 ktx2-encoder、sharp 的資料夾> python -I zone_photos.py <工作資料夾> <zone_grid.json> [feitsui] [hsinchu] [far]
輸出：<工作>/orig17/q_*.ktx2、<工作>/p_new/p_*.ktx2、<工作>/far_new/f_*.ktx2"""
import site, sys, os
sys.path.append(site.getusersitepackages())      # python -I 不讀使用者套件目錄；numpy 等用 pip --user 裝的
import json, math, re, subprocess, shutil
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, distance_transform_edt, map_coordinates as mc
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
TIERS = os.path.join(SRC, 'tools', 'd03_tiers')
GAME = os.environ.get('AZR_GAME', 'D:/GitHub/AzureRequiem')
ORIG = [os.path.join(GAME, 'source/assets/terrain/photo17'), os.path.join(GAME, 'assets_local/photo17o')]
QC, QT, QG, QPX = 4032, 2048, 16, 2.0      # z17：一塊 4,032 遊戲 m、2048²、四邊 16 像素重疊、2 遊戲 m 一像素；原點 i·4032 − 32
IN18 = 2016
FEI = (27136, 51200, 2048, 8, 6); HSC = (-91136, 76800, 2048, 9, 9)
FEI_CELLS = [(7, 13), (7, 14), (8, 13), (9, 13), (8, 14), (9, 14)]
nm = lambda p, i, j: f'{p}_{i}_{j}'.replace('-', 'm')

def srgb2lin(a): a = a / 255.0; return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4).astype(np.float32)
def lin2srgb(l): return np.clip(np.where(l <= 0.0031308, l * 12.92, 1.055 * np.power(np.maximum(l, 0), 1 / 2.4) - 0.055) * 255 + 0.5, 0, 255).astype(np.uint8)

class Dec:
    """KTX2 某層解成 RGB（dec.cjs，結果快取在工作資料夾）"""
    def __init__(s, wk): s.d = os.path.join(wk, 'dec'); os.makedirs(s.d, exist_ok=True); s.mem = {}
    def get(s, path, lv, tag=''):
        k = (path, lv)
        if k in s.mem: return s.mem[k]
        sub = os.path.join(s.d, tag or 'x'); os.makedirs(sub, exist_ok=True)
        base = os.path.basename(path)[:-5]; out = os.path.join(sub, f'{base}_L{lv}.rgba')
        if not os.path.exists(out): subprocess.run(['node', os.path.join(TIERS, 'dec.cjs'), sub, str(lv), path], check=True)
        a = np.fromfile(out, np.uint8); w = int(round(math.sqrt(a.size / 4)))
        s.mem[k] = a.reshape(w, w, 4)[..., :3]; return s.mem[k]

def orig17():
    o = {}
    for d in ORIG:
        for f in os.listdir(d):
            m = re.match(r'q_(m?\d+)_(m?\d+)\.ktx2$', f)
            if m:
                k = (int(m.group(1).replace('m', '-')), int(m.group(2).replace('m', '-')))
                o.setdefault(k, os.path.join(d, f))
    # 46.88 補圖：AZR_PATCH（同遊戲資料夾相對路徑的鏡像）裡有補好的版本就用它
    P = os.environ.get('AZR_PATCH', '')
    if P:
        for k, v in o.items():
            c = os.path.join(P, os.path.relpath(v, GAME))
            if os.path.exists(c): o[k] = c
    return o

def enc(lst, wk):
    lf = os.path.join(wk, '_enc.txt'); open(lf, 'w', encoding='utf-8').write('\n'.join('\t'.join(map(str, r)) for r in lst) + '\n')
    subprocess.run(['node', os.path.join(TIERS, 'enc.mjs'), lf], check=True, env=dict(os.environ))

def sample_region(dec, reg, tag, X, Z, res_px=None):
    """細部區航照在遊戲座標 (X, Z)（陣列）的顏色（sRGB float）與有沒有資料；每塊依自己的寬度取 mip 0"""
    x0, z0, t, nx, nz = reg
    out = np.zeros(X.shape + (3,), np.float32); have = np.zeros(X.shape, bool); wid = np.zeros(X.shape, np.int32)
    tx = np.floor((X - x0) / t).astype(int); tz = np.floor((Z - z0) / t).astype(int)
    for a in range(nx):
        for b in range(nz):
            m = (tx == a) & (tz == b)
            if not m.any(): continue
            p = os.path.join(SRC, 'assets/terrain', tag, f's_{a:02d}_{b:02d}.ktx2')
            if not os.path.exists(p): continue
            im = dec.get(p, 0, tag).astype(np.float32); w = im.shape[0]; s = t / w
            u = (X[m] - (x0 + a * t)) / s - 0.5; v = (Z[m] - (z0 + b * t)) / s - 0.5
            out[m] = np.stack([mc(im[..., c], [v, u], order=1, mode='nearest') for c in range(3)], -1)
            have[m] = True; wid[m] = w
    return out, have, wid

def q_at(dec, O, X, Z, lv):
    """現有 z17 原始檔第 lv 層在 (X, Z) 的顏色（sRGB float）、有沒有資料"""
    out = np.zeros(X.shape + (3,), np.float32); have = np.zeros(X.shape, bool)
    I = np.floor(X / QC).astype(int); J = np.floor(Z / QC).astype(int)
    for i, j in set(zip(I.ravel().tolist(), J.ravel().tolist())):
        p = O.get((i, j))
        if not p: continue
        m = (I == i) & (J == j); im = dec.get(p, lv, 'q').astype(np.float32); s = QPX * 2 ** lv
        u = (X[m] - (i * QC - QG * QPX)) / s - 0.5; v = (Z[m] - (j * QC - QG * QPX)) / s - 0.5
        c = np.stack([mc(im[..., k], [v, u], order=1, mode='nearest') for k in range(3)], -1)
        out[m] = c; have[m] = c.sum(-1) > 6
    return out, have

def feitsui(wk, dec, O):
    od = os.path.join(wk, 'orig17'); os.makedirs(od, exist_ok=True)
    # 增益：翡翠框內、和現有 z17 重疊的地方，8 m 一點
    x0, z0, t, nx, nz = FEI
    xs = np.arange(x0 + 4, x0 + t * nx, 8.0); zs = np.arange(z0 + 4, z0 + t * nz, 8.0); X, Z = np.meshgrid(xs, zs)
    f, fh, _ = sample_region(dec, FEI, 'feitsui', X, Z); q, qh = q_at(dec, O, X, Z, 2)
    m = fh & qh & (f.sum(-1) > 6)
    lf, lq = srgb2lin(f[m]), srgb2lin(q[m])
    gain = np.median(lq, 0) / np.maximum(np.median(lf, 0), 1e-4)
    print('翡翠 → z17 增益（線性 rgb）', gain.round(3), '重疊點', int(m.sum()), flush=True)
    lst = []
    for i, j in FEI_CELLS:
        o = i * QC - QG * QPX + (np.arange(QT) + 0.5) * QPX; p = j * QC - QG * QPX + (np.arange(QT) + 0.5) * QPX
        X, Z = np.meshgrid(o, p)
        c, h, w = sample_region(dec, FEI, 'feitsui', X, Z)
        lin = srgb2lin(c) * gain
        # 框外的部分（塊邊 16 像素重疊、或翡翠框沒蓋到）用現有 z17（相鄰塊）
        qc, qh = q_at(dec, O, X, Z, 0)
        lin = np.where(h[..., None], lin, srgb2lin(qc))
        img = lin2srgb(lin); img[~(h | qh)] = 0
        png = os.path.join(od, nm('q', i, j) + '.png'); Image.fromarray(img).save(png, compress_level=1)
        lst.append((png, os.path.join(od, nm('q', i, j) + '.ktx2'), 180))
        print(nm('q', i, j), '翡翠覆蓋', round(float(h.mean()), 3), '2 m 部分', round(float((w >= 512).mean()), 3), flush=True)
    enc(lst, wk)
    for png, _, _ in lst: os.remove(png)

def hsinchu(wk, dec, O, Zg):
    od = os.path.join(wk, 'p_new'); os.makedirs(od, exist_ok=True)
    s = open(os.path.join(SRC, 'src/world/d03PhotoMeta.ts'), encoding='utf-8').read()
    R = list(map(int, re.search(r'PHOTO05_RUNS: number\[\] = \[([^\]]*)\]', s).group(1).split(',')))
    have = set()
    for ln in open(os.path.join(HERE, 'p_body_4657.txt'), encoding='utf-8'):
        if ln[:1] != '#' and ln.strip(): have.add(tuple(map(int, ln.split())))
    L = json.load(open(os.path.join(GAME, 'assets_local/photo_tiers/list.json'), encoding='utf-8'))
    have |= {tuple(int(v) for v in n[2:].replace('m', '-').split('_')) for n in L['p']}
    cells = set()
    for k in range(0, len(R), 3): cells.update((R[k], c) for c in range(R[k + 1], R[k + 2] + 1))
    CG = np.zeros((3888, 3888), bool)
    for r, c in cells: CG[r, c] = True
    x0h, z0h, th, nxh, nzh = HSC
    def inh(x, z): return x0h <= x < x0h + th * nxh and z0h <= z < z0h + th * nzh
    need = set()
    for r, c in cells:
        x, z = -194400 + c * 100 + 50, -194400 + r * 100 + 50
        if not inh(x, z): continue
        for dx in (-60, 0, 60):
            for dz in (-60, 0, 60): need.add((math.floor((x + dx) / IN18), math.floor((z + dz) / IN18)))
    need -= have
    print('竹科一處要新做的 z18 塊', len(need), sorted(need), flush=True)
    code = Zg['code']; ZX0 = (Zg['lon0'] - 121.41) * 111320 * math.cos(math.radians(25.178)) * 2; ZZ0 = (25.178 - Zg['lat0']) * 222640
    ZW = Zg['dlon'] * 111320 * math.cos(math.radians(25.178)) * 2; ZH = Zg['dlat'] * 222640
    T, G, PAD = 2048, 16, 64
    lst = []; rep = []
    for i, j in sorted(need):
        ox, oz = i * IN18 - G, j * IN18 - G
        xs = ox + np.arange(-PAD, T + PAD) + 0.5; zs = oz + np.arange(-PAD, T + PAD) + 0.5
        X, Z = np.meshgrid(xs, zs)
        # 0.5 m 遮罩（100 m 格）
        cc = np.floor((X + 194400) / 100).astype(int); rr = np.floor((Z + 194400) / 100).astype(int)
        mk = CG[np.clip(rr, 0, 3887), np.clip(cc, 0, 3887)]
        w = np.clip((distance_transform_edt(mk) - 0.5) / 40.0, 0, 1).astype(np.float32)[PAD:-PAD, PAD:-PAD]
        X, Z = X[PAD:-PAD, PAD:-PAD], Z[PAD:-PAD, PAD:-PAD]
        # 底下那一級：每個像素依分區等級取 z17 的 mip 0／1／2
        zc = np.clip(np.floor((X - ZX0) / ZW).astype(int), 0, Zg['nc'] - 1); zr = np.clip(np.floor((Z - ZZ0) / ZH).astype(int), 0, Zg['nr'] - 1)
        zt = np.array(code)[zr, zc]; zt = np.where(zt == 0, 1, zt)
        base = np.zeros(X.shape + (3,), np.float32); bh = np.zeros(X.shape, bool)
        for t_ in (1, 2, 3):
            m = zt == t_
            if not m.any(): continue
            q, qh = q_at(dec, O, X, Z, t_ - 1); base[m] = q[m]; bh[m] = qh[m]
        lb = srgb2lin(base)
        hs, hh, hw = sample_region(dec, HSC, 'hsinchu', X, Z)
        ok05 = hh & (hw >= 2048) & (hs.sum(-1) > 6)
        lh = srgb2lin(hs)
        # 低頻色彩校正：線性空間 σ 150 m 模糊後相除（只用兩邊都有資料的點）
        okc = (ok05 & bh).astype(np.float32)
        D = 8      # 在 8 m 一格上模糊再放大回來（σ 150 m 直接在 1 m 上算太慢）
        def small(a): return a.reshape(T // D, D, T // D, D, -1).mean((1, 3))
        oks = small(okc[..., None])[..., 0]
        def blur(a): return np.stack([gaussian_filter(small(a[..., k:k + 1] * okc[..., None])[..., 0], 150 / D) for k in range(3)], -1) / np.maximum(gaussian_filter(oks, 150 / D), 1e-3)[..., None]
        if okc.any():
            cs = np.clip(blur(lb) / np.maximum(blur(lh), 1e-4), 0.4, 2.5)
            yy, xx = np.meshgrid((np.arange(T) + 0.5) / D - 0.5, (np.arange(T) + 0.5) / D - 0.5, indexing='ij')
            corr = np.stack([mc(cs[..., k], [yy, xx], order=1, mode='nearest') for k in range(3)], -1).astype(np.float32)
        else: corr = np.ones_like(lh)
        w = w * ok05
        out = lh * corr * w[..., None] + lb * (1 - w[..., None])
        img = lin2srgb(out); img[~(bh | ok05)] = 0
        png = os.path.join(od, nm('p', i, j) + '.png'); Image.fromarray(img).save(png, compress_level=1)
        lst.append((png, os.path.join(od, nm('p', i, j) + '.ktx2'), 180))
        miss = int((mk[PAD:-PAD, PAD:-PAD] & ~ok05).sum())
        rep.append(dict(tile=nm('p', i, j), px05=int((w > 0.5).sum()), mask_no_05=miss, corr_med=np.median(corr[ok05], 0).round(3).tolist() if ok05.any() else None))
        print(rep[-1], flush=True)
    enc(lst, wk)
    for png, _, _ in lst: os.remove(png)
    json.dump(rep, open(os.path.join(wk, 'p_new.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

def far(wk, O):
    sub = os.path.join(wk, 'far_in'); out = os.path.join(wk, 'far_tmp'); fin = os.path.join(wk, 'far_new')
    for d in (sub, out): shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
    os.makedirs(fin, exist_ok=True)
    extra = {(i, j): os.path.join(wk, 'orig17', nm('q', i, j) + '.ktx2') for i, j in FEI_CELLS}
    for i in range(3, 13):
        for j in range(11, 17):
            p = extra.get((i, j)) or O.get((i, j))
            if p and os.path.exists(p): shutil.copyfile(p, os.path.join(sub, nm('q', i, j) + '.ktx2'))
    subprocess.run(['node', os.path.join(TIERS, 'far.mjs'), out, '0', '1', sub], check=True, env=dict(os.environ))
    for f in ('f_1_3.ktx2', 'f_2_3.ktx2'): shutil.copyfile(os.path.join(out, f), os.path.join(fin, f))
    shutil.rmtree(sub); shutil.rmtree(out)
    print('far 重做', os.listdir(fin))

def main():
    wk, zg = sys.argv[1], sys.argv[2]; os.makedirs(wk, exist_ok=True)
    what = set(sys.argv[3:]) or {'feitsui', 'hsinchu', 'far'}
    dec = Dec(wk); O = orig17(); Zg = json.load(open(zg, encoding='utf-8'))
    if 'feitsui' in what: feitsui(wk, dec, O)
    if 'hsinchu' in what: hsinchu(wk, dec, O, Zg)
    if 'far' in what: far(wk, O)
if __name__ == '__main__':
    main()
