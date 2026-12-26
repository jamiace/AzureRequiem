// 離線數 azr.CloudPass.Thin 少走幾圈、少取幾點、少打幾次光，透光和平均距離差多少。911 m 雲底下八個方向，和最細的走法比。用法：thin <有 S、V、D、K、shape .u8 的資料夾>
//   剩幾成＝照讀圖次數猜的比重（一圈 1.5、雲面 6、平均濃度 2、打光 50、淡的打光 25），不是毫秒。打光次數用「光學厚度 .25 或走滿一段」估，和著色器裡照擋光分層的次數相近、不完全一樣
#include "../../../tools/ue/cloud_vol/tex.h"
#include <random>
#include <mutex>
#include <atomic>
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
static float LKK(); static float Lim(float pix,float soft,int v){ if(v==0) return 57+.36f*(5+soft); return 36+LKK()+12*(1-smoothstep(.8f,1.6f,pix))+.7f*max(pix-8,0); }
static thread_local uint32_t hs=1; static float hash_(){ hs=hs*1664525u+1013904223u; return .01f+.98f*((hs>>8)/16777216.f); }

static int NM=0; static float TD=300,SD=60,LG=120,LT=.16f,XR=.05f,SB=-8,DE=.3f; static int KEEP=0; static float MS=0,OR=.92f,LK2=0,SKK=1.5f;
struct Q{int it=0,sf=0,mn=0,li=0,lt=0; float T=1,dep=0;};
static float Mean(float s,float den,float pix){ float a=smoothstep(.0f,.8f,den),p=clamp((pix-1)/2.f,0.f,1.f); float A=lerp(5.5f,lerp(45.f,32.f,p),a)*(1),c=lerp(22.f,lerp(9.f,23.f,p),a),w=lerp(20.f,15.f,a); return .001f*A/(1+exp(-1.7f*(s-c)/w)); }
static Q march(float3 d,float K,float cs,int V){ Q r; float pk=K*clamp(cs,.6f,1); float2 top=Below(d,700+4608),bot=Below(d,700); const bool ref=V==0;
 float gk=1,t=0,tMax=190000,wt=0,ws=0,gt=0,gl=0,gT=0,thin=0; bool fine=false; const float StepK=ref?.5f:SKK;
 auto flush=[&](){ if(gt>1e-6f){ if(gt*r.T<.02f||(NM&&thin>TD&&gt<.2f)) r.lt++; else r.li++; } gt=gl=gT=0; };
 float Tr=1; 
 for(;r.it<6000;r.it++){ if(t>=tMax||r.T<(ref?.003f:.02f)) break; float p=t+.01f+t*1e-6f; float te=1e9; for(float e:{top.x,top.y,bot.x,bot.y}) if(top.x<=top.y||bot.x<=bot.y) if(e>p) te=min(te,e); bool in=p>top.x&&p<top.y&&!(p>bot.x&&p<bot.y); if(!in){ if(te>=1e9) break; t=max(te,p)+.02f; continue; } te=min(te,tMax);
  float3 m=At(d,t); float pix=t*pk,s=AzrVol_Dist(m,pix,0),soft=AzrVol_Soft(pix),lim=ref?57+.36f*(5+soft):36+12*(1-smoothstep(.8f,1.6f,pix))+.7f*max(pix-8,0)-LK2,skip=-s-lim;
  float ds0=max(3.f,.22f*(5+soft))*StepK, ds=ds0*gk*(ref?1:clamp(.4f/r.T,1.f,4.f));
  if(skip>0){ gk=1; fine=false; t+=max(max(skip*OR,ds),MS*smoothstep(150.f,600.f,t)); if(!KEEP||gt>.1f||t-gT/max(gt,1e-9f)>max(300.f,.06f*t)) flush(); continue; }
  if(NM&&thin>TD&&!fine){ float len=min(max(SD,ds0*2),te-t); if(len<ds0*1.5f){fine=true;continue;} float tq=t+hash_()*len; float3 q=At(d,tq); float pq=tq*pk,sq=AzrVol_Dist(q,pq,0),de=AzrVol_Den(q,pq,0); r.mn++; float x=Mean(sq,de,pq)*len; 
   if(de>DE&&(sq>SB||x>XR)||x>.3f){ fine=true; continue; } float o=r.T; gt+=x; gT+=x*tq; gl+=len; r.T*=exp(-x); wt+=(o-r.T)*tq; ws+=o-r.T; t+=len; thin+=len; if(gt>=.4f/max(o,.05f)||(gl>=LG&&gt>=LT)||gl>=4*LG) flush(); continue; }
  float len=min(ds,te-t),tq=t+hash_()*len; float3 q=At(d,tq); float pq=tq*pk,sq=AzrVol_Dist(q,pq,0); float2 f=AzrVol_FineP(q,sq,pq,0); r.sf++; float x=AzrVol_Ext(f.x,AzrVol_Soft(pq),q.z,AzrVol_Den(q,pq,0),f.y)*AzrVol_NearFade(tq)*len;
  if(!ref&&gk>1.01f&&x>.05f){ gk=1; continue; } float o=r.T; gt+=x; gT+=x*tq; if(x>1e-6)gl+=len; r.T*=exp(-x); wt+=(o-r.T)*tq; ws+=o-r.T; if(x<.02f*len) thin+=len; if(fine&&sq<SB-10) fine=false;
  if(!ref&&t>300&&f.x<-20&&sq<0) len=max(len,min(.5f*(-f.x-10),40.f));
  gk=!ref&&t>150?clamp(gk*min(.06f/max(x,1e-5f),1.6f),1.f,2.f):1; t+=len;
  bool L= NM? gt>=.4f/max(o,.05f)||(gl>=LG&&gt>=LT)||gl>=4*LG : gt>=.4f/max(o,.05f)||(gl>=max(12.f,2*ds)&&gt>=.16f)||gl>=max(120.f,2*ds); if(L) flush(); }
 flush(); r.dep=ws>0?wt/ws:0; if(!ref){ float c=(1-r.T)/.98f; r.T=max(r.T-.02f*c*c,0.f);} return r; }

