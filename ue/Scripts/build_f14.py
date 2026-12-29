# -*- coding: utf-8 -*-
"""F-14：貼圖、網格、機身材質 M_AzrF14、玻璃材質 M_AzrF14Glass → /Game/AzrWeather/F14。素材由 tools/ue/f14/make_f14.py 產生，放在 AZR_F14_DIR（不進 repo）。
UnrealEditor-Cmd <uproject> -run=pythonscript -script=<這個檔> -AllowCommandletRendering -unattended      失敗會丟出例外，結束碼不是 0。說明 ue/docs/f14.md"""
import glob, os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
try: import azr_cloud_fx      # 前面的雲擋掉幾成（快速雲那邊提供）；整合版還沒併進來時當成沒有雲擋，引擎雲仍靠 apply_cloud_fogging
except ImportError: azr_cloud_fx = None

SRC = os.environ.get("AZR_F14_DIR", "D:/azr_store/f14_ue"); DIR = bw.ROOT + "/F14"; USH = "/Project/AzrWeather/AzrAircraft.ush"
F1, F3, P = U.CustomMaterialOutputType.CMOT_FLOAT1, U.CustomMaterialOutputType.CMOT_FLOAT3, U.MaterialProperty


def textures():
    bw.TEX_DIR = DIR; n = 0
    for f in sorted(glob.glob(SRC + "/T_F14_*.png")):
        t = bw.import_texture(SRC, os.path.basename(f), os.path.splitext(os.path.basename(f))[0])
        if t: bw.setp(t, "srgb", "_FX_" not in f); "_Brushed" in f and bw.setp(t, "compression_settings", U.TextureCompressionSettings.TC_NORMALMAP); bw.setp(t, "never_stream", True); bw.EAL.save_loaded_asset(t); n += 1
    print("[build_f14] 貼圖 %d 張" % n); return n


def scalar(g, name, v):
    e = g.node(U.MaterialExpressionScalarParameter, -1900); bw.setp(e, "parameter_name", name); bw.setp(e, "default_value", v); return e


def common(g):
    base = g.node(U.MaterialExpressionTextureSampleParameter2D, -1900); bw.setp(base, "parameter_name", "Base"); bw.setp(base, "texture", bw.EAL.load_asset(DIR + "/T_F14_25"))
    # Unreal 的畫面是好幾格疊起來的，壁板線會比網頁版糊；塗裝往清楚的一層取（BaseBias，負的比較清楚）
    bw.setp(base, "mip_value_mode", U.TextureMipValueMode.TMVM_MIP_BIAS); g.connect(scalar(g, "BaseBias", 0.0), "", base, ["MipBias", "Bias", "MipValue"])
    env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    return base, env, [("N", g.node(U.MaterialExpressionPixelNormalWS, -1900)), ("V", g.node(U.MaterialExpressionCameraVectorWS, -1900)), ("Env", env)]


def tone(g):
    """Unreal 調色曲線的表（AzrTone.h 每格給；預設 0＝不換算）"""
    r = []
    for n in ("ToneF0", "ToneF1", "ToneI0", "ToneI1"): e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", n); bw.setp(e, "default_value", U.LinearColor(0, 0, 0, 0)); r.append((n, (e, "RGBA")))
    return r


def night(g):
    """夜裡只照飛機的月光（網頁 aircraftNight）：MoonDir.xyz 方向、.w＝四周實景的倍率（amb，白天 1）；MoonCol.rgb 強度（白天 0）、.a＝引擎燈光的倍率（dirK，白天 1）。AzrF14.cpp 每格給"""
    d, c = g.node(U.MaterialExpressionVectorParameter, -1900), g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(d, "parameter_name", "MoonDir"); bw.setp(d, "default_value", U.LinearColor(0, 0, 1, 1)); bw.setp(c, "parameter_name", "MoonCol"); bw.setp(c, "default_value", U.LinearColor(0, 0, 0, 1))
    f = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(f, "parameter_name", "MoonFill"); bw.setp(f, "default_value", U.LinearColor(0, 0, 0, 0))
    m = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(m, "parameter_name", "MoonScene"); bw.setp(m, "default_value", U.LinearColor(0, 0, 1, 0))      # 場景的月光：xyz 月亮真正的方向、.w 強度（網頁 moonLight × dirK），顏色固定
    return [("MoonDir", (d, "RGBA")), ("MoonCol", (c, "RGBA")), ("MoonFill", (f, "RGBA")), ("MoonScene", (m, "RGBA"))]


