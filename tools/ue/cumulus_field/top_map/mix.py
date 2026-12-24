"""大群與低谷：python mix.py <輸出.npy> .75 1.2 .22（讀 make.py 的 A.npy，放在 AZR_TOP_DIR）"""
import os,sys,numpy as np; from scipy import ndimage as nd
def z8(x): return nd.zoom(x,8,order=1,mode='grid-wrap',grid_mode=True).astype(np.float32)
def make(lo,hi,add,seed=3):
    b=np.load(os.path.join(os.environ.get('AZR_TOP_DIR','.'),'A.npy')).astype(np.float32); n=512; r=np.random.default_rng(seed); k=np.fft.fftfreq(n)*n; kx,ky=np.meshgrid(k,k); K=np.hypot(kx*1.5,ky)   # 順走向拉長
    f=np.fft.ifft2(np.fft.fft2(r.normal(size=(n,n)))*np.where((K>2.5)&(K<14),np.maximum(K,1)**-1.3,0)).real
    lb=nd.gaussian_filter(b[::8,::8],10,mode='wrap'); f=f/f.std()+.8*(lb-lb.mean())/lb.std(); q=(np.argsort(np.argsort(f.ravel())).reshape(n,n)/n**2).astype(np.float32); t=np.clip((q-.2)/.75,0,1); m=z8(nd.gaussian_filter(t*t*(3-2*t),3,mode='wrap'))
    H=b*(lo+(hi-lo)*m)+add*m**3*np.clip(b*2,0,1); return np.clip(H/np.quantile(H[::4,::4],.9997),0,1).astype(np.float32)
if __name__=='__main__': H=make(*map(float,sys.argv[2:5])); np.save(sys.argv[1],H); print(np.quantile(H[::8,::8],[.05,.25,.5,.75,.95,.99]).round(3))
