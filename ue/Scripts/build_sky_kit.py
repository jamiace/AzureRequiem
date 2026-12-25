# -*- coding: utf-8 -*-
"""會變化的天空的材質 M_AzrCloudKit（ue/Shaders/AzrSkyKit.ush）。先跑過 build_real_cloud.py 和 tools/ue/make_sky_kit.py。"""
import os, sys
import unreal
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
import build_real_cloud as rc

USH = "/Project/AzrWeather/AzrSkyKit.ush"
KIT = [('ACov', 0.62), ('ABaseM', 1500), ('AThickM', 650), ('AKm', 64), ('ADir', 20), ('AOffE', 0), ('AOffN', 0), ('ARag', 1), ('BCov', 0.25), ('BBaseM', 3800), ('BThickM', 260), ('BKm', 60), ('BDir', 50), ('BOffE', 0), ('BOffN', 0), ('BMix', 0), ('CAmt', 0.6), ('CBaseM', 8200), ('CKm', 90), ('CDir', 60), ('COffE', 0), ('COffN', 0), ('UCov', 0), ('UBaseM', 900), ('UThickM', 1600), ('UKm', 64), ('UDir', 0), ('UOffE', 0), ('UOffN', 0), ('Dens', 0.03), ('Shade', 1), ('Lit', 0.9), ('Warm', 1), ('Rim', 0), ('Fan', 0), ('Split', 0), ('SplitKm', -10.2), ('Beam', 0), ('BeamOff', 9.66), ('Under', 0), ('Haze', 0), ('DayTone', 0), ('DayVeil', 0), ('Wide', 0), ('MapB', 0), ('Band', 0), ('BVary', 0), ('Relief', 0), ('UBelly', 0), ('UTuft', 0), ('Twi', 0), ('Teal', 0), ('Round', 0), ('Far', 0), ('FarMid', 0), ('UpDet', 0), ('BLong', 0), ('SunSoft', 0), ('ULow', 0), ('UVeil', 0), ('UNear', 0), ('Moon', 0), ('City', 0), ('CityE', 0), ('CityN', 0), ('Fog', 0), ('FogTopM', 620), ('Gray', 0), ('Lid', 0)]

