"""wv.py（由 cnt.py 改）：32 像素一組，每一步取組內最大＝ <著色器 repo> <標籤> <參數 JSON> [機位 low|fly7k|…] [W]：照 Unreal 走步跑著色器原文，數每像素 找雲(CD)／材質(Media) 的呼叫與 2D／3D 讀圖次數，分主步與往太陽"""
import sys,os,json,copy,re,tempfile,numpy as np
RT='/home/user/r44'; sys.path[:0]=[RT+'/tools/ue/sky_lab','/home/user/slang']
import kit_render as KR
def build(ush):
    d=tempfile.mkdtemp()
    for f in ("AzrSkyKit.ush","AzrCloud.ush","AzrValleyFog.ush"):
        p=ush if f=="AzrSkyKit.ush" else os.path.join(os.path.dirname(ush),f)
        s=open(p,encoding='utf-8').read().replace("/Project/AzrWeather/",""); open(d+'/'+f,'w',encoding='utf-8').write(s.replace("Texture2D ","FT2 ").replace("Texture3D ","FT3 ") if "Kit" in f or "Fog" in f else s)
    u=open(d+'/AzrSkyKit.ush',encoding='utf-8').read()
    names=[n.strip() for l in re.search(r"struct AzrKit\s*\{(.*?)\};",re.sub(r"//.*","",u),re.S)[1].split(";") if "2D" not in l and "FT2" not in l for n in l.replace("float","").split(",") if n.strip()]
    s=open(RT+'/tools/ue/sky_lab/kit_render.slang',encoding='utf-8').read()
    has=lambda n:n in names
    s=s.replace('#include "AzrFarPano.ush"','#include "AzrSkyKit.ush"')
    a=s.index('	if (side == 3.0)'); b=s.index('	for (int it = 0;'); s=s[:a]+s[b:]
    for n in ('Front','Rain','Fog','Under','Haze','City'):
        if not has(n): s=re.sub(r'\n	if \(K\.%s > 0\.0\) \{[^\n]*'%n,'',s)
    if 'AzrKit_FarReset' not in u: s=s.replace('AzrKit_FarReset(E[121] > 0.0);','')
    if 'HiTex' not in u: s=s.replace('K.HiTex.d = 2;','')
    if 'GndTex' not in u: s=s.replace('K.GndTex.d = 3;','')
    s=s.replace('struct FT2\n','static int Ph; static float C0[16];\nstruct FT2\n',1)
    s=s.replace('float2 u, float l) { if (d == 3)','float2 u, float l) { C0[Ph * 4 + 1] += 1.0; if (d == 3)',1).replace('float3 u, float l) { l = clamp','float3 u, float l) { C0[Ph * 4 + 2] += 1.0; l = clamp',1)
    s=s.replace('	AzrKit K; K = (AzrKit)0;','	for (int ci = 0; ci < 16; ci++) C0[ci] = 0.0; Ph = 0;\n	AzrKit K; K = (AzrKit)0;',1)
    s=s.replace('cd = AzrKit_CD(K, rel, cam, w, Map, Map2, S);','cd = cntCD(0, K, rel, cam, w, Map, Map2, S);',1)
    s=s.replace('		AzrCloudUEOut O = AzrKit_Media(','		Ph = 1; C0[4] += 1.0; AzrCloudUEOut O = AzrKit_Media(',1).replace('float3 c2 = AzrKit_CD(','Ph = 2; C0[8] += 1.0; float3 c2 = AzrKit_CD(',1).replace('if (c2.x > 1.5e-5) od +=','if (c2.x > 1.5e-5) { Ph = 3; C0[12] += 1.0; } if (c2.x > 1.5e-5) od +=',1)
    s=s.replace('SamplerState S;\n','SamplerState S;\nfloat3 cntCD(int p, AzrKit K, float3 r, float3 c, float2 w, FT2 M, FT2 M2, SamplerState S) { Ph = 0; C0[0] += 1.0; return AzrKit_CD(K, r, c, w, M, M2, S); }\n',1)
    s=s.replace('RWStructuredBuffer<float4> Out;','RWStructuredBuffer<float4> Out; RWStructuredBuffer<uint> Tr;')
    s=s.replace('for (int it = 0; it < (E[121] > 0.0 ? 60000 : 1600)','float pc[4]; pc[0]=pc[1]=pc[2]=pc[3]=0.0; for (int it = 0; it < 2048',1)
    s=s.replace('		float z = cam.z * 0.01 + d.z * t, sea =','		if (it > 0) TRW(id.x, it - 1, pc);\n		float z = cam.z * 0.01 + d.z * t, sea =',1)
    a=s.index('	Out[id.x * 2]',s.index('		t += dt;\n')); s=s[:a]+'	TRW(id.x, 2047, pc);\n'+s[a:]
    s=s.replace('float3 cntCD(','void TRW(uint px, int it, inout float pc[4]) { uint v = 0; for (int q = 0; q < 4; q++) { float c = C0[q * 4 + 1] + C0[q * 4 + 2]; uint n = uint(min(c - pc[q], q == 0 ? 63.0 : q == 1 ? 63.0 : 1023.0)); pc[q] = c; v |= n << (q == 0 ? 0 : q == 1 ? 6 : q == 2 ? 12 : 22); } Tr[px * 2048 + it] = v; }\nfloat3 cntCD(',1)
    a=s.index('	Out[id.x * 2]',s.index('		t += dt;\n')); s=s[:a]+'	C0[3] = TT[0]; for (int q4 = 0; q4 < 4; q4++) Out[id.x * 4 + q4] = float4(C0[q4 * 4], C0[q4 * 4 + 1], C0[q4 * 4 + 2], C0[q4 * 4 + 3]);\n}\n'
    s=s.replace("//KITSET","".join(f"K.{n} = E[{140+i}];" for i,n in enumerate(names))); open(d+'/r.slang','w',encoding='utf-8').write(s); return d,names
