# 45.98：Overture 任意主題（bbox 篩 row group），HTTP range 讀取
import sys, json, re, urllib.request, concurrent.futures as cf
sys.path.insert(0,'/home/user/src91/tools')
import fetch_ov_buildings as F
import pyarrow.parquet as pq, pyarrow as pa, pyarrow.compute as pc
theme, typ, out = sys.argv[1], sys.argv[2], sys.argv[3]
cols_want = sys.argv[4].split(',')
BB=(121.08,24.88,121.74,25.48); F.BB=BB
REL=f'release/2026-11-18.0/theme={theme}/type={typ}/'
x=urllib.request.urlopen(F.BASE+'?list-type=2&prefix='+REL,timeout=60).read().decode()
ks=list(zip(re.findall('<Key>([^<]*)</Key>',x),map(int,re.findall('<Size>([^<]*)</Size>',x))))
print(len(ks),'files',flush=True)
def scan(kv):
    k,sz=kv; f=pq.ParquetFile(F.HF(F.BASE+k,sz),buffer_size=0); md=f.metadata
    return k,sz,[i for i in range(md.num_row_groups) if F.rg_match(md,i)]
hits=[]
with cf.ThreadPoolExecutor(24) as ex:
    for k,sz,h in ex.map(scan,ks):
        if h: hits.append((k,sz,h))
print('hits',sum(len(h[2]) for h in hits),flush=True)
def rd(a):
    k,sz,g=a; f=pq.ParquetFile(F.HF(F.BASE+k,sz),buffer_size=0)
    cols=[c for c in cols_want if c in f.schema_arrow.names]
    t=f.read_row_group(g,columns=cols); b=t['bbox']
    m=pc.and_(pc.and_(pc.greater_equal(pc.struct_field(b,'xmax'),BB[0]),pc.less_equal(pc.struct_field(b,'xmin'),BB[2])),pc.and_(pc.greater_equal(pc.struct_field(b,'ymax'),BB[1]),pc.less_equal(pc.struct_field(b,'ymin'),BB[3])))
    return t.filter(m)
jobs=[(k,sz,g) for k,sz,h in hits for g in h]
with cf.ThreadPoolExecutor(12) as ex: tabs=list(ex.map(rd,jobs))
T=pa.concat_tables(tabs,promote_options='default'); pq.write_table(T,out); print('rows',T.num_rows)
