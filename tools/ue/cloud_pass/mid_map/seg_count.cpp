// 上層雲一段一段走：中層、卷雲各幾段，27 公里內外、有雲沒雲、各讀幾次圖。視線、步子照 AzrCloudPass.usf 的上層雲那一段；沒算低雲擋住、海、飛機
// 編譯（repo 根目錄）：clang++ -std=c++17 -O3 -march=native -ffast-math -w -DAZR_VOL -pthread -Itools/ue/cloud_pass/mid_tight -Iue/Shaders -Iue/Source tools/ue/cloud_pass/mid_map/seg_count.cpp -o /tmp/seg_count
// 用法：seg_count <放 Hi.u8、shape.u8 的資料夾> 機位檔（每行：東 北 高 前xyz 上xyz；空戰最貴 12 個在 battle_poses.txt） 遠雲圈交接距離 m（60000） [細圖水平幾格 高幾格 一格每邊取幾點]
//   JUMP=1 照 azr.CloudPass.CiJump 跳；JUMP=2 再逐段回頭驗有沒有跳錯。每條視線的透光寫到 /tmp/seg/T*.gray（float32），兩份相減看畫面有沒有變
//   細圖＝12-30 試過沒採用：一格只省約 8% 讀圖，要多 16 MB 和一直補圖
#include <algorithm>
#define AZRH_TIGHT 1.0
#define AZRH_SHARE 1.0
struct float3; static bool OccPt(const float3& m);
#define AZRH_OCC(m) OccPt(m)
#include "pre.inc"
#include <memory>
#include <atomic>
#include <cstdlib>
struct Fake{};
#define LOOP
#define AZRM_ARGS const Fake& MT, float HiKind
#define AZRM_PASS MT, HiKind
#define AZRM_TAU(u) (RN+=2, 0.f)
#include "AzrCloudMidTau.ush"
static thread_local float NO=0; static float QN(float3 u), QL(float3 u);
#define AZRQ_NEAR(u) QN(u)
#define AZRQ_TEX(u) QL(u)
#ifndef AZRQ_PIX
#define AZRQ_PIX 60.0
#endif
#include "AzrCloudMidMap.ush"
#include "AzrCloudMidMapBake.ush"
static const float K=1; static float PK; static float3 C;
static const int G=512,GZ=16; static std::vector<unsigned char> O(G*G*GZ); static thread_local bool PT=false; static const float NFR=8;
static float at(int x,int y,int z){z=std::min(std::max(z,0),GZ-1);return O[((z*G+(y&(G-1)))*G)+(x&(G-1))];}
static float QN(float3 u){NO++;return at((int)floorf(u.x*G),(int)floorf(u.y*G),(int)floorf(u.z*GZ));}
static float QL(float3 u){NO++;float x=u.x*G-.5f,y=u.y*G-.5f,z=u.z*GZ-.5f;int X=(int)floorf(x),Y=(int)floorf(y),Z=(int)floorf(z);x-=X;y-=Y;z-=Z;float s=0;for(int k=0;k<8;k++)s+=((k&1)?x:1-x)*((k&2)?y:1-y)*((k&4)?z:1-z)*at(X+(k&1),Y+((k>>1)&1),Z+(k>>2));return s;}

// 細圖：一格 64 公里／FN × 970／FZ 公尺，用到才算、算過記著。0＝還沒算、1＝沒有、2＝有
static float FE_=getenv("EXT")?atof(getenv("EXT")):1.3f; static int PTM=getenv("PTM")?atoi(getenv("PTM")):1,CHK=getenv("CHK")?atoi(getenv("CHK")):8; static int FN=0,FZ=0,FP=2; static std::vector<std::atomic<unsigned char>> FO; static thread_local long FR=0; static std::atomic<long> FB{0};
static bool Fine(const float3&m){FR++;NO++;float2 u=AzrQ_Uv(F2(m.x,m.y));int x=(int)floorf(u.x*FN),y=(int)floorf(u.y*FN),z=std::min(std::max((int)floorf((m.z-AZRQ_Z0)/AZRQ_H*FZ),0),FZ-1);size_t i=((size_t)z*FN+(y&(FN-1)))*FN+(x&(FN-1));unsigned char c=FO[i];if(c)return c==2;
 long r0=RN;float n0=NO;bool pt=PT;PT=false;bool h=false;for(int k=0;k<FP*FP*FP&&!h;k++){float a=k%FP,b=(k/FP)%FP,e=k/(FP*FP);float2 p=AzrQ_At(F2((x+.5f+((a+.5f)/FP-.5f)*FE_)/FN,(y+.5f+((b+.5f)/FP-.5f)*FE_)/FN));float3 q(p.x,p.y,AZRQ_Z0+(z+.5f+((e+.5f)/FP-.5f)*FE_)*AZRQ_H/FZ);h=AzrHi_MidExt(q,5,0,K)>0||AzrHi_MidExt(q,60,20,K)>0;}
 FB++;PT=pt;RN=r0;NO=n0;FO[i]=h?2:1;return h;}
