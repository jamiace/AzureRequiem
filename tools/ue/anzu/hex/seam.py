"""ANZU 六角格 三：把皮攤平成一張（角度不變、只有大小變），接縫剛好對上格子，輸出每一格的中心 lat<大小>.npz。用法：seam.py 13 5"""
import sys; from cones import *
from scipy.sparse.csgraph import dijkstra
from collections import defaultdict,deque
w=np.exp(1j*np.pi/3)
def flat():
    d=np.load('cones.npz'); ci,ck=d['i'],d['k']; Kt=np.zeros(n); np.add.at(Kt,ci,ck*q); u=np.zeros(n); u=-d['u'].copy()
    for it in range(8):
        eu=np.exp(u/2); L=L0*np.stack([eu[F[:,(k+1)%3]]*eu[F[:,(k+2)%3]] for k in range(3)],1); an=geo(L); K1=2*np.pi-np.bincount(F.ravel(),an.ravel(),n); r=Kt-K1; 
        if abs(r).max()<1e-9: break
        u=u+splu((lap(an)+sp.diags(m*1e-9)).tocsc()).solve(r-m*r.sum()/m.sum())
    print('攤平剩的曲率',abs(r).max(),'大小',np.exp(-np.percentile(u,[0,1,50,99,100])).round(2)); return u,L,an,ci,ck
def cut(ci):
    E_=np.vstack([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]]); ln=np.linalg.norm(V[E_[:,0]]-V[E_[:,1]],axis=1); g=sp.coo_matrix((ln,(E_[:,0],E_[:,1])),(n,n)).tocsr(); g=g.maximum(g.T)
    tree={ci[0]}; left=set(ci[1:]); ce=set()
    while left:
        dd,pr,_=dijkstra(g,indices=list(tree),min_only=True,return_predecessors=True); j=min(left,key=lambda x:dd[x]); left.discard(j)
        while pr[j]>=0: k=pr[j]; ce.add((min(j,k),max(j,k))); tree.add(j); j=k
        tree.add(j); left-=tree
    return ce
u,L,an,ci,ck=flat(); ce=cut(ci); he={(F[f,(k+1)%3],F[f,(k+2)%3]):(f,k) for f in range(len(F)) for k in range(3)}
# 每面的邊向量（面自己的座標：0→1 在實軸）
ev=np.zeros((len(F),3),complex); ev[:,2]=L[:,2]; ev[:,0]=L[:,0]*np.exp(1j*(np.pi-an[:,1])); ev[:,1]=L[:,1]*np.exp(1j*(np.pi+an[:,0])); print('閉合',abs(ev.sum(1)).max())
th=np.full(len(F),np.nan); th[0]=0; Q=deque([0])
while Q:
    f=Q.popleft()
    for k in range(3):
        a_,b_=F[f,(k+1)%3],F[f,(k+2)%3]
        if (min(a_,b_),max(a_,b_)) in ce: continue
        g,l=he[(b_,a_)]
        if np.isnan(th[g]): th[g]=th[f]+np.angle(ev[f,k])-np.angle(-ev[g,l]); Q.append(g)
rv=ev*np.exp(1j*th)[:,None]
# 切開後的頂點
par=list(range(3*len(F)))
def fd(x):
    while par[x]!=x: par[x]=par[par[x]]; x=par[x]
    return x
for (a_,b_),(f,k) in he.items():
    if a_<b_ and (a_,b_) not in ce: g,l=he[(b_,a_)]; par[fd(3*f+(k+1)%3)]=fd(3*g+(l+2)%3); par[fd(3*f+(k+2)%3)]=fd(3*g+(l+1)%3)
rt=np.array([fd(x) for x in range(3*len(F))]); _,cv=np.unique(rt,return_inverse=True); cv=cv.reshape(-1,3); nc=cv.max()+1
# 切線分段：端點是錐點或分岔
adj=defaultdict(list); [ (adj[a_].append(b_),adj[b_].append(a_)) for a_,b_ in ce ]; node={v for v in adj if len(adj[v])!=2}|set(ci); seg=[]; seen=set()
for s in node:
    for t in adj[s]:
        if (s,t) in seen: continue
        p=[s,t]; 
        while p[-1] not in node: x=[y for y in adj[p[-1]] if y!=p[-2]][0]; p.append(x)
        for x,y in zip(p,p[1:]): seen|={(x,y),(y,x)}
        seg.append(p)
cons=[]
for si,p in enumerate(seg):
    ks=[]; tmp=[]
    for x,y in zip(p,p[1:]): f,k=he[(x,y)]; g,l=he[(y,x)]; ks.append((np.angle(rv[f,k])-np.angle(-rv[g,l]))/(np.pi/3)); tmp+=[(cv[f,(k+1)%3],cv[g,(l+2)%3]),(cv[f,(k+2)%3],cv[g,(l+1)%3])]
    r=np.round(ks); assert len(set((r%6).astype(int)))==1,ks[:5]; assert abs(ks-r).max()<1e-4; k0=int(r[0]%6)
    for x in set(tmp): cons.append((x[0],x[1],k0,si))
