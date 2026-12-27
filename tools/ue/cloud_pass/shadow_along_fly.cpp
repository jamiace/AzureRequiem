// 離線畫雲影的飛行片：azr.CloudShadowAlong 0／1 並排＋差異 × 16（1920×360 灰階、每秒 15 格，寫到標準輸出）。三張輪流、慢慢混、中心跟著鏡頭換，都照遊戲的做法；只有低雲
// 編譯同 shadow_along.cpp。用法：shadow_along_fly <雲形資料夾> <太陽仰角> <起點東 m> <起點北 m> <方向> <高度 m> <名稱> [t＝俯視一張]
#define main old_main
#include "render.cpp"
#undef main
template <class A, class B, class C> float clamp(A a, B b, C c) { return a < b ? b : a > c ? c : a; }
#include "AzrSeaShadow.ush"
#include <mutex>
#include <memory>
#include <cstdio>
static float Lit(float3 M, float3 L) { return AzrSea_Through(AzrSea_Tau(M, L, 0), L.z); }
static float3 Sun(float el, float az) { const float e = el*PI/180, z = az*PI/180; return float3(cosf(e)*cosf(z), cosf(e)*sinf(z), sinf(e)); }
struct Lev { int nx, ny; float S; std::vector<float> v; std::unique_ptr<std::once_flag[]> f; };
struct Map3 { float2 c; float3 L; float turn; Lev l[3]; };
static void make(Map3& m, float2 c, float3 L, bool along) {
	m.c=c; m.L=L; const int A = along ? std::min(64, std::max(10,(int)std::ceil(L.z*64*2))) : 64; m.turn = A<64 ? A+128*(((int)std::lround(std::atan2(L.y,L.x)/6.2831853f*4096))&4095) : 0;
	const float Sz[3]={AZRSM_S0,AZRSM_S1,AZRSM_S2}; const int P[3]={4096,2048,2048};
	for(int k=0;k<3;k++){ Lev& q=m.l[k]; q.nx=P[k]*A/64; q.ny=P[k]; q.S=Sz[k]; q.v.assign((size_t)q.nx*q.ny,-1); q.f.reset(new std::once_flag[(q.nx/16+1)*(q.ny/16+1)]); } }
static float tex(Map3& m, int k, int x, int y) { Lev& q=m.l[k]; x=std::min(std::max(x,0),q.nx-1); y=std::min(std::max(y,0),q.ny-1); const int tx=x/16,ty=y/16;
	std::call_once(q.f[ty*(q.nx/16+1)+tx],[&]{ for(int j=ty*16;j<std::min(ty*16+16,q.ny);j++)for(int i=tx*16;i<std::min(tx*16+16,q.nx);i++){ float4 Sq={m.c.x,m.c.y,q.S,m.turn}; q.v[(size_t)j*q.nx+i]=Lit(AzrSM_At(F2((i+.5f)/q.nx,(j+.5f)/q.ny),Sq,m.L),m.L);} });
	return q.v[(size_t)y*q.nx+x]; }
static float lev(Map3& m,int k,float2 p){ Lev& q=m.l[k]; float x=(p.x/q.S+.5f)*q.nx-.5f,y=(p.y/q.S+.5f)*q.ny-.5f,i=std::floor(x),j=std::floor(y),a=x-i,b=y-j; int X=(int)i,Y=(int)j;
	return (tex(m,k,X,Y)*(1-a)+tex(m,k,X+1,Y)*a)*(1-b)+(tex(m,k,X,Y+1)*(1-a)+tex(m,k,X+1,Y+1)*a)*b; }
