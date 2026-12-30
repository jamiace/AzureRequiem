# -*- coding: utf-8 -*-
"""把元件天空（ue/Shaders/AzrSkyKit.ush 原文）的低雲一格一格算出濃度，存成立體陣列。用來量雲塔實際多高、轉存成固定立體雲。
雲形和鏡頭高度有關（低空、高空用不同的細節），所以要指定從多高看：camz（m）。每一格都假裝鏡頭在水平 far 公尺外，方向固定往北看。
用法：python3 kit_volume.py <params.json（game_params 的輸出）> <輸出.npy> n=256 z0=500 nz=100 dz=72 camz=610 far=3000
雲層下半用低空看的雲底（camz）、上半用高空看的雲頂（camhi），在 zlo～zhi 之間換：那一段兩邊都是實心的，接得起來。當時的雲從下面看和從上面看是兩套，固定的雲只能這樣各留看得到的那一面。
look=1：另外存 <輸出>_look.npy [2][z][列][行]＝那一格的明暗（天光那份 ÷ 天空照度、陽光的反照率），已乘濃度，用時除以濃度。
輸出 float16 [z][列＝AZRV 的 v][行＝u]，單位 1/m。座標轉法同 AzrCloudVol.ush AzrVol_Uvw。"""
import json, os, sys, time
import numpy as np
from multiprocessing import get_context
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import kit_render as kr

ENTRY = """
RWStructuredBuffer<float> OutV;
[shader("compute")][numthreads(1,1,1)]
void vol(uint3 id : SV_DispatchThreadID)
{
	AzrKit K; K = (AzrKit)0; int o = 32;
	//KITSET
	K.HiTex.d = 2; K.GndTex.d = 3; K.ThTex.d = 4;
	AzrCloudParams P = (AzrCloudParams)0; for (int i = 0; i < 7; i++) P.SkyE[i] = E[20 + min(i, 3)].xxx; P.SunGround = float3(E[24], E[25], E[26]);
	P.TraceMaxKm = 1000.0; P.MsOcclusion = 0.3; P.ApNear = float4(0, 0, 0, 1);
	uint nz = uint(E[0]); float3 m = float3(Px[id.x], E[1] + (float(id.y) + 0.5) * E[2]);      // 東、北、高
	float cz = lerp(E[3], E[8], smoothstep(E[9], E[10], m.z)); float3 cam = float3(m.y - E[4], m.x, cz) * 100.0, rel = float3(E[4], 0.0, m.z - cz) * 100.0, sunW = float3(E[5], E[6], E[7]);
	FT2 Map = {}, Map2 = {}; Map2.d = 1; FT3 Shape = {}, Detail = {}; Detail.d = 1; float2 w = float2(0, 0);
	AzrKit_FarReset(false); float e = 0.0; float3 cd = AzrKit_CD(K, rel, cam, w, Map, Map2, S);
	float3 L = float3(0.2126, 0.7152, 0.0722); float a = 0.0, b = 0.0;
	if (cd.x > 0.0) { AzrCloudUEOut M = AzrKit_Media(P, K, rel, cam, w, cd, Map, Map2, S, Shape, S, Detail, S, 0.0, sunW, 0.0); e = M.Extinction; if (e > 1e-6) { a = dot(M.Emissive, L) / (e * 0.1); b = dot(M.AlbedoRGB, L); } }
	if (m.z < 0.6 * K.ABaseM) e = 0.0; uint q = (id.x * nz + id.y) * 3; OutV[q] = e; OutV[q + 1] = e > 0.0 ? a : 0.0; OutV[q + 2] = e > 0.0 ? b : 0.0;      // 濃度、這一格自己發的天光（÷ 天空照度）、陽光的反照率
}
"""
_C = {}


