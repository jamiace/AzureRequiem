import sys, io, json, urllib.request, concurrent.futures as cf, os
import pyarrow.parquet as pq, pyarrow as pa
BASE='https://overturemaps-us-west-2.s3.amazonaws.com/'
REL='release/2026-11-18.0/theme=buildings/type=building/'
BB=(121.13,24.93,121.69,25.43)
class HF(io.RawIOBase):
    def __init__(s,url,size): s.url=url; s.size=size; s.pos=0
    def seekable(s): return True
    def readable(s): return True
    def tell(s): return s.pos
    def seek(s,o,w=0):
        s.pos = o if w==0 else (s.pos+o if w==1 else s.size+o); return s.pos
    def read(s,n=-1):
        if n<0: n=s.size-s.pos
        if n<=0: return b''
        for k in range(5):
            try:
                r=urllib.request.Request(s.url,headers={'Range':f'bytes={s.pos}-{s.pos+n-1}'})
                d=urllib.request.urlopen(r,timeout=120).read(); break
            except Exception as e:
                if k==4: raise
        s.pos+=len(d); return d
    def readinto(s,b):
        d=s.read(len(b)); b[:len(d)]=d; return len(d)
def keys():
    x=urllib.request.urlopen(BASE+'?list-type=2&prefix='+REL,timeout=60).read().decode()
    import re
    return list(zip(re.findall('<Key>([^<]*)</Key>',x),map(int,re.findall('<Size>([^<]*)</Size>',x))))
def rg_match(md,i):
    rg=md.row_group(i); st={}
    for c in range(rg.num_columns):
        col=rg.column(c); p=col.path_in_schema
        if p in('bbox.xmin','bbox.xmax','bbox.ymin','bbox.ymax') and col.statistics and col.statistics.has_min_max:
            st[p]=(col.statistics.min,col.statistics.max)
    if len(st)<4: return True
    return not (st['bbox.xmax'][1]<BB[0] or st['bbox.xmin'][0]>BB[2] or st['bbox.ymax'][1]<BB[1] or st['bbox.ymin'][0]>BB[3])
def scan(kv):
    k,sz=kv
    f=pq.ParquetFile(HF(BASE+k,sz),buffer_size=0)
    md=f.metadata
    hits=[i for i in range(md.num_row_groups) if rg_match(md,i)]
    return k,sz,hits,md.num_row_groups
if __name__=='__main__':
    ks=keys(); print(len(ks),flush=True)
    out=[]
    with cf.ThreadPoolExecutor(24) as ex:
        for k,sz,h,n in ex.map(scan,ks):
            if h: out.append((k,sz,h)); print(k[-60:],n,h,flush=True)
    json.dump(out,open('/home/user/geo/hits.json','w'))
