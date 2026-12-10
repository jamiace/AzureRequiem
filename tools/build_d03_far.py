"""第三關：地圖外圍的遠景地形（第 45.26 版）。
地圖本體只到 ±64.8 km（遊戲座標）；這裡做一圈到 ±194.4 km 的低解析度地形（576 m 一格），沒有建築、只貼衛星圖，
讓台北盆地、陽明山、基隆、桃園一路延伸到地平線，不會在地圖邊緣變成一片海。
  資料：AWS Terrain Tiles（terrarium z10）高程；ESA WorldCover 2021 Sentinel-2 合成影像（CC BY 4.0，用內建縮圖層讀取）。
  輸出：
    assets/terrain/lazy/d03_far.bin   'AZF1' + int32 N + float32 step + int16[N*N]（畫面高度，公尺 ×0.5；-32768 = 不畫）
    assets/terrain/d03/far_sat.jpg    2048²，整個 ±194.4 km 的底色（和 sat.jpg 同樣是反射率 × 2.5 的 sRGB）
    assets/terrain/d03/far_sdf.png    1024²，到海岸的距離（每單位 = 48 m，128 為海岸，陸地為正）
"""
import os, io, math, urllib.request, numpy as np
from PIL import Image
import scipy.ndimage as nd
import rasterio
from rasterio.windows import from_bounds
from rasterio.enums import Resampling

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = os.path.join(ROOT, '.tmp', 'far')
LAT0, LON0 = 25.178, 121.410
S = 2.0
FH = 194400.0; STEP = 576.0; N = int(FH * 2 / STEP) + 1
INNER = 64800.0
Z = 10
SDF_N = 1024; SDF_U = 48.0

def ll_of_world(X, Zw):
    lon = LON0 + X / S / (111320 * math.cos(math.radians(LAT0)))
    lat = LAT0 - Zw / S / 111320
    return lat, lon

def visual(h):
    s = np.clip(h / 8, 0, 1); s = s * s * (3 - 2 * s)
    return np.where(h < 0, np.maximum(-120, 1.5 + h * 1.6), h + 1.5 + 12.5 * s)

def tile(x, y):
    p = os.path.join(TMP, f'{Z}_{x}_{y}.png')
    if not os.path.exists(p):
        with urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png', timeout=60) as r:
            open(p, 'wb').write(r.read())
    a = np.asarray(Image.open(p).convert('RGB')).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

