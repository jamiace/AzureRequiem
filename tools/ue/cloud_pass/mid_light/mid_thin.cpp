// 中層雲往太陽取樣少取幾點（azr.CloudPass.MidThin）：空戰最貴 8 個機位，沿真正的視線走，比亮度。標準＝近處 60 段。真正的著色器檔當 C++ 編譯
// 編譯（repo 根目錄）：clang++ -std=c++17 -O3 -march=native -ffast-math -w -DAZR_VOL -pthread -DAZRH_PTS=5 -DAZRH_CILITE=1.0 -DAZRH_TIGHT=1.0 -DAZRH_SHARE=1.0 -Itools/ue/cloud_pass/mid_tight -Iue/Shaders -Iue/Source tools/ue/cloud_pass/mid_light/mid_thin.cpp -o /tmp/mid_thin
// 用法：mid_thin <放 shape.u8、Hi.u8、Hi2.u8 的資料夾> tools/ue/cloud_pass/mid_map/battle_poses.txt <分布 1、2、3>。沒算低雲擋住、有雲才算；正午只比直射光
// 「新」＝少取幾段但遠的每段照讀 4 點；「新一點」＝每段只讀 1 點（採用的）。THIN 門檻、N3 段數。
// 12-30 試過沒採用：遠處那張圖已經夠厚（P0=6 加相函數那條門檻）就只取 2 段，分布 2 誤差變 1.7～2.1 倍，分布 1、3 又只有 1～7% 的點碰得到
#include "pre.inc"
#include <algorithm>
#include <atomic>
#include <array>
#include <memory>
#include <cstdlib>
#define LOOP
#define AZRM_COUNT
struct MidTex; static float midTau(const MidTex&, float3); static thread_local bool gTail=true;
#define AZRM_ARGS const MidTex& MT, float HiKind
#define AZRM_PASS MT, HiKind
#define AZRM_TAU(u) midTau(MT, u)
#include "AzrCloudMidTau.ush"
// 立體圖：要到才算、算過就記著（整張四百多萬格不用全算）。中心搬到離鏡頭最近的那一圈，和遊戲一樣
struct MidTex { float HiKind; float3 L; float2 Cam; std::vector<std::atomic<float>> v; std::atomic<long> Cells{0}, Gated{0}; int nz;
	MidTex(float K, float3 l, float2 c) : HiKind(K), L(l), Cam(c), v(size_t(512) * 512 * int(AzrMid_Depth(K))), nz(int(AzrMid_Depth(K))) { for (auto& a : v) a = -1; }
	float at(int x, int y, int z) { x &= 511; y &= 511; std::atomic<float>& c = v[(size_t(z) * 512 + y) * 512 + x]; float r = c; if (r >= 0) return r; const int k = AzrMid_Lays(HiKind) > 1 && z >= 28 ? 1 : 0; const AzrMidLay Y = AzrMid_Lay(k, HiKind);
		float2 u{(x + .5f) / 512, (y + .5f) / 512}, uc = AzrMid_ToUv(Cam.x, Cam.y, Y); u.x += roundf(uc.x - u.x); u.y += roundf(uc.y - u.y); r = AzrMid_Bake(k, u, z - Y.z.x + .5f, L, 400, HiKind); c = r; Cells++; Gated += r == 0; return r; } };
static float midTau(const MidTex& C, float3 u) { MidTex& T = const_cast<MidTex&>(C); float x = (u.x - floorf(u.x)) * 512 - .5f, y = (u.y - floorf(u.y)) * 512 - .5f, z = u.z * T.nz - .5f; int X = floorf(x), Y = floorf(y), Z = floorf(z); float r = 0; for (int c = 0; c < 8; c++) { int i = c & 1, j = c >> 1 & 1, k = c >> 2; float w = (i ? x - X : 1 - x + X) * (j ? y - Y : 1 - y + Y) * (k ? z - Z : 1 - z + Z); if (w > 1e-4f) r += w * T.at(X + i, Y + j, std::min(std::max(Z + k, 0), T.nz - 1)); } return r; }

