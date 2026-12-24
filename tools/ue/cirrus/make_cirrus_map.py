# -*- coding: utf-8 -*-
"""卷雲分布圖（ue_雲資料規格.md 第 1 種，T_AzrSkyKit 的 B 通道）：4096×4096、64 km、四邊無縫、欄＝順風。
  做法：大片冰晶先被亂流拉扯，再沿著微彎的風往下游拖尾；粗細不同的絲「加」在大片的厚度上再收成薄紗，
  所以厚的地方是一整片白、絲只在變薄的邊緣露出來，而且有的地方完全沒有絲。
  值＝從正下方往上看的不透明度 B；換回光學厚度 τ＝−ln(1−B)，每公尺消光＝τ ÷ 雲厚。
  用法：python make_cirrus_map.py <輸出資料夾> [--n 4096] [--seed 77] [--cover 0.75] [--ref 參考18.jpg 參考02.jpg]"""
import sys, os, time, argparse
import numpy as np, numba as nb
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cirrus_core import *
unit = lambda a: (a - a.mean()) / a.std()
sp = lambda x: np.log1p(np.exp(np.clip(x, -30, 30)))


def fields(n, seed, km=KM, turn=1.0):
    """turn＝絲轉彎、分叉的程度（0＝全部順同一個方向，會像梳過的頭髮）"""
    k = n / 2048.      # 一格 31 m 時的長度
    N = lambda i, *a: spec(n, seed + i, *a)
    M = .8 * N(1, 3, 60, 2.3, 1.3) + .5 * N(2, 1.0, 10, 1.9, 1.1)
    X, Y = backmap(*[(a * k).astype(np.float32) for a in flow(n, seed + 3, 1., 2.5, 30, 2.5)], 45., 30); M = unit(samp(M, X, Y))
    Lr = np.exp(np.clip(.8 * N(4, 1.5, 20, 2.0), -1.5, 1.8)) * k      # 拖尾有長有短
    base = .30 * N(20, 7, 40, 2.6)      # 整體風向：幾十公里慢慢轉（弧度）
    # 每一組絲有自己的走向和自己的渦：同一片雲裡互相交錯、分叉；渦讓絲彎、末端捲起來
    def wind(i, ang, eddy, lo, hi):
        u, v = flow(n, seed + i, eddy, lo, hi, 2.3); t = turn * (base + ang * N(i + 1, 2.5, 16, 2.2)); t = .95 * np.tanh(np.arctan2(np.sin(t) + turn * v, np.maximum(np.cos(t) + turn * u, .15)) / .95); return np.cos(t).astype(np.float32), np.sin(t).astype(np.float32)      # 最多偏 55 度：再多會打結，冒出一個個亮鉤子
    def two(a, L, W): return unit(trail(trail(a.astype(np.float32), *W, L), *W, L * .45))
    W0, W1, W2, W3 = wind(30, .10, .22, 2.5, 20), wind(32, .26, .38, 1.2, 9), wind(34, .38, .50, .8, 6), wind(36, .45, .55, .8, 6)
    M = unit(trail(M, *W0, 14 * Lr)); wide = two(N(5, .30, 4, 1.4), 50 * Lr, W0); mid = two(np.exp(1.1 * N(6, .07, 1.4, 1.0)), 48 * Lr, W1)
    f1 = two(np.exp(1.3 * N(7, .022, .40, .5)), 48 * Lr, W2); f2 = two(np.exp(1.5 * N(13, .022, .30, .4)), 34 * Lr, W3)
    pick = ss(-.7, .7, N(14, 1.5, 9, 2.0)); fine = unit(f1 * pick + f2 * (1 - pick) + .35 * np.maximum(f1, f2))      # 這裡是這個方向、那裡是另一個，交界處兩組疊在一起
    return dict(M=M, wide=wide, mid=mid, fine=fine, tuft=two(N(8, .15, 1.6, 1.5), 10 * Lr, W1), A=ss(-.8, 1.4, N(11, 2, 18, 2.0)))


