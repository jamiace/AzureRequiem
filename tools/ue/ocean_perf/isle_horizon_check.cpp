// 離線核對：島的倒影改查「山高表」（256×256×128，存稜線多高、多遠、第一塊陸地多遠）和現在最多 80 步的走法、很密的正解三個比。用法見同資料夾 README.md
// 島倒影：原本 80 步的走法、最高值金字塔跳著走、很密的正解，三個比
#include "AzrGroundCore.h"
#include <cstdio>
#include <cmath>
#include <random>
#include <fstream>
#include <vector>
#include <thread>
#include <algorithm>
using namespace azr::ground; using std::max; using std::min;
int N; double X0,Y0,S; std::vector<float> D,H; std::vector<std::vector<float>> M; std::vector<int> MN; long taps;
double DX,DY,DR,DH;
void tap(double x,double y,float&d,float&h){ taps++; double u=(x-X0)/S*N-.5,v=(y-Y0)/S*N-.5; u=min(max(u,0.),N-1.001); v=min(max(v,0.),N-1.001); int i=u,j=v; float a=u-i,b=v-j; auto L=[&](std::vector<float>&q){return (q[j*N+i]*(1-a)+q[j*N+i+1]*a)*(1-b)+(q[(j+1)*N+i]*(1-a)+q[(j+1)*N+i+1]*a)*b;}; d=L(D); h=L(H); }
struct R{float cov,dist,hz;};
float ss(float a,float b,float x){x=min(max((x-a)/(b-a),0.f),1.f);return x*x*(3-2*x);}
R finish(float eb,float tb,float hb,float th,float k,float W){ float ridge=eb+k; if(hb<=0||ridge<=0) return {0,0,0}; float wd=min(W,.6f*ridge); float c=ss(-wd,wd,eb); return {c, th>0?th:tb, th>0?k*th:.94f*hb}; }
bool cull(double x,double y,float dx,float dy,float k,float W,float&a,float&b){ float cx=DX-x,cy=DY-y,al=cx*dx+cy*dy,pe=cx*dy-cy*dx,hh=DR*DR-pe*pe; if(hh<=0)return true; hh=sqrtf(hh); a=max(al-hh,0.f); b=al+hh; return b<=0||(k-W)*max(al-hh,1.f)>=DH; }
R old(double x,double y,float dx,float dy,float k,float W,float J){ float a,b; if(cull(x,y,dx,dy,k,W,a,b))return{0,0,0};
 float kl=max(k-W,.004f),lo=50; float ix=1/(fabsf(dx)>1e-5?dx:1e-5f),iy=1/(fabsf(dy)>1e-5?dy:1e-5f); float ax=(X0+lo-x)*ix,bx=(X0+S-lo-x)*ix,ay=(Y0+lo-y)*iy,by=(Y0+S-lo-y)*iy; float t0=max(max(min(ax,bx),min(ay,by)),0.f),t1=min(min(max(ax,bx),max(ay,by)),1700/kl); if(t1<=t0)return{0,0,0};
 float t=t0,tp=t0,dp=1e4,eb=-k,tb=0,hb=0,th=0; int af=0; for(int i=0;i<80;i++){ float d,h; tap(x+dx*t,y+dy*t,d,h); h=d<0?max(h,0.f):0; if(h>0){float e=h/max(t,1.f)-k,g=k*t-h; if(e>eb){eb=e;tb=t;hb=h;} if(th<=0&&g<0)th=max(tp+(t-tp)*min(max(dp/max(dp-g,1e-3f),0.f),1.f),1.f); dp=max(g,0.f);} else dp=k*t; if(eb>=W)break; if(th>0&&++af>20)break; tp=t; float st=(45+.012f*t)*(.8f+.4f*J)*(th>0?1.6f:1); t+=d>0?max(d*.95f,st):max((kl*t-h)*.9f,st); if(t>t1)break; }
 return finish(eb,tb,hb,th,k,W); }
R ref(double x,double y,float dx,float dy,float k,float W){ float a,b; if(cull(x,y,dx,dy,k,W,a,b))return{0,0,0}; float eb=-k,tb=0,hb=0,th=0; for(float t=max(a,1.f);t<b;t+=8){float d,h;tap(x+dx*t,y+dy*t,d,h);h=d<0?max(h,0.f):0;if(h>0){float e=h/t-k;if(e>eb){eb=e;tb=t;hb=h;}if(th<=0&&e>0)th=t;}} return finish(eb,tb,hb,th,k,W); }

