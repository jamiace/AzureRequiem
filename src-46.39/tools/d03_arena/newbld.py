import math, hashlib, struct, numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Polygon
LAT0, LON0, S = 25.178, 121.410, 2.0
COS0 = math.cos(math.radians(LAT0))
FOCUS = (121.33, 121.51, 25.03, 25.22); FOCUS_E = 121.50
CONF_C, CONF_R = (16230.0, 26105.0), 150.0
ARENA = 56000.0
def W(lon, lat): return ((np.asarray(lon) - LON0) * 111320.0 * COS0 * S, -(np.asarray(lat) - LAT0) * 111320.0 * S)
def hsh(s): return int(hashlib.md5((s + '0').encode()).hexdigest()[:8], 16) / 4294967296.0
# existing buildings occupancy (game coords, 24 m cells)
b = open('/home/user/src91/assets/terrain/lazy/d03_struct.bin', 'rb').read()
nb, nbp = np.frombuffer(b, np.int32, 2, 4)
o = 20; cnt = np.frombuffer(b, np.int32, nb, o); o += nb * 4 + nb * 16
pts = np.frombuffer(b, np.float32, nbp * 2, o).reshape(-1, 2)
st = np.concatenate([[0], np.cumsum(cnt)[:-1]])
occ = set()
C = 24.0
for i in range(nb):
    p = pts[st[i]:st[i] + cnt[i]]
    for a in range(int(math.floor(p[:, 0].min() / C)), int(math.floor(p[:, 0].max() / C)) + 1):
        for c in range(int(math.floor(p[:, 1].min() / C)), int(math.floor(p[:, 1].max() / C)) + 1): occ.add((a, c))
print('existing', nb, 'occ cells', len(occ), flush=True)
T = pq.read_table('/home/user/geo/bld_arena.parquet', columns=['id', 'geometry', 'height', 'num_floors', 'class', 'is_underground', 'bbox']).to_pylist()
out = []; skipF = skipO = skipS = 0
for r in T:
    if r['is_underground']: continue
    bb = r['bbox']; lon = (bb['xmin'] + bb['xmax']) / 2; lat = (bb['ymin'] + bb['ymax']) / 2
    if FOCUS[0] <= lon <= FOCUS_E and FOCUS[2] <= lat <= FOCUS[3]: skipF += 1; continue
    g = wkb.loads(r['geometry'])
    polys = [g] if g.geom_type == 'Polygon' else list(g.geoms) if g.geom_type == 'MultiPolygon' else []
    for p in polys:
        ring = np.array(p.exterior.coords)[:-1]
        if len(ring) < 3: continue
        x, z = W(ring[:, 0], ring[:, 1])
        if abs(x.mean()) > ARENA or abs(z.mean()) > ARENA: continue
        pw = Polygon(np.stack([x, z], 1))
        if not pw.is_valid: pw = pw.buffer(0)
        if pw.is_empty or pw.geom_type != 'Polygon': continue
        pw = pw.simplify(0.8)
        ar = pw.area / (S * S)
        if ar < 25: skipS += 1; continue
        c = pw.centroid
        if (int(math.floor(c.x / C)), int(math.floor(c.y / C))) in occ: skipO += 1; continue
        if math.hypot(c.x - CONF_C[0], c.y - CONF_C[1]) < CONF_R: continue
        cls = r['class'] or ''; hr = hsh(r['id'])
        if r['height']: hgt = float(r['height'])
        elif r['num_floors']: hgt = float(r['num_floors']) * 3.3 + 1.0
        else:
            if cls in ('industrial', 'warehouse', 'factory', 'hangar'): hgt = 9 + hr * 8
            elif cls in ('silo', 'storage_tank'): hgt = 14 + hr * 8
            elif cls in ('greenhouse', 'shelter', 'roof', 'carport', 'garage'): hgt = 3.5 + hr * 1.5
            elif cls in ('temple', 'church'): hgt = 7 + hr * 6
            elif ar < 70: hgt = (2 + int(hr * 3)) * 3.3
            elif ar < 250: hgt = (3 + int(hr * 4)) * 3.3
            elif ar < 900:
                hgt = (4 + int(hr * 6)) * 3.3
                if cls in ('apartments', 'residential', '') and hr > 0.55: hgt = (12 + int(hr * 14)) * 3.3
            else:
                hgt = (4 + int(hr * 4)) * 3.3 if cls in ('school', 'university', 'commercial', 'retail', 'hospital') else (14 + int(hr * 14)) * 3.3 if cls in ('apartments', 'residential') else 8 + hr * 10
        if not cls and ar > 3000 and not r['height'] and not r['num_floors']: hgt = 10 + hr * 9
        hgt = min(hgt, 520.0)
        kind = 2 if cls in ('industrial', 'warehouse', 'factory', 'hangar') or (not cls and ar > 3000) else 3 if cls in ('silo', 'storage_tank') else 1 if hgt > 22 else 0
        circ = 4 * math.pi * pw.area / max(1e-6, pw.length ** 2)
        if circ > 0.85 and ar > 150 and cls in ('silo', 'storage_tank', '', 'industrial'): kind = 3; hgt = max(hgt, 12 + hr * 6)
        ex = np.array(pw.exterior.coords)[:-1].astype(np.float32)
        out.append((ex, hgt, kind, hr))
print('new', len(out), 'skip focus', skipF, 'skip occ', skipO, 'small', skipS, 'pts', sum(len(q[0]) for q in out), flush=True)
with open('/home/user/geo/newbld.bin', 'wb') as f:
    f.write(struct.pack('<2i', len(out), sum(len(q[0]) for q in out)))
    f.write(np.array([len(q[0]) for q in out], np.int32).tobytes())
    f.write(np.array([[q[1], q[2], q[3]] for q in out], np.float32).tobytes())
    for q in out: f.write(q[0].tobytes())
