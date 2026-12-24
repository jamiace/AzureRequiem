# -*- coding: utf-8 -*-
"""積雨雲鐵砧（只有鐵砧，不含塔身），ue_雲資料規格.md 第 2 種的原始密度：軸序 z,y,x、float16，格子和風暴塔那一份完全對齊。
  雲從塔頂往四面流出、再被高空風帶走，所以四周都有、順風側最長；靠塔的地方是往下張開的喇叭，直接接住塔頂。
  濃度不頂到上限（頂滿的話著色器找不到起伏，底面會變成一塊光滑的盤子），絲只留在順風尾端，上風和兩側是清楚圓鈍的邊，靠塔厚、往順風變薄，底面有厚薄、有幾片乳狀垂瘤。
  密度 1＝冰晶最濃（著色器的 0.0065/m）。用法：python make_anvil.py <輸出資料夾> [--seed 7] [--save] [--cx 8800 --cy 3200 --neck 3600 --top 11900] [--tower 塔身.npz]
  （--save 存密度、--cx --cy --neck --top 是和塔身的接點、--tower 用真的塔身畫小樣，不給就用灰模塔）"""
import sys, os, time, json, argparse
import numpy as np, numba as nb
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from cirrus_core import *
NX, NY, NZ = 1024, 512, 512; LX, LY, LZ = 48000., 24000., 13500.; DX, DZ = LX / NX, LZ / NZ
Z0 = 272      # 只存這一層以上（7.17 km），下面是空的
EXT = .0065
unit = lambda a: (a - a.mean()) / a.std()
sp = lambda x: np.log1p(np.exp(np.clip(x, -30, 30)))