static float sm(float a,float b,float x){x=std::min(1.f,std::max(0.f,(x-a)/(b-a)));return x*x*(3-2*x);}
static float rd(Map3& m,float2 w){ float2 p=AzrSM_Rot(F2(w.x-m.c.x,w.y-m.c.y),m.turn); float d=std::max(std::fabs(p.x),std::fabs(p.y)),a=sm(.44f,.48f,d/AZRSM_S0),b=sm(.44f,.48f,d/AZRSM_S1),v=0; if(a<1)v+=(1-a)*lev(m,0,p); if(a>0&&b<1)v+=a*(1-b)*lev(m,1,p); if(b>0)v+=b*lev(m,2,p); return v; }
// 島：高 610 m（2,000 ft）的山，只用來看斜坡上的雲影
static float isle(float x,float y,float2 c){ float r2=((x-c.x)*(x-c.x)+(y-c.y)*(y-c.y))/(900.f*900.f); return 640.f*std::exp(-r2)*(1+.12f*std::sin(x/110)*std::cos(y/140))-30.f; }
int main(int c,char**v){
	std::string a=v[1]; VS.load(a+"/S.u8",2048,64,1); VV.loadV(a); SH.load(a+"/shape.u8",128);
	const float el0=atof(v[2]),saz=250; const float2 P0=F2(atof(v[3]),atof(v[4])); const float yaw=atof(v[5])*PI/180, H=atof(v[6]), spd=250, sec=12, fps=15, R=3.2f, rate=-2.0f/60; const int W=640,HT=360; const bool top=c>8&&v[8][0]=='t';
	const float2 fw=F2(cosf(yaw),sinf(yaw)), rt=F2(fw.y,-fw.x); const float2 Ic=F2(P0.x+fw.x*4200-rt.x*300,P0.y+fw.y*4200-rt.y*300);
	auto at=[&](float t){return F2(P0.x+fw.x*spd*t,P0.y+fw.y*spd*t);};
	Map3 M[2][8]; int have=0; auto need=[&](int r){ for(;have<=r;have++) for(int q=0;q<2;q++){ if(have>=2){ for(auto&l:M[q][(have-2)].l){std::vector<float>().swap(l.v);} } make(M[q][have],at((have-1)*R),Sun(el0+rate*((have+1)*R),saz),q==1);} };
	double sum=0,mx=0,n=0,flick[2]={0,0}; long cnt[6]={}; std::vector<float> prev[2]; std::vector<unsigned char> out(W*3*HT);
	for(int f=0;f<(top?1:int(sec*fps));f++){ const float t=f/fps; const int k=int(t/R); const float w=t/R-k; need(k+1); const float2 C=at(t); std::vector<float> g[2]; g[0].assign(W*HT,-1); g[1]=g[0]; std::vector<float> ex; 
		tx::par(HT,[&](int y){ for(int x=0;x<W;x++){ float2 p; float z=0; 
			if(top){ p=F2(C.x+(x-W/2)*40.f,C.y+(HT/2-y)*40.f); z=std::max(0.f,isle(p.x,p.y,Ic)); }
			else { const float s=std::tan(25*PI/180)/(HT/2.f), u=(x+.5f-W/2)*s, q=(HT*.35f-y-.5f)*s, len=std::sqrt(1+u*u+q*q); const float dx=(fw.x+rt.x*u)/len,dy=(fw.y+rt.y*u)/len,dz=q/len; float s0=dz<0?-H/dz:1e9f, hit=-1; 
				for(float r=20;r<std::min(s0,9000.f);r+=std::max(4.f,r*.004f)){ float X=C.x+dx*r,Y=C.y+dy*r; if(H+dz*r<isle(X,Y,Ic)){hit=r;break;} }
				if(hit<0){ if(s0>150000)continue; hit=s0; } p=F2(C.x+dx*hit,C.y+dy*hit); z=std::max(0.f,H+dz*hit); }
			for(int q=0;q<2;q++){ const float3 L=Sun(el0+rate*t,saz); const float2 pp=F2(p.x+L.x*((AZRSM_ZA-z)/L.z),p.y+L.y*((AZRSM_ZA-z)/L.z)); g[q][y*W+x]=rd(M[q][k],pp)*(1-w)+rd(M[q][k+1],pp)*w; } } });
		for(int i=0;i<W*HT;i++) if(g[0][i]>=0){ double d=std::fabs(g[0][i]-g[1][i]); sum+=d; n++; mx=std::max(mx,d); cnt[d>.004]++; if(d>.01)cnt[2]++; if(d>.03)cnt[3]++; }
		for(int q=0;q<2;q++){ if(prev[q].size()) for(int i=0;i<W*HT;i++) if(g[q][i]>=0&&prev[q][i]>=0) flick[q]+=std::fabs(g[q][i]-prev[q][i]); prev[q]=g[q]; }
		for(int y=0;y<HT;y++)for(int x=0;x<W;x++){ float A=g[0][y*W+x],B=g[1][y*W+x]; auto o=[&](int k,float q){out[(y*3*W)+k*W+x]=(unsigned char)std::min(255.f,std::max(0.f,q));}; if(A<0){o(0,20);o(1,20);o(2,0);continue;} o(0,(A-.25f)/.75f*255);o(1,(B-.25f)/.75f*255);o(2,std::fabs(A-B)/.75f*255*16);}
		fwrite(out.data(),1,out.size(),stdout); }
	fprintf(stderr,"%s 仰角%.1f 平均差%.5f 最大%.3f 差>1階(.004)%.3f%% >.01 %.3f%% >.03 %.4f%% 逐格變動 %.5f → %.5f\n",v[7],el0,sum/n,mx,100.*cnt[1]/n,100.*cnt[2]/n,100.*cnt[3]/n,flick[0]/n,flick[1]/n);
}
