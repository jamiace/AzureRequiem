"""46.62：台北港（八里）工具共用：遊戲座標換算、tools/d03_port/dump_game.ts 的地面資料、OSM、z17 航照（重取樣到遊戲 4 m 格）。"""
import json, math, os
import numpy as np
from PIL import Image, ImageDraw

GEO = os.environ.get('TP_GEO', 'D:/Azure_Requiem/_geo/taipeiport')
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
PORT_K = 2
def g(lon, lat): return ((lon - LON0) * KX, -(lat - LAT0) * KZ)
def ll(x, z): return (LON0 + x / KX, LAT0 - z / KZ)

class Ground:
    """4 m 格：sd 到岸距離（陸 +、水 −，±127 封頂）、bld 建築、fine 細格港區（高 1.5）、apt 機場鋪面、gh 地面高；格中心 = x0 + (i + 0.5)·step"""
    def __init__(self, geo=GEO):
        b = open(os.path.join(geo, 'game_ground.bin'), 'rb').read()
        nx, nz, x0, z0, st = np.frombuffer(b[:20], np.int32)
        self.nx, self.nz, self.x0, self.z0, self.step = int(nx), int(nz), float(x0), float(z0), float(st)
        n = self.nx * self.nz; o = 20
        self.sd = np.frombuffer(b[o:o + n], np.int8).reshape(self.nz, self.nx).astype(np.float32); o += n
        fl = np.frombuffer(b[o:o + n], np.uint8).reshape(self.nz, self.nx); o += n
        self.gh = np.frombuffer(b[o:o + n * 4], np.float32).reshape(self.nz, self.nx)
        self.bld = (fl & 1) > 0; self.fine = (fl & 2) > 0; self.apt = (fl & 4) > 0
        self.roads = json.load(open(os.path.join(geo, 'game_roads.json'), encoding='utf-8'))
        self._road = None
    def ij(self, x, z):
        return (np.floor((np.asarray(x) - self.x0) / self.step).astype(int), np.floor((np.asarray(z) - self.z0) / self.step).astype(int))
    def xz(self, i, j): return (self.x0 + (i + 0.5) * self.step, self.z0 + (j + 0.5) * self.step)
    def at(self, arr, x, z, fill=0):
        i, j = self.ij(x, z); ok = (i >= 0) & (j >= 0) & (i < self.nx) & (j < self.nz)
        out = np.full(np.shape(i), fill, dtype=arr.dtype); out[ok] = arr[j[ok], i[ok]]; return out
    def road_mask(self, pad=0.0):
        """本體街巷畫成遮罩（線寬 = 2 × (半寬 + pad)）"""
        im = Image.new('L', (self.nx, self.nz), 0); d = ImageDraw.Draw(im)
        for r in self.roads:
            p = r['p']; pts = [((p[k] - self.x0) / self.step, (p[k + 1] - self.z0) / self.step) for k in range(0, len(p), 2)]
            w = max(1, int(round(2 * (r['hw'] + pad) / self.step)))
            d.line(pts, fill=255, width=w)
            rr = (r['hw'] + pad) / self.step
            for (px, pz) in (pts[0], pts[-1]): d.ellipse([px - rr, pz - rr, px + rr, pz + rr], fill=255)
        return np.asarray(im) > 0

def osm():
    return json.load(open(os.path.join(GEO, 'osm.json'), encoding='utf-8'))['elements']
def way_xy(e):
    return [g(p['lon'], p['lat']) for p in e['geometry']]

def poly_mask(G, polys, inset=0.0):
    im = Image.new('L', (G.nx, G.nz), 0); d = ImageDraw.Draw(im)
    for P in polys:
        d.polygon([((x - G.x0) / G.step - 0.5, (z - G.z0) / G.step - 0.5) for x, z in P], fill=255)
    m = np.asarray(im) > 0
    if inset > 0:
        from scipy.ndimage import binary_erosion
        m = binary_erosion(m, iterations=max(1, int(round(inset / G.step))))
    return m

