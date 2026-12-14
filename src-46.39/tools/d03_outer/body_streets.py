#!/usr/bin/env python3
"""46.13：大台北本體版（使用者：大台北也要補上每一條街，甚至比較大條的巷）。由 outer_roads.py 改：
  範圍＝本體 ±64.8 km 扣掉高精緻度範圍（roads.png 已畫所有道路）；只收 residential/unclassified/living_street（三級路以上已有立體路面）：
  名稱為 路/大道/橋/街，或「…巷」（不含弄）且同名路段總長 ≥ 遊戲 400 m（真實 200 m）。
舊說明：46.09：外圈版（tools/d03_outer/outer_roads.py，由 d03_arena/rlines.py 改）。輸出 AZL2 = AZL1 每條多一個 float：是否為橋。
46.03（使用者：外圍道路貼圖品質太差：虛線長短不齊、碎點、沒有柏油質感、路緣直接切到草地）：
  高精緻度範圍（roads.png）以外的三級路以上，改成貼著地形的立體路面（Viaducts 分塊建立），不再用 16 m 一格的地面貼圖畫標線。
  這裡從 Overture 道路匯出中心線：橋、高架、隧道段照 aroads.py 去掉（有立體模型），半寬與單向判斷同 amarks.py。
  輸出 'AZL1' + int32 線數 + 每條 [int32 點數, float32 半寬, 單向, 等級, 起點路口半徑, 終點路口半徑] + float32 x,z …
用法：rlines.py OUT.bin"""
import sys, os, math, struct
import numpy as np, pyarrow.parquet as pq, shapely
from shapely import wkb, STRtree
from shapely.geometry import box
from shapely.ops import substring
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from build_d03_roads import W, WIDTH, bad_intervals, good_parts
HALF = 64800.0
KEEP = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
CLS = {c: i for i, c in enumerate(KEEP)}
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'world'))
meta = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'world', 'd03RoadsMeta.ts')).read()
import re
m = dict(re.findall(r'(\w+): (-?[\d.]+)', meta))
FX0, FZ0 = float(m['x0']), float(m['z0']); FX1, FZ1 = FX0 + float(m['nx']) * float(m['cell']), FZ0 + float(m['nz']) * float(m['cell'])
FOCUS = box(FX0 + 24, FZ0 + 24, FX1 - 24, FZ1 - 24)
ARENA = box(-HALF, -HALF, HALF, HALF)
# 46.14：五股工業區（使用者：這一帶要仔細做出來）在高精緻範圍（FOCUS，地面只有畫上去的路）內：框內所有道路都做立體路面（高架、國道除外，已有高架模型）
WG_LL = (121.438, 25.054, 121.464, 25.076)
_wa = W(np.array([WG_LL[0], WG_LL[2]]), np.array([WG_LL[3], WG_LL[1]]))
WGBOX = box(float(_wa[0][0]), float(_wa[1][0]), float(_wa[0][1]), float(_wa[1][1])).intersection(FOCUS)
# 46.25（導演：核心區小街也要立體路面）：整個高精緻範圍都照五股框的規則（三級路以上＋有名的街/路/≥200 m 的巷），國道/快速道路除外
ALLFOCUS = os.environ.get('D03_ALLFOCUS', '1') == '1'
if ALLFOCUS: WGBOX = FOCUS
_FB = FOCUS.bounds
tr_g = lambda g: shapely.transform(g, lambda c: np.stack(W(c[:, 0], c[:, 1]), 1))
ROWS = [r for r in pq.read_table('/home/user/geo/outer/rd/seg_all.parquet').to_pylist() if r['subtype'] == 'road' and r['bbox']['xmin'] < 121.80 and r['bbox']['xmax'] > 121.02 and r['bbox']['ymin'] < 25.50 and r['bbox']['ymax'] > 24.85]
NAMELEN = {}
for r in ROWS:
    nm = ((r['names'] or {}).get('primary') or '').strip()
    if nm and r['class'] in ('residential', 'unclassified', 'living_street'):
        NAMELEN[nm] = NAMELEN.get(nm, 0.0) + tr_g(wkb.loads(r['geometry'])).length
