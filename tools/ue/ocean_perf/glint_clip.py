"""改前改後兩支連續片逐格量太陽光路：python -I glint_clip.py 原本資料夾 新版資料夾（fly_*.jpg，640x360、海面從第 294 列起）。黃亮點＝綠色大於 185，橘色海面不算。"""
import numpy as np,sys,glob
from PIL import Image
from scipy import ndimage as N
R=[]
P={0:None,1:None}
for a,b in zip(*[sorted(glob.glob(d+'/fly_*.jpg')) for d in sys.argv[1:3]]):
    r=[]
    for k,f in enumerate((a,b)):
        s=np.asarray(Image.open(f).convert('RGB'))[294:]; g=s[...,1]; m=g>185  # 黃亮點（橘色海面綠色低）
        near=m[20:]; w=m.any(0).nonzero()[0]
        l=N.label(near)[1]
        r+=[m.sum(),l,g[m].mean(),(np.ptp(w)+1) if len(w) else 0,(m!=P[k]).sum() if P[k] is not None else 0]; P[k]=m
    R.append(r)
R=np.array(R,float)[1:]
for j,n in enumerate(['光路亮點像素','近處碎亮塊數','亮度','光路最寬','逐格換掉的亮點']): x,y=R[:,j],R[:,5+j]; print(n,'原 %.1f±%.1f 新 %.1f±%.1f 平均差%% %.1f'%(x.mean(),x.std(),y.mean(),y.std(),100*(y.mean()/x.mean()-1)))
