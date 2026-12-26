// 離線模擬 AzrCloudPass.usf 走低雲的方式，看改取樣規則會少走幾步、透光差多少。用法：march <有 S、V、D、K、shape .u8 的資料夾>
// v0＝原本、v1＝縮小細走範圍加空處跳步、v2／v3＝再加薄處放寬 2／3 倍（現用 v3）、v4＝再加遠距離跳躍（沒採用）。打光三個數＝三種打光間隔每像素幾次
#include "../cloud_vol/tex.h"
#include <random>
#include <mutex>
#define AZR_CPP
static Vol VS, VV; static Noise SH;
#define AZRV_S(u, l) VS.at(u, l, 0)
#define AZRV_V(u, l) F2(VV.at(u, l, 0), VV.at(u, l, 1))
#define AZRV_D(u, l) VV.at(u, l, 2)
#define AZRV_K(u, l) VV.at(u, l, 3)
#define AZRV_N(u, l) SH.at(u, l)
#define AZRV_ARGS int _
#define AZRV_PASS 0
#include "../../../ue/Shaders/AzrCloudVol.ush"

static float3 Cam;
static float2 Below(float3 d,float h){ float a=Cam.z-h,b=d.z; double c=std::max((d.x*d.x+d.y*d.y)/12720000.0,1e-13),q=(double)b*b-4*c*a; if(q<=0) return F2(1e9,-1e9); double s=-.5*(b+(b>=0?1.:-1.)*sqrt(q)),r0=s/c,r1=fabs(s)>1e-12?a/s:0; return F2(std::min(r0,r1),std::max(r0,r1)); }
static float3 At(float3 d,float t){ return F3(Cam.x+d.x*t,Cam.y+d.y*t,Cam.z+d.z*t+(d.x*d.x+d.y*d.y)*t*t/12720000.f); }
static float Lim(float pix,float soft,int v){ if(v==0) return 57+.36f*(5+soft); return 36+12*(1-smoothstep(.8f,1.6f,pix))+.7f*max(pix-8,0); }
static std::vector<float> FD; static const int FN=512,FZ=32;
static void buildFar(const std::string&d){ auto S=rd<uint8_t>(d+"/S.u8"); FD.assign((size_t)FN*FN*FZ,1e9); par(FZ,[&](int z){ for(int y=0;y<FN;y++)for(int x=0;x<FN;x++){ int b=0; for(int k=0;k<2;k++)for(int j=0;j<4;j++)for(int i=0;i<4;i++) b=std::max<int>(b,S[((size_t)(z*2+k)*2048+y*4+j)*2048+x*4+i]); if(b>0) FD[((size_t)z*FN+y)*FN+x]=max(0,384-b/255.f*640); }});
 float cx=87100.f/FN,cz=4608.f/FZ; auto I=[&](int x,int y,int z){return ((size_t)z*FN+(y&(FN-1)))*FN+(x&(FN-1));};
 for(int pass=0;pass<4;pass++){ bool f=!(pass&1); for(int zz=0;zz<FZ;zz++)for(int yy=0;yy<FN;yy++)for(int xx=0;xx<FN;xx++){ int z=f?zz:FZ-1-zz,y=f?yy:FN-1-yy,x=f?xx:FN-1-xx; float&v=FD[I(x,y,z)]; for(int c=-1;c<=1;c++){ if(z+c<0||z+c>=FZ)continue; for(int b=-1;b<=1;b++)for(int a=-1;a<=1;a++) if(a|b|c) v=min(v,FD[I(x+a,y+b,z+c)]+sqrtf((a*a+b*b)*cx*cx+c*c*cz*cz)); } } }
 double m=0; for(float v:FD) m+=v; printf("平均遠距離 %.0f\n",m/FD.size()); }
