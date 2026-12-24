# -*- coding: utf-8 -*-
"""鐵砧小樣：用 r17 實拍的三個機位（盒子座標）加一個看底面的機位。打光照 AzrStorm.ush 的特性簡化：厚的地方直接變暗、上方 1,100 m 仍是冰晶就再壓黑；
  第 3 版用這套畫得出實拍的「光滑盤子」，所以拿來判斷新版。顏色不能當依據。"""
import os, sys, numpy as np, numba as nb
from scipy import ndimage as nd
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tower'))
import tower_render as TR, tower_hier as TH
from tower_render import tri, hg
from make_anvil import NX, NY, NZ, LX, LY, DX, DZ, Z0, EXT


@nb.njit(parallel=True, fastmath=True, cache=True)
def march(F, D, H, O, SK, SE, dx, dz, org, cam, M, tf, W, Ht, sun, sc, kc, gc, out, T_, day):
    nz, ny, nx = F.shape; hi = np.array([(nx - 9) * dx, (ny - 9) * dx, (nz - 9) * dz])
    for v in nb.prange(Ht):
        for u in range(W):
            a, b = (2 * (u + .5) / W - 1) * tf * W / Ht, (1 - 2 * (v + .5) / Ht) * tf
            d = np.array([M[0, 0] * a + M[1, 0] * b + M[2, 0], M[0, 1] * a + M[1, 1] * b + M[2, 1], M[0, 2] * a + M[1, 2] * b + M[2, 2]]); d /= np.sqrt((d * d).sum())
            t0, t1 = 0.0, 1e6
            for q in range(3):
                e = d[q] if abs(d[q]) > 1e-6 else 1e-6; p, w = (org[q] - cam[q]) / e, (org[q] + hi[q] - cam[q]) / e; t0 = max(t0, min(p, w)); t1 = min(t1, max(p, w))
            mu = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2]
            P = (.72 * hg(mu, .62) + .28 * hg(mu, -.22), .72 * hg(mu, .3) + .28 * hg(mu, -.1), .25, .25)
            T = 1.0; r = g = l = 0.0; t = t0 + dx * .5 * (((u * 0.7548776662 + v * 0.5698402909) % 1.0))
            while t < t1 and T > .008:
                x, y, z = (cam[0] + d[0] * t - org[0]) / dx, (cam[1] + d[1] * t - org[1]) / dx, (cam[2] + d[2] * t - org[2]) / dz
                if x < 0 or y < 0 or z < 0: t += dx; continue
                f = tri(F, x, y, z)
                if f <= 0: t += max(dx * .45, min(-f * .8, 600.0)); continue
                st = dx * .45; k = tri(D, x, y, z); od = 0.0; s = 0.0
                for m in range(60):
                    h = dx * .6 * (1 + .03 * m); s += h; X, Y, Z = x + sun[0] * s / dx, y + sun[1] * s / dx, z + sun[2] * s / dz
                    if X < 0 or Y < 0 or Z < 0 or X >= nx - 2 or Y >= ny - 2 or Z >= nz - 2: break
                    od += tri(D, X, Y, Z) * h
                    if od > 150: break
                X, Y, Z = min(max((x + sun[0] * s / dx) / 2 - .25, 0.0), O.shape[2] - 1.01), min(max((y + sun[1] * s / dx) / 2 - .25, 0.0), O.shape[1] - 1.01), min(max((z + sun[2] * s / dz) / 2 - .25, 0.0), O.shape[0] - 1.01)
                od += tri(O, X, Y, Z)
                L = P[0] * np.exp(-od) + .30 * P[1] * np.exp(-od * .45) + .05 * P[2] * np.exp(-od * .15)
                ice = 1. if k < .0068 and z * dz > 7200. else 0.
                zz = z + 1100. / dz; ov = 0.
                if ice > 0 and zz < nz - 2: ov = min(1., .25 + min(1., tri(D, x, y, zz) / .0065) * .9)
                L *= 1 - day * ov * .47
                X, Y, Z = min(max(x / 4 - .375, 0.0), SK.shape[2] - 1.01), min(max(y / 4 - .375, 0.0), SK.shape[1] - 1.01), min(max(z / 4 - .375, 0.0), SK.shape[0] - 1.01)
                sk, se = tri(SK, X, Y, Z), tri(SE, X, Y, Z)
                sk = .16 + .84 * sk; se = .16 + .84 * se      # 雲裡彈來彈去的天光：縫裡不會全黑
                A = T * (1 - np.exp(-k * st)); T *= np.exp(-k * st)
                AM = (1 - day * ov * .3); r += A * (L * sc[0] + AM * sk * kc[0] + se * gc[0]); g += A * (L * sc[1] + AM * sk * kc[1] + se * gc[1]); l += A * (L * sc[2] + AM * sk * kc[2] + se * gc[2]); t += st
            out[v, u, 0] = r; out[v, u, 1] = g; out[v, u, 2] = l; T_[v, u] = T



