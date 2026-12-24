"""用 Slang 離線檢查 AzrSkyKit.ush 語法：python3 hlslcheck.py <Shaders 資料夾> <libslang-compiler.so，pip 的 slangpy 裡有>"""
import ctypes as C, re, sys, os
D=sys.argv[1]; S=C.CDLL(sys.argv[2]); V=C.c_void_p; I=C.c_int; B=C.c_char_p
def fn(n,r,*a): f=getattr(S,n); f.restype=r; f.argtypes=a; return f
def inc(f,seen):
    if f in seen: return ''
    seen.add(f); t=open(os.path.join(D,f),encoding='utf-8').read().replace('#pragma once','')
    return re.sub(r'#include "[^"]*/([^/"]+)"',lambda m: inc(m[1],seen) if os.path.exists(os.path.join(D,m[1])) else '',t)+f'\n// end {f}\n'
src=inc('AzrSkyKit.ush',set())+'''
Texture2D M, M2; Texture3D Sh, De; SamplerState s0; RWStructuredBuffer<float4> Out; StructuredBuffer<AzrKit> KB; StructuredBuffer<AzrCloudParams> PB;
[shader("compute")] [numthreads(1,1,1)] void main(uint3 id : SV_DispatchThreadID)
{ AzrKit K = KB[0]; float3 r = Out[id.x].xyz, c = Out[id.x + 1].xyz; float3 cd = AzrKit_CD(K, r, c, float2(0,0), M, M2, s0);
  AzrCloudUEOut o = AzrKit_Media(PB[0], K, r, c, float2(0,0), cd, M, M2, s0, Sh, s0, De, s0, 0.0, float3(0.5,0.5,0.7), 0.0); Out[id.x] = float4(cd, o.Extinction); }
'''
s=fn('spCreateSession',V,B)(None); q=fn('spCreateCompileRequest',V,V)(s); t=fn('spAddCodeGenTarget',I,V,I)(q,5); u=fn('spAddTranslationUnit',I,V,I,B)(q,5,b'x')
fn('spAddTranslationUnitSourceString',None,V,I,B,B)(q,u,b'kit.hlsl',src.encode()); fn('spAddEntryPoint',I,V,I,B,I)(q,u,b'main',6)
r=fn('spCompile',I,V)(q); d=(fn('spGetDiagnosticOutput',B,V)(q) or b'').decode(); L=[x for x in d.split('\n') if 'error' in x.lower()]
print('結果',r,'錯誤行',len(L)); print(d[:3000] if r else '\n'.join(L[:5]))
