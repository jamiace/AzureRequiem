#!/usr/bin/env python3
"""46.24：國土測繪中心正射影像 z17（真實約 1.2 m）→ 第三關分塊串流航照（src/render/d03PhotoStream.ts）。

用法：python3 nlsc17_tiles.py <輸出資料夾> <gain> <mosaic.jpg>:<col0>:<row0> [...]
  mosaic：ROG 下載拼好的 z17 圖（可分好幾塊，各自左上角圖磚 col0,row0）；已去浮水印。
輸出：
  <輸出資料夾>/q_<i>_<j>.jpg：每格 2016 m（i, j = 遊戲座標 ÷ 2016 取整），1024²（遊戲 2 m 一像素，四邊各 8 像素重疊）
  src/world/d03Photo17Meta.ts：格子範圍、資料範圍、色彩增益
之後：ktx2 編碼 → assets/terrain/photo17/q_<i>_<j>.ktx2，再跑 --urls 產生 src/render/d03Photo17Urls.ts。
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版），使用者 2026-12-09 授權用於遊戲。
"""
import sys, os, math, json, glob
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

Image.MAX_IMAGE_PIXELS = None
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = math.cos(math.radians(LAT0))
Z = 17
CELL = 4032; T = 2048; G = 16; PX = CELL / (T - 2 * G)      # 2 m（46.24b：2×2 個 2016 m 格一張 2048²，和 z18 航照同尺寸、共用一個貼圖陣列）
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.normpath(os.path.join(HERE, '..', '..'))
NN = 256 * 2 ** Z

def lon2px(lon): return (lon + 180) / 360 * NN
def lat2py(lat): return (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * NN
def py2lat(py): return np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * py / NN))))
def srgb2lin(a):
    a = a / 255.0
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)

def urls():
    meta = open(os.path.join(SRC, 'src/world/d03Photo17Meta.ts')).read()
    g = lambda k: int(meta.split(f'{k} = ')[1].split(',')[0].split(';')[0])
    i0, j0, ni, nj = g('Q_I0'), g('Q_J0'), g('Q_NI'), g('Q_NJ')
    L = ['// 自動產生：tools/d03_detail/nlsc17_tiles.py --urls（每格一張 KTX2；空字串＝沒有）']
    arr = []
    for j in range(nj):
        for i in range(ni):
            f = f'q_{i0 + i}_{j0 + j}'.replace('-', 'm')
            p = os.path.join(SRC, 'assets/terrain/photo17', f + '.ktx2')
            if os.path.exists(p):
                L.append(f"import {f} from '../../assets/terrain/photo17/{f}.ktx2';"); arr.append(f)
            else: arr.append("''")
    L.append('export const Q_URLS: string[] = [' + ', '.join(arr) + '];')
    open(os.path.join(SRC, 'src/render/d03Photo17Urls.ts'), 'w').write('\n'.join(L) + '\n')
    print('urls', sum(1 for a in arr if a != "''"), 'of', len(arr))

