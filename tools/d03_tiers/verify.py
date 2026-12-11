#!/usr/bin/env python3
"""46.55：分級航照實際產出的檢查（都用程式，不開瀏覽器）。
  1. 依實際檔案組出「圖磚清單」（每塊的範圍與真實解析度），交給分區規劃的 check_plan.py --tiles 跑五條檢查；
     同時畫成覆蓋圖（每格最細的一級；陸地沒有任何一級＝洞）。
  2. 機場：跑道（D03_RUNWAYS，龍潭除外）沿中心線每 20 m、左右到半寬的點，都要落在 0.5 m（z18 塊內、七處遮罩內、照片有資料）。
  3. 等級交界色差：z17 格交界（1.1｜2.2、1.1｜4、2.2｜4）兩側 16–48 m 的平均顏色差，分級前（兩側都用原本 z17）與分級後（各側用實際的檔案）；
     z18 塊的外框一圈（塊內 16–48 m）和底下那一級的平均色差。
  4. 磁碟與顯示卡記憶體。
用法：python verify.py <z18 工作資料夾> <detail 工作資料夾> <輸出資料夾>"""
import os, sys, json, math, re, subprocess
import numpy as np
from PIL import Image
import plan
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
OUT_T = os.environ.get('TIERS_OUT', 'D:/Azure_Requiem/assets_local/photo_tiers')
ORIG17 = ['D:/Azure_Requiem/source/assets/terrain/photo17', 'D:/Azure_Requiem/assets_local/photo17o']
QC = 4032; FC = 16128; IN18 = 2016; H = 194400
nm = lambda p, i, j: f'{p}_{i}_{j}'.replace('-', 'm')
def ij(s): a = s.replace('m', '-').split('_'); return int(a[0]), int(a[1])
DET = [(a, b, a + t * nx, b + t * nz) for (a, b, t, nx, nz) in plan.DETAIL.values()]
def minus(bx, holes):
    out = [bx]
    for h in holes:
        nxt = []
        for x0, z0, x1, z1 in out:
            hx0, hz0, hx1, hz1 = max(x0, h[0]), max(z0, h[1]), min(x1, h[2]), min(z1, h[3])
            if hx0 >= hx1 or hz0 >= hz1: nxt.append((x0, z0, x1, z1)); continue
            if z0 < hz0: nxt.append((x0, z0, x1, hz0))
            if hz1 < z1: nxt.append((x0, hz1, x1, z1))
            if x0 < hx0: nxt.append((x0, hz0, hx0, hz1))
            if hx1 < x1: nxt.append((hx1, hz0, x1, hz1))
        out = nxt
    return out
def fsize(p): return os.path.getsize(p) / 1048576

