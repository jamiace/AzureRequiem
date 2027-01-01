# -*- coding: utf-8 -*-
"""寫實雲（小樣 A）的資產：雜訊貼圖、MPC_AzrCloudArt、材質 M_AzrCloudReal。先跑過 build_weather_content.py。
  貼圖來源：python tools/ue/make_real_cloud_textures.py D:/Azure_Unreal/ue_import/clouds_real
  AZR_REAL_DIAG=1：另外建保麗龍診斷用的材質 M_AzrCloudDiag_*（現在的雲、只改形狀雜訊大小）"""
import os, sys
import unreal
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw

SRC = os.environ.get("AZR_REAL_TEX_DIR", "D:/Azure_Unreal/ue_import/clouds_real")
ART_PATH = bw.ROOT + "/Materials/MPC_AzrCloudArt"
REAL_USH = "/Project/AzrWeather/AzrCloudReal%s.ush" % ("Storm" if os.environ.get("AZR_STORM") else "")      # AZR_STORM=1：主視覺「暴風雨剛過的日落」（試作）
# 名稱、預設值（全部【提案】；導演程式每格用總表的 CloudReal* 寫入，這裡只是沒有導演程式時的值）；同名欄位見 AzrCloudReal.ush AzrRealArt
ART = [("MapKm", 40), ("SlopeKm", 0.24), ("Cone", 0.4), ("CoverK", 1.1), ("GapK", 0.6), ("TopVar", 0.7), ("TowerK", 0.3), ("TowerH", 0.5), ("BaseRelief", 250), ("Deck", 0), ("Lump", 1), ("Billow", 2.4), ("Fine", 2.6), ("Dens", 0.05), ("SoftTopM", 60), ("SoftBaseM", 220), ("WispM", 150), ("Cavity", 0.8),
       ("Ambient", 1.1), ("AmbDepthM", 400), ("AmbFloor", 0.3), ("Bounce", 1), ("Grey", 0.25), ("StratAmt", 0.35), ("StratThickM", 500), ("StratStretch", 3), ("CirAmt", 0.42), ("RainExt", 0.0009), ("RainSlant", 0.35), ("Rain", 0), ("BaseVar", 0), ("UnderM", 0), ("UnderRough", 0), ("BandK", 0), ("Puff", 0), ("VolKm", 0), ("VolZ", 1), ("VolGrow", 80), ("Vol2", -1000), ("Ceil", 0), ("LesKm", 0), ("LesGrow", 0), ("LesThin", 0.1), ("LesOffN", 0), ("LesOffE", 0), ("LesZ", 1), ("LesLean", 0), ("LesMix", 0), ("Sky", 0), ("SkyThick", 1), ("SkyMid", 1), ("SkyCir", 1), ("Torn", 0.6), ("Warp", 0.02), ("Dusk", 0), ("DuskGrow", 0), ("KitFront", 0)]
ART_LENS = [("LensRain", 0)]      # 只給 M_AzrRainLens
ART_VAO = [("MsContribution", 0.6), ("MsOcclusion", 0.3), ("MsEccentricity", 0.5), ("PhaseG", 0.8), ("PhaseG2", -0.2), ("PhaseBlend", 0.4)]


