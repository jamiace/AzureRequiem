#!/usr/bin/env python3
"""46.40：新竹細部區道路 → 改寫 assets/terrain/lazy/d03_oroads.bin（AZL2，gzip）
  外圈道路（Overture，三級路以上＋名稱是路／街）在新竹框內的部分拿掉，換成框內 OSM 全部道路類型（貼著細部地形的立體路面，Viaducts 同一套）：
    快速道路～三級路、一般道路、巷弄、服務道路、人行道、步道、自行車道、階梯、產業道路。橋（bridge）標成橋；隧道、地下的不畫。
  寬度（真實 m）：width 標記 → lanes × 3.3 → 類別預設；遊戲寬度 ×2。服務道路以下（服務道路、人行、步道、自行車、階梯、產業道路）不畫標線（j0、j1 = 1e4）。
  檢查：框邊外圈道路斷點能不能接上 OSM 道路端點／線（5 m 內）、非橋路段落在水面上的長度、過短碎段。結果寫 <GEO>/roads_report.json。
用法：roads.py <舊 d03_oroads.bin> <新 d03_oroads.bin>"""
import sys, os, re, gzip, json, struct, collections, numpy as np
from shapely.geometry import LineString, box, Point
from shapely.strtree import STRtree
import cfg, osm
S = cfg.S
BOX = box(cfg.X0, cfg.Z0, cfg.X1, cfg.Z1)
KEEP = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary'); CLS = {c: i for i, c in enumerate(KEEP)}
REAL_W = {'motorway': 15, 'trunk': 15, 'primary': 14, 'secondary': 10, 'tertiary': 8, 'motorway_link': 7, 'trunk_link': 7, 'primary_link': 7, 'secondary_link': 6, 'tertiary_link': 6,
          'unclassified': 6, 'residential': 6, 'living_street': 4.5, 'road': 6, 'busway': 7, 'service': 4, 'pedestrian': 5, 'track': 3, 'footway': 2, 'path': 1.8, 'cycleway': 2.2, 'steps': 2, 'bridleway': 2, 'corridor': 2}
QUIET = {'service', 'pedestrian', 'track', 'footway', 'path', 'cycleway', 'steps', 'bridleway', 'corridor'}
def num(v):
    m = re.match(r'\s*([0-9]+(?:\.[0-9]+)?)', str(v)) if v is not None else None; return float(m.group(1)) if m else None
def read(p):
    b = gzip.decompress(open(p, 'rb').read()); assert b[:4] == b'AZL2'
    n = struct.unpack_from('<i', b, 4)[0]; o = 8; H = []
    for i in range(n): H.append(struct.unpack_from('<i6f', b, o)); o += 28
    L = []
    for h in H: c = np.frombuffer(b, np.float32, h[0] * 2, o).reshape(-1, 2).copy(); o += h[0] * 8; L.append([c] + list(h[1:]))
    return L
def write(p, L):
    out = [b'AZL2', struct.pack('<i', len(L))]
    for c, hw, on, cl, j0, j1, isb in L: out.append(struct.pack('<i6f', len(c), hw, on, cl, j0, j1, isb))
    for c, *_ in L: out.append(np.ascontiguousarray(c, np.float32).tobytes())
    open(p, 'wb').write(gzip.compress(b''.join(out), 9))
_wq = np.load(os.path.join(cfg.GEO, 'water.npy')); W = (_wq > -32768) & (_wq / 4.0 > np.load(os.path.join(cfg.GEO, 'shaped.npy')))      # 看得到的水面（水位高於地面；外擴的岸邊兩格不算）
def wet(x, z):
    i = int((x - cfg.X0) / cfg.STEP + 0.5); j = int((z - cfg.Z0) / cfg.STEP + 0.5)
    return 0 <= i < W.shape[1] and 0 <= j < W.shape[0] and W[j, i]