static float PK; static float3 C; static int ONE=0;
struct Got{float e,tail;long r;int far;};
// n 段、tail＝先讀好的遠處；one＝每段只讀一點
static float Near(float3 m,float3 L,float3 rel,float K,int n,bool one,bool&out){const float Nr=AzrMid_Near(L),lo=AzrHi_Lo(K),hi=AzrHi_Hi(K),D=AzrMid_D(L),R=min(Nr,(hi-m.z)/max(L.z,.005f));float e=0;out=R<Nr;
 for(int i=0;i<n;i++){float a=float(i)/n,b=float(i+1)/n,h=R*.5f*(a*a+b*b),run=R*(b*b-a*a);float3 q=m+L*h+AzrVol_Cone(L,h,D);if(q.z>hi||q.z<lo-200){out=true;return e;}
  float3 r=rel+L*h;float px=max(length(r)*PK,min(h*.03f,(float)AZRV_VOX));e+=(one?AzrHi_LightExt(q,L,100,px,K):AzrHi_LightExt(q,L,run,px,K))*run;}return e;}
static float Tail(float3 m,float3 L,const MidTex&T,float K){float3 q=m+L*AzrMid_Near(L);float e=AzrMid_Tail(0,q,L,T,K);if(AzrMid_Lays(K)>1)e+=AzrMid_Tail(1,q,L,T,K);return e;}
static float phase(float c){auto hg=[&](float g){float d=1+g*g-2*g*c;return (1-g*g)/(12.566371f*d*sqrtf(d));};return hg(.852f)+(hg(-.46f)-hg(.852f))*.096f;}
static float P0=1e9; static std::atomic<int> BAD{0}; static float THIN=.06f; static int N2=2,N3=4;
struct Px{double lum[4]={},w=0,rd[3]={},n=0,deep=0,thin=0,ex=0,errp[3]={},mx[3]={};};      // lum：0 標準（60 段）、1 現在、2 新、3 新而且每段一點
static Px ray(float3 d,float3 L,const MidTex&MT,float K,float el){Px s;float T=1;float sl=d.z;if(fabsf(sl)<1e-6f)sl=1e-6f;const float cs=dot(d,L),ph=phase(cs);
 const float a0=(AzrHi_Lo(K)-C.z)/sl,e0=(AzrHi_Hi(K)-C.z)/sl;float a=max(min(a0,e0),0.f),e=min(max(a0,e0),60000.f);if(!(a<e))return s;float t=a;const int NT=K>1.5f&&K<2.5f?2:1;
 auto Lum=[&](float tau){return el>20?ph*exp(-tau)+.0f:AzrVolSun_MidLit(cs,ph,tau,L.z);};
 for(int it=0;it<6000&&t<e&&T>.02f;it++){float pe=t*PK,seg=t>20000?192:96;seg=max(seg,pe*min(1.f/sqrtf(max(fabsf(sl),1e-4f)),6.f));float hop=500/max(sqrtf(d.x*d.x+d.y*d.y),.2f);float3 c=C+d*(t+.5f*hop);
  if(AzrHi_MidAny(c.x,c.y,max(500.f,2*pe),K)<.0015f){t=min(t+hop,e)+.02f;continue;}
  float te=min(t+seg,e),len=te-t;if(len<.01f){t=te+.02f;continue;}float3 q=C+d*te;AzrHiSeg h=AzrHi_Seg(q,d,te,te*PK,len,len,K);float A=1-exp(-h.Ext*len);
  if(h.Ext>1e-7f){float3 rel=q-C;float w=T*A;bool o;float tail=Tail(q,L,MT,K);long r0=RN;float cur=Near(q,L,rel,K,6,false,o);long rc=RN-r0;float tc=cur+(o?0:tail);rc+=o?0:2*NT;
   float ref=Near(q,L,rel,K,60,true,o);float tr=ref+(o?0:tail);
   bool can=(AzrHi_Hi(K)-q.z)/max(L.z,.005f)>=AzrMid_Near(L);bool dp=can&&tail>P0+logf(max(ph*12.566371f,1.f)),th=w<THIN;int n=dp?N2:th?N3:6;
   float tn[2];long rn[2];for(int v=0;v<2;v++){r0=RN;float x=Near(q,L,rel,K,n,v==1&&n<6,o);rn[v]=RN-r0+(can?2*NT:0);tn[v]=x+(o?0:tail);}
   {float g=AzrMid_Tau(q,rel,PK,L,th&&N3==4,MT,K);if(!dp&&(N3==4||!th)&&fabsf(g-(th?tn[1]:tn[0]))>1e-3f*(1+g))BAD++;}      // 遊戲真正用的那支函式要一樣
   float l[4]={Lum(tr),Lum(tc),Lum(tn[0]),Lum(tn[1])};for(int k=0;k<4;k++)s.lum[k]+=w*l[k];for(int k=0;k<3;k++){double x=fabs(l[k+1]-l[0]);s.errp[k]+=w*x;s.mx[k]=std::max(s.mx[k],w*x);}s.w+=w;s.rd[0]+=rc;s.rd[1]+=rn[0];s.rd[2]+=rn[1];s.n++;s.deep+=dp;s.thin+=th;s.ex+=dp||th;}
  T*=1-A;t=te;}
 return s;}
