import numpy as np; from PIL import Image; Image.MAX_IMAGE_PIXELS=None
a=np.asarray(Image.open('/opt/azr/import/v6/T_AzrVolS.png')); a=a.reshape(8,2048,8,2048).swapaxes(1,2).reshape(64,2048,2048)   # z,y,x
m=a.reshape(8,8,256,8,256,8).astype(np.float32).mean((1,3,5))/255.
VX,H=42.53,4608.; L=2048*VX
def tri(v,u):   # u: xyz 0..1；水平繞回、高度夾住
    n=np.array(v.shape[2::-1]); p=u*n-.5; p[...,2]=p[...,2].clip(0,n[2]-1); i=np.floor(p).astype(int); f=p-i; r=0
    for k in range(8):
        o=np.array([k&1,k>>1&1,k>>2]); j=i+o; w=np.prod(np.where(o,f,1-f),-1); z=j[...,2].clip(0,n[2]-1); val=v[z,j[...,1]%n[1],j[...,0]%n[0]]; r=r+(val if val.ndim==w.ndim else val)*(w if val.ndim==w.ndim else w[...,None])
    return r
OUT=[float(l.split('=')[1].split(';')[0]) for l in open('/home/user/azr_int/ue/Shaders/AzrCloudVol.ush') if 'float AZRV_OUT' in l][0]
D=lambda u: tri(m,u)*640-OUT
def raw(u):
    g=[];s=0
    for i in range(3):
        e=np.zeros(3); e[i]=170/(H if i==2 else L); A=D(u-e);B=D(u+e); g.append(A-B); s=s+A+B
    return np.stack(g,-1),s/6
def fin(gn,s,Lv): n=1-np.clip(s/110,0,1)**2*(3-2*np.clip(s/110,0,1)); c=gn@Lv; f=np.clip(c,0,1); return .4+(f-.4)*n,n,c
nrm=lambda g: g/np.maximum(np.linalg.norm(g,axis=-1,keepdims=True),170)
rng=np.random.default_rng(0); u=rng.random((3000000,3)); s0=tri(a[::1].astype(np.float32) if 0 else m,u)*640-OUT; u=u[(abs(s0)<60)][:200000]; print(len(u),'點，雲面附近')
g,s=raw(u); g=nrm(g)
for N,Z in ((512,32),(512,64),(256,32)):
    q=np.stack(np.meshgrid((np.arange(Z)+.5)/Z,(np.arange(N)+.5)/N,(np.arange(N)+.5)/N,indexing='ij'),-1)[...,::-1].reshape(-1,3); T=np.empty((len(q),4),np.float32)
    for i in range(0,len(q),2000000): G,S=raw(q[i:i+2000000]); T[i:i+2000000,:3]=nrm(G); T[i:i+2000000,3]=np.clip(S/256+.5,0,1)
    T=np.round(T*127)/127; T=T.reshape(Z,N,N,4); r=tri(T,u); 
    for el in (60,5):
        Lv=np.array([np.cos(np.radians(el)),0,np.sin(np.radians(el))]); A=fin(g,s,Lv);B=fin(r[:,:3],(r[:,3]-.5)*256,Lv); print(N,Z,'%.0f MB'%(N*N*Z*4/1e6),el,[ '%.4f/%.3f'%(abs(x-y).mean(),np.percentile(abs(x-y),99)) for x,y in zip(A,B)])
