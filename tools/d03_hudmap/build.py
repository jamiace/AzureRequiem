#!/usr/bin/env python3
"""46.xx（導演：第三關的大地圖只描了中間一塊、左下切成直角）：第三關 HUD 大地圖（雷達 AREA MAP）的向量資料。
整張地圖（±194.4 km）一起做，海岸線本體＋外圈連成一條，不在本體邊界（±64.8 km）斷開。
輸入（dump.ts 取樣自遊戲自己的資料，同一套投影）：
  DIR/sea.i8、DIR/wat.i8（48 m 一格 8101²）、DIR/h.f32、DIR/built.u8（144 m 一格 2701²）、assets/terrain/d03/outer_built.png（外圈建成區）
  ROADS_JSON：OpenStreetMap（ODbL）國道（motorway）、快速道路（trunk）與七條主要道路的 route relation（Overpass，查詢見 roads_query.txt）。
  道路只拿 OSM 中心線（含隧道段：地圖上的路要連續），投影同 tools/d03_roads/osm_main_roads.py（遊戲座標＝真實 ×2）。
輸出 assets/terrain/lazy/d03_hudmap.bin（gzip）：
  'AZHM' uint32 版本、float32 半邊長、float32 量化（m／單位）、uint32 層數；
  每層：uint32 層代號、uint32 線數、uint32 點數[線數]、int16 (x, z)…（遊戲座標 ÷ 量化）
  層代號：1 陸地（閉合、evenodd 填色）2 海岸線（去掉地圖邊緣那段，只描線）3 內陸水（閉合）4 建成區（閉合）
         5～7 等高線（600／2000／4000 m，畫面高度）8 國道 9 快速道路 10 七條主要道路的其他路段
用法：python build.py DIR ROADS_JSON OUT.bin [PREVIEW.png]"""
import sys, os, math, json, struct, gzip
import numpy as np
import scipy.ndimage as nd
from PIL import Image
from skimage.measure import find_contours, approximate_polygon
from shapely.geometry import LineString, MultiLineString, box
from shapely.ops import linemerge

HALF, BODY = 194400.0, 64800.0
LAT0, LON0 = 25.178, 121.410
COS0 = math.cos(math.radians(LAT0))
Q = HALF / 32000.0            # 量化：約 6.1 m 一單位
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
D, RJ, OUT = sys.argv[1], sys.argv[2], sys.argv[3]


def loops_from(field, level, G, pad_val, tol, min_area, x0=-HALF):
    """field 的 level 等值線（高於 level 的一側＝內），外圍墊一圈 pad_val 確保閉合；回傳世界座標的閉合線（N×2，x、z）"""
    f = np.pad(field, 1, constant_values=pad_val)
    out = []
    for c in find_contours(f, level):
        c = c - 1.0                                  # 去掉墊的那一格
        w = np.stack([x0 + c[:, 1] * G, x0 + c[:, 0] * G], 1)
        if len(w) < 4: continue
        a = 0.5 * abs(np.dot(w[:-1, 0], w[1:, 1]) - np.dot(w[1:, 0], w[:-1, 1]))
        if a < min_area: continue
        w = approximate_polygon(w, tol)
        if len(w) >= 4: out.append(w)
    return out


def split_edge(loops, lim):
    """閉合線 → 只描線用的開放線：落在地圖外緣（墊的那一圈，|x| 或 |z| > lim）的點切掉，不描出地圖邊界的直線"""
    out = []
    for w in loops:
        ins = (np.abs(w[:, 0]) <= lim) & (np.abs(w[:, 1]) <= lim)
        if ins.all(): out.append(w); continue
        k = int(np.argmin(ins)); w2 = np.roll(w[:-1] if np.allclose(w[0], w[-1]) else w, -k, 0); i2 = (np.abs(w2[:, 0]) <= lim) & (np.abs(w2[:, 1]) <= lim)
        cur = []
        for p, ok in zip(w2, i2):
            if ok: cur.append(p)
            elif cur:
                if len(cur) >= 2: out.append(np.array(cur))
                cur = []
        if len(cur) >= 2: out.append(np.array(cur))
    return out


