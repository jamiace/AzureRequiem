#!/usr/bin/env python3
"""
45.98（使用者：路面有斷掉的地方都要接好，整張地圖都要查）：整張第三關地圖（±64.8 km）的高架道路與橋，接在 d03_struct.bin 原本的高架後面。
  原本只做高精緻度範圍（淡水、八里、林口、關渡）的三級路以上；範圍外的橋與高架沒有立體模型，地面道路畫在水底下 → 每條河都斷路。
  做法同 build_d03_struct.py 的 roads()：is_bridge 或 level ≥ 1、真實長度 ≥ 60 m 的區段做成高架；端點接到非高架的路就落地，
  引道照坡度 2.8% 從地面爬升到 LEVEL_H。另外補做高精緻度範圍內沒做的機慢車道、公車道、一般道路的橋（重陽橋、台北大橋機慢車引道…）。
  和原本的高架重疊（一半以上的點落在原本的橋面上）就不做。
兩段：step1 輸出節點 → tools/node/d03_ground_at.ts 用遊戲的地形算地面高 → step2 算橋面高、寫進 d03_struct.bin。
"""
import sys, os, json, math, heapq, struct
import numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.ops import substring
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_d03_roads import W
ROAD_W = {'motorway': 25.0, 'trunk': 25.0, 'primary': 28.0, 'secondary': 22.0, 'tertiary': 18.0,
          'unclassified': 14.0, 'residential': 12.0, 'living_street': 10.0, 'service': 10.0}      # 後四種：45.98 新增【提案】
LEVEL_H = {1: 9.0, 2: 16.0, 3: 23.0}
GRADE = 0.028
SKIP_NAMES = ('淡江大橋', '關渡大橋')
WORK = sys.argv[2]


def merge_iv(iv):
    iv = sorted(iv); out = []
    for a, b in iv:
        if out and a <= out[-1][1] + 1e-6: out[-1] = (out[-1][0], max(out[-1][1], b))
        else: out.append((a, b))
    return out


def ivs(rules, pred):
    return [(0.0, 1.0) if not r.get('between') else (float(r['between'][0]), float(r['between'][1])) for r in (rules or []) if pred(r)]


KEEP = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')      # 高精緻度範圍外地面只畫這幾級（aroads），橋也只做這幾級
FOC = (-16120.0, -9352.0, -16120.0 + 4534 * 8, -9352.0 + 5288 * 8)      # d03RoadsMeta.ts 的範圍


def coast():
    from PIL import Image
    import scipy.ndimage as nd
    a = np.asarray(Image.open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'terrain', 'd03', 'coast_sdf.png')))[..., 0].astype(np.float32) - 128
    n = a.shape[0]
    return lambda x, z: nd.map_coordinates(a, [(np.asarray(z) + 64800) / 129600 * n - 0.5, (np.asarray(x) + 64800) / 129600 * n - 0.5], order=1, mode='nearest')


def water_runs(x, z, shore):
    # 45.98：路線經過水面（海岸距離場 < 0，畫面上是水）的區段：地面道路畫在水底下看不到 → 也要做成橋（短的就是貼著水面的低橋）
    seg = np.hypot(np.diff(x), np.diff(z)); cum = np.concatenate([[0], np.cumsum(seg)]); Lw = cum[-1]
    if Lw < 4: return []
    t = np.arange(0, Lw + 1e-6, 4.0); xs = np.interp(t, cum, x); zs = np.interp(t, cum, z)
    wet = shore(xs, zs) < 0
    out = []; k = 0
    while k < len(t):
        if not wet[k]: k += 1; continue
        j = k
        while j < len(t) and wet[j]: j += 1
        if t[min(j, len(t) - 1)] - t[k] >= 8: out.append((max(0.0, (t[k] - 16) / Lw), min(1.0, (t[min(j, len(t) - 1)] + 16) / Lw)))
        k = j
    return out


