# -*- coding: utf-8 -*-
"""雲的著色器攤開後有多長：顯示卡的編譯器會把函式整段攤開，同一個大函式多寫一次呼叫，整支就長一大截，每一步都變慢。改 AzrSkyKit.ush 後跑一次，和改之前比。
迴圈照 Unreal 的樣子寫：視線一步＋往太陽 20 點。只看得出長短，不是毫秒。12-25：r39 26,928、r44 52,265（AzrKit_CDIn 被攤三份）、修正後 36,295。
用法：python3 kit_size.py <ue/Shaders 資料夾> [另一個資料夾…] [--lite：加算兩種精簡版材質]（要有 spirv-opt、spirv-dis）"""
import ctypes as C,re,sys,os,subprocess,collections,tempfile
import slangpy,glob; S=C.CDLL([f for f in glob.glob(os.path.dirname(slangpy.__file__)+'/libslang*') if 'compiler' in f][0]); V=C.c_void_p; I=C.c_int; B=C.c_char_p
def fn(n,r,*a): f=getattr(S,n); f.restype=r; f.argtypes=a; return f
def inc(D,f,seen):
    if f in seen: return ''
    seen.add(f); t=open(os.path.join(D,f),encoding='utf-8').read().replace('#pragma once','')
    return re.sub(r'#include "[^"]*/([^/"]+)"',lambda m: inc(D,m[1],seen) if os.path.exists(os.path.join(D,m[1])) else '',t)+'\n'
def go(tag,D,defs=(),off=()):
    b=inc(D,'AzrSkyKit.ush',set())
    for a,v in defs: b,n=re.subn(r'(static const float %s = )[\d.]+'%a,r'\g<1>'+v,b); assert n==1,a
    st=re.search(r"struct AzrKit\s*\{(.*?)\};",re.sub(r"//.*","",b),re.S)[1]; names=[n.strip() for l in st.split(";") if 'float ' in l for n in l.replace('float','').split(',') if n.strip()]
    ks=''.join('K.%s=KB[%d];'%(n,i) for i,n in enumerate(names) if n!='Thin' or 'FarReset(bool on) {}' not in b)
    ks+=''.join('K.%s=0.0;'%n for n in off); tx=''.join('K.%s=M;'%n.strip() for l in st.split(";") if 'Texture2D' in l for n in l.replace('Texture2D','').split(','))
    src='struct RV{float RealTimeReflectionCapture;}; static RV ResolvedView;\n'+b+'''
Texture2D M,M2; Texture3D Sh,De; SamplerState s0; RWStructuredBuffer<float4> Out; StructuredBuffer<AzrCloudParams> PB; StructuredBuffer<float> KB; StructuredBuffer<float4> In;
[shader("compute")] [numthreads(8,8,1)] void main(uint3 id : SV_DispatchThreadID)
{ AzrKit K; '''+ks+tx+''' float3 d=In[id.x].xyz,c=In[id.x+1].xyz; float tr=1; float3 L=0; AzrCloudParams P=PB[0];
 for(int i=0;i<int(In[0].w)&&tr>.005;i++){ float3 rel=d*(i*In[1].w); float3 cd=AzrKit_CD(K,rel,c,float2(0,0),M,M2,s0); if(cd.x<=0){i+=5;continue;}
  AzrCloudUEOut O=AzrKit_Media(P,K,rel,c,float2(0,0),cd,M,M2,s0,Sh,s0,De,s0,0.0,In[2].xyz,0.0); if(O.Extinction>0){ float od=0;
   for(int j=0;j<20;j++){ float3 r2=rel+In[2].xyz*(j*In[2].w); float3 c2=AzrKit_CD(K,r2,c,float2(0,0),M,M2,s0); if(c2.x<=0)continue; AzrCloudUEOut Q=AzrKit_Media(P,K,r2,c,float2(0,0),c2,M,M2,s0,Sh,s0,De,s0,j*In[2].w*.01,In[2].xyz,0.0); od+=Q.Extinction; }
   L+=O.Emissive+exp(-od)*tr; tr*=exp(-O.Extinction);} }
 Out[id.x+id.y*1400]=float4(L,tr); }
'''
    s=fn('spCreateSession',V,B)(None); q=fn('spCreateCompileRequest',V,V)(s); fn('spAddCodeGenTarget',I,V,I)(q,6); u=fn('spAddTranslationUnit',I,V,I,B)(q,5,b'x')
    fn('spAddTranslationUnitSourceString',None,V,I,B,B)(q,u,b'k.hlsl',src.encode()); fn('spAddEntryPoint',I,V,I,B,I)(q,u,b'main',6); r=fn('spCompile',I,V)(q); d=(fn('spGetDiagnosticOutput',B,V)(q) or b'').decode()
    if r: print(tag,'\n'.join(l for l in d.split('\n') if 'error' in l or '-->' in l)[:900]); return
    n=C.c_size_t(); g=S.spGetEntryPointCode; g.restype=V; g.argtypes=[V,I,V]; p=g(q,0,C.byref(n)); f=tempfile.mktemp('.spv'); open(f,'wb').write(C.string_at(p,n.value))
    subprocess.run(['spirv-opt','-O',f,'-o',f],check=True); t=subprocess.run(['spirv-dis',f],capture_output=True,text=True).stdout; ops=collections.Counter(re.findall(r'^\s+(?:%\w+ = )?(Op\w+)',t,re.M)); n=sum(v for k,v in ops.items() if not re.match('Op(Name|Member|Decor|Type|Const|Source|Ext|Cap)',k))
    print(tag,'指令 %d 讀圖 %d 分支 %d 迴圈 %d Phi %d 變數 %d'%(n,sum(v for k,v in ops.items() if 'ImageSample' in k),ops['OpBranchConditional'],ops['OpLoopMerge'],ops['OpPhi'],ops['OpVariable']),flush=True)
if __name__=='__main__':
    a=[x for x in sys.argv[1:] if x!='--lite']
    for d in a: go(d,d)
    if '--lite' in sys.argv:
        t=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../../ue/Scripts/build_sky_kit.py'),encoding='utf-8').read(); ns={}; exec(t[t.index('LITE = {'):t.index('def material(')],ns)
        for k,l in ns['LITE'].items(): go(k,a[0],off=l)
