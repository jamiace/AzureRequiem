#!/usr/bin/env python3
"""46.49（全圖找斷掉的河口）：主地圖（d03_wlev）、外圈（d03_owat）的內陸水面裡，離海 ≤ 400 m（遊戲）、卻沒和海相連的水體（各自水位，
   水面比海高）。每個列出位置、名稱、水位、離海距離，以及中間那段有沒有 OSM 標成地下（涵洞、加蓋）的水道：
   有＝現實就是蓋起來的（照規則不畫水），沒有＝可能是資料缺口要補。只報告，不改資料。
   用法：python find_mouths.py   → _geo/water/mouths.json"""
import os, gzip, struct, json, numpy as np, scipy.ndimage as nd, shapely, pyarrow.parquet as pq
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GEO = 'D:/Azure_Requiem/_geo/water'
LAT0, LON0, S = 25.178, 121.410, 2.0; COS0 = np.cos(np.radians(LAT0))
def to_game(g): return shapely.transform(g, lambda c: np.stack([(c[:, 0] - LON0) * 111320.0 * COS0 * S, -(c[:, 1] - LAT0) * 111320.0 * S], 1))
import sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from wfilter import underground_mask
t = pq.read_table(os.path.join(GEO, 'water.parquet'), columns=['subtype', 'class', 'names', 'level', 'source_tags', 'geometry']).to_pydict()
G = to_game(shapely.from_wkb(np.array(t['geometry'], object)))
U = underground_mask(t['level'], t['source_tags'], t['names'])
nmv = np.array([((n or {}).get('primary') or '') if n else '' for n in t['names']], object)
sub = np.array(t['subtype']).astype(str)
wat_i = np.nonzero(np.isin(sub, ['river', 'canal', 'stream', 'lake', 'pond', 'reservoir', 'water']))[0]
UT = shapely.STRtree(G[U]); UN = nmv[U]
AT = shapely.STRtree(G[wat_i]); AN = nmv[wat_i]
def name_near(x, z, r=150):
    ids = AT.query(shapely.Point(x, z).buffer(r))
    ns = [AN[i] for i in ids if AN[i]]
    return max(set(ns), key=ns.count) if ns else ''
def culvert(a, b):
    seg = shapely.LineString([a, b]).buffer(30)
    ids = UT.query(seg, predicate='intersects')
    return sorted(set(UN[i] or '(無名)' for i in ids))
OUT = []
def scan(tag, Wm, Y, SEA, x0, z0, cg, maxd=400.0):
    lab, nl = nd.label(Wm, structure=np.ones((3, 3)))
    if not nl: return
    touch = np.zeros(nl + 1, bool); touch[np.unique(lab[nd.binary_dilation(SEA, iterations=2) & Wm])] = True
    dist, (sj, si) = nd.distance_transform_edt(~SEA, return_indices=True)
    dm = np.asarray(nd.minimum(dist, lab, np.arange(nl + 1)))
    for k in range(1, nl + 1):
        if touch[k] or dm[k] * cg > maxd: continue
        m = lab == k
        jj, ii = np.nonzero(m & (dist <= dm[k] + 0.5)); j, i = jj[0], ii[0]
        ax, az = x0 + (i + 0.5) * cg, z0 + (j + 0.5) * cg; bx, bz = x0 + (si[j, i] + 0.5) * cg, z0 + (sj[j, i] + 0.5) * cg
        ys = Y[m]; ys = ys[np.isfinite(ys)]
        cv = culvert((ax, az), (bx, bz))
        OUT.append({'map': tag, 'name': name_near(ax, az), 'at': [int(ax), int(az)], 'sea_at': [int(bx), int(bz)], 'gap_m_game': round(float(dm[k] * cg), 1),
                    'area_m2_game': int(m.sum() * cg * cg), 'level_visual_min': round(float(ys.min()), 2) if len(ys) else None,
                    'culvert_between': cv, 'verdict': '現實是涵洞／加蓋（不補）' if cv else '可能是資料缺口'})
