# -*- coding: utf-8 -*-
"""第二關 ANZU 的網格、貼圖、材質（/Game/AzrWeather/Anzu）。先跑 tools/ue/anzu/make_anzu.py，再：
  UnrealEditor-Cmd <repo>/ue/AzureRequiem.uproject -run=pythonscript -script=<repo>/ue/Scripts/build_anzu.py      （環境變數 AZR_ANZU_DIR＝make_anzu.py 的輸出；AZR_ANZU_STEP=mat 只做材質）"""
import glob, os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_f14 as f, build_weather_content as bw

SRC = os.environ.get("AZR_ANZU_DIR", "D:/Azure_Unreal/ue_import/anzu_ue"); DIR = bw.ROOT + "/Anzu"; USH = "/Project/AzrWeather/AzrAnzu.ush"; F1, F3, P = f.F1, f.F3, f.P; F2, F4 = U.CustomMaterialOutputType.CMOT_FLOAT2, U.CustomMaterialOutputType.CMOT_FLOAT4
ST = U.MaterialSamplerType


def textures():
    bw.TEX_DIR = DIR; fs = sorted(glob.glob(SRC + "/T_Anzu_*.png"))
    if len(fs) != 7: raise RuntimeError("ANZU 的貼圖沒有齊：%s 有 %d 張" % (SRC, len(fs)))
    for p in fs:
        n = os.path.splitext(os.path.basename(p))[0]; t = bw.import_texture(SRC, n + ".png", n); C = U.TextureCompressionSettings
        bw.setp(t, "srgb", "_Base" in n); bw.setp(t, "compression_settings", C.TC_NORMALMAP if "_Norm" in n else C.TC_BC7); bw.setp(t, "never_stream", True)
        if "_Norm" in n: bw.setp(t, "flip_green_channel", True)      # glTF 的法線圖綠色朝上，Unreal 朝下
        bw.EAL.save_loaded_asset(t)


def hexes():
    """六角格的表（tools/ue/anzu/hex/bake.py 產生的 T_AnzuHex.png）。是整數不是顏色：不能壓縮、不能轉顏色、不能縮小"""
    bw.TEX_DIR = DIR; t = bw.import_texture(SRC, "T_AnzuHex.png", "T_AnzuHex"); bw.set_texture_settings(t, False, False); bw.setp(t, "never_stream", True); bw.EAL.save_loaded_asset(t)


def table(g): t = g.node(U.MaterialExpressionTextureObject, -1900); bw.setp(t, "texture", bw.EAL.load_asset(DIR + "/T_AnzuHex")); bw.setp(t, "sampler_type", ST.SAMPLERTYPE_LINEAR_COLOR); return ("Hexes", t)


def blanks():
    """材質的預設貼圖用 4×4 的小圖：材質整場留著（換到第二關才不用再編著色器），預設掛真的貼圖的話，那幾張在第一、三關也放不掉"""
    import struct, tempfile, zlib
    bw.TEX_DIR = DIR; d = tempfile.mkdtemp(); K = lambda t, b: struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b)); C = U.TextureCompressionSettings
    for n, rgb in (("T_AnzuBlank_Base", (128, 128, 128)), ("T_AnzuBlank_Surf", (128, 128, 0)), ("T_AnzuBlank_Norm", (128, 128, 255))):
        with open(os.path.join(d, n + ".png"), "wb") as o: o.write(b"\x89PNG\r\n\x1a\n" + K(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0)) + K(b"IDAT", zlib.compress((b"\0" + bytes(rgb) * 4) * 4)) + K(b"IEND", b""))
        t = bw.import_texture(d, n + ".png", n); bw.setp(t, "srgb", "_Base" in n); bw.setp(t, "compression_settings", C.TC_NORMALMAP if "_Norm" in n else C.TC_BC7); bw.setp(t, "never_stream", True); bw.EAL.save_loaded_asset(t); os.remove(os.path.join(d, n + ".png"))
    os.rmdir(d)