// 山高表：海上每格 × 每個方位，存稜線多高（正切）和多遠
int G,A; double HX0,HY0,HS; std::vector<float> RT,TB,TS; int STEPS=5; float qz(float v){ if(v<=0)return 0; int e; float m=frexpf(v,&e); return ldexpf(roundf(m*128)/128,e);} 
void bake(int g,int a,double size){ G=g;A=a;HS=size;HX0=DX-size/2;HY0=DY-size/2; RT.assign(size_t(g)*g*a,0);TB=RT;TS=RT; double cs=size/g; auto job=[&](int th){ for(int j=th;j<g;j+=4)for(int i=0;i<g;i++){ double x=HX0+(i+.5)*cs,y=HY0+(j+.5)*cs; for(int q=0;q<a;q++){ float ph=6.2831853f*(q+.5f)/a,dx=cosf(ph),dy=sinf(ph); float cx=DX-x,cy=DY-y,al=cx*dx+cy*dy,pe=cx*dy-cy*dx,hh=DR*DR-pe*pe; if(hh<=0)continue; hh=sqrtf(hh); float t=max(al-hh,60.f),b=al+hh,r=0,tb=0,ts=0; for(;t<b;t+=max(38.f,.008f*t)){ double u=(x+dx*t-X0)/S*N-.5,v=(y+dy*t-Y0)/S*N-.5; if(u<0||v<0||u>=N-1||v>=N-1)continue; int I=u,J=v; float a_=u-I,b_=v-J; if(D[J*N+I]>=0)continue; if(ts==0)ts=t; float h=(H[J*N+I]*(1-a_)+H[J*N+I+1]*a_)*(1-b_)+(H[(J+1)*N+I]*(1-a_)+H[(J+1)*N+I+1]*a_)*b_; if(h/t>r){r=h/t;tb=t;} } size_t k=(size_t(q)*g+j)*g+i; RT[k]=qz(r);TB[k]=qz(tb);TS[k]=qz(ts); } } }; std::vector<std::thread>T; for(int k=0;k<4;k++)T.emplace_back(job,k); for(auto&t:T)t.join(); }
float tri(std::vector<float>&V,double x,double y,float ph){ double u=min(max((x-HX0)/HS*G-.5,0.),G-1.001),v=min(max((y-HY0)/HS*G-.5,0.),G-1.001),w=ph/6.2831853*A-.5; w-=floor(w/A)*A; int i=u,j=v,k=w; float a=u-i,b=v-j,c=w-k; float r=0; for(int z=0;z<2;z++){ size_t o=size_t((k+z)%A)*G*G; r+=((V[o+j*G+i]*(1-a)+V[o+j*G+i+1]*a)*(1-b)+(V[o+(j+1)*G+i]*(1-a)+V[o+(j+1)*G+i+1]*a)*b)*(z?c:1-c);} return r; }
int REF=0;
R pyr(double x,double y,float dx,float dy,float k,float W,float J,int*trunc){ float a,b; if(cull(x,y,dx,dy,k,W,a,b))return{0,0,0};
 // 表外面：沿著光線推到表的邊再查
 float ix=1/(fabsf(dx)>1e-5?dx:1e-5f),iy=1/(fabsf(dy)>1e-5?dy:1e-5f),in=HS*.5-HS/G; float s0=max(max(float((DX-x)*ix-in*fabsf(ix)),float((DY-y)*iy-in*fabsf(iy))),0.f);
 double ex=x+dx*s0,ey=y+dy*s0; taps++; float ph=atan2f(dy,dx); if(ph<0)ph+=6.2831853f; float r=tri(RT,ex,ey,ph),tb=tri(TB,ex,ey,ph),ts=tri(TS,ex,ey,ph); if(r<=0)return{0,0,0}; r*=tb/(tb+s0); tb+=s0; ts+=s0;
 float e=r-k,th=0; R f=finish(e,tb,r*tb,0,k,W); if(f.cov<=0)return f; if(e>0){ float lo=ts*.95f,hi=tb; for(int i=0;i<STEPS;i++){ float m=.5f*(lo+hi),d,h; tap(x+dx*m,y+dy*m,d,h); if(d<0&&h>k*m)hi=m;else lo=m; } th=hi; }
 return finish(e,tb,r*tb,th,k,W); }
