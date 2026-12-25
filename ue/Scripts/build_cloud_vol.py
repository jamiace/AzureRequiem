# -*- coding: utf-8 -*-
"""固定立體雲的材質 M_AzrCloudVol（ue/Shaders/AzrCloudVol.ush）。舊的雲材質不動；遊戲裡用 azr.CloudVol 1 換上。
先跑：build_weather_content.py（MPC），把 T_AzrVolS.png、T_AzrVolV.png、T_AzrRealShape_Atlas.png 放進 AZR_VOL_DIR（tools/ue/cloud_vol/build.sh、pack.py 產生）。環境變數 AZR_VOL_DIR＝放圖的資料夾。
失敗會丟出例外，結束碼不是 0。"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
import build_real_cloud as rc

USH = "/Project/AzrWeather/AzrCloudVol.ush"


def volume(src, name, tile, gray):
    a = bw.import_texture(os.environ.get("AZR_VOL_DIR", "D:/Azure_Unreal/ue_import/cloud_vol"), src, src[:-4])
    if a is None: raise RuntimeError("匯入失敗：" + src)
    bw.set_texture_settings(a, gray=gray, mips=False); v = bw.build_volume(a, name, tile)
    bw.set_texture_settings(v, gray=gray, mips=True); bw.EAL.save_loaded_asset(a); bw.EAL.save_loaded_asset(v); return v


def material(mpc, art, vs, vv, shape):
    F1 = U.CustomMaterialOutputType.CMOT_FLOAT1; mat = bw.load_or_create(bw.ROOT + "/Materials/M_AzrCloudVol", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("blend_mode", U.BlendMode.BLEND_ADDITIVE), ("material_domain", U.MaterialDomain.MD_VOLUME), ("shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT), ("used_with_volumetric_cloud", True)): bw.setp(mat, k, v)
    g, ga = bw.Graph(mat, mpc), bw.Graph(mat, art); ga.y = 3000
    wp, cam, rel = g.node(U.MaterialExpressionWorldPosition, -1900), g.node(U.MaterialExpressionCameraPositionWS, -1900), g.node(U.MaterialExpressionSubtract, -1750); g.connect(wp, "", rel, "A"); g.connect(cam, "", rel, "B")
    csa = g.node(U.MaterialExpressionCloudSampleAttribute, -1900); first = g.texobj(vs)
    inp = [("RelCm", rel), ("CamCm", cam), ("VolS", first), ("VolV", g.texobj(vv)), ("AzrShape", g.texobj(shape)), ("AzrShadowCm", (csa, "ShadowSampleDistance")), ("CloudWindOffsetYM", g.param("CloudWindOffsetYM")), ("CloudWindOffsetXM", g.param("CloudWindOffsetXM"))]
    pt = "AzrVolPt P = AzrVol_Pt(RelCm, CamCm, float2(CloudWindOffsetYM, CloudWindOffsetXM), 2.0 / (ResolvedView.ViewToClip[1][1] * ResolvedView.ViewSizeAndInvSize.y), %s);\n"
    cd = g.custom("固定立體雲：哪裡有雲", pt % "0.0" + "return AzrVol_Near(P, VolS, VolV, AzrShape, VolSSampler);", inp, F1, include=USH)
    vao = g.node(U.MaterialExpressionVolumetricAdvancedMaterialOutput, -200, 400)
    for k, v in bw.VAO_SETTINGS: bw.setp(vao, k, v)
    g.connect(cd, "", vao, ["ConservativeDensity", "Conservative Density"])
    for n, pins in (("MsContribution", ["MultiScatteringContribution", "Multi Scattering Contribution"]), ("MsEccentricity", ["MultiScatteringEccentricity", "Multi Scattering Eccentricity"]), ("PhaseG", ["PhaseG", "Phase G"]), ("PhaseG2", ["PhaseG2", "Phase G2"]), ("PhaseBlend", ["PhaseBlend", "Phase Blend"])): g.connect(ga.param(n), "", vao, pins)
    occ = g.node(U.MaterialExpressionConstant, -400, 500); bw.setp(occ, "r", 0.65); g.connect(occ, "", vao, ["MultiScatteringOcclusion", "Multi Scattering Occlusion"])      # 和離線工具 fly.cpp 一樣【提案】
    ext = g.custom("固定立體雲：濃度", pt % "AzrShadowCm" + "float2 R = AzrVol_Media(P, CloudStepM, AzrShadowCm > 0.0, VolS, VolV, AzrShape, VolSSampler);\nAzrSky = R.y;\nreturn R.x;", inp + [("CloudStepM", g.param("CloudStepM"))], F1, include=USH)
    o = U.CustomOutput(); o.set_editor_property("output_name", "AzrSky"); o.set_editor_property("output_type", F1); bw.setp(ext, "additional_outputs", [o])
    g.prop(ext, U.MaterialProperty.MP_SUBSURFACE_COLOR); g.prop(ext, U.MaterialProperty.MP_AMBIENT_OCCLUSION, "AzrSky")
    white = g.node(U.MaterialExpressionConstant, -400, 600); bw.setp(white, "r", 1.0); g.prop(white, U.MaterialProperty.MP_BASE_COLOR)      # 反照率 1；自發光不接（0）
    err = list(bw.MEL.recompile_material(mat) or [])
    if err: raise RuntimeError("M_AzrCloudVol 編譯錯誤：%s" % err)
    bw.EAL.save_loaded_asset(mat)


if __name__ == "__main__":
    mpc = bw.EAL.load_asset(bw.MPC_PATH); art = rc.art_mpc(); bw.TEX_DIR = bw.ROOT + "/Textures/CloudsReal"
    shape = bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrRealShape") or volume("T_AzrRealShape_Atlas.png", "VT_AzrRealShape", 128, False)
    material(mpc, art, volume("T_AzrVolS.png", "VT_AzrVolS", 2048, True), volume("T_AzrVolV.png", "VT_AzrVolV", 1024, False), shape)
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    print("[build_cloud_vol] 完成")
