# -*- coding: utf-8 -*-
"""從認可的機位看，立體雲在哪裡（只看雲、不打光），和認可圖比重疊多少。用法：python3 pos_r18.py <資料夾> <1 白天05|2 日落08|3 日落09> [輸出圖]
日落09 滿天是雲，認可圖那邊分不出哪裡是雲，數字沒有意義，只能看圖。"""
import sys,numpy as np;from PIL import Image;from scipy.ndimage import map_coordinates as mc,gaussian_filter as gf
D="/mnt/project-files/Azure_Requiem/ue_基準圖_導演認可/"; C=[("基準_平常白天05_1612_0400ft_r18.png",10000,-30000,335,17),("基準_日落08_1758_0400ft_r18.png",3289,-12268,281,14),("基準_日落09_1750_0400ft_r18.png",3289,-12268,281,14)]
W,H=320,180
def view(n,k):
    f,e,no,yw,pt=C[k-1]; S=np.fromfile(f'{n}/S.u8','u1').reshape(64,2048,2048); Dd=np.fromfile(f'{n}/D.u8','u1').reshape(32,1024,1024)
    y,x=np.mgrid[0:H,0:W]+.5; a,p=np.radians(yw),np.radians(pt); fw=np.array([np.sin(a)*np.cos(p),np.cos(a)*np.cos(p),np.sin(p)]); r=np.array([np.cos(a),-np.sin(a),0]); u=np.cross(r,fw); tx=np.tan(np.radians(79.3/2))
    d=fw+r*tx*(x/W*2-1)[...,None]+u*tx*H/W*(1-y/H*2)[...,None]; d/=np.linalg.norm(d,axis=-1,keepdims=True); od=np.zeros((H,W)); ok=d[...,2]>.012
    zs=np.arange(720,5300,45.)
    for z in zs:
        t=(z-122)/np.maximum(d[...,2],.012); m=ok&(t<60000); X=e+d[...,0]*t-30000; Y=no+d[...,1]*t-14000; U=(X*-.907044+Y*.421036)/87100+.5; V=(X*.421036+Y*.907044)/87100+.8; i=(U*2048).astype(int)%2048; j=(V*2048).astype(int)%2048
        s=S[min(int((z-700)/72),63),j,i].astype(float)*640/255.-384; q=Dd[min(int((z-700)/144),31),j//2,i//2]/255.; q=.05+.95*np.maximum(q,.95*np.clip((q-.18)/.24,0,1)); od+=np.where(m,np.clip(s/20+.3,0,1)*q*.08*45/np.maximum(d[...,2],.012),0)
    return 1-np.exp(-od)
def ref(k):
    a=np.asarray(Image.open(D+C[k-1][0]).convert('RGB').resize((W,H))).astype(float)
    if k==1: return np.clip(a[...,0]/(a[...,2]+1)*1.6-.55,0,1)
    b=gf(a,(3,60,0)); return np.clip(np.abs(a-np.median(a,1,keepdims=True)).sum(-1)/120,0,1)
if __name__=='__main__':
    n,k=sys.argv[1],int(sys.argv[2]); v,r=view(n,k),ref(k); h=int(H*.70); A,B=gf(v,4)[:h],gf(r,4)[:h]; print(n,'重疊 %.2f'%np.corrcoef(A.ravel(),B.ravel())[0,1],'雲量 新 %.2f 認可 %.2f'%((v[:h]>.5).mean(),(r[:h]>.5).mean()),'上半張 %.2f %.2f'%((v[:H//2]>.5).mean(),(r[:H//2]>.5).mean()))
    if len(sys.argv)>3: Image.fromarray((np.hstack([r,v])*255).astype('u1')).resize((1280,360)).save(sys.argv[3])
