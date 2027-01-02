#include "../ground_hlsl_shim.h"
#include <vector>
#include <cstdio>
#include <cstdlib>
#include <thread>
#include <random>
#include <atomic>
const int Q=128; static std::vector<float> G;
static void bake(){ G.resize(Q*Q*Q); std::mt19937 g(5); std::uniform_real_distribution<float> u(0,1);
 auto layer=[&](int n,float amp){ std::vector<float3> c(n*n*n); for(auto&v:c) v=float3(u(g),u(g),u(g)); std::vector<std::thread> T; for(int k=0;k<4;k++) T.emplace_back([&,k]{ for(int z=k*Q/4;z<(k+1)*Q/4;z++)for(int y=0;y<Q;y++)for(int x=0;x<Q;x++){ float3 p((x+.5f)/Q*n,(y+.5f)/Q*n,(z+.5f)/Q*n); int ix=p.x,iy=p.y,iz=p.z; float m=9; for(int a=-1;a<2;a++)for(int b=-1;b<2;b++)for(int d=-1;d<2;d++){ float3 q=c[((iz+a+n)%n*n+(iy+b+n)%n)*n+(ix+d+n)%n]; float3 e(ix+d+q.x-p.x,iy+b+q.y-p.y,iz+a+q.z-p.z); m=std::min(m,dot(e,e)); } G[(z*Q+y)*Q+x]+=amp*(1-std::min(1.f,m)); } }); for(auto&t:T)t.join(); };
 layer(6,.72f); layer(13,.28f); }
inline float NvNoise(float3 p){ p=p*float(Q); float fx=std::floor(p.x),fy=std::floor(p.y),fz=std::floor(p.z); int x=int(fx)&(Q-1),y=int(fy)&(Q-1),z=int(fz)&(Q-1),X=(x+1)&(Q-1),Y=(y+1)&(Q-1),Z=(z+1)&(Q-1); fx=p.x-fx;fy=p.y-fy;fz=p.z-fz; auto g=[&](int a,int b,int c){return G[(c*Q+b)*Q+a];}; return lerp(lerp(lerp(g(x,y,z),g(X,y,z),fx),lerp(g(x,Y,z),g(X,Y,z),fx),fy),lerp(lerp(g(x,y,Z),g(X,y,Z),fx),lerp(g(x,Y,Z),g(X,Y,Z),fx),fy),fz);}
#include "x.ush"
static float sm(float x){x=saturate(x);return x*x*(3-2*x);}
#include "params.h"
int main(int c,char**v){ // prev out.ppm t W H camAlt dist el az
 bake(); float t=atof(v[2]); int W=atoi(v[3]),Hh=atoi(v[4]); float cz=atof(v[5]),dist=atof(v[6]),el=atof(v[7])*.0174533f,az=atof(v[8])*.0174533f,pit=atof(v[9])*.0174533f,fov=c>10?atof(v[10]):70;
 FNv N=Params(t,1.5f); const float yw=getenv("YAW")?atof(getenv("YAW"))*.0174533f:0.f,cy=std::cos(yw),sy0=std::sin(yw);      /* YAW：鏡頭往右轉幾度（爆心就偏到左邊） */ float3 sun(std::sin(az)*std::cos(el),std::cos(az)*std::cos(el),std::sin(el)); float3 eye(0,-dist,cz); FNvLight L=Light(el,sun,t); if(getenv("NOEXP")) t=99;
 std::vector<unsigned char> o(W*Hh*3); std::atomic<int> row(0); std::vector<std::thread> T; std::atomic<long> steps(0); for(int k=0;k<4;k++)T.emplace_back([&]{ int y; while((y=row++)<Hh) for(int x=0;x<W;x++){ float f=std::tan(fov*.5f*.0174533f); float sx=(2*(x+.5f)/W-1)*f,sy=(1-2*(y+.5f)/Hh)*f*Hh/W; float3 d(sx,std::cos(pit)-sy*std::sin(pit),std::sin(pit)+sy*std::cos(pit)); { const float cx=d.x*cy+d.y*sy0,dy=-d.x*sy0+d.y*cy; d.x=cx; d.y=dy; } d=d*(1/length(d));
  float tmax=d.z<-1e-4f?-eye.z/d.z:200; float3 bg=Back(d,eye,tmax,L); int n=0; FNvOut R=NvMarch(N,L,eye,d,tmax,n); steps+=n; float3 col=bg*R.T+R.C; col=col*Expo(t); col=Tone(col); o[(y*W+x)*3]=col.x;o[(y*W+x)*3+1]=col.y;o[(y*W+x)*3+2]=col.z; } }); for(auto&q:T)q.join();
 FILE*f=fopen(v[1],"wb"); fprintf(f,"P6 %d %d 255\n",W,Hh); fwrite(o.data(),1,o.size(),f); fclose(f); fprintf(stderr,"t %.1f steps/px %.1f\n",t,double(steps)/(W*Hh)); }
