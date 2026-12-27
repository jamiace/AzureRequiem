#!/usr/bin/env python3
"""剔掉顯示卡「電源煞車」的格，再比各組平均。
用法：python -I tools/ue/perf_unbraked.py <-AzrPerf 輸出資料夾> <組名,組名,…（照 set 編號）>
煞車＝抗鋸齒（固定工作量）超過該趟中位 1.2 倍；前後各多剔 0.5 秒，各組規則相同。
另外列背景慢慢更新的三步（天空拍攝的雲、立體陽光、雲影圖）平均與單格最大，看有沒有擠成一下一下。"""
import csv,glob,re,sys,statistics as S
d=sys.argv[1]; names=sys.argv[2].split(',')
T3=['GPU/AzrCloudSky','GPU/AzrCloudLight','GPU/CanvasDrawTiles']
D={}
for f in sorted(glob.glob(d+'/csv/p*_set*_round*.csv')):
    p,s,r=map(int,re.search(r'p(\d+)_set(\d+)_round(\d+)',f).groups())
    R=list(csv.reader(open(f,encoding='utf-8-sig',errors='replace')));h=R[0];o=[]
    for x in R[1:]:
        if len(x)<len(h) or x[0].startswith('['):continue
        q={}
        for a,b in zip(h,x):
            if a.startswith('GPU/') or a in('FrameTime','GPUTime'):
                try:q[a]=float(b)
                except ValueError:pass
        if 'FrameTime' in q:o.append(q)
    m=S.median(q.get('GPU/TemporalSuperResolution',0) for q in o)
    bad=[q.get('GPU/TemporalSuperResolution',0)>1.2*m for q in o]
    t=[];c=0
    for q in o:c+=q['FrameTime']/1000;t.append(c)
    bt=[t[i] for i in range(len(o)) if bad[i]]
    D.setdefault((s,names[s]),[]).append([None if any(abs(t[i]-b)<.5 for b in bt) else o[i] for i in range(len(o))])
    print(p,names[s],r,len(o),'壞',sum(bad),'剩',sum(x is not None for x in D[(s,names[s])][-1]),'TSR',round(m,2))
print('組|剩格|整格均|GPU均|整格最慢1%|整格最大|三步: 天空 光 雲影 合計|三步單格最大|三步>4的格%|無三步的整格均')
base={}
for k in sorted(D):
    q=[x for r in D[k] for x in r if x]
    A=lambda g:sum(map(g,q))/len(q)
    th=lambda x:sum(x.get(n,0) for n in T3)
    fr=sorted((x['FrameTime'] for x in q),reverse=True);n=max(1,len(fr)//100)
    print(k[1],len(q),*(round(v,2) for v in(A(lambda x:x['FrameTime']),A(lambda x:x['GPUTime']),fr[n],fr[0],*[A(lambda x,n=n:x.get(n,0)) for n in T3],A(th),max(map(th,q)),100*A(lambda x:th(x)>4),A(lambda x:x['GPUTime']-th(x)))),sep=' | ')
