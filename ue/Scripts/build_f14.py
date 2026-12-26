# -*- coding: utf-8 -*-
"""F-14：貼圖、網格、機身材質 M_AzrF14、玻璃材質 M_AzrF14Glass → /Game/AzrWeather/F14。素材由 tools/ue/f14/make_f14.py 產生，放在 AZR_F14_DIR（不進 repo）。
UnrealEditor-Cmd <uproject> -run=pythonscript -script=<這個檔> -AllowCommandletRendering -unattended      失敗會丟出例外，結束碼不是 0。說明 ue/docs/f14.md"""
import glob, os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw

SRC = os.environ.get("AZR_F14_DIR", "D:/azr_store/f14_ue"); DIR = bw.ROOT + "/F14"; USH = "/Project/AzrWeather/AzrAircraft.ush"
F1, F3, P = U.CustomMaterialOutputType.CMOT_FLOAT1, U.CustomMaterialOutputType.CMOT_FLOAT3, U.MaterialProperty


def textures():
    bw.TEX_DIR = DIR; n = 0
    for f in sorted(glob.glob(SRC + "/T_F14_*.png")):
        t = bw.import_texture(SRC, os.path.basename(f), os.path.splitext(os.path.basename(f))[0])
        if t: bw.setp(t, "srgb", "_FX_" not in f); bw.setp(t, "never_stream", True); bw.EAL.save_loaded_asset(t); n += 1
    print("[build_f14] 貼圖 %d 張" % n); return n


def scalar(g, name, v):
    e = g.node(U.MaterialExpressionScalarParameter, -1900); bw.setp(e, "parameter_name", name); bw.setp(e, "default_value", v); return e


def common(g):
    base = g.node(U.MaterialExpressionTextureSampleParameter2D, -1900); bw.setp(base, "parameter_name", "Base"); bw.setp(base, "texture", bw.EAL.load_asset(DIR + "/T_F14_25"))
    env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    return base, env, [("N", g.node(U.MaterialExpressionPixelNormalWS, -1900)), ("V", g.node(U.MaterialExpressionCameraVectorWS, -1900)), ("Env", env)]


def const(g, mat_prop, v):
    c = g.node(U.MaterialExpressionConstant, -400); bw.setp(c, "r", v); g.prop(c, mat_prop)


def finish(mat):
    err = list(bw.MEL.recompile_material(mat) or [])
    if err: raise RuntimeError("%s 編譯錯誤：%s" % (mat.get_name(), err))
    bw.EAL.save_loaded_asset(mat)


def skin(mpc):
    mat = bw.load_or_create(DIR + "/M_AzrF14", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat); bw.setp(mat, "shading_model", U.MaterialShadingModel.MSM_CLEAR_COAT); bw.setp(mat, "two_sided", True)
    g = bw.Graph(mat, mpc); base, env, nv = common(g); m, r, c, cr, nz = scalar(g, "Metal", .75), scalar(g, "Rough", .42), scalar(g, "Coat", .81), scalar(g, "CoatRough", .07), scalar(g, "NozzleClose", 0.0)
    ao = g.node(U.MaterialExpressionVertexColor, -1900); col = g.custom("漆的深淺", "return Tex * K;", [("Tex", (base, "RGB")), ("K", scalar(g, "Albedo", 1.0))], F3); g.prop(col, P.MP_BASE_COLOR); g.prop(m, P.MP_METALLIC); g.prop(r, P.MP_ROUGHNESS); g.prop(c, P.MP_CUSTOM_DATA0); g.prop(cr, P.MP_CUSTOM_DATA1)
    e = g.custom("環境光和倒影：飛機四周的實景", "return AzrAir_Skin(Base, Metal, Rough, Coat, CoatRough, AO, N, V, Env, EnvSampler);", [("Base", col), ("Metal", m), ("Rough", r), ("Coat", c), ("CoatRough", cr), ("AO", (ao, "R"))] + nv, F3, include=USH)
    g.prop(e, P.MP_EMISSIVE_COLOR); const(g, P.MP_AMBIENT_OCCLUSION, 0.0)      # AO 0＝關掉引擎那一份位置不對的天光（見 AzrAircraft.ush）；不影響太陽直射
    uv = []
    for i in (1, 2): t = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(t, "coordinate_index", i); uv.append(t)
    d = g.custom("噴口收口：模型自己的形變", "return float3(A.xy, B.x) * K;", [("A", uv[0]), ("B", uv[1]), ("K", nz)], F3); x = g.node(U.MaterialExpressionTransform, -500); bw.setp(x, "transform_source_type", U.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_LOCAL); bw.setp(x, "transform_type", U.MaterialVectorCoordTransform.TRANSFORM_WORLD)
    lift = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(lift, "parameter_name", "Lift"); bw.setp(lift, "default_value", U.LinearColor(0, 0, 0, 0))
    g.connect(d, "", x, "")      # Lift：整片往機背方向抬幾公分（世界方向，AzrF14.cpp 每格給）。不可以沿每個面的法線抬，邊會裂開漏光。模型的擾流板和機翼表面只差 0.2～2 公釐，側看時兩層搶著露出來，翼面上一格一格閃黑點（5137669 實錄）
    g.prop(g.custom("噴口收口＋擾流板抬高", "return D + Lift.rgb;", [("D", x), ("Lift", (lift, "RGBA"))], F3), P.MP_WORLD_POSITION_OFFSET); finish(mat)