def work(a):
    d, E, xy = a; import slangpy as sp
    U = sp.BufferUsage
    if "dev" not in _C:
        dev = _C["dev"] = sp.create_device(type=sp.DeviceType.cpu)
        s = dev.create_slang_session(sp.SlangCompilerOptions({"include_paths": [d], "defines": {"EXTK": "1.0"}})); m = s.load_module(d + "/v.slang")
        _C["k"] = dev.create_compute_kernel(s.link_program([m], [m.entry_point("vol")]))
        b = lambda v: dev.create_buffer(element_count=v.size, struct_size=4, usage=U.shader_resource, data=np.ascontiguousarray(v))
        _C["t"] = dict(TexG=b(kr._gnd()), TexT=b(kr._thun()), **{t: b(np.load(f"{kr.CACHE}/{x}.npy")) for t, x in dict(TexM="m", TexB="b", TexH="h", TexS="s", TexD="d").items()})
    dev = _C["dev"]; nz = int(E[0]); n = len(xy); U = sp.BufferUsage
    o = dev.create_buffer(element_count=n * nz * 3, struct_size=4, usage=U.unordered_access | U.copy_source)
    _C["k"].dispatch([n, nz, 1], vars=dict(E=dev.create_buffer(element_count=E.size, struct_size=4, usage=U.shader_resource, data=E), Px=dev.create_buffer(element_count=n, struct_size=8, usage=U.shader_resource, data=np.ascontiguousarray(xy)), OutV=o, **_C["t"]))
    return o.to_numpy().view("f4").reshape(n, nz, 3).astype("f2")


def shader():
    d, names = kr._shader_new(); s = open(HERE + "/kit_render.slang", encoding="utf-8").read(); s = s[:s.index("[shader(")] + ENTRY
    open(d + "/v.slang", "w", encoding="utf-8").write(s.replace("//KITSET", "".join(f"K.{n} = E[{140 + i}];" for i, n in enumerate(names)))); return d, names


def light(E, el, lux=120000.):
    """天光、海面反射上來的陽光（÷ 1.2 km 高的天空照度 × 0.1；遊戲乘回去的就是那個數）。反射那份少了，雲底會暗三成（12-30 漏過）"""
    import subprocess, tempfile, glob
    R = os.path.abspath(HERE + "/../../../ue/Source/AzrWeather"); d = tempfile.mkdtemp(); c = d + "/l.cpp"
    open(c, "w").write('#include "Core/AzrWebSky.h"\n#include <cstdio>\n#include <initializer_list>\nint main(){double e=%r,l=%r;for(double h:{0.0,4.0,8.0,12.0,1.2}){auto r=azrw::WebSkyIrradianceLux(l,h,e);printf("%%g ",r.r*.2126+r.g*.7152+r.b*.0722);}auto g=azrw::SunGroundIlluminance(l,e);printf("%%g %%g %%g",g.r,g.g,g.b);}' % (float(el), float(lux)))
    subprocess.check_call(["g++", "-std=c++20", "-I" + R + "/Public", "-I" + R + "/Private", c, *glob.glob(R + "/**/AzrWebSky.cpp", recursive=True), "-o", d + "/l"]); v = np.array(subprocess.check_output([d + "/l"]).split(), "f8"); k = .1 / v[4]
    E[20:24] = v[:4] * k; E[24:27] = v[5:] * k; return E


def world(u, v, cu=.5, cv=.8, L=87100.):
    """AzrVol_Uvw0 反過來：u、v → 東、北（m）。貼圖一圈會重複；這裡挑離 (cu, cv) 半圈以內的那一份"""
    a, b = ((u - cu + .5) % 1 + cu - 1) * L, ((v - cv + .5) % 1 + cv - .5 - .8) * L; return 30000. + a * -.907044 + b * .421036, 14000. + a * .421036 + b * .907044


def uv_of(e, n, L=87100.):
    dx, dy = e - 30000., n - 14000.; return (dx * -.907044 + dy * .421036) / L + .5, (dx * .421036 + dy * .907044) / L + .8


