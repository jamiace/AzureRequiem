"""46.40：讀 Overpass 匯出（<GEO>/osm/osm.json，out geom）→ shapely（遊戲座標）。"""
import json, os, numpy as np
from shapely.geometry import Polygon, LineString, MultiPolygon
from shapely.ops import linemerge, polygonize, unary_union
import cfg
_D = None
def elements():
    global _D
    if _D is None: _D = json.load(open(os.path.join(cfg.GEO, 'osm', 'osm.json'), encoding='utf-8'))['elements']
    return _D
def gxy(geom):
    a = np.array([[p['lon'], p['lat']] for p in geom], np.float64)
    x, z = cfg.ll2g(a[:, 0], a[:, 1]); return np.stack([x, z], 1)
def way_line(e): return LineString(gxy(e['geometry'])) if len(e.get('geometry') or []) >= 2 else None
def way_poly(e):
    g = e.get('geometry') or []
    if len(g) < 4 or (g[0]['lon'], g[0]['lat']) != (g[-1]['lon'], g[-1]['lat']): return None
    p = Polygon(gxy(g))
    if not p.is_valid: p = p.buffer(0)
    return p if not p.is_empty else None
def rel_poly(e):
    outer, inner = [], []
    for m in e.get('members', []):
        if m.get('type') != 'way' or not m.get('geometry'): continue
        (inner if m.get('role') == 'inner' else outer).append(LineString(gxy(m['geometry'])))
    def rings(ls):
        if not ls: return None
        return unary_union(list(polygonize(linemerge(ls))))
    o = rings(outer)
    if o is None or o.is_empty: return None
    i = rings(inner)
    if i is not None and not i.is_empty: o = o.difference(i)
    return o if not o.is_empty else None
def area_of(e): return way_poly(e) if e['type'] == 'way' else rel_poly(e) if e['type'] == 'relation' else None
