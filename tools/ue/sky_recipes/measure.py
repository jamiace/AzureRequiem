import sys,os,json,numpy as np
from PIL import Image, ImageOps
d=sys.argv[1]; out={}
for f in sorted(os.listdir(d)):
    im=ImageOps.exif_transpose(Image.open(os.path.join(d,f))).convert('RGB')
    w,h=im.size; s=im.resize((256,int(256*h/w)))
    a=np.asarray(s).astype(np.float32)/255; H=a.shape[0]
    lum=a@[0.2126,0.7152,0.0722]
    mx=a.max(2); mn=a.min(2); sat=np.where(mx>0,(mx-mn)/np.maximum(mx,1e-6),0)
    # cloud mask: bright & low-sat, or (rgb nearly gray and lum>0.35)
    cloud=((sat<0.22)&(lum>0.45))|((sat<0.12)&(lum>0.3))
    bands=[]
    for i in range(8):
        r=a[i*H//8:(i+1)*H//8]
        bands.append([round(float(x)*255) for x in np.median(r.reshape(-1,3),0)])
    cl=lum[cloud]
    out[f]={"size":[w,h],"band_median_rgb_top_to_bottom":bands,
      "cloud_cover_est":round(float(cloud.mean()),3),
      "cloud_lum_p10_p50_p90":[round(float(np.percentile(cl,p)),3) for p in (10,50,90)] if cl.size else None,
      "lum_p5_p50_p95":[round(float(np.percentile(lum,p)),3) for p in (5,50,95)],
      "brightest_xy_norm":[round(float(x),3) for x in np.unravel_index(lum.argmax(),lum.shape)[::-1]/np.array([lum.shape[1],lum.shape[0]])]}
json.dump(out,open(sys.argv[2],'w'),ensure_ascii=False,indent=1)
