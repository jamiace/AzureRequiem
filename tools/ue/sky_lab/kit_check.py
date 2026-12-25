# -*- coding: utf-8 -*-
"""用真的 HLSL 編譯器（Slang）編 ue/Shaders/AzrSkyKit.ush，並檢查「日落的加料」強度 0 時和舊版逐位元相同、開了之後沒有壞值。
先裝：pip install slangpy。用法：python3 kit_check.py [舊版 git 版本，預設 7f348e3（Under、Haze 之前）]
貼圖用固定的算式代替（不是真的雲圖），只驗算式，不看畫面；不是 UE 的 DXC，UE 專屬的錯誤仍要到 ROG 才看得到。"""
import json, os, subprocess, sys, tempfile
import numpy as np, slangpy as sp
ROOT = subprocess.check_output(["git", "rev-parse", "--show-toplevel"], cwd=os.path.dirname(os.path.abspath(__file__)), text=True).strip(); OLD = sys.argv[1] if len(sys.argv) > 1 else "7f348e3"
TMP = tempfile.mkdtemp()
MAP2 = {}; NIGHT = {}
for v in ("new", "old"):
    os.makedirs(f"{TMP}/{v}")
    for f in ("AzrSkyKit.ush", "AzrCloud.ush", "AzrValleyFog.ush"):
        s = open(f"{ROOT}/ue/Shaders/{f}", encoding="utf-8").read() if v == "new" else subprocess.check_output(["git", "-C", ROOT, "show", f"{OLD}:ue/Shaders/{f}"], text=True)
        s = s.replace("/Project/AzrWeather/", "")
        if f == "AzrSkyKit.ush": MAP2[v] = "Texture2D Map2" in s; NIGHT[v] = "CityDome" in s
        if f != "AzrCloud.ush": s = s.replace("Texture2D ", "FT2 ").replace("Texture3D ", "FT3 ")      # 2026-12-25 起雲的函式多收第二張分布圖
        open(f"{TMP}/{v}/{f}", "w", encoding="utf-8").write(s)
SRC = r"""struct FT2 { int d; float4 SampleLevel(SamplerState s, float2 u, float l) { float a = exp2(-max(l - 5.0, 0.0) * 0.5); u *= 6.2831853; return 0.5 + a * float4(0.28*sin(7*u.x+2*sin(5*u.y))+0.2*sin(23*u.y+3*u.x), 0.4*sin(9*u.y+u.x), 0.4*sin(11*u.x-6*u.y), 0.4*sin(6*u.x+8*u.y)); } };
struct FT3 { int d; float4 SampleLevel(SamplerState s, float3 u, float l) { float a = exp2(-l); u *= 6.2831853; return 0.5 + a * 0.45 * float4(sin(3*u.x+u.y)*sin(4*u.z), sin(5*u.y+2*u.z)*cos(3*u.x), sin(7*u.x)*cos(6*u.y+u.z), sin(9*u.z+4*u.x)*cos(8*u.y)); } };
#include "AzrSkyKit.ush"
#ifdef HASMAP2
#define MAPB , Map
#else
#define MAPB
#endif
#ifdef HASNEW
#define NEWSET K.Rim = E[5]; K.Fan = E[6]; K.Split = E[7]; K.SplitKm = -10.2; K.Beam = E[8]; K.BeamOff = 9.66; K.Under = E[6]; K.Haze = 0.5 * E[5];
#else
#define NEWSET
#endif
#ifdef HASNIGHT
#define NIGHTSET K.Moon = E[34]; K.City = E[35]; K.CityE = -24; K.CityN = 9;
#else
#define NIGHTSET
#endif
StructuredBuffer<float> Q; StructuredBuffer<float> E; RWStructuredBuffer<float4> Out;
SamplerState S;
[shader("compute")][numthreads(1,1,1)]
void azrmain(uint3 id : SV_DispatchThreadID)
{
	FT2 Map = {}; FT3 Shape = {}, Detail = {}; AzrKit K = (AzrKit)0; uint o = 9;
	K.ACov = E[o+0]; K.ABaseM = E[o+1]; K.AThickM = E[o+2]; K.AKm = E[o+3]; K.ADir = E[o+4]; K.AOffE = E[o+5]; K.AOffN = E[o+6]; K.ARag = E[o+7];
	K.BCov = E[o+8]; K.BBaseM = E[o+9]; K.BThickM = E[o+10]; K.BKm = E[o+11]; K.BDir = E[o+12]; K.BOffE = E[o+13]; K.BOffN = E[o+14]; K.BMix = E[o+15];
	K.CAmt = E[o+16]; K.CBaseM = E[o+17]; K.CKm = E[o+18]; K.CDir = E[o+19]; K.UKm = 64; K.UThickM = 1600; K.UBaseM = 900;
	K.Dens = E[o+20]; K.Shade = E[o+21]; K.Lit = E[o+22]; K.Warm = E[o+23]; NEWSET NIGHTSET
	AzrCloudParams P = (AzrCloudParams)0; for (int i = 0; i < AZR_N; i++) P.SkyE[i] = float3(900, 1100, 1700); P.TraceMaxKm = 150; P.StepM = 100; P.StepFullKm = 30; P.MsOcclusion = 0.5; P.ApNear = float4(0,0,0,1); P.SunGround = float3(500,300,200);
	float3 cam = float3(E[0], E[1], E[2]) * 100.0, sun = normalize(float3(E[3], E[4], sin(radians(2.7)))); if (E[33] > 0.5) { K.UCov = 0.9; sun.z = -0.5; P.NightAmb = float3(82, 144, 233); P.MoonCol = float3(4800, 5760, 7880); P.MoonDir = normalize(float3(0.9, -0.2, 0.4)); }
	float3 rel = float3(Q[id.x*3], Q[id.x*3+1], Q[id.x*3+2]) * 100.0;
	float3 cd = AzrKit_CD(K, rel, cam, float2(0,0), Map MAPB, S);
	AzrCloudUEOut r = AzrKit_Media(P, K, rel, cam, float2(0,0), cd, Map MAPB, S, Shape, S, Detail, S, 0.0, sun, E[33] > 0.5 ? 1.0 / 45000.0 : 0.0);
	Out[id.x*3] = float4(cd, r.Extinction); Out[id.x*3+1] = float4(r.Emissive, 0); Out[id.x*3+2] = float4(r.AlbedoRGB, 0);
}
"""
open(f"{TMP}/main.slang", "w", encoding="utf-8").write(SRC)
N = 300000; r = np.random.default_rng(3); az = r.uniform(-np.pi, np.pi, N); el = np.radians(r.uniform(2, 80, N)); u = r.random(N); sel = r.random(N) < .6