def vec(g, name, v):
    e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", name); bw.setp(e, "default_value", U.LinearColor(*v)); return (e, "RGBA")


def sky(g):
    """網頁的半球光（DayHemi）和機身映到的天空（DaySky），都在 AzrPlaneFx.h，AzrF14.cpp 每格給。SkyTop.a＝天空用幾成（夜裡 0，改用四周實景）"""
    return [(n, vec(g, n, (0, 0, 0, 0))) for n in ("HemiSky", "HemiGround", "SkyTop", "SkyHor", "SkyBot", "SkySun")] + [("SunDir", vec(g, "SunDir", (0, 0, 1, 0)))]


def const(g, mat_prop, v):
    c = g.node(U.MaterialExpressionConstant, -400); bw.setp(c, "r", v); g.prop(c, mat_prop)


def sun_blur(g):
    """雲把太陽散開幾成（AzrAircraftCloud.ush）：雲外 0。散開的光已經在四周實景裡（雲是亮的），所以引擎燈光的鏡面反光照比例收掉，漫射照舊"""
    v = [bw.EAL.load_asset("/Game/AzrWeather/Textures/CloudsReal/" + n) for n in ("VT_AzrVolS", "VT_AzrVolV")]
    if not all(v): raise RuntimeError("缺 VT_AzrVolS、VT_AzrVolV：先跑 build_cloud_vol.py")
    return g.custom("雲把太陽散開幾成", "return AzrAir_SunBlur(W, SunDirection.xyz, float2(CloudWindOffsetYM, CloudWindOffsetXM), VolS, VolV, VolSSampler);",
                    [("W", g.node(U.MaterialExpressionWorldPosition, -1900))] + [(n, g.param(n)) for n in ("SunDirection", "CloudWindOffsetYM", "CloudWindOffsetXM")] + [("VolS", g.texparam(v[0], "AzrVolS")), ("VolV", g.texparam(v[1], "AzrVolV"))], F1, include="/Project/AzrWeather/AzrAircraftCloud.ush")


def finish(mat):
    err = list(bw.MEL.recompile_material(mat) or [])
    if err: raise RuntimeError("%s 編譯錯誤：%s" % (mat.get_name(), err))
    bw.EAL.save_loaded_asset(mat)


