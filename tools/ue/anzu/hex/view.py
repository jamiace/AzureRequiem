"""離線看格子（不開 Unreal）：python3 -I 不能用，要在這個資料夾裡跑 view.py all13.npz 13 出圖"""
import sys; from cells import *
from PIL import Image
def hexx(P,C,T=None,K=10):
    T=T or KD(C); d,l=T.query(P,k=K,workers=4); c1=C[l[:,0]]; q=C[l[:,1:]]; D=q-c1[:,None]; L=np.linalg.norm(D,axis=2); e=(d[:,1:]**2-d[:,:1]**2)/(L*L); return 1-np.minimum(e.min(1),1),l[:,0]
def old(P,N,a):
    n=abs(N); y=n[:,1]*1.6>np.maximum(n[:,0],n[:,2]); z=~y&(n[:,2]>n[:,0]); p=np.where(y[:,None],P[:,[0,2]],np.where(z[:,None],P[:,[0,1]],P[:,[2,1]]))/a
    r=np.array([1,3**.5]); h=r/2; A=p-r*np.floor(p/r)-h; B=(p-h)-r*np.floor((p-h)/r)-h; q=np.where(((A*A).sum(1)<(B*B).sum(1))[:,None],A,B); e=abs(q); i=np.floor((p-q)*[2,1.1547]+.5); return np.clip(np.maximum(e@np.array([.5,.8660254]),e[:,0])*2,0,1),(i@np.array([7919,104729])).astype(int)
def render(S,N,x,ids,eye,at,fov,W,H,out):
    f=at-eye; f/=np.linalg.norm(f); r=np.cross(f,[0,1,0]); r/=np.linalg.norm(r); u=np.cross(r,f); d=S-eye; z=d@f; ok=(z>1)&((N*d).sum(1)<0); k=W/2/np.tan(np.radians(fov/2)); X=(d@r/z*k+W/2)[ok]; Y=(H/2-d@u/z*k)[ok]; z=z[ok]; j=(X>=0)&(X<W)&(Y>=0)&(Y<H); X=X[j].astype(int);Y=Y[j].astype(int);z=z[j]; o=np.argsort(-z); im=np.full((H,W,3),40,np.uint8); sh=(.45+.5*np.clip(N@np.array([.3,.8,-.5]),0,1)); col=np.where(x[:,None]>.88,np.array([120,220,255.]),np.array([110,125,150.])*(.8+.4*((ids*2654435761%997)/997))[:,None])*sh[:,None]; c=col[ok][j][o]; im[Y[o],X[o]]=c.clip(0,255); Image.fromarray(im).save(out)
if __name__=='__main__':
    C=np.load(sys.argv[1])['C']; a=float(sys.argv[2]); S,N=samples(a,2,1200); xn,i=hexx(S,C)
    V=[([-420,90,-330],[-300,0,0],38),([0,60,-420],[0,0,-100],45),([-200,-330,-150],[-150,0,20],60),([150,140,330],[0,10,60],50),([-700,20,200],[-430,-5,90],35),([-250,40,420],[-200,0,120],40)]
    W=Image.new('RGB',(1800,1560))
    for k,(e,t,fv) in enumerate(V): render(S,N,xn,i,np.array(e,float),np.array(t,float),fv,900,520,'/tmp/h_v%d.png'%k); W.paste(Image.open('/tmp/h_v%d.png'%k),((k%2)*900,k//2*520))
    W.save('/tmp/h2.png')
