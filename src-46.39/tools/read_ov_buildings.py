import json, sys
sys.path.insert(0,'/home/user/geo/scripts')
from ovfetch import HF, BASE, BB
import pyarrow.parquet as pq, pyarrow as pa, pyarrow.compute as pc
hits=json.load(open('/home/user/geo/hits.json'))
tabs=[]
for k,sz,rgs in hits:
    f=pq.ParquetFile(HF(BASE+k,sz),buffer_size=0)
    names=f.schema_arrow.names; print(names)
    cols=[c for c in ['id','geometry','bbox','height','num_floors','min_height','class','subtype','is_underground','sources'] if c in names]
    for g in rgs:
        t=f.read_row_group(g,columns=cols)
        b=t['bbox']
        xmin=pc.struct_field(b,'xmin'); ymin=pc.struct_field(b,'ymin'); xmax=pc.struct_field(b,'xmax'); ymax=pc.struct_field(b,'ymax')
        m=pc.and_(pc.and_(pc.greater_equal(xmax,BB[0]),pc.less_equal(xmin,BB[2])),pc.and_(pc.greater_equal(ymax,BB[1]),pc.less_equal(ymin,BB[3])))
        t=t.filter(m); print(g,t.num_rows,flush=True); tabs.append(t)
T=pa.concat_tables(tabs); pq.write_table(T,'/home/user/geo/bld_arena.parquet'); print('total',T.num_rows)