static float Far(float3 m){ float3 u=AzrVol_Uvw(m); int x=((int)floorf(u.x*FN))&(FN-1),y=((int)floorf(u.y*FN))&(FN-1),z=(int)clamp(u.z*FZ,0,FZ-1); return .9f*FD[((size_t)z*FN+y)*FN+x]-280; }
struct R{int it=0,sf=0,li=0,l2=0,l3=0; float T=1,dep=0;};
static R march(float3 d,float K,float cs,int v){ R r; float pk=K*clamp(cs,.6f,1); float2 top=Below(d,700+4608),bot=Below(d,700); const float TG=.06f; float ga=0,la=0,gb=0,lb=0,gc=0,lc=0,gk=1,t=0,tMax=190000,wt=0,ws=0; 
 for(;r.it<6000;r.it++){ if(t>=tMax||r.T<.005f) break; float p=t+.01f+t*1e-6f; float te=1e9; for(float e:{top.x,top.y,bot.x,bot.y}) if(top.x<=top.y||bot.x<=bot.y) if(e>p) te=min(te,e); bool in=p>top.x&&p<top.y&&!(p>bot.x&&p<bot.y); if(!in){ if(te>=1e9) break; t=max(te,p)+.02f; continue; } te=min(te,tMax);
  float3 m=At(d,t); float pix=t*pk,s=AzrVol_Dist(m,pix,0),soft=AzrVol_Soft(pix),lim=Lim(pix,soft,v),skip=-s-lim,ds=max(3.f,.22f*(5+soft))*gk;
  if(v==4&&skip>150) skip=max(skip,Far(m)-lim); if(skip>0){ gk=1; t+=max(skip*.92f,ds); continue; }
  float len=min(ds,te-t),tq=t+.5f*len; float3 q=At(d,tq); float pq=tq*pk; float2 f=AzrVol_FineP(q,AzrVol_Dist(q,pq,0),pq,0); r.sf++; float x=AzrVol_Ext(f.x,AzrVol_Soft(pq),q.z,AzrVol_Den(q,pq,0),f.y)*AzrVol_NearFade(tq)*len; float o=r.T; r.T*=exp(-x); { auto F=[&](float&a,float&b,int&n,float TL,float gmin,float gmax){ a+=x; if(x>1e-6)b+=len; if(a>1e-6&&(a>=TL/max(r.T,.05f)||(b>=max(12.f,2*ds)&&a>=gmin)||b>=gmax||r.T<.005f)){n++;a=0;b=0;} }; F(ga,la,r.li,.4f,0,0); F(gb,lb,r.l2,.4f,t>300?.08f:0,max(60.f,2*ds)); F(gc,lc,r.l3,.4f,t>300?.2f:0,max(90.f,2*ds)); } wt+=(o-r.T)*tq; ws+=o-r.T; 
  if(v>=1 && t>300 && f.x<-20) len=max(len,min(.5f*(-f.x-10),40.f)); 
  gk=v>=2&&t>150?clamp(gk*min(TG/max(x,1e-5f),1.6f),1.f,v==2?2.f:3.f):1; t+=len; }
 r.dep=ws>0?wt/ws:0; return r; }
int main(int c,char**a){ std::string d=a[1]; VS.load(d+"/S.u8",2048,64,1); SH.load(d+"/shape.u8",128); VV.loadV(d); buildFar(d);
 struct V{const char*n;float ft,yaw,pit;} vs[]={{"under",2990,315,-3},{"400",400,335,17},{"4500",4500,335,0},{"10k",10000,335,-12},{"sunset",10000,270,-3}};
 for(auto&w:vs){ Cam=w.n[0]==117?F3(5298-5657,-4064+5657,911):F3(10000,-30000,w.ft*.3048f); float y=w.yaw*M_PI/180,p=w.pit*M_PI/180; float3 F=F3(sinf(y)*cosf(p),cosf(y)*cosf(p),sinf(p)),Rt=F3(cosf(y),-sinf(y),0),U=F3(-sinf(y)*sinf(p),-cosf(y)*sinf(p),cosf(p)); float tn=tanf(25*M_PI/180),K=2*tn/1080;
  const int NT=400; std::vector<R> r[5]; for(auto&q:r) q.resize(NT*64); std::vector<int> tx(NT),ty(NT); std::mt19937 g(3); for(int i=0;i<NT;i++){tx[i]=g()%(1920-16);ty[i]=g()%(1080-16);}
  par(NT,[&](int i){ for(int k=0;k<64;k++){ float X=((tx[i]+2*(k%8)+.5f)/960-1)*tn*16/9,Y=(1-(ty[i]+2*(k/8)+.5f)/540)*tn; float3 dd=normalize(F+Rt*X+U*Y); for(int v=0;v<5;v++) r[v][i*64+k]=march(dd,K,dot(dd,F),v);} });
  for(int v=0;v<5;v++){ double it=0,sf=0,li=0,l2=0,l3=0,mx=0,ms=0,dT=0,big=0,dd=0; int nd=0; for(int i=0;i<NT;i++) for(int h=0;h<2;h++){ int m=0,m2=0; for(int k=0;k<32;k++){ auto&q=r[v][i*64+h*32+k]; auto&b=r[0][i*64+h*32+k]; it+=q.it; sf+=q.sf;li+=q.li;l2+=q.l2;l3+=q.l3; m=std::max(m,q.it); m2=std::max(m2,q.sf); double e=fabs(q.T-b.T); dT+=e; big+=e>.03; if(b.T<.5){dd+=fabs(q.dep-b.dep)/std::max(b.dep,1.f);nd++;} } mx+=m; ms+=m2; }
   double n=NT*64; printf("%-7s v%d 圈 %.1f（32個一組最慢 %.1f） 雲面 %.1f（最慢 %.1f） 透光差 %.5f 差>.03 %.4f 深度差 %.5f 打光 %.2f %.2f %.2f\n",w.n,v,it/n,mx/(NT*2),sf/n,ms/(NT*2),dT/n,big/n,dd/std::max(nd,1),li/n,l2/n,l3/n); } } }
