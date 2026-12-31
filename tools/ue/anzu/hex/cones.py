"""ANZU 六角格 二：決定 12 個「縮放中心」放哪裡（兩邊翼尖各 5、機首 2），讓整架格子大小差最少，輸出 cones.npz"""
import numpy as np,time
from scipy import sparse as sp
from scipy.sparse.linalg import splu
z=np.load('body.npz'); V,F=z['V'],z['F']; n=len(V)
def geo(L):
    cs=np.stack([(L[:,(k+1)%3]**2+L[:,(k+2)%3]**2-L[:,k]**2)/(2*L[:,(k+1)%3]*L[:,(k+2)%3]) for k in range(3)],1); an=np.arccos(cs.clip(-1,1)); return an
def lens(V): e=V[F]; return np.stack([np.linalg.norm(e[:,(k+1)%3]-e[:,(k+2)%3],axis=1) for k in range(3)],1)
def lap(an):
    ct=1/np.tan(an.clip(.02,3.1)); I=[];J=[];W=[]
    for k in range(3): a,b=F[:,(k+1)%3],F[:,(k+2)%3]; I+=[a,b];J+=[b,a];W+=[ct[:,k]/2]*2
    M=sp.coo_matrix((np.concatenate(W),(np.concatenate(I),np.concatenate(J))),(n,n)).tocsr(); return sp.diags(np.asarray(M.sum(1)).ravel())-M
L0=lens(V); an=geo(L0); K=2*np.pi-np.bincount(F.ravel(),an.ravel(),n); Lp=lap(an); s=L0.sum(1)/2; ar=np.sqrt((s*(s-L0[:,0])*(s-L0[:,1])*(s-L0[:,2])).clip(0)); m=np.bincount(F.ravel(),np.repeat(ar/3,3),n)
lu=splu((Lp+sp.diags(m*1e-9)).tocsc())
def solve(r): r=r-m*r.sum()/m.sum(); u=lu.solve(r); return u-(u*m).sum()/m.sum()
q=np.pi/3
from scipy.spatial import cKDTree as KD
mir=KD(V).query(V*[-1,1,1])[1]
G={}      # 錐點對應的 Green 函數
def gr(i):
    if i not in G: r=np.zeros(n); r[i]=q; G[i]=solve(r)
    return G[i]
u0=solve(K); mid=abs(V[:,0])<3
E=lambda u:float((u*u*m).sum()/m.sum())      # 大小變化的平方平均
def total(cs): 
    u=u0.copy()
    for i,k in cs: u-=k*gr(i)
    return u
if __name__=='__main__':
    t0=time.time(); r=np.random.default_rng(0); best=None; xc=V[:,0]
    # 左右對稱：每次加一對，或一顆在中線上
    cs=[]; u=u0.copy()
    for it in range(6):
        c=[i for i in np.argsort(-np.abs(u))[:4000:40] if xc[i]>3]+list(np.where(xc>8)[0][::97]); b=min(c,key=lambda i:E(u-gr(i)-gr(mir[i]))); cs+=[[b,1],[mir[b],1]]; u=u-gr(b)-gr(mir[b])
        print(it,V[b].round(),'大小差(對數)標準差 %.3f'%E(u)**.5,flush=True)
    nb=[[] for _ in range(n)]; T=KD(V)
    def refine(cs,u):
        for sweep in range(12):
            ch=0
            for p in range(0,len(cs),2):
                i,k=cs[p]; w=u+k*gr(i)+k*gr(cs[p+1][0]); cur=E(u); c=[j for j in T.query(V[i],k=400)[1][::(9 if sweep<5 else 2)][:80] if xc[j]>4]; e=[E(w-k*gr(j)-k*gr(mir[j])) for j in c]
                if e and min(e)<cur-1e-7: j=c[int(np.argmin(e))]; cs[p][0]=j; cs[p+1][0]=mir[j]; u=w-k*gr(j)-k*gr(mir[j]); ch+=1
            if not ch and sweep>5: break
        return cs,u
    cs,u=refine(cs,u); print('調過',E(u)**.5,np.exp(np.percentile(u,[1,50,99])).round(2),round(time.time()-t0)); 
    np.savez('cones.npz',i=[c[0] for c in cs],k=[c[1] for c in cs],u=u); print(V[[c[0] for c in cs]].round())