def combine(f, cut=.75, big=2.2, w=.45, m=.45, fi=.40, tu=.1, soft=(.15, .7), gain=.17, sat=.8, mod=(.3, .3, .25), veil=.015):
    """cut 越大雲越少、big 越大厚薄越分明、soft＝（最清楚、最化開）的邊緣、w／m／fi＝粗、中、細絲、gain＝濃度、A＝哪裡絲多哪裡絲少"""
    e = .2 + .8 * f['A']; so = soft[0] + (soft[1] - soft[0]) * ss(-.8, 1.2, .6 * (1 - f['A']) - f['wide'])      # 同一片雲有的邊銳利、有的邊化開
    s = big * (f['M'] - cut) + e * (w * f['wide'] + m * f['mid'] + fi * f['fine']) + tu * f['tuft']
    t = gain * so * sp(s / so) + veil * sp((f['M'] - cut + 1.0) / .5)
    t = t * np.exp(mod[0] * f['wide'].clip(-2.5, 2.5) + mod[1] * f['mid'].clip(-2, 3) + mod[2] * f['fine'].clip(-2, 3.5) - .12)      # 厚的地方裡面也有順風的濃淡
    return (sat * (1 - np.exp(-np.maximum(t - .012, 0) / sat))).astype(np.float32)      # 空白的地方是真的 0


@nb.njit(fastmath=True)
def _strand(Q,x0,y0,cu,su,hook,tau,vc,conv,L,R,s,w0,w1,amp,wob,ph):
    """一條絲：從頭部朝旁邊捲出來，慢慢轉回順風，再往尾巴的中線收攏"""
    n=Q.shape[0]; x=x0; y=y0; t=0.
    while t<L*1.15:
        f=t/L; w=(w0+(w1-w0)*min(1.,f*1.6))*R*s; w=max(w,.8); dt=.5*w/s/R
        th=hook*np.exp(-t/tau)+wob*np.sin(1.7*t+ph); u_=np.cos(th); v_=np.sin(th)-conv*(y-vc)*min(1.,t/tau*.5)
        x+=u_*dt; y+=v_*dt; t+=dt
        g=amp*min(1.,t/.35)*np.exp(-3.4*f)*max(0.,min(1.,(1.15-f)/.4))
        X=n//2+(x*cu-y*su)*R*s; Y=n//2+(x*su+y*cu)*R*s; m=int(2.6*w)+1; i0=int(np.floor(X)); j0=int(np.floor(Y)); k=.5/(w*w)
        for j in range(j0-m,j0+m+2):
            for i in range(i0-m,i0+m+2): Q[j%n,i%n]+=g*dt*R*s/w*np.exp(-((i-X)**2+(j-Y)**2)*k)
def tufts(n,seed,km=KM,num=44,hook=1.0,size=1.0,tail=1.0,strands=48,warp=.55):
    """零星捲起來的小團（參考圖 18 右邊）：每團幾十條絲，從圓鈍的頭往旁邊捲出來、慢慢轉回順風、收成尖尾；裡面半空。回傳光學厚度的形狀（約 0～1.3）"""
    r=np.random.default_rng(seed+50); s=n/km; O=np.zeros((n,n),np.float32); c=r.uniform(0,km,(10,2)); base=.30*spec(n,seed+20,7,40,2.6)*.85
    for i in range(num):
        q=c[r.integers(10)]+r.normal(size=2)*(5.,3.5) if r.random()<.75 else r.uniform(0,km,2); q%=km
        R=size*float(np.clip(.75*np.exp(.6*r.normal()),.38,2.2)); amp=r.uniform(.35,1.); an=float(base[int(q[1]*s)%n,int(q[0]*s)%n])+.18*r.normal(); sg=r.choice([-1.,1.])
        hk=sg*r.uniform(1.0,3.0)*hook; tau=r.uniform(.45,.95); vc=sg*r.uniform(-.9,.2); cv=r.uniform(.04,.26); LL=r.uniform(2.2,6.)*tail; p1,p2=r.uniform(0,6.28,2); D=max(12.,R*4+R*LL*1.4)
        m=int(min(2*D*s,n)); I=np.zeros((m,m),np.float32); ox,oy=m//2,m//2
        K=int(strands*np.clip(R,.5,1.6))
        for j in range(K):
            v=r.uniform(-1,1); v=np.sign(v)*abs(v)**.8; e=np.sqrt(max(0.,1-v*v)); sm=np.sin(2.3*v+p1)
            _strand(I,-.55*e+.18*sm+.22*r.normal()*e,v*.75+.05*r.normal(),np.cos(an),np.sin(an),hk*(1+.25*sm)+.22*r.normal(),tau*(1+.3*np.sin(3.1*v+p2))+.05*r.normal(),vc,cv,LL*np.exp(.55*r.normal())*(.55+.45*e),R,s,.03*np.exp(.4*r.normal()),.11,r.uniform(.3,1.)*np.exp(.5*r.normal()),.10,p2+v)
        I=I*.95+.40*nd.gaussian_filter(I,.16*R*s); I*=amp/np.percentile(I[I>I.max()*.02],96)
        y=(np.arange(m)-oy+int(q[1]*s))%n; x=(np.arange(m)-ox+int(q[0]*s))%n; O[np.ix_(y,x)]=np.sqrt(O[np.ix_(y,x)]**2+I**2)
    k=n/2048.; X,Y=backmap(*[(warp*(a+b)*k).astype(np.float32) for a,b in zip(flow(n,seed+52,1.,.5,4,2.4),flow(n,seed+53,.12,.15,.6,1.9))],7.,12); O=samp(O,X,Y)
    return 1.3*(1-np.exp(-O/1.3))*np.exp(.22*spec(n,seed+51,.12,2.,1.6))


