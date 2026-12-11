#!/usr/bin/env python3
"""46.56：0.5 m 七處（分區規劃 plan_grid 代碼 0，新竹細部區除外：那裡沿用 _geo/hsinchu 的拼圖）需要的國土測繪中心 PHOTO2 z18 圖磚
→ D:/Azure_Requiem/_geo/z18/t/<row>_<col>.jpg（已有的跳過）。4 條連線、失敗重試，對伺服器客氣一點。
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版），使用者 2026-12-09 授權用於遊戲。"""
import os, math, json, time, urllib.request, concurrent.futures as cf
import numpy as np, scipy.ndimage as nd
import plan
GEO = os.environ.get('Z18_GEO', 'D:/Azure_Requiem/_geo/z18'); T = os.path.join(GEO, 't'); os.makedirs(T, exist_ok=True)
LAT0, LON0 = 25.178, 121.410; KX = 111320 * math.cos(math.radians(LAT0)) * 2; KZ = 222640; Z = 18
def tiles():
    g = plan.grid(); N = plan.N; cx = plan.X0 + (np.arange(N) + 0.5) * plan.G
    a, b, t, nx, nz = plan.DETAIL['hsinchu']; hc = np.zeros((N, N), bool); hc[np.ix_((cx >= b) & (cx < b + t * nz), (cx >= a) & (cx < a + t * nx))] = True
    m = nd.binary_dilation((g == 0) & ~hc, iterations=3)
    r, c = np.nonzero(m); x = cx[c]; z = cx[r]; s = set(); n = 2 ** Z
    for dx in (-50, 0, 50):
        for dz in (-50, 0, 50):
            lon = LON0 + (x + dx) / KX; lat = LAT0 - (z + dz) / KZ
            tx = ((lon + 180) / 360 * n).astype(int); ty = ((1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n).astype(int)
            s |= set(zip(ty.tolist(), tx.tolist()))
    return sorted(s)
def get(rc):
    r, c = rc; p = os.path.join(T, f'{r}_{c}.jpg')
    if os.path.exists(p) and os.path.getsize(p) > 0: return 0
    u = f'https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{Z}/{r}/{c}'
    for k in range(5):
        try:
            d = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'azr-geo-tool/1.0'}), timeout=60).read()
            if d[:2] == b'\xff\xd8': open(p, 'wb').write(d); time.sleep(0.05); return 1
        except Exception: pass
        time.sleep(2 * (k + 1))
    return -1
if __name__ == '__main__':
    jobs = tiles(); json.dump(jobs, open(os.path.join(GEO, 'tiles.json'), 'w'))
    print('tiles', len(jobs), flush=True); t0 = time.time(); res = []
    with cf.ThreadPoolExecutor(4) as ex:
        for i, v in enumerate(ex.map(get, jobs)):
            res.append(v)
            if i % 500 == 0: print(i, round(time.time() - t0), 's', flush=True)
    print('tiles', len(jobs), 'new', res.count(1), 'fail', res.count(-1), round(time.time() - t0), 's', flush=True)
