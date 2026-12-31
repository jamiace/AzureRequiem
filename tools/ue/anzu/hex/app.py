"""ANZU 六角格 四：補上翼片、鴨翼、翼尖小翼的格子，輸出 all<大小>.npz。用法：app.py 13"""
import sys; from cells import *
from scipy import ndimage as nd
a=float(sys.argv[1]); z=np.load('lat%g.npz'%a); C0=z['C']; ac=float(z['a']); b=np.load('body.npz'); BV,BF=b['V'],b['F']; e=BV[BF]; c=np.cross(e[:,1]-e[:,0],e[:,2]-e[:,0]); BN=np.zeros_like(BV); [np.add.at(BN,BF[:,k],c) for k in range(3)]; BN/=np.linalg.norm(BN,axis=1)[:,None]
if (BN*(BV-BV.mean(0))*[0,1,0]).sum()<0: BN=-BN
S,N=samples(3.0,7,60); TB=KD(BV); d,i=TB.query(S); o=((S-BV[i])*BN[i]).sum(1); far=(d>4.5)&(o>2)      # 主體外面的東西
P,PN=S[far],N[far]; h=3.0; q=np.floor((P-P.min(0))/h).astype(int); g=np.zeros(q.max(0)+3,bool); g[tuple((q+1).T)]=1; l,k=nd.label(g,np.ones((3,3,3))); lab=l[tuple((q+1).T)]; new=[]; info=[]
for m in range(1,k+1):
    s=lab==m; X=P[s]
    if s.sum()*h*h*.866/60<a*a*.25: continue
    mu=X.mean(0); 
    # 板子的面：法線的主方向
    w_,v=np.linalg.eigh(PN[s].T@PN[s]); nn=v[:,2]; flat=w_[2]/w_.sum(); t=(X-mu)@nn; th=np.ptp(np.percentile(t,[3,97]))
    if flat>.6:
        r0=np.array([1.,0,0]) if abs(nn[0])<.7 else np.array([0,0,1.]); u=r0-nn*r0.dot(nn); u/=np.linalg.norm(u); vv=np.cross(nn,u); uv=np.c_[(X-mu)@u,(X-mu)@vv]; layers=[0.] if th<.62*a else [np.percentile(t,8),np.percentile(t,92)]; R=int(np.abs(uv).max()/a)+2; ij=np.array([(x+y/2,y*3**.5/2) for x in range(-2*R,2*R+1) for y in range(-2*R,2*R+1)])*ac
        for L in layers:
            sel=abs(t-L)<max(.35*a,3) if len(layers)>1 else np.ones(len(t),bool); best=None
            for ox in np.linspace(0,1,5)[:-1]:
                G=ij+[ox*ac,0]; dd,jj=KD(G).query(uv[sel]); cnt=np.bincount(jj,minlength=len(G)); sc=(cnt[cnt>0]**2).sum(); 
                if best is None or sc>best[0]: best=(sc,G,cnt)
            _,G,cnt=best; full=a*a*.866*60/(9*.866)*(1 if len(layers)>1 else 2); ok=cnt>.18*full; tm=np.array([np.median(t[sel][np.linalg.norm(uv[sel]-g_,axis=1)<.6*a]) for g_ in G[ok]]) if ok.any() else []
            for g_,t_ in zip(G[ok],tm): new.append((mu+u*g_[0]+vv*g_[1]+nn*(t_ if t_==t_ else L),m))
    else:      # 塊狀的小東西：直接在表面上鋪
        X0=X; pick=[X0[np.argmax(o[far][s])]]; dm=np.linalg.norm(X0-pick[0],axis=1)
        while dm.max()>.8*a: j=np.argmax(dm); pick.append(X0[j]); dm=np.minimum(dm,np.linalg.norm(X0-X0[j],axis=1))
        new+= [(p,m) for p in pick]
    info.append((m,s.sum(),mu.round(),'厚%.1f 平%.2f'%(th,flat),sum(1 for x in new if x[1]==m)))
for x in sorted(info,key=lambda x:-x[1])[:14]: print(*x)
A=np.array([x[0] for x in new]); dd=KD(C0).query(A)[0]; A=A[dd>.62*a]; dd,j=KD(A).query(A,k=2); A=A[~((dd[:,1]<.55*a)&(np.arange(len(A))>j[:,1]))]; n0=len(C0); C=np.vstack([C0,A])
# 接根部的地方放鬆一下：只動新加的
S2,N2=samples(a,8,260)
for k in range(12):
    l_=KD(C).query(S2,workers=2)[1]; n=np.bincount(l_,minlength=len(C)); M=np.stack([np.bincount(l_,S2[:,x],len(C)) for x in range(3)],1)/np.maximum(n,1)[:,None]; mv=(np.arange(len(C))>=n0)&(n>0); near=KD(C0).query(C)[0]<1.4*a; mv&=near|(np.arange(len(C))<0); C[mv]+=.5*(M-C)[mv]
n=np.bincount(KD(C).query(S2)[1],minlength=len(C)); keep=(n>0)&((n>25)|(np.arange(len(C))<n0)); C=C[keep]; print('主體',n0,'加',len(C)-n0,'最遠',KD(C).query(S2)[0].max().round(1)); np.savez('all%g.npz'%a,C=C)
