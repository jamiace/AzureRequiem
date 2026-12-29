# 海平線上那排點的離線重現（12-29）：AzrCloudPass.usf 的 SparseCS → ReconCS → DotsCS → AzrP_SoftDist 照抄，場景是「上面一片暗雲、58 km 真雲接到貼海平線那層」。
# 印：最強一列的點（週期 2／4 點，255 階）、和每點都算的差（平均／最大）。著色器那幾段改了要一起改。跑：python3 dots_sim.py（約 30 秒）
import numpy as np
def ss(a,b,x):
    t=np.clip((x-a)/(b-a),0,1);return t*t*(3-2*t)
def sh(a,dy,dx):
    H,W=a.shape[:2];return a[np.clip(np.arange(H)+dy,0,H-1)][:,np.clip(np.arange(W)+dx,0,W-1)]
B=[.125,.25,.25,.25,.125]
def lum(a):return a@np.array([.2126,.7152,.0722])
def dots1(v):
    W=[-.25,.5,-.25];return sum(sh(v,y,x)*W[x+1]*W[y+1] for y in(-1,0,1) for x in(-1,0,1))
def dots(v,al=None,low=1.,new=False,g=1.,el=1.):
    # v:(H,W,3)線性, al:(H,W); 回傳濾好的
    al=np.zeros(v.shape[:2]) if al is None else al
    q=np.dstack([v,al]); c=dots1(q)
    l=np.dstack([lum(v),al]); L={(y,x):sh(l,y,x) for y in range(-2,3) for x in range(-2,3)}
    m=sum(sh(q,y,x)*B[x+2]*B[y+2] for y in range(-2,3) for x in range(-2,3))
    S=np.stack([L[k] for k in L]); 
    sx=np.max([abs(L[j,-2]-L[j,2]) for j in range(-2,3)],0); sy=np.max([abs(L[-2,j]-L[2,j]) for j in range(-2,3)],0)
    lm=np.maximum(lum(m[...,:3]),1e-6); nm=np.dstack([1/lm,np.ones_like(lm)])
    a,b=(.03,.08) if low<.5 else (.10,.25); a2,b2=(.12,.2) if low<.5 else (.35,.6)
    f=lambda s:1-ss(a,b,(s*nm).max(2))
    f2=lambda e:1-ss(a2,b2,(e*nm).max(2))
    f3=lambda e:1-ss(.2,.35,(e*nm).max(2))
    e=S.max(0)-S.min(0)
    k=g*f(np.maximum(sx,sy))*f2(e)
    out=c+(q-m-c)*k[...,None]
    if new:
        mx=sum(sh(q,0,x)*B[x+2] for x in range(-2,3)); my=sum(sh(q,y,0)*B[y+2] for y in range(-2,3))
        r=np.stack([L[0,x] for x in range(-2,3)]); u=np.stack([L[y,0] for y in range(-2,3)])
        kx=f(sx)*f3(r.max(0)-r.min(0)); ky=f(sy)*f3(u.max(0)-u.min(0))
        # 只拿剩下沒收的那幾成；左右、上下哪邊平就收哪邊，兩邊都平時兩次相減已在上面做掉
        t=kx+ky; o1=((q-mx)*kx[...,None]+(q-my)*ky[...,None])/np.maximum(t,1e-6)[...,None]; k1=g*low*el*np.maximum(kx,ky)
        out=out+(o1-out)*((1-k)*k1)[...,None] if 0 else (q-m)*k[...,None]+(1-k)[...,None]*(o1*k1[...,None]+c*(1-k1)[...,None])
    r=q-out; return np.maximum(r[...,:3],0),np.clip(r[...,3],0,1)
