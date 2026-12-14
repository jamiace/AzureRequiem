#!/usr/bin/env python3
"""46.00（使用者：比較寬、比較大條的道路隧道要比照觀音山隧道挖空，飛機可以飛進飛出）：
step1：Overture 的國道／快速道路／省道（motorway、trunk、primary）隧道區段，首尾相接的段串成一管；兩端都在地圖內、長 ≥ 200 m 才做；
       每 10 m 取中心線點 → d03_ground_at.ts 算地面高。
step2：路面高 = 兩端洞口地面高之間線性；挖開長度 cut = 洞口往內到山體蓋得住拱頂（地面比拱頂高 3 m）為止；
       中間山體蓋不住（山谷）的管不做（列出來）→ 寫 bigtun.json 給 merge 步驟接到 d03Tunnels.ts 後面。
用法：bigtun.py step1 WORK ／ bigtun.py step2 WORK"""
import sys, os, json, math
import numpy as np, pyarrow.parquet as pq
from shapely import wkb
from shapely.ops import substring
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from build_d03_roads import W
BIG = ('motorway', 'trunk', 'primary')
WK = sys.argv[2]
TW, TH = 37.5, 22.5      # 同觀音山隧道
LAT = (-TW / 2 - 2, -TW / 4, 0.0, TW / 4, TW / 2 + 2)


def ivs(rules, pred):
    return [(0.0, 1.0) if not r.get('between') else (float(r['between'][0]), float(r['between'][1])) for r in (rules or []) if pred(r)]


def merge_iv(iv):
    iv = sorted(iv); out = []
    for a, b in iv:
        if out and a <= out[-1][1] + 1e-6: out[-1] = (out[-1][0], max(out[-1][1], b))
        else: out.append((a, b))
    return out


