# 近的大爆炸照海：左＝改前（散射、反光合在一起收，整片頂到上限），右＝改後，跟 AzrOceanV2.ush 的 AzrV2_PointLight 同一條式子。python3 near.py → /tmp/sf/o.jpg；上兩列白天 420 公尺大小 4.8、第三列白天遠的一般爆炸、下兩列夜裡。浪是假的，只看樣子
import numpy as np, sys
from PIL import Image,ImageDraw
rng=np.random.default_rng(5); n=70
L=2.0*90**rng.random(n); a=(rng.random(n)+rng.random(n)-1)*1.3+.6; k=2*np.pi/L; s=.024*np.where(L>30,1,.8); ph=rng.random(n)*6.28
X,Y=480,270
def sm(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def film(x): x=x*.9; return np.clip(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0,1)
def norm(v): return v/np.linalg.norm(v,axis=-1,keepdims=True)
def geom(cz):
    px=((np.arange(X)+.5)/X-.5)*1.8; py=(.5-(np.arange(Y)+.5)/Y)*1.0-.25
    d=norm(np.stack([np.ones((Y,X)),np.tile(px,(Y,1)),np.tile(py[:,None],(1,X))],-1)); sea=d[...,2]<-.003
    t=np.where(sea,-cz/np.minimum(d[...,2],-.003),0); P=d*t[...,None]; foot=t*.003/np.maximum(.02,-d[...,2])
    nx=np.zeros((Y,X));ny=nx.copy();lost=nx.copy()
    for i in range(n):
        f=np.exp(-(foot/L[i]*1.2)**2); lost+=.5*s[i]**2*(1-f*f); c=np.cos(k[i]*(np.cos(a[i])*P[...,0]+np.sin(a[i])*P[...,1])+ph[i])*s[i]*f; nx-=np.cos(a[i])*c; ny-=np.sin(a[i])*c
    return d,sea,P,nx,ny,lost
def shade(g,cz,S,ex,noon,fade,new):
    d,sea,P,nx,ny,lost=g; N=norm(np.stack([nx,ny,np.ones_like(nx)],-1)); V=-d; D=np.array(ex)-np.array([0,0,cz])*0-(P+np.array([0,0,cz])*np.array([1,1,0])); 
    d2=(D**2).sum(-1); dd=np.sqrt(d2); D=D/dd[...,None]; Sg=np.minimum(4*np.sqrt(.0004+lost),1.2)
    M=norm(np.stack([nx*4,ny*4,np.ones_like(nx)],-1)); H=norm(.5*np.array([0,0,1])+.5*M)
    x=(M*D).sum(-1)-D[...,2]*.6; w=.8*Sg*np.sqrt(np.maximum(1-D[...,2]**2,0))*M[...,2]+.03; face=.5*(x+np.sqrt(x*x+w*w))
    mir=np.maximum((V*(H*2*(D*H).sum(-1,keepdims=True)-D)).sum(-1),0); lit=1-np.exp(-4*face); q=np.clip(1-(dd/4000)**4,0,1)
    pw=1/(1/30+Sg**2); spec=mir**pw*2*(pw/30)*lit; r=dd/4000; close=np.exp(-r*r*30); knee=1.5+.3*close; tint=np.array([1,.69,.376])
    top=2.5e6*S*3*fade; E=top*q*q/d2*.3183*.75
    if new:
        # 散射和反光分開收：散射白天的上限低
        ed=E*face*(.3+(.05-.3)*noon); es=E*spec*(1+(.6-1)*noon); kd=(KN*(.03+face)+(NEWKD-KN*(.03+face))*noon)
        gate=G0+(1-G0)*sm(0.0,.35,face); gate=gate+(sm(0,.35,face)-gate)*noon; es=es*gate
        e=ed/(1+ed/kd)+es/(1+es/(knee*(1+(.02+.98*np.maximum(mir,1e-4)**25*(1-np.exp(-3*face))-1)*noon))); e=np.minimum(e,knee)
    else:
        e=E*(face*(.3+(.05-.3)*noon)+spec*(1+(.6-1)*noon)); e=e/(1+e/knee)
    hot=(e/knee)[...,None]; deep=tint**3; gold=tint**1.8; pale=np.array([tint[0]**.6,tint[1]**.6,tint[2]])
    c=deep+(gold-deep)*hot*hot; p=np.minimum(1,close[...,None]*hot*1.3); c=c+(pale-c)*p
    fres=.02+.98*(1-np.maximum((N*V).sum(-1),0))**5
    b=(np.array([.004,.045,.13])*noon+np.array([.004,.007,.02])*(1-noon)) + fres[...,None]*(np.array([.25,.35,.55])*noon+np.array([.03,.045,.12])*(1-noon))
    col=b+c*(e*(.55+.55*close))[...,None]; col[~sea]=[.2,.25,.35] if noon>.5 else [.05,.07,.16]
    return Image.fromarray((255*film(col)**(1/2.2)).astype('uint8'))
G0=.35;NEWKD=.015;KN=1.1
if __name__=='__main__':
    rows=[(200,4.8,(420,0,40),1,1),(200,4.8,(420,0,40),1,.27),(230,1,(1300,0,230),1,1),(230,1,(1300,0,230),0,1),(200,4.8,(420,0,40),0,1)]
    im=Image.new('RGB',(X*2,Y*len(rows)))
    for j,(cz,S,ex,noon,fade) in enumerate(rows):
        g=geom(cz)
        for i in (0,1): im.paste(shade(g,cz,S,ex,noon,fade,i),(i*X,j*Y))
    im.save('/tmp/sf/o.jpg',quality=92)