def pos(up): d = up / np.tan(el); return np.stack([d * np.cos(az), d * np.sin(az), up], -1).astype("f4")


NM = "ACov ABaseM AThickM AKm ADir AOffE AOffN ARag BCov BBaseM BThickM BKm BDir BOffE BOffN BMix CAmt CBaseM CKm CDir Dens Shade Lit Warm".split()
J={'08':'du_a08','09':'f09'}
import json; SH={x['name']:x['params'] for x in json.load(open('/mnt/project-files/Azure_Requiem/ue_基準圖_導演認可/基準參數_r18.json'))['shots']}
def par(key):
    d=dict(ACov=.62,ABaseM=1500,AThickM=650,AKm=64,ADir=20,AOffE=0,AOffN=0,ARag=1,BCov=.25,BBaseM=3800,BThickM=260,BKm=60,BDir=50,BOffE=0,BOffN=0,BMix=0,CAmt=.6,CBaseM=8200,CKm=90,CDir=60,Dens=.03,Shade=1,Lit=.9,Warm=1)
    for n in d: d[n]=SH[J[key]].get('CloudRealKit'+n,d[n])
    return d
def go(v,key,eff,h,night=(0,0,0)):
    d=sp.create_device(type=sp.DeviceType.cpu)
    s=d.create_slang_session(sp.SlangCompilerOptions({'include_paths':[f'{TMP}/{v}'],'defines':{'AZR_N':'7',**({'HASNEW':'1'} if v=='new' else {}), **({'HASMAP2':'1'} if MAP2[v] else {}), **({'HASNIGHT':'1'} if NIGHT[v] else {})}}))
    m=s.load_module(f'{TMP}/main.slang'); k=d.create_compute_kernel(s.link_program([m],[m.entry_point('azrmain')]))
    K=par(key); E=np.array([-12268.,3289.,h,-.02,-1.]+list(eff)+[K[n] for n in NM]+list(night),'f4')
    base=np.where(sel,K['ABaseM']+(u*1.7-.5)*K['AThickM'],K['BBaseM']+(u*1.6-.4)*K['BThickM'])-h
    Q=pos(base).ravel(); U=sp.BufferUsage
    q=d.create_buffer(element_count=len(Q),struct_size=4,usage=U.shader_resource,data=Q); e=d.create_buffer(element_count=len(E),struct_size=4,usage=U.shader_resource,data=E); o=d.create_buffer(element_count=3*N,struct_size=16,usage=U.unordered_access|U.copy_source)
    F=sp.Format.rgba32_float; T=lambda a,t:d.create_texture(type=t,format=F,width=a.shape[-2],height=a.shape[-3],depth=a.shape[0] if a.ndim==4 else 1,usage=sp.TextureUsage.shader_resource,data=a)
    k.dispatch([N,1,1],vars=dict(Q=q,E=e,Out=o,S=d.create_sampler()))
    return o.to_numpy().view('f4').reshape(N,3,4)

bad = 0
for key in ("08", "09"):
    for h in (122, 3048, 9144):
        A, B, C = go("old", key, (0, 0, 0, 0), h), go("new", key, (0, 0, 0, 0), h), go("new", key, (1, 1.3, 0, 0) if key == "08" else (0, 0, 1, .9), h)
        d = int((A != B).any((1, 2)).sum()); n = int((~np.isfinite(C)).sum()) + int((C[:, 1:, :3] < 0).sum()); bad += d + n
        print(f"日落 {key}、鏡頭 {h} m：有雲 {int((A[:, 0, 3] > 0).sum())} 點，強度 0 不同 {d} 點，開啟後改變 {int((A != C).any((1, 2)).sum())} 點，壞值 {n}")
for h in (122, 9144):      # 夜晚：月亮、城市
    A, B, C = go("old", "09", (0, 0, 0, 0), h, (1, 0, 0)), go("new", "09", (0, 0, 0, 0), h, (1, 0, 0)), go("new", "09", (0, 0, 0, 0), h, (1, 1, 1.6))
    d = int((A != B).any((1, 2)).sum()); n = int((~np.isfinite(C)).sum()) + int((C[:, 1:, :3] < 0).sum()); bad += d + n
    print(f"夜晚、鏡頭 {h} m：有雲 {int((A[:, 0, 3] > 0).sum())} 點，強度 0 不同 {d} 點，開啟後改變 {int((A != C).any((1, 2)).sum())} 點，壞值 {n}")
print("通過" if not bad else "失敗"); sys.exit(bool(bad))