def glass(mpc):
    """座艙罩：看得到裡面，斜看反光變強；反光是四周實景，太陽亮點由引擎的燈打。離鏡頭近，雲照每一點的距離蓋上去"""
    mat = bw.load_or_create(DIR + "/M_AzrF14Glass", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT), ("blend_mode", U.BlendMode.BLEND_ALPHA_COMPOSITE), ("translucency_lighting_mode", U.TranslucencyLightingMode.TLM_SURFACE_PER_PIXEL_LIGHTING), ("apply_cloud_fogging", True), ("two_sided", False)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); base, env, nv = common(g); f0 = scalar(g, "GlassF0", .06); tint = scalar(g, "GlassTint", .10)
    zero = g.node(U.MaterialExpressionConstant3Vector, -400); g.prop(zero, P.MP_BASE_COLOR); const(g, P.MP_METALLIC, 0.0); const(g, P.MP_ROUGHNESS, .08); const(g, P.MP_SPECULAR, .6); const(g, P.MP_AMBIENT_OCCLUSION, 0.0)
    g.prop(g.custom("玻璃反光", "return AzrAir_Fresnel(N, V, F0) * AzrAir_Env(Env, EnvSampler, reflect(-V, N), 0.6);", nv + [("F0", f0)], F3, include=USH), P.MP_EMISSIVE_COLOR)
    g.prop(g.custom("玻璃擋掉多少", "return saturate(Tint + (1.0 - Tint) * AzrAir_Fresnel(N, V, F0));", nv + [("F0", f0), ("Tint", tint)], F1, include=USH), P.MP_OPACITY); finish(mat)


