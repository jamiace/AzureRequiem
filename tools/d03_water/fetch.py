#!/usr/bin/env python3
"""46.41：全圖水面重整用的 Overture base 資料（release 2026-11-18.0）→ D:/Azure_Requiem/_geo/water/<type>.parquet
   用法：python fetch.py land|water   範圍：整張可見地圖 120.44～122.38E、24.30～26.05N"""
import sys, os, concurrent.futures as cf
import pyarrow.parquet as pq, pyarrow as pa
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import fetch_ov_buildings as F
GEO = 'D:/Azure_Requiem/_geo/water'
typ = sys.argv[1]
F.REL = f'release/2026-11-18.0/theme=base/type={typ}/'
F.BB = (120.44, 24.30, 122.38, 26.05)
COLS = ['id', 'subtype', 'class', 'names', 'geometry', 'bbox', 'is_salt', 'is_intermittent', 'level', 'elevation', 'source_tags']
def grab(kv):
    k, sz, hits = kv
    f = pq.ParquetFile(F.HF(F.BASE + k, sz), buffer_size=0)
    cols = [c for c in COLS if c in f.schema_arrow.names]
    out = []
    for i in hits:
        t = f.read_row_group(i, columns=cols)
        bb = t.column('bbox').to_pylist()
        keep = [j for j, b in enumerate(bb) if not (b['xmax'] < F.BB[0] or b['xmin'] > F.BB[2] or b['ymax'] < F.BB[1] or b['ymin'] > F.BB[3])]
        if keep: out.append(t.take(keep))
    return out
ks = F.keys(); print('files', len(ks), flush=True)
with cf.ThreadPoolExecutor(24) as ex: hits = [(k, sz, h) for k, sz, h, n in ex.map(F.scan, ks) if h]
print('hits', sum(len(h) for _, _, h in hits), flush=True)
tabs = []
with cf.ThreadPoolExecutor(12) as ex:
    for r in ex.map(grab, hits): tabs += r
t = pa.concat_tables(tabs, promote_options='default')
os.makedirs(GEO, exist_ok=True); pq.write_table(t, os.path.join(GEO, f'{typ}.parquet')); print('rows', t.num_rows)
