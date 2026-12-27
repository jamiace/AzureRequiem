// 數一格 1920×1080 裡，海面網格讓顯示卡重複算幾次（2×2 一組，三角形越小浪費越多）。沒算浪的起伏。
// g++ -O2 -std=c++17 -Iue/Source/AzrWeather/Ground tools/ue/ocean_perf/overdraw.cpp ue/Source/AzrWeather/Ground/AzrGroundCore.cpp -o od
// od 高度m 俯角 垂直視角 中間半寬 格距 圈(0/1) 外圈倍數 [細方格半寬] [5 km 外倍數] [外包幾層] [外圈每邊最少幾格]。azr.OceanMesh 0＝1600 8 0 1.08；1＝1600 8 1 1.08；2＝1600 8 1 1.16 800 1.4；3＝1600 8 1 3 400 3 2 12
#include "AzrGroundCore.h"
#include <cstdio>
#include <cmath>
#include <cstdlib>
#include <algorithm>
using namespace azr::ground;
int main(int c,char**v){ // 高度m 俯角deg vfov 中間半寬 格距 rings growth
 double H=atof(v[1]),P=atof(v[2])*M_PI/180,F=540/tan(atof(v[3])*M_PI/360); OceanGridParams p; p.innerHalfM=atof(v[4]);p.stepM=atof(v[5]);p.rings=atoi(v[6]);p.growth=atof(v[7]);if(c>8)p.fineHalfM=atof(v[8]);if(c>9)p.farGrowth=atof(v[9]);if(c>10)p.coarseLevels=atoi(v[10]);if(c>11)p.minSide=atoi(v[11]);
 OceanMesh m=BuildOcean(p); double cp=cos(P),sp=sin(P); double quads=0,px=0,tris=0; double band[12][2]={};
 double yaw=0.3,cy=cos(yaw),sy=sin(yaw);
 size_t N=m.pos.size()/3; std::vector<double> X(N),Y(N),W(N);
 for(size_t i=0;i<N;i++){double x=m.pos[3*i]/100.,y=m.pos[3*i+1]/100.; double f=x*cy+y*sy,r=-x*sy+y*cy,z=-H; W[i]=f*cp+z*sp; double u=-f*sp+z*cp; X[i]=960+F*r/W[i];Y[i]=540-F*u/W[i];}
 for(size_t t=0;t+2<m.idx.size();t+=3){ int a=m.idx[t],b=m.idx[t+1],d=m.idx[t+2]; if(W[a]<1||W[b]<1||W[d]<1)continue; 
  double x0=std::min({X[a],X[b],X[d]}),x1=std::max({X[a],X[b],X[d]}),y0=std::min({Y[a],Y[b],Y[d]}),y1=std::max({Y[a],Y[b],Y[d]}); if(x1<0||x0>1920||y1<0||y0>1080)continue; tris++;
  int qx0=std::max(0,(int)floor(x0/2)),qx1=std::min(959,(int)floor(x1/2)),qy0=std::max(0,(int)floor(y0/2)),qy1=std::min(539,(int)floor(y1/2));
  double ar=(X[b]-X[a])*(Y[d]-Y[a])-(Y[b]-Y[a])*(X[d]-X[a]); if(ar==0)continue; double s=ar>0?1:-1;
  auto in=[&](double x,double y){return s*((X[b]-X[a])*(y-Y[a])-(Y[b]-Y[a])*(x-X[a]))>=0&&s*((X[d]-X[b])*(y-Y[b])-(Y[d]-Y[b])*(x-X[b]))>0&&s*((X[a]-X[d])*(y-Y[d])-(Y[a]-Y[d])*(x-X[d]))>=0;};
  for(int qy=qy0;qy<=qy1;qy++)for(int qx=qx0;qx<=qx1;qx++){int k=0;for(int e=0;e<4;e++)k+=in(qx*2+(e&1)+.5,qy*2+(e>>1)+.5); if(k){quads++;px+=k;int B=qy*2/90;band[B][0]+=4;band[B][1]+=k;}}}
 printf("細%.0f H %.0f 俯%.0f 半寬%.0f 格%.0f 圈%d 倍%.2f：頂點 %zu 畫面內三角 %.0fk 海像素 %.0fk 重複 %.2f  每90列:",p.fineHalfM,H,atof(v[2]),p.innerHalfM,p.stepM,p.rings,p.growth,N,tris/1e3,px/1e3,4*quads/px);for(auto&b:band)if(b[1]>0)printf(" %.2f",b[0]/b[1]);puts("");}
