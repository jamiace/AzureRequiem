# 試作：把真實空拍的雲的分布做成擺位圖，改寫 AzrCloudReal.ush 的擺位表（AzrCloudRealStorm.ush 就是它產生後再接上積雨雲）。用法：python make_cloud_map.py <來源.ush> <輸出.ush> <T_AzrPlace.png> <種子> <倍率> [sc]
# mkmap.py <src.ush> <dst.ush> <place.png> <seed>   cloud banks + lookup map
import sys, numpy as np
sys.path.insert(0,'D:/Azure_Unreal/AzureRequiem/tools/ue')
from make_soft_maps import write_png16
src,dst,png,seed=sys.argv[1:5]; r=np.random.default_rng(int(seed))
t=open(src,encoding='utf-8',newline='').read(); nl='\r\n' if '\r\n' in t else '\n'; t=t.replace('\r\n','\n')
i=t.index('// 立體積雲（'); j=t.index('// 這條視線有沒有穿過',i)
C=[(-8774,5346,900,36,.35,0),(-1500,3500,0,22,2.2,2),(5200,-2200,0,24,-.5,1)]; N=128; S=2000.0
# layout read by eye from a real photo of a Pacific cumulus field (Ifremer 48138, O. Dugornay, CC BY 4.0): x, y, width in px
PH=[(45,705,60),(145,712,110),(260,708,55),(220,740,45),(45,770,90),(125,768,50),(215,782,90),(315,755,100),(370,700,100),(495,697,80),(415,775,95),(480,803,50),(555,803,90),(597,655,60),(665,705,60),(610,735,50),(745,680,90),(830,700,120),(930,725,110),(760,780,100),(850,790,130),(945,795,90),(910,620,140),(960,650,70),
(200,595,50),(190,630,45),(390,595,60),(455,575,80),(330,555,90),(230,565,80),(105,533,100),(180,515,50),(50,568,60),(585,507,70),(525,513,35),(650,493,45),(690,560,130),(620,580,60),(785,555,50),(850,540,90),(920,535,80),(810,500,60),(725,517,45),(600,548,50),
(95,410,40),(160,440,60),(230,435,90),(300,445,80),(345,490,60),(420,450,80),(480,460,90),(535,440,50),(850,435,100),(900,465,80),(940,440,70),(860,490,60),
(100,355,150),(230,350,180),(330,330,160),(420,350,160),(500,330,100),(600,370,90),(660,380,100),(740,360,120),(840,350,120),(930,360,120)]
SC=float(sys.argv[5]) if len(sys.argv)>5 else 1.5
G=[]                                                  # photo clouds on the ground (m), centred
for x,y,wd in PH:
    d=9.0*1020/(y-240)*1000*SC
    if d<62000*SC: G.append((( x-505)/1020*d, d-27000*SC, wd/1020*d/165))
def put(cx,cy,head,flip,k):
    a=np.radians(head); fw=np.array([np.sin(a),np.cos(a)]); rt=np.array([np.cos(a),-np.sin(a)])
    for gx,gy,w in G:
        if w*k<9: continue
        o=np.array([3289+cx*1000,-12268+cy*1000])+rt*gx*(-1 if flip else 1)+fw*gy
        if max(abs(o))>122000: continue
        w=float(np.clip(w*k,9,32))
        if np.hypot(o[0]-3289,o[1]+12268)<13000: continue
        if any((o[0]-c[0])**2+(o[1]-c[1])**2<(max(c[3],w)*70)**2 for c in C): continue
        kind=int(r.integers(0,3)) if w>22 and r.uniform()<.5 else int(r.integers(3,6))
        C.append((round(o[0]),round(o[1]),round(r.normal(0,60)),round(w*(1.18 if kind>2 else 1.0),1),round(r.uniform(0,6.28),2),kind,float(r.choice([1.0,1.5,1.5,2.0]) if kind>2 else 1.0)))
