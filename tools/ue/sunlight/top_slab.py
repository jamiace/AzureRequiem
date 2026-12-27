"""從雲上面往下看中層薄雲、對著太陽：平板雲光子追蹤（每次散射都算直接照到的）對 AzrVolSun_MidLit。用法：python3 top_slab.py"""
import numpy as np
rng=np.random.default_rng(1)
def hg(c,g): return (1-g*g)/(4*np.pi*(1+g*g-2*g*c)**1.5)
def mc(tau,el,az,sel,n=20000,g=.85,om=1.):
    e,s=np.radians(el),np.radians(sel); a=np.radians(az); L=np.array([np.cos(s),0,np.sin(s)])
    d=np.tile([np.cos(e)*np.cos(a),np.cos(e)*np.sin(a),np.sin(e)],(n,1)); z=np.full(n,tau if el<0 else 0.); w=np.ones(n); tot=np.zeros(n); one=0.
    live=np.arange(n)
    for k in range(400):
        if not len(live): break
        D=d[live]; z[live]+=D[:,2]*-np.log(rng.random(len(live))); ok=(z[live]>0)&(z[live]<tau); live=live[ok]; D=D[ok]
        c=hg(D@L,g)*np.exp(-(tau-z[live])/L[2]); tot[live]+=c; one=one or c.sum()/n
        m=len(live); t=(1-g*g)/(1-g+2*g*rng.random(m)); c=(1+g*g-t*t)/(2*g); sn=np.sqrt(np.maximum(1-c*c,0)); p=rng.random(m)*2*np.pi
        u=np.cross(np.where(abs(D[:,2:3])<.9,[[0,0,1.]],[[1.,0,0]]),D); u/=np.linalg.norm(u,axis=1)[:,None]; v=np.cross(D,u); d[live]=D*c[:,None]+sn[:,None]*(np.cos(p)[:,None]*u+np.sin(p)[:,None]*v)
    return tot.mean(),one
def game(tau,el,az,sel):
    e,s,a=np.radians(el),np.radians(sel),np.radians(az); cs=np.cos(e)*np.cos(a)*np.cos(s)+np.sin(e)*np.sin(s); ph=hg(cs,.85); mu=abs(np.sin(e)); S=np.linspace(0,min(tau/mu,40),4001)[1:]; ds=S[1]-S[0]
    x=(S*mu if el<0 else tau-S*mu)/np.sin(s); return (.5*(ph*np.exp(-x)+2*hg(cs,.8)*np.exp(-(.75 if el<0 else .12)*x))*np.exp(-S)*ds).sum(), np.degrees(np.arccos(cs))
for sel in (2.76,):
  for tau in (.6,1.5,3.):
    for el in (-1.,-3.,-6.,3.,8.):
        for az in (0,5,20):
            m,o=mc(tau,el,az,sel); g_,ang=game(tau,el,az,sel); print('厚%.1f 看%+.0f 旁%d 離太陽%4.1f度 追蹤%.3f(只散一次%.3f) 遊戲%.3f 比%.2f'%(tau,el,az,ang,m,o,g_,g_/m))
