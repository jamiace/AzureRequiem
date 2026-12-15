#!/usr/bin/env python3
"""46.28：外圈港口的夜間照明（高桿燈）與一般貨物碼頭的門座起重機 → src/world/d03PortLights.ts
   - 港池：outer_coast.py 用的 water_all.parquet 裡有名字的港池（基隆港、牛稠港、蘇澳港、和平工業專用港、觀塘工業港、各漁港…）。
   - 岸壁：港池邊界上、陸側 20 m 是陸地（land_cut.wkb）、水側 30 m 是港池的點。
   - 高桿燈：沿岸壁每 SP m 一支、往陸側退 22 m；商港 SP=70、強度 1，漁港 SP=55、強度 0.55（小、暗）；貨櫃場（PORT_FLAT）內部再補 90 m 格子。
   - 門座起重機（商港才有）：岸壁直段（±40 m 方向差 < 12°）每 120 m 一座，離岸橋（PORT_CRANES）150 m 內不放；每港上限。
   需要：/home/user/geo/ports/water_all.parquet、land_cut.wkb；src/world/d03Ports.ts（PORT_CRANES、PORT_FLAT）"""
import math, json, re, numpy as np, pyarrow.parquet as pq
from shapely import wkb, transform
from shapely.geometry import Point, Polygon, box
from shapely.prepared import prep
LAT0, LON0, S = 25.178, 121.410, 2.0
KX = 111320.0 * math.cos(math.radians(LAT0)) * S; KZ = 111320.0 * S
HALF, BODY = 194400.0, 64800.0
R1 = lambda v: round(float(v), 1)
COMM = {'基隆港': 14, '牛稠港': 4, '蘇澳港': 10, '和平工業專用港': 6, '觀塘工業港': 0}
SKIP = ('藻礁', '電廠', '鮑魚', '豆腐岬', '淨化', '港北溝', '內埤', '海灣', '保育', '航道', '迴船', '卸煤', '臺北港', '荒廢', '卯澳灣')
land = wkb.loads(open('/home/user/geo/ports/land_cut.wkb', 'rb').read()); pland = prep(land)
src = open('/home/user/src91/src/world/d03Ports.ts').read()
gantry = json.loads(re.search(r'PORT_CRANES: number\[\]\[\] = (.*);', src).group(1))
flats = json.loads(re.search(r'PORT_FLAT: number\[\]\[\] = (.*);', src).group(1))
def outer(x, z): return -HALF < x < HALF and -HALF < z < HALF and not (-BODY < x < BODY and -BODY < z < BODY)
masts, lcranes = [], []
def near(lst, x, z, d): return any((a[0] - x) ** 2 + (a[1] - z) ** 2 < d * d for a in lst)
for r in pq.read_table('/home/user/geo/ports/water_all.parquet', columns=['subtype', 'class', 'geometry', 'names']).to_pylist():
    nm = (r['names'] or {}).get('primary') or ''
    comm = nm in COMM
    fish = ('漁港' in nm or nm in ('正濱漁港', '碧砂漁港', '小艇碼頭', '基隆嶼碼頭')) and not any(s in nm for s in SKIP)
    if not (comm or fish): continue
    g = wkb.loads(r['geometry'])
    if g.geom_type not in ('Polygon', 'MultiPolygon'): continue
    g = transform(g, lambda c: np.stack([(c[:, 0] - LON0) * KX, -(c[:, 1] - LAT0) * KZ], 1))
    if not g.is_valid: g = g.buffer(0)
    if g.area > 4e7: continue
    pg = prep(g.buffer(1.0))
    SP, ST = (130.0, 1.0) if comm else (90.0, 0.55)
    nm0, nc0 = len(masts), 0
    cmax = COMM.get(nm, 0)
    for poly in getattr(g, 'geoms', [g]):
        ring = poly.exterior
        L = ring.length; n = max(1, int(L // 10))
        pts = [ring.interpolate(k * L / n) for k in range(n)]
        quay = []
        for k, p in enumerate(pts):
            a, b = pts[(k - 4) % n], pts[(k + 4) % n]
            dx, dz = b.x - a.x, b.y - a.y; l = math.hypot(dx, dz) or 1; nx, nz = dz / l, -dx / l
            if pland.contains(Point(p.x + nx * 20, p.y + nz * 20)): nx, nz = -nx, -nz      # 法線朝水
            ok = pland.contains(Point(p.x - nx * 20, p.y - nz * 20)) and pg.contains(Point(p.x + nx * 30, p.y + nz * 30)) and outer(p.x, p.y)
            quay.append((ok, p.x, p.y, nx, nz, math.atan2(dz, dx)))
        # 高桿燈：沿岸壁累計距離
        acc = SP * 0.5
        for k, (ok, x, z, nx, nz, ang) in enumerate(quay):
            acc += L / n
            if not ok or acc < SP: continue
            mx, mz = x - nx * 22, z - nz * 22
            if not pland.contains(Point(mx, mz)) or near(masts, mx, mz, SP * 0.6): continue
            masts.append([R1(mx), R1(mz), ST]); acc = 0
        if comm and cmax:
            acc = 60.0
            for k, (ok, x, z, nx, nz, ang) in enumerate(quay):
                acc += L / n
                if not ok or acc < 120 or nc0 >= cmax: continue
                straight = all(quay[(k + d) % n][0] and abs((quay[(k + d) % n][5] - ang + math.pi) % (2 * math.pi) - math.pi) < math.radians(12) for d in (-4, -2, 2, 4))
                if not straight: continue
                cx, cz = x - nx * 7, z - nz * 7
                if near(gantry, cx, cz, 150) or near(lcranes, cx, cz, 100): continue
                if not pland.contains(Point(x - nx * 16, z - nz * 16)): continue
                lcranes.append([R1(cx), R1(cz), round(math.atan2(nx, nz), 4)]); nc0 += 1; acc = 0
    if len(masts) > nm0 or nc0: print(nm, 'masts', len(masts) - nm0, 'cranes', nc0)
# 貨櫃場內部
for f in flats:
    pg = Polygon([(f[i], f[i + 1]) for i in range(0, len(f), 2)])
    x0, z0, x1, z1 = pg.bounds
    for z in np.arange(z0 + 60, z1, 120):
        for x in np.arange(x0 + 60, x1, 120):
            if pg.contains(Point(x, z)) and not near(masts, x, z, 70): masts.append([R1(x), R1(z), 1.0])
print('masts', len(masts), 'lcranes', len(lcranes))
out = '/home/user/src91/src/world/d03PortMasts.ts'
with open(out, 'w') as fo:
    fo.write('// 46.28：tools/d03_outer/port_lights.py 產生（Overture water 港池、OSM 貢獻者，ODbL）。外圈港口高桿燈與門座起重機，遊戲座標。\n')
    fo.write('/** 高桿燈：[x, z, 強度]（商港 1、漁港 0.55） */\n')
    fo.write('export const PORT_MASTS: number[][] = ' + json.dumps(masts, separators=(',', ':')) + ';\n')
    fo.write('/** 門座起重機：[x, z, yaw]（局部 +z 朝水面） */\n')
    fo.write('export const PORT_LCRANES: number[][] = ' + json.dumps(lcranes, separators=(',', ':')) + ';\n')
import os; print('written', os.path.getsize(out))

# ---- 地面光圈烘成貼圖：和外圈海岸同一套 2304 m 塊（OCOAST），每塊 192² 像素（12 m），只存有光的塊；值＝亮度 / 2 × 255
import gzip, struct
T, PX = 2304.0, 192; N = int(round(2 * HALF / T))
lights = []      # (x, z, [(amp, sigma2)...])
for x, z, s in masts: lights.append((x, z, [(0.55 * s, 2 * 45.0 ** 2), (0.35 * s, 2 * 16.0 ** 2)]))
for x, z, yaw in gantry:
    sx, cz_ = math.sin(yaw), math.cos(yaw); lights.append((x + sx * 12, z + cz_ * 12, [(0.75, 7200.0), (0.55, 1100.0)]))
for x, z, yaw in lcranes:
    sx, cz_ = math.sin(yaw), math.cos(yaw); lights.append((x + sx * 6, z + cz_ * 6, [(0.5, 2 * 30.0 ** 2)]))
tiles = {}
for x, z, comps in lights:
    R = 3.2 * math.sqrt(max(c[1] for c in comps) / 2)
    for j in range(int((z - R + HALF) // T), int((z + R + HALF) // T) + 1):
        for i in range(int((x - R + HALF) // T), int((x + R + HALF) // T) + 1):
            if 0 <= i < N and 0 <= j < N: tiles.setdefault((i, j), []).append((x, z, comps))
idx = np.full((N, N), -1, np.int16); layers = []
cc = (np.arange(PX) + 0.5) * T / PX
for (i, j), ls in sorted(tiles.items()):
    X, Z = np.meshgrid(-HALF + i * T + cc, -HALF + j * T + cc); v = np.zeros((PX, PX), np.float32)
    for x, z, comps in ls:
        R = 3.2 * math.sqrt(max(c[1] for c in comps) / 2)
        a0, a1 = max(0, int((x - R - (-HALF + i * T)) / T * PX)), min(PX, int((x + R - (-HALF + i * T)) / T * PX) + 1)
        b0, b1 = max(0, int((z - R - (-HALF + j * T)) / T * PX)), min(PX, int((z + R - (-HALF + j * T)) / T * PX) + 1)
        if a0 >= a1 or b0 >= b1: continue
        dd = (X[b0:b1, a0:a1] - x) ** 2 + (Z[b0:b1, a0:a1] - z) ** 2
        for amp, s2 in comps: v[b0:b1, a0:a1] += amp * np.exp(-dd / s2)
    v = v / (1 + 0.4 * np.maximum(v - 1, 0))
    q = np.clip(v / 2 * 255 + 0.5, 0, 255).astype(np.uint8)
    if q.max() < 2: continue
    idx[j, i] = len(layers); layers.append(q)
buf = b'AZPL' + struct.pack('<4i', int(T), PX, N, len(layers)) + idx.tobytes() + b''.join(l.tobytes() for l in layers)
ob = '/home/user/src91/assets/terrain/lazy/d03_plight.bin'
open(ob, 'wb').write(gzip.compress(buf, 9)); print('plight layers', len(layers), 'bytes', os.path.getsize(ob))
