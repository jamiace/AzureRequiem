"""認可的日落雲（AzrSkyKit18.ush）：在處理器上直接跑原文，比「引擎那樣密密走」和「快速走法」（AzrCloudKit.usf 的同一套）各讀幾次圖、畫面差多少。
用法：python3 kit_fast.py 160x90 .003,.008,.1,20 [更多組…]（雲裡一步、雲外一步＝距離的幾倍、擋掉多少才打光、最短一步 m）。KIT_SKIP=0＝空地照讀（azr.CloudKit.Skip 0），拿來比。要 slangpy。"""
import sys,os,re,json,time,tempfile,numpy as np; from PIL import Image
HERE=os.path.dirname(os.path.abspath(__file__)); UE=HERE+'/../../../ue/Shaders'; H=os.environ.get('KIT_CACHE','/tmp/kit_fast')      # 圖的暫存；第一次要 make_sky_kit.py（/tmp/kit）和 make_real_cloud_textures.py（/tmp/realtex）的輸出
def tex():
    os.makedirs(H,exist_ok=True)
    if os.path.exists(H+'/m.npy'): return
    a=np.load('/tmp/kit/kit.npy').astype('f4'); o=[]
    while True:
        o.append(np.round(np.clip(a,0,1)*65535).astype('u2').reshape(-1,4))
        if a.shape[0]==1: break
        a=a.reshape(a.shape[0]//2,2,-1,2,4).mean((1,3))
    np.save(H+'/m.npy',np.ascontiguousarray(np.concatenate(o)).view('u4').ravel())
    for n,f,t in (('s','T_AzrRealShape',128),('d','T_AzrRealDetail',64)):
        a=np.asarray(Image.open(f'/tmp/realtex/{f}_Atlas.png').convert('RGBA'),'f4'); c=a.shape[1]//t; V=np.stack([a[z//c*t:z//c*t+t,z%c*t:z%c*t+t] for z in range(t)]); o=[]
        while True:
            o.append(np.round(V).astype('u1').reshape(-1,4))
            if V.shape[0]==1: break
            k=V.shape[0]//2; V=V.reshape(k,2,k,2,k,2,4).mean((1,3,5))
        np.save(f'{H}/{n}.npy',np.ascontiguousarray(np.concatenate(o)).view('u4').ravel())
def work(a):
    E,px=a; import slangpy as sp; global G
    if 'G' not in globals():
        dev=sp.create_device(type=sp.DeviceType.cpu); b=lambda x:dev.create_buffer(data=x,usage=sp.BufferUsage.shader_resource,struct_size=x.dtype.itemsize)
        k=dev.create_compute_kernel(dev.create_slang_session(compiler_options=sp.SlangCompilerOptions(dict(include_paths=[W],floating_point_mode=sp.SlangFloatingPointMode.fast))).load_program(W+'/fk.slang',['go'])); G=(dev,b,k,{'Tex'+n.upper():b(np.load(f'{H}/{n}.npy',mmap_mode=None)) for n in 'msd'})
    dev,b,k,T=G; n=len(px); o=dev.create_buffer(size=n*48,usage=sp.BufferUsage.unordered_access|sp.BufferUsage.shader_resource,struct_size=16)
    p=dev.create_buffer(data=px,usage=sp.BufferUsage.shader_resource,struct_size=8)
    k.dispatch([n,1,1],vars=dict(E=b(E),Px=p,Out=o,**T)); return o.to_numpy().view('f4').reshape(n,3,4)
def init(w): global W; W=w
def prep(ush):
    d=tempfile.mkdtemp(); fix=lambda s:s.replace('/Project/AzrWeather/','').replace('Texture2D ','FT2 ').replace('Texture3D ','FT3 ')
    u=open(ush,encoding='utf-8').read(); open(d+'/K.ush','w').write(fix(u).replace('#pragma once','#pragma once\n#define AZRKIT_TIGHT %d'%int(os.environ.get('KIT_SKIP','1')))); open(d+'/AzrCloud.ush','w').write(open(UE+'/AzrCloud.ush',encoding='utf-8').read().replace('/Project/AzrWeather/','').replace('Texture2D ','FT2 ').replace('Texture3D ','FT3 '))
    open(d+'/F.ush','w').write(open(HERE+'/kit_fast.ush').read()); nm=[n.strip() for l in re.search(r'struct AzrKit\s*\{(.*?)\};',re.sub(r'//.*','',u),re.S)[1].split(';') for n in l.replace('float','').split(',') if n.strip()]
    open(d+'/fk.slang','w').write(open(HERE+'/kit_fast.slang').read().replace('//KITSET',''.join(f'K.{n} = E[{60+i}];' for i,n in enumerate(nm)))); return d,nm
def go(po,nm,shot,cfg,w,h,frame=0,el=2.8,az=268.6,sg=(2567,734,85),sk=None):
    b=json.load(open('/mnt/project-files/Azure_Requiem/ue_基準圖_導演認可/基準參數_r18.json')); s=next(x for x in b['shots'] if x['name']==shot['ref'])
    D=dict(ACov=.62,ABaseM=1500,AThickM=650,AKm=64,ADir=20,ARag=1,BCov=.25,BBaseM=3800,BThickM=260,BKm=60,BDir=50,Dens=.03,Shade=1,Lit=.9,Warm=1,UKm=64,UThickM=1600)
    E=np.zeros(110,'f4'); pos=shot.get('pos',s['pos_ft']); E[:3]=[pos[1]*.3048,pos[0]*.3048,pos[2]*.3048]; a,e=np.radians(az),np.radians(el); E[3:6]=[np.cos(e)*np.cos(a),np.cos(e)*np.sin(a),np.sin(e)]
    for i in range(7): f=2.2-.25*i; E[8+i*3:11+i*3]=[2130*(.97-.08*i),2130*.96,2130*(1.43+.12*i)]
    E[29:32]=sg; E[40]=5.588238*frame; E[41]=0 if cfg is None else 1; E[42]=1.
    if cfg: E[43:43+len(cfg)]=cfg
    for i,n in enumerate(nm): E[60+i]=s['params'].get('CloudRealKit'+n,D.get(n,0))
    fl=h/2/np.tan(np.radians(25)); y,x=np.mgrid[0:h,0:w]+.5; P=np.radians(shot.get('pitch',s['pitch'])); cx,cy=(x-w/2)/fl,(h/2-y)/fl; fw,up=np.cos(P)-cy*np.sin(P),np.sin(P)+cy*np.cos(P)
    A=np.radians(shot.get('yaw',s['yaw']))+np.arctan2(cx,fw); L=np.arctan2(up,np.hypot(cx,fw)); px=np.stack([A,L],-1).reshape(-1,2).astype('f4'); od=np.arange(len(px))%4
    r=po.map(work,[(E,np.ascontiguousarray(px[od==i])) for i in range(4)],chunksize=1); O=np.zeros((len(px),3,4),'f4')
    for i in range(4): O[od==i]=r[i]
    return O.reshape(h,w,3,4),L.reshape(h,w)

if __name__=='__main__':
    import multiprocessing as mp
    tex(); W,nm=prep(UE+'/AzrSkyKit18.ush'); w,h=[int(v) for v in sys.argv[1].split('x')]
    with mp.get_context('spawn').Pool(4,init,(W,)) as po:
        for n,s in (('400 呎',dict(ref='f09')),('3,000 呎',dict(ref='f09',pos=(0,0,3000))),('6,000 呎',dict(ref='f09',pos=(0,0,6000))),('12,000 呎',dict(ref='f09',pos=(0,0,12000),pitch=-6)),('30,000 呎',dict(ref='f09',pos=(0,0,30000),pitch=-20))):
            R=None
            for c in [None]+[tuple(float(v) for v in a.split(',')) for a in sys.argv[2:] or ['.003,.008,.1,20']]:
                O,L=go(po,nm,s,c,w,h); m=O.reshape(-1,3,4).mean(0); q=np.clip(((O[...,0,:3]+O[...,0,3:]*np.array([1500,1300,2600.]))/9000)**(1/2.2)*255,0,255); R=R or (q,)
                print(n,c or '密密走','讀圖 %.0f（雲形 %.0f、雜訊 %.0f、往太陽 %.0f）'%(m[2].sum(),m[2][0],m[2][1],m[2][2:].sum()),'畫面差 %.2f／255'%np.abs(q-R[0]).mean(),flush=True)
