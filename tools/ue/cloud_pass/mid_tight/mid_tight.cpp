// 中層雲「先看高度」（azr.CloudPass.MidTight）離線核對：同一批視線開、關各走一次，比透光、往太陽的遮光，並數讀圖次數。只數上層雲，低雲、風、核爆推雲都沒算；次數不是毫秒
// 編譯（repo 根目錄）：clang++ -std=c++17 -O3 -march=native -ffast-math -w -DAZR_VOL -pthread -Itools/ue/cloud_pass/mid_tight -Iue/Shaders -Iue/Source tools/ue/cloud_pass/mid_tight/mid_tight.cpp -o /tmp/mid_tight
// 用法：/tmp/mid_tight <放 Hi.u8、shape.u8 的資料夾> 太陽高 俯仰 直向視角 鏡頭東（m） 太陽方位。先印關、再印開
static thread_local float TI=0; static float TG=0;
#define AZRH_TIGHT TI
#include "pre.inc"
#include <memory>
#include <atomic>
#include <random>
#define LOOP
#define AZRM_COUNT
struct Fake{}; 
#define AZRM_ARGS const Fake& MT, float HiKind
#define AZRM_PASS MT, HiKind
#define AZRM_TAU(u) (RN+=2, 0.f)
#include "AzrCloudMidTau.ush"
static const float K=1; static float PK; static float3 C, L;
static float Old(float3 m,float3 rel){float D=AzrMid_D(L),R=min(D,(AzrHi_Hi(K)-m.z)/max(L.z,.005f)),e=0;for(int i=0;i<16;i++){float a=i/16.f,b=(i+1)/16.f,h=R*.5f*(a*a+b*b),run=R*(b*b-a*a);float3 q=m+L*h+AzrVol_Cone(L,h,D);if(q.z>AzrHi_Hi(K)||q.z<AzrHi_Lo(K)-200)break;e+=AzrHi_LightExt(q,L,run,max(length(rel+L*h)*PK,min(h*.03f,AZRV_VOX)),K)*run;}return e;}
struct St{float T=1;float od=0,odm=0;int nd=0;float seg=0,lit=0,view=0,lo=0,ln=0,ci=0;};
static St ray(float3 d){TI=TG;St s;float T=1;float sl=d.z;
 auto go=[&](float z0,float z1,bool mid){ if(fabsf(sl)<1e-6f) sl=1e-6f; float a=(z0-C.z)/sl,b=(z1-C.z)/sl; if(a>b)std::swap(a,b); a=max(a,0.f); b=min(b,mid?60000.f:107000.f); if(!(a<b))return; float t=a;
  for(int it=0;it<4000&&t<b&&T>.02f;it++){ float seg=t>20000?192:96; float pe=t*PK; seg=max(seg,pe*min(1.f/sqrtf(max(fabsf(sl),1e-4f)),6.f)); long r0=RN; float3 m=C+d*t;
   if(mid){float hop=500/max(sqrtf(d.x*d.x+d.y*d.y),.2f);float3 c=C+d*(t+.5f*hop); if(AzrHi_MidAny(c.x,c.y,max(500.f,2*pe),K)<.0015f){t=min(t+hop,b)+.02f;s.view+=RN-r0;continue;}}
   float te=min(t+seg,b),len=te-t;float3 q=C+d*te; AzrHiSeg h=AzrHi_Seg(q,d,te,te*PK,len,len,K); (mid?s.view:s.ci)+=RN-r0; s.seg++;
   if(h.Ext>1e-7f){ if(mid){s.lit++;long r1=RN;{TI=0;long z=RN;float a=Old(q,q-C);TI=TG;RN=z;float b=Old(q,q-C);float e=fabsf(exp(-a)-exp(-b));s.od+=e;s.odm=max(s.odm,e);}s.lo+=RN-r1;r1=RN;Fake f;AzrMid_Tau(q,q-C,PK,L,false,f,K);s.ln+=RN-r1;} T*=exp(-h.Ext*len);s.T=T;} t=te;}};
 if(sl>0){go(AZRH_MID0,AZRH_MID1,true);go(AZRH_CI0,AZRH_CI1,false);} return s;}
int main(int,char**v){std::string A=v[1];SH.load(A+"/shape.u8",128);HI.load(A+"/Hi.u8");float el=atof(v[2]),pitch=atof(v[3])*.0174533f,vf=atof(v[4])*.0174533f;C=float3(atof(v[5]),0,6004);float saz=atof(v[6])*.0174533f;L=float3(cosf(el*.0174533f)*sinf(saz),cosf(el*.0174533f)*cosf(saz),sinf(el*.0174533f));PK=2*tanf(vf/2)/1080;
 const int W=48,H=54; std::vector<St> keep; for(TG=0;TG<2;TG++){TI=TG;std::vector<St>g(W*H);tx::par(H,[&](int y){for(int x=0;x<W;x++){float u=((x+.5f)/W*2-1)*tanf(vf/2)*16/9,w=(1-(y+.5f)/H*2)*tanf(vf/2);float3 f(cosf(pitch),0,sinf(pitch)),up(-sinf(pitch),0,cosf(pitch)),r(0,-1,0);g[y*W+x]=ray(norm(f+r*u+up*w));}});
 for(int b=0;b<6;b++){St s;float mx=0,mn=0;for(int y=b*9;y<b*9+9;y++)for(int x=0;x<W;x++){auto&q=g[y*W+x];s.seg+=q.seg;s.lit+=q.lit;s.view+=q.view;s.lo+=q.lo;s.ln+=q.ln;s.ci+=q.ci;mx=max(mx,q.view+q.lo+q.ci);mn=max(mn,q.view+q.ln+q.ci);}float n=9*W;printf("rows %4d-%4d seg %6.1f lit %5.1f | mid view %7.0f  light now %7.0f -> cache %6.0f | cirrus %7.0f | max/ray %7.0f -> %7.0f\n",b*180,b*180+180,s.seg/n,s.lit/n,s.view/n,s.lo/n,s.ln/n,s.ci/n,mx,mn);}
 if(TG<.5f)keep=g;else{double e=0;float mx=0,lm=0;for(int k=0;k<W*H;k++){float x=fabsf(g[k].T-keep[k].T);e+=x;mx=max(mx,x);lm=max(lm,g[k].odm);}printf("透光差 平均 %.6f 最多 %.6f；往太陽直射差 最多 %.6f\n",e/(W*H),mx,lm);}}}
