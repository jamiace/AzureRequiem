# -*- coding: utf-8 -*-
"""舊陰雨天（第 3 份天空）的 T_AzrVolHi.png：把 kit_look2d.py 分開烤的三張合成一張，再修掉雲頂那張的白圈。
用法：python3 kit_hi_merge.py <face0n.npy（雲底 n=2048 nofine=1）> <face1.npy（雲頂 n=8192）> <face0q.npy（雲底細高度 n=4096）> <S.u8 的資料夾> <輸出.png>"""
import sys,numpy as np; from PIL import Image; from scipy import ndimage as nd
import kit_volume as kv
Image.MAX_IMAGE_PIXELS=None; n=8192; a=np.load(sys.argv[1]); b=np.load(sys.argv[2],mmap_mode='r')
S=np.fromfile(sys.argv[4]+'/S.u8','u1').reshape(64,2048,2048); m=S>153; has=m.any(0); i=63-m[::-1].argmax(0); j=np.clip(i+1,0,63); f=lambda q:np.take_along_axis(S,q[None],0)[0].astype('f4')-153.5
x,y=f(i),f(j); t=np.where(j==i,0,x/np.maximum(x-y,1e-3)); zt=700+(i+.5+np.clip(t,0,1))*72; zt=np.where(has,zt,zt[has].mean()); del S,m
Z=nd.zoom(np.pad(zt.astype('f4'),1,'wrap'),4,order=1,grid_mode=True,mode='nearest')[4:-4,4:-4]; print('雲頂高和烤的時候差(格)',np.abs(np.round((Z-700)/4608*255)-b[1])[:7600,2800:].max())
cu,cv=kv.uv_of(-5000.,-5000.); g=(np.arange(n)+.5)/n; pos=lambda c:(g-c+.5)%1; k=5000/87100.
fd=lambda c:np.clip(np.minimum((pos(c)-k)/.01,(1-pos(c))/.01),0,1).astype('f4'); w=fd(cv)[:,None]*fd(cu)[None]
up=lambda c:nd.zoom(np.pad(c,2,'wrap'),2,order=1,grid_mode=True,mode='nearest')[4:-4,4:-4]; c=np.load(sys.argv[3]); fade=lambda x:(x.astype('f4')/255-.5)*w+.5; q=fade(b[2]); qb=fade(up(c[2]))
im=(np.dstack([np.clip(np.round(nd.zoom(np.pad(a[0].astype('f4'),2,'wrap'),4,order=1,grid_mode=True,mode='nearest')[8:-8,8:-8]),0,255).astype('u1'),b[0],np.round(np.clip(qb,0,1)*255).astype('u1'),np.round(np.clip((Z-700)/4608,0,1)*255).astype('u1')]))
# 雲頂天光圖：上下兩層交界（雲頂高在 85 m 內跳 100 m 以上、不是雲塔）那一圈取樣點落在兩層中間的空隙，讀到的是稀薄雲邊的亮色 → 白圈。換成旁邊好的值
z=im[...,3].astype('f4')*4608/255+700; j=nd.maximum_filter(z,9,mode='wrap')-nd.minimum_filter(z,9,mode='wrap'); lo=nd.minimum_filter(z,17,mode='wrap')
m=(j>100)&(lo<1420); m=nd.binary_dilation(m,iterations=4)
g=(im[...,1]/255.).astype('f4')**2; k=(~m).astype('f4'); num=np.zeros_like(g); den=np.zeros_like(g)
r=g.copy(); left=m.copy()
for s in (4,12,40):
    a=nd.gaussian_filter(g*k,s,mode='wrap'); b=nd.gaussian_filter(k,s,mode='wrap'); w=left&(b>.08); r[w]=a[w]/b[w]; left&=~w
im[...,1]=np.round(np.sqrt(np.clip(r,0,1))*255); 
# 下層雲頂的小凹坑：取樣點落在稀薄處，讀到刺眼的亮色 → 遠看是一小道白痕。比附近平均亮太多的壓回來（正常的雲最多比附近亮 20 左右）
g=im[...,1].astype('f4'); lw=(z<1420).astype('f4'); m=nd.gaussian_filter(np.minimum(g,175)*lw,24,mode='wrap')/np.maximum(nd.gaussian_filter(lw,24,mode='wrap'),1e-3); d=g-m
im[...,1]=np.clip(np.round(np.where((lw>0)&(d>22),m+22+12*np.tanh((d-22)/40),g)),0,255); print('沒補到',left.mean()); Image.fromarray(im).save(sys.argv[5],compress_level=1)