int main(int c,char**v){ Heightfield hf; std::ifstream f(v[1],std::ios::binary); std::vector<uint8_t> b((std::istreambuf_iterator<char>(f)),{}); std::string e; bool ok=hf.Load(b.data(),b.size(),&e); if(!ok){puts("no hf");return 1;}
 int isl=c>2?atoi(v[2]):0; ShoreParams p; ShoreField F=BuildShoreField(hf,isl,isl,p); N=F.n;X0=F.x0Cm/100;Y0=F.y0Cm/100;S=F.sizeCm/100;DX=F.discX;DY=F.discY;DR=F.discR;DH=F.discH; D.resize(N*N);H.resize(N*N); for(int i=0;i<N*N;i++){D[i]=F.rgba[i*4];H[i]=-F.rgba[i*4+1];}
 printf("格 %.1f m、島半徑 %.0f、最高 %.0f\n",S/N,DR,DH);

 for(int cfg=0;cfg<2;cfg++){ double sz[]={48000,64000}; bake(256,128,sz[cfg]); printf("== 表 256×256×128、寬 %.0f km\n",sz[cfg]/1000);
 std::mt19937 g(3); std::uniform_real_distribution<float>U(0,1); std::normal_distribution<float>G(0,1);
 for(float alt:{122.f,914.f}) for(float off:{500.f,2000.f,6000.f,15000.f,30000.f}){ // 鏡頭在島外 off 公尺，朝島看
  long to=0,tn=0,tr=0;int hn=0,ho=0,hm=0; int n=0,act=0,trunc=0,big=0,bigo=0; double so=0,sn=0,eo=0,en=0,mo=0,mn=0; long waveo=0,waven=0; 
  for(int w=0;w<250;w++){ float az=6.2831853f*U(g); double cx=DX+cosf(az)*(DR+off),cy=DY+sinf(az)*(DR+off); float yaw=az+3.14159f+(U(g)-.5f)*1.0f, pit=-U(g)*.3f-.002f; long mxo=0,mxn=0; bool any=false;
   for(int q=0;q<32;q++){ float ya=yaw+(q%8)*.002f,pi=pit-(q/8)*.002f,t=-alt/tanf(pi); if(t>60000)continue; double x=cx+cosf(ya)*t,y=cy+sinf(ya)*t; float d,h; if(x>X0&&x<X0+S&&y>Y0&&y<Y0+S){tap(x,y,d,h);if(d<20)continue;}
    float sl=.06f*G(g),s2=.06f*G(g); float up=tanf(atanf(-tanf(pi))+2*sl); up=fabsf(up); float ra=ya+2*s2*0.5f; float far=ss(900,3000,t); float W=.09f*(1-far)+far*(.025f+.07f*.35f); float J=U(g); float dx=cosf(ra),dy=sinf(ra);
    taps=0; R o=old(x,y,dx,dy,up,W,J); long a1=taps; taps=0; R m=pyr(x,y,dx,dy,up,W,J,&trunc); long a2=taps; taps=0; R r=ref(x,y,dx,dy,up,W); if(taps){act++;any=true;} to+=a1;tn+=a2;mxo=max(mxo,a1);mxn=max(mxn,a2);n++; float d1=fabsf(o.cov-r.cov),d2=fabsf(m.cov-r.cov);eo+=d1;en+=d2;bigo+=d1>.1; if(r.cov>.3){ hn++; ho+=fabsf(o.dist-r.dist)/r.dist>.15; hm+=fabsf(m.dist-r.dist)/r.dist>.15; }big+=d2>.1; }
   if(any){waveo+=mxo;waven+=mxn;tr++;} }
  printf("高 %5.0f 離島 %6.0f：要找的 %4.0f%%；讀圖/像素 %5.1f → %5.1f；一批最慢 %5.1f → %5.1f；蓋住程度差正解 平均 %.4f → %.4f，差>.1 %.2f%% → %.2f%%；打中的位置差>15%% %.1f%% → %.1f%%\n",alt,off,100.*act/max(n,1),(double)to/max(act,1),(double)tn/max(act,1),(double)waveo/max(tr,1l),(double)waven/max(tr,1l),eo/max(act,1),en/max(act,1),100.*bigo/max(act,1),100.*big/max(act,1),100.*ho/max(hn,1),100.*hm/max(hn,1)); }
}}