def area_km2(loops):
    return sum(0.5 * abs(np.dot(w[:-1, 0], w[1:, 1]) - np.dot(w[1:, 0], w[:-1, 1])) for w in loops) / 1e6


layers = {}
# ------------------------------------------------------------ 海、陸、內陸水（48 m）
G = 48.0; N = int(round(2 * HALF / G)) + 1
sea = np.fromfile(os.path.join(D, 'sea.i8'), np.int8).reshape(N, N)
wat = np.fromfile(os.path.join(D, 'wat.i8'), np.int8).reshape(N, N)
seaRaw = sea < 0
water = seaRaw | (wat < 0)
# 水庫（D03_RES：石門、翡翠、後池……）：遊戲另外畫的水面，距離場裡沒有 → 依外形塗進內陸水
from PIL import ImageDraw
rim = Image.new('1', (N, N), 0); rd = ImageDraw.Draw(rim)
pix = lambda p: [((p[i] + HALF) / G, (p[i + 1] + HALF) / G) for i in range(0, len(p) - 1, 2)]
for r in json.load(open(os.path.join(D, 'res.json'), encoding='utf8')):
    rd.polygon(pix(r['p']), fill=1)
    for hh in r['holes']: rd.polygon(pix(hh), fill=0)
resm = np.asarray(rim, bool); print('reservoir cells', int(resm.sum()), flush=True)
water |= resm
# 本體的「海」原本是地形高度 < 0：淡水河、基隆河的河道也在海面下，整條河會被當成海岸線描進台北盆地。
#   本體範圍內先做開運算（半徑 480 m：比這窄的水道斷開），只留跟外海相連的部分，再在原本的海面裡往外長回 10 格（480 m，補回岸邊細節）。
b0 = int(round((HALF - BODY) / G)) - 30; b1 = N - b0
sub = seaRaw[b0:b1, b0:b1]
r = 10; yy, xx = np.mgrid[-r:r + 1, -r:r + 1]; disk = (xx * xx + yy * yy) <= r * r
op = nd.binary_opening(sub, structure=disk)
seaOpen = seaRaw.copy(); seaOpen[b0 + 31:b1 - 31, b0 + 31:b1 - 31] = op[31:-31, 31:-31]
lab, nl = nd.label(seaOpen)
edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])); edge = edge[edge > 0]
seaF = np.isin(lab, edge)
sub = seaF[b0:b1, b0:b1].copy(); lim = seaRaw[b0:b1, b0:b1]
for _ in range(10): sub = nd.binary_dilation(sub) & lim
seaF[b0 + 1:b1 - 1, b0 + 1:b1 - 1] = sub[1:-1, 1:-1]
inland = water & ~seaF
print('sea frac', seaF.mean(), 'inland frac', inland.mean(), flush=True)
landF = nd.gaussian_filter((~seaF).astype(np.float32), 0.9)
land = loops_from(landF, 0.5, G, 0.0, 30.0, 0.04e6)
layers[1] = land
layers[2] = split_edge(land, HALF - 1.0)
print('land loops', len(land), 'pts', sum(len(w) for w in land), flush=True)
del landF
inF = nd.gaussian_filter(inland.astype(np.float32), 0.7)
layers[3] = loops_from(inF, 0.5, G, 0.0, 30.0, 0.30e6)       # 遊戲 0.3 km²（真實 0.075 km²）以上的湖、水庫、河段
print('inland loops', len(layers[3]), 'pts', sum(len(w) for w in layers[3]), 'km2', round(area_km2(layers[3])), flush=True)
del inF, sea, wat, water, seaOpen, lab

# ------------------------------------------------------------ 地形等高線、建成區（144 m）
G2 = 144.0; N2 = int(round(2 * HALF / G2)) + 1
h = np.fromfile(os.path.join(D, 'h.f32'), np.float32).reshape(N2, N2)
hs = nd.gaussian_filter(h, 1.2)
for lid, lev, mn in ((5, 600.0, 3e6), (6, 2000.0, 3e6), (7, 4000.0, 3e6)):
    layers[lid] = loops_from(hs, lev, G2, -1000.0, 90.0, mn)
    print('contour', lev, len(layers[lid]), 'pts', sum(len(w) for w in layers[lid]), flush=True)