def step1():
    pieces = []
    for r in pq.read_table('/home/user/geo/ov/seg.parquet').to_pylist():
        if r['subtype'] != 'road' or r['class'] not in BIG: continue
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'LineString': continue
        tu = ivs(r['road_flags'], lambda f: 'is_tunnel' in (f.get('values') or []))
        tu += [iv for rr in (r['level_rules'] or []) for iv in ivs([rr], lambda x: x['value'] < 0)]
        for a, b in merge_iv(tu):
            sl = substring(g, a, b, normalized=True)
            lon, lat = np.array(sl.coords).T; x, z = W(lon, lat)
            if len(x) < 2: continue
            pieces.append({'p': np.stack([x, z], 1), 'n': (r['names'] or {}).get('primary') or '', 'c': r['class']})
    # 46.00（使用者：洞口和外面的道路要接得漂亮）：洞口外接著的那條路（非隧道段）往外 160 m 的中心線 → 引道
    outs = []
    for r in pq.read_table('/home/user/geo/ov/seg.parquet').to_pylist():
        if r['subtype'] != 'road' or r['class'] not in BIG: continue
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'LineString': continue
        tu = ivs(r['road_flags'], lambda f: 'is_tunnel' in (f.get('values') or []))
        tu += [iv for rr in (r['level_rules'] or []) for iv in ivs([rr], lambda x: x['value'] < 0)]
        lon, lat = np.array(g.coords).T; x, z = W(lon, lat); P = np.stack([x, z], 1)
        if not tu: outs.append(P); continue
        cut = merge_iv(tu); prev = 0.0
        for a, b in cut + [(1.0, 1.0)]:
            if a - prev > 1e-4:
                sl = substring(g, prev, a, normalized=True); lo, la = np.array(sl.coords).T; xx, zz = W(lo, la); outs.append(np.stack([xx, zz], 1))
            prev = b
    OE = np.array([[o[0][0], o[0][1], o[-1][0], o[-1][1]] for o in outs])
    def approach(px, pz, ix, iz):
        # 從洞口 (px, pz) 往外（-ix, -iz 方向）找接著的路，沿路走 160 m
        pts = [(px, pz)]; cx, cz, dx, dz = px, pz, -ix, -iz; used = set()
        while True:
            tot = sum(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1))
            if tot >= 160: break
            best = None
            for j in range(len(outs)):
                if j in used: continue
                for e in (0, 1):
                    ex, ez = OE[j, e * 2], OE[j, e * 2 + 1]
                    if math.hypot(ex - cx, ez - cz) > 8: continue
                    Q = outs[j] if e == 0 else outs[j][::-1]
                    if len(Q) < 2: continue
                    v = Q[min(2, len(Q) - 1)] - Q[0]; vl = math.hypot(*v) or 1
                    al = (v[0] * dx + v[1] * dz) / vl
                    if al > 0.6 and (best is None or al > best[0]): best = (al, j, Q)
            if not best: break
            used.add(best[1]); Q = best[2]
            for q in Q[1:]: pts.append((float(q[0]), float(q[1])))
            v = Q[-1] - Q[-2]; vl = math.hypot(*v) or 1; dx, dz = v[0] / vl, v[1] / vl; cx, cz = Q[-1]
        return [round(v, 1) for p in pts for v in p] if len(pts) > 1 else []
    # 串接：端點相距 < 6 m 而且方向接得上
    used = [False] * len(pieces); bores = []
    def ends(p): return p['p'][0], p['p'][-1]
    for i in range(len(pieces)):
        if used[i]: continue
        used[i] = True; chain = pieces[i]['p']; names = {pieces[i]['n']}; cls = {pieces[i]['c']}
        grow = True
        while grow:
            grow = False
            for j in range(len(pieces)):
                if used[j]: continue
                q = pieces[j]['p']
                if np.hypot(*(q[0] - chain[-1])) < 6: chain = np.vstack([chain, q[1:]])
                elif np.hypot(*(q[-1] - chain[0])) < 6: chain = np.vstack([q[:-1], chain])
                else: continue
                used[j] = True; names.add(pieces[j]['n']); cls.add(pieces[j]['c']); grow = True
        seg = np.hypot(*np.diff(chain, axis=0).T); L = seg.sum()
        if L / 2 < 200: continue
        if np.abs(chain).max() > 63500: continue
        cum = np.concatenate([[0], np.cumsum(seg)]); t = np.linspace(0, L, max(2, int(math.ceil(L / 10)) + 1))
        P = np.stack([np.interp(t, cum, chain[:, 0]), np.interp(t, cum, chain[:, 1])], 1)
        d0 = P[min(4, len(P) - 1)] - P[0]; d0 /= (math.hypot(*d0) or 1); d1 = P[max(0, len(P) - 5)] - P[-1]; d1 /= (math.hypot(*d1) or 1)
        ap = [approach(P[0, 0], P[0, 1], d0[0], d0[1]), approach(P[-1, 0], P[-1, 1], d1[0], d1[1])]
        bores.append({'pts': P.round(1).tolist(), 'n': '/'.join(sorted(x for x in names if x)), 'c': sorted(cls), 'L': float(L), 'ap': ap})
    json.dump(bores, open(os.path.join(WK, 'bores.json'), 'w'), ensure_ascii=False)
    # 46.00：每點取 5 個橫向位置（同 test/tunnelcover-test.ts：±(半寬 + 2)、±半寬 / 2、中心），山體覆蓋取最小的
    allp = []
    for b in bores:
        P = np.array(b['pts']); n = len(P)
        for k in range(n):
            a_, b_ = max(0, k - 1), min(n - 1, k + 1); d = P[b_] - P[a_]; d /= (np.hypot(*d) or 1); nx, nz = -d[1], d[0]
            for o in LAT: allp.append((P[k, 0] + nx * o, P[k, 1] + nz * o))
    allp = np.array(allp, np.float32)
    allp.tofile(os.path.join(WK, 'nodes.f32'))
    print('bores', len(bores), 'pts', len(allp))