def textures():
    bw.TEX_DIR = bw.ROOT + "/Textures/CloudsReal"
    out = {}
    for key, name, tile in (("shape", "T_AzrRealShape", 128), ("detail", "T_AzrRealDetail", 64)):
        a = bw.import_texture(SRC, name + "_Atlas.png", name + "_Atlas")
        bw.set_texture_settings(a, gray=False, mips=False)
        v = bw.build_volume(a, "V" + name, tile)
        bw.set_texture_settings(v, gray=False, mips=True)
        out[key] = v
    # 立體雲形：512×512×96（tools/ue/make_cloud_shapes.py）
    a = bw.import_texture(SRC, "T_AzrRealVol_Atlas.png", "T_AzrRealVol_Atlas")
    bw.set_texture_settings(a, gray=False, mips=False)
    v = bw.build_volume(a, "VT_AzrRealVol", 512)
    bw.set_texture_settings(v, gray=False, mips=True)
    out["vol"] = v
    # 立體積雲一朵、細格：512×512×192（Blender 模擬 sim_cumulus_blender.py → make_cumulus_hd.py --sim；AZR_CUM=T_AzrRealCumHD＝自己排圓頂的那朵，比較用）
    cum = os.environ.get("AZR_CUM", "T_AzrRealCumSim")
    a = bw.import_texture(SRC, cum + "_Atlas.png", cum + "_Atlas")
    bw.set_texture_settings(a, gray=False, mips=False)
    v = bw.build_volume(a, "V" + cum, 512)
    if "Wide" in cum:      # 左右兩格：右半邊是小而扁的三朵（make_cumulus_hd.py --packwide）
        bw.setp(v, "source2d_tile_size_x", 1024)
    bw.set_texture_settings(v, gray=False, mips=True)
    out["les"] = v
    m = bw.import_texture(SRC, "T_AzrRealMap.png", "T_AzrRealMap")
    bw.set_texture_settings(m, gray=False, mips=True)
    out["map"] = m
    out["cirrus"] = bw.import_texture(SRC, "T_AzrRealCirrus.png", "T_AzrRealCirrus")
    bw.set_texture_settings(out["cirrus"], gray=False, mips=True)
    for k, n in (("low", "T_AzrSkyLow"), ("high", "T_AzrSkyHighMix" if "Wide" in os.environ.get("AZR_CUM", "") else "T_AzrSkyHigh")):      # 整片天空的布局（tools/ue/make_sky_layout.py）
        out[k] = bw.import_texture(SRC, n + ".png", n)
        bw.set_texture_settings(out[k], gray=False, mips=True)
        if k == "low" and out[k] is not None:      # 雲頂高度要 16 位元（RGBA16F）：8 位元會有等高線條紋
            bw.setp(out[k], "compression_settings", bw.enum("TextureCompressionSettings", "TC_HDR"))
            bw.EAL.save_loaded_asset(out[k])
    for k in ("SoftMap4", "SoftMap5", "SoftLow"):      # 先算好的平順內插（tools/ue/make_soft_maps.py），16 位元
        out[k] = bw.import_texture(SRC, "T_Azr%s.png" % k, "T_Azr%s" % k)
        bw.set_texture_settings(out[k], gray=False, mips=False)
        if out[k] is not None:
            bw.setp(out[k], "compression_settings", bw.enum("TextureCompressionSettings", "TC_HDR"))
            bw.EAL.save_loaded_asset(out[k])
    if "Wide" in cum:      # 雲堤的地圖：每 2 km 一格記著附近是哪幾朵（試驗）
        out["place"] = bw.import_texture(SRC, "T_AzrPlace.png", "T_AzrPlace")
        bw.set_texture_settings(out["place"], gray=False, mips=False)
        bw.setp(out["place"], "compression_settings", bw.enum("TextureCompressionSettings", "TC_HDR"))
        bw.EAL.save_loaded_asset(out["place"])
    if os.environ.get("AZR_STORM"):      # 積雨雲（tools/ue/make_storm.py，1024×512×512）
        a = bw.import_texture(os.environ.get("AZR_STORM_DIR", "D:/Azure_Unreal/ue_import/storm"), "T_AzrStorm_Atlas.png", "T_AzrStorm_Atlas" + os.environ.get("AZR_STORM_SET", ""))      # AZR_STORM_SET=Group＋AZR_STORM_DIR 指到塔群的資料夾：另存一份、材質改用它；不設就是原本那座塔
        bw.set_texture_settings(a, gray=False, mips=False)
        v = bw.build_volume(a, "VT_AzrStorm" + os.environ.get("AZR_STORM_SET", ""), 512)
        bw.setp(v, "source2d_tile_size_x", 1024)
        bw.set_texture_settings(v, gray=False, mips=True)
        out["storm"] = v
    o = bw.import_texture(SRC, "T_AzrOceanSlope.png", "T_AzrOceanSlope")      # 海面細浪（tools/ue/make_ocean_slopes.py），M_AzrOcean 用
    bw.set_texture_settings(o, gray=False, mips=True)
    sh = bw.import_texture(SRC, "T_AzrShore.png", "T_AzrShore")      # 離岸距離（tools/ue/make_shore_map.py），M_AzrOcean 用
    bw.set_texture_settings(sh, gray=False, mips=True)
    if sh is not None:
        bw.EAL.save_loaded_asset(sh)
    if o is not None:
        bw.EAL.save_loaded_asset(o)
    return out


