# -*- coding: utf-8 -*-
"""第三關檢查：草地有沒有壓到台64 主線的路面上（每 1 m 一點，量到離中心線 11.5 m；t64_check.py 每 4 m 只看三點，小塊的會漏）。
用法：python3 -I tools/ue/stage3/t64_grass_check.py <轉出的網格資料夾> [x0,x1,z0,z1 ...]（不給範圍＝隧道外整條）
"""
import json,sys,numpy as np
O=sys.argv[1]; D=[np.array(d)[:,[0,2,1]] for d in json.load(open(O+'/t64_design.json'))]
M=json.load(open(O+'/manifest.json'))['items']
def zone(x0,x1,z0,z1,k=1.0):
    W,Hh=int((x1-x0)/k),int((z1-z0)/k); L={q:np.full((Hh,W),np.nan) for q in 'GX'}
    for i in M:
        if i['kind'] not in 'GVUK' or abs(i['cx']-(x0+x1)/2)>4600 or abs(i['cz']-(z0+z1)/2)>4600: continue
        b=open(f"{O}/{i['name']}.s3m",'rb').read();n,m=np.frombuffer(b,'<i4',2,4);p=np.frombuffer(b,'<f4',n*3,12).reshape(-1,3)/100;t=np.frombuffer(b,'<u4',m*3,12+n*52).reshape(-1,3)
        v=np.c_[p[:,1]+i['cx'],i['cz']-p[:,0],p[:,2]][t].astype(float); q=(v[:,:,0].min(1)<x1)&(v[:,:,0].max(1)>x0)&(v[:,:,1].min(1)<z1)&(v[:,:,1].max(1)>z0); Z=L['G' if i['kind']=='G' else 'X']
        for a in v[q]:
            u=(a[:,0]-x0)/k-.5; w=(a[:,1]-z0)/k-.5; e=(w[1]-w[2])*(u[0]-u[2])+(u[2]-u[1])*(w[0]-w[2])
            if abs(e)<1e-6: continue
            i0,i1=max(0,int(np.ceil(u.min()))),min(W-1,int(u.max())); j0,j1=max(0,int(np.ceil(w.min()))),min(Hh-1,int(w.max()))
            if i1<i0 or j1<j0: continue
            X,Y=np.meshgrid(np.arange(i0,i1+1),np.arange(j0,j1+1)); P=((w[1]-w[2])*(X-u[2])+(u[2]-u[1])*(Y-w[2]))/e; Q=((w[2]-w[0])*(X-u[2])+(u[0]-u[2])*(Y-w[2]))/e; I=(P>=0)&(Q>=0)&(P+Q<=1); h=P*a[0,2]+Q*a[1,2]+(1-P-Q)*a[2,2]; s=Z[j0:j1+1,i0:i1+1]; s[I]=np.fmax(s[I],h[I])
    return L
R=[]
for d,P in enumerate(D):
    s=np.r_[0,np.cumsum(np.hypot(*np.diff(P[:,:2],axis=0).T))]; R.append((P,s))
def run(x0,x1,z0,z1):
    L=zone(x0,x1,z0,z1); out=[]
    for d,(P,s) in enumerate(R):
        q=(P[:,0]>x0+15)&(P[:,0]<x1-15)&(P[:,1]>z0+15)&(P[:,1]<z1-15)
        if not q.any(): continue
        S=np.arange(s[q].min(),s[q].max(),1.0); C=np.c_[[np.interp(S,s,P[:,k]) for k in range(3)]].T; T=np.gradient(C[:,:2],axis=0); T/=np.hypot(*T.T)[:,None]
        for o in np.arange(-11.5,12,1):
            X=C[:,0]-T[:,1]*o; Y=C[:,1]+T[:,0]*o; i=((X-x0)).astype(int); j=((Y-z0)).astype(int); g=L['G'][j,i]; y=C[:,2]
            hit=(g>y+.02)&(g<y+4)
            for k in np.nonzero(hit)[0]: out.append((d,round(S[k]),o,X[k],Y[k],g[k]-y[k]))
    return out
Z = [tuple(map(float, a.split(','))) for a in sys.argv[2:] or '2100,3300,14500,15300 3200,5000,15000,16000 4900,6400,15600,17200 6200,8400,16400,18600 7000,8400,18500,20800 -3000,-1000,9000,11500 -4000,-2200,6000,9100'.split()]
for z in Z:
    o=run(*z); print(z,'草地壓路面',len(o),'m²')
    if o:
        a=np.array(o)
        for d in (0,1):
            b=a[a[:,0]==d]
            if len(b): print('  方向',d,'沿路',b[:,1].min(),'～',b[:,1].max(),'側向',b[:,2].min(),'～',b[:,2].max(),'x',b[:,3].min().round(),b[:,3].max().round(),'z',b[:,4].min().round(),b[:,4].max().round(),'最高',b[:,5].max().round(2))