def step1():
    rows = pq.read_table('/home/user/geo/ov/seg.parquet').to_pylist()
    shore = coast()
    subs = []; allends = {}
    key = lambda c: (round(c[0], 6), round(c[1], 6))
    for r in rows:
        if r['subtype'] != 'road': continue
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'LineString': continue
        W0 = ROAD_W.get(r['class'])
        br = ivs(r['road_flags'], lambda f: 'is_bridge' in (f.get('values') or []))
        lv = [(iv, rr['value']) for rr in (r['level_rules'] or []) for iv in ivs([rr], lambda x: x['value'] >= 1)]
        el = merge_iv(br + [iv for iv, _ in lv])
        def reg(el):
            for k, e in enumerate((key(g.coords[0]), key(g.coords[-1]))):
                at = float(k); onEl = any(a - 1e-6 <= at <= b + 1e-6 for a, b in el)
                allends.setdefault(e, []).append(onEl and W0 is not None)
        nm = (r['names'] or {}).get('primary') or ''
        lon, lat = np.array(g.coords).T; gx, gz = W(lon, lat)
        cx, cz = float(np.mean(gx)), float(np.mean(gz))
        inF = FOC[0] <= cx <= FOC[2] and FOC[1] <= cz <= FOC[3]
        if W0 is None or any(s in nm for s in SKIP_NAMES) or (not inF and r['class'] not in KEEP): reg(el); continue
        el = [iv for iv in el if (iv[1] - iv[0]) * g.length * 111320 >= 60]
        el = merge_iv(el + water_runs(gx, gz, shore))
        reg(el)
        for a, b in el:
            sl = substring(g, a, b, normalized=True)
            if sl.length <= 0: continue
            levs = [v for (iv, v) in lv if iv[0] <= (a + b) / 2 <= iv[1]]
            subs.append({'g': sl, 'w': W0, 'lev': max(levs) if levs else 1, 'ga': bool(a > 1e-6), 'gb': bool(b < 1 - 1e-6)})
    for s in subs:
        s['ga'] = bool(s['ga'] or not any(allends.get(key(s['g'].coords[0]), [False])))
        s['gb'] = bool(s['gb'] or not any(allends.get(key(s['g'].coords[-1]), [False])))
    nodes = {}; npos = []; lines = []
    def nid(x, z):
        k = (round(x / 2.0), round(z / 2.0))
        if k not in nodes: nodes[k] = len(npos); npos.append((float(x), float(z)))
        return nodes[k]
    for s in subs:
        lon, lat = np.array(s['g'].coords).T; x, z = W(lon, lat)
        if np.all(np.abs(x) > 64800) or np.all(np.abs(z) > 64800): continue
        seg = np.hypot(np.diff(x), np.diff(z)); Lw = seg.sum()
        if Lw < 20: continue
        n = max(2, int(math.ceil(Lw / 24.0)) + 1)
        t = np.linspace(0, Lw, n); cum = np.concatenate([[0], np.cumsum(seg)])
        xs = np.interp(t, cum, x); zs = np.interp(t, cum, z)
        ids = [nid(xs[0], zs[0])]
        for i in range(1, n - 1): ids.append(len(npos)); npos.append((float(xs[i]), float(zs[i])))
        ids.append(nid(xs[-1], zs[-1]))
        lines.append({'w': s['w'], 'lev': s['lev'], 'ga': s['ga'], 'gb': s['gb'], 'ids': ids})
    json.dump({'npos': npos, 'lines': lines}, open(os.path.join(WORK, 'via1.json'), 'w'))
    np.array(npos, np.float32).tofile(os.path.join(WORK, 'nodes.f32'))
    print('lines', len(lines), 'nodes', len(npos))