for ring,n,ph in ((34,4,-15),(78,8,8),(118,10,-4)):
    for q in range(n):
        b=ph+q*360/n; e=np.radians(b); put(ring*np.sin(e),ring*np.cos(e),b+r.uniform(-25,25),bool(q&1),r.uniform(.9,1.15))
# stratocumulus sheets: wide, flat, overlapping (z squashed) at a few bearings
if len(sys.argv)>6 and sys.argv[6]=='sc':
    for b,d,L,Wd,ax in ((-58,44,34,13,15),(38,62,40,15,-20),(150,50,34,14,10),(-125,60,38,14,30),(-8,96,46,14,5)):
        e=np.radians(b); c=np.array([3289+d*1000*np.sin(e),-12268+d*1000*np.cos(e)]); a=np.radians(ax); u=np.array([np.cos(a),np.sin(a)]); v=np.array([-u[1],u[0]])
        C[3:]=[k for k in C[3:] if abs((np.array(k[:2])-c)@u)>L*500+2500 or abs((np.array(k[:2])-c)@v)>Wd*500+2500]
        nu,nv=int(L/3.6),int(Wd/3.4)
        for ii in range(nu):
            for jj in range(nv):
                q=np.hypot((ii+.5)/nu*2-1,((jj+.5)/nv*2-1)*.9)
                if r.uniform()<max(0,q-.62)*1.6: continue
                o=c+u*((ii+.5)/nu-.5)*L*1000+v*((jj+.5)/nv-.5)*Wd*1000+r.normal(0,650,2)
                C.append((round(o[0]),round(o[1]),round(r.normal(120,70)),round(r.uniform(20,29)*(1.05-.35*q),1),round(r.uniform(0,6.28),2),int(r.integers(3,6)),round(r.uniform(2.1,3.0),2)))
def build(C):
    M=np.zeros((N,N,4)); cnt=np.zeros((N,N),int); keep=[]
    for c in C:
        x=(np.arange(N)+.5-N/2)*S; dx=np.maximum(np.abs(x-c[0])-S/2,0)[None,:]; dy=np.maximum(np.abs(x-c[1])-S/2,0)[:,None]
        m=dx**2+dy**2<(126*c[3]+400)**2
        if (cnt[m]>=4).any(): continue
        keep.append(c); ys,xs=np.nonzero(m); M[ys,xs,cnt[ys,xs]]=len(keep); cnt[ys,xs]+=1
    return M,keep,cnt
C=C[:3]+sorted(C[3:],key=lambda c:np.hypot(c[0]-3289,c[1]+12268)); M,C,cnt=build(C[:1000]); n=len(C); print('clouds',n,'max per cell',cnt.max(),'filled',(cnt>0).mean().round(3)); 
C=C[:1000]; TT=np.zeros((160,128,4)); TT[:128]=M/1024.0
for q,c in enumerate(C):
    x,y=(c[0]+131072)/2000.0,(c[1]+131072)/2000.0; yy,xx=128+q//64,(q%64)*2
    TT[yy,xx]=(int(x)/256,x%1,int(y)/256,y%1); TT[yy,xx+1]=(c[2]/2048,c[3]/64,(c[4]%6.283185)/8,(int(c[5])*8+round(((c[6] if len(c)>6 else 1.0)-1)*2))/64)