def maps(seed,cx=8800.,cy=3200.,neck=3600.,up=7600.,side=8600.,down=25500.,top0=11900.,v7=False):
    n=NX; km=LX/1000; S=lambda i,*a: spec(n,seed*100+i,*a,km=km)
    y,x=np.mgrid[0:n,0:n].astype(np.float32); x=(x+.5)*DX-LX/2-cx; y=(y+.5)*DX-LX/2-cy; r=np.hypot(x,y)+1.
    # 從塔頂流出＋高空風：塔邊朝四面八方，越遠越順風（−x）
    q=6200./(r+2200.); U=-1.+x/r*q*1.25; V=.05+y/r*q*1.25; m0=np.hypot(U,V)+.12; U=(U/m0).astype(np.float32); V=(V/m0).astype(np.float32)
    far0=ss(2000,-9000,x); wa,wb=(1000+900*far0)*S(2,5,40,2.6)+(260+500*far0)*S(3,2,9,2.4),(1000+900*far0)*S(4,5,40,2.6)+(260+500*far0)*S(5,2,9,2.4); g=np.clip((r-neck)/6000,0,1); X,Y=x+wa*g,y+wb*g; rr=np.hypot(X,Y)+1.; c,s=-X/rr,Y/rr
    sd=np.where(s>0,min(side,11600-cy),side); R=1/np.sqrt((c/np.where(c>0,down,up))**2+(s/sd)**2); u=1-rr/R
    dw=ss(.15,.85,c)*ss(5000,17000,rr); far=np.clip((rr-neck)/(R-neck+1),0,1)      # dw＝離塔夠遠的順風尾端：只有這裡散成絲，上風和兩側是清楚圓鈍的邊
    Lr=np.exp(np.clip(.8*S(6,2,16,2.),-.9,1.4))
    def wind(i,ang,ed,lo,hi):
        a,b=flow(n,seed*100+i,ed,lo/km*KM,hi/km*KM,2.3); t=.62*np.tanh((ang*S(i+1,2,12,2.2)+np.arctan2(b,1+np.clip(a,-.7,.7)))/.62); return (U*np.cos(t)-V*np.sin(t)).astype(np.float32),(U*np.sin(t)+V*np.cos(t)).astype(np.float32)
    W1,W2=wind(20,.16,.16,1.5,9),wind(22,.24,.24,1.,7)
    two=lambda a,L,W=(U,V): unit(trail(trail(a.astype(np.float32),*W,L),*W,L*.45))
    wide=two(S(7,.45,5,1.5),60*Lr); mid=two(np.exp(1.1*S(17,.10,1.6,1.)),44*Lr,W1); fine=two(np.exp(1.4*S(8,.05,.5,.5)),32*Lr,W2); A=ss(-.8,1.4,S(9,2,16,2.)); e=(.15+.85*A**1.5)*(.10+.90*dw)
    m=trail(((3.4+5.*(1-dw))*(u-.06-.04*dw)+(.35+.35*dw)*S(10,2,12,2.1)*g+(.10+.28*dw)*S(11,.8,4,1.8)*g).astype(np.float32),U,V,(16*Lr*(.25+.75*dw)).astype(np.float32))
    m=np.logaddexp(m*2.5,2.5*(4.2*(u-.30)+.35*S(18,2.5,9,2.)))/2.5      # 中段一定是連著的，不會破洞
    if v7: q_=unit(trail((.75*S(60,.5,4,1.9)+.45*S(61,.16,.9,1.6)).astype(np.float32),*W1,(3+15*dw).astype(np.float32))); wide,mid,fine=[(a*(.35+.40*dw)+q_*k_*(1-.75*dw)).astype(np.float32) for a,k_ in ((wide,.45),(mid,.55),(fine,.5))]; m=(m*(.60+.40*dw)+.12*q_*(1-dw)).astype(np.float32)      # 冰晶紗：流線壓淡；靠塔那段換成沒有明顯方向的霧斑、外緣放寬。尾端不能加霧斑，會碎成一塊塊
    s_=1.25*m+e*(.62*wide+.30*np.maximum(mid,-.6)+.13*np.maximum(fine,-.5)); so=.14+.85*dw*ss(-.8,1.2,.6*(1-A)-wide); cl=lambda a,h: a.clip(-2.2,h)
    blunt=np.clip(u,0,1)**(.55+.75*dw); core=9.*blunt*(1-.80*ss(0,1,far)*ss(-.2,.9,c))+5.*np.exp(-(r/(neck*1.35))**4)      # 塔邊約 10，往外一路變薄，中段只有 2～3：光透得過來
    if v7: core*=1-.42*ss(.05,.5,far); core=core+.75*dw*ss(.02,.45,u+.07*S(62,2,10,2.)+.03*wide)      # 離塔後薄到透光；尾端底下墊一片連著的薄紗，絲才不會各自分開
    tau=(.20*so*sp(s_/so)+core*ss(-.1,1.2,m))*np.exp((.46*cl(wide,2.2)+.36*cl(mid,2.8)+.22*cl(fine,3.))*(.22+.78*dw)-.16)
    tau=np.maximum(tau-.012,0)*ss(24000,22300,np.abs(x+cx))*ss(11950,10400,np.abs(y+cy))
    U1=np.clip(u,0,1); dome=np.zeros_like(r); G=np.random.default_rng(seed+90)      # 衝出去的圓頂：上升氣流最強的地方頂穿鐵砧，一大幾小擠在塔頂上方
    for i in range(6): a_=G.uniform(0,6.28); q_=0 if i==0 else G.uniform(1300,2600); w_=3000. if i==0 else G.uniform(1100,1700); h_=1500. if i==0 else G.uniform(500,1150); d_=np.hypot(x+q_*np.cos(a_)+220*S(40,.9,4,2.),y+q_*np.sin(a_)+220*S(41,.9,4,2.))/w_; dome=np.logaddexp(dome/160,h_*np.sqrt(np.maximum(1-d_**2,0))/160)*160-160*np.log(2)*(i==0)
    dome=np.maximum(dome-dome.min(),0).astype(np.float32); dome=np.minimum(dome*1450/dome.max(),1450)
    puff=lambda i,l,h: 1-np.clip(np.abs(spec(n,seed*100+i,l,h,1.6,km=km)),0,1.6)/.8      # 一團一團往外鼓、團和團之間是窄溝（約 −1～1）
    bil=(.62*puff(50,.55,2.6)+.38*puff(51,.24,1.1)).astype(np.float32); on=np.clip(dome/500,0,1); dome=np.minimum(dome+300*bil*on,1480) if v7 else dome
    wav=(210*S(12,3.5,15,2.4)+95*S(42,1.2,5,2.))*np.clip((r-1500)/5000,0,1)      # 頂面和緩的起伏：近處的邊也有高有低，平視才不會是一條直線
    top=top0-80-1150*(1-U1)**2.2-420*dw*far**2+wav+(45*wide+20*mid)*dw+dome
    flare=1-ss(neck*.75,neck*1.75,r+260*S(24,2.2,8,2.2))
    body=2900*v7*np.exp(-(np.hypot(np.where(x<0,x*.62,x*1.05),y*1.05)/8200)**2.)*ss(.02,.30,u)      # 靠塔那三分之一：漏斗形，和塔的上半身連成一大團，再往順風收薄。要寬過前面的塔，不然加厚的部分全被塔擋住（第一次做就是這樣，側面看不出差別）
    tau=tau*(1+1.1*body/2900)      # 變厚也要跟著變實，不然只是把同樣的冰晶攤開、變淡
    wedge=1-.86*ss(0,1.,far)*ss(-.3,.85,c); thk=150+2500*U1**(.80+.20*dw)*wedge+dome+.55*wav+1500*flare**1.4+700*flare**2+body*(1+.30*S(53,1.4,5,2.).clip(-1.5,1.5))+(300*cl(wide,2.)+110*cl(mid,2.4))*(.3+.7*dw)*ss(.08,.5,U1)*(1-.5*flare)
    if v7: lim=top-7480-170*S(52,1.5,6,2.); thk=-np.logaddexp(-thk/120,-lim/120)*120      # 底不能碰到存檔範圍的下緣（7.17 km），不然會切出一條水平線
    ma=ss(.16,.42,U1)*(1-ss(.62,.85,U1))*ss(-.3,1.,S(15,3,12,2.))      # 乳狀垂瘤：一片一片出現，不是整面
    k=slice((n-NY)//2,(n+NY)//2); return [a[k].astype(np.float32) for a in (tau,top,np.maximum(thk,150),ma,mid,wide)]


def fill(tau,top,thk,ma,mid,wide,seed,v7=False):
    N=noise3(128,seed+31,3,40,1.6).astype(np.float32); pu=np.clip(spec(NX,seed*100+14,.7,2.8,1.8,km=LX/1000)[(NX-NY)//2:(NX+NY)//2],-.3,2.4).astype(np.float32)
    return _fill(tau,top,thk,ma,mid,wide,N,pu,noise3(128,seed+32,5,40,1.1).astype(np.float32) if v7 else N,1. if v7 else 0.)
@nb.njit(parallel=True,fastmath=True,cache=True)
def _fill(tau,top,thk,ma,mid,wide,N,pu,F,fz):
    ny,nx=tau.shape; D=np.zeros((NZ-Z0,ny,nx),np.float32)
    for k in nb.prange(NZ-Z0):
        z=(k+Z0+.5)*DZ
        for j in range(ny):
            for i in range(nx):
                if tau[j,i]<=0: continue
                h=thk[j,i]+260*ma[j,i]*max(0.,pu[j,i]); c=(top[j,i]-z)/h
                if c<=0 or c>=1: continue
                x=i*DX;y=j*DX; e=fz*min(1.,h/2000.); f=e*(tri(F,x/5200*128,y/3700*128,z/2900*128)*.6+tri(F,x/2300*128,y/1700*128,z/1500*128)*.4); w=max(0.,min(1.,(c*h+150*f)/(170.+330*e))); w=w*w*(3-2*w); v=max(0.,min(1.,(1-c)/(.38+.14*fz)+.22*f*min(1.,(1-c)*6))); v=v*v*(3-2*v)
                q=tri(N,x/9000*128,y/5200*128,z/5200*128)*.30+tri(N,x/3100*128,y/2300*128,z/2100*128)*.22+.42*f
                b=tau[j,i]/thk[j,i]/EXT*w*v*1.4*np.exp(q+.65*(c-.35)*mid[j,i]+.50*(c-.35)*wide[j,i])
                D[k,j,i]=1-np.exp(-b) if b>.6 else b*(1-.42*b*b/.6*.4)
    return D


def to_edge(D):
    """密度 → 風暴塔貼圖 R 通道用的「到雲面的距離」（m）。着色器對冰晶算的是 d0＝s/300、濃度＝d0×(0.3＋0.7 d0)，這裡反過來解。
    沒有雲的地方照水平距離給負值，引擎才跳得過去；B（冰晶）除了塔身以外一律填 1，邊緣才不會被塔身的硬邊算法切到。"""
    d0 = (-.3 + np.sqrt(.09 + 2.8 * np.clip(D, 0, 1))) / 1.4; from scipy import ndimage as nd
    out = nd.distance_transform_edt(D[::2, ::2, ::2] < 1e-3, sampling=(DZ * 2, DX * 2, DX * 2)).astype(np.float32); out = np.repeat(np.repeat(np.repeat(out, 2, 0), 2, 1), 2, 2)
    return np.where(D > 1e-3, 300 * d0, -np.clip(out - 60, 0, 640)).astype(np.float32)


def from_r8(e):
    """模擬 Unreal：存成 8 位元（一階 5 m）再讀回濃度"""
    r = np.clip(np.round(128 + e / 5), 0, 255); d = np.clip((r - 128) * 5 / 300, 0, 1); return (d * (.3 + .7 * d)).astype(np.float32)


if __name__ == '__main__':
    from anvil_preview import scene
    p = argparse.ArgumentParser(); p.add_argument('out'); p.add_argument('--seed', type=int, default=7); p.add_argument('--save', action='store_true'); p.add_argument('--tower'); p.add_argument('--v7', action='store_true', help='第 7 版備案：靠塔加厚、圓頂翻滾；還沒決定採用')
    for k, v in (('cx', 8800.), ('cy', 3200.), ('neck', 3600.), ('top', 11900.)): p.add_argument('--' + k, type=float, default=v)
    a = p.parse_args(); os.makedirs(a.out, exist_ok=True); t = time.time(); M = maps(a.seed, a.cx, a.cy, a.neck, top0=a.top, v7=a.v7); D = fill(*M, a.seed, a.v7); Q = from_r8(to_edge(D)); print('鐵砧 %.0f 秒，最濃 %.2f，8 位元最大誤差 %.3f' % (time.time() - t, D.max(), np.abs(Q - D).max()), flush=True)
    if a.save:
        np.save(os.path.join(a.out, 'anvil_density_s%d.npy' % a.seed), D.astype(np.float16))
        json.dump(dict(version=7 if a.v7 else 6, axis='z,y,x', shape=list(D.shape), dx_m=DX, dz_m=DZ, z_start_index=Z0, box_m=[LX, LY, LZ], tower_centre_m=[a.cx, a.cy], neck_radius_m=a.neck, top_m=a.top, extinction_per_m_at_1=EXT), open(os.path.join(a.out, 'anvil_density_s%d.json' % a.seed), 'w'), indent=1)
    Image.fromarray((255 * (1 - np.exp(-.35 * M[0]))).astype(np.uint8)[::-1]).save(os.path.join(a.out, '鐵砧俯視_s%d.png' % a.seed)); v = scene(Q, a.cx, a.cy, a.neck, a.tower)
    for n, i in zip(('下午', '日落近看', '日落04', '底面', '平視側面'), v): Image.fromarray(i).save(os.path.join(a.out, '鐵砧_%s.png' % n))
    print('小樣 %.0f 秒' % (time.time() - t))