def new(name, **kw):
    m = bw.load_or_create(DIR + "/" + name, U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(m)
    for k, v in kw.items(): bw.setp(m, k, v)
    return m, bw.Graph(m, bw.EAL.load_asset(bw.MPC_PATH))


def uv(g, i): t = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(t, "coordinate_index", i); return t
def world(g): return g.node(U.MaterialExpressionWorldPosition, -1900)
def cam(g): return g.node(U.MaterialExpressionCameraVectorWS, -1900)
def V(g, n, v=(0, 0, 0, 0)): return (n, f.vec(g, n, v))
def S(g, n, v=0.0): return (n, f.scalar(g, n, v))


def tex(g, name, asset, kind):
    e = g.node(U.MaterialExpressionTextureSampleParameter2D, -1900); bw.setp(e, "parameter_name", name); bw.setp(e, "texture", bw.EAL.load_asset(DIR + "/" + asset)); bw.setp(e, "sampler_type", kind); return (e, "RGB")


def hull():
    m, g = new("M_AzrAnzu", shading_model=U.MaterialShadingModel.MSM_DEFAULT_LIT, blend_mode=U.BlendMode.BLEND_MASKED, opacity_mask_clip_value=.5)
    spots = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(spots, "parameter_name", "Spots"); bw.setp(spots, "texture", bw.EAL.load_asset(DIR + "/T_AnzuBlank_Surf")); bw.setp(spots, "sampler_type", ST.SAMPLERTYPE_LINEAR_COLOR)
    o = {"Rough": F1, "Met": F1, "Glow": F3}; vc = g.node(U.MaterialExpressionVertexColor, -1900)
    c = g.custom("機身和戰損", "float3 B, E; float R, M; AzrAnzu_Hull(AzrAnzu_Web(W, RootAt.xyz, AxisX.xyz, AxisY.xyz, AxisZ.xyz), Tex, Surf, float3(T1.y, T2.x, -T1.x) * 0.01, RoughK, Metal, HasTex, State, ChargeAt.xyz, Time, Spots, Hexes, SpotCount, Cloak, Span, B, R, M, E);\nE = AzrAnzu_Vivid(E, Vivid); B *= Paint; Rough = R; Met = M; Glow = (E + GlowUv * float3(0.0, Uv.x, Uv.y) + GlowUv * float3(Uv.x * 0.13, 0.0, 0.0)) * AzrFx_FlameNits(View.OneOverPreExposure) + B * AzrAnzu_FromBelow(Nw.z, Bounce); return B;",
        [("Nw", g.node(U.MaterialExpressionPixelNormalWS, -1900)), S(g, "Bounce"), S(g, "Paint", 1), S(g, "Vivid", 1), ("W", world(g)), V(g, "RootAt"), V(g, "AxisX", (1, 0, 0, 0)), V(g, "AxisY", (0, 1, 0, 0)), V(g, "AxisZ", (0, 0, 1, 0)), ("Tex", tex(g, "Base", "T_AnzuBlank_Base", ST.SAMPLERTYPE_COLOR)), ("Surf", tex(g, "Surface", "T_AnzuBlank_Surf", ST.SAMPLERTYPE_LINEAR_COLOR)), ("T1", uv(g, 1)), ("T2", uv(g, 2)),
         ("RoughK", (vc, "R")), S(g, "Metal", .35), S(g, "HasTex", 1), V(g, "State"), V(g, "ChargeAt"), S(g, "Time"), ("Spots", spots), table(g), S(g, "SpotCount"), V(g, "Cloak", (1, 1, 0, -1)), V(g, "Span", (-100, 300, 0, 0)), S(g, "GlowUv"), ("Uv", uv(g, 0))], F3, include=USH, outputs=list(o.items()))
    g.prop(c, P.MP_BASE_COLOR); g.prop(c, P.MP_ROUGHNESS, "Rough"); g.prop(c, P.MP_METALLIC, "Met"); g.prop(c, P.MP_EMISSIVE_COLOR, "Glow")
    g.prop(g.custom("法線", "return HasTex > 0.5 ? normalize(float3(N.xy * NormK, N.z)) : float3(0, 0, 1);", [("N", tex(g, "Normal", "T_AnzuBlank_Norm", ST.SAMPLERTYPE_NORMAL)), S(g, "NormK", 1), S(g, "HasTex", 1)], F3), P.MP_NORMAL)
    # 迷彩淡出淡入：一點一點消失（網頁 alphaHash），不是半透明，雲照樣擋得住
    g.prop(g.custom("看得到幾成", "const float3 P = AzrAnzu_Web(W, RootAt.xyz, AxisX.xyz, AxisY.xyz, AxisZ.xyz);\n[branch] if (Cloak.x < 0.999) { if (AzrAnzu_Open(P, Cloak, Span, AzrAnzu_Hex(Hexes, P, AZR_HEX_13)) < 0.0) return -1.0; }\nreturn Show + 0.5 - InterleavedGradientNoise(Parameters.SvPosition.xy, ResolvedView.StateFrameIndexMod8) * 0.998 - 0.001;",
        [("W", world(g)), V(g, "RootAt"), V(g, "AxisX", (1, 0, 0, 0)), V(g, "AxisY", (0, 1, 0, 0)), V(g, "AxisZ", (0, 0, 1, 0)), V(g, "Cloak", (1, 1, 0, -1)), V(g, "Span", (-100, 300, 0, 0)), S(g, "Show", 1), table(g)], F1, include=USH), P.MP_OPACITY_MASK); f.finish(m)


def cloak():
    """還沒現形的地方：折彎後面的畫面，輪廓有一點反光。只有最前面那一層算（自訂深度），機身互相重疊的地方才不會折兩次"""
    m, g = new("M_AzrAnzuCloak", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_ALPHA_COMPOSITE, refraction_method=U.RefractionMode.RM_2D_OFFSET, apply_cloud_fogging=True, two_sided=False)
    def ins(): d = g.node(U.MaterialExpressionSceneTexture, -1900); bw.setp(d, "scene_texture_id", U.SceneTextureId.PPI_CUSTOM_DEPTH); return [("Front", (d, "Color")), ("W", world(g)), V(g, "RootAt"), V(g, "AxisX", (1, 0, 0, 0)), V(g, "AxisY", (0, 1, 0, 0)), V(g, "AxisZ", (0, 0, 1, 0)), V(g, "Cloak", (0, 1, 0, -1)), V(g, "Span", (-100, 300, 0, 0)), ("N", g.node(U.MaterialExpressionVertexNormalWS, -1900)), S(g, "Time"), S(g, "Gate"), ("Keep", f.keep(g)), table(g)]
    pre = """const float3 P = AzrAnzu_Web(W, RootAt.xyz, AxisX.xyz, AxisY.xyz, AxisZ.xyz), H = AzrAnzu_Hex(Hexes, P, AZR_HEX_13); const float o = AzrAnzu_Open(P, Cloak, Span, H);
if (Parameters.SvPosition.w > Front.r * 1.002 + 100.0 || (o >= 0.0 && Cloak.x > 0.0005)) return 0.0;
const float Near = exp(min(o, 0.0) * 16.0) * saturate(Cloak.z);
"""
    g.prop(g.custom("折射", pre + "return AzrCloak_Bend(GetViewportUV(Parameters), normalize(mul(N, (float3x3)ResolvedView.TranslatedWorldToView)) * float3(1, 1, -1), ResolvedView.ViewSizeAndInvSize.x * ResolvedView.ViewSizeAndInvSize.w, Time, Gate * Keep, H, Near);", ins(), F2, include=USH), P.MP_REFRACTION)
    env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", ST.SAMPLERTYPE_LINEAR_COLOR)
    c = g.custom("反光", "Cover = 0.0;\n" + pre + "const float4 c = AzrCloak_Sheen(normalize(N), Vw, AzrAnzu_S(P, Span), Time, Gate * Keep, H, Near, Env, EnvSampler, View.OneOverPreExposure); const float Far = lerp(0.25, 1.0, smoothstep(40000.0, 130000.0, Parameters.SvPosition.w)) * Gate * Keep; const float4 d = AzrCloak_Far(normalize(N), Vw, AzrAnzu_S(P, Span), Time, AzrAnzu_Hex(Hexes, P, AZR_HEX_32), AzrAir_Env(Env, EnvSampler, float3(0.0, 0.0, 1.0), 4.0), View.OneOverPreExposure, Far, Glass, Lit); Cover = 1.0 - (1.0 - c.a) * (1.0 - d.a); return c.rgb + d.rgb;", ins() + [("Vw", cam(g)), ("Env", env), S(g, "Glass", 1), S(g, "Lit", 1)], F3, include=USH, outputs=[("Cover", F1)])
    g.prop(c, P.MP_EMISSIVE_COLOR); g.prop(c, P.MP_OPACITY, "Cover"); f.finish(m)


def fx():
    m, g = new("M_AzrAnzuFx", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_ALPHA_COMPOSITE, apply_cloud_fogging=True, two_sided=True)
    raw = "const float3 P = float3(T1.y, T2.x, -T1.x) * 0.01;"; kp = f.keep(g)
    ins = [S(g, "Kind"), ("Uv", uv(g, 0)), ("T1", uv(g, 1)), ("T2", uv(g, 2)), ("N", g.node(U.MaterialExpressionVertexNormalWS, -1900)), ("Vw", cam(g)), V(g, "A"), V(g, "AxisX", (1, 0, 0, 0)), V(g, "AxisY", (0, 1, 0, 0)), V(g, "AxisZ", (0, 0, 1, 0)), ("Keep", kp)]
    call = raw + " const float4 c = Keep * (Kind > 6.5 ? smoothstep(600.0, 5000.0, Parameters.SvPosition.w) : 1.0) * AzrAnzu_Fx(Kind, P, Uv.y, normalize(N), Vw, A, AxisX.xyz, AxisY.xyz, AxisZ.xyz);"
    c = g.custom("發光的東西", call + " Cover = c.a; return c.rgb * AzrFx_FlameNits(View.OneOverPreExposure);", ins, F3, include=USH, outputs=[("Cover", F1)]); g.prop(c, P.MP_EMISSIVE_COLOR); g.prop(c, P.MP_OPACITY, "Cover")
    f.finish(m)


def shock():
    """震盪束和充能的光球（AzrShock.ush）：一個方塊只畫背面，每個點自己算穿過光束的哪一段。被雲擋幾成照光束真正的距離算，不照方塊的面"""
    m, g = new("M_AzrShock", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_ALPHA_COMPOSITE, apply_cloud_fogging=False, two_sided=True, disable_depth_test=True); T = []
    for n, rt in zip(("Cover", "Dist", "Cover2", "Dist2"), f.azr_cloud_fx.targets()): e = g.node(U.MaterialExpressionTextureObject, -1900); bw.setp(e, "texture", rt); bw.setp(e, "sampler_type", ST.SAMPLERTYPE_LINEAR_COLOR); T.append((n, e))
    c = g.custom("震盪束", """Cover0 = 0.0; if (Parameters.TwoSidedSign > 0.0) return float3(0, 0, 0);
const float3 O = (Cam - From.xyz) * 0.01, D = -normalize(Vw); const float Cs = max(dot(D, ResolvedView.ViewForward), 0.05), Far = SceneZ * 0.01 / Cs, Dt = InterleavedGradientNoise(Parameters.SvPosition.xy, ResolvedView.StateFrameIndexMod8); float At = 1.0e6;
float4 c = 0.0; [branch] if (Kind < 0.5) c = AzrShock_Beam(O, D, AxisX.xyz, AxisY.xyz, AxisZ.xyz, A.x, A.y, From.w, A.z, A.w, Far, Dt, 2.0 * ResolvedView.ViewSizeAndInvSize.z / ResolvedView.ViewToClip[0][0], At); else if (Kind < 1.5) c = AzrShock_Charge(O, D, AxisX.xyz, AxisY.xyz, AxisZ.xyz, A.x, A.z, A.w, Far, Dt, At); else c = AzrShock_Fronts(O, D, AxisX.xyz, AxisY.xyz, AxisZ.xyz, A.x, A.z, A.w, Far, 2.0 * ResolvedView.ViewSizeAndInvSize.z / ResolvedView.ViewToClip[0][0], At);      // 不能寫成 ? :，那樣兩邊都會算，At 會被另一邊蓋掉
float k = 0.0; [branch] if (c.a + dot(c.rgb, 1.0) > 0.0) { [loop] for (int q = 0; q < 8; q++) k += 0.125 * AzrCloudFx_Keep(GetViewportUV(Parameters) + float2((q & 3) - 1, (q >> 2) * 2 - 1) * ResolvedView.ViewSizeAndInvSize.zw, ResolvedView.ViewSizeAndInvSize.xy, At, ResolvedView.StateFrameIndex, Cover, Dist, Cover2, Dist2); }      // 取 8 點平均：雲是隔幾點輪流畫的，距離一直行一直行不一樣，只讀一點光束會被切成梳子（12-31 雲端看過）
if (Kind < 0.5) k = lerp(k, 1.0, AzrSk_Clear(O, D, AxisX.xyz, A.x, At)); Cover0 = c.a * k; return c.rgb * k * AzrFx_FlameNits(View.OneOverPreExposure);""",
        [S(g, "Kind"), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1900)), ("Vw", cam(g)), ("SceneZ", g.node(U.MaterialExpressionSceneDepth, -1900)), V(g, "From"), V(g, "A"), V(g, "AxisX", (1, 0, 0, 0)), V(g, "AxisY", (0, 1, 0, 0)), V(g, "AxisZ", (0, 0, 1, 0))] + T, F3, include="/Project/AzrWeather/AzrShock.ush", outputs=[("Cover0", F1)])
    g.prop(c, P.MP_EMISSIVE_COLOR); g.prop(c, P.MP_OPACITY, "Cover0"); f.finish(m)


