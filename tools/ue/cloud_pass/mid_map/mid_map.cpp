// 中層雲「哪裡有雲」立體圖（azr.CloudPass.MidMap）離線核對：同一批視線，不用圖、用圖各走一次，比透光、比往太陽的遮光，數讀圖次數。只有中層雲；次數不是毫秒
// 編譯（repo 根目錄）：clang++ -std=c++17 -O3 -march=native -ffast-math -w -DAZR_VOL -pthread -Itools/ue/cloud_pass/mid_tight -Iue/Shaders -Iue/Source tools/ue/cloud_pass/mid_map/mid_map.cpp -o /tmp/mid_map
// 用法：/tmp/mid_map <放 Hi.u8、shape.u8 的資料夾> 太陽高 太陽方位 [俯仰 鏡頭高 m 方位 鏡頭東 m]...
#include <algorithm>
#define AZRH_TIGHT 1.0
#define AZRH_SHARE 1.0
struct float3; static bool OccPt(const float3& m);
#define AZRH_OCC(m) OccPt(m)
#include "pre.inc"
#include <memory>
#include <atomic>
#include <random>
#define LOOP
struct Fake{};
#define AZRM_ARGS const Fake& MT, float HiKind
#define AZRM_PASS MT, HiKind
#define AZRM_TAU(u) (RN+=2, 0.f)
#include "AzrCloudMidTau.ush"
#ifndef AZRQ_PIX
#define AZRQ_PIX 60.0
#endif
static thread_local float NO=0; static float QN(float3 u), QL(float3 u);
#define AZRQ_NEAR(u) QN(u)
#define AZRQ_TEX(u) QL(u)
#include "AzrCloudMidMap.ush"
#include "AzrCloudMidMapBake.ush"
static const float K=1; static float PK; static float3 C, L;
static const int G=512,GZ=16; static std::vector<unsigned char> O(G*G*GZ); static bool USE=false; static thread_local bool PT=false;
static float at(int x,int y,int z){return O[(((z&(GZ-1))*G+(y&(G-1)))*G)+(x&(G-1))];}
static float QN(float3 u){NO++;return at((int)floorf(u.x*G),(int)floorf(u.y*G),(int)floorf(u.z*GZ));}
static float QL(float3 u){NO++;float x=u.x*G-.5f,y=u.y*G-.5f,z=u.z*GZ-.5f;int X=(int)floorf(x),Y=(int)floorf(y),Z=(int)floorf(z);x-=X;y-=Y;z-=Z;float s=0;for(int k=0;k<8;k++)s+=((k&1)?x:1-x)*((k&2)?y:1-y)*((k&4)?z:1-z)*at(X+(k&1),Y+((k>>1)&1),Z+(k>>2));return s;}
static bool OccPt(const float3&m){return !PT||AzrQ_Pt(m);}
struct St{float T=1,seg=0,pas=0,lit=0,hop=0,view=0,vo=0,lr=0,lo=0,over=0,dl=0,lum=0;};
static St ray(float3 d){St s;float T=1,sl=d.z;if(fabsf(sl)<1e-6f)sl=1e-6f;float a=(6500-C.z)/sl,b=(7470-C.z)/sl;if(a>b)std::swap(a,b);a=max(a,0.f);b=min(b,100000.f);if(!(a<b))return s;float t=a;
 for(int it=0;it<4000&&t<b&&T>.02f;it++){float seg=t>20000?192:96,pe=t*PK;seg=max(seg,pe*min(1.f/sqrtf(max(fabsf(sl),1e-4f)),6.f));long r0=RN;
  float hop=500/max(sqrtf(d.x*d.x+d.y*d.y),.2f);float3 c=C+d*(t+.5f*hop);bool h0=AzrHi_MidAny(c.x,c.y,max(500.f,2*pe),K)<.0015f;s.hop+=RN-r0;if(h0){t=min(t+hop,b)+.02f;continue;}
  float te=min(t+seg,b),len=te-t;s.seg++;bool use=USE&&te<AZRQ_FAR&&seg<250&&fabsf(sl)*seg<110;if(t>AZRQ_FAR)s.over++;
  float n0=NO;if(use&&!AzrQ_Seg(C+d*t,C+d*te)){s.vo+=NO-n0;t=te;continue;}
  s.pas++;PT=use;r0=RN;float3 q=C+d*te;AzrHiSeg h=AzrHi_Seg(q,d,te,te*PK,len,len,K);s.view+=RN-r0;s.vo+=NO-n0;
  if(h.Ext>1e-7f){s.lit++;r0=RN;n0=NO;Fake f;float x=AzrMid_Tau(q,q-C,PK,L,false,f,K);s.lr+=RN-r0;s.lo+=NO-n0;float w=T*(1-exp(-h.Ext*len));s.lum+=w*exp(-x);T*=exp(-h.Ext*len);}PT=false;t=te;}s.T=T;return s;}