def art_mpc():
    c = bw.load_or_create(ART_PATH, unreal.MaterialParameterCollection, unreal.MaterialParameterCollectionFactoryNew())
    lst = list(c.get_editor_property("scalar_parameters")); at = {str(p.get_editor_property("parameter_name")): i for i, p in enumerate(lst)}; changed = False
    # 順序不可動：材質照順序讀參數，換了順序、編號卻沒變，正式的雲會沿用舊著色器、讀到別人的數字（01-01 在 ROG 抓到）。新的加在最後；什麼都沒變就不存檔
    for n, v in ART + ART_VAO + ART_LENS:
        i = at.get(n)
        if i is not None and abs(lst[i].get_editor_property("default_value") - float(v)) <= 1e-6 * max(1.0, abs(float(v))):
            continue
        p = unreal.CollectionScalarParameter() if i is None else lst[i]
        p.set_editor_property("parameter_name", n)
        p.set_editor_property("default_value", float(v))
        if i is None:
            at[n] = len(lst); lst.append(p)
        else:
            lst[i] = p
        changed = True
    if changed:
        bw.setp(c, "scalar_parameters", lst)
        bw.EAL.save_loaded_asset(c)
    return c


def material(mpc, art, tex):
    U = unreal
    path = bw.ROOT + "/Materials/M_AzrCloudReal"
    mat = bw.load_or_create(path, U.Material, U.MaterialFactoryNew())
    bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("blend_mode", U.BlendMode.BLEND_ADDITIVE), ("material_domain", U.MaterialDomain.MD_VOLUME),
                 ("shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT), ("used_with_volumetric_cloud", True)):
        bw.setp(mat, k, v)
    g, ga = bw.Graph(mat, mpc), bw.Graph(mat, art)
    ga.y = 3000
    F1, F3 = U.CustomMaterialOutputType.CMOT_FLOAT1, U.CustomMaterialOutputType.CMOT_FLOAT3
    wp, cam, rel = g.node(U.MaterialExpressionWorldPosition, -1900), g.node(U.MaterialExpressionCameraPositionWS, -1900), g.node(U.MaterialExpressionSubtract, -1750)
    g.connect(wp, "", rel, "A")
    g.connect(cam, "", rel, "B")
    common = [("RelCm", rel), ("CamCm", cam)] + [(n, g.param(n)) for n, _ in bw.CLOUD_MPC_FIELDS] + [("A" + n, ga.param(n)) for n, _ in ART]
    pc = bw.params_code() + "AzrRealArt A;\n" + "".join("A.%s = A%s;\n" % (n, n) for n, _ in ART) + "A.LesTex = AzrLes; A.LesS = AzrLesSampler; A.LowTex = AzrLow; A.LowS = AzrLowSampler; A.HighTex = AzrHigh; A.HighS = AzrHighSampler; A.SoftM4 = AzrSoft4; A.SoftM5 = AzrSoft5; A.SoftL = AzrSoftL; A.SoftS = AzrLowSampler;\n" + ("A.PlaceTex = AzrPlace;\n" if "place" in tex else "") + ("A.StormTex = AzrStorm; A.Storm = 1.0; A.StormGroup = %.1f;\n" % ("Group" in os.environ.get("AZR_STORM_SET", "")) if "storm" in tex else "") + "float2 WindM = float2(CloudWindOffsetYM, CloudWindOffsetXM);\n"
    tm, tv, tl = g.texobj(tex["map"]), g.texobj(tex["vol"]), g.texobj(tex["les"])
    sky = [("AzrLow", g.texobj(tex["low"])), ("AzrHigh", g.texobj(tex["high"])), ("AzrSoft4", g.texobj(tex["SoftMap4"])), ("AzrSoft5", g.texobj(tex["SoftMap5"])), ("AzrSoftL", g.texobj(tex["SoftLow"]))] + ([("AzrPlace", g.texobj(tex["place"]))] if "place" in tex else []) + ([("AzrStorm", g.texobj(tex["storm"]))] if "storm" in tex else [])
    cd = g.custom("寫實雲：雲團", pc + "return AzrReal_CD(P, A, RelCm, CamCm, WindM, AzrMap, AzrMapSampler, AzrCirrus, AzrCirrusSampler, AzrVol, AzrVolSampler);", common + sky + [("AzrLes", tl), ("AzrVol", tv), ("AzrMap", tm), ("AzrCirrus", g.texobj(tex["cirrus"]))], F3, include=REAL_USH)
    vao = g.node(U.MaterialExpressionVolumetricAdvancedMaterialOutput, -200, 400)
    for k, v in bw.VAO_SETTINGS:
        bw.setp(vao, k, v)
    g.connect(cd, "", vao, ["ConservativeDensity", "Conservative Density"])
    for n, pins in (("MsContribution", ["MultiScatteringContribution", "Multi Scattering Contribution"]), ("MsOcclusion", ["MultiScatteringOcclusion", "Multi Scattering Occlusion"]),
                    ("MsEccentricity", ["MultiScatteringEccentricity", "Multi Scattering Eccentricity"]),
                    ("PhaseG", ["PhaseG", "Phase G"]), ("PhaseG2", ["PhaseG2", "Phase G2"]), ("PhaseBlend", ["PhaseBlend", "Phase Blend"])):
        v = ga.param(n)
        if n == "MsOcclusion":
            # 白天雲裡來回散射的光不要壓掉（0.85 時側光暗面黑得像火山煙）；太陽低時舊的那套雲照舊（09 日落已定案），立體雲（CD.z > 5.5）逆光也放開，不然像黑石頭【提案】
            v = g.custom("寫實雲：多重散射遮蔽（白天放開）", "float z = normalize(Sun.xyz).z; float3 c = AzrCloud_WorldM(CamCm), d = normalize(AzrCloud_WorldM(CamCm - Vec * 1e6) - c);\n"
                         "float b = AzrReal_BakeRay(c, d, float2(CloudWindOffsetYM, CloudWindOffsetXM), CloudBaseFt * AZR_FT);\n"
                         "return lerp(Occ, Occ * lerp(0.47, 0.65, smoothstep(0.45, 0.80, z)), max(b * 0.8, smoothstep(0.15, 0.30, z)));",
                         [("Occ", v), ("Sun", g.param("SunDirection")), ("CamCm", cam), ("Vec", g.node(U.MaterialExpressionCameraVectorWS, -1900))] + [(n, g.param(n)) for n in ("CloudWindOffsetYM", "CloudWindOffsetXM", "CloudBaseFt")], F1, include=REAL_USH)
        g.connect(v, "", vao, pins)
    inp = common + sky + [("AzrLes", tl), ("AzrVol", tv), ("AzrMap", tm), ("AzrShape", g.texobj(tex["shape"])), ("AzrDetail", g.texobj(tex["detail"]))]
    code = pc
    for k in range(bw.SKY_IRR_ROWS):
        inp.append(("CloudSkyIrr%d" % k, g.param("CloudSkyIrr%d" % k)))
        code += "P.SkyE[%d] = CloudSkyIrr%d.rgb;\n" % (k, k)
    for n in ("CloudStepM", "CloudStepFullKm", "CloudTraceMaxKm", "SunGroundIlluminance", "MoonDirection", "MoonCloudLight", "CloudNightAmbient", "CloudAerialK"):
        inp.append((n, g.param(n)))
    inp.append(("AMsOcc", ga.param("MsOcclusion")))
    ap = g.node(U.MaterialExpressionSkyAtmosphereAerialPerspective, -1600)
    g.connect(wp, "", ap, ["WorldPosition", "World Position"])
    vai = g.node(U.MaterialExpressionVolumetricAdvancedMaterialInput, -1900)
    csa = g.node(U.MaterialExpressionCloudSampleAttribute, -1900)
    inp += [("AzrApNear", ap), ("AzrCD", vai), ("AzrShadowCm", (csa, "ShadowSampleDistance")), ("SunDirection", g.param("SunDirection"))]
    code += ("P.StepM = CloudStepM; P.StepFullKm = CloudStepFullKm; P.TraceMaxKm = CloudTraceMaxKm; P.MsOcclusion = AMsOcc;\nP.SunGround = SunGroundIlluminance.rgb;\n"
             "P.MoonDir = normalize(float3(MoonDirection.y, MoonDirection.x, MoonDirection.z) + float3(0.0, 0.0, 1e-6)); P.MoonCol = MoonCloudLight.rgb; P.NightAmb = CloudNightAmbient.rgb;\n"
             "P.ApNear = AzrApNear; P.AerialExtra = CloudAerialK > 1.0001 ? CloudAerialK : 0.0;\n"
             "AzrCloudUEOut O = AzrReal_Media(P, A, RelCm, CamCm, WindM, AzrCD.xyz, AzrMap, AzrMapSampler, AzrShape, AzrShapeSampler, AzrDetail, AzrDetailSampler, AzrVol, AzrVolSampler, AzrShadowCm * 0.01, SunDirection.xyz, CloudNightAmbient.w);\n"
             "AzrAlbedo = O.AlbedoRGB;\nAzrEmissive = O.Emissive;\nreturn O.Extinction;")
    ext = g.custom("寫實雲：消光＋反照率＋天光", code, inp, F1, include=REAL_USH)
    outs = []
    for n in ("AzrAlbedo", "AzrEmissive"):
        o = U.CustomOutput()
        o.set_editor_property("output_name", n)
        o.set_editor_property("output_type", F3)
        outs.append(o)
    bw.setp(ext, "additional_outputs", outs)
    g.prop(ext, U.MaterialProperty.MP_SUBSURFACE_COLOR)
    g.prop(ext, U.MaterialProperty.MP_BASE_COLOR, "AzrAlbedo")
    g.prop(ext, U.MaterialProperty.MP_EMISSIVE_COLOR, "AzrEmissive")
    zero = g.node(U.MaterialExpressionConstant, -400)
    g.prop(zero, U.MaterialProperty.MP_AMBIENT_OCCLUSION)      # UE 內建天光不用（走 Emissive）
    for err in (bw.MEL.recompile_material(mat) or []):
        bw.fail("材質編譯錯誤: %s" % err)
    bw.EAL.save_loaded_asset(mat)
    bw.log("寫實雲材質: " + path)


def rain_lens(art):
    """鏡頭前的雨（後製，色調映射之前）：雨絲＋玻璃水滴。導演程式在下雨、鏡頭在雲底以下時才加進後製"""
    U = unreal
    path = bw.ROOT + "/Materials/M_AzrRainLens"
    mat = bw.load_or_create(path, U.Material, U.MaterialFactoryNew())
    bw.MEL.delete_all_material_expressions(mat)
    bw.setp(mat, "material_domain", bw.enum("MaterialDomain", "MD_POST_PROCESS", "MD_PostProcess"))
    loc = bw.enum("BlendableLocation", "BL_SCENE_COLOR_BEFORE_BLOOM", "BL_SceneColorBeforeBloom", "BL_BEFORE_TONEMAPPING", "BL_BeforeTonemapping")
    if loc is None:
        bw.fail("找不到色調映射之前的 BlendableLocation")
    else:
        bw.setp(mat, "blendable_location", loc)
    g = bw.Graph(mat, art)
    st = g.node(U.MaterialExpressionSceneTexture, -900)
    bw.setp(st, "scene_texture_id", bw.enum("SceneTextureId", "PPI_POST_PROCESS_INPUT0", "PPI_PostProcessInput0"))
    sp = g.node(U.MaterialExpressionScreenPosition, -900)
    # 水滴把背後的畫面折射：先算偏移，再用那個座標取畫面
    st2 = g.node(U.MaterialExpressionSceneTexture, -900)
    bw.setp(st2, "scene_texture_id", bw.enum("SceneTextureId", "PPI_POST_PROCESS_INPUT0", "PPI_PostProcessInput0"))
    ush, f2 = "/Project/AzrWeather/AzrRain.ush", U.CustomMaterialOutputType.CMOT_FLOAT2
    asp = "float2 A = float2(View.ViewSizeAndInvSize.x * View.ViewSizeAndInvSize.w, 1.0);\n"
    uv1 = g.custom("水滴折射座標", asp + "return clamp(Uv + AzrRain_Drops(Uv * A, View.GameTime).xy * saturate(K) / A, 0.002, 0.998);", [("Uv", (sp, "ViewportUV")), ("K", g.param("LensRain"))], f2, include=ush)
    uv2 = g.custom("雨絲背後的亮處", "return float2(Uv.x, max(Uv.y - 0.12, 0.01));", [("Uv", (sp, "ViewportUV"))], f2, include=ush)
    for a, b in ((uv1, st), (uv2, st2)):
        if not any(bw.MEL.connect_material_expressions(a, "", b, pin) for pin in ("Coordinates", "UVs", "UV", "")):
            bw.fail("SceneTexture 的座標接不上")
    code = """float2 A = float2(View.ViewSizeAndInvSize.x * View.ViewSizeAndInvSize.w, 1.0);
float T = View.GameTime;
float3 D = AzrRain_Drops(Uv * A, T) * saturate(K);
float3 C = Scene.rgb * (1.0 + 0.10 * D.z), B = Above.rgb;
float S = AzrRain_Streaks(Uv * A, T) * K;
return C + (B * 0.75 + C * 0.35) * S * 0.30;"""
    g.prop(g.custom("鏡頭前的雨", code, [("Scene", (st, "Color")), ("Above", (st2, "Color")), ("Uv", (sp, "ViewportUV")), ("K", g.param("LensRain"))], U.CustomMaterialOutputType.CMOT_FLOAT3, include="/Project/AzrWeather/AzrRain.ush"), U.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (bw.MEL.recompile_material(mat) or []):
        bw.fail("雨材質編譯錯誤: %s" % err)
    bw.EAL.save_loaded_asset(mat)


def diag(mpc):
    T = "/Game/AzrWeather/Textures/Clouds/"
    tex = {k: bw.EAL.load_asset(bw_tex + "/" + n) for k, n in (("weather", "T_AzrCloudWeather"), ("turb", "T_AzrCloudTurbulence"), ("shape", "VT_AzrCloudShape"), ("detail", "VT_AzrCloudShapeDetail"))}
    base = bw.params_code
    for tag, k in (("Half", 0.5), ("Double", 2.0)):
        bw.MAT_PATH = bw.ROOT + "/Materials/M_AzrCloudDiag_" + tag
        bw.params_code = lambda k=k: base() + "P.ShapeRepeat *= %.2f;\n" % k
        bw.build_cloud_material(mpc, tex)
    bw.params_code = base


bw_tex = bw.TEX_DIR
if __name__ == "__main__":
    mpc = bw.EAL.load_asset(bw.MPC_PATH)
    if os.environ.get("AZR_REAL_DIAG") == "1":
        diag(mpc)
    a = art_mpc()
    material(mpc, a, textures())
    rain_lens(a)
    print("[build_real_cloud] 完成，失敗 %d 項: %s" % (len(bw.FAILS), bw.FAILS))