def wake():
    m, g = new("M_AzrAnzuWake", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_TRANSLUCENT, apply_cloud_fogging=True, two_sided=True)
    env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", ST.SAMPLERTYPE_LINEAR_COLOR)
    c = g.custom("雲頂的尾流：顏色只有反照率，亮度來自四周實景和太陽", "const float4 c = AzrAnzu_Wake(float2(W.y, -W.x) * 0.01, float4(T0, T1), Time); Cover = c.a * Keep; return c.rgb * AzrFx_MistLit(Vw, Env, EnvSampler);", [("W", world(g)), ("T0", uv(g, 0)), ("T1", uv(g, 1)), S(g, "Time"), ("Vw", cam(g)), ("Env", env), ("Keep", f.keep(g))], F3, include=USH, outputs=[("Cover", F1)])
    g.prop(c, P.MP_EMISSIVE_COLOR); g.prop(c, P.MP_OPACITY, "Cover"); f.finish(m)


def debris():
    m, g = new("M_AzrAnzuDebris", shading_model=U.MaterialShadingModel.MSM_DEFAULT_LIT, two_sided=True, used_with_instanced_static_meshes=True); d = []
    for i in range(3): e = g.node(U.MaterialExpressionPerInstanceCustomData, -1900); bw.setp(e, "data_index", i); bw.setp(e, "const_default_value", .1); d.append(("rgb"[i].upper(), e))
    g.prop(g.custom("碎片的顏色", "return float3(R, G, B);", d, F3), P.MP_BASE_COLOR); f.const(g, P.MP_ROUGHNESS, .88); f.const(g, P.MP_METALLIC, .3); f.finish(m)


if __name__ == "__main__":
    if os.environ.get("AZR_ANZU_STEP") != "mat":
        textures(); n = U.AzrF14.save_meshes(SRC + "/anzu.bin", DIR + "/SM_Anzu_"); print("[build_anzu] 網格 %d 個" % n)
        if n != 19: raise RuntimeError("ANZU 的網格沒有存齊：%d" % n)
    only = os.environ.get("AZR_ANZU_MAT", "")      # 只做一個材質：blanks、hexes、hull、cloak、fx、shock、wake、debris
    for k in (blanks, hexes, hull, cloak, fx, shock, wake, debris):
        if not only or k.__name__ == only: k()
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    print("[build_anzu] 完成")