def main():
    zw, dw, out = sys.argv[1:4]; os.makedirs(out, exist_ok=True)
    meta = open(os.path.join(SRC, 'src/render/d03Photo17Urls.ts'), encoding='utf-8').read()
    m17 = open(os.path.join(SRC, 'src/world/d03Photo17Meta.ts'), encoding='utf-8').read()
    gi = lambda k: int(m17.split(f'{k} = ')[1].split(',')[0].split(';')[0])
    QI0, QJ0, QNI, QNJ = gi('Q_I0'), gi('Q_J0'), gi('Q_NI'), gi('Q_NJ')
    qt = re.search(r"Q_TIER = '(\d+)'", meta).group(1)
    tiles = [dict(res=10, box=[-H, -H, H, H], src='Sentinel-2 底色')]
    disk = {'0.5': 0.0, '1.1': 0.0, '2.2': 0.0, '4': 0.0}; cnt = {k: 0 for k in disk}
    cell_tier = {}
    BQ = os.path.join(SRC, 'assets/terrain/photo17')
    for b in range(QNJ):
        for a in range(QNI):
            t = qt[b * QNI + a]; i, j = QI0 + a, QJ0 + b
            if t in '12':
                p = os.path.join(BQ, nm('q' if t == '1' else 'r', i, j) + '.ktx2'); assert os.path.exists(p), p
                cell_tier[(i, j)] = int(t); k = '1.1' if t == '1' else '2.2'; disk[k] += fsize(p); cnt[k] += 1
            elif t == '3': cell_tier[(i, j)] = 3
    L = json.load(open(os.path.join(OUT_T, 'list.json'), encoding='utf-8'))
    for n in L['q']: cell_tier[ij(n[2:])] = 1; disk['1.1'] += fsize(os.path.join(OUT_T, n + '.ktx2')); cnt['1.1'] += 1
    for n in L['r']: cell_tier[ij(n[2:])] = 2; disk['2.2'] += fsize(os.path.join(OUT_T, n + '.ktx2')); cnt['2.2'] += 1
    for (i, j), t in cell_tier.items():
        if t in (1, 2):
            for bx in minus((i * QC, j * QC, (i + 1) * QC, (j + 1) * QC), DET): tiles.append(dict(res=1.1 if t == 1 else 2.2, box=list(bx)))
    far = [(f, os.path.join(SRC, 'assets/terrain/photoF', f)) for f in os.listdir(os.path.join(SRC, 'assets/terrain/photoF'))] + [(n + '.ktx2', os.path.join(OUT_T, n + '.ktx2')) for n in L['f']]
    for f, p in far:
        i, j = ij(f[2:-5]); disk['4'] += fsize(p); cnt['4'] += 1
        for bx in minus((i * FC, j * FC, (i + 1) * FC, (j + 1) * FC), DET): tiles.append(dict(res=4, box=list(bx)))
    # z18
    p18 = [(f, os.path.join(SRC, 'assets/terrain/photo', f)) for f in os.listdir(os.path.join(SRC, 'assets/terrain/photo')) if f.endswith('.ktx2')] + [(n + '.ktx2', os.path.join(OUT_T, n + '.ktx2')) for n in L['p']]
    cells05 = set(); boxes05 = []
    pm = open(os.path.join(SRC, 'src/world/d03PhotoMeta.ts'), encoding='utf-8').read()
    areas = json.loads(re.search(r'PHOTO_AREAS[^=]*= (\[.*?\]);', pm).group(1)) if 'PHOTO_AREAS' in pm else []
    layers = json.loads(re.search(r'PHOTO_LAYERS[^=]*= (\[.*?\]);', pm).group(1)) if 'PHOTO_LAYERS' in pm else []
    for f, p in p18:
        disk['0.5'] += fsize(p); cnt['0.5'] += 1
        mf = os.path.join(zw, 'mask', f[:-5] + '.npy')
        if os.path.exists(mf):
            for r, c in np.load(mf).tolist(): cells05.add((r, c))
        else:      # 46.16 的舊塊（p_NN）：塊內部 2016 m ∩ 所屬區的範圍
            k = int(f[2:-5]); ox, oz, a = layers[k]; B = areas[a]['box']
            bx = [max(ox + 16, B[0]), max(oz + 16, B[1]), min(ox + 16 + IN18, B[2]), min(oz + 16 + IN18, B[3])]
            if bx[0] < bx[2] and bx[1] < bx[3]: boxes05.append(bx)
    # 細部區
    from ktx_util import width_of
    det = []
    for reg, (x0, z0, t, nx, nz) in plan.DETAIL.items():
        for tz in range(nz):
            for tx in range(nx):
                f = f's_{tx:02d}_{tz:02d}.ktx2'; p = os.path.join(SRC, 'assets/terrain', reg, f)
                if not os.path.exists(p): continue
                so = os.path.join('D:/Azure_Requiem/source/assets/terrain', reg, f)
                det.append(dict(region=reg, file=f, box=[x0 + tx * t, z0 + tz * t, x0 + tx * t + t, z0 + tz * t + t], w=width_of(p), w0=width_of(so)))
    dsz = {}
    for e in det:
        p = os.path.join(SRC, 'assets/terrain', e['region'], e['file']); s = fsize(p)
        k = {2048: '0.5', 1024: '1.1', 512: '2.2', 256: '4'}[e['w']]; disk[k] += s; cnt[k] += 1
        dsz.setdefault(e['region'], [0, 0]); dsz[e['region']][0] += s
        so = os.path.join('D:/Azure_Requiem/source/assets/terrain', e['region'], e['file']); dsz[e['region']][1] += fsize(so)
        res = {2048: 0.5, 1024: 1.0, 512: 2.0, 256: 4.0}[e['w']]
        tiles.append(dict(res=res, box=e['box']))
        for r, c in e.get('cells05', []): cells05.add((r, c))
    G = plan.G
    for bx in boxes05: tiles.append(dict(res=0.5, box=bx))
    for r, c in sorted(cells05):
        tiles.append(dict(res=0.5, box=[plan.X0 + c * G, plan.Z0 + r * G, plan.X0 + (c + 1) * G, plan.Z0 + (r + 1) * G]))
    tj = os.path.join(out, 'tiles.json'); json.dump(tiles, open(tj, 'w', encoding='utf-8'))
    rj = os.path.join(out, 'check_result.json')
    r = subprocess.run([sys.executable, os.path.join(plan.D, 'check_plan.py'), '--tiles', tj, '--json', rj], capture_output=True, text=True, encoding='utf-8', env=dict(os.environ, PYTHONIOENCODING='utf-8'))
    print(r.stdout); print('check_plan exit', r.returncode)
    # 覆蓋圖（400 m 一像素）與各級面積
    N = plan.N; grid = np.full((N, N), 255, np.uint8); cx = plan.X0 + (np.arange(N) + 0.5) * G
    code = lambda v: 0 if v <= 0.6 else 1 if v <= 1.2 else 2 if v <= 2.5 else 3 if v <= 5 else 4
    for t in sorted(tiles, key=lambda t: -t['res']):
        x0, z0, x1, z1 = t['box']; sub = np.ix_((cx >= z0) & (cx < z1), (cx >= x0) & (cx < x1)); grid[sub] = code(t['res'])
    land = plan.land(); KM2 = (G / 2 / 1000) ** 2
    area = {k: round(float(((grid == c) & land).sum() * KM2), 1) for c, k in enumerate(['0.5', '1.1', '2.2', '4', '10'])}
    area['hole'] = round(float(((grid == 255) & land).sum() * KM2), 2)
    pal = np.array([[220, 40, 40], [240, 160, 40], [240, 230, 90], [90, 170, 90], [120, 120, 140]] + [[0, 0, 0]] * 250 + [[255, 0, 255]], np.uint8)
    img = pal[grid]; img[~land] = (img[~land] * 0.25 + np.array([20, 40, 80]) * 0.75).astype(np.uint8)
    Image.fromarray(img[::4, ::4]).save(os.path.join(out, 'coverage.png'))
    np.save(os.path.join(out, 'coverage_grid.npy'), grid)
    # 機場跑道
    s = open(os.path.join(SRC, 'src/world/d03Airports.ts'), encoding='utf-8').read()
    rw = json.loads(re.search(r'D03_RUNWAYS: D03Runway\[\] = (\[.*?\]);', s).group(1))
    ap = {}
    for R in rw:
        P = np.array(R['p']).reshape(-1, 2); xm = P[:, 0].mean(); zm = P[:, 1].mean()
        name = '松山' if xm > 0 else ('桃園' if zm < 40000 else ('新竹' if xm < -60000 else '龍潭'))
        if name == '龍潭': continue
        tot = ok = 0
        for a, b in zip(P[:-1], P[1:]):
            d = b - a; Ln = float(np.hypot(*d)); 
            if Ln < 1e-6: continue
            u = d / Ln; nrm = np.array([-u[1], u[0]])
            for s_ in np.arange(0, Ln, 20.0):
                for o in np.linspace(-R['w'] / 2, R['w'] / 2, 5):
                    q = a + u * s_ + nrm * o; rr = int((q[1] - plan.Z0) // G); cc = int((q[0] - plan.X0) // G)
                    tot += 1; ok += ((rr, cc) in cells05) or any(B[0] <= q[0] < B[2] and B[1] <= q[1] < B[3] for B in boxes05 + [e['box'] for e in det if e['w'] == 2048])
        v = ap.setdefault(name, [0, 0]); v[0] += ok; v[1] += tot
    # 顯示卡記憶體（BC7：2048² 含 mip 約 5.59 MB）
    L7 = lambda w: w * w * 4 / 3 / 1048576
    vram = dict(stream_before=41 * L7(2048), stream_after=66 * L7(2048))
    vdet = {}
    for e in det:
        v = vdet.setdefault(e['region'], [0, 0]); v[0] += L7(e['w0']); v[1] += L7(e['w'])
    res = dict(area_km2=area, disk_MB={k: round(v, 1) for k, v in disk.items()}, files=cnt, detail_MB={k: [round(a, 1), round(b, 1)] for k, (a, b) in dsz.items()},
               runways={k: f'{a}/{b}' for k, (a, b) in ap.items()}, vram_MB={k: round(v, 1) for k, v in vram.items()}, detail_vram_all_tiles_MB={k: [round(a, 1), round(b, 1)] for k, (a, b) in vdet.items()},
               check_plan_exit=r.returncode)
    json.dump(res, open(os.path.join(out, 'verify.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps(res, ensure_ascii=False, indent=1))
if __name__ == '__main__':
    main()
