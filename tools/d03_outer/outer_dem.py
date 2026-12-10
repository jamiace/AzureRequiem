# 46.07：第三關外圈（±64.8 km 到 ±194.4 km）細部地形：AWS Terrain Tiles（terrarium z12），遊戲 72 m 一格（和本體同格距、同投影、同 ×2 高度）
#   輸出 /home/user/geo/outer/h72.npy：5401×5401 float32（遊戲高度，公尺；列 = z 由 -194400 往 +194400）
import os, math, urllib.request, numpy as np, concurrent.futures as cf
from PIL import Image
import scipy.ndimage as nd
LAT0, LON0, S = 25.178, 121.410, 2.0
FH, GRID = 194400.0, 72.0
N = int(FH * 2 / GRID) + 1
Z = 12
TMP = '/home/user/geo/outer/terr'
def ll(X, Zw):
    return LAT0 + (-Zw / S) / 111320.0, LON0 + (X / S) / (111320.0 * math.cos(math.radians(LAT0)))
def fetch(xy):
    x, y = xy; p = f'{TMP}/{x}_{y}.png'
    if os.path.exists(p) and os.path.getsize(p) > 0: return
    for k in range(4):
        try:
            with urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png', timeout=60) as r: open(p, 'wb').write(r.read()); return
        except Exception as e: err = e
    print('fail', x, y, err)
g = np.linspace(-FH, FH, N)
lat_r, _ = ll(np.zeros(N), g); _, lon_r = ll(g, np.zeros(N))
n = 2 ** Z
fx = (lon_r + 180) / 360 * n * 256
la = np.radians(lat_r)
fy = (1 - np.log(np.tan(la) + 1 / np.cos(la)) / math.pi) / 2 * n * 256
tx0, tx1 = int(fx.min() // 256), int(fx.max() // 256); ty0, ty1 = int(fy.min() // 256), int(fy.max() // 256)
tiles = [(x, y) for y in range(ty0, ty1 + 1) for x in range(tx0, tx1 + 1)]
print('tiles', len(tiles), flush=True)
with cf.ThreadPoolExecutor(16) as ex: list(ex.map(fetch, tiles))
big = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.float32)
for (x, y) in tiles:
    a = np.asarray(Image.open(f'{TMP}/{x}_{y}.png').convert('RGB')).astype(np.float64)
    big[(y - ty0) * 256:(y - ty0 + 1) * 256, (x - tx0) * 256:(x - tx0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
out = np.zeros((N, N), np.float32)
cx = fx - tx0 * 256 - 0.5
for r0 in range(0, N, 600):
    rows = fy[r0:r0 + 600] - ty0 * 256 - 0.5
    R, C = np.meshgrid(rows, cx, indexing='ij')
    out[r0:r0 + 600] = nd.map_coordinates(big, [R, C], order=1, mode='nearest') * S
np.save('/home/user/geo/outer/h72.npy', out)
print('done', out.min(), out.max(), flush=True)
