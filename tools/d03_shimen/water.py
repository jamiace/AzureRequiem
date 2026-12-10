#!/usr/bin/env python3
"""46.22 石門細部區湖面範圍：OSM 的石門水庫、後池範圍是低水位時描的，滿水位下的裸露岸（航照米白色帶）在 DTM 上低於水位卻在範圍外，
畫起來是一圈水牆。這裡用 shaped.npy 從 OSM 範圍往外淹：和湖相連、低於水位 0.3 m 的格子都算湖面（限 OSM 範圍外 900 m 內；
溢洪道閘門線擋住，不往下游漏），再把剛好卡在水位上下的岸格墊到水位 +0.4。
輸出：改寫 shaped.npy、src/world/d03Reservoirs.ts 的 shimen／houchi 範圍（p、holes）。在 shape.py 之後、pack.py 之前跑。"""
import json, re, numpy as np
from rasterio.features import rasterize, shapes
from rasterio.transform import Affine
from scipy import ndimage as nd
from shapely.geometry import Polygon, shape, LineString
SRC = '/home/user/src91'
X0, Z0, STEP = -37376.0, 74752.0, 8.0
h = np.load('/home/user/geo/shimen/shaped.npy'); NZ, NX = h.shape
lev = json.load(open(SRC + '/tools/d03_shimen/levels.json'))
R = json.load(open(SRC + '/tools/d03_shimen/osm_res.json'))
st = json.loads(re.search(r'SHIMEN_ST = (\{.*\});', open(SRC + '/src/world/d03ShimenStructs.ts').read(), re.S).group(1))
tr = Affine(STEP, 0, X0 - STEP / 2, 0, STEP, Z0 - STEP / 2)
piers = st['spill']['piers']
gate = LineString([(piers[0][0] - 20, piers[0][1]), (piers[-1][0] + 20, piers[-1][1])]).buffer(10)
block = rasterize([(gate, 1)], out_shape=(NZ, NX), transform=tr, all_touched=True).astype(bool)
XX, ZZ = np.meshgrid(X0 + np.arange(NX) * STEP, Z0 + np.arange(NZ) * STEP)
wa, wn = st['weir']['a'], st['weir']['n']
# 壩頂線（往兩端各延伸 500 m）＋閘門線：以北為下游
cr = np.array(st['crest']); cr = cr[np.argsort(cr[:, 0])]
cx = np.concatenate([[cr[0, 0] - 500], cr[:, 0], [piers[0][0] - 1, piers[0][0], piers[-1][0], piers[-1][0] + 400]])
cz = np.concatenate([[cr[0, 1]], cr[:, 1], [cr[-1, 1], piers[0][1] + 7, piers[-1][1] + 7, piers[-1][1] + 7]])
o = np.argsort(cx); ZC = np.interp(XX, cx[o], cz[o])
DOWN = {      # 下游側（不可淹）：石門＝壩下游（壩頂線以北、x<-30800）；後池＝後池堰下游（堰的法線方向）
    'shimen': ((XX < -30800) & (ZZ < 81600)) | ((XX > -34700) & (XX < -32500) & (ZZ < ZC)),
    'houchi': (XX - wa[0]) * wn[0] + (ZZ - wa[1]) * wn[1] > -2,
}
out = {}
for res in R:
    L = lev[res['name']]
    poly = Polygon(np.array(res['p']).reshape(-1, 2), [np.array(q).reshape(-1, 2) for q in res['holes']])
    m0 = rasterize([(poly, 1)], out_shape=(NZ, NX), transform=tr, all_touched=False).astype(bool)
    near = nd.distance_transform_edt(~m0) * STEP < 900
    low = ((h < L - 0.3) | m0) & near & ~block & ~DOWN[res['name']]
    lab, n = nd.label(low)
    keep = np.unique(lab[m0 & low]); keep = keep[keep > 0]
    m = np.isin(lab, keep)
    m = nd.binary_fill_holes(m) & (h < L + 40) | m      # 湖中小島留著（高於水位 40 m 以下的小洞填平會蓋掉島，所以只填低於 +40 的）
    m = nd.binary_opening(m, iterations=1) | m0
    lab2, n2 = nd.label(m)
    if n2 > 1: sz = nd.sum(m, lab2, range(1, n2 + 1)); m = lab2 == (1 + int(np.argmax(sz)))      # 只留最大一塊（小塊不畫水面，也不要挖成坑）
    m0 = m0 & m
    print(res['name'], 'OSM cells', int(m0.sum()), '→', int(m.sum()), f'(+{(m.sum() / m0.sum() - 1) * 100:.0f}%)')
    # 湖面內的地面至少在水面下 1 m；岸格（湖外 16 m 內、只差一點）墊到水位 +0.4
    h = np.where(m, np.minimum(h, L - 1.0), h)
    do = nd.distance_transform_edt(~m) * STEP
    ring = ~m & (do <= 16) & (h < L + 0.4) & (h > L - 6)
    h = np.where(ring, L + 0.4, h)
    print(res['name'], 'shore lifted', int(ring.sum()), 'still-low shore cells', int((~m & (do <= 8) & (h < L)).sum()))
    # 範圍 → 多邊形（遊戲座標），簡化 4 m
    polys = [shape(g) for g, v in shapes(m.astype(np.uint8), mask=m, transform=tr) if v == 1]
    polys.sort(key=lambda p: -p.area)
    P = polys[0].simplify(4.0)
    print(res['name'], 'parts', len(polys), 'main area km2', round(P.area / 1e6 / 4, 3), 'other parts', [round(p.area) for p in polys[1:6]])
    out[res['name']] = {'p': [round(v, 1) for q in P.exterior.coords[:-1] for v in q], 'holes': [[round(v, 1) for q in Polygon(i.coords).simplify(4.0).exterior.coords[:-1] for v in q] for i in P.interiors if Polygon(i.coords).area > 4000]}
np.save('/home/user/geo/shimen/shaped.npy', h)
p = SRC + '/src/world/d03Reservoirs.ts'; s = open(p).read()
mm = re.search(r'D03_RES: D03Res\[\] = (\[.*?\]);', s, re.S); RR = json.loads(mm.group(1))
for r in RR:
    if r['name'] in out: r['p'] = out[r['name']]['p']; r['holes'] = out[r['name']]['holes']; r['level'] = round(lev[r['name']] + 14, 1)      # 畫面高度＝raw＋14（visualHeight）
s = s[:mm.start(1)] + json.dumps(RR, separators=(',', ':')) + s[mm.end(1):]
s = s.replace('不要手動修改。', '不要手動修改。石門、後池的範圍由 tools/d03_shimen/water.py 依 DTM 擴到滿水位（46.22）。', 1) if 'water.py' not in s else s
open(p, 'w').write(s)
print({k: (len(v['p']) // 2, len(v['holes'])) for k, v in out.items()})