marked = []; deg = {}; endw = {}
for r in ROWS:
    if r['subtype'] != 'road' or r['class'] not in WIDTH: continue
    g = wkb.loads(r['geometry'])
    if g.geom_type != 'LineString': continue
    w0 = WIDTH[r['class']]
    wr = [x['value'] for x in (r['width_rules'] or []) if x.get('value')]
    if wr: w0 = float(np.clip(max(wr) * 2.0, 6.0, 40.0))
    gw = tr_g(g); c = np.asarray(gw.coords)
    for e in ((round(float(c[0, 0]), 1), round(float(c[0, 1]), 1)), (round(float(c[-1, 0]), 1), round(float(c[-1, 1]), 1))):
        deg[e] = deg.get(e, 0) + 1; endw[e] = max(endw.get(e, 0.0), w0)
    _b0 = r['bbox']; wg = WG_LL[0] <= (_b0['xmin'] + _b0['xmax']) / 2 <= WG_LL[2] and WG_LL[1] <= (_b0['ymin'] + _b0['ymax']) / 2 <= WG_LL[3]
    if ALLFOCUS and not wg:
        _gb = tr_g(g).bounds
        wg = _gb[2] > _FB[0] and _gb[0] < _FB[2] and _gb[3] > _FB[1] and _gb[1] < _FB[3]
    nok = True
    if r['class'] in KEEP:
        # 46.26（ROG：板橋等高精緻區外的大馬路只有地面畫的路與彎曲的 16 m 格標線）：本體範圍內、高精緻區外的三級路以上（含平面的國道/快速道路）也做立體路面；
        #   高精緻區內照舊不收國道/快速道路（那裡多是高架，已有模型）。橋段下面照舊跳過（Viaducts 有模型）
        if r['class'] in ('motorway', 'trunk'): wg = False
        nok = True; cl0 = CLS[r['class']]
    elif wg and r['class'] in ('residential', 'unclassified', 'living_street', 'service', 'unknown'):
        nm = ((r['names'] or {}).get('primary') or '').strip()
        big = bool(wr) and max(wr) >= 10.0
        named = bool(nm) and ('巷' not in nm) and ('弄' not in nm) and ('路' in nm[-4:] or '大道' in nm or nm.endswith('橋') or nm.endswith('街'))
        lane = bool(nm) and nm.endswith('巷') and ('弄' not in nm) and NAMELEN.get(nm, 0) >= 400.0
        nok = r['class'] in ('residential', 'unclassified', 'living_street') and (big or named or lane)
        if r['class'] == 'service' and not nm: continue
        w0 = float(np.clip(max(wr) * 2.0, 14.0, 24.0)) if big else (14.0 if named else (12.0 if nm.endswith('巷') else 9.0)); cl0 = -1
    else:
        # 46.11：加「…街」。46.10：使用者要全國 10 m 以上道路。OSM/Overture 小路幾乎沒有寬度標記，
        # 改用名稱判斷：residential/unclassified 名稱是「…路」「…大道」（不含巷、弄）或「…橋」，或寬度標記 ≥10 m（真實）。
        _b = r['bbox']; _cx = (_b['xmin'] + _b['xmax']) / 2; _cy = (_b['ymin'] + _b['ymax']) / 2
        _nm = ((r['names'] or {}).get('primary') or '').strip()
        _yh = 121.490 <= _cx <= 121.535 and 24.995 <= _cy <= 25.020
        # 永和：有名字的 service、unknown（多半是巷、弄）也收
        if not (r['class'] in ('residential', 'unclassified', 'living_street') or (_yh and _nm and r['class'] in ('service', 'unknown', 'pedestrian'))): continue
        nm = ((r['names'] or {}).get('primary') or '').strip()
        big = bool(wr) and max(wr) >= 10.0
        named = bool(nm) and ('巷' not in nm) and ('弄' not in nm) and (nm.endswith('路') or '路' in nm[-4:] or '大道' in nm or nm.endswith('橋') or nm.endswith('街') or '大街' in nm)
        lane = bool(nm) and nm.endswith('巷') and ('弄' not in nm) and NAMELEN.get(nm, 0) >= 400.0
        # 永和福和國中一帶（使用者：這一帶要仔細做出來）：框內所有 residential/living_street/unclassified（含巷、弄、無名路）
        cx = (r['bbox']['xmin'] + r['bbox']['xmax']) / 2; cy = (r['bbox']['ymin'] + r['bbox']['ymax']) / 2
        yh = 121.490 <= cx <= 121.535 and 24.995 <= cy <= 25.020
        if yh and not (big or named or lane): lane = True
        if not (big or named or lane): continue
        w0 = float(np.clip(max(wr) * 2.0, 14.0, 24.0)) if big else (14.0 if named else (12.0 if nm.endswith('巷') else 9.0)); cl0 = -1
    # 46.09：外圈沒有立體橋、隧道：隧道段不畫；橋段照畫，但標記成橋（路面高度在兩端之間直線內插，不貼著河谷）
    tun = []; brg = []
    for f in (r['road_flags'] or []):
        v = f.get('values') or []; bt = tuple(f['between']) if f.get('between') else (0.0, 1.0)
        if 'is_tunnel' in v: tun.append(bt)
        if 'is_bridge' in v: brg.append(bt)
    for rr in (r['level_rules'] or []):
        bt = tuple(rr['between']) if rr.get('between') else (0.0, 1.0)
        if rr['value'] < 0: tun.append(bt)
        elif rr['value'] > 0: brg.append(bt)
    cuts = sorted(set([0.0, 1.0] + [x for iv in tun + brg for x in iv]))
    for a, bb in zip(cuts[:-1], cuts[1:]):
        if bb - a < 1e-6: continue
        m = (a + bb) / 2
        if any(t0 <= m <= t1 for t0, t1 in tun): continue
        isb = any(t0 <= m <= t1 for t0, t1 in brg)
        seg = gw if (a <= 0 and bb >= 1) else substring(gw, a, bb, normalized=True)
        if isb and r['class'] in KEEP: continue      # 五股框內的主要道路橋：已有高架/橋模型
        if seg.length > 4: marked.append((seg, w0, r['class'] in ('motorway', 'trunk'), cl0, isb, nok, wg))
