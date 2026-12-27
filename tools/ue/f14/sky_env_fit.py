# 機身映到的天空（AzrAircraft.ush AzrAir_SkyMean、AzrAir_SkySpec）用算的代替逐點積分：這裡擬合係數，並印出和積分差多少。網頁的天空：WorldView.ts buildSkyEnvironment
import numpy as np
from scipy.optimize import minimize_scalar
rng=np.random.default_rng(1)
def F(d):
    g=np.sqrt(np.maximum(d,0)); m=np.clip((.02-d)/.14,0,1); return np.stack([(1-g)*(1-m),g*(1-m),m],-1)   # hor,top,bot
def frame(n):
    N=np.array([np.sqrt(max(1-n*n,0)),0,n]); a=np.array([0,1.,0]); t=np.cross(a,N); return N,t/np.linalg.norm(t),a
K=20000; u=(np.arange(K)+.5)/K; p=np.arange(K)*2.399963
ny=np.linspace(-1,1,41)
def irr(n):
    N,t,b=frame(n); r=np.sqrt(u); d=t[2]*r*np.cos(p)+b[2]*r*np.sin(p)+N[2]*np.sqrt(1-u); return F(d).mean(0)
I=np.array([irr(n) for n in ny])
for deg in(2,3):
    c=[np.polyfit(ny,I[:,k],deg) for k in range(3)]; e=max(np.abs(np.polyval(c[k],ny)-I[:,k]).max() for k in range(3)); print('irr deg',deg,'err',e.round(4),[x.round(4).tolist() for x in c])
def spec(n,rough):
    a=rough**2; N,t,b=frame(n); ch=np.sqrt((1-u)/(1+(a*a-1)*u)); sh=np.sqrt(1-ch*ch); H=np.stack([sh*np.cos(p),sh*np.sin(p),ch],-1); L=2*ch[:,None]*H-np.array([0,0,1]); w=np.maximum(L[:,2],0); d=L[:,0]*t[2]+L[:,1]*b[2]+L[:,2]*N[2]; return (F(d)*w[:,None]).sum(0)/w.sum()
for r in (.15,.3,.45,.6,.8):
    S=np.array([spec(n,r) for n in ny])
    def model(s):
        q=s*np.sqrt(1-ny**2)+0; k=1/(1+s*s*.5); return (F(ny*k-q*1.0)+2*F(ny*k)+F(ny*k+q))/4
    f=lambda s:np.abs(model(s)-S).max(); o=minimize_scalar(f,bounds=(0,1.5),method='bounded'); print('rough',r,'s',o.x.round(3),'err',round(o.fun,3),'mean',np.abs(model(o.x)-S).mean().round(4))
print('混合')
from scipy.optimize import minimize
Iq=lambda n:np.stack([np.polyval(np.polyfit(ny,I[:,k],2),n) for k in range(3)],-1)
R=(.1,.15,.2,.3,.4,.5,.6,.7,.8,1.0); SS=[np.array([spec(n,r) for n in ny]) for r in R]; out=[]
for r,S in zip(R,SS):
    def mod(x):
        s,t=x; q=s*np.sqrt(1-ny**2)+.0; return ((F(ny-q)+2*F(ny)+F(ny+q))/4)*(1-t)+Iq(ny)*t
    b=min((minimize(lambda x:np.square(mod(x)-S).mean(),x0,method='Nelder-Mead') for x0 in((.1,.1),(.4,.5),(.6,.8))),key=lambda o:o.fun); out.append((r,*b.x)); print(r,b.x.round(3),'max',np.abs(mod(b.x)-S).max().round(3),'mean',np.abs(mod(b.x)-S).mean().round(4))
