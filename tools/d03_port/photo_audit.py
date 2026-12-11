#!/usr/bin/env python3
"""46.xx：台北港貨櫃、岸橋的擺放 vs z17 航照（NLSC）／OSM。test/taipeiport-audit.ts 輸出的擺放 json 當輸入：
  python -I tools/d03_port/photo_audit.py <擺放.json> [<另一個.json> …]
航照貨櫃的偵測（tpcommon.container_pixels）：遊戲 4 m 格上，彩度 ≥ 0.28、亮度 ≥ 0.18、不是草木色（50～140°）也不是平滑的水色、
  3×3 明度有起伏的像素；只算港區陸地（細格港區、到岸距離 > 0、不是建築、航照上不是水面）。
  「貨櫃區塊」= 20 m 方窗內貨櫃像素 ≥ 12%（一排一排之間的縫、陰影也算進去）。
指標（遊戲的貨櫃 = 每排的底面 24.4 × 4.9 m，畫到 4 m 格上）：
  精確率 = 遊戲貨櫃底面落在航照貨櫃區塊上的比例；像素精確率 = 落在航照貨櫃像素 4 m 內的比例；
  召回率 = 航照貨櫃區塊（港區內）被遊戲貨櫃蓋到的比例；IoU。
岸橋：離最近的 OSM 岸橋（man_made=crane，貨櫃場 250 m 內）多遠。
"""
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_dilation, uniform_filter
import tpcommon as T
sys.stdout.reconfigure(encoding='utf-8')

G = T.Ground(); ph = T.photo_game(G)
cm, roi = T.container_pixels(G, ph)
blk = (uniform_filter(cm.astype(np.float32), 5) >= 0.12) & roi
cmd = binary_dilation(cm, iterations=1)
polys = json.load(open(os.path.join(T.GEO, 'yard_polys.json')))
ym = T.poly_mask(G, [[(p[k], p[k + 1]) for k in range(0, len(p), 2)] for p in polys])
osm_cr = [T.g(e['lon'], e['lat']) for e in T.osm() if e['type'] == 'node' and e.get('tags', {}).get('man_made') == 'crane']
near = binary_dilation(ym, iterations=int(250 / G.step))
osm_cr = [p for p in osm_cr if G.at(near, np.array([p[0]]), np.array([p[1]]), False)[0]]
HL, HW = 6.1 * T.PORT_K, 1.25 * T.PORT_K
for f in sys.argv[1:]:
    D = json.load(open(f))
    im = Image.new('L', (G.nx, G.nz), 0); d = ImageDraw.Draw(im)
    for x, z, a, lv, y in D['stacks']:
        ux, uz = math.cos(a), math.sin(a); vx, vz = -uz, ux
        d.polygon([((x + ux * su * HL + vx * sv * HW - G.x0) / G.step - 0.5, (z + uz * su * HL + vz * sv * HW - G.z0) / G.step - 0.5) for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1))], fill=255)
    gm = np.asarray(im) > 0
    n = gm.sum(); inter = (gm & blk).sum()
    print(f'== {os.path.basename(f)}：貨櫃排 {len(D["stacks"])}，底面 {n * 16 / 1e6:.3f} km²（4 m 格）')
    print(f'  精確率（落在航照貨櫃區塊） {inter / max(n, 1) * 100:.1f}%　像素精確率（航照貨櫃像素 4 m 內） {(gm & cmd).sum() / max(n, 1) * 100:.1f}%')
    print(f'  召回率（港區航照貨櫃區塊被蓋到） {inter / max(blk.sum(), 1) * 100:.1f}%　貨櫃場內的召回率 {(gm & blk & ym).sum() / max((blk & ym).sum(), 1) * 100:.1f}%　IoU {inter / max((gm | blk).sum(), 1) * 100:.1f}%')
    print(f'  底面在航照上是水面／港區以外 {(gm & ~roi).sum() / max(n, 1) * 100:.1f}%')
    # 沿岸線（岸橋局部 x = (cos yaw, −sin yaw)）與垂直岸線分開算：OSM 的點多半標在岸橋軌道中間或更裡面，遊戲的岸橋海側的腳貼岸
    ds = []
    for x, z, yaw in D['cranes']:
        p = min(osm_cr, key=lambda p: math.hypot(x - p[0], z - p[1])); dx, dz = p[0] - x, p[1] - z
        ds.append((math.hypot(dx, dz), abs(dx * math.cos(yaw) - dz * math.sin(yaw)), abs(dx * math.sin(yaw) + dz * math.cos(yaw))))
    if ds:
        a = np.array(ds)
        print(f'  岸橋 {len(ds)} 座：離最近的 OSM 岸橋 中位數 {np.median(a[:, 0]):.0f} m（沿岸線 {np.median(a[:, 1]):.0f} m、垂直岸線 {np.median(a[:, 2]):.0f} m），沿岸線 30 m 內 {int((a[:, 1] < 30).sum())} 座，> 500 m {int((a[:, 0] > 500).sum())} 座（OSM 貨櫃碼頭岸橋 {len(osm_cr)} 座）')
print(f'航照貨櫃像素 {int(cm.sum())}、區塊 {int(blk.sum())}（4 m 格），其中在貨櫃場內 {int((blk & ym).sum())}')
