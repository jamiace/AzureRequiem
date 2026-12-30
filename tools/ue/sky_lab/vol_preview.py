"""離線走一遍存好的陰雨雲圖（第 3 份天空），分開畫天光、陽光，10 秒一張，跟 kit_render 的 Le、Ls 比，不用開 Unreal。
用法：python3 vol_preview.py <S、D、G1、A.u8 的資料夾> <T_AzrVolHi.png> <輸出.png>；雲塔的小團（AzrP_OldTuft）、雲底沒算"""
import numpy as np,sys,time; from PIL import Image; Image.MAX_IMAGE_PIXELS=None; import numba as nb
S=np.fromfile(sys.argv[1]+'/S.u8','u1').reshape(64,2048,2048);D=np.fromfile(sys.argv[1]+'/D.u8','u1').reshape(32,1024,1024);G=np.fromfile(sys.argv[1]+'/G1.u8','u1').reshape(32,512,512,4)[...,2].copy();A=np.fromfile(sys.argv[1]+'/A.u8','u1').reshape(32,1024,1024)
H=np.asarray(Image.open(sys.argv[2]))[...,1].copy()
@nb.njit(fastmath=True,inline='always')
def uv(E,N):
    dx=E-30000.;dy=N-14000.;l=87091.; return (dx*-.907044+dy*.421036)/l+.5,(dx*.421036+dy*.907044)/l+.8
@nb.njit(fastmath=True,inline='always')
def s3(T,u,v,w):
    nz,n=T.shape[0],T.shape[1]; x=(u%1.)*n-.5;y=(v%1.)*n-.5;z=min(max(w*nz-.5,0.),nz-1.001); i=int(np.floor(x));j=int(np.floor(y));k=int(z);a=x-i;b=y-j;c=z-k;r=0.
    for dk in range(2):
        for dj in range(2):
            for di in range(2): r+=(c if dk else 1-c)*(b if dj else 1-b)*(a if di else 1-a)*T[k+dk,(j+dj)%n,(i+di)%n]
    return r/255.
@nb.njit(fastmath=True,inline='always')
def s2(T,u,v,lod):
    n=T.shape[0]; st=2.**lod; r=0.
    m=int(st*1.0)+1 if lod>.5 else 1
    x=(u%1.)*n-.5;y=(v%1.)*n-.5
    for q in range(m):
        for p in range(m):
            X=x+(p-(m-1)/2)*st/m;Y=y+(q-(m-1)/2)*st/m;i=int(np.floor(X));j=int(np.floor(Y));a=X-i;b=Y-j
            r+=(1-b)*((1-a)*T[j%n,i%n]+a*T[j%n,(i+1)%n])+b*((1-a)*T[(j+1)%n,i%n]+a*T[(j+1)%n,(i+1)%n])
    return r/255./(m*m)
@nb.njit(fastmath=True,inline='always')
def ss(a,b,x): t=min(max((x-a)/(b-a),0.),1.); return t*t*(3-2*t)
@nb.njit(fastmath=True,inline='always')
def ext(S,D,E,N,z,pix,lo,hi):
    u,v=uv(E,N); w=(z-700.)/4608.
    if w<0. or w>1.: return 0.,-300.
    s=s3(S,u,v,w)*640-384; 
    if s<lo-pix: return 0.,s
    return .08*s3(D,u,v,w)*ss(lo-.35*pix,hi+pix,s),s
@nb.njit(parallel=True,fastmath=True)
def run(S,D,G,A,H,cam,pitch,W,HH,y0,lo,hi,sun,out):
    f=.5/np.tan(np.radians(30.)); cp,sp=np.cos(pitch),np.sin(pitch)
    for jy in nb.prange(HH-y0):
        for ix in range(W):
            dx=(ix+.5-W/2)/HH/f; dyv=-(jy+y0+.5-HH/2)/HH/f; l=np.sqrt(dx*dx+dyv*dyv+1); dE=dx/l; dN=(cp-dyv*sp)/l; dU=(sp+dyv*cp)/l
            t=20.*((ix*7+jy*13)%16)/16.; T=1.; sk=0.;su=0.;wt=0.;fk=0.; pk=1./HH/f
            while t<30000. and T>.01:
                z=cam[2]+dU*t; 
                if z<700. : break
                E=cam[0]+dE*t;N=cam[1]+dN*t; pix=t*pk*.25; e,s=ext(S,D,E,N,z,pix,lo,hi)
                ds=12. if s>-90 else max(12.,-s*.5)
                if e>1e-6:
                    a=1-np.exp(-e*ds); u,v=uv(E,N); w=(z-700.)/4608.
                    b=s3(G,u,v,w)**2; vv=s3(A,u,v,w)**2
                    sf=min(max(35-s,-200.),200.)/max(abs(dU),.12); u2,v2=uv(E+dE*sf,N+dN*sf); lod=max(np.log2(max(pix,.01)/10.63),min(max(np.log2(1/(10.63*max(e,.0016))),0.),3.5)); g=s2(H,u2,v2,max(lod,0.))**2
                    tau=0.;pr=0.
                    for i in range(8):
                        h=600*((i+1)/8)**2; m=(h+pr)/2; q,_=ext(S,D,E+sun[0]*m,N+sun[1]*m,z+sun[2]*m,max(pix,m*.03),lo,hi); tau+=q*(h-pr); pr=h
                    sk+=T*a*g; fk+=T*a*vv; su+=T*a*b*np.exp(-tau); wt+=T*a*t; T*=1-a
                t+=ds
            out[jy,ix,0]=sk;out[jy,ix,1]=su;out[jy,ix,2]=1-T;out[jy,ix,3]=wt/max(1-T,1e-4);out[jy,ix,4]=fk
def go(lo=-45.,hi=60.,W=480,HH=270,y0=150,alt=3048.,pitch=-8.):
    o=np.zeros((HH-y0,W,5)); az,el=np.radians(240.7),np.radians(46.14); run(S,D,G,A,H,np.array([-20911.,-3500.,alt]),np.radians(pitch),W,HH,y0,lo,hi,np.array([np.cos(el)*np.sin(az),np.cos(el)*np.cos(az),np.sin(el)]),o); return o
if __name__=='__main__':
    t=time.time(); o=go(); print(time.time()-t); pass
    n=lambda x,k:np.clip(x/k*180,0,255).astype('u1'); m=[n(o[...,0],o[...,0].mean()),n(o[...,1],o[...,1].mean()),n(o[...,4],o[...,4].mean()),n(o[...,2],1/1.3)]
    print([x.mean() for x in (o[...,0],o[...,1],o[...,4])],[x.std()/x.mean() for x in (o[...,0],o[...,1],o[...,4])]); Image.fromarray(np.vstack([np.hstack(m[:2]),np.hstack(m[2:])])).resize((1440,720)).save(sys.argv[3])