static bool OccPt(const float3&m){if(!PT)return true;if(!AzrQ_Pt(m))return false;return !FN||!PTM||Fine(m);}
// 每類：段數、讀圖
enum{HOP,MAPOUT,NE,NC,FE,FC,NOMAP_E,NOMAP_C,FINE,CIH,CIE,CIC,JMP,NK}; static const char*Nm[NK]={"中層：糊圖說沒有","中層：MidMap 說沒有","中層 27 公里內、照樣算了卻沒雲","中層 27 公里內、有雲","中層 27 公里外、沒雲","中層 27 公里外、有雲","中層 27 公里內但太斜或步子大不能用圖、沒雲","同左、有雲","中層：細圖說沒有","卷雲：高度碰不到","卷雲：算了沒雲","卷雲：有雲","卷雲：一次走完的段"}; static int JUMP=getenv("JUMP")?atoi(getenv("JUMP")):0; static thread_local int JN=0; static std::atomic<long> BAD{0};
struct St{float n[NK]={},r[NK]={},T=1;};
static St ray(float3 d,float RING){St s;float T=1;float sl=d.z;if(fabsf(sl)<1e-6f)sl=1e-6f;
 auto band=[&](float lo,float hi,float mx,int b){float a=(lo-C.z)/sl,e=(hi-C.z)/sl;if(a>e)std::swap(a,e);a=max(a,0.f);e=min(e,mx);if(!(a<e))return;float t=a;
  for(int it=0;it<6000&&t<e&&T>.02f;it++){float3 m=C+d*t;float pe=t*PK,seg=t>20000?192:96;seg=max(seg,pe*min(1.f/sqrtf(max(fabsf(sl),1e-4f)),6.f));long r0=RN;float n0=NO;
   if(b==1){float hop=500/max(sqrtf(d.x*d.x+d.y*d.y),.2f);float3 c=C+d*(t+.5f*hop);bool h0=AzrHi_MidAny(c.x,c.y,max(500.f,2*pe),K)<.0015f;s.r[HOP]+=RN-r0;if(h0){s.n[HOP]++;t=min(t+hop,e)+.02f;continue;}}
   else{float r=hi4(F2(m.x/118000+.4,m.y/118000+.1),5).w-.5f,z1=10650+700*r,z2=12250+800*r,zl=min(m.z,m.z+sl*seg)-20,zh=max(m.z,m.z+sl*seg)+20;s.r[CIH]+=RN-r0;if((zh<z1-170||zl>z1+170)&&(zh<z2-210||zl>z2+210)){s.n[CIH]++;t=min(t+seg,e)+.02f;if(JUMP){const float wob=.11f*sqrtf(d.x*d.x+d.y*d.y),g=min(m.z-21>z1+170?(m.z-21-z1-170)/max(wob-sl,1e-6f):(z1-171-m.z-20)/max(wob+sl,1e-6f),m.z-21>z2+210?(m.z-21-z2-210)/max(wob-sl,1e-6f):(z2-211-m.z-20)/max(wob+sl,1e-6f)),tGo=t-seg+g-.02f,pk=min(1.f/sqrtf(max(fabsf(sl),1e-4f)),6.f);
     for(int j=0;j<512;j++){float go=max(t>20000?192.f:96.f,t*PK*pk);if(t>=e||t+go>tGo)break;s.n[JMP]++;JN=std::max(JN,j+1);if(JUMP==2){float3 c=C+d*t;long r9=RN;float r=hi4(F2(c.x/118000+.4,c.y/118000+.1),5).w-.5f,a=10650+700*r,b=12250+800*r,L=min(c.z,c.z+sl*go)-20,H=max(c.z,c.z+sl*go)+20;RN=r9;if(!((H<a-170||L>a+170)&&(H<b-210||L>b+210)))BAD++;}t=min(t+go,e)+.02f;}}continue;}}
   float te=min(t+seg,e),len=te-t;if(len<.01f){t=te+.02f;continue;}bool use=b==1&&te<AZRQ_FAR&&seg<250&&fabsf(sl)*seg<110;r0=RN;n0=NO;
   if(use&&!AzrQ_Seg(m,C+d*te)){s.n[MAPOUT]++;s.r[MAPOUT]+=NO-n0;t=te;continue;}
   float3 q=C+d*te;if(use&&FN){bool any=false;long f0=FR;for(int j=0;j<CHK;j++)any|=Fine(q-d*(len*(1-(j+.5f)/CHK)));FR=f0;if(!any){s.n[FINE]++;s.r[FINE]+=NO-n0;t=te;continue;}}PT=use;AzrHiSeg h=AzrHi_Seg(q,d,te,te*PK,len,len,K);PT=false;bool c=h.Ext>1e-7f;int k=b==2?(c?CIC:CIE):use?(c?NC:NE):te<AZRQ_FAR?(c?NOMAP_C:NOMAP_E):(c?FC:FE);s.n[k]++;s.r[k]+=RN-r0+NO-n0;T*=exp(-h.Ext*len);t=te;}};
 if(C.z<8500){band(6500,7470,RING,1);band(9900,13600,107000,2);}else{band(9900,13600,107000,2);band(6500,7470,RING,1);}s.T=T;return s;}