thick = lambda T: (45 + 80 * np.clip(T / .4, 0, 1)).astype(np.float32)      # 半厚（m）：太厚的話斜看會把細絲抹掉


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('out'); p.add_argument('--n', type=int, default=4096); p.add_argument('--seed', type=int, default=77); p.add_argument('--cover', type=float, default=.75); p.add_argument('--ref', nargs=2); p.add_argument('--turn', type=float, default=.55); p.add_argument('--tuft', type=float, default=.36, help='捲起來的小團有多濃，0＝不要'); p.add_argument('--set', default='', help='改 combine 的參數，例如 w=.5,soft=.7'); a = p.parse_args()
    os.makedirs(a.out, exist_ok=True); t = time.time(); f = fields(a.n, a.seed, turn=a.turn); T = combine(f, **{'cut': a.cover, **eval('dict(%s)' % a.set)}); T += a.tuft * tufts(a.n, a.seed) * np.exp(-2.5 * T) if a.tuft else 0; T[T < .004] = 0; H = np.zeros_like(T); B = 1 - np.exp(-T)
    np.save(os.path.join(a.out, 'cirrus_B_s%d.npy' % a.seed), B.astype(np.float32)); print('分布圖 %.0f 秒；空白 %.0f%%、最大 %.2f；無縫差（邊／內）%.4f／%.4f' % (time.time() - t, 100 * (B <= 0).mean(), B.max(), abs(B[:, 0] - B[:, -1]).mean(), abs(B[:, 1] - B[:, 0]).mean()), flush=True)
    Image.fromarray((np.clip(B / .55, 0, 1) * 255).astype(np.uint8)).resize((1024, 1024), 1).save(os.path.join(a.out, '俯視_s%d.jpg' % a.seed), quality=90)
    if a.ref:
        import cirrus_core as cc; cc.VIEWS.update({'18': ((0., 0., 8000.), 0., 17.3, 27.5, 12000., 900, 690), '02': ((0., 0., 120.), 0., 13.5, 26., 9800., 900, 375)})
        r18 = Image.open(a.ref[0]).convert('RGB').crop((0, 0, 3000, 2300)); r02 = Image.open(a.ref[1]).convert('RGB').crop((0, 0, 480, 200)); q = a.n // 2048; T2, H2 = T[::q, ::q].copy(), H[::q, ::q].copy()
        W = Image.new('RGB', (1810, 1075), 'white'); W.paste(r18.resize((900, 690), 3), (0, 0)); W.paste(r02.resize((900, 375), 3), (0, 700))
        for v, r, y in (('18', r18, 0), ('02', r02, 700)):
            s, o = find_view(T2, H2, thick(T2), v, r, n=160); W.paste(Image.fromarray(shots(T, H, thick(T), off=o, views=(v,), S=170, zmax=130., shear=.15)[0]), (910, y))
        W.save(os.path.join(a.out, '並排_s%d.jpg' % a.seed), quality=94)
    print('%.0f 秒' % (time.time() - t))