def material(mpc, art, kit, kitb, high, gnd, shape, detail):
    U = unreal
    F1, F3 = U.CustomMaterialOutputType.CMOT_FLOAT1, U.CustomMaterialOutputType.CMOT_FLOAT3
    path = bw.ROOT + "/Materials/M_AzrCloudKit"
    mat = bw.load_or_create(path, U.Material, U.MaterialFactoryNew())
    bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("blend_mode", U.BlendMode.BLEND_ADDITIVE), ("material_domain", U.MaterialDomain.MD_VOLUME), ("shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT), ("used_with_volumetric_cloud", True)):
        bw.setp(mat, k, v)
    g, ga = bw.Graph(mat, mpc), bw.Graph(mat, art)
    ga.y = 3000
    wp, cam, rel = g.node(U.MaterialExpressionWorldPosition, -1900), g.node(U.MaterialExpressionCameraPositionWS, -1900), g.node(U.MaterialExpressionSubtract, -1750)
    g.connect(wp, "", rel, "A")
    g.connect(cam, "", rel, "B")
    tk = g.texobj(kit)
    base = [("RelCm", rel), ("CamCm", cam), ("AzrKitMap", tk), ("AzrKitMapB", g.texobj(kitb)), ("AzrKitHigh", g.texobj(high)), ("AzrFogGnd", g.texobj(gnd)), ("CloudWindOffsetYM", g.param("CloudWindOffsetYM")), ("CloudWindOffsetXM", g.param("CloudWindOffsetXM"))] + [("K" + n, ga.param("Kit" + n)) for n, _ in KIT]
    kc = "AzrKit K;\n" + "".join("K.%s = K%s;\n" % (n, n) for n, _ in KIT) + "K.HiTex = AzrKitHigh;\nK.GndTex = AzrFogGnd;\nK.GndOn = %d;\nfloat2 WindM = float2(CloudWindOffsetYM, CloudWindOffsetXM);\n" % (gnd != kit)      # GndOn：沒有匯入地面高度圖（接分布圖佔位）就不削貼地的雲
    # 中繼畫布（r.VolumetricRenderTarget 1，模式 1）把 TSR 的抖動拿掉，每一格都射同一組光線，遠雲脊和雲邊就成階梯。這裡把取樣點照這一格的抖動挪回去。
    #   直接畫時投影本來就有抖動（TemporalAAJitter 不是 0），這段不動作；模式 0、2 自己有輪流取樣，模式 2 每 16 格有一格也會是 0，正式用模式 2 時要拿掉這段【提案】      # li43
    jit = ("if (all(ResolvedView.TemporalAAJitter.xy == 0.0))\n{\n"      # li43
           "  float2 AzrJ = ResolvedView.TemporalAAParams.zw * float2(1.0, -1.0) * ResolvedView.ViewSizeAndInvSize.zw;\n"      # li43  像素 → NDC：×2 ÷ 全寬，全寬＝追蹤寬 × 2
           "  RelCm -= dot(RelCm, ResolvedView.ViewForward) * (AzrJ.x / ResolvedView.ViewToClip[0][0] * ResolvedView.ViewRight + AzrJ.y / ResolvedView.ViewToClip[1][1] * ResolvedView.ViewUp);\n}\n")      # li43
    kc += jit      # li43
    cd = g.custom("天空元件：雲在哪裡", kc + "return AzrKit_CD(K, RelCm, CamCm, WindM, AzrKitMap, AzrKitMapB, AzrKitMapSampler);", base, F3, include=USH)
    vao = g.node(U.MaterialExpressionVolumetricAdvancedMaterialOutput, -200, 400)
    for k, v in bw.VAO_SETTINGS:
        bw.setp(vao, k, v)
    g.connect(cd, "", vao, ["ConservativeDensity", "Conservative Density"])
    for n, pins in (("MsContribution", ["MultiScatteringContribution", "Multi Scattering Contribution"]), ("MsOcclusion", ["MultiScatteringOcclusion", "Multi Scattering Occlusion"]), ("MsEccentricity", ["MultiScatteringEccentricity", "Multi Scattering Eccentricity"]),
                    ("PhaseG", ["PhaseG", "Phase G"]), ("PhaseG2", ["PhaseG2", "Phase G2"]), ("PhaseBlend", ["PhaseBlend", "Phase Blend"])):
        g.connect(ga.param(n), "", vao, pins)
    inp = base + [(n, g.param(n)) for n, _ in bw.CLOUD_MPC_FIELDS if n not in ("CloudWindOffsetYM", "CloudWindOffsetXM")] + [("AzrShape", g.texobj(shape)), ("AzrDetail", g.texobj(detail))]
    code = bw.params_code() + kc
    for k in range(bw.SKY_IRR_ROWS):
        inp.append(("CloudSkyIrr%d" % k, g.param("CloudSkyIrr%d" % k)))
        code += "P.SkyE[%d] = CloudSkyIrr%d.rgb;\n" % (k, k)
    for n in ("CloudStepM", "CloudStepFullKm", "CloudTraceMaxKm", "SunGroundIlluminance", "MoonDirection", "MoonCloudLight", "CloudNightAmbient", "CloudAerialK", "SunDirection"):
        inp.append((n, g.param(n)))
    inp.append(("AMsOcc", ga.param("MsOcclusion")))
    ap = g.node(U.MaterialExpressionSkyAtmosphereAerialPerspective, -1600)
    g.connect(wp, "", ap, ["WorldPosition", "World Position"])
    vai, csa = g.node(U.MaterialExpressionVolumetricAdvancedMaterialInput, -1900), g.node(U.MaterialExpressionCloudSampleAttribute, -1900)
    inp += [("AzrApNear", ap), ("AzrCD", vai), ("AzrShadowCm", (csa, "ShadowSampleDistance"))]
    code += ("P.StepM = CloudStepM; P.StepFullKm = CloudStepFullKm; P.TraceMaxKm = CloudTraceMaxKm; P.MsOcclusion = AMsOcc;\nP.SunGround = SunGroundIlluminance.rgb;\n"
             "P.MoonDir = normalize(float3(MoonDirection.y, MoonDirection.x, MoonDirection.z) + float3(0.0, 0.0, 1e-6)); P.MoonCol = MoonCloudLight.rgb; P.NightAmb = CloudNightAmbient.rgb;\n"
             "P.ApNear = AzrApNear; P.AerialExtra = CloudAerialK > 1.0001 ? CloudAerialK : 0.0;\n"
             "AzrCloudUEOut O = AzrKit_Media(P, K, RelCm, CamCm, WindM, AzrCD.xyz, AzrKitMap, AzrKitMapB, AzrKitMapSampler, AzrShape, AzrShapeSampler, AzrDetail, AzrDetailSampler, AzrShadowCm * 0.01, SunDirection.xyz, CloudNightAmbient.w);\n"
             "AzrAlbedo = O.AlbedoRGB;\nAzrEmissive = O.Emissive;\nreturn O.Extinction;")
    ext = g.custom("天空元件：濃度＋天光", code, inp, F1, include=USH)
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
    g.prop(g.node(U.MaterialExpressionConstant, -400), U.MaterialProperty.MP_AMBIENT_OCCLUSION)
    for err in (bw.MEL.recompile_material(mat) or []):
        bw.fail("材質編譯錯誤: %s" % err)
    bw.EAL.save_loaded_asset(mat)


def sun_vis(mpc, art, kit, kitb, high, gnd, shape, detail):
    """M_AzrSunVis：畫在 4×4 小圖上，太陽從鏡頭看得到幾成（ue/Shaders/AzrSunVis.ush；海面演員每格畫，OceanSea22Occ 用）。鏡頭位置和混合比例由程式給"""      # occ
    U = unreal
    mat = bw.load_or_create(bw.ROOT + "/Materials/M_AzrSunVis", U.Material, U.MaterialFactoryNew())
    bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("material_domain", U.MaterialDomain.MD_SURFACE), ("blend_mode", U.BlendMode.BLEND_TRANSLUCENT), ("shading_model", U.MaterialShadingModel.MSM_UNLIT)):
        bw.setp(mat, k, v)
    g, ga = bw.Graph(mat, mpc), bw.Graph(mat, art)
    ga.y = 3000
    cam = g.node(U.MaterialExpressionVectorParameter, -1900)
    bw.setp(cam, "parameter_name", "SunVisCamCm")
    mix = g.node(U.MaterialExpressionScalarParameter, -1900)
    bw.setp(mix, "parameter_name", "SunVisMix")
    bw.setp(mix, "default_value", 1.0)
    inp = [("Uv", g.node(U.MaterialExpressionTextureCoordinate, -1900)), ("CamCm", cam), ("AzrKitMap", g.texobj(kit)), ("AzrKitMapB", g.texobj(kitb)), ("AzrKitHigh", g.texobj(high)), ("AzrFogGnd", g.texobj(gnd)), ("AzrShape", g.texobj(shape)), ("AzrDetail", g.texobj(detail)), ("SunDirection", g.param("SunDirection"))]
    inp += [("K" + n, ga.param("Kit" + n)) for n, _ in KIT] + [(n, g.param(n)) for n, _ in bw.CLOUD_MPC_FIELDS] + [("CloudTraceMaxKm", g.param("CloudTraceMaxKm"))]
    code = (bw.params_code() + "AzrKit K;\n" + "".join("K.%s = K%s;\n" % (n, n) for n, _ in KIT) + "K.HiTex = AzrKitHigh;\nK.GndTex = AzrFogGnd;\nK.GndOn = %d;\n" % (gnd != kit)
            + "return AzrSunVis_Ray(P, K, Uv, CamCm.xyz, float2(CloudWindOffsetYM, CloudWindOffsetXM), normalize(SunDirection.xyz), min(CloudTraceMaxKm, 200.0) * 1000.0, AzrKitMap, AzrKitMapB, AzrKitMapSampler, AzrShape, AzrShapeSampler, AzrDetail, AzrDetailSampler);")
    v = g.custom("太陽看得到幾成", code, inp, U.CustomMaterialOutputType.CMOT_FLOAT1, include="/Project/AzrWeather/AzrSunVis.ush")
    g.prop(v, U.MaterialProperty.MP_EMISSIVE_COLOR)
    g.prop(mix, U.MaterialProperty.MP_OPACITY)
    for err in (bw.MEL.recompile_material(mat) or []):
        bw.fail("材質編譯錯誤 M_AzrSunVis: %s" % err)
    bw.EAL.save_loaded_asset(mat)


