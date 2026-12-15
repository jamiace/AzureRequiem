#!/usr/bin/env python3
"""45.99（使用者：山區隧道段沒有洞口模型）：從 Overture 道路找出隧道（is_tunnel 或 level < 0）的洞口。
step1：每段隧道（真實長 ≥ 120 m）的兩端，沒接到別的隧道段 → 洞口候選；輸出洞口點與往內/往外的取樣點 → d03_ground_at.ts 算地面高。
step2：只留真的鑽進山裡的（往內 30–80 m 的地面比洞口高 ≥ 8 m）；觀音山隧道（D03_TUNNELS）附近不做；同一處的雙孔併成一座洞門 → src/world/d03Portals.ts。
用法：portals.py step1 WORK ／ portals.py step2 WORK OUT.ts"""
import sys, os, json, math
import numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.ops import substring
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from build_d03_roads import W, WIDTH
KEEP = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
FOC = (-16120.0, -9352.0, -16120.0 + 4534 * 8, -9352.0 + 5288 * 8)
AW = {'motorway': 25.0, 'trunk': 25.0, 'primary': 22.0, 'secondary': 18.0, 'tertiary': 16.0}
IN_D = (15, 30, 45, 60, 80)
WORK = sys.argv[2]


def ivs(rules, pred):
    return [(0.0, 1.0) if not r.get('between') else (float(r['between'][0]), float(r['between'][1])) for r in (rules or []) if pred(r)]


def merge_iv(iv):
    iv = sorted(iv); out = []
    for a, b in iv:
        if out and a <= out[-1][1] + 1e-6: out[-1] = (out[-1][0], max(out[-1][1], b))
        else: out.append((a, b))
    return out


def step1():
    rows = pq.read_table('/home/user/geo/ov/seg.parquet').to_pylist()
    ends = []
    for r in rows:
        if r['subtype'] != 'road': continue
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'LineString': continue
        tu = ivs(r['road_flags'], lambda f: 'is_tunnel' in (f.get('values') or []))
        tu += [iv for rr in (r['level_rules'] or []) for iv in ivs([rr], lambda x: x['value'] < 0)]
        if not tu: continue
        cls = r['class']
        for a, b in merge_iv(tu):
            sl = substring(g, a, b, normalized=True)
            lon, lat = np.array(sl.coords).T; x, z = W(lon, lat)
            seg = np.hypot(np.diff(x), np.diff(z)); L = seg.sum() / 2      # 遊戲座標 ×2
            if L < 120: continue
            inF = FOC[0] <= x.mean() <= FOC[2] and FOC[1] <= z.mean() <= FOC[3]
            if inF: w = WIDTH.get(cls)
            else: w = AW.get(cls) if cls in KEEP else None
            if not w: continue
            cum = np.concatenate([[0], np.cumsum(seg)])
            for e in (0, 1):
                # 洞口點 + 往內的方向（取 30 m 處）
                t0 = 0 if e == 0 else cum[-1]; t1 = min(60, cum[-1] / 2); t1 = t1 if e == 0 else cum[-1] - t1
                px, pz = np.interp(t0, cum, x), np.interp(t0, cum, z)
                qx, qz = np.interp(t1, cum, x), np.interp(t1, cum, z)
                d = math.hypot(qx - px, qz - pz) or 1
                ends.append({'x': float(px), 'z': float(pz), 'ix': float((qx - px) / d), 'iz': float((qz - pz) / d), 'w': float(w), 'cls': cls, 'L': float(L),
                             'name': (r['names'] or {}).get('primary') or ''})
    # 兩段隧道首尾相接的端點不是洞口
    P = np.array([[e['x'], e['z']] for e in ends])
    keep = []
    for i, e in enumerate(ends):
        d = np.hypot(P[:, 0] - e['x'], P[:, 1] - e['z']); d[i] = 1e9
        if (d < 6).any(): continue
        keep.append(e)
    pts = []
    for e in keep:
        pts.append((e['x'], e['z']))
        for s in IN_D: pts.append((e['x'] + e['ix'] * s, e['z'] + e['iz'] * s))
        pts.append((e['x'] - e['ix'] * 20, e['z'] - e['iz'] * 20))
    json.dump(keep, open(os.path.join(WORK, 'ends.json'), 'w'), ensure_ascii=False)
    np.array(pts, np.float32).tofile(os.path.join(WORK, 'nodes.f32'))
    print('tunnel ends', len(ends), 'portal candidates', len(keep))


