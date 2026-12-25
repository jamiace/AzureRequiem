# -*- coding: utf-8 -*-
"""天空元件的花費：照 Unreal 走步的方式跑 AzrSkyKit.ush 原文，數每個像素空跳幾步、「貼著雲」細算幾步、進材質幾步。是次數，不是毫秒。
「貼著雲」很多、但透光沒差＝空氣被當成雲細算。給兩個檔就並排比，並檢查兩邊的透光差（0～255）。
準備同 kit_render.py。用法：python3 kit_cost.py <舊.ush>[,<新.ush>] <shots.json>[:名字+名字][,…]
步數照 12-25 的設定：低空 1007 步（白天、日落一樣）、遠雲再乘 KitFarK×azr.KitFarStep、高空 1075 步；沒算往太陽的取樣和海面倒影。"""
import sys,os,re,json,numpy as np
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import kit_render as R
from multiprocessing import get_context
SL=open(R.HERE+'/kit_render.slang',encoding='utf-8').read()
a=SL.index('	float lo[3]'); b=SL.rindex('\n	Out[id.x * 2]')+1
BODY='''
	float B0 = E[112], T0 = E[113], z0 = cam.z * 0.01, ta = 0.0, tb = E[6] * 1000.0; if (d.z != 0.0) { float a = (B0 - z0) / d.z, b = (T0 - z0) / d.z; ta = max(min(a, b), 0.0); tb = min(max(a, b), tb); } else if (z0 < B0 || z0 > T0) tb = -1.0;
	if (d.z < 0.0) tb = min(tb, -z0 / d.z);
	float4 o0 = float4(0, 0, 0, 1), o1 = 0;
	if (tb > ta) { float L = tb - ta; int N = max(int(E[114] * saturate(L / (E[115] * 1000.0))), 1); float dt = L / N, jit = frac(sin(id.x * 78.233) * 9631.77); int skip = int(E[116]), last = -99;
		for (int i = 0; i < N && o0.w > (K.Thin > 0.0 ? 0.0002 : 0.005); i++) { float t = ta + (i + jit) * dt; float3 rel = d * (t * 100.0), cd = AzrKit_CD(K, rel, cam, w, Map, Map2, S);
			if (cd.x <= 0.0) { o0.x += 1; i += skip - 1; continue; }
			if (cd.x <= 1.5e-5) { o0.y += 1; o1.y += dt * 0.001; float z = z0 + d.z * t; if (z < 6000.0) o1.z += 1; continue; }
			o0.z += 1; if (cd.z > 5.0) o1.x += 1; AzrCloudUEOut O = AzrKit_Media(P, K, rel, cam, w, cd, Map, Map2, S, Shape, S, Detail, S, 0.0, sunW, 0.0); o0.w *= exp(-max(O.Extinction, 0.0) * dt); if (O.Extinction <= 0.0) o1.w += 1; }
	}
	float3 L = o0.xyz, Ls = o1.xyz; float TT[1] = {o0.w}, dm = o1.w, dw = 1.0;
'''
def shader(ush):
    import tempfile
    d=tempfile.mkdtemp()
    for f,p in (("AzrSkyKit.ush",ush),("AzrCloud.ush",R.ROOT+"/ue/Shaders/AzrCloud.ush"),("AzrValleyFog.ush",R.ROOT+"/ue/Shaders/AzrValleyFog.ush"),("AzrFarPano.ush",R.ROOT+"/ue/Shaders/AzrFarPano.ush"),("AzrThin.ush",R.ROOT+"/ue/Shaders/AzrThin.ush")):
        s=open(p,encoding='utf-8').read().replace("/Project/AzrWeather/",""); open(d+'/'+f,'w',encoding='utf-8').write(s.replace("Texture2D ","FT2 ").replace("Texture3D ","FT3 ") if "Kit" in f or "Fog" in f or "Far" in f else s)
    u=open(d+'/AzrSkyKit.ush',encoding='utf-8').read()
    names=[n.strip() for l in re.search(r"struct AzrKit\s*\{(.*?)\};",re.sub(r"//.*","",u),re.S)[1].split(";") if "2D" not in l and "FT2" not in l for n in l.replace("float","").split(",") if n.strip()]
    s=(SL[:a]+BODY+SL[b:]).replace("//KITSET","".join(f"K.{n} = E[{140+i}];" for i,n in enumerate(names))); open(d+'/r.slang','w',encoding='utf-8').write(s); return d,names
