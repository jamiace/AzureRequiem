# -*- coding: utf-8 -*-
"""散布積雲／雲海的起伏圖（T_AzrSkyKit 的 A 色版；4096²、可無縫重複、邊長 64 km）。約 1 分鐘、記憶體 < 2 GB。
用法：python make_cu.py <輸出.npy>　然後 PRE="python team/cu/patch_u.py && python kitch.py A <輸出.npy>" bash q.sh 清單 2 kit kittex
圖＝0～1 的起伏，UCov＝水面淹到哪：.38 一群群、.54 半天、.88～1 雲海。
做法：四種大小的扭曲雜訊決定哪裡有雲 → 疊上自己模擬的積雲（5200 朵、大小懸殊、轉向不同）和鼓起來的碎團 → 用球把表面撐圓（尖峰變圓頂、凹縫留著）→ 再疊一層小的、再撐一次。數值【提案】"""
import sys, numpy as np, numba as nb
sys.path.insert(0, 'D:/Azure_Unreal/AzureRequiem/tools/ue')
from scipy import ndimage as nd
from make_sky_kit import grad, fbm, flat, N
from make_storm import load_src
nb.set_num_threads(6)
@nb.njit(inline='always',fastmath=True)
def bil(u,v,px,py,s,o,g=.5):      # 鼓起來的一團團：|梯度雜訊|，圓頂之間是凹縫，形狀不是正圓
    r=0.0;a=1.0;w=0.0
    for k in range(o):
        n=grad(u,v,px<<k,py<<k,s+k*7); r+=a*min(1.0,abs(n)*2.4); w+=a; a*=g
    return r/w

@nb.njit(parallel=True,fastmath=True)
def fields2():
    A=np.zeros((N,N,4),np.float32); B=np.zeros((N,N),np.float32)
    for y in nb.prange(N):
        v=y/N
        for x in range(N):
            u=x/N; a=fbm(u,v,5,7,111,3); b=fbm(u,v,5,7,123,3); c=fbm(u,v,40,48,131,4,.6); d=fbm(u,v,40,48,143,4,.6)
            U=u+.02*a+.0035*c; V=v+.018*b+.0035*d
            A[y,x,0]=fbm(U,V,4,8,103,2,.6); A[y,x,1]=fbm(U,V,14,26,105,2,.6); A[y,x,2]=fbm(U,V,36,58,107,2,.6); A[y,x,3]=fbm(U,V,120,170,109,3,.6)
            B[y,x]=bil(U,V,44,56,151,5,.52)
    return A,B

@nb.njit(parallel=True,fastmath=True)
def stamps(Hs,P,wx,wy):       # P: x y scale yaw id amp ; 每列平行
    O=np.zeros((N,N),np.float32)
    for y in nb.prange(N):
        for k in range(P.shape[0]):
            x0,y0,s,ya,c,am=P[k]; r=250*s; dy0=(y-y0+1.5*N)%N-.5*N
            if abs(dy0)>r+30: continue
            ca,sa=np.cos(ya),np.sin(ya); H=Hs[int(c)]
            for i in range(int(x0-r-30),int(x0+r+30)):
                q=i%N; dx=i-x0+wx[y,q]; dy=dy0+wy[y,q]; a=(ca*dx+sa*dy)/s+255.5; b=(-sa*dx+ca*dy)/s+255.5
                if a<1 or b<1 or a>509 or b>509: continue
                m=int(a);n=int(b);a-=m;b-=n; h=((H[n,m]*(1-a)+H[n,m+1]*a)*(1-b)+(H[n+1,m]*(1-a)+H[n+1,m+1]*a)*b)*am
                if h>O[y,q]: O[y,q]=h
    return O

def simB(A,n=5200,warp=14,seed=3):
    Hs=[]
    for c in range(6):
        b=src[c]>=128; Hs.append(nd.gaussian_filter(np.where(b.any(0),169-np.argmax(b[::-1],0),0).astype(np.float32),1.2)/120)
    r=np.random.default_rng(seed); s=np.clip(.18*(1+r.pareto(2.2,n)),.18,1.1); P=np.stack([r.random(n)*N,r.random(n)*N,s,r.random(n)*6.28,r.choice([0,1,1,0,2,3],n),(s/.6)**.5*r.uniform(.7,1.1,n)],1).astype(np.float32); P[:,5]=np.minimum(P[:,5],1)
    w=[nd.gaussian_filter(r.normal(0,1,(N,N)).astype(np.float32),7,mode='wrap') for _ in range(2)]; w=[x/x.std()*warp*.35 for x in w]
    return stamps(np.array(Hs,np.float32),P,*w)

@nb.njit(parallel=True,fastmath=True)
def puff(H,R,hm):        # 用一顆半徑 R 格的球把表面撐圓：尖峰變圓頂、凹縫留著。hm＝1.0 高度等於幾格
    r=int(R); O=np.empty_like(H); K=np.empty((2*r+1,2*r+1),np.float32)
    for a in range(-r,r+1):
        for b in range(-r,r+1):
            d=a*a+b*b; K[a+r,b+r]=(np.sqrt(R*R-d)-R)/hm if d<=R*R else -9
    for y in nb.prange(N):
        for x in range(N):
            m=-9.0
            for a in range(-r,r+1):
                q=(y+a)%N
                for b in range(-r,r+1):
                    v=H[q,(x+b)%N]+K[a+r,b+r]
                    if v>m: m=v
            O[y,x]=m
    return O

def make(kb=.4,ks=.4,R1=16,R2=5,kf=.12,w3=.22,sm=1.0,w=(.8,.85,.6)):
    q=flat(w[0]*A[...,0]+w[1]*A[...,1]+w[2]*A[...,2]+w3*A[...,3])
    m=q+(ks*n(S)+kb*n(B))*(.35+.65*q); m=nd.gaussian_filter(m,2.5,mode='wrap')
    m=puff(m.astype(np.float32),R1,90.); m=m+kf*n(np.roll(B,1500,0))*2
    if R2: m=puff(m.astype(np.float32),R2,90.)
    return np.clip(.5*flat(m)+.5*np.clip((m-m.mean())/m.std()*.27+.5,0,1),0,1).astype(np.float32)

if __name__ == '__main__':
    src = load_src('D:/Azure_Unreal/ue_import/clouds_real/T_AzrRealCumWide_Atlas.png'); A, B = fields2(); S = simB(A); n = lambda x: (x - x.mean()) / x.std() * .168
    np.save(sys.argv[1], make(R1=13, kf=.18, R2=4).astype(np.float16))
