"""第 45.28 版：第三關精細地標的外形（OpenStreetMap 經 Overture Maps，ODbL）→ src/world/d03Landmarks.ts
   座標和 build_d03_struct.py 相同（遊戲水平距離 = 真實 × 2）。
   - 漁人碼頭防波堤上的長條商店街（上面是木棧道）：OSM 外形原樣
   - 福容大飯店淡水漁人碼頭：OSM 外形，往內縮兩次做退縮的樓層（【提案】內縮 6、14）
   - 龍騰文化大樓（五股區五工六路 30 號）：OSM 外形，轉角修圓（【提案】半徑 7）
   - 三重綜合運動場：公園外框、跑道（外圈＋內圈）、D 區（藍色球場）、草地、向日葵廣場、司令台（OSM 外形）
"""
import numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Polygon
def W(lon, lat): return ((np.asarray(lon) - 121.41) * 201485, -(np.asarray(lat) - 25.178) * 222640)
want = {'wharf': (260, -919, 31), 'hotel': (1074, -959, 36)}
found = {}
for r in pq.read_table('.tmp/geo/buildings.parquet').to_pylist():
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'Polygon': continue
    lon, lat = np.array(g.exterior.coords).T; x, z = W(lon, lat)
    P = Polygon(np.stack([x, z], 1)); rp = P.representative_point()
    for k, (cx, cz, n) in want.items():
        if len(x) == n and abs(rp.x - cx) < 3 and abs(rp.y - cz) < 3: found[k] = P
def ring(P):
    P = P.simplify(0.5).buffer(0)
    if P.geom_type != 'Polygon': P = max(P.geoms, key=lambda q: q.area)
    c = np.array(P.exterior.coords)[:-1]
    if Polygon(c).exterior.is_ccw: c = c[::-1]
    return '[' + ','.join(f'{a:.1f},{b:.1f}' for a, b in c) + ']'
H = found['hotel']
mrr = np.array(H.minimum_rotated_rectangle.exterior.coords)[:4]
e = [mrr[1] - mrr[0], mrr[2] - mrr[1]]; ax = e[0] if np.hypot(*e[0]) > np.hypot(*e[1]) else e[1]; ax = ax / np.hypot(*ax)
cen = np.array(H.centroid.coords[0])
proj = [(np.array(p) - cen) @ ax for p in H.exterior.coords]
t1 = H.buffer(-6, join_style=2); t2 = H.buffer(-14, join_style=2)
# 尖頂塔樓：長軸兩端往內 40（落在最上層的範圍內）
tw = [cen + ax * (min(proj) + 48), cen + ax * (max(proj) - 70)]
tw = [p for p in tw if t2.contains(Polygon([(p[0]-8,p[1]-8),(p[0]+8,p[1]-8),(p[0]+8,p[1]+8),(p[0]-8,p[1]+8)]))] or [np.array(t2.representative_point().coords[0])]
skip = {k: tuple(round(v, 1) for v in found[k].representative_point().coords[0]) for k in found}
out = f'''/** 由 tools/build_d03_landmarks.py 產生（第 45.28 版）。不要手動修改。OpenStreetMap（經 Overture Maps，ODbL）的建築外形，遊戲座標（水平 × 2）。 */
export const D03_LMK = {{
  wharf: {ring(found['wharf'])},
  hotel: [{ring(H)}, {ring(t1)}, {ring(t2)}],
  hotelAxis: [{ax[0]:.4f}, {ax[1]:.4f}],
  hotelTowers: [{','.join(f'[{p[0]:.1f},{p[1]:.1f}]' for p in tw)}],
  skip: [[{skip['wharf'][0]},{skip['wharf'][1]}],[{skip['hotel'][0]},{skip['hotel'][1]}]],
}};
'''
# ---- 龍騰文化大樓、三重綜合運動場
def find(path, test):
    for r in pq.read_table(path).to_pylist():
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'Polygon': continue
        if test(r, g): return g
def toW(g):
    lon, lat = np.array(g.exterior.coords).T; x, z = W(lon, lat)
    holes = [np.stack(W(*np.array(h.coords).T), 1) for h in g.interiors]
    return Polygon(np.stack([x, z], 1), holes)
near = lambda g, lon, lat, d=0.00008: abs(g.centroid.x - lon) < d and abs(g.centroid.y - lat) < d
nm = lambda r: (r['names'] or {}).get('primary') if r['names'] else None
LT = toW(find('.tmp/geo/buildings.parquet', lambda r, g: near(g, 121.446693, 25.065365)))
LTr = LT.buffer(-3, join_style=1).buffer(3, join_style=1)
LU = '.tmp/geo/base_land_use.parquet'
PK = toW(find(LU, lambda r, g: nm(r) == '三重綜合運動場'))
TR = toW(find(LU, lambda r, g: r['class'] == 'track' and near(g, 121.490207, 25.062135, 0.0003)))
PI = toW(find(LU, lambda r, g: r['class'] == 'pitch' and near(g, 121.489595, 25.062142, 0.0003)))
GR = toW(find(LU, lambda r, g: r['class'] == 'grass' and near(g, 121.490317, 25.062132, 0.0003)))
PG = toW(find(LU, lambda r, g: nm(r) == '向日葵廣場'))
ST = toW(find('.tmp/geo/buildings.parquet', lambda r, g: nm(r) == '司令台' and near(g, 121.4902, 25.0626, 0.0005)))
TRo = Polygon(TR.exterior.coords); TRi = Polygon(TR.interiors[0].coords)
mr = np.array(TRi.minimum_rotated_rectangle.exterior.coords)[:4]
e1, e2 = mr[1] - mr[0], mr[2] - mr[1]
if np.hypot(*e1) < np.hypot(*e2): e1, e2 = e2, e1
Lr, Wd = np.hypot(*e1), np.hypot(*e2); tax = e1 / Lr; tc = mr.mean(0); R = Wd / 2
c1, c2 = tc - tax * (Lr / 2 - R), tc + tax * (Lr / 2 - R)
TRK = f'[{c1[0]:.1f},{c1[1]:.1f},{c2[0]:.1f},{c2[1]:.1f},{R:.1f}]'
print('track', Lr, Wd, TRK)
for k, P in (('lungteng', LT), ('stand', ST)): skip[k] = tuple(round(v, 1) for v in P.representative_point().coords[0])
out = out.replace('  skip:', f"""  lungteng: {ring(LTr)},
  park: {ring(PK)},
  trackOut: {ring(TRo)},
  trackIn: {ring(TRi)},
  trackFit: {TRK},
  pitch: {ring(PI)},
  grass: {ring(GR)},
  plaza: {ring(PG)},
  stand: {ring(ST)},
  skip:""").replace("[{skip['hotel'][0]},{skip['hotel'][1]}]]", "")
out = out.replace(f"[{skip['hotel'][0]},{skip['hotel'][1]}]],", f"[{skip['hotel'][0]},{skip['hotel'][1]}],[{skip['lungteng'][0]},{skip['lungteng'][1]}],[{skip['stand'][0]},{skip['stand'][1]}]],")
open('src/world/d03Landmarks.ts', 'w', encoding='utf-8').write(out)
print(out[:400], len(out))
