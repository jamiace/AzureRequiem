#!/usr/bin/env python3
"""46.14：永和、五股細部區 Overture land_use / buildings / water → /home/user/geo/detail/<type>.parquet"""
import sys, os, concurrent.futures as cf
import pyarrow.parquet as pq, pyarrow as pa
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import fetch_ov_buildings as F
typ = sys.argv[1]  # base/land_use, buildings/building, base/water, buildings/building_part
th, ty = typ.split('/')
F.REL = f'release/2026-11-18.0/theme={th}/type={ty}/'
F.BB = tuple(map(float, sys.argv[2].split(','))) if len(sys.argv) > 2 else (121.42, 24.99, 121.54, 25.09)
OUT = sys.argv[3] if len(sys.argv) > 3 else ty
def grab(kv):
    k, sz, hits = kv
    f = pq.ParquetFile(F.HF(F.BASE + k, sz), buffer_size=0)
    cols = [c for c in f.schema_arrow.names if c not in ('sources',)]
    out = []
    for i in hits:
        t = f.read_row_group(i, columns=cols)
        bb = t.column('bbox').to_pylist()
        keep = [j for j, b in enumerate(bb) if not (b['xmax'] < F.BB[0] or b['xmin'] > F.BB[2] or b['ymax'] < F.BB[1] or b['ymin'] > F.BB[3])]
        if keep: out.append(t.take(keep))
    return out
ks = F.keys(); print('files', len(ks), flush=True)
with cf.ThreadPoolExecutor(24) as ex: hits = [(k, sz, h) for k, sz, h, n in ex.map(F.scan, ks) if h]
print('hits', len(hits), flush=True)
tabs = []
with cf.ThreadPoolExecutor(12) as ex:
    for r in ex.map(grab, hits): tabs += r
t = pa.concat_tables(tabs, promote_options='default')
pq.write_table(t, f'/home/user/geo/detail/{OUT}.parquet')
print('rows', t.num_rows)
