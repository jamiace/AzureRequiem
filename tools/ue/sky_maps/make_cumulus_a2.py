# -*- coding: utf-8 -*-
"""第 17 輪的 A 色版：在 make_cumulus_a.py 的積雲起伏上加大尺度（約 10～40 km）的高低、團塊粗細和高聳雲塔。
用法：python make_cumulus_a2.py <輸出.npy>　（中間資料快取在同資料夾 _f17.npz，用完可刪）"""
import sys, os, numpy as np, numba as nb
D = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, D)
import make_cumulus_a as mc
from make_cumulus_a import N, nd, fbm, flat, puff, stamps, load_src
nb.set_num_threads(12)
n = mc.n = lambda x: (x - x.mean()) / x.std() * .168
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

@nb.njit(parallel=True, fastmath=True)
def macro():
    M = np.zeros((N, N, 3), np.float32)
    for y in nb.prange(N):
        v = y / N
        for x in range(N):
            u = x / N; a = fbm(u, v, 3, 4, 211, 3); b = fbm(u, v, 3, 4, 223, 3); U = u + .05 * a; V = v + .05 * b
            M[y, x, 0] = fbm(U, V, 3, 4, 231, 4, .5); M[y, x, 1] = fbm(U, V, 4, 3, 247, 3, .5); M[y, x, 2] = fbm(U, V, 9, 12, 259, 3, .5)
    return M

def fields():
    f = D + '/_f17.npz'
    if os.path.exists(f): z = np.load(f); return z['A'], z['B'], z['S']
    mc.src = load_src('D:/Azure_Unreal/ue_import/clouds_real/T_AzrRealCumWide_Atlas.png'); A, B = mc.fields2(); S = mc.simB(A); mc.A, mc.B, mc.S = A, B, S
    a0 = mc.make(R1=13, kf=.18, R2=4); np.savez(f, A=a0, B=B, S=S); return a0, B, S

def towers(lam, k, smin, smax, p, seed):      # 雲塔：成群、大小懸殊，只長在 lam 高的地方
    src = load_src('D:/Azure_Unreal/ue_import/clouds_real/T_AzrRealCumWide_Atlas.png'); Hs = []
    for c in range(6):
        b = src[c] >= 128; Hs.append(nd.gaussian_filter(np.where(b.any(0), 169 - np.argmax(b[::-1], 0), 0).astype(np.float32), 1.5) / 120)
    r = np.random.default_rng(seed); P = []
    while len(P) < k:
        x, y = r.random(2) * N; q = lam[int(y), int(x)]
        if r.random() > q * q: continue
        s = min(smin * (1 + r.pareto(p)), smax); m = 1 + r.poisson(2.5)
        for i in range(m):
            t = s * (1 if i == 0 else r.uniform(.35, .8)); d = r.normal(0, 90 * s, 2) if i else (0, 0)
            P.append((x + d[0], y + d[1], t, r.random() * 6.28, r.choice([0, 1, 1, 0, 2, 3]), min(1.0, (t / smax) ** .55 * r.uniform(.8, 1.1))))
    P = np.array(P, np.float32); P[:, :2] %= N
    w = [nd.gaussian_filter(r.normal(0, 1, (N, N)).astype(np.float32), 9, mode='wrap') for _ in range(2)]; w = [x / x.std() * 7 for x in w]
    return stamps(np.array(Hs, np.float32), P, *w)

@nb.njit(fastmath=True)
def cone(x,k):      # 坡度限制：每格最多降 k（兩趟掃描，繞兩圈保持無縫）
    x=x.copy(); q=k*1.41421
    for r in range(2):
        for y in range(N):
            for i in range(N): x[y,i]=max(x[y,i],x[y,i-1]-k,x[y-1,i]-k,x[y-1,i-1]-q,x[y-1,(i+1)%N]-q)
        for y in range(N-1,-1,-1):
            for i in range(N-1,-1,-1): j=(i+1)%N; w=(y+1)%N; x[y,i]=max(x[y,i],x[y,j]-k,x[w,i]-k,x[w,j]-q,x[w,i-1]-q)
    return x
def make17(a,B,M,lo=.15,hi=.50,a0=.13,a1=.72,kt=.60,nt=70,seed=11,sm=(.45,1.5,1.7),sg=11,cap=.034,sl=.011):
    g=flat(M[...,0]); f=flat(M[...,1]); h=flat(M[...,2])
    G=flat(.72*g+.28*h); F=flat(.8*f+.2*h)
    lev=lo+(hi-lo)*ss(.12,.88,G); amp=a0+(a1-a0)*ss(.30,.80,F)
    big=nd.gaussian_filter(a,sg,mode='wrap'); big=(big-.5)*1.35+.5; mix=.75*ss(.35,.75,h)
    x=lev+((a*(1-mix)+big*mix)-.5)*amp
    T=nd.gaussian_filter(towers(ss(.45,.95,.6*g+.4*f),nt,*sm,seed),2.5,mode='wrap')
    x=np.maximum(x,np.minimum(lev,.30)*ss(0,.25,T)+kt*T+.10*(a-.5)*(T>0))
    x=x.astype(np.float32); x=.5*cone(x,sl)-.5*cone(-x,sl)
    x=np.maximum(x,.15+.11*a)      # 雲谷底下墊一層薄雲：UCov=1 幾乎沒有破洞，往下調才露出海
    x=puff(nd.gaussian_filter(x,1.2,mode='wrap').astype(np.float32),10,150.)+cap*((B-B.mean())/B.std())*(.25+ss(.1,.6,x))*(.35+.65*ss(.2,.7,F))
    x=np.clip(puff(x.astype(np.float32),4,150.),0,1).astype(np.float32); return x
if __name__ == '__main__':
    a, B, S = fields(); np.save(sys.argv[1], make17(a, B, macro()).astype(np.float16))
