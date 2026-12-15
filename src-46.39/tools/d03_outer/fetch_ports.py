#!/usr/bin/env python3
"""46.19：外圈港口（基隆、蘇澳、南寮、烏石、永安）Overture base/{water,land_use,land} → /home/user/geo/ports/<港>_<type>.parquet"""
import sys, os, concurrent.futures as cf
import pyarrow.parquet as pq, pyarrow as pa
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import fetch_ov_buildings as F
PORTS = {'keelung': (121.72, 25.12, 121.80, 25.18), 'suao': (121.84, 24.57, 121.89, 24.61), 'nanliao': (120.90, 24.83, 120.95, 24.87),
         'wushi': (121.82, 24.85, 121.86, 24.89), 'yongan': (120.99, 24.97, 121.04, 25.02)}
for typ in sys.argv[1:]:
    F.REL = f'release/2026-11-18.0/theme=base/type={typ}/'
    ks = F.keys()
    for name, bb in PORTS.items():
        F.BB = bb
        with cf.ThreadPoolExecutor(24) as ex: hits = [(k, sz, h) for k, sz, h, n in ex.map(F.scan, ks) if h]
        tabs = []
        def grab(kv):
            k, sz, hs = kv; f = pq.ParquetFile(F.HF(F.BASE + k, sz), buffer_size=0); out = []
            for i in hs:
                t = f.read_row_group(i)
                bbs = t.column('bbox').to_pylist()
                keep = [j for j, b in enumerate(bbs) if not (b['xmax'] < bb[0] or b['xmin'] > bb[2] or b['ymax'] < bb[1] or b['ymin'] > bb[3])]
                if keep: out.append(t.take(keep))
            return out
        with cf.ThreadPoolExecutor(12) as ex:
            for r in ex.map(grab, hits): tabs += r
        if tabs:
            t = pa.concat_tables(tabs, promote_options='default'); pq.write_table(t, f'/home/user/geo/ports/{name}_{typ}.parquet'); print(name, typ, t.num_rows, flush=True)