def step2(structPath, outPath):
    d = json.load(open(os.path.join(WORK, 'via1.json')))
    P = np.array(d['npos']); N = len(P)
    gnd = np.fromfile(os.path.join(WORK, 'ground.f32'), np.float32).astype(np.float64)
    near = np.fromfile(os.path.join(WORK, 'near.f32'), np.float32).reshape(-1, 3).astype(np.float64)      # 到原有高架的距離、寬、橋面高
    # 每條線切成「不在原有橋面上」的幾段（節點完全落在原有橋面裡 = 已經有了）；每段往兩邊多帶一個節點，接到原有橋面（高度固定成原有橋面）
    lines = []; anchor = {}
    for l in d['lines']:
        ids = l['ids']; inside = [near[i, 0] <= near[i, 1] / 2 - l['w'] / 2 + 1.5 for i in ids]
        k = 0
        while k < len(ids):
            if inside[k]: k += 1; continue
            j = k
            while j < len(ids) and not inside[j]: j += 1
            a0, a1 = max(0, k - 1), min(len(ids), j + 1)
            run = ids[a0:a1]
            if len(run) >= 3 or (a0 == 0 and a1 == len(ids)):
                if a0 < k: anchor[ids[a0]] = near[ids[a0], 2]
                if a1 > j: anchor[ids[a1 - 1]] = near[ids[a1 - 1], 2]
                lines.append({'w': l['w'], 'lev': l['lev'], 'ga': l['ga'] and a0 == 0, 'gb': l['gb'] and a1 == len(ids), 'ids': run})
            k = j
    print('new line runs', len(lines), 'anchors', len(anchor), 'from', len(d['lines']))
    adj = [[] for _ in range(N)]
    for l in lines:
        ids = l['ids']
        for i in range(len(ids) - 1):
            w = float(np.hypot(*(P[ids[i + 1]] - P[ids[i]]))); adj[ids[i]].append((ids[i + 1], w)); adj[ids[i + 1]].append((ids[i], w))
    tgt = np.zeros(N)
    for l in lines:
        for i in l['ids']: tgt[i] = max(tgt[i], LEVEL_H[min(3, max(1, l['lev']))])
    def dij(src):
        dist = np.full(N, 1e9); q = []
        for i, h0 in src:
            if h0 < dist[i]: dist[i] = h0; heapq.heappush(q, (h0, i))
        while q:
            dd, i = heapq.heappop(q)
            if dd > dist[i]: continue
            for j, w in adj[i]:
                if dd + w < dist[j]: dist[j] = dd + w; heapq.heappush(q, (dd + w, j))
        return dist
    gsrc = [(i, 0.0) for l in lines for flag, i in ((l['ga'], l['ids'][0]), (l['gb'], l['ids'][-1])) if flag and i not in anchor]
    dist = dij(gsrc)
    above = np.minimum(tgt, GRADE * dist)
    deck = gnd + above
    # 錨點（接到原有橋面）：往外每公尺最多降 GRADE（引道坡度）
    A = np.full(N, -1e9)
    for a, h in anchor.items():
        da = dij([(a, 0.0)]); m = da < 1e8; A[m] = np.maximum(A[m], h - GRADE * da[m])
    deck = np.maximum(deck, A)
    for a, h in anchor.items(): deck[a] = h
    used = np.array(sorted({i for l in lines for i in l['ids']}))
    fixed = set(anchor) | {i for i in used if dist[i] <= 0}
    for it in range(30):
        nd_ = deck.copy()
        for i in used:
            if i in fixed or not adj[i]: continue
            nd_[i] = 0.5 * deck[i] + 0.5 * np.mean([deck[j] for j, _ in adj[i]])
        deck = np.maximum(nd_, gnd + np.minimum(above, 2.5))
        deck = np.where(dist <= 0, gnd, deck)
        for a, h in anchor.items(): deck[a] = h
    b = bytearray(open(structPath, 'rb').read())
    nl, nlp = struct.unpack_from('<2i', b, 12)
    nb, nbp = struct.unpack_from('<2i', b, 4)
    # 找到 lines 區塊的起點（AZS2）：20 + nb*4 + nb*16 + nb*8 + nbp*4（補到 4 的倍數）
    o = 20 + nb * 4 + nb * 16 + nb * 8 + nbp * 4; o = (o + 3) & ~3
    li = np.frombuffer(bytes(b[o:o + nl * 16]), np.float32).reshape(nl, 4)
    old_pts = bytes(b[o + nl * 16:])
    assert len(old_pts) == int(li[:, 0].sum()) * 16, (len(old_pts), li[:, 0].sum())
    newli = [[len(l['ids']), 0, l['w'], 0] for l in lines]
    newpts = b''.join(np.array([(P[i, 0], P[i, 1], deck[i], gnd[i]) for i in l['ids']], np.float32).tobytes() for l in lines)
    out = bytes(b[:o]) + li.tobytes() + np.array(newli, np.float32).reshape(-1, 4).tobytes() + old_pts + newpts
    out = bytearray(out); struct.pack_into('<2i', out, 12, nl + len(lines), nlp + sum(len(l['ids']) for l in lines))
    open(outPath, 'wb').write(out)
    print('lines', nl, '->', nl + len(lines), 'km', round(sum(np.hypot(*np.diff(P[l['ids']], axis=0).T).sum() for l in lines) / 1000))



