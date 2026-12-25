# -*- coding: utf-8 -*-
"""固定在世界座標的積雲群 M_AzrWorldCloud（ue/Shaders/AzrWorldCloud.ush）。舊的雲材質不動；遊戲裡用 azr.WorldCloud 1 換上。
先跑 build_weather_content.py、build_real_cloud.py（MPC 與 VT_AzrRealShape、VT_AzrRealDetail），把 T_AzrWorldCloud.png（tools/ue/world_cloud/make_map.py）放進環境變數 AZR_WC_DIR 的資料夾。失敗丟例外，結束碼不是 0。"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
import build_real_cloud as rc
USH = "/Project/AzrWeather/AzrWorldCloud.ush"
VAO = {"const_phase_g": 0.8, "const_phase_g2": -0.25, "const_phase_blend": 0.35, "multi_scattering_approximation_octave_count": 2, "const_multi_scattering_contribution": 0.70, "const_multi_scattering_occlusion": 0.24, "const_multi_scattering_eccentricity": 0.5}      # 和離線工具 fly.cpp 一樣【提案】


def material(mpc, tmap, shape, detail):
    F1 = U.CustomMaterialOutputType.CMOT_FLOAT1; mat = bw.load_or_create(bw.ROOT + "/Materials/M_AzrWorldCloud", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("blend_mode", U.BlendMode.BLEND_ADDITIVE), ("material_domain", U.MaterialDomain.MD_VOLUME), ("shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT), ("used_with_volumetric_cloud", True)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); wp, cam, rel = g.node(U.MaterialExpressionWorldPosition, -1900), g.node(U.MaterialExpressionCameraPositionWS, -1900), g.node(U.MaterialExpressionSubtract, -1750); g.connect(wp, "", rel, "A"); g.connect(cam, "", rel, "B")
    csa = g.node(U.MaterialExpressionCloudSampleAttribute, -1900); base = [("RelCm", rel), ("CamCm", cam), ("WcMap", g.texobj(tmap)), ("AzrShadowCm", (csa, "ShadowSampleDistance")), ("CloudWindOffsetYM", g.param("CloudWindOffsetYM")), ("CloudWindOffsetXM", g.param("CloudWindOffsetXM"))]
    pt = "AzrWCPt P = AzrWC_Pt(RelCm, CamCm, float2(CloudWindOffsetYM, CloudWindOffsetXM), 2.0 / (ResolvedView.ViewToClip[1][1] * ResolvedView.ViewSizeAndInvSize.y), AzrShadowCm);\n"
    cd = g.custom("世界雲：哪裡有雲", pt.replace("AzrShadowCm)", "0.0)") + "return AzrWC_Near(P, WcMap, WcMapSampler);", base, F1, include=USH)
    vao = g.node(U.MaterialExpressionVolumetricAdvancedMaterialOutput, -200, 400)
    for k, v in bw.VAO_SETTINGS: bw.setp(vao, k, VAO.get(k, v))
    g.connect(cd, "", vao, ["ConservativeDensity", "Conservative Density"])
    ext = g.custom("世界雲：濃度", pt + "float2 R = AzrWC_Media(P, WcMap, WcMapSampler, AzrShape, AzrShapeSampler, AzrDetail, AzrDetailSampler);\nAzrSky = R.y;\nreturn R.x;", base + [("AzrShape", g.texobj(shape)), ("AzrDetail", g.texobj(detail))], F1, include=USH)
    o = U.CustomOutput(); o.set_editor_property("output_name", "AzrSky"); o.set_editor_property("output_type", F1); bw.setp(ext, "additional_outputs", [o])
    g.prop(ext, U.MaterialProperty.MP_SUBSURFACE_COLOR); g.prop(ext, U.MaterialProperty.MP_AMBIENT_OCCLUSION, "AzrSky"); w = g.node(U.MaterialExpressionConstant, -400, 600); bw.setp(w, "r", 1.0); g.prop(w, U.MaterialProperty.MP_BASE_COLOR)      # 反照率 1；自發光不接（0）
    err = list(bw.MEL.recompile_material(mat) or [])
    if err: raise RuntimeError("M_AzrWorldCloud 編譯錯誤：%s" % err)
    bw.EAL.save_loaded_asset(mat)


if __name__ == "__main__":
    mpc = bw.EAL.load_asset(bw.MPC_PATH); bw.TEX_DIR = bw.ROOT + "/Textures/CloudsReal"
    t = bw.import_texture(os.environ.get("AZR_WC_DIR", "D:/Azure_Unreal/ue_import/world_cloud"), "T_AzrWorldCloud.png", "T_AzrWorldCloud"); bw.set_texture_settings(t, gray=False, mips=True)
    bw.setp(t, "compression_settings", U.TextureCompressionSettings.TC_HDR)      # 一定要 16 位元：8 位元雲頂一階 12 m，會看到梯田
    bw.EAL.save_loaded_asset(t); shape, detail = bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrRealShape"), bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrRealDetail")
    if not (t and shape and detail): raise RuntimeError("缺貼圖：先跑 build_real_cloud.py")
    material(mpc, t, shape, detail)
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    print("[build_world_cloud] 完成")