def skin(mpc, path=DIR + "/M_AzrF14", model=U.MaterialShadingModel.MSM_CLEAR_COAT):
    """path、model：其他飛機（build_planes.py）用同一套，但不是亮漆的打光種類：AzrPlaneLight.usf、AzrPlaneTone.usf 靠它認出自機，敵機飛到自機後面時才不會被算兩次光"""
    mat = bw.load_or_create(path, U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat); bw.setp(mat, "shading_model", model); bw.setp(mat, "two_sided", True)
    g = bw.Graph(mat, mpc); base, env, nv = common(g); m, r, c, cr, nz = scalar(g, "Metal", .75), scalar(g, "Rough", .42), scalar(g, "Coat", .8075), scalar(g, "CoatRough", .07), scalar(g, "NozzleClose", 0.0)
    # 斑駁的粗糙度和拉絲法線：網頁 smudgeRough（貼 3 次）、brushedNormal（貼 22 次，強度 .25 × 1.2），兩張圖由網頁那兩個函式畫出來（tools/ue/f14/make_skin_maps.cjs）。V 取負：網頁的畫布貼圖是上下翻的（three.js flipY），不翻的話亮斑和暗斑會落在別的地方
    def tiled(name, k, kind):
        t = g.node(U.MaterialExpressionTextureCoordinate, -2200); bw.setp(t, "u_tiling", k); bw.setp(t, "v_tiling", -k); x = g.node(U.MaterialExpressionTextureSample, -2000); bw.setp(x, "texture", bw.EAL.load_asset(DIR + "/T_F14_FX_" + name)); bw.setp(x, "sampler_type", kind); g.connect(t, "", x, ["UVs", "Coordinates"]); return x
    r = g.custom("粗糙度×斑駁", "return max(R * S.g, 0.0525);", [("R", r), ("S", (tiled("Smudge", 3.0, U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR), "RGB"))], F1)
    g.prop(g.custom("拉絲法線（拉絲比一個像素還細時漸漸收掉，不然會閃出一條條橫紋）", "const float2 t = Uv * 22.0 * 512.0; const float k = 0.3 * Brush * (1.0 - Fade * smoothstep(0.35, 1.0, max(length(ddx(t)), length(ddy(t))))); return normalize(float3(S.x * k, S.y * k, S.z));", [("Uv", g.node(U.MaterialExpressionTextureCoordinate, -1900)), ("Brush", scalar(g, "Brush", 1.0)), ("Fade", scalar(g, "BrushFade", 1.0)), ("S", (tiled("Brushed", 22.0, U.MaterialSamplerType.SAMPLERTYPE_NORMAL), "RGB"))], F3), P.MP_NORMAL)
    const(g, P.MP_ANISOTROPY, .35)      # 導演在網頁版 46.91 要的「微弱金屬反光＋太陽紋」：高光沿貼圖 U 方向拉長（引擎要開 r.AnisotropicMaterials）
    ao = g.node(U.MaterialExpressionVertexColor, -1900); col = g.custom("塗裝", "return Tex;", [("Tex", (base, "RGB"))], F3); nm = night(g); dk = (nm[1][1][0], "A"); lk = vec(g, "Look", (1, .4, .95, 0))      # 光影對比、以多亮為準、映天空的比例、隔點算（1＝這裡不算光，交給 AzrPlaneLight.usf）。AzrF14.cpp 每格給
    T = g.custom("太陽還看得到幾成", "return 1.0 - B * Amt;", [("B", sun_blur(g)), ("Amt", scalar(g, "CloudBlur", 1.0))], F1)
    # 金屬感 × T、塗裝同時除回來：漫射 C(1−M) 不變，只有太陽的鏡面反光變少。雲外 T＝1，和以前一模一樣
    g.prop(g.custom("引擎燈光 × dirK：四周實景另外算，這幾格只影響引擎的太陽、月亮", "if (Look.w > 0.5) return C;      // 隔點算時交原色，AzrPlaneLight.usf 收走後才換\nreturn C * min(K * SunK.rgb, 1.0 / max(C, 0.01)) * (1.0 - M) / (1.0 - M * T);", [("Look", lk), ("C", col), ("K", dk), ("SunK", vec(g, "SunK", (1, 1, 1, 1))), ("M", m), ("T", T)], F3), P.MP_BASE_COLOR); g.prop(g.custom("金屬感 × T", "return M * T;", [("M", m), ("T", T)], F1), P.MP_METALLIC)
    g.prop(g.custom("反射率 × T", "return 0.5 * T;", [("T", T)], F1), P.MP_SPECULAR); g.prop(r, P.MP_ROUGHNESS)
    if model == U.MaterialShadingModel.MSM_CLEAR_COAT: g.prop(g.custom("亮漆 × dirK", "return C * K * T;", [("C", c), ("K", dk), ("T", T)], F1), P.MP_CUSTOM_DATA0); g.prop(cr, P.MP_CUSTOM_DATA1)
    near = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(near, "parameter_name", "Base"); bw.setp(near, "texture", bw.EAL.load_asset(DIR + "/T_F14_25"))      # 和塗裝同一張（同名參數），光影對比要知道附近塗裝多亮
    e = g.custom("環境光和倒影：飛機四周的實景（× .95＝網頁 skinReflect）", "const float3 dNg = max(abs(ddx(Ng)), abs(ddy(Ng))); const float2 AE = float2(AzrTone_PaintRef(AzrTone_PaintY(Base), AzrTone_PaintNear(Tex, TexSampler, Uv, Parameters.SvPosition.w), Look.x), saturate(max(max(dNg.x, dNg.y), dNg.z)));\n[branch] if (Look.w > 0.5) { return float3(UnitVectorToOctahedron(normalize(Ng)) * 0.5 + 0.5, AzrTone_Pack(AE)) * View.OneOverPreExposure / 256.0; }      // 隔點算：外形的法線、附近塗裝的亮度和法線轉多急（AzrTone_Pack）借放在這裡。÷ 256：萬一哪一格沒收走（剛瞬間移動），只會暗一格，不會閃亮\nconst AzrAirSurf S = AzrAir_Surf(N, Ng, V, T, Rough, CoatRough, 0.35);\nconst float Wh = max(View.OneOverPreExposure, 1e-3); AzrAirSky K; K.Top = SkyTop.rgb * Wh; K.Hor = SkyHor.rgb * Wh; K.Bot = SkyBot.rgb * Wh; K.Sun = SkySun.rgb * Wh; K.Dir = SunDir.xyz; K.W = SkyTop.a * CloudT;\nreturn AzrAir_NightTone(AzrAir_Fill(Base, Coat, N, S.Nc, V, MoonFill.rgb, View.OneOverPreExposure) + AzrAir_Hemi(Base, Metal, Coat, AO, N, S.Nc, V, HemiSky.rgb, HemiGround.rgb, View.OneOverPreExposure) + AzrAir_Skin(S, Base, Metal, Coat, AO, Env, EnvSampler, K, Look.z * MoonDir.w) + AzrAir_Moon(S, Base, Metal, Coat, MoonDir.xyz, MoonCol.rgb, View.OneOverPreExposure) + AzrAir_Moon(S, Base, Metal, Coat, MoonScene.xyz, MoonScene.w * float3(0.55, 0.68, 1.0), View.OneOverPreExposure), View.OneOverPreExposure, MoonFill.w, (Parameters.SvPosition.xy - ResolvedView.ViewRectMin.xy) * ResolvedView.ViewSizeAndInvSize.zw, ToneI0, ToneI1, Look.xy, AE);", nm + [("Look", lk), ("Tex", near), ("Uv", g.node(U.MaterialExpressionTextureCoordinate, -1900))] + tone(g)[2:] + sky(g) + [("CloudT", T), ("Base", col), ("Metal", m), ("Rough", r), ("Coat", c), ("CoatRough", cr), ("AO", (ao, "R")), ("Ng", g.node(U.MaterialExpressionVertexNormalWS, -1900)), ("T", g.node(U.MaterialExpressionVertexTangentWS, -1900))] + nv, F3, include=USH)
    g.prop(e, P.MP_EMISSIVE_COLOR); g.prop(g.custom("凹處：只有隔點算時借放，收走後是 0", "return Look.w > 0.5 ? AO : 0.0;", [("Look", lk), ("AO", (ao, "R"))], F1), P.MP_AMBIENT_OCCLUSION)      # AO 0＝關掉引擎那一份位置不對的天光（見 AzrAircraft.ush）；不影響太陽直射
    uv = []
    for i in (1, 2): t = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(t, "coordinate_index", i); uv.append(t)
    d = g.custom("噴口收口：模型自己的形變", "return float3(A.xy, B.x) * K;", [("A", uv[0]), ("B", uv[1]), ("K", nz)], F3); x = g.node(U.MaterialExpressionTransform, -500); bw.setp(x, "transform_source_type", U.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_LOCAL); bw.setp(x, "transform_type", U.MaterialVectorCoordTransform.TRANSFORM_WORLD)
    g.connect(d, "", x, ""); g.prop(x, P.MP_WORLD_POSITION_OFFSET); finish(mat)


