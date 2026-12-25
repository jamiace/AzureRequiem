# -*- coding: utf-8 -*-
"""雲的花費，照顯示卡的算法數：32 個像素（8×4）一組，只要有一個要算，整組都等。kit_cost.py 數的是每個像素自己的次數，會低估遠雲。
輸出三種次數，前面是每個像素、後面是一組：找雲、進材質、往太陽打光（每次還要再走 10～20 點，最貴）。只看低空；是次數，不是毫秒。
對過 r39 實測：08、正午各三種設定（遠雲開、關、只追 45 km），同一個天空裡「一組往太陽」的多少和雲的毫秒順序一致，但不成正比。
用法：python3 kit_wave.py <a.ush>[,<b.ush>] <shots.json> [名字,名字]；環境變數 FAR_STEP＝azr.KitFarStep"""
import sys,os,json,numpy as np
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import kit_render as R, kit_cost as C
from multiprocessing import get_context
BODY='''
	float B0 = E[112], T0 = E[113], z0 = cam.z * 0.01, ta = 0.0, tb = E[6] * 1000.0; if (d.z != 0.0) { float a = (B0 - z0) / d.z, b = (T0 - z0) / d.z; ta = max(min(a, b), 0.0); tb = min(max(a, b), tb); } else if (z0 < B0 || z0 > T0) tb = -1.0;
	if (d.z < 0.0) tb = min(tb, -z0 / d.z);
	uint bt[8] = {0,0,0,0,0,0,0,0}; float tr = 1.0;
	if (tb > ta) { float L = tb - ta; int N = max(int(E[114] * saturate(L / (E[115] * 1000.0))), 1); float dt = L / N, jit = frac(sin(id.x * 78.233) * 9631.77); int skip = int(E[116]), it = 0, w0 = int(E[117]), md = int(E[118]);
		for (int i = 0; i < N && tr > (K.Thin > 0.0 ? 0.0002 : 0.005); i++, it++) { float t = ta + (i + jit) * dt; float3 rel = d * (t * 100.0), cd = AzrKit_CD(K, rel, cam, w, Map, Map2, S); bool hit = md == 0;
			if (cd.x <= 0.0) i += skip - 1;
			else if (cd.x > 1.5e-5) { if (md == 1) hit = true; AzrCloudUEOut O = AzrKit_Media(P, K, rel, cam, w, cd, Map, Map2, S, Shape, S, Detail, S, 0.0, sunW, 0.0); tr *= exp(-max(O.Extinction, 0.0) * dt); if (O.Extinction > 0.0 && md == 2) hit = true; }
			int q = it - w0; if (hit && q >= 0 && q < 192) bt[q / 24] |= 1u << (q % 24); }
	}
	float3 L = float3(bt[0], bt[1], bt[2]), Ls = float3(bt[4], bt[5], bt[6]); float TT[1] = {float(bt[3])}, dm = float(bt[7]), dw = 1.0;
'''
C.BODY=BODY
def run(shot,ush,po,nb=160):
    R.textures(); p=shot['params']; d,names=C.shader(ush); K={n:p.get('CloudRealKit'+n,R.KIT.get(n,0.)) for n in names}; saz,sel,_,_=R.sun_of(shot); w,h=1400,788
    cam=[x*.3048 for x in shot['pos_ft']]; f=h/2/np.tan(np.radians(shot['vfov']/2)); g=np.random.default_rng(1); bx=g.integers(0,w//8,nb)*8; by=g.integers(0,h//4,nb)*4
    x=(bx[:,None]+np.tile(np.arange(8),4)[None]).ravel()+.5; y=(by[:,None]+np.repeat(np.arange(4),8)[None]).ravel()+.5
    P=np.radians(shot['pitch']); cx,cy=(x-w/2)/f,(h/2-y)/f; fw,up=np.cos(P)-cy*np.sin(P),np.sin(P)+cy*np.cos(P); az=np.radians(shot['yaw'])+np.arctan2(cx,fw); el=np.arctan2(up,np.hypot(cx,fw))
    E=np.zeros(260,'f4'); E[:3]=[cam[1],cam[0],cam[2]]; aa,e=np.radians(saz),np.radians(sel); E[3:6]=[np.cos(e)*np.cos(aa),np.cos(e)*np.sin(aa),np.sin(e)]; E[6]=p.get('CloudTracingMaxKm',100); E[7]=1; E[140:140+len(names)]=[K[n] for n in names]
    lo,top=C.extent(K,False); far=K.get('Far',0)>0; E[112:117]=[max(lo,20 if far else 150),top,*C.steps(False,sel,K,p)]
    px=np.stack([az,el],-1).astype('f4'); od=np.arange(len(px))//32; sun=np.ones(48,'f4'); T=[]
    for md in (0,1,2):
        for w0 in range(0,1152,192):
            E2=E.copy(); E2[117]=w0; E2[118]=md; T+=[(d,E2,sun,px[od%4==i],np.full((od%4==i).sum(),1e9,'f4')) for i in range(4)]
    r=po.map(R._work,T,chunksize=1); o=[]
    for md in (0,1,2):
        A=[]
        for q in range(6):
            O=np.zeros((len(px),8),'u4')
            for i in range(4): O[od%4==i]=np.asarray(r[(md*6+q)*4+i]).reshape(-1,8).astype('u4')
            A.append(O)
        A=np.concatenate(A,1); pc=np.vectorize(lambda v:bin(v).count('1')); own=pc(A).sum(1).mean(); un=pc(np.bitwise_or.reduce(A.reshape(nb,32,-1),1)).sum(1).mean(); o+=[own,un]
    return o
if __name__=='__main__':
    with get_context('spawn').Pool(4) as po:
        for s in json.load(open(sys.argv[2]))['shots']:
            if len(sys.argv)>3 and s['name'] not in sys.argv[3].split(','): continue
            for u in sys.argv[1].split(','): print('%-16s %-10s 找雲 每點%6.1f 一組%6.1f｜進材質 %5.1f / %5.1f｜往太陽 %5.2f / %5.2f'%((s['name'],os.path.basename(u))+tuple(run(s,u,po))),flush=True)
