"""ANZU 六角格的共用：在機身表面撒點、量每一格有沒有被拉長"""
import sys,time
import numpy as np
from load import load
from scipy.spatial import cKDTree as KD
def samples(a,seed=1,per=110):
    m,ns=load(); n,v,t,s=ns[0]; P=v[:,:3].astype('f8'); e=P[t]; c=np.cross(e[:,1]-e[:,0],e[:,2]-e[:,0]); ar=np.linalg.norm(c,axis=1)/2; N=c/np.maximum(2*ar[:,None],1e-9)
    # 法線方向用頂點法線校正
    vn=v[:,3:6][t].sum(1); N[(N*vn).sum(1)<0]*=-1
    dens=per/(a*a*.866); cnt=int(ar.sum()*dens); r=np.random.default_rng(seed); cs=np.cumsum(ar); i=np.searchsorted(cs,(np.arange(cnt)+r.random(cnt))/cnt*cs[-1]); i=np.minimum(i,len(t)-1)
    u=np.sqrt(r.random(cnt)); w=r.random(cnt); q=e[i]; S=q[:,0]*(1-u)[:,None]+q[:,1]*(u*(1-w))[:,None]+q[:,2]*(u*w)[:,None]; return S,N[i]
def quality(S,N,C,a):
    d,l=KD(C).query(S,workers=4); o=np.argsort(l,kind='stable'); b=np.searchsorted(l[o],np.arange(len(C)+1)); R=[]
    for k in range(len(C)):
        i=o[b[k]:b[k+1]]
        if len(i)<20: R.append((np.nan,len(i),0));continue
        n=N[i].mean(0); fl=np.linalg.norm(n); q=S[i]-S[i].mean(0); u,s,vt=np.linalg.svd(q,full_matrices=False); R.append((s[0]/s[1],len(i),fl))
    return np.array(R),l