int main(int argc,char**argv){ std::string d=argv[1]; VS.load(d+"/S.u8",2048,64,1); SH.load(d+"/shape.u8",128); VV.loadV(d);
 struct W{float yaw,pit;}; std::vector<W> vs; for(int k=0;k<8;k++) vs.push_back({k*45.f,k&1?8.f:-3.f});
 const int st=12,nx=160,ny=90; struct P{const char*n;int nm;float td,sd,lg,lt,xr;int keep;float ms=0,orr=.92,lk=0,sk=1.5;}; P ps[]={{"最細",0,0},{"現在",0,0},{"基",1,300,60,240,.25,.05,1,0},{"跳至少12",1,300,60,240,.25,.05,1,12},{"跳至少25",1,300,60,240,.25,.05,1,25},{"跳至少25 放鬆1.1",1,300,60,240,.25,.05,1,25,1.1},{"範圍-10 25",1,300,60,240,.25,.05,1,25,.92,10},{"範圍-20 25",1,300,60,240,.25,.05,1,25,.92,20},{"25 -10 步2",1,300,60,240,.25,.05,1,25,1,10,2},{"25 -10 步3",1,300,60,240,.25,.05,1,25,1,10,3},{"100m 25 -10 步2",1,100,60,240,.25,.05,1,25,1,10,2}};
 std::vector<std::vector<Q>> ref(8); double c0=0; int z=0;
 for(auto&P0:ps){ NM=P0.nm;TD=P0.td;SD=P0.sd;LG=P0.lg;LT=P0.lt;XR=P0.xr;KEEP=P0.keep;MS=P0.ms;OR=P0.orr;LK2=P0.lk;SKK=P0.sk; double it=0,sf=0,mn=0,li=0,lt=0,e=0,sg=0,big=0,dd=0,n=0;
  for(int vi=0;vi<8;vi++){ auto w=vs[vi]; Cam=F3(-359,1593,911); float y=w.yaw*M_PI/180,p=w.pit*M_PI/180; float3 F=F3(sinf(y)*cosf(p),cosf(y)*cosf(p),sinf(p)),Rt=F3(cosf(y),-sinf(y),0),Up=F3(-sinf(y)*sinf(p),-cosf(y)*sinf(p),cosf(p)); float tn=tanf(45*M_PI/360),K=2*tn/1080; std::vector<Q> r(nx*ny);
   par(ny,[&](int j){ for(int i=0;i<nx;i++){ float X=((i*st+4)*2.f/1920-1)*tn*1920/1080,Y=(1-(j*st+4)*2.f/1080)*tn; float3 dd=normalize(F+Rt*X+Up*Y); hs=j*7919+i*104729+vi; Q a; int NS=z?2:1; Q sum; sum.T=0; for(int k=0;k<NS;k++){ a=march(dd,K,dot(dd,F),z); sum.T+=a.T/NS; sum.dep+=a.dep/NS; sum.it+=a.it;sum.sf+=a.sf;sum.mn+=a.mn;sum.li+=a.li;sum.lt+=a.lt; } r[j*nx+i]=sum; } });
   if(!z) ref[vi]=r; double NS=z?2:1; for(int i=0;i<nx*ny;i++){ auto&q=r[i]; it+=q.it/NS; sf+=q.sf/NS; mn+=q.mn/NS; li+=q.li/NS; lt+=q.lt/NS; float x=q.T-ref[vi][i].T; e+=fabs(x); sg+=x; big+=fabs(x)>.05; dd+=(1-ref[vi][i].T)*fabs(q.dep-ref[vi][i].dep)/max(50.f,ref[vi][i].dep);} n+=nx*ny; }
  double C=(1.5*it+6*sf+2*mn+50*li+25*lt)/n; if(z==1)c0=C; printf("%-18s 圈%.0f 面%.1f 平均%.1f 光%.2f 淡光%.2f 剩%3.0f%% 差%.4f 偏%+.4f >.05 %.4f 距離%.4f\n",P0.n,it/n,sf/n,mn/n,li/n,lt/n,c0?100*C/c0:0,e/n,sg/n,big/n,dd/n); fflush(stdout); z++; } }
