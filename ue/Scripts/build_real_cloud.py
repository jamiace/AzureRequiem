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
REAL_USH = "/Project/AzrWeather/AzrCloudReal.ush"
# 名稱、預設值（全部【提案】；導演程式每格用總表的 CloudReal* 寫入，這裡只是沒有導演程式時的值）；同名欄位見 AzrCloudReal.ush AzrRealArt
ART = [("MapKm", 40), ("SlopeKm", 0.24), ("Cone", 0.4), ("CoverK", 1.1), ("GapK", 0.6), ("TopVar", 0.7), ("TowerK", 0.3), ("TowerH", 0.5), ("BaseRelief", 250), ("Deck", 0), ("Lump", 1), ("Billow", 2.4), ("Fine", 2.6), ("Dens", 0.05), ("SoftTopM", 60), ("SoftBaseM", 220), ("WispM", 150), ("NearM", 600), ("Cavity", 0.8),
       ("Ambient", 1.1), ("AmbDepthM", 400), ("AmbFloor", 0.3), ("Bounce", 1), ("Grey", 0.25), ("StratAmt", 0.35), ("StratThickM", 500), ("StratStretch", 3), ("CirAmt", 0.42), ("RainExt", 0.0009), ("RainSlant", 0.35), ("Rain", 0)]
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
    m = bw.import_texture(SRC, "T_AzrRealMap.png", "T_AzrRealMap")
    bw.set_texture_settings(m, gray=False, mips=True)
    out["map"] = m
    out["cirrus"] = bw.import_texture(SRC, "T_AzrRealCirrus.png", "T_AzrRealCirrus")
    bw.set_texture_settings(out["cirrus"], gray=False, mips=True)
    return out


def art_mpc():
    c = bw.load_or_create(ART_PATH, unreal.MaterialParameterCollection, unreal.MaterialParameterCollectionFactoryNew())
    have = {str(p.get_editor_property("parameter_name")): p for p in c.get_editor_property("scalar_parameters")}
    lst = []
    for n, v in ART + ART_VAO:
        p = have.get(n) or unreal.CollectionScalarParameter()
        p.set_editor_property("parameter_name", n)
        p.set_editor_property("default_value", float(v))
        lst.append(p)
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
    pc = bw.params_code() + "AzrRealArt A;\n" + "".join("A.%s = A%s;\n" % (n, n) for n, _ in ART) + "float2 WindM = float2(CloudWindOffsetYM, CloudWindOffsetXM);\n"
    tm = g.texobj(tex["map"])
    cd = g.custom("寫實雲：雲團", pc + "return AzrReal_CD(P, A, RelCm, CamCm, WindM, AzrMap, AzrMapSampler, AzrCirrus, AzrCirrusSampler);", common + [("AzrMap", tm), ("AzrCirrus", g.texobj(tex["cirrus"]))], F3, include=REAL_USH)
    vao = g.node(U.MaterialExpressionVolumetricAdvancedMaterialOutput, -200, 400)
    for k, v in bw.VAO_SETTINGS:
        bw.setp(vao, k, v)
    g.connect(cd, "", vao, ["ConservativeDensity", "Conservative Density"])
    for n, pins in (("MsContribution", ["MultiScatteringContribution", "Multi Scattering Contribution"]), ("MsOcclusion", ["MultiScatteringOcclusion", "Multi Scattering Occlusion"]),
                    ("MsEccentricity", ["MultiScatteringEccentricity", "Multi Scattering Eccentricity"]),
                    ("PhaseG", ["PhaseG", "Phase G"]), ("PhaseG2", ["PhaseG2", "Phase G2"]), ("PhaseBlend", ["PhaseBlend", "Phase Blend"])):
        g.connect(ga.param(n), "", vao, pins)
    inp = common + [("AzrMap", tm), ("AzrShape", g.texobj(tex["shape"])), ("AzrDetail", g.texobj(tex["detail"]))]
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
    inp += [("AzrApNear", ap), ("AzrCD", vai)]
    code += ("P.StepM = CloudStepM; P.StepFullKm = CloudStepFullKm; P.TraceMaxKm = CloudTraceMaxKm; P.MsOcclusion = AMsOcc;\nP.SunGround = SunGroundIlluminance.rgb;\n"
             "P.MoonDir = normalize(float3(MoonDirection.y, MoonDirection.x, MoonDirection.z) + float3(0.0, 0.0, 1e-6)); P.MoonCol = MoonCloudLight.rgb; P.NightAmb = CloudNightAmbient.rgb;\n"
             "P.ApNear = AzrApNear; P.AerialExtra = CloudAerialK > 1.0001 ? CloudAerialK : 0.0;\n"
             "AzrCloudUEOut O = AzrReal_Media(P, A, RelCm, CamCm, WindM, AzrCD.xyz, AzrMap, AzrMapSampler, AzrShape, AzrShapeSampler, AzrDetail, AzrDetailSampler);\n"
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
    material(mpc, art_mpc(), textures())
    print("[build_real_cloud] 完成，失敗 %d 項: %s" % (len(bw.FAILS), bw.FAILS))
