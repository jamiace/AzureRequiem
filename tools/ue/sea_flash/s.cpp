// 爆炸照海的離線對照：左＝照抄網頁版式子（像沙地），右＝AzrOceanV2.ush 的 AzrV2_PointLight。g++ -O2 s.cpp -o s；./s 1 a.ppm、./s 2 b.ppm 4（最後＝浪放陡幾倍）。浪是假的，只看樣子；第 6～8 個數＝亮暗拉開的次方、從哪裡開始亮、最亮（現在的著色器：./s 3 c.ppm 4 230 1 3 .8 2.4）
#include <cmath>
#include <cstdio>
#include <vector>
#include <random>
#include <algorithm>
using namespace std; struct V{double x,y,z;}; V operator+(V a,V b){return{a.x+b.x,a.y+b.y,a.z+b.z};}V operator*(V a,double s){return{a.x*s,a.y*s,a.z*s};}double dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}V nrm(V a){return a*(1/sqrt(dot(a,a)));}
struct W{double kx,ky,s,p,L;}; vector<W> w;
double film(double x){ x*=.9; return min(1.0,(x*(2.51*x+.03))/(x*(2.43*x+.59)+.14)); }
int main(int c,char**v){int mode=atoi(v[1]);double GA=c>5?atof(v[5]):1;double PP=c>6?atof(v[6]):0,KN=c>7?atof(v[7]):.5,TOP=c>8?atof(v[8]):1.8;double K=c>3?atof(v[3]):4; mt19937 g(5);uniform_real_distribution<double>U(0,1);
 for(int i=0;i<90;i++){double L=2.0*pow(90,U(g)),a=(U(g)+U(g)-1)*1.3+.6,k=6.2832/L; double sl=.02*(L>30?1.0:.8);w.push_back({k*cos(a),k*sin(a),sl*1.2,U(g)*6.28,L});}
 int X=640,Y=360; vector<unsigned char>o(X*Y*3); double cz=c>4?atof(v[4]):230; V cam{0,0,cz},ex{1300,0,230};
 for(int j=0;j<Y;j++)for(int i=0;i<X;i++){double C[3]={0,0,0};int S=9;for(int s=0;s<S;s++){double px=((i+(s%3+.5)/3)/X-.5)*2*.9,py=(.5-(j+(s/3+.5)/3)/Y)*2*.5-.12;V d=nrm({1,px,py});double col[3];
   if(d.z>-.002){col[0]=.05;col[1]=.07;col[2]=.16;}
   else{double t=-cam.z/d.z;V P=cam+d*t;double foot=t*.0015/max(.02,-d.z);double nx=0,ny=0,lost=0;for(auto&q:w){double f=exp(-pow(foot/q.L*1.2,2));lost+=.5*q.s*q.s*(1-f*f);if(f<.01)continue;double cs=cos(q.kx*P.x+q.ky*P.y+q.p)*q.s*f;double k=hypot(q.kx,q.ky);nx-=q.kx/k*cs;ny-=q.ky/k*cs;}
    V N=nrm({nx,ny,1}),Ve=d*-1;V D=ex+P*-1;double d2=dot(D,D);D=D*(1/sqrt(d2));double q=max(0.0,1-pow(sqrt(d2)/9000,4));double k=2.5e6*3*q*q/d2*.3183; double cc[3]={1,.69,.376};
    double fres=.02+.98*pow(1-max(0.0,dot(N,Ve)),5);col[0]=.004+fres*.03;col[1]=.007+fres*.045;col[2]=.02+fres*.12;
    if(mode<2){V H=nrm({N.x*.5,N.y*.5,.5+.5*N.z});double df=max(dot(N,D),0.0)*.3,sp=pow(max(0.0,dot(Ve,H*(2*dot(D,H))+D*-1)),30)*2;
     for(int z=0;z<3;z++)col[z]+=cc[z]*k*(df/(1+k*df/.4)+sp/(1+k*sp/2));}
else if(mode==3){double v=.5*lost+.0004;double sg=K*sqrt(v);V M=nrm({N.x*K,N.y*K,N.z});V H=nrm({M.x*.5,M.y*.5,.5+.5*M.z});
     double x=dot(M,D)-D.z*.6,wd=.8*sg*sqrt(1-D.z*D.z)*M.z+.03,f=.5*(x+sqrt(x*x+wd*wd));double pw=1/(1/30.+sg*sg);
     double sp=pow(max(0.0,dot(Ve,H*(2*dot(D,H))+D*-1)),pw)*2*(pw/30)*(1-exp(-4*f));
     double r=sqrt(d2)/9000,cl=exp(-r*r*30),knee=1.5+.3*cl;double e=k*GA*(f*.3+sp);if(PP>0){double h=pow(e/KN,PP);e=TOP*h/(1+h);knee=TOP;}else e=e/(1+e/knee);double hot=e/knee;
     double deep[3],gold[3],pale[3]={1,.80,.36};for(int z=0;z<3;z++){deep[z]=pow(cc[z],3.0);gold[z]=pow(cc[z],1.8);}
     double p=min(1.0,cl*hot*1.3);for(int z=0;z<3;z++){double a=deep[z]+(gold[z]-deep[z])*hot*hot;col[z]+=(a+(pale[z]-a)*p)*e*(PP>0?.9+.2*cl:.55+.55*cl);}}
    else{V M=nrm({N.x*K,N.y*K,N.z});V H=nrm({M.x*.5,M.y*.5,.5+.5*M.z});double f=max(dot(M,D)-D.z*.6,0.0),df=f*.3,sp=pow(max(0.0,dot(Ve,H*(2*dot(D,H))+D*-1)),30)*2*min(1.0,f*6);double e=k*(df+sp);e=e/(1+e/1.1);
     double hot=e/1.1;col[0]+=e;col[1]+=e*(.50+.26*hot*hot);col[2]+=e*(.10+.22*hot*hot*hot);}
   } for(int z=0;z<3;z++)C[z]+=col[z]/S;}
  for(int z=0;z<3;z++)o[(j*X+i)*3+z]=255*pow(film(C[z]),1/2.2);}
 FILE*f=fopen(v[2],"wb");fprintf(f,"P6 %d %d 255\n",X,Y);fwrite(o.data(),1,o.size(),f);fclose(f);}