lines = [x[0] for x in marked]
tree = STRtree(lines)
one = []; hwe = []
for k, (l, w, mot, _, _b, _n, _w) in enumerate(marked):
    if (w >= 36.0 or w < 28.0) and not mot: one.append(False); hwe.append(w / 2); continue
    par = mot; dmin = 1e9
    for tt in (0.25, 0.5, 0.75):
        pm = l.interpolate(tt, normalized=True); pa = l.interpolate(max(0, tt * l.length - 5)); pb = l.interpolate(min(l.length, tt * l.length + 5))
        tv = np.array([pb.x - pa.x, pb.y - pa.y]); tv /= (np.linalg.norm(tv) + 1e-9)
        for j in tree.query(pm.buffer(w * 1.6)):
            if j == k: continue
            o = lines[j]; dd = o.distance(pm)
            if not (w * 0.25 < dd < w * 1.25) or marked[j][1] > 30.0 or marked[j][1] < 28.0: continue
            so = o.project(pm); qa = o.interpolate(max(0, so - 5)); qb = o.interpolate(min(o.length, so + 5))
            ov = np.array([qb.x - qa.x, qb.y - qa.y]); ov /= (np.linalg.norm(ov) + 1e-9)
            if abs(float(tv @ ov)) > 0.906: par = True; dmin = min(dmin, dd)
    one.append(par); hwe.append(min(w / 2, dmin / 2 + 0.5))
out = []; tot = 0.0
def jr(p):
    k = (round(float(p[0]), 1), round(float(p[1]), 1))
    return endw[k] / 2 + 6 if deg.get(k, 0) >= 3 else (0.0 if deg.get(k, 0) <= 1 else -1.0)      # -1：只是兩段相接（同一條路分段），標線照畫
nwg = 0
for k, (l, w, mot, cl, isb, nok, wg) in enumerate(marked):
    gs = []
    if nok: gs.append(l.intersection(ARENA).difference(FOCUS))
    if wg: gs.append(l.intersection(WGBOX)); nwg += 1
    parts = []
    for g in gs: parts += [g] if g.geom_type == 'LineString' else list(getattr(g, 'geoms', []))
    for p in parts:
        if p.geom_type != 'LineString' or p.length < 8: continue
        p = p.simplify(0.4)
        # 46.25（ROG：板橋寬路的車道虛線彎彎曲曲）：OSM 中心線的小折角乘上半寬會變成扭動的標線 → 每 6 m 重取樣、前後 18 m 平滑（端點不動）
        if p.length > 30:
            nn = int(p.length // 6) + 1
            q = np.array([p.interpolate(t, normalized=True).coords[0] for t in np.linspace(0, 1, nn + 1)])
            sm = q.copy()
            for i in range(1, len(q) - 1):
                k = min(3, i, len(q) - 1 - i)
                sm[i] = q[i - k:i + k + 1].mean(0)
            from shapely.geometry import LineString as _LS
            p = _LS(sm).simplify(0.3)
        c = np.asarray(p.coords, np.float32)
        out.append((c, hwe[k], one[k], cl, jr(c[0]), jr(c[-1]), isb)); tot += p.length
print('wugu', nwg, 'lines', len(out), 'km', round(tot / 1000), 'pts', sum(len(o[0]) for o in out))
with open(sys.argv[1], 'wb') as f:
    f.write(b'AZL2' + struct.pack('<i', len(out)))
    for c, hw, on, cl, j0, j1, isb in out: f.write(struct.pack('<i6f', len(c), hw, float(on), float(cl), j0, j1, float(isb)))
    for c, *_ in out: f.write(c.tobytes())
print('bytes', os.path.getsize(sys.argv[1]))
