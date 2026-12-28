void Curves(float t,float altM,float o[20]);
static FNv Params(float t,float alt){ float v[20]; Curves(t,alt*1000,v); FNv N; N.t=v[0];N.alt=v[1];N.H=v[2];N.A=v[3];N.a=v[4];N.Rb=v[5];N.rs=v[6];N.top=v[7];N.surgeR=v[8];N.surgeH=v[9];N.heat=v[10];N.bell=v[11];N.cap=v[12];N.wilA=v[13];N.roll=v[14];N.rise=v[15];N.gone=v[16];N.lean=v[17];N.wave=v[19]; return N; }
static float3 smoothTone(float3 c){ auto f=[](float x){ x=std::max(0.f,x); return (x*(2.51f*x+.03f))/(x*(2.43f*x+.59f)+.14f); }; return float3(f(c.x),f(c.y),f(c.z)); }
static float3 Tone(float3 c){ c=smoothTone(c*.8f); auto f=[](float x){ return std::min(255.f,std::max(0.f,std::pow(std::min(1.f,x),1/2.2f)*255)); }; return float3(f(c.x),f(c.y),f(c.z)); }
static float Expo(float t){ float v[20]; Curves(t,1500,v); return v[18]; }
static FNvLight Light(float el,float3 sun,float t){ FNvLight L; L.sunDir=sun; L.fire=1.25f/std::max(.2f,Expo(t)); float k=sm((el*57.3f+2)/14); L.sun=lerp(float3(2.6f,1.1f,.4f),float3(3.2f,3.0f,2.7f),k); L.sky=lerp(float3(.22f,.26f,.36f),float3(.38f,.52f,.75f),k); L.gnd=lerp(float3(.12f,.12f,.14f),float3(.12f,.18f,.24f),k); return L; }
static float3 Back(float3 d,float3 eye,float tm,const FNvLight&L){ float3 hz=lerp(L.sky,float3(.75f,.82f,.9f),.6f); if(d.z>=0) return lerp(hz,L.sky*float3(.35f,.55f,.95f).x+L.sky*.2f,sm(d.z*2.2f)); float3 c=lerp(float3(.03f,.07f,.11f),hz,std::exp(d.z*9)*.6f); return c; }