int main(int,char**v){const std::string A=v[1];SH.load(A+"/shape.u8",128);HI.load(A+"/Hi.u8");HI2.load(A+"/Hi2.u8");PK=2*tanf(15*.0174533f)/1080;if(getenv("P0"))P0=atof(getenv("P0"));if(getenv("THIN"))THIN=atof(getenv("THIN"));if(getenv("N2"))N2=atoi(getenv("N2"));if(getenv("N3"))N3=atoi(getenv("N3"));
 std::vector<std::array<float,9>> PS;{FILE*f=fopen(v[2],"r");std::array<float,9> p;while(PS.size()<8&&fscanf(f,"%f%f%f%f%f%f%f%f%f",&p[0],&p[1],&p[2],&p[3],&p[4],&p[5],&p[6],&p[7],&p[8])==9)PS.push_back(p);fclose(f);}
 const int W=24,H=14;const float K=atof(v[3]);
 for(float el:{5.f,10.f,60.f}){const float az=240*.0174533f,ee=el*.0174533f;const float3 L(cosf(ee)*sinf(az),cosf(ee)*cosf(az),sinf(ee));Px S;double pe[3]={},px[3]={},np=0,lm=0;
  for(auto&p:PS){C=float3(p[0],p[1],p[2]);MidTex MT(K,L,float2{C.x,C.y});float3 F=norm(float3(p[3],p[4],p[5])),U=float3(p[6],p[7],p[8]);U=norm(U-F*dot(U,F));float3 R(F.y*U.z-F.z*U.y,F.z*U.x-F.x*U.z,F.x*U.y-F.y*U.x);std::vector<Px>g(W*H);
   tx::par(H,[&](int y){for(int x=0;x<W;x++){float u=((x+.5f)/W*2-1)*tanf(15*.0174533f)*16/9,w=(1-(y+.5f)/H*2)*tanf(15*.0174533f);g[y*W+x]=ray(norm(F+R*u+U*w),L,MT,K,el);}});
   for(auto&q:g){if(q.n==0)continue;np++;lm+=q.lum[0];for(int k=0;k<3;k++){double x=fabs(q.lum[k+1]-q.lum[0]);pe[k]+=x;px[k]=std::max(px[k],x);S.errp[k]+=q.errp[k];S.rd[k]+=q.rd[k];}S.n+=q.n;S.deep+=q.deep;S.thin+=q.thin;S.ex+=q.ex;}}
  if(!np){printf("分布 %.0f 太陽 %.0f：沒有中層雲\n",K,el);continue;}
  printf("分布 %.0f 太陽 %2.0f 度：過門檻 %.0f%%、佔畫面不到 6%% %.0f%%、任一 %.0f%%｜每點亮度平均 %.4f｜視線亮度誤差 平均 現在 %.2f%% 新 %.2f%% 新一點 %.2f%%；最大 %.1f%% %.1f%% %.1f%%｜倍數 %.2f %.2f｜每點讀 %.1f → %.1f → %.1f（%.2f、%.2f）\n",K,el,100*S.deep/S.n,100*S.thin/S.n,100*S.ex/S.n,lm/np,100*pe[0]/lm,100*pe[1]/lm,100*pe[2]/lm,100*px[0]*np/lm,100*px[1]*np/lm,100*px[2]*np/lm,pe[1]/pe[0],pe[2]/pe[0],S.rd[0]/S.n,S.rd[1]/S.n,S.rd[2]/S.n,S.rd[1]/S.rd[0],S.rd[2]/S.rd[0]);fflush(stdout);}
 printf("和遊戲那支函式不一樣的點：%d\n",(int)BAD);}