write_png16(png,np.clip(TT,0,1))
V=1; f=lambda v:repr(float(v)); P=C[:3]+[(9e5,9e5,0,.001,0,0)]
arr=lambda k:', '.join('float4(%s)'%', '.join(f(c[k]) for c in P[v*4:v*4+4]) for v in range(V))
new='''// 立體積雲：一塊塊雲堤（幾朵互相疊在一起連成一大片），擺位在表裡，AzrPlace 是地圖：每 2 km 一格記著這裡可能碰到哪幾朵（最多 4 朵）。
//   每個取樣點只查那幾朵，朵數再多也不會變慢（2026-12-24：60 朵一朵朵比，28 變 93 毫秒）【試驗】
#define AZR_BAKE_HD 1
#define AZR_BAKE_V %d
static const float4 AZR_BAKE_E[AZR_BAKE_V] = {%s}, AZR_BAKE_NO[AZR_BAKE_V] = {%s};
static const float4 AZR_BAKE_Z[AZR_BAKE_V] = {%s}, AZR_BAKE_W[AZR_BAKE_V] = {%s};
float AzrReal_Bake(AzrRealArt A, float2 p, float z, float mip, out float4 T, out float H)
{
	T = float4(0.0, 1.0, 1.0, 0.0); H = 0.0;
	if (z < -300.0 || z > 4200.0) return -1e4;
	int2 cell = int2(floor(p / %s)) + %d;
	if (any(cell < 0) || any(cell >= %d)) return -1e4;
	float4 id = A.PlaceTex.Load(int3(cell, 0)) * 1024.0; float best = -1e4;
	[loop] for (int k = 0; k < 4; k++)
	{
		int c = (int)round(id[k]) - 1; if (c < 0) break;
		int3 tc = int3((c %% 64) * 2, 128 + c / 64, 0); float4 t0 = A.PlaceTex.Load(tc), t1 = A.PlaceTex.Load(tc + int3(1, 0, 0)); float kq = round(t1.w * 64.0);
		float4 a = float4((round(t0.x * 256.0) + t0.y) * 2000.0 - 131072.0, (round(t0.z * 256.0) + t0.w) * 2000.0 - 131072.0, t1.x * 2048.0, t1.y * 64.0); float3 b = float3(t1.z * 8.0, floor(kq / 8.0), 1.0 + 0.5 * fmod(kq, 8.0)); float w = a.w; float2 d = p - a.xy; float dz = (z - a.z) * b.z;
		float q = max(length(d) - 126.0 * w, max(-dz, dz - 94.0 * w));
		if (q > 0.0) { best = max(best, -q - 40.0); continue; }
		float zz = dz / w, sn, cs; sincos(b.x, sn, cs); float2 g = AzrM2(cs, sn, -sn, cs, d) / w + 128.0;
		float4 S = A.LesTex.SampleLevel(A.LesS, float3((clamp(g.x, 1.0, 255.0) / 256.0 + step(2.5, b.y)) * 0.5, clamp(g.y, 1.0, 255.0) / 256.0, (fmod(b.y, 3.0) * 170.0 + clamp(zz * 2.0 - 8.0, 1.0, 169.0)) / 512.0), mip > 0.0 ? mip + 1.0 : 0.0);
		float e = (S.r * 255.0 - 128.0) * 0.05 * w / (1.0 + 0.6 * (b.z - 1.0) * saturate(S.r * 4.0 - 1.0));
		if (e > best) { best = e; T = S; H = saturate(zz / 76.0); }
	}
	return best;
}
'''%(V,arr(0),arr(1),arr(2),arr(3),f(S),N//2,N)
t=t[:i]+new+t[j:]; b0='[unroll] for (int v = 0; v < AZR_BAKE_V; v++)'; p0=t.index('float AzrReal_BakeRay('); t=t[:p0]+t[p0:].replace(b0,'[unroll] for (int v = 0; v < 1; v++)',1); a='	Texture2D LowTex, HighTex;'; assert t.count(a)==1; t=t.replace(a,'	Texture2D PlaceTex;\n'+a)
open(dst,'w',encoding='utf-8',newline='').write(t.replace('\n',nl))
from PIL import Image,ImageDraw
im=Image.new('RGB',(900,900),(20,60,110)); D=ImageDraw.Draw(im)
for e,no,z,w,rot,k,*sq in C: x,y=450+e/230,450-no/230; R=126*w/230; D.ellipse((x-R,y-R,x+R,y+R),outline=(120,220,255) if sq else (255,255,255) if k>2 else (255,180,60))
x,y=450+3289/230,450+12268/230; D.ellipse((x-4,y-4,x+4,y+4),fill=(255,0,0)); im.save('C:/Users/sugas/AppData/Local/Temp/claude/s/065964218183/scratchpad/pl.png')
