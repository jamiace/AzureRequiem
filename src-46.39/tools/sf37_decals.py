# SF 37 RAVEN 1：移除原本的國徽與機號，換成 RAVEN 1 的識別標誌與文字（低識別灰）
import os, numpy as np
from PIL import Image, ImageDraw, ImageFont
TEST=os.environ.get('DECAL_TEST')=='1'
FONT='/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf'
# 每個位置：(貼圖, x0,y0,x1,y1, 內容, 旋轉角度, 鏡像)
SLOTS=[
 (3, 58,47,127,176,'logo_text','A'), (3, 381,45,450,174,'logo_text','B'),
 (11, 80,704,172,762,'logo','C'), (11, 327,704,418,762,'logo','D'),
 (11, 104,776,161,813,'text','E'), (11, 339,776,397,813,'text','F'),
 (12, 140,128,224,232,'logo','G'), (12, 791,153,876,259,'logo','H'),
 (12, 784,763,869,866,'logo','I'), (12, 147,788,230,891,'logo','J'),
 (12, 750,250,936,414,'erase',''), (12, 750,586,936,774,'erase',''),
 (12, 357,353,390,383,'erase',''),(12, 357,643,390,672,'erase',''),
]
# 在瀏覽器實際看過每個位置後量出來的：貼圖畫正的圖，要先做這個變換，貼到機身上才是正的
T=Image.Transpose
ORIENT={'A':[T.FLIP_TOP_BOTTOM],'B':[T.FLIP_TOP_BOTTOM],
        'C':[T.TRANSVERSE],'E':[T.TRANSVERSE],'D':[T.TRANSPOSE],'F':[T.TRANSPOSE],
        'G':[T.ROTATE_90],'H':[T.ROTATE_90],'I':[T.ROTATE_90],'J':[T.ROTATE_90],'K':[T.ROTATE_90]}
FACE_FWD_MIRROR={'A','D'}   # 右側：烏鴉頭朝機頭要左右翻
def fill_bg(im,box):
    a=np.asarray(im).astype(np.float32); x0,y0,x1,y1=box
    ring=np.concatenate([a[max(y0-3,0):y0,x0:x1].reshape(-1,3),a[y1:y1+3,x0:x1].reshape(-1,3),
                         a[y0:y1,max(x0-3,0):x0].reshape(-1,3),a[y0:y1,x1:x1+3].reshape(-1,3)])
    c=np.median(ring,0)
    a[y0:y1,x0:x1]=c; return Image.fromarray(a.astype(np.uint8)),tuple(int(v) for v in c)
def marker(w,h,label):
    t=Image.new('RGBA',(w,h),(0,0,0,0)); d=ImageDraw.Draw(t)
    b=max(2,int(min(w,h)*0.18))
    d.rectangle([0,0,w-1,b],fill=(255,0,0,255))      # 上緣：紅
    d.rectangle([0,0,b,h-1],fill=(0,200,0,255))      # 左緣：綠
    return t
def logo(sz,col):
    # 原創的烏鴉站姿側影（頭朝左），外圈一個環；低識別灰
    S=sz*4; t=Image.new('RGBA',(S,S),(0,0,0,0)); d=ImageDraw.Draw(t)
    c=S/2; r=S*0.47; d.ellipse([c-r,c-r,c+r,c+r],outline=col,width=int(S*0.06))
    k=lambda pts:[(x*S,y*S) for x,y in pts]
    box=lambda x0,y0,x1,y1:[x0*S,y0*S,x1*S,y1*S]
    d.polygon(k([(0.36,0.42),(0.46,0.37),(0.58,0.41),(0.68,0.50),(0.84,0.68),(0.76,0.70),(0.62,0.61),(0.52,0.65),(0.40,0.60),(0.34,0.50)]),fill=col)
    d.ellipse(box(0.27,0.29,0.44,0.46),fill=col)
    d.polygon(k([(0.30,0.32),(0.12,0.40),(0.30,0.43)]),fill=col)
    d.polygon(k([(0.44,0.43),(0.62,0.31),(0.77,0.31),(0.67,0.41),(0.71,0.45),(0.56,0.51)]),fill=col)
    w=int(S*0.03)
    d.line(k([(0.48,0.63),(0.46,0.75)]),fill=col,width=w); d.line(k([(0.55,0.63),(0.55,0.75)]),fill=col,width=w)
    d.line(k([(0.40,0.75),(0.63,0.75)]),fill=col,width=w)
    e=0.015; d.ellipse(box(0.335-e,0.355-e,0.335+e,0.355+e),fill=(0,0,0,0))
    return t.resize((sz,sz),Image.LANCZOS)
def text_img(txt,w,h,col):
    S=4; t=Image.new('RGBA',(w*S,h*S),(0,0,0,0)); d=ImageDraw.Draw(t)
    fs=h*S
    while True:
        f=ImageFont.truetype(FONT,fs); bb=d.textbbox((0,0),txt,font=f)
        if bb[2]-bb[0]<=w*S*0.92 and bb[3]-bb[1]<=h*S*0.8: break
        fs-=2
    d.text(((w*S-(bb[2]-bb[0]))/2-bb[0],(h*S-(bb[3]-bb[1]))/2-bb[1]),txt,font=f,fill=col)
    return t.resize((w,h),Image.LANCZOS)
def apply(idx,im):
    im=im.convert('RGB')
    for s in SLOTS:
        if s[0]!=idx: continue
        _,x0,y0,x1,y1,kind,sid=s
        im,bg=fill_bg(im,(x0,y0,x1,y1))
        if kind=='erase': continue
        w,h=x1-x0,y1-y0
        ops=ORIENT.get(sid,[])
        swap=any(o in (T.TRANSPOSE,T.TRANSVERSE,T.ROTATE_90,T.ROTATE_270) for o in ops)
        dw,dh=(h,w) if swap else (w,h)
        col=tuple(int(v*0.80) for v in bg)+(255,)
        if TEST: dec=marker(dw,dh,sid)
        elif kind=='logo':
            dec=logo(int(min(w,h)*0.92),col)
            if sid in FACE_FWD_MIRROR: dec=dec.transpose(T.FLIP_LEFT_RIGHT)
        elif kind=='logo_text':
            # 上面標誌、下面文字（畫正的，之後再依位置變換）
            dec=Image.new('RGBA',(dw,dh),(0,0,0,0))
            L=int(min(dw,dh*0.62)*0.95); lg=logo(L,col)
            if sid in FACE_FWD_MIRROR: lg=lg.transpose(T.FLIP_LEFT_RIGHT)
            dec.paste(lg,((dw-L)//2,0),lg)
            tx=text_img('RAVEN 1',dw,int(dh*0.25),col); dec.paste(tx,(0,int(dh*0.70)),tx)
        else: dec=text_img('RAVEN 1',dw,dh,col)
        for o in ops: dec=dec.transpose(o)
        ox=x0+(w-dec.width)//2; oy=y0+(h-dec.height)//2
        im.paste(dec,(ox,oy),dec)
    return im