int main(int,char**v){std::string A=v[1];SH.load(A+"/shape.u8",128);HI.load(A+"/Hi.u8");float el=atof(v[2])*.0174533f,saz=atof(v[3])*.0174533f;L=float3(cosf(el)*sinf(saz),cosf(el)*cosf(saz),sinf(el));float bk=1e9;
 for(int a=4;v[a];a+=4){float pitch=atof(v[a])*.0174533f,vf=30*.0174533f;C=float3(atof(v[a+3]),0,atof(v[a+1]));float az=atof(v[a+2])*.0174533f;PK=2*tanf(vf/2)/1080;
 if(C.x!=bk){bk=C.x;std::atomic<long> R{0};tx::par(G,[&](int y){long r=RN;for(int z=0;z<GZ;z++)for(int x=0;x<G;x++)O[(z*G+y)*G+x]=AzrQ_Bake(F3(x,y,z),F2(C.x,C.y),K)>0;R+=RN-r;});double o=0;for(auto q:O)o+=q;printf("圖：有雲 %.1f%%，算整張讀圖 %.0f 百萬次\n",100*o/O.size(),R/1e6);}
 const int W=96,H=54;std::vector<St>g[2];double S[2][10]={};for(int u=0;u<2;u++){USE=u;g[u].resize(W*H);tx::par(H,[&](int y){for(int x=0;x<W;x++){float U=((x+.5f)/W*2-1)*tanf(vf/2)*16/9,w=(1-(y+.5f)/H*2)*tanf(vf/2);float3 f(cosf(pitch)*cosf(az),cosf(pitch)*sinf(az),sinf(pitch)),up(-sinf(pitch)*cosf(az),-sinf(pitch)*sinf(az),cosf(pitch)),r(sinf(az),-cosf(az),0);g[u][y*W+x]=ray(norm(f+r*U+up*w));}});for(auto&q:g[u]){float z[10]={q.seg,q.pas,q.lit,q.hop,q.view,q.vo,q.lr,q.lo,q.over,0};for(int k=0;k<10;k++)S[u][k]+=z[k]/(W*H);}}
 double e=0,el2=0;float mx=0,ml=0;int nb=0;for(int i=0;i<W*H;i++){float x=fabsf(g[0][i].T-g[1][i].T),y=fabsf(g[0][i].lum-g[1][i].lum);e+=x;el2+=y;mx=max(mx,x);ml=max(ml,y);nb+=x>.005f;}
 printf("俯仰 %s 高 %s 方位 %s：段 %.0f（27 公里外 %.0f）→ 真的算 %.1f，有雲 %.1f｜往前 %.0f → %.0f＋圖 %.0f｜打光 %.0f → %.0f＋圖 %.0f｜透光差 平均 %.6f 最多 %.4f 超過 .005 %d／%d｜亮度差 平均 %.6f 最多 %.4f\n",v[a],v[a+1],v[a+2],S[0][0],S[0][8],S[1][1],S[0][2],S[0][4],S[1][4],S[1][5],S[0][6],S[1][6],S[1][7],e/(W*H),mx,nb,W*H,el2/(W*H),ml);}}