def fx(mpc):
    """後燃器（自己發光、相加）和水氣（吃太陽、雲影、四周實景）。看板由 AzrF14Fx.cpp 每格排好，數字放在三組貼圖座標；上色在 AzrAircraftFx.ush"""
    H = "/Project/AzrWeather/AzrAircraftFx.ush"; T2 = lambda g, n, t: (lambda e: (bw.setp(e, "parameter_name", n), bw.setp(e, "texture", bw.EAL.load_asset(DIR + "/T_F14_FX_" + t)), bw.setp(e, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR), e)[-1])(g.node(U.MaterialExpressionTextureObjectParameter, -1900))
    def uvs(g):
        r = []
        for i in range(3): t = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(t, "coordinate_index", i); r.append(t)
        return r
    mat = bw.load_or_create(DIR + "/M_AzrF14Flame", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_UNLIT), ("blend_mode", U.BlendMode.BLEND_ADDITIVE), ("apply_cloud_fogging", True), ("two_sided", True)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); a, b, c = uvs(g); ps = []
    for i in range(4): e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", "P%d" % i); ps.append(("P%d" % i, (e, "RGBA")))
    g.prop(g.custom("後燃器火焰", "return AzrFx_Flame(Uv, Part, Ax, P0, P1, P2, P3, Side, SideSampler, Noise, NoiseSampler, Rear, RearSampler) * AzrFx_FlameNits(View.OneOverPreExposure);", [("Uv", a), ("Part", b), ("Ax", c)] + ps + [(n, T2(g, n, n)) for n in ("Side", "Noise", "Rear")], F3, include=H), P.MP_EMISSIVE_COLOR); finish(mat)
    mat = bw.load_or_create(DIR + "/M_AzrF14Mist", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT), ("blend_mode", U.BlendMode.BLEND_TRANSLUCENT), ("translucency_lighting_mode", U.TranslucencyLightingMode.TLM_SURFACE_PER_PIXEL_LIGHTING), ("apply_cloud_fogging", True), ("two_sided", True), ("tangent_space_normal", False)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); a, b, c = uvs(g); env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    n, v = g.node(U.MaterialExpressionVertexNormalWS, -1900), g.node(U.MaterialExpressionCameraVectorWS, -1900); al = g.node(U.MaterialExpressionConstant3Vector, -400); bw.setp(al, "constant", U.LinearColor(.5, .5, .5, 1)); g.prop(al, P.MP_BASE_COLOR)
    const(g, P.MP_METALLIC, 0.0); const(g, P.MP_ROUGHNESS, 1.0); const(g, P.MP_SPECULAR, 0.0); const(g, P.MP_AMBIENT_OCCLUSION, 0.0); sun = g.node(U.MaterialExpressionSkyAtmosphereLightDirection, -1900)
    g.prop(g.custom("法線朝太陽", "return normalize(L) * Parameters.TwoSidedSign;", [("L", sun)], F3), P.MP_NORMAL); g.prop(g.custom("四周實景照到水氣", "return AzrFx_MistAmb(V, Env, EnvSampler);", [("V", v), ("Env", env)], F3, include=H), P.MP_EMISSIVE_COLOR)
    o = g.custom("水氣多濃", "return AzrFx_Mist(Uv, Kind, A.x, N, V, Time, Puff, PuffSampler);", [("Uv", a), ("Kind", b), ("A", c), ("N", n), ("V", v), ("Time", scalar(g, "Time", 0.0)), ("Puff", T2(g, "Puff", "Puff"))], F1, include=H); f = g.node(U.MaterialExpressionDepthFade, -400); bw.setp(f, "fade_distance_default", 60.0); g.connect(o, "", f, ["Opacity", "InOpacity"]); g.prop(f, P.MP_OPACITY); finish(mat)
    mat = bw.load_or_create(DIR + "/M_AzrF14Heat", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)      # 熱浪：只把後面的畫面晃一晃，自己不畫顏色
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_UNLIT), ("blend_mode", U.BlendMode.BLEND_TRANSLUCENT), ("refraction_method", U.RefractionMode.RM_2D_OFFSET), ("two_sided", True)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); a, b, c = uvs(g); const(g, P.MP_OPACITY, 0.0); g.prop(g.custom("熱浪", "return AzrFx_Heat(Uv, L.x, A.x, Time) * float2(View.ViewSizeAndInvSize.y * View.ViewSizeAndInvSize.z, 1.0);", [("Uv", a), ("L", b), ("A", c), ("Time", scalar(g, "Time", 0.0))], U.CustomMaterialOutputType.CMOT_FLOAT2, include=H), P.MP_REFRACTION); finish(mat)


if __name__ == "__main__":
    step = os.environ.get("AZR_F14_STEP", "all")
    if step != "mat":
        if textures() < 2: raise RuntimeError("沒有貼圖：AZR_F14_DIR=%s" % SRC)
        n = U.AzrF14.save_meshes(SRC + "/f14.bin"); print("[build_f14] 網格 %d 個" % n)
        if n < 20: raise RuntimeError("網格沒有存齊：%d" % n)
    mpc = bw.EAL.load_asset(bw.MPC_PATH); skin(mpc); glass(mpc); fx(mpc)
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    print("[build_f14] 完成")
