#define main old_main
#include "render.cpp"
#undef main
template<class A,class B,class C> float clamp(A a,B b,C c){return a<b?b:a>c?c:a;}
#include "AzrSeaShadow.ush"
#include <random>
// 編譯：clang++ -DAZR_VOL -pthread -std=c++17 -O3 -march=native -ffast-math -I../../../ue/Shaders -I. sea_photon.cpp -o sea_photon
// 用法：sea_photon <往太陽的方向 東 北 上> <幾顆光子> <有 S.u8、V.u8、shape.u8 的資料夾> <輸出開頭>；輸出 290×290 格的 _sun.f32、_sky.f32（各兩層：直達、散射）、_tau.f32
// 量海面在雲影裡真正收到幾成光（AzrSeaShadow.ush 的 AzrSea_Through 就是照這個配的）。
// 光子：從雲頂往下打，雲不吸光；記每 150 m 一格海面收到多少（太陽直射+雲散射、天空兩種）
int main(int c,char**v){ std::string a=v[5], o0=v[6]; VS.load(a+"/S.u8",2048,64,1); VV.loadV(a); SH.load(a+"/shape.u8",128);
 float3 L=float3(atof(v[1]),atof(v[2]),atof(v[3])); double M=atof(v[4]); 
 const int N=1024,Z=64; const float D=87100.f/2048,H=32,X0=-5000,Y0=-50000; std::vector<float> E((size_t)N*N*Z);
 tx::par(N,[&](int y){for(int x=0;x<N;x++)for(int z=0;z<Z;z++){auto m=F3(X0+(x+.5f)*D,Y0+(y+.5f)*D,700+(z+.5f)*H);float d=AzrVol_Dist(m,40.f,0);float e=0;if(d>-60){auto g=AzrVol_FineP(m,d,40.f,0);e=AzrVol_Ext(g.x,40.f,m.z,AzrVol_Den(m,40.f,0),g.y);}E[((size_t)y*N+x)*Z+z]=e;}});
 float mx=0;double mean=0;for(float e:E){mx=std::max(mx,e);mean+=e;}printf("最大消光 %.4f 平均 %.5f\n",mx,mean/E.size());
 const float W=N*D; const int G=290; const float g=.85f, CELL=W/G; 
 for(int mode=0;mode<2;mode++){ std::vector<std::vector<float>> dir(64,std::vector<float>(G*G)),dif=dir; tx::par(64,[&](int t){std::mt19937 r(t+100*mode+1);std::uniform_real_distribution<float>U(0,1); long n=(long)(M/64); for(long i=0;i<n;i++){float x=U(r)*W,y=U(r)*W,z=2748;float dx,dy,dz; if(!mode){dx=-L.x;dy=-L.y;dz=-L.z;}else{float u=U(r),p=6.2832f*U(r);dz=-sqrt(1-u);dx=sqrt(u)*cos(p);dy=sqrt(u)*sin(p);} bool sc=false; float wt=1;
   for(int k=0;k<200000;k++){ if(z>=2748&&dz>0)break; float s; if(z<=700&&dz<0){ s=z/-dz; x+=dx*s;y+=dy*s; float gx=x-W*floor(x/W),gy=y-W*floor(y/W); int I=std::min(G-1,int(gx/CELL)),J=std::min(G-1,int(gy/CELL)); (sc?dif:dir)[t][J*G+I]+=wt; wt*=.06f; if(U(r)>.2f)break; wt*=5; float u=U(r),p=6.2832f*U(r);dz=sqrt(1-u);dx=sqrt(u)*cos(p);dy=sqrt(u)*sin(p); z=0; s=701/dz; x+=dx*s;y+=dy*s;z=701; sc=true; continue;}
     s=-log(1-U(r))/mx; x+=dx*s;y+=dy*s;z+=dz*s; if(z<700||z>=2748){ if(z<700&&dz<0){float b=(z-700)/dz;x-=dx*b;y-=dy*b;z=700;} continue;}
     int ix=int(floor(x/D))&(N-1),iy=int(floor(y/D))&(N-1),iz=std::min(Z-1,int((z-700)/H)); if(U(r)*mx>E[((size_t)iy*N+ix)*Z+iz])continue; sc=true;
     float q=(1-g*g)/(1-g+2*g*U(r)),ct=(1+g*g-q*q)/(2*g),st=sqrt(std::max(0.f,1-ct*ct)),p=6.2832f*U(r); float a1=dx,b1=dy,c1=dz; float w2=sqrt(std::max(1e-8f,1-c1*c1)); if(w2<1e-3f){dx=st*cos(p);dy=st*sin(p);dz=ct*(c1>0?1:-1);}else{dx=st*(a1*c1*cos(p)-b1*sin(p))/w2+a1*ct;dy=st*(b1*c1*cos(p)+a1*sin(p))/w2+b1*ct;dz=-st*cos(p)*w2+c1*ct;} } } });
   std::vector<float> o(G*G*2); double nn=double(long(M/64))*64/(G*G); for(int t=0;t<64;t++)for(int i=0;i<G*G;i++){o[i]+=dir[t][i]/nn;o[G*G+i]+=dif[t][i]/nn;} tx::wr(o0+(mode?"_sky.f32":"_sun.f32"),o); double p=0,q=0;for(int i=0;i<G*G;i++){p+=o[i];q+=o[G*G+i];}printf("%s 直達 %.3f 散射 %.3f\n",mode?"天空":"太陽",p/G/G,q/G/G);fflush(stdout);}
 std::vector<float> tau(G*G); tx::par(G,[&](int j){for(int i=0;i<G;i++)tau[j*G+i]=AzrSea_Tau(F3(X0+(i+.5f)*CELL,Y0+(j+.5f)*CELL,0.f),L,0);}); tx::wr(o0+"_tau.f32",tau); }