Z = 17; NN = 256 * 2 ** Z
def photo_game(G, cache=True):
    """z17 航照（NLSC，WebMercator）重取樣到遊戲 4 m 格（RGB uint8）；存一份在 _geo（衍生檔）"""
    cp = os.path.join(GEO, 'photo_game4m.npy')
    if cache and os.path.exists(cp):
        a = np.load(cp)
        if a.shape[:2] == (G.nz, G.nx): return a
    import glob
    fs = glob.glob(os.path.join(GEO, 'z17', '*.jpg'))
    rows = sorted({int(os.path.basename(f).split('_')[0]) for f in fs}); cols = sorted({int(os.path.basename(f).split('_')[1][:-4]) for f in fs})
    r0, c0 = rows[0], cols[0]
    mos = np.zeros(((rows[-1] - r0 + 1) * 256, (cols[-1] - c0 + 1) * 256, 3), np.uint8)
    for f in fs:
        r, c = os.path.basename(f)[:-4].split('_'); r, c = int(r), int(c)
        mos[(r - r0) * 256:(r - r0 + 1) * 256, (c - c0) * 256:(c - c0 + 1) * 256] = np.asarray(Image.open(f).convert('RGB'))
    xs = G.x0 + (np.arange(G.nx) + 0.5) * G.step; zs = G.z0 + (np.arange(G.nz) + 0.5) * G.step
    lon = LON0 + xs / KX; lat = LAT0 - zs / KZ
    px = (lon + 180) / 360 * NN - c0 * 256
    py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * NN - r0 * 256
    PX, PY = np.meshgrid(px, py)
    ix = np.clip(np.round(PX - 0.5).astype(int), 0, mos.shape[1] - 1); iy = np.clip(np.round(PY - 0.5).astype(int), 0, mos.shape[0] - 1)
    a = mos[iy, ix]
    out = ((PX < 0) | (PY < 0) | (PX >= mos.shape[1]) | (PY >= mos.shape[0])); a[out] = 0
    if cache: np.save(cp, a)
    return a

def container_pixels(G, ph=None):
    """航照上的貨櫃像素（遊戲 4 m 格）：
       彩度 ≥ 0.28、亮度 ≥ 0.18（貨櫃是飽和的紅、藍、綠、橘；停車場的車多半白、銀、黑，彩度低）、
       排除草木（色相 50～140°，長青的綠貨櫃約 150°）與水色（色相 165～205° 且 3×3 明度起伏小），
       並要求 3×3（12 m）內明度有起伏（貨櫃一排一排、有縫；水面、草地平滑）。
       只算港區陸地：細格港區（高 1.5）、到岸距離 > 0、不是建築。"""
    from scipy.ndimage import uniform_filter
    if ph is None: ph = photo_game(G)
    p = ph.astype(np.float32) / 255
    r, g_, b = p[..., 0], p[..., 1], p[..., 2]
    mx = p.max(-1); mn = p.min(-1); d = np.maximum(mx - mn, 1e-4); sat = (mx - mn) / np.maximum(mx, 1e-3)
    h = np.where(mx == r, ((g_ - b) / d) % 6, np.where(mx == g_, (b - r) / d + 2, (r - g_) / d + 4)) * 60
    lum = 0.3 * r + 0.59 * g_ + 0.11 * b
    sd = np.sqrt(np.maximum(uniform_filter(lum * lum, 3) - uniform_filter(lum, 3) ** 2, 0))
    veg = (h > 50) & (h < 140)
    wat = (h > 165) & (h < 205) & (sd < 0.05)
    m = (sat >= 0.28) & (mx >= 0.18) & ~veg & ~wat & (sd >= 0.03)
    roi = G.fine & (G.sd > 0) & ~G.bld & (ph.sum(-1) > 0) & ~photo_water(G, ph)
    return m & roi, roi

def photo_water(G, ph=None):
    """航照上是水面的地方（遊戲地圖已填海、2024 航照還是海：台北港北側西段）：水色像素在 40 m 方窗內過半"""
    from scipy.ndimage import uniform_filter
    if ph is None: ph = photo_game(G)
    p = ph.astype(np.float32) / 255
    r, g_, b = p[..., 0], p[..., 1], p[..., 2]
    mx = p.max(-1); mn = p.min(-1); d = np.maximum(mx - mn, 1e-4); sat = (mx - mn) / np.maximum(mx, 1e-3)
    h = np.where(mx == r, ((g_ - b) / d) % 6, np.where(mx == g_, (b - r) / d + 2, (r - g_) / d + 4)) * 60
    w = ((h > 155) & (h < 215) & (sat > 0.12)).astype(np.float32)
    return uniform_filter(w, 11) > 0.5
