// 用 clang 的向量型別在 CPU 上直接 include .ush 原文（swizzle 原生支援，不必改寫著色器）
#pragma once
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <vector>
#include <algorithm>
#define V(n) __attribute__((ext_vector_type(n)))
typedef float float2 V(2); typedef float float3 V(3); typedef float float4 V(4); typedef int int4 V(4);
#undef V
static inline float2 mk2(float a){return (float2){a,a};} static inline float2 mk2(float a,float b){return (float2){a,b};}
static inline float3 mk3(float a){return (float3){a,a,a};} static inline float3 mk3(float a,float b,float c){return (float3){a,b,c};} static inline float3 mk3(float2 a,float c){return (float3){a.x,a.y,c};}
static inline float4 mk4(float a,float b,float c,float d){return (float4){a,b,c,d};} static inline float4 mk4(float3 a,float d){return (float4){a.x,a.y,a.z,d};}
#define float2(...) mk2(__VA_ARGS__)
#define float3(...) mk3(__VA_ARGS__)
#define float4(...) mk4(__VA_ARGS__)
using std::sin; using std::cos; using std::exp; using std::sqrt; using std::pow; using std::log2; using std::floor; using std::exp2;
static inline float min(float a,float b){return a<b?a:b;} static inline float max(float a,float b){return a>b?a:b;}
static inline float saturate(float a){return a<0?0:a>1?1:a;} static inline float clamp(float v,float a,float b){return v<a?a:v>b?b:v;}
template<class T> static inline T lerp(T a,T b,float t){return a+(b-a)*t;} static inline float lerp(double a,double b,float t){return float(a)+float(b-a)*t;}
static inline float smoothstep(float a,float b,float x){float t=saturate((x-a)/(b-a));return t*t*(3-2*t);}
static inline float dot(float3 a,float3 b){return a.x*b.x+a.y*b.y+a.z*b.z;} static inline float dot(float2 a,float2 b){return a.x*b.x+a.y*b.y;}
static inline float length(float3 a){return sqrtf(dot(a,a));} static inline float length(float2 a){return sqrtf(dot(a,a));} static inline float3 normalize(float3 a){return a/length(a);}
static inline float3 exp(float3 a){return (float3){expf(a.x),expf(a.y),expf(a.z)};}
struct SamplerState{}; 
typedef uint16_t us4 __attribute__((ext_vector_type(4))); typedef uint8_t ub4 __attribute__((ext_vector_type(4)));
struct Tex2Data{ std::vector<us4> m[14]; int n=0,L=0;
 void load(const char*f,int N){n=N;m[0].resize((size_t)N*N);FILE*h=fopen(f,"rb");if(!h||fread(m[0].data(),8,(size_t)N*N,h)!=(size_t)N*N){fprintf(stderr,"讀不到 %s\n",f);exit(1);}fclose(h);
  for(int k=N,l=0;k>1;k/=2,l++){int g=k/2;m[l+1].resize((size_t)g*g);for(int y=0;y<g;y++)for(int x=0;x<g;x++){float4 s={0,0,0,0};for(int c=0;c<4;c++)s+=__builtin_convertvector(m[l][(size_t)(2*y+(c>>1))*k+2*x+(c&1)],float4);m[l+1][(size_t)y*g+x]=__builtin_convertvector(s*0.25f+0.5f,us4);}L=l+1;}}
 inline float4 bil(int l,float2 u)const{int k=n>>l,q=k-1;float x=u.x*k-.5f,y=u.y*k-.5f,fx=floorf(x),fy=floorf(y);int a=(int)fx&q,b=(int)fy&q,a1=(a+1)&q,b1=(b+1)&q;fx=x-fx;fy=y-fy;const us4*p=m[l].data();
  float4 r0=__builtin_convertvector(p[(size_t)b*k+a],float4),r1=__builtin_convertvector(p[(size_t)b*k+a1],float4),r2=__builtin_convertvector(p[(size_t)b1*k+a],float4),r3=__builtin_convertvector(p[(size_t)b1*k+a1],float4);r0+=(r1-r0)*fx;r2+=(r3-r2)*fx;return (r0+(r2-r0)*fy)*(1.f/65535);}
 float4 SampleLevel(SamplerState,float2 u,float l)const{l=clamp(l,0,L);int a=(int)l;float t=l-a;float4 r=bil(a,u);if(t>.02f)r+=(bil(std::min(a+1,L),u)-r)*t;return r;}};
struct Tex3Data{ std::vector<ub4> m[9]; int n=0,L=0;
 void load(const char*f,int N){n=N;size_t T=(size_t)N*N*N;m[0].resize(T);FILE*h=fopen(f,"rb");if(!h||fread(m[0].data(),4,T,h)!=T){fprintf(stderr,"讀不到 %s\n",f);exit(1);}fclose(h);
  for(int k=N,l=0;k>1;k/=2,l++){int g=k/2;m[l+1].resize((size_t)g*g*g);for(int z=0;z<g;z++)for(int y=0;y<g;y++)for(int x=0;x<g;x++){float4 s={0,0,0,0};for(int c=0;c<8;c++)s+=__builtin_convertvector(m[l][((size_t)(2*z+(c>>2))*k+2*y+((c>>1)&1))*k+2*x+(c&1)],float4);m[l+1][((size_t)z*g+y)*g+x]=__builtin_convertvector(s*0.125f+0.5f,ub4);}L=l+1;}}
 inline float4 tri(int l,float3 u)const{int k=n>>l,q=k-1;float3 p=u*(float)k-.5f;float fx=floorf(p.x),fy=floorf(p.y),fz=floorf(p.z);int a=(int)fx&q,b=(int)fy&q,c=(int)fz&q,a1=(a+1)&q,b1=(b+1)&q,c1=(c+1)&q;fx=p.x-fx;fy=p.y-fy;fz=p.z-fz;const ub4*d=m[l].data();
  #define R(z,y,x) __builtin_convertvector(d[((size_t)(z)*k+(y))*k+(x)],float4)
  float4 r0=R(c,b,a),r1=R(c,b1,a),r2=R(c1,b,a),r3=R(c1,b1,a);r0+=(R(c,b,a1)-r0)*fx;r1+=(R(c,b1,a1)-r1)*fx;r2+=(R(c1,b,a1)-r2)*fx;r3+=(R(c1,b1,a1)-r3)*fx;
  #undef R
  r0+=(r1-r0)*fy;r2+=(r3-r2)*fy;return (r0+(r2-r0)*fz)*(1.f/255);}
 float4 SampleLevel(SamplerState,float3 u,float l)const{l=clamp(l,0,L);int a=(int)l;float t=l-a;float4 r=tri(a,u);if(t>.05f)r+=(tri(std::min(a+1,L),u)-r)*t;return r;}};
// HLSL 的貼圖參數是傳值：這裡只傳指標，不然每次取樣都複製整張圖
struct Texture2D{ Tex2Data*d=new Tex2Data; void load(const char*f,int N){d->load(f,N);} float4 SampleLevel(SamplerState s,float2 u,float l)const{return d->SampleLevel(s,u,l);} };
struct Texture3D{ Tex3Data*d=new Tex3Data; void load(const char*f,int N){d->load(f,N);} float4 SampleLevel(SamplerState s,float3 u,float l)const{return d->SampleLevel(s,u,l);} };
