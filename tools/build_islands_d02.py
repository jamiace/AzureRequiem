"""第二關地圖（第 43.08 版）：開闊海域＋零星小島與礁岩。
用 AWS Terrain Tiles（terrarium，公開高程資料：SRTM、GMTED、ETOPO1 等）取真實小島的地形，
依各自的水平倍率縮放成遊戲的大小，輸出 assets/terrain/islands_d02.bin 與 src/world/islandData_d02.ts。
格式和第一關（islands.bin）相同：每格 uint16 = (高度 − z0) × 10，z0 = −100。
"""
import io, json, math, os, sys, urllib.request
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, '.tmp', 'terrarium')
Z0 = -100.0
GRID = 40.0          # 遊戲裡的格距（公尺）
EXT = 1.75           # 和 terrain.ts 的 ISLAND_EXTENT 一樣：b = r × 1.75

# name, lat, lon, 水平倍率, r（遊戲公尺）, 遊戲座標（x 東、z 南；公尺）, seed, zoom
ISL = [
    ('Lord Howe Island（澳洲）', -31.553, 159.083, 1.0, 5200, (-25000, 15000), 111, 12),
    ('Boreray, St Kilda（蘇格蘭）', 57.8700, -8.4900, 2.0, 1600, (-17000, 34000), 123, 14),
    ('Hirta, St Kilda（蘇格蘭）', 57.8135, -8.5830, 1.6, 2600, (12000, -30000), 137, 13),
    ('Pitcairn（南太平洋）', -25.0670, -130.1010, 1.6, 2400, (30000, 22000), 141, 13),
    ('Malpelo（哥倫比亞）', 4.0000, -81.6070, 2.0, 1700, (2000, 5000), 153, 14),
    ('Redonda（加勒比海）', 16.9380, -62.3460, 2.0, 1500, (40000, -10000), 167, 14),
]


# 假陸地門檻（公尺）：St Kilda、Malpelo 周圍有一大片 5～25 m 的假平台，門檻要拉高；其餘 3 m
TH = {'Boreray, St Kilda': 30.0, 'Hirta, St Kilda': 75.0, 'Malpelo': 30.0}


def tile(z, x, y):
    os.makedirs(CACHE, exist_ok=True)
    p = os.path.join(CACHE, f'{z}_{x}_{y}.png')
    if not os.path.exists(p):
        url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
        with urllib.request.urlopen(url, timeout=60) as r:
            open(p, 'wb').write(r.read())
    a = np.asarray(Image.open(p).convert('RGB')).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def lonlat_to_px(lon, lat, z):
    n = 2 ** z * 256
    x = (lon + 180) / 360 * n
    s = np.sin(np.radians(lat))
    y = (0.5 - np.log((1 + s) / (1 - s)) / (4 * math.pi)) * n
    return x, y


def sample_grid(lat0, lon0, scale, b, n, z):
    # 遊戲格點 → 實際經緯度
    g = np.linspace(-b, b, n)
    dx, dz = np.meshgrid(g, g)                     # [iz, ix]
    north = -dz / scale; east = dx / scale
    lat = lat0 + north / 111320.0
    lon = lon0 + east / (111320.0 * math.cos(math.radians(lat0)))
    px, py = lonlat_to_px(lon, lat, z)
    tx0, ty0 = int(px.min() // 256), int(py.min() // 256)
    tx1, ty1 = int(px.max() // 256), int(py.max() // 256)
    mosaic = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            mosaic[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tile(z, tx, ty)
    fx = px - tx0 * 256 - 0.5; fy = py - ty0 * 256 - 0.5
    ix = np.clip(np.floor(fx).astype(int), 0, mosaic.shape[1] - 2); iy = np.clip(np.floor(fy).astype(int), 0, mosaic.shape[0] - 2)
    ux = np.clip(fx - ix, 0, 1); uy = np.clip(fy - iy, 0, 1)
    a = mosaic[iy, ix]; bb = mosaic[iy, ix + 1]; c = mosaic[iy + 1, ix]; d = mosaic[iy + 1, ix + 1]
    h = a * (1 - ux) * (1 - uy) + bb * ux * (1 - uy) + c * (1 - ux) * uy + d * ux * uy
    return h


def clean(h, th=3.0):
    """公開資料在小島周圍常有一大片 0～幾公尺的假陸地（海底資料缺漏、不同來源的拼接框）。
    只保留「含 40 m 以上高地」的陸塊（> 3 m 的連通區），其餘一律當海，從海岸線往外照距離平順地變深。"""
    import scipy.ndimage as nd
    lab, n = nd.label(h > th)
    keep = np.zeros(h.shape, bool)
    for i in range(1, n + 1):
        m = lab == i
        if h[m].max() > 40:
            keep |= m
    keep = nd.binary_fill_holes(keep)
    if th > 3:      # 門檻比較高的島：海岸往外放寬一格，海岸的坡度接得上
        keep = nd.binary_dilation(keep, iterations=1) & (h > 1)
    d = nd.distance_transform_edt(~keep) * GRID
    sea = -np.minimum(-Z0, 4 + d * 0.35)
    return np.where(keep, np.maximum(h, 1.0), sea)


def main():
    out, idx, off = [], [], 0
    for name, lat, lon, sc, r, pos, seed, z in ISL:
        b = r * EXT
        n = int(round(2 * b / GRID)) + 1
        h = sample_grid(lat, lon, sc, b, n, z)
        # 高度圖邊緣一圈平滑地壓到海底（不在邊界留下斷崖）
        e = np.minimum.reduce([np.arange(n)[None, :].repeat(n, 0), np.arange(n)[::-1][None, :].repeat(n, 0),
                               np.arange(n)[:, None].repeat(n, 1), np.arange(n)[::-1][:, None].repeat(n, 1)])
        k = np.clip(e / (n * 0.08), 0, 1)
        h = clean(h, TH.get(name.split('（')[0], 3.0))
        h = h * k + Z0 * (1 - k)
        h = np.clip(h, Z0, 6000)
        u = np.round((h - Z0) * 10).astype('<u2')
        out.append(u.reshape(-1))
        peak = float(round(h.max(), 1))
        land = float((h > 0).sum() * (GRID ** 2) / 1e6)
        print(f'{name}: n={n} b={b:.0f} peak={peak} m, land={land:.2f} km² (遊戲)', flush=True)
        idx.append({'n': n, 'b': b, 'off': off, 'peak': peak, 'z0': Z0, 'name': name, 'x': pos[0], 'z': pos[1], 'r': r, 'seed': seed})
        off += n * n
    data = np.concatenate(out)
    open(os.path.join(ROOT, 'assets', 'terrain', 'islands_d02.bin'), 'wb').write(data.tobytes())
    ts = ['/** 由 tools/build_islands_d02.py 產生（第 43.08 版）：第二關地圖（開闊海域＋零星小島與礁岩）的島嶼與高度圖索引。不要手動修改。',
          ' *  x、z = 遊戲座標（x 東、z 南），r = 範圍（高度圖涵蓋中心 ±r × 1.75）。地形資料：AWS Terrain Tiles（SRTM、GMTED、ETOPO1 等公開資料） */',
          "import type { IslandHM } from './islandData';",
          'export const ISLAND_HM_D02: (IslandHM & { x: number; z: number; r: number; seed: number })[] = ' + json.dumps(idx, ensure_ascii=False, indent=1) + ';', '']
    open(os.path.join(ROOT, 'src', 'world', 'islandData_d02.ts'), 'w', encoding='utf8').write('\n'.join(ts))
    print('bytes', data.nbytes)


if __name__ == '__main__':
    main()
