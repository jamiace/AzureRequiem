#!/usr/bin/env python3
"""46.55：七條主要道路（國道1、3、5號，台9線北宜公路，台2甲，台64，台61）的參考中心線（OpenStreetMap route relation，ODbL），
給 audit_main_roads.ts 判斷「遊戲畫出來的哪幾段屬於這條路」、哪裡沒畫。
用法：python osm_main_roads.py CACHE_DIR
  CACHE_DIR/ways.json 不存在時從 Overpass 抓（只抓道路與 route relation，out geom），輸出 CACHE_DIR/ref.json：
  { 路名: [ { id, hw, br, tu, one, p: [x, z, ...] }, ... ] }（遊戲座標：放大 2 倍）"""
import sys, os, json, math, subprocess
LAT0, LON0 = 25.178, 121.410
COS0 = math.cos(math.radians(LAT0))
ROADS = {
    '國道1號': ([3745869, 3745870], None),
    '國道3號': ([3846512, 3876887], None),
    '國道5號': ([3824462, 3824463], None),
    '台9線北宜公路': ([4477904, 4477919], (24.84, 24.965, 121.84)),      # 台9 只取北宜公路（新店 → 頭城）：整條 way 在緯度 24.84～24.965、經度 121.84 以西
    '台2甲陽金公路': ([4060443, 4063653], None),
    '台64線': ([4106571, 4106572], None),
    '台61線': ([5593936, 5593937], None),
}
Q = '''[out:json][timeout:300];
(
 way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|secondary)$"]["ref"](24.80,120.95,25.55,121.95);
 relation["route"="road"](24.80,120.95,25.55,121.95);
);
out geom;'''


def W(lon, lat):
    return ((lon - LON0) * 111320.0 * COS0 * 2.0, -(lat - LAT0) * 111320.0 * 2.0)


def main():
    d = sys.argv[1]; os.makedirs(d, exist_ok=True)
    src = os.path.join(d, 'ways.json')
    if not os.path.exists(src):
        subprocess.check_call(['curl', '-s', '-m', '600', '-A', 'azr-roads-audit', '--data-urlencode', 'data=' + Q, 'https://overpass-api.de/api/interpreter', '-o', src])
    els = json.load(open(src, encoding='utf8'))['elements']
    rels = {e['id']: e for e in els if e['type'] == 'relation'}
    ways = {e['id']: e for e in els if e['type'] == 'way'}
    out = {}
    for name, (rids, latmax) in ROADS.items():
        seen = set(); L = []
        for rid in rids:
            for m in rels[rid]['members']:
                if m['type'] != 'way' or m['ref'] in seen or 'geometry' not in m: continue
                g = [c for c in m['geometry'] if c]
                if len(g) < 2: continue
                if latmax is not None and (max(c['lat'] for c in g) >= latmax[1] or min(c['lat'] for c in g) <= latmax[0] or max(c['lon'] for c in g) >= latmax[2]): continue
                seen.add(m['ref'])
                t = (ways.get(m['ref']) or {}).get('tags', {})
                p = []
                for c in g: x, z = W(c['lon'], c['lat']); p += [round(x, 2), round(z, 2)]
                L.append({'id': m['ref'], 'hw': t.get('highway', ''), 'br': t.get('bridge', 'no') not in ('no', ''), 'tu': t.get('tunnel', 'no') not in ('no', ''),
                          'lay': t.get('layer', '0'), 'one': t.get('oneway', 'no') == 'yes' or t.get('highway', '') == 'motorway', 'p': p})
        out[name] = L
        print(name, len(L), 'ways')
    json.dump(out, open(os.path.join(d, 'ref.json'), 'w', encoding='utf8'), ensure_ascii=False)


main()
