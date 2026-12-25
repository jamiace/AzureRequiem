// 離線飛行：CPU 直接跑 ue/Shaders/AzrWorldCloud.ush 原文，照一條路徑連續算圖。光只有太陽與天空（單次散射大氣＋雲內三階多重散射近似），沒有任何畫上去的光。不是 Unreal，顏色只能粗看。
// 編譯：clang++ -std=c++20 -O3 -march=native -ffast-math -pthread fly.cpp -o fly
// 用法：fly <資料夾> <路徑檔> <輸出.rgb 或 -> <寬> <高> [執行緒]；資料夾要有 map.u16、Shape.u8、Detail.u8。路徑檔每行：東m 北m 高m 方位 俯仰 垂直視角 太陽方位 太陽仰角
#include "hlsl_cpu.h"
#include <thread>
#include <atomic>
#include <string>
#define AZR_WC_CPU
#include "../../../ue/Shaders/AzrWorldCloud.ush"
static Texture2D Map; static Texture3D Shp,Det; static SamplerState S; static AzrWC C={1300,87.1f,294.9f,20,-20,1,1,0.036f};
static const float RE=6360000,HA=8000,HM=1200; static const float3 BR={5.8e-6f,13.5e-6f,33.1e-6f},OZ={0.65e-6f,1.88e-6f,0.085e-6f}; static const float BM=4e-6f; static float SUNI=20.f,EXPO=.36f,SATU=1.38f,MSO=.24f,MSC=.70f;
static float3 sunW; static float3 sunLUT[33];
static float alt(float3 p,float t,float dz,float z0){return z0+dz*t+t*t*(1-dz*dz)/(2*RE);}
static float3 trans(float z,float el){ // 到太空的透射
  float od=0,om=0,oo=0,s=el;float t=0;for(int i=0;i<24;i++){float dt=1500*powf(1.22f,i);float h=alt({},t+dt/2,s,z);if(h<-50)return float3(0,0,0);if(h>70000)break;od+=expf(-h/HA)*dt;om+=expf(-h/HM)*dt;oo+=max(0.f,1-fabsf(h-25000)/15000)*dt;t+=dt;}
  return exp(-(BR*od+OZ*oo+float3(1,1,1)*(BM*1.1f*om)));}
static float3 sunAt(float z){float f=clamp(z/500,0,31.99f);int i=(int)f;return lerp(sunLUT[i],sunLUT[i+1],f-i);}
static float HG(float g,float c){return (1-g*g)/(12.566f*powf(1+g*g-2*g*c,1.5f));}
static void air(float3 d,float z0,float t1,float3&L,float3&T){ // 沿視線的空氣
  float mu=dot(d,sunW),pr=0.0597f*(1+mu*mu),pm=HG(.76f,mu);L=float3(0,0,0);T=float3(1,1,1);int n=14;float a=0;for(int i=0;i<n;i++){float b=t1*powf((i+1.f)/n,1.8f),dt=b-a,h=max(0.f,alt({},(a+b)/2,d.z,z0));a=b;if(h>90000)break;
   float r=expf(-h/HA),m=expf(-h/HM);float3 sg=BR*r+BM*m;float3 ex=BR*r+float3(1,1,1)*(BM*1.1f*m)+OZ*max(0.f,1-fabsf(h-25000)/15000);float3 tr=exp(-ex*dt);
   float3 ms=sunAt(h)*0.045f*float3(1,1,1);/*多重散射補足*/ float3 src=(sunAt(h)*(BR*(r*pr)+BM*m*pm)+ms*sg)*SUNI;L+=T*src*(1.f-tr)/(ex+1e-12f);T*=tr;}}
