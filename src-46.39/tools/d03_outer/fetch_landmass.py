#!/usr/bin/env python3
"""46.19：整張可見地圖的陸地輪廓（Overture base/land subtype=land：OSM 海岸線做成的陸地、島、小島）→ /home/user/geo/ports/landmass.parquet"""
import sys, os, concurrent.futures as cf
import pyarrow.parquet as pq, pyarrow as pa, pyarrow.compute as pc
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import fetch_ov_buildings as F
F.REL = 'release/2026-11-18.0/theme=base/type=land/'
F.BB = (120.44, 24.30, 122.38, 26.05)
ks = F.keys()
with cf.ThreadPoolExecutor(24) as ex: hits = [(k, sz, h) for k, sz, h, n in ex.map(F.scan, ks) if h]
print('hits', sum(len(h) for _, _, h in hits), flush=True)
def grab(kv):
    k, sz, hs = kv; f = pq.ParquetFile(F.HF(F.BASE + k, sz), buffer_size=0); out = []
    for i in hs:
        t = f.read_row_group(i, columns=['id', 'subtype', 'class', 'geometry', 'bbox'])
        t = t.filter(pc.equal(t.column('subtype'), 'land'))
        if t.num_rows: out.append(t)
    return out
tabs = []
with cf.ThreadPoolExecutor(12) as ex:
    for r in ex.map(grab, hits): tabs += r
t = pa.concat_tables(tabs); pq.write_table(t, '/home/user/geo/ports/landmass.parquet'); print('rows', t.num_rows)