def extent(K,hi):
    lo,top=1e9,0
    if K['ACov']>0: lo=min(lo,K['ABaseM']-.85*K['AThickM']-120); top=max(top,K['ABaseM']+1.3*K['AThickM']+(2100 if hi else 120))
    if K['UCov']>0: lo=min(lo,K['UBaseM']-200); top=max(top,K['UBaseM']+1.1*K['UThickM']+120)
    if K['BCov']>0: lo=min(lo,K['BBaseM']-.85*K['BThickM']-120); top=max(top,K['BBaseM']+1.3*K['BThickM']+120)
    if K['CAmt']>0: top=max(top,13600)
    if K.get('Far',0)>0 and K.get('Round',0)>.5 and not hi: top=(16002 if K['CAmt']>0 else max(top,K['ABaseM']+1.3*K['AThickM']+1620 if K['ACov']>0 else 0))+300+190**2/12.72      # 照 CloudLayerExtent、KitFarTopM：遠雲追 190 km，地球彎多留 2.8 km；有高空薄雲時層頂不收低
    return lo,top
FAR_STEP=float(os.environ.get('FAR_STEP',0.7))      # azr.KitFarStep
def steps(hi,sel,K,p):      # 步數上限、滿步數的距離 km、空的地方一次跳幾步；遠雲（KitFar）照 AzrWeatherDirector.cpp 的 KitFarK
    k=max(1.,min(2.68,p.get('CloudTracingMaxKm',100)*2.68/190)) if not hi and K.get('Far',0)>0 and K.get('Round',0)>.5 else 1.
    if k>1: k=max(1.001,k*FAR_STEP); return 1007*k,85.,max(2,round((6 if K.get('UCov',0)<=0 else 3)*FAR_STEP))
    return (1075,89.6,4 if sel>15 else 2) if hi else (1007,4.,2)      # 低空白天、日落同一組（導演程式 bDuskSteps＝bLow || 日落）
def run(shot,ush,w=128,po=None):
    R.textures(); p=shot['params']; d,names=shader(ush); K={n:p.get('CloudRealKit'+n,R.KIT.get(n,0.)) for n in names}; saz,sel,_,_=R.sun_of(shot); saz,sel=shot.get('sun',(saz,sel)); h=w*9//16
    cam=[x*.3048 for x in shot['pos_ft']]; f=h/2/np.tan(np.radians(shot['vfov']/2)); y,x=np.mgrid[0:h,0:w]+.5; P=np.radians(shot['pitch']); cx,cy=(x-w/2)/f,(h/2-y)/f; fw,up=np.cos(P)-cy*np.sin(P),np.sin(P)+cy*np.cos(P); az=np.radians(shot['yaw'])+np.arctan2(cx,fw); el=np.arctan2(up,np.hypot(cx,fw))
    E=np.zeros(260,'f4'); E[:3]=[cam[1],cam[0],cam[2]]; aa,e=np.radians(saz),np.radians(sel); E[3:6]=[np.cos(e)*np.cos(aa),np.cos(e)*np.sin(aa),np.sin(e)]; hi=cam[2]>3000; E[6]=p.get('CloudTracingHighKm',300) if hi else p.get('CloudTracingMaxKm',100); E[7]=1; E[140:140+len(names)]=[K[n] for n in names]
    lo,top=extent(K,hi)
    fog=K.get('Fog',0)>0
    if fog: lo=min(lo,K['FogTopM']-570); top=max(top,K['FogTopM']+410)
    if K.get('Far',0)>0: lo=20      # 遠雲彎到海平線：雲層下界放到 20 m（KitRoundAir）
    E[112:117]=[max(lo,20 if fog or K.get('Far',0)>0 else 150),top,*steps(hi,sel,K,p)]
    px=np.stack([az,el],-1).reshape(-1,2).astype('f4'); n=4; od=np.arange(len(px)); sun=np.ones(48,'f4')
    r=po.map(R._work,[(d,E,sun,px[od%n==i],np.full((od%n==i).sum(),1e9,'f4')) for i in range(n)],chunksize=1); O=np.zeros((len(px),2,4),'f4')
    for i in range(n): O[od%n==i]=r[i]
    return O.reshape(h,w,2,4)
if __name__=='__main__':
    J=[]; 
    for f in sys.argv[2].split(','): 
        fn,_,nm=f.partition(':'); J+=[s for s in json.load(open(fn))['shots'] if not nm or s['name'] in nm.split('+')]
    with get_context('spawn').Pool(4) as po:
        for s in J:
            res=[run(s,u,po=po) for u in sys.argv[1].split(',')]
            for r in res:
                m=r.mean((0,1)); print('%-28s 空 %5.1f 貼著雲 %5.1f（低中層 %5.1f）材質 %5.1f（算完沒雲 %4.1f、空氣層 %4.1f） 合計 %5.1f'%(s['name'],m[0,0],m[0,1],m[1,2],m[0,2],m[1,3],m[1,0],m[0,1]+m[0,2]),flush=True)
            if len(res)>1: df=np.abs(res[0][...,0,3]-res[1][...,0,3])*255; print('    透光差 平均 %.2f 99%% %.1f 最大 %.0f'%(df.mean(),np.percentile(df,99),df.max()))