def main(src, dst):
    old = read(src); keep = []; cut_ends = []; removed_km = 0.0
    for c, hw, on, cl, j0, j1, isb in old:
        l = LineString(c)
        if not l.intersects(BOX): keep.append([c, hw, on, cl, j0, j1, isb]); continue
        removed_km += l.intersection(BOX).length
        g = l.difference(BOX)
        for p in ([g] if g.geom_type == 'LineString' else list(getattr(g, 'geoms', []))):
            if p.geom_type != 'LineString' or p.length < 8: continue
            q = np.asarray(p.coords, np.float32)
            a0 = Point(q[0]).distance(BOX.exterior) < 0.5; a1 = Point(q[-1]).distance(BOX.exterior) < 0.5
            keep.append([q, hw, on, cl, -1.0 if a0 else (j0 if Point(q[0]).distance(Point(c[0])) < 0.5 else -1.0), -1.0 if a1 else (j1 if Point(q[-1]).distance(Point(c[-1])) < 0.5 else -1.0), isb])
            for e, f in ((q[0], a0), (q[-1], a1)):
                if f: cut_ends.append((tuple(e), cl, hw))
    # OSM
    W_ = []; deg = collections.Counter(); endw = {}
    for e in osm.elements():
        t = e.get('tags', {}); hk = t.get('highway')
        if hk == 'construction': hk = t.get('construction') if t.get('construction') in REAL_W else 'tertiary'      # 興建中（Overture 已當成通車；台一線替代道路）
        if e['type'] != 'way' or hk not in REAL_W: continue
        if t.get('tunnel') in ('yes', 'culvert', 'building_passage') or t.get('covered') == 'yes' or num(t.get('layer')) is not None and str(t.get('layer')).startswith('-'): continue
        if t.get('area') == 'yes': continue
        if t.get('indoor') == 'yes' or hk == 'corridor': continue
        l = osm.way_line(e)
        if l is None: continue
        w = num(t.get('width'))
        if not w and num(t.get('lanes')) and hk not in QUIET: w = num(t['lanes']) * 3.3
        w = float(np.clip(w or REAL_W[hk], 1.2, 40)) * S
        base = hk.replace('_link', '')
        cl = CLS.get(base, -1) if not hk.endswith('_link') else -1
        if base in KEEP and not hk.endswith('_link'): w = max(w, 16.0)
        isb = 1.0 if t.get('bridge') not in (None, 'no') else 0.0
        one = 1.0 if (t.get('oneway') == 'yes' and base in KEEP and w >= 28) or hk == 'motorway' else 0.0
        W_.append((l, w, one, cl, isb, hk in QUIET, hk, e['id']))
        c = np.asarray(l.coords)
        for p in (c[0], c[-1]):
            k = (round(float(p[0]), 1), round(float(p[1]), 1)); deg[k] += 1; endw[k] = max(endw.get(k, 0), w)
        for p in c[1:-1]: deg[(round(float(p[0]), 1), round(float(p[1]), 1))] += 2
    def jr(p, quiet):
        if quiet: return 1e4
        k = (round(float(p[0]), 1), round(float(p[1]), 1)); d = deg.get(k, 0)
        return endw.get(k, 0) / 2 + 6 if d >= 3 else (0.0 if d <= 1 else -1.0)
    new = []; km = collections.Counter(); n_by = collections.Counter(); wet_len = 0.0; wet_ex = []; short = 0
    for l, w, one, cl, isb, quiet, hk, wid in W_:
        g = l.intersection(BOX)
        for p in ([g] if g.geom_type == 'LineString' else list(getattr(g, 'geoms', []))):
            if p.geom_type != 'LineString': continue
            if p.length < 4: short += 1; continue
            p = p.simplify(0.3); c = np.asarray(p.coords, np.float32)
            new.append([c, w / 2, one, float(cl), jr(c[0], quiet), jr(c[-1], quiet), isb]); km[hk] += p.length / S / 1000; n_by[hk] += 1
            if not isb:
                d = 0.0; L = p.length; n = max(2, int(L / 4))
                pts = [p.interpolate(i / (n - 1), normalized=True) for i in range(n)]
                wl = sum(L / (n - 1) for i in range(n) if wet(pts[i].x, pts[i].y))
                if wl > 0: wet_len += wl; wet_ex.append((hk, wid, round(wl / S, 1)))
    # 銜接：外圈道路在框邊的斷點，5 m（遊戲 10）內有沒有 OSM 道路
    tree = STRtree([x[0] for x in W_]); ok = 0; miss = []
    for e, cl, hw in cut_ends:
        pt = Point(e); ii = tree.query(pt.buffer(10))
        if any(W_[i][0].distance(pt) < 10 for i in ii): ok += 1
        else: miss.append((round(e[0]), round(e[1]), cl, hw))
    # OSM 道路斷頭（端點只接一條、且不在框邊）：一般道路以上才算（人行道、服務道路常是斷頭）
    dead = sum(1 for l, w, one, cl, isb, quiet, hk, wid in W_ if not quiet for p in (np.asarray(l.coords)[0], np.asarray(l.coords)[-1])
               if deg[(round(float(p[0]), 1), round(float(p[1]), 1))] == 1 and BOX.contains(Point(p)) and Point(p).distance(BOX.exterior) > 10)
    write(dst, keep + new)
    rep = {'outer_lines_before': len(old), 'outer_lines_after_clip': len(keep), 'outer_km_removed_in_box_real': round(removed_km / S / 1000, 1),
           'osm_lines': len(new), 'osm_km_real': round(sum(km.values()), 1), 'by_type_count': dict(n_by), 'by_type_km': {k: round(v, 1) for k, v in km.items()},
           'box_edge_cuts': len(cut_ends), 'box_edge_joined': ok, 'box_edge_unjoined': miss, 'short_dropped': short,
           'nonbridge_on_water_m_real': round(wet_len / S, 1), 'nonbridge_on_water_examples': sorted(wet_ex, key=lambda x: -x[2])[:20], 'dead_ends_road_classes': dead,
           'total_lines': len(keep) + len(new)}
    json.dump(rep, open(os.path.join(cfg.GEO, 'roads_report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print({k: v for k, v in rep.items() if k not in ('nonbridge_on_water_examples',)})
if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
