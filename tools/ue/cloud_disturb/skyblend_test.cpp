// 讀網頁版印出的數字，和 AzrWebSkyBlend.h 逐筆比。由 skyblend_test.sh 編譯
#include "Core/AzrWebSkyBlend.h"
#include <cstdio>
using namespace azrw;
int main(int c,char**v){(void)c;FILE*f=std::fopen(v[1],"r");const WebWeatherLook*W[]={&kWebClear,&kWebCloudy,&kWebStorm};int a,b;double m,e,r[11];double mx=0;int n=0;
while(std::fscanf(f,"%d %d %lf %lf",&a,&b,&m,&e)==4){for(double&x:r)if(std::fscanf(f,"%lf",&x)!=1)return 2;auto L=WebSkyBlendSmoke(*W[a],*W[b],m,e);double g[]={L.sun.r,L.sun.g,L.sun.b,L.amb.r,L.amb.g,L.amb.b,L.fog.r,L.fog.g,L.fog.b,L.fogNear/110000,L.fogFar/110000};r[9]/=110000;r[10]/=110000;for(int i=0;i<11;i++)mx=std::max(mx,std::fabs(g[i]-r[i]));n++;}
std::printf("%d 筆，最大差 %.3g\n",n,mx);return n&&mx<1e-3?0:1;}