def step2(out):
    ends = json.load(open(os.path.join(WORK, 'ends.json')))
    g = np.fromfile(os.path.join(WORK, 'ground.f32'), np.float32).reshape(len(ends), 2 + len(IN_D))
    tun = json.load(open(os.path.join(WORK, 'tun.json')))      # 觀音山隧道中心線點
    T = np.array(tun).reshape(-1, 2)
    # 46.00：挖空的大條隧道（bigtun.json）的洞口由隧道本身畫洞門，這裡不做
    BE = []
    bp = os.path.join(os.path.dirname(WORK.rstrip('/')), 'bt', 'bigtun.json')
    if os.path.exists(bp):
        for b in json.load(open(bp)): BE += [b['pts'][0:2], b['pts'][-3:-1]]
    BE = np.array(BE) if BE else np.zeros((0, 2))
    ok = []
    for e, gg in zip(ends, g):
        y0 = gg[0]; rise = gg[2:2 + 4].max() - y0      # 往內 30–80 m
        if np.min(np.hypot(T[:, 0] - e['x'], T[:, 1] - e['z'])) < 400: continue
        if len(BE) and np.min(np.hypot(BE[:, 0] - e['x'], BE[:, 1] - e['z'])) < 80: continue
        if rise < 8: continue
        if abs(e['x']) > 64000 or abs(e['z']) > 64000: continue
        e['y'] = float(min(y0, gg[-1] + 1.0)) if gg[-1] > 0 else float(y0); e['rise'] = float(rise)
        ok.append(e)
    # 併雙孔：距離 < 70 m、方向相近
    used = [False] * len(ok); groups = []
    for i, e in enumerate(ok):
        if used[i]: continue
        grp = [e]; used[i] = True
        for j in range(i + 1, len(ok)):
            f = ok[j]
            if used[j]: continue
            if math.hypot(f['x'] - e['x'], f['z'] - e['z']) < 70 and e['ix'] * f['ix'] + e['iz'] * f['iz'] > 0.8:
                grp.append(f); used[j] = True
        groups.append(grp)
    res = []
    for grp in groups:
        ix = sum(e['ix'] for e in grp); iz = sum(e['iz'] for e in grp); n = math.hypot(ix, iz); ix /= n; iz /= n
        # 洞門面放在最外面那個洞口（往外最遠）
        s = [e['x'] * ix + e['z'] * iz for e in grp]; k = int(np.argmin(s))
        cx = sum(e['x'] for e in grp) / len(grp); cz = sum(e['z'] for e in grp) / len(grp)
        along = s[k] - (cx * ix + cz * iz)
        cx += ix * along; cz += iz * along
        ops = []
        for e in grp:
            lat = (e['x'] - cx) * (-iz) + (e['z'] - cz) * ix      # 右手側 = (-iz, ix)
            ops.append([round(lat, 1), round(e['w'], 1)])
        ops.sort()
        y = min(e['y'] for e in grp)
        res.append({'x': round(cx, 1), 'z': round(cz, 1), 'y': round(y, 1), 'dx': round(ix, 4), 'dz': round(iz, 4), 'o': ops,
                    'n': grp[0]['name'], 'rise': round(max(e['rise'] for e in grp), 1)})
    json.dump(res, open(os.path.join(WORK, 'portals.json'), 'w'), ensure_ascii=False, indent=0)
    with open(out, 'w') as f:
        f.write('/** tools/d03_arena/portals.py 產生（45.99）：第三關山區道路隧道的洞口（觀音山隧道除外）。x, z = 洞門面中心、y = 路面高、dx, dz = 往山裡的方向、o = 各孔 [橫向位移（右手側正）, 路寬] */\n')
        f.write('export const D03_PORTALS: { x: number; z: number; y: number; dx: number; dz: number; o: [number, number][] }[] = ')
        f.write(json.dumps([{k: p[k] for k in ('x', 'z', 'y', 'dx', 'dz', 'o')} for p in res], separators=(',', ':')))
        f.write(';\n')
    print('portals', len(res), 'from', len(ok), 'kept of', len(ends))


if __name__ == '__main__':
    if sys.argv[1] == 'step1': step1()
    else: step2(sys.argv[3])