def step2():
    bores = json.load(open(os.path.join(WK, 'bores.json')))
    g = np.fromfile(os.path.join(WK, 'ground.f32'), np.float32).astype(float)
    k = 0; out = []; rej = []
    allP = [np.array(b['pts']) for b in bores]
    for b in bores:
        n = len(b['pts']); G5 = g[k:k + n * 5].reshape(n, 5); k += n * 5
        gg = G5[:, 2].copy(); gmin = G5.min(1)
        P0 = allP[bores.index(b)]; P = np.array(b['pts']); seg = np.hypot(*np.diff(P, axis=0).T); S = np.concatenate([[0], np.cumsum(seg)]); L = S[-1]
        y0, y1 = float(gg[0]), float(gg[-1])
        # 洞口：往內 30–80 m 的地面要比洞口高 ≥ 8 m（真的鑽進山裡）
        def rise(e):
            idx = [i for i in range(n) if 30 <= (S[i] if e == 0 else L - S[i]) <= 80]
            return (gg[idx].max() - (y0 if e == 0 else y1)) if idx else 0
        deck = y0 + (y1 - y0) * S / L
        # 中間經過山谷（地面比拱頂高不到 3 m）：路面往下壓（坡度最多 4%），隧道從山谷底下穿過；洞口的路面高不變
        cap = gmin - TH - 3.0
        for _ in range(2):
            ok = (gmin - (deck + TH)) >= 3
            i0 = 0
            while i0 < n and not ok[i0]: i0 += 1
            i1 = n - 1
            while i1 >= 0 and not ok[i1]: i1 -= 1
            if i0 > i1: break
            env = np.full(n, np.inf)
            for j in range(i0, i1 + 1):
                if cap[j] < deck[j]: env = np.minimum(env, cap[j] + 0.04 * np.abs(S - S[j]))
            deck = np.minimum(deck, env)
        ok = (gmin - (deck + TH)) >= 3
        i0 = 0
        while i0 < n and not ok[i0]: i0 += 1
        i1 = n - 1
        while i1 >= 0 and not ok[i1]: i1 -= 1
        bad_mid = [S[i] for i in range(i0, i1 + 1) if not ok[i]] if i0 <= i1 else [0]
        moved = max(abs(deck[0] - y0), abs(deck[-1] - y1))
        c0 = S[min(i0, n - 1)]; c1 = L - S[max(i1, 0)]
        info_mid = len(bad_mid) * 10
        info = {'n': b['n'], 'c': b['c'], 'L': round(L), 'y0': round(y0, 1), 'y1': round(y1, 1), 'r0': round(rise(0), 1), 'r1': round(rise(1), 1), 'cut': [round(c0), round(c1)], 'grade': round((y1 - y0) / L * 100, 2), 'mid': info_mid, 'low': round(float(y0 + (y1 - y0) * 0.5 - deck[n // 2]), 1), 'moved': round(float(moved), 2)}
        if min(rise(0), rise(1)) < 1 or max(rise(0), rise(1)) < 8 or bad_mid or moved > 0.5 or max(c0, c1) > 750 or '觀音山' in b['n']:
            rej.append(info); continue
        pts = []
        for i in range(n): pts += [round(P[i, 0], 1), round(P[i, 1], 1), round(float(deck[i]), 2)]
        info['pts'] = pts; info['ap'] = b.get('ap')
        # 雙孔間距：寬 = min(37.5, 中心距 − 10)
        from scipy.spatial import cKDTree
        dmin = 1e9
        for j, Q in enumerate(allP):
            if Q is P0: continue
            d, _ = cKDTree(Q).query(P0); dmin = min(dmin, float(d.min()))
        info['w'] = round(min(TW, dmin - 10), 1); info['h'] = round(min(TH, info['w'] * 0.6), 1); info['dmin'] = round(dmin, 1)
        out.append(info)
    json.dump(out, open(os.path.join(WK, 'bigtun.json'), 'w'), ensure_ascii=False)
    for o in out: print('OK ', {k: v for k, v in o.items() if k != 'pts'})
    for o in rej: print('REJ', o)




def step3(out):
    """寫 src/world/d03TunnelsBig.ts（接在 d03Tunnels.ts 的觀音山隧道後面）"""
    B = json.load(open(os.path.join(WK, 'bigtun.json')))
    # 引道（46.00 第二輪，ROG 實飛：有些洞口外沒有引道、只剩一塊沒有標線的灰色路面）：
    #   1. 先把每條引道截到 160 m；兩座隧道之間的連絡道（引道的盡頭在另一座隧道洞口 40 m 內）且全長 < 320 m → 兩邊各做到中點，接成一條
    #   2. 再和其他（已截短的）引道、其他隧道比：中心線靠近到 31 m（兩條 15.5 m 半寬的路面會重疊）以內就停；連絡道的另一半不算
    #   原本拿「沒截短」的引道比，兩座隧道之間的那段路（幾百 m 到幾 km）把對面洞口的引道整條判成重疊、刪掉
    from scipy.spatial import cKDTree
    ends = {}
    for i, b in enumerate(B):
        P = np.array(b['pts']).reshape(-1, 3)
        ends[(i, 0)] = P[0, :2]; ends[(i, 1)] = P[-1, :2]
    def cumlen(A):
        seg = np.hypot(*np.diff(A, axis=0).T); return np.concatenate([[0], np.cumsum(seg)])
    def cut_at(A, cum, stop):
        keep = [A[k] for k in range(len(A)) if cum[k] < stop] + [[np.interp(stop, cum, A[:, 0]), np.interp(stop, cum, A[:, 1])]]
        return np.array(keep)
    capped, partner = {}, {}
    for i, b in enumerate(B):
        for e in (0, 1):
            A = np.array(b['ap'][e] or []).reshape(-1, 2)
            if len(A) < 2: capped[(i, e)] = None; continue
            cum = cumlen(A); cap = 160.0
            far = A[-1]; best = min(((float(np.hypot(*(far - v))), k) for k, v in ends.items() if k[0] != i), default=(1e9, None))
            if best[0] < 40 and cum[-1] < 320: cap = cum[-1] / 2; partner[(i, e)] = best[1]
            capped[(i, e)] = cut_at(A, cum, min(cap, cum[-1]))
    for i, b in enumerate(B):
        for e in (0, 1):
            A = capped[(i, e)]
            if A is None: b['ap'][e] = []; continue
            pk = partner.get((i, e))
            oth = []
            for j, c in enumerate(B):
                if j == i or (pk and j == pk[0]): continue
                oth.append(np.array(c['pts']).reshape(-1, 3)[:, :2])
                for ee in (0, 1):
                    if capped[(j, ee)] is not None: oth.append(capped[(j, ee)])
            tr = cKDTree(np.vstack(oth))
            cum = cumlen(A); stop = cum[-1]
            for d in np.arange(0, stop, 2.0):
                q = np.array([np.interp(d, cum, A[:, 0]), np.interp(d, cum, A[:, 1])])
                if tr.query(q)[0] < 31: stop = d; break
            if stop < 12: b['ap'][e] = []; print('  no approach', i + 2, e); continue
            b['ap'][e] = [round(float(v), 1) for p in cut_at(A, cum, stop) for v in p]
            if stop < 60: print('  short approach', i + 2, e, round(stop))
    with open(out, 'w') as f:
        f.write('/** tools/d03_arena/bigtun.py 產生（46.00）：觀音山以外、比較大條的道路隧道（國道、快速道路、省道；Overture 道路資料，ODbL），比照觀音山隧道挖空、可以飛進去。\n')
        f.write(' *  pts = [x, z, 路面高] × n（每 10 m 一點；路面在兩端洞口之間線性，經過山谷時往下壓）、w = 寬、h = 淨高、cut = 兩端挖開的長度、n = 名稱 */\n')
        f.write('export const D03_TUNNELS_BIG: { w: number; h: number; cut?: [number, number]; pts: number[]; n?: string; ap?: number[][] }[] = ')
        f.write(json.dumps([{'w': b['w'], 'h': b['h'], 'cut': b['cut'], 'pts': b['pts'], 'n': b['n'], 'ap': b.get('ap')} for b in B], ensure_ascii=False, separators=(',', ':')))
        f.write(';\n')
    print('bores', len(B))


if __name__ == '__main__':
    {'step1': lambda: step1(), 'step2': lambda: step2(), 'step3': lambda: step3(sys.argv[3])}[sys.argv[1]]()