if __name__ == "__main__":
    # ce、cn＝這一圈的中心（東、北 m）：接縫就在離它半圈（43 km）的地方；band＝接縫兩邊的雲慢慢換過去的寬度（m）
    o = dict(n=256, z0=500., nz=100, dz=72., camz=610., camhi=6096., zlo=1170., zhi=1260., far=3000., look=0, raw=0, ce=-5000., cn=-5000., band=5000., L=87100., sunaz=240.7, sunel=46.1); o.update({k: float(v) for k, v in (x.split("=") for x in sys.argv[3:])}); n, nz, L = int(o["n"]), int(o["nz"]), o["L"]
    t = open(sys.argv[1]).read().rstrip(); p = json.loads(t if t.endswith("]") else t + "]")[0]["p"]; kr.textures(); d, names = shader()
    E = np.zeros(260, "f4"); a, e = np.radians(o["sunaz"]), np.radians(o["sunel"]); E[:11] = [nz, o["z0"], o["dz"], o["camz"], o["far"], np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e), o["camhi"], o["zlo"], o["zhi"]]
    E[140:140 + len(names)] = [p.get("CloudRealKit" + k, kr.KIT.get(k, 0.)) for k in names]
    light(E, o["sunel"], p["SunIntensity"]); cu, cv = uv_of(o["ce"], o["cn"]); g = (np.arange(n) + .5) / n; V = np.lib.format.open_memmap(sys.argv[2], "w+", "f2", (nz, n, n)); W = np.lib.format.open_memmap(sys.argv[2].replace(".npy", "_look.npy"), "w+", "f4", (2, nz, n, n)) if o["look"] else None; t0 = time.time(); b = o["band"] / L
    pos = lambda x, c: (x - c + .5) % 1      # 0～1，0 和 1 就是接縫
    jobs, meta, flag = [], [], []
    for j, y in enumerate(g):
        for dv in ((0, 1) if pos(y, cv) < b else (0,)):
            wv = 1. if pos(y, cv) >= b else (pos(y, cv) / b if dv == 0 else 1 - pos(y, cv) / b)
            for du, idx in ((0, np.arange(n)), (1, np.nonzero(pos(g, cu) < b)[0])):
                if not len(idx): continue
                q = np.stack(world(g[idx], np.full(len(idx), y), cu, cv), -1); q += np.array([-.907044, .421036]) * du * L + np.array([.421036, .907044]) * dv * L
                pu = pos(g[idx], cu) / b; wu = np.where(pu >= 1, 1., pu) if du == 0 else 1 - pu
                jobs.append((d, E, q.astype("f4"))); flag.append((du, dv)); meta.append((j, idx, (wu * wv * wu ** 0).astype("f4")))
    if o["raw"]:      # 接縫兩邊的兩份雲分開存（own、往東一圈的那份、往北的、斜對面的），由 kit_to_vol.py 混「離雲面多遠」。混濃度的話，雲底高度不同的兩份一過門檻就跳一階，會留一道直的崖（12-30）
        nb = int(np.ceil(n * b)) + 1; bi = lambda x, c: np.round(pos(x, c) * n - .5).astype(int); St = {}
        for k, sh in (("x", (nz, n, nb)), ("y", (nz, nb, n)), ("xy", (nz, nb, nb))): St[k] = np.lib.format.open_memmap(sys.argv[2].replace(".npy", "_%s.npy" % k), "w+", "f2", sh)
        with get_context("spawn").Pool(int(os.environ.get("AZR_J", 4))) as P:
            for (j, idx, _), (du, dv), r in zip(meta, flag, P.imap(work, jobs, chunksize=2)):
                e = r[..., 0].T; jb = bi(g[j], cv)
                if not du and not dv: V[:, j, idx] = e
                elif du and not dv: St["x"][:, j, bi(g[idx], cu)] = e
                elif dv and not du: St["y"][:, jb, idx] = e
                else: St["xy"][:, jb, bi(g[idx], cu)] = e
        np.save(sys.argv[2].replace(".npy", "_seam.npy"), np.array([cu, cv, b])); print("秒", round(time.time() - t0, 1), V.shape); sys.exit()
    with get_context("spawn").Pool(int(os.environ.get("AZR_J", 4))) as P:
        for i, r in enumerate(P.imap(work, jobs, chunksize=2)): j, idx, w = meta[i]; V[:, j, idx] += (r[..., 0] * w[:, None]).T.astype("f2"); W is None or [W[c].__setitem__((slice(None), j, idx), W[c][:, j, idx] + (r[..., 0].astype("f4") * r[..., 1 + c] * w[:, None]).T) for c in (0, 1)]
    print("秒", round(time.time() - t0, 1), V.shape)
