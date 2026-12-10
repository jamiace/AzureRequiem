"""第三關地圖（第 45.25 版）：新北市淡水區・八里區一帶的真實地形，水平與高度都放大 2 倍。
地形資料：AWS Terrain Tiles（terrarium z12，公開高程資料：SRTM、GMTED、ETOPO1 等）。
整張地圖是一個共用格點（格距 GRID 公尺），切成 TILE×TILE 格一塊（每塊當作一座「島」，格式和第一、二關的 islands.bin 相同：
每格 uint16 = (高度 − z0) × 10，z0 = −100）。相鄰兩塊共用邊上那一排格點，接縫處的高度完全一致。
全部是海（附近沒有陸地）的塊不輸出（地圖外與這些地方一律是海底 SEA_FLOOR）。
輸出 assets/terrain/islands_d03.bin 與 src/world/islandData_d03.ts。
"""
import json, math, os
import numpy as np
import scipy.ndimage as nd
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, '.tmp', 'terrarium')
Z = 12
Z0 = -100.0
SCALE_H = 2.0          # 水平放大
SCALE_V = 2.0          # 高度放大【提案】
LAT0, LON0 = 25.178, 121.410   # 地圖中心＝淡水河口
GRID = 72.0            # 遊戲格距（公尺）
TILE = 200             # 每塊 200 格（14.4 km）
NT = 9                 # 9 × 9 塊：涵蓋 ±64.8 km（作戰區 ±50 km 之外再多一圈，地平線不會是空的）
EDGE_FADE = 0.0        # 第 45.26 版：外圍改接遠景地形（tools/build_d03_far.py），地圖邊緣不再壓到海底（0 = 不壓）
# 港口細格（台北港＋淡水河口）：岸線、港池、防波堤用 OpenStreetMap 圖上的水域抽出（約 4.3 m 解析度），存成 16 m 一格的細高度圖
OSM_Z = 15
OSM_BOX = (27428, 14012, 27439, 14019)   # z15 圖磚範圍（含）：約北緯 25.135～25.205、東經 121.344～121.455（西邊要涵蓋整個台北港）
FINE = 18.0            # 港口細格的格距（遊戲公尺；粗格 72 m 的 1/4，格點對齊）
FINE_MARGIN = 400.0    # 細格邊緣這一圈和粗格完全一樣（接縫無高低差）
BEACH_H = 1.2          # 港口細格裡的沙灘（和碼頭差 0.3 m，著色時用這個高度分辨）
PORT_X_MAX = -3000.0   # 台北港的範圍（x 小於這個值；以東是挖子尾、八里左岸、河岸的低地，不是港區）
LOWLAND_H = 1.8        # 港口細格裡其他低窪的岸邊（溼地、河岸），照地表資料上色
PORT_LAND_H = 1.5      # 填海地、碼頭、防波堤的高度（畫面上約 4 m；不跟著地形放大，配合真實尺寸的船與建築）
HARBOR_DEPTH = -16.0   # 港池、河道水深
RIVER_DEPTH = -6.0     # 地表資料裡的河流、水塘（低地才挖）
WC_FILE = 'ESA_WorldCover_10m_2021_v200_N24E120_Map.tif'   # ESA WorldCover 10 m（CC BY 4.0）