static float dens(float3 p,float fp,float*dd,float4*bb){float4 b=AzrWC_Body(C,p,Map,S,fp);if(bb)*bb=b;float mx=AzrWC_NoiseMax(C)*1.15f;if(b.x<-mx){*dd=b.x+mx*.6f;return 0;}float d=AzrWC_Carve(C,p,b,Shp,S,Det,S,fp);*dd=d;return AzrWC_Ext(C,d,b);}
// 往太陽的光學厚度：先算好一塊固定在世界的遮光格（75×75×66 m，從上往下一層層累加），近處再細走 5 步。遠處大朵雲的影子才不會漏
static const int GX=1900,GZ=48;static const float GD=75,GH=66;static float gX,gY;static std::vector<float> G;
static void grid(float cx,float cy,int nt){gX=cx-GX*GD/2;gY=cy-GX*GD/2;G.assign((size_t)GX*GX*GZ,0);float ds=GH/max(sunW.z,.06f),z0=C.BaseM-200;float sx=sunW.x*ds/GD,sy=sunW.y*ds/GD;
  for(int k=GZ-2;k>=0;k--){std::atomic<int> r{0};std::vector<std::thread> th;for(int q=0;q<nt;q++)th.emplace_back([&]{for(int y;(y=r++)<GX;)for(int x=0;x<GX;x++){float fx=clamp(x+sx,0,GX-1.01f),fy=clamp(y+sy,0,GX-1.01f);int a=fx,b=fy;fx-=a;fy-=b;const float*u=&G[((size_t)(k+1)*GX+b)*GX+a];float up=lerp(lerp(u[0],u[1],fx),lerp(u[GX],u[GX+1],fx),fy),d;
    float3 p=float3(gX+x*GD,gY+y*GD,z0+k*GH)+sunW*(ds*.5f);G[((size_t)k*GX+y)*GX+x]=min(up+dens(p,60,&d,nullptr)*ds,60.f);}});for(auto&t:th)t.join();}}
static float far_(float3 p){float x=(p.x-gX)/GD,y=(p.y-gY)/GD,z=(p.z-C.BaseM+200)/GH;if(z>=GZ-1)return 0;x=clamp(x,0,GX-1.01f);y=clamp(y,0,GX-1.01f);z=max(z,0.f);int a=x,b=y,c=z;x-=a;y-=b;z-=c;const float*u=&G[((size_t)c*GX+b)*GX+a],*w=u+(size_t)GX*GX;return lerp(lerp(lerp(u[0],u[1],x),lerp(u[GX],u[GX+1],x),y),lerp(lerp(w[0],w[1],x),lerp(w[GX],w[GX+1],x),y),z);}
static float shade(float3 p,float fp,float jt){float od=0,a=0;const int n=fp<30?5:3;const float len=170;for(int j=1;j<=n;j++){float b=len*powf(j/(float)n,1.7f),d;od+=dens(p+sunW*(a+(b-a)*jt),max(fp,(b-a)*.3f),&d,nullptr)*(b-a);a=b;}return od+far_(p+sunW*len);}
static float3 skyUp,skyDn;
static float hash(uint32_t a){a^=a>>16;a*=0x7feb352d;a^=a>>15;a*=0x846ca68b;a^=a>>16;return a*2.3283064e-10f;}
struct Cam{float v[8];};
static float3 pixel(float3 o,float3 d,float px,uint32_t seed,float*depth){
  float disc=d.z*d.z-2*o.z/RE*(1-d.z*d.z),tsea=(d.z<0&&disc>0)?(-d.z-sqrtf(disc))*RE/(1-d.z*d.z+1e-9f):1e9f;
  float zlo=C.BaseM-170,zhi=C.BaseM+3150*C.HMul,mxT=min(tsea,150000.f);float T=1;float3 L=float3(0,0,0);float dm=0,dw=0,cs=dot(d,sunW),lod=-1,t=0;
  for(int it=0;it<3000&&t<mxT&&T>.01f;it++){float z=alt(o,t,d.z,o.z);
    if(z>zhi&&d.z>=0)break; if(z<zlo){if(d.z<=0&&z<zlo){float g=d.z;/*彎*/ if(tsea<1e8f&&d.z<0)break;} float s=max((zlo-z)/max(d.z+t/RE,.004f)*.8f,20.f);t+=min(s,4000.f);continue;} if(z>zhi){t+=max(20.f,min((z-zhi)/max(-d.z,.02f)*.8f,4000.f));continue;}
    float3 p=o+d*t;p.z=z;float fp=max(t*px*1.5f,1.f),dd;float4 b;float e=dens(p,fp,&dd,&b);float fine=clamp(t*px*1.4f,4.f,60.f);
    if(e<=0){t+=max(fine*(.7f+.6f*hash(seed+it*7919u)),min(-dd*.32f,3000.f));continue;}
    float dt=min(fine+e*0,42.f)*(.75f+.5f*hash(seed+it*7919u));if(dt<4)dt=4;
    float tr=expf(-e*dt);if(lod<0||T*(1-tr)>.012f)lod=shade(p,fp,.2f+.6f*hash(seed*31u+it));float od=lod,ao=AzrWC_AO(dd,b);float3 sl=sunAt(z)*SUNI;float3 amb=(lerp(skyDn,skyUp,.5f+.5f*saturate(b.y/max(b.z,200.f))))*ao;
    float3 src=amb*(1/12.566f*3.14159f*1.25f);float ph=0;const float sg[3]={1,MSO,MSO*MSO},sc[3]={1,MSC,MSC*MSC},se[3]={1,.5f,.25f};/*照 UE：每一階乘 Contribution／Occlusion／Eccentricity*/for(int m=0;m<3;m++)ph+=sc[m]*expf(-od*sg[m])*lerp(HG(.8f*se[m],cs),HG(-.25f*se[m],cs),.35f);
    src+=sl*ph;L+=src*(T*(1-tr));dm+=t*T*(1-tr);dw+=T*(1-tr);T*=tr;t+=dt;}
  float3 bg,la,ta;
  if(tsea<1e8f){float3 p=o+d*tsea;p.z=0;float od=far_(p+sunW*((C.BaseM-190)/sunW.z));
    float c=max(-d.z+tsea*0,.0f)+.02f,fr=.02f+.98f*powf(1-min(c,1.f),5)*.55f;float3 r=d;r.z=fabsf(d.z)+.05f;r=normalize(r);float3 lr,tr;air(r,0,120000,lr,tr);float sh=expf(-od*.35f);
    float3 h=normalize(sunW-d);float gl=powf(max(h.z,0.f),260)*9;bg=float3(.0035f,.022f,.060f)*(sunAt(0)*SUNI*sunW.z*sh*.32f+skyUp*.32f)+lr*fr+sunAt(0)*SUNI*gl*.03f*sh*fr*8;air(d,o.z,tsea,la,ta);bg=bg*ta+la;}
  else {air(d,o.z,400000,la,ta);bg=la;}
  float md=dw>0?dm/dw:0;*depth=md;float3 lc,tc;air(d,o.z,max(md,1.f),lc,tc);return bg*T+L*tc+lc*(1-T);}
