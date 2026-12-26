import sys,glob,numpy as np
from PIL import Image
D=sys.argv[1]; f=sorted(glob.glob(D+'/fly_*.jpg')); F=np.stack([np.asarray(Image.open(p).convert('L').resize((160,90),4)) for p in f]).astype('f4')
d=abs(np.diff(F,axis=0)).mean((1,2)); print(len(f),'相鄰差 中位',np.median(d).round(3),'最大',d.max().round(3),'第',int(d.argmax()),'格'); print('大於中位 2 倍的格',np.where(d>2*np.median(d))[0][:30])
m=F[:,30:].mean((1,2)); print('雲區亮度',m[::12].round(1)); 
s=F-np.apply_along_axis(lambda x:np.convolve(x,np.ones(9)/9,'same'),0,F); print('快速跳動(對 9 格平均) 平均',abs(s[5:-5]).mean().round(3),'99.9%',np.percentile(abs(s[5:-5]),99.9).round(2))