def tile(x, y):
    p = os.path.join(CACHE, f'{Z}_{x}_{y}.png')
    if not os.path.exists(p):
        import urllib.request
        with urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png', timeout=60) as r:
            open(p, 'wb').write(r.read())
    a = np.asarray(Image.open(p).convert('RGB')).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def world_grid():
    N = NT * TILE + 1
    half = NT * TILE * GRID / 2
    g = np.linspace(-half, half, N)
    X, Zs = np.meshgrid(g, g)                     # [iz, ix]；x 東、z 南
    north = -Zs / SCALE_H; east = X / SCALE_H
    lat = LAT0 + north / 111320.0
    lon = LON0 + east / (111320.0 * math.cos(math.radians(LAT0)))
    n = 2 ** Z * 256
    px = (lon + 180) / 360 * n
    s = np.sin(np.radians(lat))
    py = (0.5 - np.log((1 + s) / (1 - s)) / (4 * math.pi)) * n
    tx0, ty0 = int(px.min() // 256), int(py.min() // 256)
    tx1, ty1 = int(px.max() // 256), int(py.max() // 256)
    mosaic = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            mosaic[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tile(tx, ty)
    fx = px - tx0 * 256 - 0.5; fy = py - ty0 * 256 - 0.5
    ix = np.clip(np.floor(fx).astype(int), 0, mosaic.shape[1] - 2); iy = np.clip(np.floor(fy).astype(int), 0, mosaic.shape[0] - 2)
    ux = np.clip(fx - ix, 0, 1); uy = np.clip(fy - iy, 0, 1)
    a = mosaic[iy, ix]; b = mosaic[iy, ix + 1]; c = mosaic[iy + 1, ix]; d = mosaic[iy + 1, ix + 1]
    h = a * (1 - ux) * (1 - uy) + b * ux * (1 - uy) + c * (1 - ux) * uy + d * ux * uy
    return h, half, N


def ll_of_world(X, Zs):
    north = -Zs / SCALE_H; east = X / SCALE_H
    lat = LAT0 + north / 111320.0
    lon = LON0 + east / (111320.0 * math.cos(math.radians(LAT0)))
    return lat, lon


def worldcover(lat, lon):
    """每個遊戲格點周圍（約 36 m 見方）各類地表的比例：建成區、樹林、農地、草地與灌叢、裸地、水域。"""
    import tifffile
    p = os.path.join(ROOT, '.tmp', 'worldcover', WC_FILE)
    if not os.path.exists(p):
        import urllib.request
        os.makedirs(os.path.dirname(p), exist_ok=True)
        urllib.request.urlretrieve('https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/' + WC_FILE, p)
    page = tifffile.TiffFile(p).pages[0]
    res = 3.0 / page.shape[0]
    r0 = int((27 - lat.max()) / res) - 8; r1 = int((27 - lat.min()) / res) + 8
    c0 = int((lon.min() - 120) / res) - 8; c1 = int((lon.max() - 120) / res) + 8
    a = page.asarray()[r0:r1, c0:c1]
    rr = (27 - lat) / res - r0; cc = (lon - 120) / res - c0
    out = {}
    for name, cls in (('built', (50,)), ('tree', (10,)), ('crop', (40,)), ('grass', (20, 30)), ('bare', (60,)), ('water', (80, 90, 95))):
        m = np.isin(a, cls).astype(np.float32)
        m = nd.uniform_filter(m, size=4)
        out[name] = nd.map_coordinates(m, [rr, cc], order=1, mode='nearest')
    return out


def osm_land():
    """OpenStreetMap 圖磚（z15）的水域顏色 → 陸地遮罩（True = 陸地）。回傳 (遮罩, 經緯度換算函式)。"""
    x0, y0, x1, y1 = OSM_BOX
    W = (x1 - x0 + 1) * 256; H = (y1 - y0 + 1) * 256
    im = np.zeros((H, W, 3), np.int32)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            p = os.path.join(ROOT, '.tmp', 'osm', f'{OSM_Z}_{x}_{y}.png')
            if not os.path.exists(p):
                import urllib.request
                r = urllib.request.Request(f'https://tile.openstreetmap.org/{OSM_Z}/{x}/{y}.png', headers={'User-Agent': 'AzureRequiem-leveldesign/1.0 (personal game project)'})
                open(p, 'wb').write(urllib.request.urlopen(r, timeout=30).read())
            im[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = np.asarray(Image.open(p).convert('RGB'))
    water = (np.abs(im - np.array([170, 211, 223])).sum(-1) < 18) | ((im[..., 2] > im[..., 0] + 25) & (im[..., 2] > 150))
    land = ~water
    # 淡江大橋：圖上是一條跨過河口的白線，不是陸地。河口那一塊用形態學開運算把細長的線拿掉
    bx0, bx1, by0, by1 = 1360 + 512, 1560 + 512, 360 + 256, 690 + 256      # 淡江大橋一帶（OSM_BOX 原點往西兩欄、往北一列，座標跟著平移）
    road = (np.abs(im - np.array([249, 178, 156])).sum(-1) < 60) | (np.abs(im - np.array([232, 146, 162])).sum(-1) < 60)
    land[by0:by1, bx0:bx1] &= ~nd.binary_dilation(road[by0:by1, bx0:bx1], iterations=2)
    sub = land[by0:by1, bx0:bx1]
    land[by0:by1, bx0:bx1] = nd.binary_opening(sub, structure=np.ones((13, 13)))
    # 水面上的文字、小標記：小塊又不細長的「陸地」當成水
    lab, n = nd.label(land)
    sz = nd.sum(np.ones_like(lab), lab, range(1, n + 1)); sl = nd.find_objects(lab)
    keep = np.zeros(n + 1, bool)
    for i, (sli, ss) in enumerate(zip(sl, sz), 1):
        if ss > 3000 or max(sli[0].stop - sli[0].start, sli[1].stop - sli[1].start) > 60: keep[i] = True
    land = keep[lab]
    # 陸地上的小水溝、小水塘：不挖（只保留大片的水：海、河、港池）
    wl, wn = nd.label(~land); wsz = nd.sum(np.ones_like(wl), wl, range(1, wn + 1))
    small = np.zeros(wn + 1, bool); small[1:] = wsz < 6000
    land |= small[wl]
    # 沙灘（黃沙色、成片；細長的公路用開運算拿掉）
    beach = (im[..., 0] > 235) & (im[..., 1] > 215) & (im[..., 2] < 200) & (im[..., 0] - im[..., 2] > 40)
    beach = nd.binary_opening(beach, structure=np.ones((9, 9))) & land
    n2 = 2 ** OSM_Z * 256
    def to_px(lat, lon):
        px = (lon + 180) / 360 * n2 - x0 * 256
        s = np.sin(np.radians(lat)); py = (0.5 - np.log((1 + s) / (1 - s)) / (4 * math.pi)) * n2 - y0 * 256
        return px, py
    def px_to_ll(px, py):
        lon = (px + x0 * 256) / n2 * 360 - 180
        y = 0.5 - (py + y0 * 256) / n2; lat = np.degrees(2 * np.arctan(np.exp(y * 2 * math.pi)) - math.pi / 2)
        return lat, lon
    return land, beach, to_px, px_to_ll


def world_of_ll(lat, lon):
    north = (lat - LAT0) * 111320.0; east = (lon - LON0) * 111320.0 * math.cos(math.radians(LAT0))
    return east * SCALE_H, -north * SCALE_H


def main():
    h, half, N = world_grid()
    h = h * SCALE_V
    land = h > 0.5
    h = np.where(land, np.maximum(h, 1.0), np.minimum(h, -2.0))
    g0 = np.linspace(-half, half, N)
    GX, GZ = np.meshgrid(g0, g0)
    lat, lon = ll_of_world(GX, GZ)
    wc = worldcover(lat, lon)
    # 河流、水塘：地表資料是水、而且在低地（畫面上的高度 60 m 以下）才挖成水道（山上的水庫不挖）
    riv = (wc['water'] > 0.5) & (h > 0) & (h < 60)
    riv = nd.binary_opening(riv, iterations=1)
    h = np.where(riv, RIVER_DEPTH, h)
    # 第 45.28 版：內陸的低窪地（高程資料 0.5 m 以下、但和海不相連、地表資料也不是水）一律當陸地。
    #   台北盆地、關渡平原有些格點的高程在 0 附近（資料雜訊），原本變成 -2 m，高空往下看會破出一塊一塊的水面（導演：低於水面也不能露出水）。
    #   相連的判斷不經過剛挖的河道（河道會把兩旁的低窪地都接到海）；真正的河流、水塘（地表資料是水）保留。
    lab, _ = nd.label((h < 0.5) & ~riv)
    edge_ids = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    big = np.bincount(lab.ravel()); sea_ids = set(edge_ids.tolist()) | set(np.nonzero(big > 200000)[0].tolist())
    pit = (lab > 0) & ~np.isin(lab, list(sea_ids)) & (wc['water'] < 0.5)
    print('inland pits filled', int(pit.sum()))
    h = np.where(pit, np.maximum(h, 1.0), h)
    np.save(os.path.join(ROOT, '.tmp', 'd03_wc.npy'), np.stack([wc[k] for k in ('built', 'tree', 'crop', 'grass', 'bare', 'water')]).astype(np.float16))
    # 地圖最外圍漸漸壓到海底
    g = np.linspace(-half, half, N)
    X, Zs = np.meshgrid(g, g)
    e = half - np.maximum(np.abs(X), np.abs(Zs))
    k = np.clip(e / EDGE_FADE, 0, 1) if EDGE_FADE > 0 else np.ones_like(e); k = k * k * (3 - 2 * k)
    h = h * k + Z0 * (1 - k)
    h = np.clip(h, Z0, 6000)
    # ---- 港口細格（台北港＋淡水河口）
    olm, obeach, to_px, px_to_ll = osm_land()
    Ho, Wo = olm.shape
    la_a, lo_a = px_to_ll(np.array([0.0, Wo]), np.array([0.0, Ho]))
    wx_a, wz_a = world_of_ll(la_a, lo_a)           # 圖的左上、右下 → 遊戲座標
    gx0 = math.ceil((min(wx_a) + half) / GRID) + 1; gx1 = math.floor((max(wx_a) + half) / GRID) - 1
    gz0 = math.ceil((min(wz_a) + half) / GRID) + 1; gz1 = math.floor((max(wz_a) + half) / GRID) - 1
    k4 = int(round(GRID / FINE))
    fnx = (gx1 - gx0) * k4 + 1; fnz = (gz1 - gz0) * k4 + 1
    fx0 = -half + gx0 * GRID; fz0 = -half + gz0 * GRID
    fxs = fx0 + np.arange(fnx) * FINE; fzs = fz0 + np.arange(fnz) * FINE
    FX, FZ = np.meshgrid(fxs, fzs)
    base = nd.map_coordinates(h, [(FZ + half) / GRID, (FX + half) / GRID], order=1)
    fla, flo = ll_of_world(FX, FZ)
    opx, opy = to_px(fla, flo)
    # 陸地比例（OSM 遮罩先依 18 m 的格子大小做平均，再內插）：斜的岸線是平順的斜線，不是 18 m 一階的鋸齒
    olf = nd.uniform_filter(olm.astype(np.float32), size=5)
    frac = nd.map_coordinates(olf, [np.clip(opy, 0, Ho - 1), np.clip(opx, 0, Wo - 1)], order=1)
    ol = frac > 0.5
    ol |= base > 6.0      # 高程資料明確是陸地（畫面上 6 m 以上）的地方不挖（地圖上橋頭的道路被當成水挖掉的缺口）
    mod = base.copy()
    ob = obeach[np.clip(opy.astype(int), 0, Ho - 1), np.clip(opx.astype(int), 0, Wo - 1)]
    inport = FX < PORT_X_MAX
    mod = np.where(ol & (base < PORT_LAND_H), np.where(ob, BEACH_H, np.where(inport, PORT_LAND_H, LOWLAND_H)), mod)        # 填海地、碼頭、防波堤（只有台北港 1.5 m，著色時當成港區）；其餘低窪的岸邊 1.8 m；沙灘 1.2 m
    mod = np.where(~ol, np.minimum(base, HARBOR_DEPTH * np.where(base > -2, 1.0, 0.0) + np.minimum(base, -2) * np.where(base > -2, 0.0, 1.0)), mod)
    mod = np.where(~ol, np.minimum(mod, -8.0), mod)
    # 岸邊（陸地比例 0.3～0.7）：高度照比例內插，岸線落在格子之間的正確位置
    edge = (frac > 0.25) & (frac < 0.75) & (base < PORT_LAND_H)
    k = np.clip((frac - 0.25) / 0.5, 0, 1)
    mod = np.where(edge, PORT_LAND_H * k + (-8.0) * (1 - k), mod)
    ed = np.minimum.reduce([FX - fx0, fxs[-1] - FX, FZ - fz0, fzs[-1] - FZ])
    wgt = np.clip((ed - 60.0) / (FINE_MARGIN - 60.0), 0, 1)
    fine = base * (1 - wgt) + mod * wgt
    # 粗格裡和細格重疊的格點改成細格的值（雷達、遠景、碰撞的備援都一致）
    h[gz0:gz1 + 1, gx0:gx1 + 1] = fine[::k4, ::k4]
    uf = np.round((np.clip(fine, Z0, 6000) - Z0) * 10).astype('<u2')
    open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_fine.bin'), 'wb').write(uf.tobytes())
    fine_meta = {'x0': fx0, 'z0': fz0, 'nx': fnx, 'nz': fnz, 'step': FINE, 'gx0': gx0, 'gz0': gz0, 'gx1': gx1, 'gz1': gz1}
    np.save(os.path.join(ROOT, '.tmp', 'd03_fine.npy'), fine.astype(np.float32))
    # 地表：每格 2 位元組 [建成區 4 位元 | 樹林 4 位元] [農地 4 位元 | 草地 4 位元]
    q = lambda a: np.clip(np.round(a * 15), 0, 15).astype(np.uint8)
    cov0 = (q(wc['built']) << 4) | q(wc['tree']); cov1 = (q(wc['crop']) << 4) | q(wc['grass'])
    out, idx, off = [], [], 0
    cov_out = []
    for tz in range(NT):
        for tx in range(NT):
            sub = h[tz * TILE: tz * TILE + TILE + 1, tx * TILE: tx * TILE + TILE + 1]
            if sub.max() < 0.5:      # 沒有陸地的塊不輸出（那裡一律當作海底 SEA_FLOOR）
                continue
            n = TILE + 1
            b = TILE * GRID / 2
            cx = -half + (tx * TILE + TILE / 2) * GRID
            cz = -half + (tz * TILE + TILE / 2) * GRID
            u = np.round((sub - Z0) * 10).astype('<u2')
            out.append(u.reshape(-1))
            c0 = cov0[tz * TILE: tz * TILE + TILE + 1, tx * TILE: tx * TILE + TILE + 1]; c1 = cov1[tz * TILE: tz * TILE + TILE + 1, tx * TILE: tx * TILE + TILE + 1]
            cov_out.append(np.stack([c0, c1], -1).reshape(-1))
            peak = float(round(max(1.0, sub.max()), 1))
            idx.append({'n': n, 'b': b, 'off': off, 'peak': peak, 'z0': Z0, 'name': f'淡水・八里 {tx},{tz}',
                        'x': round(cx, 1), 'z': round(cz, 1), 'r': round(b / 1.75, 3), 'seed': 300 + tz * NT + tx, 'tx': tx, 'tz': tz})
            off += n * n
    data = np.concatenate(out)
    open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'islands_d03.bin'), 'wb').write(data.tobytes())
    open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_cover.bin'), 'wb').write(np.concatenate(cov_out).tobytes())
    meta = {'grid': GRID, 'tile': TILE, 'nt': NT, 'half': half, 'scaleH': SCALE_H, 'scaleV': SCALE_V, 'lat0': LAT0, 'lon0': LON0, 'fine': fine_meta}
    ts = ['/** 由 tools/build_map_d03.py 產生（第 45.25 版）：第三關地圖（新北市淡水區・八里區一帶，真實地形放大 2 倍）的地形分塊索引。不要手動修改。',
          ' *  每塊是共用格點上的一個方塊（tx、tz = 第幾塊），x、z = 塊中心的遊戲座標（x 東、z 南），r = b ÷ 1.75。地形資料：AWS Terrain Tiles（SRTM、GMTED、ETOPO1 等公開資料） */',
          "import type { IslandHM } from './islandData';",
          'export const D03_META = ' + json.dumps(meta) + ';',
          'export const ISLAND_HM_D03: (IslandHM & { x: number; z: number; r: number; seed: number; tx: number; tz: number })[] = ' + json.dumps(idx, ensure_ascii=False) + ';', '']
    open(os.path.join(ROOT, 'src', 'world', 'islandData_d03.ts'), 'w', encoding='utf8').write('\n'.join(ts))
    np.save(os.path.join(ROOT, '.tmp', 'd03_height.npy'), h.astype(np.float32))
    print('tiles', len(idx), 'bytes', data.nbytes, 'peak', h.max(), 'N', N, 'fine', fnx, fnz, uf.nbytes)


if __name__ == '__main__':
    main()
