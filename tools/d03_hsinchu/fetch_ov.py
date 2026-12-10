#!/usr/bin/env python3
"""46.40：新竹細部區的 Overture 建築（release 2026-11-18.0，S3 範圍讀取；同 tools/fetch_ov_buildings.py）→ <GEO>/ov/bld.parquet"""
import os, sys, concurrent.futures as cf
import pyarrow.parquet as pq, pyarrow as pa, pyarrow.compute as pc
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import fetch_ov_buildings as F
import cfg
F.BB = (120.950, 24.745, 121.055, 24.840)
COLS = ['id', 'geometry', 'height', 'num_floors', 'class', 'subtype', 'is_underground', 'bbox', 'names', 'sources']
def get(k, sz, hits):
    f = pq.ParquetFile(F.HF(F.BASE + k, sz), buffer_size=0); names = f.schema_arrow.names
    t = f.read_row_groups(hits, columns=[c for c in COLS if c in names])
    b = t.column('bbox'); x0 = pc.struct_field(b, 'xmin'); y0 = pc.struct_field(b, 'ymin')
    m = pc.and_(pc.and_(pc.greater_equal(x0, F.BB[0]), pc.less_equal(x0, F.BB[2])), pc.and_(pc.greater_equal(y0, F.BB[1]), pc.less_equal(y0, F.BB[3])))
    return t.filter(m)
if __name__ == '__main__':
    ks = F.keys(); hit = []
    with cf.ThreadPoolExecutor(24) as ex:
        for k, sz, h, n in ex.map(F.scan, ks):
            if h: hit.append((k, sz, h))
    print('files', len(hit), 'rowgroups', sum(len(h) for _, _, h in hit), flush=True)
    with cf.ThreadPoolExecutor(8) as ex: ts = list(ex.map(lambda a: get(*a), hit))
    t = pa.concat_tables([x for x in ts if x.num_rows], promote_options='default')
    os.makedirs(os.path.join(cfg.GEO, 'ov'), exist_ok=True); pq.write_table(t, os.path.join(cfg.GEO, 'ov', 'bld.parquet'))
    print('rows', t.num_rows)
