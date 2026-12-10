"""46.40：列出細部區內的水體（檢查用）"""
import cfg, osm
from shapely.geometry import box
B = box(cfg.X0, cfg.Z0, cfg.X1, cfg.Z1)
for e in osm.elements():
    t = e.get('tags', {})
    isw = t.get('natural') == 'water' or t.get('waterway') == 'riverbank' or t.get('landuse') in ('reservoir', 'basin')
    if isw:
        p = osm.area_of(e)
        if p is None or not p.intersects(B): continue
        print('POLY', e['type'], e['id'], t.get('name', '-'), t.get('water', '-'), t.get('landuse', '-'), t.get('natural', '-'), round(p.area / 4), [round(v) for v in p.centroid.coords[0]], t.get('covered', ''), t.get('layer', ''))
    elif t.get('waterway') in ('river', 'stream', 'canal', 'drain', 'ditch'):
        l = osm.way_line(e)
        if l is None or not l.intersects(B): continue
        print('LINE', t['waterway'], e['id'], t.get('name', '-'), 'w', t.get('width', '-'), 'tun', t.get('tunnel', '-'), 'cov', t.get('covered', '-'), round(l.length / 2))
