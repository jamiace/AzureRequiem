#!/usr/bin/env python3
"""
第 45.28 版（導演：觀音山隧道必須挖空進得去，道路不能中斷）：第三關的道路隧道。
  資料：Overture Maps 的道路（.tmp/geo/segments.parquet）裡名稱是「觀音山隧道」、標成 is_tunnel 的區段（台 64 八里新店線，南北兩管）。
  產生 src/world/d03Tunnels.ts：每一管沿中心線每 10 m 一點 [x, z, 路面高]（路面高 = 兩端洞口的地面高度之間線性內插，和高架引道落地的高度一致），
  寬 W、淨高 H（洞口之間地形一律在頂上）。
  【提案】寬 25（和高架快速道路一樣，真實約 12.5 m × 2）、淨高 12 m（真實約 7 m；遊戲裡加高到飛機進得去）
"""
import os, sys, math, json
import numpy as np
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import LineString
from shapely.ops import substring
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_d03_struct as B

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = ('觀音山隧道',)
W, H, STEP = 37.5, 22.5, 10.0      # 45.45 放大到 37.5 × 30；45.89（導演）淨高減 25% → 22.5

def main():
    rows = pq.read_table(os.path.join(ROOT, '.tmp', 'geo', 'segments.parquet')).to_pylist()
    out = []
    for r in rows:
        nm = (r['names'] or {}).get('primary') or ''
        if r['subtype'] != 'road' or nm not in NAMES: continue
        g = wkb.loads(r['geometry'])
        iv = [f['between'] for f in (r['road_flags'] or []) if 'is_tunnel' in (f.get('values') or []) and f.get('between')]
        if not iv: continue
        c = np.asarray(g.coords); x, z = B.W(c[:, 0], c[:, 1])
        L = LineString(np.stack([x, z], 1))
        for a, b in iv:
            s = substring(L, a, b, normalized=True)
            if s.length < 200: continue
            n = int(math.ceil(s.length / STEP)) + 1
            pts = [s.interpolate(t, normalized=True) for t in np.linspace(0, 1, n)]
            px = np.array([p.x for p in pts]); pz = np.array([p.y for p in pts])
            y0, y1 = float(B.ground(np.array([px[0]]), np.array([pz[0]]))[0]), float(B.ground(np.array([px[-1]]), np.array([pz[-1]]))[0])
            py = np.full(n, max(y0, y1))      # 45.89（導演：隧道裡的路面完全水平）：整管同一個高度＝兩端洞口較高的一端
            gr = B.ground(px, pz)
            cover = gr - (py + H)
            print(nm, r['id'][:8], 'len', round(s.length), 'portals', round(y0, 1), round(y1, 1), 'min cover (excluding 300 m at ends)', round(float(cover[30:-30].min()), 1) if n > 60 else None)
            out.append({'w': W, 'h': H, 'pts': [round(v, 1) for t in zip(px, pz, py) for v in t]})
    ts = ['/** tools/build_d03_tunnels.py 產生：第三關的道路隧道（觀音山隧道南北兩管）。pts = [x, z, 路面高] × n（每 10 m 一點）、w = 寬、h = 淨高 */',
          'export const D03_TUNNELS: { w: number; h: number; pts: number[] }[] = ' + json.dumps(out, separators=(',', ':')) + ';', '']
    open(os.path.join(ROOT, 'src', 'world', 'd03Tunnels.ts'), 'w', encoding='utf8').write('\n'.join(ts))
    print('tunnels', len(out))

if __name__ == '__main__':
    main()