bb = np.fromfile(os.path.join(D, 'built.u8'), np.uint8).reshape(N2, N2).astype(np.float32) / 255.0
ob = np.asarray(Image.open(os.path.join(ROOT, 'assets', 'terrain', 'd03', 'outer_built.png')), np.float32) / 255.0
OP = ob.shape[0]; t = (np.arange(N2) * G2) / (2 * HALF) * OP - 0.5
J, I = np.meshgrid(t, t, indexing='ij')
obs = nd.map_coordinates(ob, [J, I], order=1, mode='nearest')
built = np.maximum(bb, obs)
built[seaF[::3, ::3]] = 0      # 48 m × 3 = 144 m，格點對齊
bs = nd.gaussian_filter(built, 1.6)
layers[4] = loops_from(bs, 0.36, G2, 0.0, 70.0, 1.2e6)
print('built loops', len(layers[4]), 'pts', sum(len(w) for w in layers[4]), 'km2', round(area_km2(layers[4])), flush=True)

# ------------------------------------------------------------ 道路（OSM 中心線）
SEVEN = {3745869, 3745870, 3846512, 3876887, 3824462, 3824463, 4477904, 4477919, 4060443, 4063653, 4106571, 4106572, 5593936, 5593937}
T9 = {4477904, 4477919}
els = json.load(open(RJ, encoding='utf8'))['elements']
mem = {}
for e in els:
    if e['type'] == 'relation' and e['id'] in SEVEN:
        for m in e.get('members', []):
            if m['type'] == 'way': mem.setdefault(m['ref'], set()).add(e['id'])
W = lambda lon, lat: ((lon - LON0) * 111320.0 * COS0 * 2.0, -(lat - LAT0) * 111320.0 * 2.0)
cls = {8: [], 9: [], 10: []}
for e in els:
    if e['type'] != 'way' or 'geometry' not in e: continue
    hw = (e.get('tags') or {}).get('highway', '')
    g = e['geometry']
    rel = mem.get(e['id'], set())
    if rel and rel <= T9:      # 台9 只取北宜公路（新店 → 頭城），同 osm_main_roads.py
        if not all(24.84 <= p['lat'] <= 24.965 and p['lon'] <= 121.84 for p in g): rel = set()
    if hw == 'motorway': c = 8
    elif hw == 'trunk': c = 9
    elif rel: c = 10
    else: continue
    cls[c].append(LineString([W(p['lon'], p['lat']) for p in g]))
clip = box(-HALF, -HALF, HALF, HALF)
for c, ls in cls.items():
    m = linemerge(MultiLineString(ls)).intersection(clip)
    parts = [m] if m.geom_type == 'LineString' else list(getattr(m, 'geoms', []))
    out = []
    for p in parts:
        if p.geom_type != 'LineString' or p.length < 300: continue
        s = np.asarray(p.simplify(40.0).coords)
        if len(s) >= 2: out.append(s)
    layers[c] = out
    print('roads', c, len(out), 'pts', sum(len(w) for w in out), 'km', round(sum(LineString(w).length for w in out) / 1000), flush=True)

# ------------------------------------------------------------ 輸出
buf = [b'AZHM', struct.pack('<IffI', 1, HALF, Q, len(layers))]
tot = 0
for lid in sorted(layers):
    L = layers[lid]
    buf.append(struct.pack('<II', lid, len(L)))
    buf.append(np.array([len(w) for w in L], np.uint32).tobytes())
    for w in L:
        q = np.clip(np.round(np.asarray(w) / Q), -32767, 32767).astype(np.int16); buf.append(q.tobytes()); tot += len(w)
raw = b''.join(buf)
with gzip.open(OUT, 'wb', 9) as f: f.write(raw)
print('points', tot, 'raw', len(raw), 'gz', os.path.getsize(OUT))