# 主地圖：d03_wlev（20 m）；海＝海岸距離場是水、又沒有內陸水面網格
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_wlev.bin')).read()
CN, T, nt, K = struct.unpack('<4i', b[4:20]); idx = np.frombuffer(b, np.int32, nt * nt, 20).reshape(nt, nt)
q = np.frombuffer(b, np.int16, K * T * T, 20 + nt * nt * 4).reshape(K, T, T)
Y = np.full((CN, CN), np.nan, np.float32)
for j, i in zip(*np.nonzero(idx >= 0)):
    a = q[idx[j, i]].astype(np.float32); a[a == -32768] = np.nan; Y[j * T:(j + 1) * T, i * T:(i + 1) * T] = a / 8
sdf = np.array(Image.open(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'coast_sdf.png')))[..., 0].astype(np.int16) - 128
if sdf.shape != Y.shape:
    sdf = np.array(Image.fromarray((sdf + 128).astype(np.uint8)).resize((CN, CN), Image.NEAREST)).astype(np.int16) - 128
scan('body', np.isfinite(Y), Y, (sdf < 0) & ~np.isfinite(Y), -64800.0, -64800.0, 129600.0 / CN)
# 外圈：d03_owat（24 m → 48 m 一格統計）；海＝切掉地面（sd < 0）卻沒有水面、或格子在海岸外（OCOAST 不在這裡，用水面網格以外、地形 < 0.5 m）
b = gzip.open(os.path.join(ROOT, 'assets', 'terrain', 'lazy', 'd03_owat.bin')).read()
NT, T, PX, K, NL = struct.unpack_from('<5i', b, 4); o = 24
idx = np.frombuffer(b, np.int16, NT * NT, o).reshape(NT, NT); o += NT * NT * 2
sd = np.frombuffer(b, np.uint8, K * PX * PX, o).reshape(K, PX, PX); o += K * PX * PX
yq = np.frombuffer(b, np.int16, K * PX * PX, o).reshape(K, PX, PX)
HALF = 194400.0; H = PX // 2; N = NT * H; cg = T / H
Wm = np.zeros((N, N), bool); Yo = np.full((N, N), np.nan, np.float32); Sm = np.zeros((N, N), bool)
for tj, ti in zip(*np.nonzero(idx >= 0)):
    k = idx[tj, ti]; s = sd[k].astype(np.int16) - 128; y = np.where(yq[k] == -32768, np.nan, yq[k] / 8.0)
    w = (s < 0) & np.isfinite(y); sea = (s < 0) & ~np.isfinite(y)
    w2 = w.reshape(H, 2, H, 2).any(axis=(1, 3)); sea2 = sea.reshape(H, 2, H, 2).any(axis=(1, 3))
    y2 = np.nanmin(np.where(w, y, np.inf).reshape(H, 2, H, 2), axis=(1, 3)); y2[~np.isfinite(y2)] = np.nan
    sl = (slice(tj * H, (tj + 1) * H), slice(ti * H, (ti + 1) * H))
    Wm[sl] = w2; Yo[sl] = y2; Sm[sl] = sea2 & ~w2
H72 = np.fromfile(os.path.join(GEO, 'outer_h72.f32'), np.float32).reshape(5401, 5401)
lo = nd.zoom(H72 < -0.5, N / 5401.0, order=0)[:N, :N]
Sm |= lo & ~Wm
scan('outer', Wm, Yo, Sm, -HALF, -HALF, cg)
OUT.sort(key=lambda r: (r['verdict'] != '可能是資料缺口', r['gap_m_game']))
OUTP = os.environ.get('MOUTHS_OUT') or os.path.join(GEO, 'mouths.json')      # 46.56：可指定輸出檔；一律 UTF-8
json.dump(OUT, open(OUTP, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('candidates', len(OUT), 'possible gaps', sum(r['verdict'] == '可能是資料缺口' for r in OUT))
for r in OUT[:60]: print(r['map'], r['name'], r['at'], r['gap_m_game'], 'm', r['area_m2_game'], 'm2', r['level_visual_min'], r['verdict'], r['culvert_between'][:3])
