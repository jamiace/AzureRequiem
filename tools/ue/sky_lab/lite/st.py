"""st.py <repo|ush 路徑> [定值 JSON]：把找雲、材質各編成 SPIR-V，數指令、讀圖點、分支、暫存變數。定值＝把這些 K 參數寫死成常數再編（看死掉的程式佔多少）"""
import sys,os,re,json,tempfile,collections
sys.path.insert(0,'/home/user/slang'); import slangpy as sp
def build(repo,fix={},src=None):
    d=tempfile.mkdtemp(); D=f'/home/user/{repo}/ue/Shaders/'
    for f in ("AzrSkyKit.ush","AzrCloud.ush","AzrValleyFog.ush"):
        s=open(src if src and f=="AzrSkyKit.ush" else D+f,encoding='utf-8').read().replace("/Project/AzrWeather/",""); open(d+'/'+f,'w',encoding='utf-8').write(s)
    u=open(d+'/AzrSkyKit.ush',encoding='utf-8').read(); names=[n.strip() for l in re.search(r"struct AzrKit\s*\{(.*?)\};",re.sub(r"//.*","",u),re.S)[1].split(";") if "2D" not in l for n in l.replace("float","").split(",") if n.strip()]
    hi='K.HiTex = Hi;' if 'HiTex' in u else ''; g='K.GndTex = Gn;' if 'GndTex' in u else ''
    ks=''.join(f'K.{n} = {float(fix[n])};' if n in fix else f'K.{n} = E[{i//4}][{i%4}];' for i,n in enumerate(names))
    s='''%s#include "AzrSkyKit.ush"
Texture2D Map, Map2, Hi, Gn; Texture3D Shape, Detail; SamplerState S; cbuffer C { float4 E[40]; float4 Q[10]; AzrCloudParams P0; }; RWStructuredBuffer<float4> Out;
AzrKit KK() { AzrKit K; %s %s %s return K; }
[shader("compute")][numthreads(1,1,1)] void cd(uint3 i : SV_DispatchThreadID) { float3 r = Out[i.x].xyz; Out[i.x + 1] = float4(AzrKit_CD(KK(), r, Q[0].xyz, Q[1].xy, Map, Map2, S), 1); }
[shader("compute")][numthreads(1,1,1)] void md(uint3 i : SV_DispatchThreadID) { float3 r = Out[i.x].xyz, c = Out[i.x + 2].xyz; AzrCloudUEOut O = AzrKit_Media(P0, KK(), r, Q[0].xyz, Q[1].xy, c, Map, Map2, S, Shape, S, Detail, S, Out[i.x + 2].w, Q[2].xyz, Q[1].z); Out[i.x + 1] = float4(O.AlbedoRGB, O.Extinction); Out[i.x + 3] = float4(O.Emissive, O.AO); }
'''%('#define AZR_KIT_LITE 1\n' if fix.pop('LITE',0) else '',ks,hi,g); open(d+'/r.slang','w',encoding='utf-8').write(s); return d
def spv(d,e):
    dev=sp.create_device(type=sp.DeviceType.cpu); o=sp.SlangCompilerOptions({"include_paths":[d],"optimization":sp.SlangOptimizationLevel.maximal}); s=dev.create_slang_session(o); m=s.load_module(d+'/r.slang'); return m,s
if __name__=='__main__':
    d=build(sys.argv[1],json.loads(sys.argv[2]) if len(sys.argv)>2 else {},sys.argv[3] if len(sys.argv)>3 else None); print(d)
