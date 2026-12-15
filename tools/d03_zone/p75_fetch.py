#!/usr/bin/env python3
"""⑦乙案：下載 p75_tiles.py 列的國土測繪中心 PHOTO2 圖磚（z18、z17）→ <資料夾>/<z>/<row>_<col>.jpg（已有的跳過）。
  用 curl（本機 Python 的 TLS 驗不過 NLSC 的憑證鏈）；4 條連線、每張之後停 0.05 秒、失敗重試；一般 User-Agent，不帶任何個人資料。
資料來源：內政部國土測繪中心（政府資料開放授權條款第 1 版）。用法：python -I p75_fetch.py <資料夾>（裡面要有 tiles.json）"""
import os, sys, json, time, subprocess, concurrent.futures as cf
D = sys.argv[1]; J = json.load(open(os.path.join(D, 'tiles.json')))
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
def get(job):
    z, r, c = job; p = os.path.join(D, str(z), f'{r}_{c}.jpg')
    if os.path.exists(p) and os.path.getsize(p) > 0: return 0
    u = f'https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{r}/{c}'
    for k in range(5):
        try:
            d = subprocess.run(['curl', '-s', '-f', '--max-time', '60', '-A', UA, u], capture_output=True).stdout
            if d[:2] == b'\xff\xd8': open(p, 'wb').write(d); time.sleep(0.05); return 1
            if d[:4] == b'\x89PNG': open(p[:-4] + '.png', 'wb').write(d); open(p, 'wb').write(b''); return 2
        except Exception: pass
        time.sleep(2 * (k + 1))
    return -1
jobs = [(18, r, c) for r, c in J['z18']] + [(17, r, c) for r, c in J['z17']]
for z in (17, 18): os.makedirs(os.path.join(D, str(z)), exist_ok=True)
t0 = time.time(); res = []
with cf.ThreadPoolExecutor(4) as ex:
    for i, v in enumerate(ex.map(get, jobs)):
        res.append(v)
        if i % 500 == 0: print(i, round(time.time() - t0), 's', flush=True)
print('共', len(jobs), '新下載', res.count(1), 'png', res.count(2), '失敗', res.count(-1), round(time.time() - t0), 's', flush=True)
