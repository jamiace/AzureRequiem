"""AzrSkyKit.ush 裡的 AzrKit_HiTop／Uv／HiCls 原文編成 C++，和 hi_preview.top 逐點比。用法：python hitest.py <R.npy> <A.npy>（在暫存資料夾執行）"""
import os,re,subprocess,numpy as np,sys; U=os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))));sys.path.insert(0,U+'/tools/ue/cumulus_field'); import hi_preview as H
s=open(U+'/ue/Shaders/AzrSkyKit.ush',encoding='utf-8').read(); g=lambda n: s[(i:=s.index(n)):s.index('\n}\n',i)+3]
one=lambda n:[l for l in s.split('\n') if l.startswith(n)][0]+'\n'
src=g('struct AzrKit\n').replace('\n}\n','\n};\n') if 0 else s[s.index('struct AzrKit\n'):s.index('};',s.index('struct AzrKit\n'))+2]+'\n'
src+=g('float2 AzrKit_Uv(')+one('float AzrKit_HiCls(')+one('static const float AZR_KIT_HI_KM')+one('float2 AzrKit_HiUv(')+one('float AzrKit_R(AzrKit K')+one('float AzrKit_BandK(')+g('float3 AzrKit_HiTop(')
src=re.sub(r'(?<![\w.])(\d+\.\d+)',r'\1f',src)
open('t.cpp','w').write('''#include <cstdio>
#include <vector>
#include <cmath>
#include <algorithm>
#include "ground_hlsl_shim.h"
#undef const
struct SamplerState{}; std::vector<float> D[2]; std::vector<long long> O; float bl(int c,int l,float u,float v){int n=1<<(12-l);float x=u*n-.5f,y=v*n-.5f;int i=floorf(x),j=floorf(y);float a=x-i,b=y-j;auto q=[&](int X,int Y){X=((X%n)+n)%n;Y=((Y%n)+n)%n;return D[c][O[l]+(long long)Y*n+X];};return (q(i,j)*(1-a)+q(i+1,j)*a)*(1-b)+(q(i,j+1)*(1-a)+q(i+1,j+1)*a)*b;}
struct T4{float r,a;}; struct Texture2D{T4 SampleLevel(SamplerState,float2 t,float l){l=std::min(std::max(l,0.f),11.999f);int i=l;float f=l-i;T4 o;o.r=bl(0,i,t.x,t.y)*(1-f)+bl(0,i+1,t.x,t.y)*f;o.a=bl(1,i,t.x,t.y)*(1-f)+bl(1,i+1,t.x,t.y)*f;return o;}};
static void sincos_(float t,float&a,float&b){a=sinf(t);b=cosf(t);}
#define sincos sincos_
'''+src+'''
int main(){FILE*f=fopen("mm","rb");long long n;fread(&n,8,1,f);O.resize(13);fread(O.data(),8,13,f);for(int c=0;c<2;c++){D[c].resize(n);fread(D[c].data(),4,n,f);}fclose(f);AzrKit K{};K.ACov=.84f;K.ABaseM=1300;K.AThickM=720;K.AKm=87.1f;K.ADir=294.9f;K.AOffE=30;K.AOffN=14;Texture2D M;SamplerState S;float q[3];f=fopen("qq","rb");FILE*o=fopen("oo","wb");while(fread(q,4,3,f)==3){float lod=log2(std::max(q[2]*.0009f/15.6f,1e-3f));float3 r=AzrKit_HiTop(K,M,M,S,float2(q[0],q[1]),lod);fwrite(&r.x,4,1,o);fwrite(&r.y,4,1,o);}fclose(o);}''')
R,Rs=H.pack(np.load(sys.argv[1]));A,As=H.pack(np.load(sys.argv[2]))
with open('mm','wb') as f: np.array([R.size],np.int64).tofile(f);Rs.tofile(f);R.tofile(f);A.tofile(f)
r=np.random.default_rng(2);n=20000;Q=np.c_[r.uniform(-6e4,6e4,(n,2)),r.uniform(1e3,6e4,n)].astype(np.float32);Q.tofile('qq')
subprocess.check_call(['g++','-std=c++17','-O2','-w','-I'+U+'/tools/ue','t.cpp','-o','t']);subprocess.check_call(['./t']);o=np.fromfile('oo',np.float32).reshape(-1,2)
P=np.array([0,.84,1300,720,87.1,294.9,30,14,1,66,2000,150,90,.10,.17,1,0],float);b=np.array([H.top(R,Rs,A,As,P,*map(float,q))[1:3] for q in Q]);m=b[:,1]>0
print('有雲 %.1f%%，有無一致 %.3f%%，厚度差 中位 %.4f 最大 %.3f m，雲底差最大 %.3f m'%(m.mean()*100,(m==(o[:,1]>0)).mean()*100,np.median(abs(o-b)[m,1]),abs(o-b)[m,1].max(),abs(o-b)[m,0].max()))