int main(int,char**v){std::string A=v[1];SH.load(A+"/shape.u8",128);HI.load(A+"/Hi.u8");PK=2*tanf(15*.0174533f)/1080;float p[9];FILE*f=fopen(v[2],"r");double Sn[NK]={},Sr[NK]={};int np=0;
 const int W=48,H=27;std::vector<unsigned char>I;std::vector<float>TT;
 if(v[4]){FN=atoi(v[4]);FZ=atoi(v[5]);FP=atoi(v[6]);FO=std::vector<std::atomic<unsigned char>>((size_t)FN*FN*FZ);}while(fscanf(f,"%f%f%f%f%f%f%f%f%f",p,p+1,p+2,p+3,p+4,p+5,p+6,p+7,p+8)==9){C=float3(p[0],p[1],p[2]);if(FN)for(auto&o:FO)o=0;tx::par(G,[&](int y){for(int z=0;z<GZ;z++)for(int x=0;x<G;x++)O[(z*G+y)*G+x]=AzrQ_Bake(F3(x,y,z),F2(C.x,C.y),K)>0;});
  float3 F=norm(float3(p[3],p[4],p[5])),U=float3(p[6],p[7],p[8]);U=norm(U-F*dot(U,F));float3 R(F.y*U.z-F.z*U.y,F.z*U.x-F.x*U.z,F.x*U.y-F.y*U.x);std::vector<St>g(W*H);
  tx::par(H,[&](int y){for(int x=0;x<W;x++){float u=((x+.5f)/W*2-1)*tanf(15*.0174533f)*16/9,w=(1-(y+.5f)/H*2)*tanf(15*.0174533f);g[y*W+x]=ray(norm(F+R*u+U*w),atof(v[3]));}});
  double n[NK]={},r[NK]={};for(auto&q:g)for(int k=0;k<NK;k++){n[k]+=q.n[k]/(W*H);r[k]+=q.r[k]/(W*H);}printf("%d\t",np);for(int k=0;k<NK;k++)printf("%.1f/%.0f\t",n[k],r[k]);puts("");fflush(stdout);for(int k=0;k<NK;k++){Sn[k]+=n[k];Sr[k]+=r[k];}np++;for(auto&q:g)I.push_back(q.T*255),TT.push_back(q.T);}
 for(int k=0;k<NK;k++)printf("%s：%.1f 段，讀 %.0f 次\n",Nm[k],Sn[k]/np,Sr[k]/np);FILE*o=fopen((std::string("/tmp/seg/T")+(getenv("TAG")?getenv("TAG"):"")+(v[4]?v[4]:"0")+".gray").c_str(),"wb");printf("算了 %ld 格，跳錯 %ld 段\n",(long)FB,(long)BAD);fwrite(TT.data(),4,TT.size(),o);}