def dem(lat, lon):
    n = 2 ** Z
    fx = (lon + 180) / 360 * n * 256
    fy = (1 - np.log(np.tan(np.radians(lat)) + 1 / np.cos(np.radians(lat))) / math.pi) / 2 * n * 256
    tx0, tx1 = int(fx.min() // 256), int(fx.max() // 256); ty0, ty1 = int(fy.min() // 256), int(fy.max() // 256)
    big = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            big[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tile(tx, ty)
    return nd.map_coordinates(big, [fy - ty0 * 256 - 0.5, fx - tx0 * 256 - 0.5], order=1, mode='nearest')

def s2(W, E, Sb, Nb, res):
    cols = int(round((E - W) / res)); rows = int(round((Nb - Sb) / res))
    out = np.zeros((4, rows, cols), np.float32)
    for la in range(int(math.floor(Sb)), int(math.floor(Nb)) + 1):
        for lo in range(int(math.floor(W)), int(math.floor(E)) + 1):
            t = f'N{la:02d}E{lo:03d}'
            url = f'/vsicurl/https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/{t[:3]}/ESA_WorldCover_10m_2021_v200_{t}_S2RGBNIR.tif'
            cache = os.path.join(TMP, f's2_{t}.npy')
            if os.path.exists(cache):
                a = np.load(cache)
            else:
                try:
                    with rasterio.open(url) as ds:
                        k = int(round(1 / res))
                        a = ds.read(out_shape=(4, k, k), resampling=Resampling.average).astype(np.float32)
                except Exception as e:
                    print('skip', t, str(e)[:80], flush=True); a = np.zeros((4, 1, 1), np.float32)
                np.save(cache, a)
            if a.shape[1] < 2: continue
            k = a.shape[1]
            # 這塊 1°×1° 的左上角 (lo, la+1)
            c0 = int(round((lo - W) / res)); r0 = int(round((Nb - (la + 1)) / res))
            rs0, cs0 = max(0, -r0), max(0, -c0)
            rd0, cd0 = max(0, r0), max(0, c0)
            rr = min(k - rs0, rows - rd0); cc = min(k - cs0, cols - cd0)
            if rr > 0 and cc > 0:
                out[:, rd0:rd0 + rr, cd0:cd0 + cc] = a[:, rs0:rs0 + rr, cs0:cs0 + cc]
            print(t, flush=True)
    return out

def main():
    os.makedirs(TMP, exist_ok=True)
    g = np.linspace(-FH, FH, N)
    X, Zw = np.meshgrid(g, g)
    lat, lon = ll_of_world(X, Zw)
    W, E = lon.min() - 0.01, lon.max() + 0.01; Sb, Nb = lat.min() - 0.01, lat.max() + 0.01
    res = 1 / 1200.0
    img = s2(W, E, Sb, Nb, res)
    rows, cols = img.shape[1:]
    def samp(band, la, lo, order=1):
        return nd.map_coordinates(band, [(Nb - la) / res - 0.5, (lo - W) / res - 0.5], order=order, mode='nearest')
    # 海陸：S2 近紅外 < 0.06 或沒資料 → 水；再配合高程（高於 30 m 一定是陸地）
    nod = img[3] <= 0
    wat = nod | (img[3] < 600)
    wat = nd.binary_opening(wat, iterations=1) | nod
    # ---- 距離場（海岸平順）
    sg = (np.arange(SDF_N) + 0.5) / SDF_N * 2 * FH - FH
    SX, SZ = np.meshgrid(sg, sg)
    sla, slo = ll_of_world(SX, SZ)
    hs = dem(sla, slo)
    # 以 4 倍超取樣算水面比例
    acc = np.zeros_like(SX)
    for dy in (-0.375, -0.125, 0.125, 0.375):
        for dx in (-0.375, -0.125, 0.125, 0.375):
            la2, lo2 = ll_of_world(SX + dx * 2 * FH / SDF_N, SZ + dy * 2 * FH / SDF_N)
            acc += samp(wat.astype(np.float32), la2, lo2)
    wf = acc / 16
    land = (wf < 0.5) & (hs > -5) | (hs > 30)
    land = nd.binary_opening(land, iterations=1)
    lab, nl = nd.label(land); sz = nd.sum(land, lab, range(1, nl + 1))
    land = np.isin(lab, 1 + np.nonzero(sz >= 3)[0])
    land = nd.binary_fill_holes(land)   # 內陸的水庫、湖不挖洞（遠景只要陸地輪廓）
    px = 2 * FH / SDF_N
    d = np.where(land, nd.distance_transform_edt(land), -nd.distance_transform_edt(~land)) * px
    d = nd.gaussian_filter(d, 0.8)
    q = np.clip(np.round(d / SDF_U + 128), 0, 255).astype(np.uint8)
    Image.fromarray(q).save(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'far_sdf.png'), optimize=True)
    # ---- 高度網格
    h = dem(lat, lon) * S
    sdf_v = nd.map_coordinates(d, [(Zw + FH) / px - 0.5, (X + FH) / px - 0.5], order=1, mode='nearest')
    # 【提案】遠景離鏡頭 60 km 以上，深度精度只剩幾十公尺：陸地最低 6 m、海岸外一圈的海上格點也抬到 6 m（由距離場裁出岸線），
    # 不會和海面搶深度而閃爍；576 m 一格的網格上看不出這 6 m
    y = np.maximum(visual(h), 6.0)
    RIM = 6.0
    y = np.where(sdf_v > 0, y, RIM)
    keep = sdf_v > -STEP * 1.6
    inner = (np.abs(X) < INNER - STEP * 1.01) & (np.abs(Zw) < INNER - STEP * 1.01)
    keep &= ~inner
    # 與地圖本體重疊的那一圈往下壓，藏在本體底下（不留縫）
    ov = (np.abs(X) < INNER - 1) & (np.abs(Zw) < INNER - 1)
    y = np.where(ov, y - 25.0, y)
    q16 = np.where(keep, np.clip(np.round(y * 2), -32000, 32000), -32768).astype('<i2')
    with open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_far.bin'), 'wb') as f:
        f.write(b'AZF1'); f.write(np.array([N], '<i4').tobytes()); f.write(np.array([STEP], '<f4').tobytes()); f.write(q16.tobytes())
    print('far grid', N, 'kept', int(keep.sum()), flush=True)
    # ---- 底色
    SN = 2048
    cg = (np.arange(SN) + 0.5) / SN * 2 * FH - FH
    CX, CZ = np.meshgrid(cg, cg)
    cla, clo = ll_of_world(CX, CZ)
    rgb = np.stack([samp(img[i], cla, clo) for i in range(3)], -1) / 10000.0
    cl_land = nd.map_coordinates(land.astype(np.float32), [(CZ + FH) / px - 0.5, (CX + FH) / px - 0.5], order=1) > 0.5
    good = cl_land & (rgb.sum(-1) > 0)
    # 海面與沒資料處：用最近的陸地顏色填（貼圖放大縮小時岸邊不會滲出藍色）
    idx = nd.distance_transform_edt(~good, return_distances=False, return_indices=True)
    rgb = rgb[idx[0], idx[1]]
    enc = np.clip(rgb * 2.5, 0, 1) ** (1 / 2.2)
    Image.fromarray(np.round(enc * 255).astype(np.uint8)).save(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'far_sat.jpg'), quality=84, optimize=True)
    Image.fromarray(np.round(enc[::4, ::4] * 255).astype(np.uint8)).save(os.path.join(TMP, 'far_prev.jpg'))
    Image.fromarray(q[::2, ::2]).save(os.path.join(TMP, 'far_sdf_prev.png'))
    print('done', [os.path.getsize(os.path.join(ROOT, 'assets', 'terrain', p)) for p in ('lazy/d03_far.bin', 'd03/far_sat.jpg', 'd03/far_sdf.png')])

if __name__ == '__main__':
    main()