def work(a):
    d,E,sun,px=a; import slangpy as sp; U=sp.BufferUsage; dev=sp.create_device(type=sp.DeviceType.cpu); b=lambda v,k=1:dev.create_buffer(element_count=v.size//k,struct_size=4*k,usage=U.shader_resource,data=np.ascontiguousarray(v))
    s=dev.create_slang_session(sp.SlangCompilerOptions({"include_paths":[d],"defines":{"EXTK":"1.0"}})); m=s.load_module(d+"/r.slang"); k=dev.create_compute_kernel(s.link_program([m],[m.entry_point("render")])); n=len(px)
    o=dev.create_buffer(element_count=4*n,struct_size=16,usage=U.unordered_access|U.copy_source); t={t:b(np.load(f"{KR.CACHE}/{x}.npy")) for t,x in dict(TexM="m",TexB="b",TexH="h",TexS="s",TexD="d").items()}
    tr=dev.create_buffer(element_count=2048*n,struct_size=4,usage=U.unordered_access|U.copy_source,data=np.zeros(2048*n,'u4')); 
    k.dispatch([n,1,1],vars=dict(E=b(E),Sun=b(sun),Px=b(px,2),Far=b(np.full(n,1e9,'f4')),Out=o,Tr=tr,TexG=b(KR._gnd()),**t)); 
    T=tr.to_numpy().view('u4').reshape(n//32,32,2048); P=np.stack([T&63,T>>6&63,T>>12&1023,T>>22],-1).astype('u2'); return o.to_numpy().view('f4').reshape(n,4,4),P.max(1).sum(1),P.sum((1,2))/32.,(P[...,1]>0).any(1).sum(1),(P[...,1]>0).sum((1,2))/32.
def count(shot,ush,W=96):
    """回傳 h,w,4 相,(呼叫,2D,3D,透光)"""
    H=W*9//16; shot=copy.deepcopy(shot); shot['h']=H; shot['pano']={}; d,names=build(ush); got={}
    K0=dict(KR.KIT); p=shot['params']
    def pano(march,E,px,far,pn,yaw):
        E=E.copy(); E[140:]=0; E[140:140+len(names)]=[p.get('CloudRealKit'+n,K0.get(n,0.)) for n in names]; E[129]=.005; got.update(E=E.astype('f4'),px=px); raise StopIteration
    KR._pano=pano
    try: KR.render(shot,W)
    except StopIteration: pass
    # 2560x1440 上隨機取 N 組 8x4 的像素
    N=int(os.environ.get('N','160')); g=np.random.default_rng(7); sh=shot; WW,HH=2560,1440; f=HH/2/np.tan(np.radians(sh['vfov']/2)); tx=g.integers(0,WW//8,N)*8; ty=g.integers(0,HH//4,N)*4; yy,xx=np.mgrid[0:4,0:8]
    x=(tx[:,None]+xx.ravel()).ravel()+.5; y=(ty[:,None]+yy.ravel()).ravel()+.5; P=np.radians(sh['pitch']); cx,cy=(x-WW/2)/f,(HH/2-y)/f; fw,up=np.cos(P)-cy*np.sin(P),np.sin(P)+cy*np.cos(P); px=np.stack([np.radians(sh['yaw'])+np.arctan2(cx,fw),np.arctan2(up,np.hypot(cx,fw))],-1).astype('f4')
    sun=np.ones(48,'f4')
    with KR.get_context('spawn').Pool(4) as po: r=po.map(work,[(d,got['E'],sun,px[i*N//4*32:(i+1)*N//4*32]) for i in range(4)],chunksize=1)
    return [np.concatenate([q[i] for q in r]) for i in range(5)]
def noon(cam='low',ex={}):
    s=copy.deepcopy(json.load(open('/home/user/fl/day.json'))['shots'][0]); s.update(time=12.,vfov=50 if 'vfov' not in s else s['vfov'],ue_shadow=[3,20]); s['params'].update(ex)
    N,E,ft,yaw,pit={'low':(-98425,32808,400,335,17),'level':(-98425,32808,3500,335,0),'high':(-98425,32808,10000,335,-8)}[cam]; s.update(pos_ft=[N,E,ft],yaw=yaw,pitch=pit)
    import kit_cost as C; K={n:s['params'].get('CloudRealKit'+n,KR.KIT.get(n,0.)) for n in KR.KIT}; hi=ft>5000; lo=20; top=13600 if K['CAmt']>0 else 5000; m=[4128,128,4] if hi else json.loads(os.environ.get('M','[1890,85,4]'))
    s['ue_march']=[*m,lo,top,0,96]; return s
def show(tag,R):
    O,mx,av,mm,ma=R; m,a=mx.mean(0),av.mean(0); print('%-20s 一組 找雲 %.0f 材質 %.0f 日找雲 %.0f 日材質 %.0f 合計 %.0f | 單像素合計 %.0f（組/單 %.2f） 材質步 組 %.0f 單 %.0f'%(tag,*m,m.sum(),a.sum(),m.sum()/a.sum(),mm.mean(),ma.mean()),flush=True)
if __name__=='__main__':
    O=count(noon(sys.argv[4] if len(sys.argv)>4 else 'low',json.loads(sys.argv[3])),f'/home/user/{sys.argv[1]}/ue/Shaders/AzrSkyKit.ush',int(sys.argv[5]) if len(sys.argv)>5 else 96); show(sys.argv[2],O)