def glass(mpc):
    """座艙罩：看得到裡面，斜看反光變強；反光是四周實景，太陽亮點由引擎的燈打。離鏡頭近，雲照每一點的距離蓋上去"""
    mat = bw.load_or_create(DIR + "/M_AzrF14Glass", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT), ("blend_mode", U.BlendMode.BLEND_ALPHA_COMPOSITE), ("translucency_lighting_mode", U.TranslucencyLightingMode.TLM_SURFACE_PER_PIXEL_LIGHTING), ("apply_cloud_fogging", True), ("two_sided", False)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); base, env, nv = common(g); al = scalar(g, "GlassAlpha", .18); kp = keep(g)
    g.prop(g.custom("玻璃底色：雲裡沒有完整的太陽可以反射（× 太陽還看得到幾成）", "return Tex * A * Keep * (1.0 - B * Amt);", [("Tex", (base, "RGB")), ("A", al), ("Keep", kp), ("B", sun_blur(g)), ("Amt", scalar(g, "CloudBlur", 1.0))], F3), P.MP_BASE_COLOR); const(g, P.MP_METALLIC, .85); const(g, P.MP_ROUGHNESS, .08); const(g, P.MP_AMBIENT_OCCLUSION, 0.0)
    g.prop(g.custom("玻璃反光", "const AzrAirSurf S = AzrAir_Surf(N, N, V, float3(0, 0, 1), 0.08, 0.08, 0.0);\nreturn Keep * (MoonDir.w * AzrAir_Glass(Base, A, N, V, Env, EnvSampler) + A * AzrAir_Moon(S, Base, 0.85, 0.0, MoonDir.xyz, MoonCol.rgb, View.OneOverPreExposure) + A * AzrAir_Moon(S, Base, 0.85, 0.0, MoonScene.xyz, MoonScene.w * float3(0.55, 0.68, 1.0), View.OneOverPreExposure));", night(g) + nv + [("Base", (base, "RGB")), ("A", al), ("Keep", kp)], F3, include=USH), P.MP_EMISSIVE_COLOR)
    g.prop(g.custom("擋光", "return A * Keep;", [("A", al), ("Keep", kp)], F1), P.MP_OPACITY); finish(mat)


