# 核對「被雲擋住的海」（azr.CloudPass.HideSea）：python3 -I hide_check.py。HideCS 改了這裡要一起改
# HideCS（AzrCloudPass.usf）的邏輯照抄成 numpy：三層有洞的雲，鏡頭移動＋轉動一格，看有沒有把看得到的海標成「擋住」
import numpy as np
rng=np.random.default_rng(1); N=2048; L=20480.0
def field(seed,lo):
    r=np.random.default_rng(seed); k=np.fft.fftfreq(N)[:,None]**2+np.fft.fftfreq(N)[None]**2; k[0,0]=1; a=np.where(k<(.12)**2,k**-.85,0); f=np.real(np.fft.ifft2(np.fft.fft2(r.standard_normal((N,N)))*a)); f/=f.std(); return np.exp(-np.clip((f-lo)*30,0,12))
Ls=[(z,field(i,lo)) for i,(z,lo) in enumerate([(1300,-.6),(1600,-.1),(1900,.5)])]
W,H=1920,1080; ty=np.tan(np.radians(25)); tx=ty*W/H
def rot(y,p,r):
    cy,sy,cp,sp,cr,sr=[f(np.radians(v)) for v in (y,p,r) for f in (np.cos,np.sin)]
    f=np.array([cy*cp,sy*cp,sp]); rt=np.array([-sy,cy,0]); u=np.cross(f,rt)*1.0; u=np.array([-cy*sp,-sy*sp,cp]); return np.stack([f,rt*cr+u*sr,u*cr-rt*sr])
def dirs(R,px,py): x=(px/W*2-1)*tx; y=(1-py/H*2)*ty; d=R[0]+x[...,None]*R[1]+y[...,None]*R[2]; return d/np.linalg.norm(d,axis=-1,keepdims=True)
def render(c,R):
    px,py=np.meshgrid(np.arange(W)+.5,np.arange(H)+.5); d=dirs(R,px,py); T=np.ones((H,W)); ws=np.zeros((H,W)); wt=np.zeros((H,W))
    order=sorted(Ls,key=lambda q:-q[0]) 
    for z,f in order:
        t=(z-c[2])/np.where(abs(d[...,2])<1e-6,1e-6,d[...,2]); ok=(t>0)&(t<1.2e5); q=c+d*t[...,None]; ix=(np.nan_to_num(q[...,0],posinf=0,neginf=0)/L*N).astype(np.int64)%N; iy=(np.nan_to_num(q[...,1],posinf=0,neginf=0)/L*N).astype(np.int64)%N
        tr=np.where(ok,f[ix,iy],1); w=T*(1-tr); ws+=w; wt+=w*np.where(ok,t,0); T=T*tr
    D=np.where(T>.99,1e9,wt/np.maximum(ws,1e-9)); return T,D,d
def lowres(T,D): return T.reshape(H//8,8,W//8,8).max((1,3)),np.minimum(D.reshape(H//8,8,W//8,8).min((1,3)),6e4)
def maxf(Lo,cx,cy):
    h,w=Lo[0].shape; a=np.zeros(cx.shape); b=np.full(cx.shape,6e4)
    for y in range(-2,3):
        for x in range(-2,3):
            X=cx+x;Y=cy+y; ok=(X>=0)&(Y>=0)&(X<w)&(Y<h); X=X.clip(0,w-1);Y=Y.clip(0,h-1); a=np.maximum(a,np.where(ok,Lo[0][Y,X],1)); b=np.minimum(b,np.where(ok,Lo[1][Y,X],6e4))
    return a,b
def hide(Lo,c,R,c0,R0):
    h,w=H//8,W//8; px,py=np.meshgrid((np.arange(w)+.5)*8,(np.arange(h)+.5)*8); d=dirs(R,px,py)
    def uv(m):
        p=d*m[...,None]+(c-c0); f=p@R0[0]; x=(p@R0[1])/np.maximum(f,1e-6)/tx*.5+.5; y=.5-(p@R0[2])/np.maximum(f,1e-6)/ty*.5; return x*w,y*h,(f>0)&(x>0)&(x<1)&(y>0)&(y<1)
    fx,fy,okf=uv(np.full((h,w),5e5)); I=lambda v:np.nan_to_num(v).clip(-9,9999).astype(int); a,b=maxf(Lo,I(fx),I(fy)); nx,ny,okn=uv(np.maximum(b*.5,1)); a2,_=maxf(Lo,I(nx),I(ny))
    return okf&(a<.02)&okn&(abs(nx-fx)<2)&(abs(ny-fy)<2)&(a2<.02)
print('高度 俯角 每格移動m 滾轉度 偏航度 | 海可省% 實省% | 標錯的像素（透過>5%）佔標記區% 最透')
for z,p,mv,ro,ya in [(2300,-14,5,0,0),(2300,-14,5,3,1),(2300,-14,10,6,3),(2300,-35,10,0,0),(2050,-10,5,3,1),(1950,-10,10,3,1),(1700,-10,10,0,0),(3737,-25,5,3,1),(10000,-40,5,3,1),(2300,-14,40,10,8)]:
    c0=np.array([3000.,5000.,z]); R0=rot(20,p,0); T0,D0,_=render(c0,R0); c=c0+mv*R0[0]+np.array([0,0,-.2*mv]); R=rot(20+ya,p,ro); T,D,d=render(c,R); Hd=hide(lowres(T0,D0),c,R,c0,R0); K=np.repeat(np.repeat(Hd,8,0),8,1); sea=d[...,2]<0
    m=K&sea; print(z,p,mv,ro,ya,'| %.1f %.1f | %.4f %.3f'%(100*(sea&(T<.02)).sum()/sea.sum(),100*m.sum()/sea.sum(),100*(m&(T>.05)).sum()/max(m.sum(),1),T[m].max() if m.any() else 0))
