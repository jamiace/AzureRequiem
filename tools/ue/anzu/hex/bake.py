"""ANZU 六角格 五：做成著色器查的表 T_AnzuHex.png 和 AzrAnzuHexTable.ush，並照著色器的算法核對一次"""
import sys,time; from cells import *
from view import hexx
from PIL import Image
LO=np.array([-512.,-72,-192]); W=1024; tex=[]; meta=[]; off=0
def put(a):      # uint32 → 接在後面，傳回起點
    global off; o=off; tex.append(a.astype('<u4')); off+=len(a); return o
for a,h in ((13,6.0),(5,2.5),(32,12.0)):
    t=time.time(); C=np.load('all%g.npz'%a)['C']; B=4*h; bd=np.ceil(np.array([1024,128,384])/B).astype(int); per={13:1500,5:260,32:6000}[a]; S,_=samples(a,5,per)
    d,l=KD(C).query(S,k=8,workers=3); c1=C[l[:,0]]; D=C[l[:,1:]]-c1[:,None]; e=(d[:,1:]**2-d[:,:1]**2)/(D**2).sum(2); use=np.c_[np.ones(len(S),bool),e<.34]
    v=np.floor((S-LO)/h).astype(int); vd=bd*4; key=v@np.array([1,vd[0],vd[0]*vd[1]]); K=np.repeat(key,8)[use.ravel()]; I=l.ravel()[use.ravel()]; u=np.unique(K.astype('i8')*65536+I); 
    # 外面多包一層：碰到邊、簡化網格差一點點時也查得到
    occ=np.unique(key); vo=np.stack([occ%vd[0],occ//vd[0]%vd[1],occ//(vd[0]*vd[1])],1); nb=np.unique((vo[:,None]+np.array([(x,y,z) for x in(-1,0,1) for y in(-1,0,1) for z in(-1,0,1)])).reshape(-1,3),axis=0); nb=nb[((nb>=0)&(nb<vd)).all(1)]; nk=nb@np.array([1,vd[0],vd[0]*vd[1]]); m=~np.isin(nk,occ); nb,nk=nb[m],nk[m]
    co=np.array([(x,y,z) for x in(.15,.85) for y in(.15,.85) for z in(.15,.85)]); P=((nb[:,None]+co)*h+LO).reshape(-1,3); q=KD(C).query(P,k=1,workers=4)[1]; u=np.unique(np.r_[u,(np.repeat(np.repeat(nk,8),1).astype('i8')*65536+q.ravel())]); K=u>>16; I=u&65535; assert len(C)<16384
    ks,st,ct=np.unique(K,return_index=True,return_counts=True); lists={}; items=[]; ent=np.zeros(len(ks),'u4'); pos=0
    for x,(s,c) in enumerate(zip(st,ct)):
        g=I[s:s+c]; 
        if c>15: g=g[:15]
        b=g.tobytes(); 
        if b not in lists: lists[b]=pos; p=list(g)+[0]*(len(g)&1); items+=[p[i]|p[i+1]<<14 for i in range(0,len(p),2)]; pos+=len(p)//2
        ent[x]=lists[b]<<4|len(g)
    vx=np.stack([ks%vd[0],ks//vd[0]%vd[1],ks//(vd[0]*vd[1])],1); bk=(vx//4)@np.array([1,bd[0],bd[0]*bd[1]]); ub,ix=np.unique(bk,return_inverse=True); br=np.zeros(bd.prod(),'u4'); br[ub]=np.arange(len(ub))+1; vox=np.zeros(len(ub)*64,'u4'); vox[ix*64+(vx%4)@np.array([1,4,16])]=ent
    q=np.round((C-LO)*64).astype('u4'); ce=np.stack([q[:,0]|q[:,1]<<16,q[:,2]],1).ravel()
    o=[put(br),put(vox),put(np.array(items,'u8')),put(ce)]; meta.append((a,h,bd.tolist(),o,len(C))); print(a,'h',h,'格',len(C),'盒',len(ub),'清單',len(items),'平均',ct.mean().round(1),'最多',ct.max(),'KB',(off-o[0])*4//1024,'%.0f 秒'%(time.time()-t),flush=True)
A=np.concatenate(tex); H=-(-len(A)//W); A=np.r_[A,np.zeros(W*H-len(A),'u4')]; assert A.max()<2**31; im=(A|np.uint32(2**31)).astype('<u4').view('u1').reshape(H,W,4); Image.fromarray(im,'RGBA').save('T_AnzuHex.png'); print(W,H,'%.2f MB'%(W*H*4/2**20)); print(meta)
f=lambda x:', '.join('%d'%v for v in x)
open('AzrAnzuHexTable.ush','w').write('// 由 tools/ue/anzu/hex/bake.py 產生，不要手改；要和 T_AnzuHex.png 同一次產生\n#pragma once\n#define AZR_HEX_LO float3(%s)\n'%f(LO)+''.join('#define AZR_HEX_%d float4(%.1f, %s), float4(%s)\n'%(m[0],m[1],f(m[2]),f(m[3])) for m in meta))
# 照著色器的算法查一次，跟直接算的比
def look(P,mt):
    a,h,bd,o,n=mt; bd=np.array(bd); v=np.floor((P-LO)/h).astype(int); b=A[o[0]+(v//4)@np.array([1,bd[0],bd[0]*bd[1]])].astype(int); e=np.where(b>0,A[o[1]+(np.maximum(b,1)-1)*64+(v%4)@np.array([1,4,16])],0).astype(int); c=e&15; s=e>>4; ps=np.full((len(P),15,3),1e4); ids=np.full((len(P),15),-1)
    for k in range(15):
        m=k<c; w=A[o[2]+s[m]+k//2].astype(int); i=(w>>(14*(k&1)))&16383; ids[m,k]=i; x,y=A[o[3]+2*i].astype(int),A[o[3]+2*i+1].astype(int); ps[m,k]=np.stack([x&65535,x>>16,y],1)/64+LO
    d=((ps-P[:,None])**2).sum(2); j=d.argmin(1); r=np.arange(len(P)); D=((ps-ps[r,j][:,None])**2).sum(2); D[r,j]=np.inf; D[ids<0]=np.inf; ee=np.where(np.isinf(D),1,(d-d[r,j][:,None])/D); return 1-np.minimum(ee.min(1),1),ids[r,j],c
for mt in meta:
    a=mt[0]; C=np.load('all%g.npz'%a)['C']; P,_=samples(a,77,{13:60,5:12,32:300}[a]); x,i,c=look(P,mt); y,j=hexx(P,C); print(a,'查不到',(c==0).sum(),'格子不同',(i!=j).mean().round(5),'邊線附近差 >.03',(abs(x-y)[(y>.7)]>.03).mean().round(5))