def main():
    if sys.argv[1] == '--urls': return urls()
    # 46.37：--medc r,g,b 固定全區色彩中位數（沿用上一版，新舊格才不會有色差）；--cells 檔（每行 i j）只輸出這些格；
    #   --grid i0,i1,j0,j1 指定格子範圍（meta）；--fieldonly 只算色彩場印出 medc
    opts = {}; args = []
    a = sys.argv[1:]
    while a:
        if a[0] in ('--medc', '--cells', '--grid'): opts[a[0]] = a[1]; a = a[2:]
        elif a[0] == '--fieldonly': opts[a[0]] = 1; a = a[1:]
        else: args.append(a[0]); a = a[1:]
    out = args[0]; os.makedirs(out, exist_ok=True)
    gain = float(args[1])
    only = None
    if '--cells' in opts: only = {tuple(int(v) for v in l.split()) for l in open(opts['--cells']) if l.strip()}
    mos = []
    for spec in args[2:]:
        path, c0, r0 = spec.rsplit(':', 2)
        im = np.asarray(Image.open(path).convert('RGB'))
        mos.append((im, int(round(float(c0) * 256)), int(round(float(r0) * 256))))
        print('mosaic', path, im.shape)
    # 整體範圍（像素 → 遊戲座標），內縮 8 m
    px0 = min(m[1] for m in mos); py0 = min(m[2] for m in mos)
    px1 = max(m[1] + m[0].shape[1] for m in mos); py1 = max(m[2] + m[0].shape[0] for m in mos)
    gx = lambda px: ((px / NN * 360 - 180) - LON0) * 111320 * COS0 * S
    gz = lambda py: -(py2lat(py) - LAT0) * 111320 * S
    box = [gx(px0) + 8, float(gz(py0)) + 8, gx(px1) - 8, float(gz(py1)) - 8]
    # 拍攝日期不同的區塊（例如松山—信義—木柵偏灰白）：用低頻色彩校正場對齊 Sentinel-2 底色的「相對」明暗與色調
    #   （photo、Sentinel 都在線性空間模糊 σ≈150 m 後相除，再除以全區中位數＝只拉平區塊間差異，整體亮度仍由 gain 決定）
    D = 8
    big = np.zeros(((py1 - py0) // D + 1, (px1 - px0) // D + 1, 3), np.float32); bw = np.zeros(big.shape[:2], np.float32)
    for im, mx, my in mos:
        sm = im[::D, ::D].astype(np.float32)
        oy, ox = (my - py0) // D, (mx - px0) // D
        big[oy:oy + sm.shape[0], ox:ox + sm.shape[1]] = sm; bw[oy:oy + sm.shape[0], ox:ox + sm.shape[1]] = 1
    from scipy.ndimage import gaussian_filter
    sat = np.asarray(Image.open(os.path.join(SRC, 'assets/terrain/d03/sat.jpg')).convert('RGB')).astype(np.float32); SH = sat.shape[0]
    yy, xx = np.mgrid[0:big.shape[0], 0:big.shape[1]]
    GX = gx(px0 + (xx + 0.5) * D); GZ = gz(py0 + (yy + 0.5) * D)
    sx = (GX + 64800) / 129600 * SH - 0.5; sz = (GZ + 64800) / 129600 * SH - 0.5
    ref = np.stack([map_coordinates(sat[..., c], [sz, sx], order=1, mode='nearest') for c in range(3)], -1)
    pl = srgb2lin(big); rl = srgb2lin(ref)
    ok = (bw > 0) & (big.sum(2) > 6)
    SIG = 150 / (D * PX * 1.19)      # 150 遊戲 m（拼圖 1 像素約 2.37 遊戲 m）
    def blur(a): return np.stack([gaussian_filter(a[..., c] * ok, SIG) for c in range(3)], -1) / np.maximum(gaussian_filter(ok.astype(np.float32), SIG), 1e-3)[..., None]
    ratio = blur(rl) / np.maximum(blur(pl), 1e-4)
    lum = ratio @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    med = np.median(lum[ok]); medc = np.median(ratio[ok], 0)
    print('computed medc', medc.round(4))
    if opts.get('--fieldonly'): return
    if '--medc' in opts: medc = np.array([float(v) for v in opts['--medc'].split(',')], np.float32)
    corr = np.clip(ratio / medc, 0.55, 1.8).astype(np.float32)
    print('color field', corr.shape, 'median ratio', medc.round(3), 'corr range', np.percentile(corr, [2, 50, 98]).round(3))
    i0, i1 = math.floor(box[0] / CELL), math.floor(box[2] / CELL)
    j0, j1 = math.floor(box[1] / CELL), math.floor(box[3] / CELL)
    if '--grid' in opts: i0, i1, j0, j1 = (int(v) for v in opts['--grid'].split(','))
    print('box', [round(v) for v in box], 'cells', i0, i1, j0, j1)
    lw = np.array([0.2126, 0.7152, 0.0722], np.float32)
    n = 0
    for j in range(j0, j1 + 1):
        for i in range(i0, i1 + 1):
            if only is not None and (i, j) not in only: continue
            ox = i * CELL - G * PX; oz = j * CELL - G * PX
            xs = ox + (np.arange(T) + 0.5) * PX; zs = oz + (np.arange(T) + 0.5) * PX
            lon = LON0 + xs / S / (111320 * COS0); lat = LAT0 - zs / S / 111320
            ppx = lon2px(lon); ppy = lat2py(lat)
            o = np.zeros((T, T, 3), np.uint8); got = np.zeros((T, T), bool)
            for im, mx, my in mos:
                H, W = im.shape[:2]
                cx = ppx - mx - 0.5; cy = ppy - my - 0.5
                xi = (cx >= -0.5) & (cx <= W - 0.5); yi = (cy >= -0.5) & (cy <= H - 0.5)
                if not xi.any() or not yi.any(): continue
                # 只取這格用到的視窗
                a0 = max(0, int(cx[xi].min()) - 2); a1 = min(W, int(cx[xi].max()) + 3)
                b0 = max(0, int(cy[yi].min()) - 2); b1 = min(H, int(cy[yi].max()) + 3)
                win = im[b0:b1, a0:a1]
                PY, PXg = np.meshgrid(cy - b0, cx - a0, indexing='ij')
                m = (yi[:, None] & xi[None, :]) & ~got
                for c in range(3):
                    v = map_coordinates(win[..., c], [PY, PXg], order=1, mode='nearest')
                    o[..., c] = np.where(m, np.clip(v, 0, 255).astype(np.uint8), o[..., c])
                got |= m
            valid = got & (o.sum(2) > 6)
            if valid.mean() < 0.02: continue
            # 色彩：同 46.16（線性空間降飽和、暗處往灰拉）
            lin = srgb2lin(o.astype(np.float32))
            CY, CX = np.meshgrid((ppy - py0) / D - 0.5, (ppx - px0) / D - 0.5, indexing='ij')
            lin = lin * np.stack([map_coordinates(corr[..., c], [CY, CX], order=1, mode='nearest') for c in range(3)], -1)
            lu = lin @ lw
            k = 0.3 + 0.6 * np.clip((0.06 - lu) / 0.05, 0, 1)
            lin = lin + (lu[..., None] - lin) * k[..., None]
            o2 = np.clip(np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(np.maximum(lin, 0), 1 / 2.4) - 0.055) * 255 + 0.5, 0, 255).astype(np.uint8)
            o2[~valid] = 0
            f = f'q_{i}_{j}'.replace('-', 'm')
            Image.fromarray(o2).save(os.path.join(out, f + '.jpg'), quality=92)
            n += 1
    meta = os.path.join(SRC, 'src/world/d03Photo17Meta.ts')
    with open(meta, 'w', encoding='utf-8') as f:
        f.write('// 自動產生：tools/d03_detail/nlsc17_tiles.py（國土測繪中心正射影像 z17，政府資料開放授權條款第 1 版）\n')
        f.write(f'export const Q_CELL = {CELL}, Q_T = {T}, Q_G = {G};\n')
        f.write(f'export const Q_I0 = {i0}, Q_J0 = {j0}, Q_NI = {i1 - i0 + 1}, Q_NJ = {j1 - j0 + 1};\n')
        f.write('export const Q_BOX: number[] = ' + json.dumps([round(v, 1) for v in box]) + ';\n')
        f.write('export const Q_GAIN: number[] = ' + json.dumps([gain] * 3) + ';\n')
    print('tiles', n, '->', out)

if __name__ == '__main__':
    main()
