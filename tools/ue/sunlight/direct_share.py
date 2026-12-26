# 空氣的光裡「太陽直接照到」佔幾成（light.py 的 SHADEKSUN、SHADEKSIDE、RAYK 就是這樣算的）。在 tools/ue/sunlight 裡執行：python3 direct_share.py
import sys; sys.path.insert(0,'.'); import numpy as np, light as L
def air(el): return L.Air(269,el,120000.,hz=L.haze(el),dh=L.dayhaze(el),tw=L.twi(el),o3=L.oz(el),se=el)
print('太陽 夾角 | 直射佔空氣光幾成 R G B，視線仰角 .3、鏡頭 .122 km，0~100 km')
for el in (-1.1,-.3,1.2,2.7,4.5,7.,12.,25.):
    A=air(el); B=air(el); ms=[n for n in vars(B.k) if 'm' in n.lower()]
    if el<0 and el==-1.1: print(ms)
    for n in ('M','ms','MS','_ms'):
        if hasattr(B.k,n): setattr(B.k,n,np.zeros_like(getattr(B.k,n)))
    for d in (0,25,60,120):
        e=np.array([[.3]]); a=np.array([[269.+d]]); I=A.aerial(a,e,np.array([[100.]]),.122)[0][0,0]; S=B.aerial(a,e,np.array([[100.]]),.122)[0][0,0]; print(el,d,(S/np.maximum(I,1e-9)).round(2),'總',I.round(0))
print('表');
for el in (12.,25.,45.):
    A=air(el); B=air(el); B.k.M=np.zeros_like(B.k.M); v={}
    for d in (25,60): e=np.array([[.3]]); a=np.array([[269.+d]]); v[d]=B.aerial(a,e,np.array([[100.]]),.122)[0][0,0]/np.maximum(A.aerial(a,e,np.array([[100.]]),.122)[0][0,0],1e-9)
    print(el,np.clip(2*v[25]-v[60],0,.9).round(2),np.clip(v[60],0,.9).round(2))