def shoot(F,dx,dz,cam,at,fov,W,H,L,ex,P):
    q=TR.LIGHT[L]; s=TR.sundir(*q['sun']); out=np.zeros((H,W,3),np.float32); T=np.ones((H,W),np.float32); f=lambda v:np.array(v,float)
    march(F,*P,dx,dz,f((-24000,-12000,0)),f(cam),TR.look(f(cam),at),np.tan(np.radians(fov/2)),W,H,s,f(q['sc']),f(q['kc']),f(q['gc']),out,T,{'day':1.,'s04':.5}.get(L,0.))
    v=np.linspace(0,1,H)[:,None,None]; bg=f(q['sky'][0])*(1-v)+f(q['sky'][1])*v; return TR.tone(out+T[...,None]*bg,ex)


def tower(cx,cy,neck):      # 灰模塔：只用來看鐵砧接得順不順，不是交付的塔
    c=187.5; z,y,x=np.meshgrid((np.arange(72)+.5)*c,(np.arange(128)+.5)*c-LY/2,(np.arange(256)+.5)*c-LX/2,indexing='ij'); sh=z.shape; 
    n=lambda s,l: TH.noise(sh,(l/c,)*3,s); wx,wy,wz=(650*n(i,2300.)+260*n(i+9,1000.) for i in range(3)); F=np.full(sh,-3000.,np.float32)
    B=[(0,0,1500,4600),(0,0,3500,4300),(0,0,5500,4100),(0,0,7500,neck),(0,0,9300,neck*.95),(-300,-200,11000,1650),(-5200,-1500,2600,2700),(-5000,-1700,4700,2100),(5600,-1200,2300,2700),(5400,-1300,4300,2300),(5200,-1200,6100,1600),(1200,-4300,2600,2500),(1300,-4200,4300,1700),(-9200,-600,1800,1700)]
    for X,Y,Z,r in B:
        a=r-np.sqrt((x+wx-cx-X)**2+(y+wy-cy-Y)**2+(z+wz-Z)**2); h=np.clip(.5+.5*(a-F)/500,0,1); F=F*(1-h)+a*h+500*h*(1-h)
    F=np.minimum(F,(z-950)*.8); return F
LI={'day':dict(TR.LIGHT['16'],sun=(-66,22)),'s04':dict(TR.LIGHT['04'],sun=(-62,10)),'dusk':dict(TR.LIGHT['dusk'],sun=(-62,5))}; TR.LIGHT.update(LI)
def view_dir(cam,h,p): h,p=np.radians(h),np.radians(p); return np.array([np.sin(h)*np.cos(p),np.cos(h)*np.cos(p),np.sin(p)])*1e4+cam
EX=.55
UE=[('day',(766.,-20315.,762.),0,5,60),('dusk',(766.,-20315.,4572.),0,4,40),('s04',(-1635.,-33007.,122.),-8,11,45),('day',(-3000.,-9000.,900.),25,38,60),('day',(-2000.,-46000.,9500.),0,-3,30)]      # 1618／1736／1712 三張實拍的機位（盒子座標）
def scene(D,cx,cy,neck,fn=None,views=UE,W=960,half=True):
    """D＝鐵砧密度。塔身用 fn（雲塔第五版的 tower_F_*.npz，F＝到雲面的距離 m）或灰模塔"""
    F=None if fn else tower(cx,cy,neck)
    s=2 if half else 1; dx,dz=DX*s,DZ*s; G=np.zeros((NZ//s,NY//s,NX//s),np.float32); a=D
    if half: a=TR.half(D)
    G[Z0//s:]=a*EXT; F=F if fn is None else TR.half(np.load(fn)['F'].astype(np.float32)) if half else np.load(fn)['F'].astype(np.float32)
    f=nd.zoom(F,[g/q for g,q in zip(G.shape,F.shape)],order=1) if fn is None else F; tw=.045*np.clip(f/70,0,1)**2; G=np.maximum(G,tw)
    G[:, :1]=G[:,-1:]=0; Q=np.where(G>1e-6,60.,-np.minimum(nd.distance_transform_edt(G<=1e-6,sampling=(dz,dx,dx)),900)).astype(np.float32); ims=[]
    for L,c,h,p,fv in views:
        c=np.array(c); sun=TR.sundir(*TR.LIGHT[L]['sun']); H=TR.half(G); O=np.empty_like(H); TR.thick(H,dx*2,dz*2,sun,dx*2.2,110,O)
        q=TR.half(H); sk=np.zeros_like(q); se=np.zeros_like(q); ws=we=0; t=np.empty_like(q)
        for i in range(14):
            ph=np.arccos(1-2*(i+.5)/14); th=np.pi*(1+5**.5)*i; v=np.array([np.cos(th)*np.sin(ph),np.sin(th)*np.sin(ph),np.cos(ph)]); TR.thick(q,dx*4,dz*4,v,dx*5,40 if half else 60,t); w=abs(v[2])**.5+.15; e=np.exp(-t*.13)*w
            if v[2]>0: sk+=e; ws+=w
            else: se+=e; we+=w
        ims.append(shoot(Q,dx,dz,c,view_dir(c,h,p),fv,W,W*9//16,L,EX,(G,H,O,sk/ws,se/we)))
    return ims
