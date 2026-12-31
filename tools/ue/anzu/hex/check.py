"""量每一格的長寬比：check.py 13"""
import sys; from cells import *
a=float(sys.argv[1]); C=np.load('lat%g.npz'%a)['C']; b=np.load('body.npz'); V,F=b['V'],b['F']; e=V[F]; c=np.cross(e[:,1]-e[:,0],e[:,2]-e[:,0]); ar=np.linalg.norm(c,axis=1)/2; per=250; n=int(len(C)*per); r=np.random.default_rng(1); cs=np.cumsum(ar); i=np.minimum(np.searchsorted(cs,(np.arange(n)+r.random(n))/n*cs[-1]),len(F)-1); u=np.sqrt(r.random(n)); w=r.random(n); q=e[i]; S=q[:,0]*(1-u)[:,None]+q[:,1]*(u*(1-w))[:,None]+q[:,2]*(u*w)[:,None]; N=c[i]/(2*ar[i])[:,None]
# 彎過邊緣的格子也要算：量到中心的六向半徑（沿表面折開）太麻煩，先算法線較一致的，另外用六個鄰居的距離比看所有格子
R,l=quality(S,N,C,a); g=R[:,2]>.97; x=R[g,0]; print(a,'格',len(C),'平坦',g.sum(),'長寬比 50/90/95/99/最大',np.percentile(x,[50,90,95,99,100]).round(3),'>1.15:',(x>1.15).sum(),'>1.3:',(x>1.3).sum())
w=np.where(g&(R[:,0]>1.2))[0]; w=w[np.argsort(-R[w,0])]; print('\n'.join('%s %.2f 面積%.2f 平%.3f'%(C[k].round(),R[k,0],R[k,1]/np.median(R[:,1]),R[k,2]) for k in w[:14]))
