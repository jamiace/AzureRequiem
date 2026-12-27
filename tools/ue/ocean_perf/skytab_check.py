"""海面映的天空小圖（azr.OceanSkyTab）和每點現算的差：用合成的日落天空比，算式照抄 AzrV2_SkyBand、hz49 和 SeaSkyPS，三邊改了要一起改。用法：python3 skytab_check.py（幾秒）。只檢查算式和格子夠不夠細，不檢查 Unreal 裡貼圖有沒有接上"""
import numpy as np
# 合成的日落天空：貼海平線亮帶＋太陽暈＋雲塊；縮小層用高斯糊近似（一格 5 度／11 度）
rng=np.random.default_rng(1)
blobs=[(rng.uniform(-np.pi,np.pi),rng.uniform(.02,.8),rng.uniform(.05,.25),rng.uniform(.02,.1),rng.uniform(.2,.9)) for _ in range(60)]
def sky(d,blur):
    d=d/np.linalg.norm(d,axis=-1,keepdims=True); az=np.arctan2(d[...,1],d[...,0]); el=np.arcsin(d[...,2]); s=lambda w:np.sqrt(w*w+blur*blur)
    base=.15+np.exp(-np.abs(el)/s(.09))*np.array(.9)+3*np.exp(-(az*az*np.cos(el)**2+(el-.02)**2)/(2*s(.12)**2))
    for a,e,wa,we,k in blobs:
        da=(az-a+np.pi)%(2*np.pi)-np.pi; A=wa*we/(s(wa)*s(we)); base=base*(1-k*A*np.exp(-da**2/(2*s(wa)**2)-(el-e)**2/(2*s(we)**2)))
    return base
def blur(r): return .5*np.radians(90/128*2**max(5+1.2*np.log2(r),0))   # 最大縮小層 7
def D(d,a,z): return np.stack([d[...,0]-d[...,1]*a,d[...,1]+d[...,0]*a,np.broadcast_to(z,d[...,0].shape)],-1)
def new(d,z,r,w):
    o=0;ws=0
    for j in range(-12,13): c=np.cos(j*.12083)**2; o=o+sky(D(d,w*j,z),blur(r))*c; ws+=c
    return o/ws
def oldvis(d,z,r): return sum(sky(D(d,.14*i,z),blur(r))*(3-abs(i)) for i in range(-2,3))/9
def hz(d): return sum(sky(D(d,.07*j,.034),blur(.16))*(np.cos(j*.314159)**2*.2) for j in range(-4,5))
az=2*np.pi*(np.arange(128)+.5)/128; dt=np.stack([np.cos(az),np.sin(az)],-1); T=np.zeros((32,128))
for row in range(32):
    hi=(row-5)/11;lo=(row-17)/14
    T[row]=new(dt,.034,.16,.0245) if row==0 else new(dt,.03,.08,.035) if row==1 else sky(D(dt,0,.55),blur(1)) if row==2 else sky(np.array([[0,0,1.]]*128),blur(1)) if row<=4 else new(dt,.03+.72*hi*hi,.3,.035) if row<=16 else new(dt,.025+.475*lo*lo,.09,.035)
def look(a,row):
    x=(a/(2*np.pi)%1)*128-.5; X=np.floor(x).astype(int); f=x-X; y=np.clip(row,0,31); Y=np.minimum(np.floor(y).astype(int),30); g=y-Y
    t=lambda i,j:T[j,i%128]
    return (t(X,Y)*(1-f)+t(X+1,Y)*f)*(1-g)+(t(X,Y+1)*(1-f)+t(X+1,Y+1)*f)*g
a=rng.uniform(-np.pi,np.pi,4000); d=np.stack([np.cos(a),np.sin(a)],-1); z=rng.uniform(.03,.75,4000); z2=rng.uniform(.025,.5,4000)
def rep(n,x,y): e=np.abs(x/y-1); print(f'{n}: 平均差 {e.mean()*100:.1f}% 最差5% {np.quantile(e,.95)*100:.1f}% 偏 {(x/y-1).mean()*100:+.1f}%')
r=5+11*np.sqrt((z-.03)/.72); q=17+14*np.sqrt((z2-.025)/.475)
rep('近海天色 太陽被擋',look(a,r),new(d,z,.3,.035)); rep('近海天色 太陽沒擋',look(a,r),oldvis(d,z,.3))
rep('遠海那條',look(a,np.zeros(4000)),hz(d)); rep('貼海平線 擋',look(a,np.ones(4000)),new(d,.03,.08,.035)); rep('貼海平線 沒擋',look(a,np.ones(4000)),oldvis(d,.03,.08)); rep('.55',look(a,np.full(4000,2.)),sky(D(d,0,.55),blur(1)))
rep('09 擋',look(a,q),new(d,z2,.09,.035)); rep('09 沒擋',look(a,q),oldvis(d,z2,.09))