int main(int c,char**v){std::string D=v[1];Map.load((D+"/map.u16").c_str(),4096);Shp.load((D+"/Shape.u8").c_str(),128);Det.load((D+"/Detail.u8").c_str(),64);int W=atoi(v[4]),H=atoi(v[5]),nt=c>6?atoi(v[6]):4;
  for(int i=7;i+1<c;i+=2){std::string k=v[i];float x=atof(v[i+1]);if(k=="base")C.BaseM=x;if(k=="puff")C.Puff=x;if(k=="dens")C.Dens=x;if(k=="hmul")C.HMul=x;if(k=="dir")C.DirA=x;if(k=="offe")C.OffE=x;if(k=="offn")C.OffN=x;if(k=="expo")EXPO=x;if(k=="sat")SATU=x;if(k=="mso")MSO=x;if(k=="msc")MSC=x;}
  if(std::string(v[2])=="same"){ // 同一塊 16×16 km 天空：鏡頭在 400 ft 與更高處各看一次。像素腳印照真正距離算（遠就糊），形狀若偷看鏡頭就會對不上
   const int G=160;auto col=[&](float camz,std::vector<float>&o){o.resize(G*G);for(int i=0;i<G*G;i++){float x=10000-8000+(i%G)*100.f,y=-30000+2000+(i/G)*100.f,od=0;float D=sqrtf((x-10000)*(x-10000)+(y+30000)*(y+30000)+(camz-1700)*(camz-1700));for(float z=1100;z<4500;z+=15){float d;od+=dens(float3(x,y,z),max(D*.0015f*1.5f,1.f),&d,nullptr)*15;}o[i]=expf(-od);}};
   std::vector<float>a,b;col(122,a);for(float ft:{1000.f,3000.f,5000.f,7000.f,10000.f,20000.f,30000.f}){col(ft*.3048f,b);double ma=0,mb=0,sa=0,sb=0,sab=0;int fl=0,ca=0,cb=0;for(int i=0;i<G*G;i++){ma+=a[i];mb+=b[i];fl+=fabsf(a[i]-b[i])>.5f;ca+=a[i]<.5f;cb+=b[i]<.5f;}ma/=G*G;mb/=G*G;for(int i=0;i<G*G;i++){sab+=(a[i]-ma)*(b[i]-mb);sa+=(a[i]-ma)*(a[i]-ma);sb+=(b[i]-mb)*(b[i]-mb);}
    printf("%6.0f ft  雲量 %.3f -> %.3f  對調 %.4f  相關 %.4f\n",ft,ca/(float)(G*G),cb/(float)(G*G),fl/(float)(G*G),sab/sqrt(sa*sb));}return 0;}
  FILE*f=fopen(v[2],"r"),*g=std::string(v[3])=="-"?stdout:fopen(v[3],"wb");Cam q;std::vector<float3> im(W*H);std::vector<uint8_t> o8(W*H*3);int fr=0;
  while(fscanf(f,"%f %f %f %f %f %f %f %f",q.v,q.v+1,q.v+2,q.v+3,q.v+4,q.v+5,q.v+6,q.v+7)==8){const float r=.01745329f;float sa=q.v[6]*r,se=q.v[7]*r;sunW=float3(cosf(se)*sinf(sa),cosf(se)*cosf(sa),sinf(se));for(int i=0;i<33;i++)sunLUT[i]=trans(i*500.f,sunW.z);
   {static float ls=-9,lx=1e9,ly=1e9;if(fabsf(ls-sunW.z)>.004f||fabsf(q.v[0]-lx)+fabsf(q.v[1]-ly)>12000){grid(q.v[0],q.v[1],nt);ls=sunW.z;lx=q.v[0];ly=q.v[1];}}
   skyUp=float3(0,0,0);float ws=0;for(int i=0;i<24;i++){float u=(i+.5f)/24,a=i*2.399963f;float3 d=float3(sqrtf(1-u*u)*cosf(a),sqrtf(1-u*u)*sinf(a),u),l,t;air(d,C.BaseM,300000,l,t);skyUp+=l*u;ws+=u;}skyUp*=3.14159f/ws;skyDn=(sunAt(0)*SUNI*sunW.z*.5f+skyUp)*float3(.055f,.075f,.095f)+skyUp*.18f+float3(1,1,1)*(dot(skyUp,float3(.2126f,.7152f,.0722f))*.24f);
   float ya=q.v[3]*r,pi=q.v[4]*r,fl=H/2.f/tanf(q.v[5]*r/2);float3 F=float3(cosf(pi)*sinf(ya),cosf(pi)*cosf(ya),sinf(pi)),Rr=float3(cosf(ya),-sinf(ya),0),U=float3(-sinf(pi)*sinf(ya),-sinf(pi)*cosf(ya),cosf(pi)),O=float3(q.v[0],q.v[1],q.v[2]);
   std::atomic<int> row{0};std::vector<std::thread> th;for(int k=0;k<nt;k++)th.emplace_back([&]{for(int y;(y=row++)<H;)for(int x=0;x<W;x++){float dp;im[y*W+x]=pixel(O,normalize(F*fl+Rr*(x+.5f-W/2.f)+U*(H/2.f-y-.5f)),1/fl,(y*W+x)*2654435761u,&dp);}});for(auto&t:th)t.join();
   for(int i=0;i<W*H;i++){float3 c=im[i]*EXPO;float k[3]={c.x,c.y,c.z};float lm=k[0]*.2126f+k[1]*.7152f+k[2]*.0722f;for(int j=0;j<3;j++){float a=lm+(k[j]-lm)*SATU;a=max(a,0.f);a=a*(2.51f*a+.03f)/(a*(2.43f*a+.59f)+.14f);o8[i*3+j]=(uint8_t)(saturate(powf(saturate(a),1/2.2f))*255+.5f);}}
   fwrite(o8.data(),1,o8.size(),g);fflush(g);fprintf(stderr,"%d ",fr++);}
}