if __name__ == "__main__":
    mpc = bw.EAL.load_asset(bw.MPC_PATH)
    rc.ART += [("Kit" + n, v) for n, v in KIT]
    art = rc.art_mpc()
    bw.TEX_DIR = bw.ROOT + "/Textures/CloudsReal"
    t = bw.import_texture(os.environ.get("AZR_KIT_DIR", "D:/Azure_Unreal/ue_import/skykit"), "T_AzrSkyKit.png", "T_AzrSkyKit")
    bw.set_texture_settings(t, gray=False, mips=True)
    bw.setp(t, "compression_settings", bw.enum("TextureCompressionSettings", "TC_HDR"))
    bw.EAL.save_loaded_asset(t)
    # 第二張分布圖：R＝連片雲（KitMapB＝1 才讀）、G＝雲海雲堆、B＝小積雲、A＝雲堆遮蔽（KitUTuft＝1 才讀）。由 tools/ue/cumulus_field/top_map/pack_b.py 合成
    tb = bw.import_texture(os.environ.get("AZR_KIT_DIR", "D:/Azure_Unreal/ue_import/skykit"), "T_AzrSkyKitBU.png", "T_AzrSkyKitB")
    bw.set_texture_settings(tb, gray=False, mips=True)
    bw.setp(tb, "compression_settings", bw.enum("TextureCompressionSettings", "TC_HDR"))      # 16 位元；8 位元的階梯會讓薄雲邊出現等高線
    bw.EAL.save_loaded_asset(tb)
    # 每種天空自己的高空雲（tools/ue/cirrus/make_sky_highs.py）
    hi = bw.import_texture(os.environ.get("AZR_KIT_DIR", "D:/Azure_Unreal/ue_import/skykit"), "T_AzrKitHigh.png", "T_AzrKitHigh")
    bw.set_texture_settings(hi, gray=False, mips=True)
    bw.setp(hi, "compression_settings", bw.enum("TextureCompressionSettings", "TC_HDR"))
    bw.EAL.save_loaded_asset(hi)
    # 山谷雲霧的地面高度（tools/ue/cumulus_field/fog_ground.py）。沒有這張圖就先接分布圖佔位，CloudRealKitFog 要留 0
    d = os.environ.get("AZR_KIT_DIR", "D:/Azure_Unreal/ue_import/skykit")
    if os.path.exists(os.path.join(d, "T_AzrFogGround.png")):
        gnd = bw.import_texture(d, "T_AzrFogGround.png", "T_AzrFogGround")
        bw.set_texture_settings(gnd, gray=False, mips=False)
        bw.EAL.save_loaded_asset(gnd)
    else:
        gnd = t; print("[build_sky_kit] 沒有 T_AzrFogGround.png：CloudRealKitFog 要留 0")
    material(mpc, art, t, tb, hi, gnd, bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrRealShape"), bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrRealDetail"))
    sun_vis(mpc, art, t, tb, hi, gnd, bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrRealShape"), bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrRealDetail"))
    print("[build_sky_kit] 完成，失敗 %d 項: %s" % (len(bw.FAILS), bw.FAILS))