def keep(g): return azr_cloud_fx.keep(g) if azr_cloud_fx else g.custom("沒有雲擋", "return 1.0;", [], F1)


def fx(mpc):
    """後燃器（自己發光，也擋掉一部分背景）和水氣（吃太陽、雲影、四周實景）。看板由 AzrF14Fx.cpp 每格排好，數字放在三組貼圖座標；上色在 AzrAircraftFx.ush"""
    H = "/Project/AzrWeather/AzrAircraftFx.ush"; T2 = lambda g, n, t: (lambda e: (bw.setp(e, "parameter_name", n), bw.setp(e, "texture", bw.EAL.load_asset(DIR + "/T_F14_FX_" + t)), bw.setp(e, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR), e)[-1])(g.node(U.MaterialExpressionTextureObjectParameter, -1900))
    def uvs(g):
        r = []
        for i in range(3): t = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(t, "coordinate_index", i); r.append(t)
        return r
    mat = bw.load_or_create(DIR + "/M_AzrF14Flame", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_UNLIT), ("blend_mode", U.BlendMode.BLEND_ALPHA_COMPOSITE), ("apply_cloud_fogging", True), ("two_sided", True)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); a, b, c = uvs(g); ps = []
    for i in range(4): e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", "P%d" % i); ps.append(("P%d" % i, (e, "RGBA")))
    env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    ins = [("Uv", a), ("Part", b), ("Ax", c)] + ps + [(n, T2(g, n, n)) for n in ("Side", "Noise", "Rear")]; call = "AzrFx_Flame(Uv, Part, Ax, P0, P1, P2, P3, Side, SideSampler, Noise, NoiseSampler, Rear, RearSampler)"
    g.prop(g.custom("後燃器火焰", "return Keep * AzrFx_Add(%s, V, AzrFx_FlameNits(View.OneOverPreExposure), Env, EnvSampler, ToneF0, ToneF1, ToneI0, ToneI1);" % call, ins + tone(g) + [("Keep", keep(g)), ("V", g.node(U.MaterialExpressionCameraVectorWS, -1900)), ("Env", env)], F3, include=H), P.MP_EMISSIVE_COLOR); g.prop(g.custom("火焰擋掉多少", "return AzrFx_FlameCover(%s);" % call, ins, F1, include=H), P.MP_OPACITY); finish(mat)
    mat = bw.load_or_create(DIR + "/M_AzrF14Mist", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_UNLIT), ("blend_mode", U.BlendMode.BLEND_TRANSLUCENT), ("apply_cloud_fogging", True), ("two_sided", True)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); a, b, c = uvs(g); env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    n, v = g.node(U.MaterialExpressionVertexNormalWS, -1900), g.node(U.MaterialExpressionCameraVectorWS, -1900)
    # 陽光自己算：交給引擎的半透明打光時，模擬搖桿那趟的翼尖尾跡、機背水氣沒吃到太陽，只剩天空的深藍，像藍煙
    g.prop(g.custom("四周實景照到水氣", "return AzrFx_MistLit(V, Env, EnvSampler) * AzrFx_Lin(AzrFx_PuffShade(Uv, Kind, V, Puff, PuffSampler).xxx);", [("V", v), ("Env", env), ("Uv", a), ("Kind", b), ("Puff", T2(g, "Puff", "Puff"))], F3, include=H), P.MP_EMISSIVE_COLOR)
    o = g.custom("水氣多濃", "return Keep * AzrFx_Mist(Uv, Kind, A.x, N, V, Time, Puff, PuffSampler);", [("Keep", keep(g)), ("Uv", a), ("Kind", b), ("A", c), ("N", n), ("V", v), ("Time", scalar(g, "Time", 0.0)), ("Puff", T2(g, "Puff", "Puff"))], F1, include=H); f = g.node(U.MaterialExpressionDepthFade, -400); bw.setp(f, "fade_distance_default", 60.0); g.connect(o, "", f, ["Opacity", "InOpacity"])
    g.prop(g.custom("碰到海的煙團照球面切", "return A.y > 0.01 ? O * AzrFx_BallSoft(Uv, A.y, SceneD, PixD, 60.0) : F;", [("Uv", a), ("A", c), ("O", o), ("F", f), ("SceneD", g.node(U.MaterialExpressionSceneDepth, -1900)), ("PixD", g.node(U.MaterialExpressionPixelDepth, -1900))], F1, include=H), P.MP_OPACITY); finish(mat)      # A.y＝貼海水花、音爆氣環碰到海時才大於 0，其餘照舊
    mat = bw.load_or_create(DIR + "/M_AzrF14Heat", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)      # 熱浪：只把後面的畫面晃一晃，自己不畫顏色
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_UNLIT), ("blend_mode", U.BlendMode.BLEND_TRANSLUCENT), ("refraction_method", U.RefractionMode.RM_2D_OFFSET), ("two_sided", True)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); a, b, c = uvs(g); const(g, P.MP_OPACITY, 0.0); g.prop(g.custom("熱浪", "return AzrFx_Heat(Uv, L.x, A.x, Time) * float2(View.ViewSizeAndInvSize.y * View.ViewSizeAndInvSize.z, 1.0);", [("Uv", a), ("L", b), ("A", c), ("Time", scalar(g, "Time", 0.0))], U.CustomMaterialOutputType.CMOT_FLOAT2, include=H), P.MP_REFRACTION); finish(mat)