def step3(path, outPath):
    """45.98：懸空的高架端點（沒接到別的高架、不在隧道口、橋面離地 > 1.5 m）→ 沿這條線照引道坡度降到地面。
    包括原本高精緻度範圍裡的（淡江大橋、關渡大橋等特殊橋 main > 0、觀音山隧道引道除外）。改完再檢查一次（降下來可能讓接在它上面的匝道變懸空），最多 4 輪"""
    import re
    b = bytearray(open(path, 'rb').read())
    nb, nbp, nl, nlp = struct.unpack_from('<4i', b, 4)
    o = 20 + nb * 4 + nb * 16 + nb * 8 + nbp * 4; o = (o + 3) & ~3
    li = np.frombuffer(bytes(b[o:o + nl * 16]), np.float32).reshape(nl, 4).copy()
    pts = np.frombuffer(bytes(b[o + nl * 16:]), np.float32).copy()
    starts = np.concatenate([[0], np.cumsum(li[:, 0].astype(int))])
    L = [pts[starts[i] * 4:starts[i + 1] * 4].reshape(-1, 4) for i in range(nl)]
    tun = json.loads(re.search(r'D03_TUNNELS[^=]*= (\[.*\]);', open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'world', 'd03Tunnels.ts'), encoding='utf8').read()).group(1))
    TP = np.concatenate([np.array(t['pts']).reshape(-1, 3)[:, :2] for t in tun])
    nearTun = [bool(len(TP)) and np.min(np.hypot(TP[None, :, 0] - Q[::4, None, 0], TP[None, :, 1] - Q[::4, None, 1])) < 300 for Q in L]
    for it in range(4):
        segs = []
        for i, Q in enumerate(L):
            for k in range(len(Q) - 1): segs.append((Q[k, 0], Q[k, 1], Q[k, 2], Q[k + 1, 0], Q[k + 1, 1], Q[k + 1, 2], li[i, 2], i))
        S = np.array(segs)
        E = np.array([(Q[q, 0], Q[q, 1], i) for i, Q in enumerate(L) for q in (0, len(Q) - 1)])
        fixed = 0
        for i, Q in enumerate(L):
            if li[i, 3] > 0 or nearTun[i]: continue
            for q in (0, len(Q) - 1):
                x, z, y, g = Q[q]
                if y - g <= 1.5: continue
                m = (np.abs(E[:, 0] - x) < 9) & (np.abs(E[:, 1] - z) < 9) & (E[:, 2] != i)
                if m.any(): continue
                c = (np.abs(S[:, 0] - x) < 80) & (np.abs(S[:, 1] - z) < 80) & (S[:, 7] != i)
                ok = False
                for s in S[c]:
                    dx, dz = s[3] - s[0], s[4] - s[1]; l2 = dx * dx + dz * dz or 1; t = min(1, max(0, ((x - s[0]) * dx + (z - s[1]) * dz) / l2))
                    if math.hypot(s[0] + dx * t - x, s[1] + dz * t - z) <= s[6] / 2 + 3 and abs(s[2] + (s[5] - s[2]) * t - y) < 4: ok = True; break
                if ok: continue
                order = range(len(Q)) if q == 0 else range(len(Q) - 1, -1, -1)
                sd = 0.0; prev = None
                for k in order:
                    if prev is not None: sd += math.hypot(Q[k, 0] - Q[prev, 0], Q[k, 1] - Q[prev, 1])
                    cap = Q[k, 3] + GRADE * sd
                    if Q[k, 2] <= cap: break
                    Q[k, 2] = cap; prev = k
                    prev = k
                fixed += 1
        print('round', it, 'lowered ends', fixed)
        if not fixed: break
    newpts = np.concatenate([Q.ravel() for Q in L]).astype(np.float32)
    open(outPath, 'wb').write(bytes(b[:o + nl * 16]) + newpts.tobytes())


if __name__ == '__main__':
    if sys.argv[1] == 'step1': step1()
    elif sys.argv[1] == 'step2': step2(sys.argv[3], sys.argv[4])
    else: step3(sys.argv[3], sys.argv[4])
