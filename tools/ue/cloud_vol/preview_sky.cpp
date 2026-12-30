// 編譯：g++ -O3 -march=native -fopenmp preview_sky.cpp -o pv。灰階只看雲的形狀，不是遊戲畫面；不含細節雜訊、不含海平線假雲
// 快看形狀：pv S.u8 up(m) out.ppm E N zft yaw [E N zft yaw ...]  每張 400x224 直排
#include <cstdio>
#include <cstdlib>
#include <cmath>
#include <vector>
#include <algorithm>
using namespace std; static vector<unsigned char> S(64u*2048*2048); static double UP;
static float sm(double E,double N,double z){ double dx=E-30000,dy=N-14000,u=((dx*-.907044+dy*.421036)/87100+.5),v=((dx*.421036+dy*.907044)/87100+.8); u=(u-floor(u))*2048-.5+2048; v=(v-floor(v))*2048-.5+2048; double k=(z-UP-700)/72-.5; if(k<-.5||k>63)return -200; k=max(k,0.); int a=u,b=v,c=k,c1=min(c+1,63); float fu=u-a,fv=v-b,fk=k-c; auto g=[&](int c,int b,int a){return (float)S[(size_t(c)<<22)|(size_t(b&2047)<<11)|(a&2047)];}; auto l=[&](int c){return (g(c,b,a)*(1-fu)+g(c,b,a+1)*fu)*(1-fv)+(g(c,b+1,a)*(1-fu)+g(c,b+1,a+1)*fu)*fv;}; return ((l(c)*(1-fk)+l(c1)*fk)/255)*640-384; }
int main(int n,char**a){ FILE*f=fopen(a[1],"rb"); if(fread(S.data(),1,S.size(),f)){} fclose(f); UP=atof(a[2]); int m=(n-4)/4,W=400,H=224; vector<unsigned char> o(W*H*m*3);
 #pragma omp parallel for schedule(dynamic) collapse(2)
 for(int s=0;s<m;s++)for(int y=0;y<H;y++)for(int x=0;x<W;x++){ double E=atof(a[4+s*4]),N=atof(a[5+s*4]),z=atof(a[6+s*4])*.3048,w=atof(a[7+s*4])*M_PI/180,p=3*M_PI/180,F=H/2/tan(22.5*M_PI/180); double X=(x+.5-W/2)/F,Y=(H/2-y-.5)/F; double fw=cos(p)-Y*sin(p),dz=sin(p)+Y*cos(p),L=sqrt(fw*fw+X*X+dz*dz); double de=(fw*sin(w)+X*cos(w))/L,dn=(fw*cos(w)-X*sin(w))/L; dz/=L; unsigned char*q=&o[(size_t(s)*H*W+y*W+x)*3]; double t=0; bool hit=false; q[0]=70+dz*-40;q[1]=110+dz*-40;q[2]=170; if(dz<0){q[0]=20;q[1]=50;q[2]=100;} while(t<45000){ double zz=z+dz*t; if(zz<0||(dz>0&&zz>UP+700+64*72))break; float d=sm(E+de*t,N+dn*t,zz); if(d>0){hit=true;break;} t+=max(12.,min(-d*.6,150.)); }
  if(hit){ double e=20,x0=E+de*t,y0=N+dn*t,z0=z+dz*t; double gx=sm(x0-e,y0,z0)-sm(x0+e,y0,z0),gy=sm(x0,y0-e,z0)-sm(x0,y0+e,z0),gz=sm(x0,y0,z0-e)-sm(x0,y0,z0+e),l=sqrt(gx*gx+gy*gy+gz*gz)+1e-6; double b=.55+.3*gz/l+.2*(-gy*.6-gx*.5)/l,h=1-exp(-t/40000); int c=max(0.,min(255.,b*255*(1-h)+150*h)); q[0]=q[1]=q[2]=c; } }
 f=fopen(a[3],"wb"); fprintf(f,"P6 %d %d 255\n",W,H*m); fwrite(o.data(),1,o.size(),f); fclose(f); }