def boom(mpc):
    """爆炸、煙、火星（一個材質畫全部，先後由 AzrBoom.cpp 排好）和震波的空氣扭曲。上色在 AzrBoomFx.ush"""
    H = "/Project/AzrWeather/AzrBoomFx.ush"
    def begin(name, props):
        mat = bw.load_or_create(DIR + "/" + name, U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
        for k, v in [("shading_model", U.MaterialShadingModel.MSM_UNLIT), ("two_sided", True)] + props: bw.setp(mat, k, v)
        g = bw.Graph(mat, mpc); r = []
        for i in range(4): t = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(t, "coordinate_index", i); r.append(t)
        return mat, g, r
    mat, g, (a, b, c, d) = begin("M_AzrBoom", [("blend_mode", U.BlendMode.BLEND_ALPHA_COMPOSITE), ("apply_cloud_fogging", True)])
    env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    ins = [("Uv", a), ("KC", b), ("AR", c), ("GB", d), ("V", g.node(U.MaterialExpressionCameraVectorWS, -1900)), ("Env", env)]
    for n, t in (("Puff", "Puff"), ("Wisp", "Wisp"), ("ExA", "Ex00"), ("ExB", "Ex01"), ("ExBig", "Ex02"), ("Ball", "Ball"), ("Flame", "Flame")):
        e = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(e, "parameter_name", n); bw.setp(e, "texture", bw.EAL.load_asset(DIR + "/T_F14_FX_" + t)); bw.setp(e, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR); ins.append((n, e))
    call = "AzrBoom_Shade(Uv, KC, AR.x, float3(AR.y, GB), V, View.OneOverPreExposure, Puff, PuffSampler, Wisp, WispSampler, ExA, ExASampler, ExB, ExBSampler, ExBig, ExBigSampler, Ball, BallSampler, Flame, FlameSampler, Env, EnvSampler, ToneF0, ToneF1, ToneI0, ToneI1)"
    ins += tone(g); ins.append(("Keep", keep(g)))      # 前面的雲擋掉幾成
    soft = g.node(U.MaterialExpressionDepthFade, -1900); bw.setp(soft, "opacity_default", 1.0); bw.setp(soft, "fade_distance_default", 400.0); ins.append(("Soft", soft))      # 煙和火的看板離機身、海面 4 公尺內慢慢淡掉，才不會切出一條直的邊；飛彈尾煙只柔 2 公尺，濃度、粗細照網頁版不動【提案】
    ins += [("SceneD", g.node(U.MaterialExpressionSceneDepth, -1900)), ("PixD", g.node(U.MaterialExpressionPixelDepth, -1900))]; call = "AzrBoom_Soft(Uv, KC, Soft, SceneD, PixD) * " + call
    g.prop(g.custom("爆炸的顏色", "return Keep * %s.rgb;" % call, ins, F3, include=H), P.MP_EMISSIVE_COLOR); g.prop(g.custom("擋掉多少背景", "return Keep * %s.a;" % call, ins, F1, include=H), P.MP_OPACITY); finish(mat)
    mat, g, (a, b, c, d) = begin("M_AzrBoomWave", [("blend_mode", U.BlendMode.BLEND_TRANSLUCENT), ("refraction_method", U.RefractionMode.RM_2D_OFFSET), ("disable_depth_test", True)]); const(g, P.MP_OPACITY, 0.0)      # 前後自己判斷（AzrBoom_WaveSee）：海面不擋
    g.prop(g.custom("震波", "return Keep * AzrBoom_WaveSee(V, Cam.z, SceneD, PixD) * AzrBoom_Wave(D, RK, Time) * float2(View.ViewSizeAndInvSize.y * View.ViewSizeAndInvSize.z, 1.0);", [("D", a), ("RK", b), ("Time", scalar(g, "Time", 0.0)), ("Keep", keep(g)), ("V", g.node(U.MaterialExpressionCameraVectorWS, -1900)), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1900)), ("SceneD", g.node(U.MaterialExpressionSceneDepth, -1900)), ("PixD", g.node(U.MaterialExpressionPixelDepth, -1900))], U.CustomMaterialOutputType.CMOT_FLOAT2, include=H), P.MP_REFRACTION); finish(mat)


if __name__ == "__main__":
    step = os.environ.get("AZR_F14_STEP", "all")
    if step == "tex": textures()      # 只補貼圖和材質，網格不動
    elif step != "mat":
        if textures() < 2: raise RuntimeError("沒有貼圖：AZR_F14_DIR=%s" % SRC)
        n = U.AzrF14.save_meshes(SRC + "/f14.bin"); print("[build_f14] 網格 %d 個" % n)
        if n < 20: raise RuntimeError("網格沒有存齊：%d" % n)
    mpc = bw.EAL.load_asset(bw.MPC_PATH); skin(mpc); glass(mpc); fx(mpc); boom(mpc)
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    print("[build_f14] 完成")
