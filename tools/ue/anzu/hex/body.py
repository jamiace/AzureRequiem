"""ANZU 六角格 一：把 44 塊互相插在一起的機身包成一張封閉的皮（翼片先拿掉），輸出 body.npz"""
from cells import *
from scipy import ndimage as nd, sparse as sp
from skimage.measure import marching_cubes
h=2.0; S,N=samples(3.0,5,30); lo=np.floor((S.min(0)-40)/h)*h; lo[0]=-np.round(-lo[0]/h)*h; dim=np.ceil((S.max(0)+40-lo)/h).astype(int)+1; dim[0]=int(round(-2*lo[0]/h))+1
g=np.zeros(dim,bool); g[tuple(np.round((S-lo)/h).astype(int).T)]=1; g|=g[::-1]
D=nd.distance_transform_edt(~g); R=5; sh=D<=R; l,n=nd.label(~sh); out=l==l[0,0,0]; sol=nd.distance_transform_edt(~out)>R      # 補洞、填實
op=nd.distance_transform_edt(nd.distance_transform_edt(sol)<=3.2)>0; core=nd.distance_transform_edt(sol)>3.2; body=nd.distance_transform_edt(~core)<=3.2; l,n=nd.label(body); b=np.bincount(l.ravel()); b[0]=0; body=l==b.argmax()      # 拿掉薄的翼片
f=nd.distance_transform_edt(body)-nd.distance_transform_edt(~body); f=nd.gaussian_filter(f.astype('f4'),1.6); f=(f+f[::-1])/2; V,F,_,_=marching_cubes(f,0.0,step_size=2); V=V*h+lo
print('體素',dim,'body',body.sum(),'solid',sol.sum())
E_=np.sort(np.vstack([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]]),1); u,c=np.unique(E_,axis=0,return_counts=True); print('V',len(V),'F',len(F),'chi',len(V)-len(u)+len(F),'邊界',(c!=2).sum())
# 切向整平三角形
A=sp.coo_matrix((np.ones(len(u)*2),(np.r_[u[:,0],u[:,1]],np.r_[u[:,1],u[:,0]])),(len(V),)*2).tocsr(); dg=np.asarray(A.sum(1)); V0=V.copy(); T=KD(V0)
def vn(V):
    e=V[F]; c=np.cross(e[:,1]-e[:,0],e[:,2]-e[:,0]); n=np.zeros_like(V); [np.add.at(n,F[:,k],c) for k in range(3)]; return n/np.maximum(np.linalg.norm(n,axis=1),1e-9)[:,None]
n0=vn(V0)
for k in range(40):
    n=vn(V); d=A@V/dg-V; d-=n*(d*n).sum(1)[:,None]; V=V+.5*d; i=T.query(V)[1]; V=V-n0[i]*((V-V0[i])*n0[i]).sum(1)[:,None]
e=V[F]; L=np.stack([np.linalg.norm(e[:,(k+1)%3]-e[:,(k+2)%3],axis=1) for k in range(3)],1); cs=np.stack([(L[:,(k+1)%3]**2+L[:,(k+2)%3]**2-L[:,k]**2)/(2*L[:,(k+1)%3]*L[:,(k+2)%3]) for k in range(3)],1); an=np.arccos(cs.clip(-1,1)); K=2*np.pi-np.bincount(F.ravel(),an.ravel(),len(V)); print('最小角',np.degrees(np.percentile(an.min(1),[0,1,10])),'總曲率/60度',K.sum()/(np.pi/3),'面積',np.linalg.norm(np.cross(e[:,1]-e[:,0],e[:,2]-e[:,0]),axis=1).sum()/2)
np.savez('body.npz',V=V,F=F)