print('切線',len(seg),'段; 錐點',len(ci),'切開後頂點',nc)
ct=1/np.tan(an.clip(.05,3.0)); I=[];J=[];W=[];R=[]
row=0
for k in range(3): a_,b_=cv[:,(k+1)%3],cv[:,(k+2)%3]; wt=np.sqrt(np.maximum(ct[:,k],.05)); x=np.arange(len(F))+row; I+=[x,x];J+=[b_,a_];W+=[wt,-wt];R.append(wt*rv[:,k]); row+=len(F)
A0=sp.coo_matrix((np.concatenate(W),(np.concatenate(I),np.concatenate(J))),(row,nc)).tocsr(); R0=np.concatenate(R); ns=len(seg)
def lsq(a,t=None,big=1e3):
    c=np.array(cons); N_=len(c); i=np.arange(N_); C=sp.coo_matrix((np.r_[np.ones(N_),-w**c[:,2]]*big,(np.r_[i,i],np.r_[c[:,0],c[:,1]])),(N_,nc)); con=cv.ravel()[np.where(F.ravel()==ci[0])[0][0]]
    P=sp.coo_matrix(([big],([0],[con])),(1,nc)); r=R0/a
    if t is None: C=sp.hstack([C,sp.coo_matrix((-np.ones(N_)*big,(i,c[:,3])),(N_,ns))]); M=sp.vstack([sp.hstack([A0,sp.csr_matrix((row,ns))]),C,sp.hstack([P,sp.csr_matrix((1,ns))])]).tocsc(); b=np.r_[r,np.zeros(N_+1)]
    else: M=sp.vstack([A0,C,P]).tocsc(); b=np.r_[r,t[c[:,3]]*big,0]
    H=(M.conj().T@M).tocsc(); x=splu(H+sp.identity(H.shape[0])*1e-10).solve(M.conj().T@b); return x
def rnd(z): y=z.imag/(3**.5/2); x=z.real-y/2; best=None; X,Y=np.floor(x),np.floor(y); C=np.stack([(X+i)+(Y+j)*w for i in(0,1) for j in(0,1)]); return C[np.argmin(abs(C-z),0),np.arange(len(z))]
def dist(z,a):      # 每面的長寬比、大小
    d1=z[cv[:,1]]-z[cv[:,0]]; d2=z[cv[:,2]]-z[cv[:,0]]; e1=V[F[:,1]]-V[F[:,0]]; e2=V[F[:,2]]-V[F[:,0]]; l=np.linalg.norm(e1,axis=1); x=(e1*e2).sum(1)/l; y=np.sqrt(np.maximum((e2*e2).sum(1)-x*x,1e-9)); fx=d1/l; fy=(d2-fx*x)/y; p=(fx-1j*fy)/2; m_=(fx+1j*fy)/2; pp,mm=abs(p),abs(m_); return (pp+mm)/np.maximum(abs(pp-mm),1e-6),pp>mm,1/np.maximum(np.sqrt(abs(pp**2-mm**2)),1e-9)
if __name__=='__main__':
    tgt=float(sys.argv[1]); res=[]
    base=None
    for sc in np.linspace(.93,1.07,int(sys.argv[2])):
        a=tgt*sc; x=lsq(a); t=rnd(x[nc:]); 
        z=lsq(a,t); r_,ok,sz=dist(z,a); mm=max((ok).mean(),1-ok.mean()); res.append((np.percentile(r_,99),a,t,z)); print('格 %.2f'%a,'長寬比 中位/90/99/最大',np.percentile(r_,[50,90,99,100]).round(3),'翻面',round((1-mm)*len(F)),'大小 1/50/99%',np.percentile(sz,[1,50,99]).round(1),flush=True)
    b=min(res,key=lambda q:q[0]); z=b[3]; pts=[]
    X=z[cv]; Y=X.imag/(3**.5/2); XX=X.real-Y/2
    for f in range(len(F)):
        for i in range(int(np.ceil(XX[f].min()-1e-6)),int(np.floor(XX[f].max()+1e-6))+1):
            for j in range(int(np.ceil(Y[f].min()-1e-6)),int(np.floor(Y[f].max()+1e-6))+1):
                M=np.array([XX[f],Y[f],[1,1,1]]); 
                try: l_=np.linalg.solve(M,[i,j,1])
                except np.linalg.LinAlgError: continue
                if l_.min()>-1e-4: pts.append(l_@V[F[f]])
    pts=np.array(pts); keep=[]; T=KD(pts); dead=np.zeros(len(pts),bool)
    for i in range(len(pts)):
        if dead[i]: continue
        keep.append(i); dead[T.query_ball_point(pts[i],.3*b[1])]=1
    print('選',b[1],'格心',len(keep)); np.savez('lat%g.npz'%tgt,C=pts[keep],a=b[1])