def amp(g,k,w=240):
    n=(g.shape[1]//w); s=g[:,:n*w].reshape(g.shape[0],n,w); s=s-s.mean(2,keepdims=True)
    F=np.abs(np.fft.rfft(s*np.hanning(w),axis=2))*4/w
    b=w//k; nb=[b-6,b-5,b-4,b-3]
    return np.sqrt((F[:,:,b]**2).mean(1)), np.sqrt((F[:,:,nb]**2).mean((1,2)))
# AzrCloudPass 的 SparseCS→ReconCS→DotsCS→AzrP_SoftDist 逐式照抄（深度都一樣＝天空那幾列；沒有核彈、沒有煙）
H,W=64,480; F0=935.; Y,X=np.mgrid[0:H,0:W]
def scene(oy,ox,rng):          # 每格真的算出來的：顏色、透過、距離
    y=Y+oy; x=X+ox; el=(H-y-.5)/F0; xi=rng.random((H,W))
    t=1090/np.maximum(el,1e-4); cut=60e3*(.96+.08*xi)
    j=1-ss(45e3,57.6e3,t); near=np.where(t<cut,j,0)          # 雲底的真雲，45～57.6 公里漸收（AZRP_JOIN）
    ta=np.exp(-3*near); rt=.5; rd=220e3
    w1=1-ta; w2=ta*(1-rt); d=(w1*t*(1+.03*(xi-.5))+w2*rd)/np.maximum(w1+w2,1e-6)
    l=w1*.35+w2*.55; a=ta*rt
    # 右半：上面一片暗的近雲（12 公里），底邊微斜
    e=H-40+ .012*x+1.2*np.sin(x/37.); m=np.clip(e-y+.5,0,1); da=np.where(m>0,m*.97,0)
    d=(da*18e3+(1-da)*(1-a)*d)/np.maximum(da+(1-da)*(1-a),1e-6)
    return np.dstack([da*.18+(1-da)*l,(1-da)*a]),d
def at(a,py,px): return a[np.clip(py,0,H-1),np.clip(px,0,W-1)]
def hist(h,py,px):
    K=.6
    def w(f): return [-K*f*(1-f)**2,1+f*f*(K-3+(2-K)*f),f*(K+f*(3-2*K-(2-K)*f)),-K*f*f*(1-f)]
    cy=np.floor(py-.5).astype(int);cx=np.floor(px-.5).astype(int);wy=w(py-cy-.5);wx=w(px-cx-.5);s=0;n=0
    for i in range(4):
        for j in range(4):
            if i in(0,3) and j in(0,3): continue
            k=(wy[i]*wx[j])[...,None]; s=s+k*at(h,cy+i-1,cx+j-1); n=n+k
    return np.maximum(s/n,0)
def softdist(cl,d,new):
    own=d; far=.1+.4*np.clip(own/25e3,0,1); vis=1.001-np.clip(cl[...,1],0,1); s=w=s4=w4=0; lo=hi=own
    for i in range(4):
        q=sh(d,i>>1,i&1);k=sh(vis,i>>1,i&1)*np.clip(2-abs(q-own)/(far*own+1),0,1);s=s+k*q;w=w+k
    for j in range(16):
        dy,dx=(j>>2)-1,(j&3)-1;q=sh(d,dy,dx);k=sh(vis,dy,dx)*np.clip(2-abs(q-own)/(far*own+1),0,1);s4=s4+k*q;w4=w4+k;lo=np.minimum(lo,q);hi=np.maximum(hi,q)
    r=s/w+(s4/w4-s/w)*ss(8e3,14e3,own)
    if new:
        def one(ax):
            f=lambda a,n:sh(a,0,n) if ax else sh(a,n,0)
            s=sum(B[n+2]*f(vis,n)*f(d,n) for n in range(-2,3));w=sum(B[n+2]*f(vis,n) for n in range(-2,3))
            u,v=f(d,-2),f(d,2); return s/w,1-ss(.10,.30,abs(u-v)/np.maximum(np.maximum(u,v),1))
        (a,ka),(b,kb)=one(1),one(0); k=np.maximum(ka,kb); o=(a*ka+b*kb)/np.maximum(ka+kb,1e-6)
        k=k*ss(8e3,14e3,own)*(hi>1.15*lo); r=r+(o-r)*k
    return r
def run(vy=0,vx=0,wy=0,wx=0,N=60,seed=1,sparse=True):
    Wy,Wx=wy,wx; rng=np.random.default_rng(seed); Hc=Hd=None; oy=ox=0.; O=[(0,0),(1,1),(1,0),(0,1)]
    for fr in range(N):
        oy+=vy;ox+=vx; c,d=scene(oy+Wy*fr,ox+Wx*fr,rng)
        if Hc is None: Hc,Hd=c,d;continue
        Ox,Oy=O[fr&3];par=(fr>>2)&1
        C=np.zeros_like(c);D=np.zeros_like(d); base=((Y-Oy)%2==0)&((X-Ox)%2==0); gx=(X-Ox)//2;gy=(Y-Oy)//2
        odd=((gx+gy+par)&1)==1; py=Y+.5+vy;px=X+.5+vx; ok=(py>.5)&(px>.5)&(py<H-.5)&(px<W-.5)
        kk=np.array([1,1.]); h=hist(Hc,py,px); hd=at(Hd,py.astype(int),px.astype(int))
        C[:]=c;D[:]=d
        if sparse:
            Ne=[(0,-2),(0,2),(-2,0),(2,0)]; cs=[sh(c,*n) for n in Ne];ds=[sh(d,*n) for n in Ne]
            a=(abs(cs[0]-cs[1])*np.array([3,1.])).sum(2)+.002+.25*abs(ds[0]-ds[1])/np.maximum(ds[0],ds[1]);b=(abs(cs[2]-cs[3])*np.array([3,1.])).sum(2)+.002+.25*abs(ds[2]-ds[3])/np.maximum(ds[2],ds[3])
            wh=b*b/(a*a+b*b);wt=[wh,wh,1-wh,1-wh]; ws=2
            avg=sum(q*w[...,None] for q,w in zip(cs,wt))/ws; lo=np.min(cs,0);hi=np.max(cs,0); u=[(1.001-q[...,1])*(w+1e-4) for q,w in zip(cs,wt)]; dd=sum(x*y for x,y in zip(u,ds))/sum(u)
            n=0;hs=hw=0
            for q,w in zip(Ne,wt):
                hj=hist(Hc,py+q[0],px+q[1]);n=n+hj*w[...,None];dj=at(Hd,py.astype(int)+q[0],px.astype(int)+q[1]);z=(1.001-np.clip(hj[...,1],0,1))*(w+1e-4);hs=hs+z*dj;hw=hw+z
            n=n/ws; dn=np.min(ds,0);dx=np.max(ds,0); d2=np.clip(dd*np.clip(hd*hw/hs,.5,2),dn*.95,dx*1.05)
            g=.25*(hi-lo)+np.dstack([.02*hi[...,0],np.full((H,W),.01)]); o=np.clip(avg+h-n,lo-g,hi+g)
            m=base&odd; o=np.where(ok[...,None],o,avg);d2=np.where(ok,d2,dd); C[m]=np.maximum(o,0)[m];D[m]=d2[m]
        # Recon（鏡頭只轉、不移：ResidOn 那項是 0）
        s=0;ws=0;lo=1e30;hi=-1e30;dsu=dw=0;dn=1e30;dx=0
        for j in range(4):
            qy=np.clip((gy+(j>>1))*2+Oy,Oy,Oy+((H-1-Oy)//2)*2);qx=np.clip((gx+(j&1))*2+Ox,Ox,Ox+((W-1-Ox)//2)*2);cc=C[qy,qx];dj=D[qy,qx];w=1/(.05+(qy-Y)**2+(qx-X)**2.)
            lo=np.minimum(lo,cc);hi=np.maximum(hi,cc);s=s+w[...,None]*cc;ws=ws+w;dn=np.minimum(dn,dj);dx=np.maximum(dx,dj);k=w*(1.001-cc[...,1]);dsu=dsu+k*dj;dw=dw+k
        o=s/ws[...,None];dd=dsu/dw;e=.25*(hi-lo)+np.dstack([.02*hi[...,0],np.full((H,W),.01)])
        o=np.where(ok[...,None],np.clip(h,lo-e,hi+e),o);dd=np.where(ok,np.clip(hd,dn*.95,dx*1.05),dd)
        o[base]=C[base];dd[base]=D[base]; Hc,Hd=o,dd
    return Hc,Hd,scene(oy+Wy*fr,ox+Wx*fr,rng)
def comp(c,d): return 255*np.maximum(np.maximum(c[...,0]+c[...,1]*.8-.35*(1-np.exp(-d/9e4)),0),0)**(1/2.2)
def filt(c,d,new):
    g=ss(2500.,5000.,d); r,a=dots(np.repeat(c[...,:1],3,2),c[...,1],1.,new,g); return np.dstack([r[...,0],a])
if __name__=='__main__':
    for v in((0,0),(.13,.31),(.4,2.3),(-.2,1.1),(0,0,.05,0),(0,0,.15,.1),(0,0,-.1,.2),(.03,.02,.1,0)):
        c,d,(tc,td)=run(*v); r=comp(tc,td)[4:62,8:-8]; o=[]
        for a,b in((0,0),(1,0),(0,1),(1,1)):
            cc=filt(c,d,a); im=comp(cc,softdist(cc,d,b))[4:62,8:-8]; e=abs(im-r); A=[amp(im,k)[0].max() for k in(2,4)]; o.append('點%.2f/%.2f 差%.2f/%.1f'%(*A,e.mean(),e.max()))
        print(v,'現在',o[0],'|只收點',o[1],'|只距離',o[2],'|都改',o[3])
