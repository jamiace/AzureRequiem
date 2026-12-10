#!/usr/bin/env python3
"""46.40：國土測繪中心正射影像 PHOTO2 z18 圖磚（細部區外擴 2 塊）→ <GEO>/nlsc/t/<row>_<col>.jpg，再拼成 mosaic.npy（uint8 memmap）＋mosaic.json（col0,row0）
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版），使用者 2026-12-09 授權用於遊戲。"""
import os, math, json, time, urllib.request, concurrent.futures as cf, numpy as np
from PIL import Image
import cfg
Z = 18; D = os.path.join(cfg.GEO, 'nlsc'); T = os.path.join(D, 't'); os.makedirs(T, exist_ok=True)
def tl(lon, lat):
    n = 2 ** Z; return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
lo0, la1 = cfg.g2ll(cfg.X0, cfg.Z0); lo1, la0 = cfg.g2ll(cfg.X1, cfg.Z1)
a = tl(lo0, la1); b = tl(lo1, la0)
c0, r0, c1, r1 = int(a[0]) - 2, int(a[1]) - 2, int(b[0]) + 2, int(b[1]) + 2
jobs = [(r, c) for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]
def get(rc):
    r, c = rc; p = os.path.join(T, f'{r}_{c}.jpg')
    if os.path.exists(p) and os.path.getsize(p) > 0: return 0
    u = f'https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{Z}/{r}/{c}'
    for k in range(5):
        try:
            d = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'azr-geo-tool/1.0'}), timeout=60).read()
            if d[:2] == b'\xff\xd8': open(p, 'wb').write(d); return 1
        except Exception: pass
        time.sleep(2 * (k + 1))
    return -1
t0 = time.time()
with cf.ThreadPoolExecutor(8) as ex: res = list(ex.map(get, jobs))
print('tiles', len(jobs), 'new', res.count(1), 'fail', res.count(-1), round(time.time() - t0), 's', flush=True)
W, H = (c1 - c0 + 1) * 256, (r1 - r0 + 1) * 256
m = np.lib.format.open_memmap(os.path.join(D, 'mosaic.npy'), mode='w+', dtype=np.uint8, shape=(H, W, 3))
miss = 0
for r, c in jobs:
    p = os.path.join(T, f'{r}_{c}.jpg')
    try: m[(r - r0) * 256:(r - r0 + 1) * 256, (c - c0) * 256:(c - c0 + 1) * 256] = np.asarray(Image.open(p).convert('RGB'))
    except Exception: miss += 1
m.flush()
json.dump({'col0': c0, 'row0': r0, 'cols': c1 - c0 + 1, 'rows': r1 - r0 + 1, 'missing': miss}, open(os.path.join(D, 'mosaic.json'), 'w'))
print('mosaic', W, H, 'missing', miss)
