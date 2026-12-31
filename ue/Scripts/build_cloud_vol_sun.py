# -*- coding: utf-8 -*-
"""固定立體雲接真的太陽光：材質 M_AzrCloudVolSun（ue/Shaders/AzrCloudVolSun.ush）與參數集 MPC_AzrTrueSun。遊戲裡 azr.CloudVol 1 就會用（azr.TrueSun 0 換回舊的打光比較）。
先跑過一次 build_cloud_vol.py（要它匯好的 VT_AzrRealShape），再把 T_AzrVolS.png、T_AzrVolV.png、T_AzrVolG0.png、T_AzrVolG1.png 和上層雲的 T_AzrVolHi.png（tools/ue/cloud_vol/make_high.py）放進 AZR_VOL_DIR（前兩張由 tools/ue/sunlight/bake_g.cpp、pack_g.py 產生）。
失敗會丟出例外，結束碼不是 0。"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
import build_cloud_vol as cv

USH = "/Project/AzrWeather/AzrCloudVolSun.ush"
SKY = ("SkyUp", "SkyDown", "SkyUPos", "SkyUNeg", "SkyVNeg", "SkyVPos")      # 名稱同 AzrWeatherDirector.cpp 的 ApplyTrueSun
AWAY = ("AwayA", "AwayB", "LimbDir", "SunVol")      # 光往哪邊穿過去
PLANE = ("PlanePos", "PlaneFwd", "PlaneUp")      # 飛機投在雲面上的影子（AzrPlaneShade.ush）；位置的第四個數 0＝沒有飛機
DISTURB = ("DisA0", "DisB0", "DisA1", "DisB1", "DisFireAt", "DisFire")      # 核彈推開雲、火光（AzrCloudDisturb.ush）；全部 0＝沒有
OCC = 0.016      # Multi Scattering Occlusion
VAO = (("multi_scattering_approximation_octave_count", 1), ("const_multi_scattering_contribution", 0.5), ("const_multi_scattering_occlusion", OCC), ("const_multi_scattering_eccentricity", 0.07),
       ("const_phase_g", 0.852), ("const_phase_g2", -0.46), ("const_phase_blend", 0.096), ("ray_march_volume_shadow", True))      # 同 tools/ue/sunlight/light.py 的 SET（對光子追蹤校準）【提案】


def sun_mpc():
    c = bw.load_or_create(bw.ROOT + "/Materials/MPC_AzrTrueSun", U.MaterialParameterCollection, U.MaterialParameterCollectionFactoryNew())
    have = {str(p.get_editor_property("parameter_name")): p for p in c.get_editor_property("vector_parameters")}; lst = []
    for n in SKY + AWAY + PLANE + DISTURB:
        p = have.get(n) or U.CollectionVectorParameter(); p.set_editor_property("parameter_name", n); p.set_editor_property("default_value", U.LinearColor(0, 0, 0, 0 if n in PLANE + DISTURB else 1)); lst.append(p)
    c.set_editor_property("vector_parameters", lst); bw.EAL.save_loaded_asset(c); return c


def disturb(gs):
    """核彈推開雲、雲隨時間變形的輸入。只給雲影圖用（build_ground_content.py）：引擎雲這幾份材質不帶，不然多編十幾分鐘（AzrCloudVol.ush 開頭）"""
    return [(n, gs.param(n)) for n in DISTURB if n != "DisFireAt"]


HI2_DIR = "/Game/AzrWeather/Textures/CloudsHi2"      # T_AzrVolHi2 放這裡：材質不直接接它（只接小圖），DefaultGame.ini 整個資料夾帶進安裝檔
HI2_STUB = "T_AzrVolHi2_Stub"


def hi2_stub():
    """材質裡 AzrVolHi2 預設接的 4×4 小圖：azr.CloudHigh 1（遊戲固定用）著色器完全不讀這張；2、3 時程式才載真的 T_AzrVolHi2 接上（AzrWeatherDirector::RebindHi2）。省 85 MB"""
    import struct, tempfile, zlib
    t = bw.EAL.load_asset(bw.ROOT + "/Textures/CloudsReal/" + HI2_STUB)
    if t: return t
    d = tempfile.mkdtemp(); K = lambda t, b: struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b))
    with open(os.path.join(d, HI2_STUB + ".png"), "wb") as o: o.write(b"\x89PNG\r\n\x1a\n" + K(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 6, 0, 0, 0)) + K(b"IDAT", zlib.compress((b"\0" + bytes(16)) * 4)) + K(b"IEND", b""))
    keep = bw.TEX_DIR; bw.TEX_DIR = bw.ROOT + "/Textures/CloudsReal"; t = bw.import_texture(d, HI2_STUB + ".png", HI2_STUB); bw.TEX_DIR = keep
    os.remove(os.path.join(d, HI2_STUB + ".png")); os.rmdir(d)
    if t is None: raise RuntimeError("做不出 %s" % HI2_STUB)
    bw.set_texture_settings(t, gray=False, mips=False); bw.EAL.save_loaded_asset(t); return t


def high_map(both=True):
    """上層雲的分布圖 VolHi、VolHi2（both=False 只匯第一張：第二張全部天空共用）：一般 2D 貼圖，要縮小層（遠處才不會閃）。
    回傳 [VolHi, 材質要接的 VolHi2]：AZR_HI2_LAZY=0 時第二個是真的 T_AzrVolHi2（舊做法，一開始就在顯示卡裡），平常是 4×4 小圖"""
    o = []
    for n, by in (("T_AzrVolHi", "make_high.py"), ("T_AzrVolHi2", "make_high2.py"))[:2 if both else 1]:      # 第二張＝中層雲的另外兩種分布（azr.CloudHigh 2、3）
        keep = bw.TEX_DIR
        if n == "T_AzrVolHi2": bw.TEX_DIR = HI2_DIR
        a = bw.import_texture(os.environ.get("AZR_VOL_DIR", "D:/Azure_Unreal/ue_import/cloud_vol"), n + ".png", n); bw.TEX_DIR = keep
        if a is None: raise RuntimeError("匯入失敗：%s.png（tools/ue/cloud_vol/%s）" % (n, by))
        bw.set_texture_settings(a, gray=False, mips=True); bw.EAL.save_loaded_asset(a); o.append(a)
    if both and os.environ.get("AZR_HI2_LAZY", "1") != "0": o[1] = hi2_stub()
    return o


def sun_volume(tile=512):
    """預先算好的陽光：32 個太陽位置 × 512×512×32，排成一張 1024×512×512（引擎最多 512 層，多的會默默丟掉）（tools/ue/sunlight/bake_sun.py、pack_sun.py）。不做縮小層：一格 170 m，比最遠的雲的一個像素還大，做了反而會讓前後兩個時刻混在一起"""
    a = bw.import_texture(os.environ.get("AZR_VOL_DIR", "D:/Azure_Unreal/ue_import/cloud_vol"), "T_AzrVolSun.png", "T_AzrVolSun")
    if a is None: raise RuntimeError("匯入失敗：T_AzrVolSun.png（tools/ue/sunlight/bake_sun.py、pack_sun.py）")
    bw.set_texture_settings(a, gray=False, mips=False); v = bw.build_volume(a, "VT_AzrVolSun", tile, tile if tile < 512 else 1024 if a.blueprint_get_size_x() == 16384 else 512); bw.set_texture_settings(v, gray=False, mips=False); bw.setp(v, "compression_settings", U.TextureCompressionSettings.TC_DEFAULT)      # DXT5：1 GB → 256 MB，亮度在 a（8 位元），方向在 rgb
    bw.EAL.save_loaded_asset(a); bw.EAL.save_loaded_asset(v); return v


def material(mpc, smpc, vs, vv, g0, g1, shape, hi, sun):
    T = U.CustomMaterialOutputType; mat = bw.load_or_create(bw.ROOT + "/Materials/M_AzrCloudVolSun", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("blend_mode", U.BlendMode.BLEND_ADDITIVE), ("material_domain", U.MaterialDomain.MD_VOLUME), ("shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT), ("used_with_volumetric_cloud", True)): bw.setp(mat, k, v)
    g, gs = bw.Graph(mat, mpc), bw.Graph(mat, smpc); gs.y = 3000
    wp, cam, rel = g.node(U.MaterialExpressionWorldPosition, -1900), g.node(U.MaterialExpressionCameraPositionWS, -1900), g.node(U.MaterialExpressionSubtract, -1750); g.connect(wp, "", rel, "A"); g.connect(cam, "", rel, "B")
    csa = g.node(U.MaterialExpressionCloudSampleAttribute, -1900)
    inp = [("RelCm", rel), ("CamCm", cam), ("VolS", g.texparam(vs, "AzrVolS")), ("VolV", g.texparam(vv, "AzrVolV")), ("AzrShape", g.texobj(shape)), ("AzrShadowCm", (csa, "ShadowSampleDistance")), ("CloudWindOffsetYM", g.param("CloudWindOffsetYM")), ("CloudWindOffsetXM", g.param("CloudWindOffsetXM"))]
    pt = "AzrVolPt P = AzrVol_Pt(RelCm, CamCm, float2(CloudWindOffsetYM, CloudWindOffsetXM), 2.0 / (ResolvedView.ViewToClip[1][1] * ResolvedView.ViewSizeAndInvSize.y), %s);\n"
    hin = [("VolHi", g.texparam(hi[0], "AzrVolHi")), ("VolHi2", g.texparam(hi[1], "AzrVolHi2")), ("CloudStepM", g.param("CloudStepM"))]      # 上層雲（AzrCloudVolHigh.ush）
    cd = g.custom("固定立體雲：哪裡有雲", pt % "0.0" + "return AzrVolSun_Near(P, LimbDir, AzrShadowCm, CloudStepM, VolS, VolV, VolHi, VolHi2, VolHiSampler, AzrShape, VolSSampler, LimbDir.w);", inp + hin + [("LimbDir", gs.param("LimbDir"))], T.CMOT_FLOAT1, include=USH)
    vao = g.node(U.MaterialExpressionVolumetricAdvancedMaterialOutput, -200, 400)
    for k, v in VAO: bw.setp(vao, k, v)
    g.connect(cd, "", vao, ["ConservativeDensity", "Conservative Density"])
    ms = g.custom("多重散射強度（只看太陽仰角）", "return SunVol.z > 0.0 ? 0.0 : AwayB.z;", [("AwayB", gs.param("AwayB")), ("SunVol", gs.param("SunVol"))], T.CMOT_FLOAT1); g.connect(ms, "", vao, ["MultiScatteringContribution", "Multi Scattering Contribution"])      # 導演程式每格送 TrueSunMsContribution
    sky = [(n, gs.param(n)) for n in SKY + AWAY + PLANE]
    code = pt % "AzrShadowCm" + "P = AzrVol_Toward(P, AzrShadowCm, LimbDir.xyz); P.jet = AwayB.w; float AzrStepM = CloudStepM;\n#if AZRV_REALSTEP\n[branch] if (AwayB.w > 0.0) AzrStepM = AzrVol_RealStep(Parameters.SvPosition, CloudStepM);\n#endif\nAzrSkySix Six; Six.Up = SkyUp.rgb; Six.Down = SkyDown.rgb; Six.Sun = SkyUPos.rgb; Six.Anti = SkyUNeg.rgb; Six.Left = SkyVNeg.rgb; Six.Right = SkyVPos.rgb; Six.AwayA = AwayA; Six.AwayB = AwayB.xy;\n"
    code += "float A; float3 Em, SunEm; float E = AzrVolSun_Media(P, Six, LimbDir, AzrStepM, %r, AwayB.z, SunVol - float4(AZR_SUN_FIRST, 0, 0, 0), RelCm, AzrShadowCm > 0.0, A, Em, SunEm, VolSun, VolS, VolV, VolG0, VolG1, VolHi, VolHi2, VolHiSampler, AzrShape, VolSSampler, LimbDir.w);\nAzrAlbedo = A * AzrVolSun_Limb(P.m.z, LimbDir.xyz); [branch] if (PlanePos.w > 0.0 && AzrShadowCm <= 0.0 && E > 0.0) { const float Pl = AzrVolSun_Plane(P, (float3(RelCm.y, RelCm.x, RelCm.z) + float3(CamCm.y, CamCm.x, CamCm.z)) * 0.01, LimbDir.xyz, PlanePos, PlaneFwd, PlaneUp, VolS, VolV, AzrShape, VolSSampler); AzrAlbedo *= Pl; Em -= SunEm * (1.0 - Pl); } AzrSkyLight = Em; return E;".replace("AZR_SUN_FIRST", str(float(os.environ.get("AZR_SUN_FIRST", 0)))) % OCC      # AZR_SUN_FIRST：雲端試拍只裝後面幾份時，第一份是第幾份
    ext = g.custom("固定立體雲：消光、反照率、天空光", code, inp + [("VolG0", g.texparam(g0, "AzrVolG0")), ("VolG1", g.texparam(g1, "AzrVolG1")), ("VolSun", g.texparam(sun, "AzrVolSun"))] + hin + sky, T.CMOT_FLOAT1, include=USH)
    outs = []
    for n, t in (("AzrAlbedo", T.CMOT_FLOAT1), ("AzrSkyLight", T.CMOT_FLOAT3)): o = U.CustomOutput(); o.set_editor_property("output_name", n); o.set_editor_property("output_type", t); outs.append(o)
    bw.setp(ext, "additional_outputs", outs); P = U.MaterialProperty
    g.prop(ext, P.MP_SUBSURFACE_COLOR); g.prop(ext, P.MP_BASE_COLOR, "AzrAlbedo"); g.prop(ext, P.MP_EMISSIVE_COLOR, "AzrSkyLight")      # 自發光這一格只放天空光；太陽光全部由引擎打
    ao = g.node(U.MaterialExpressionConstant, -400, 600); bw.setp(ao, "r", 0.0); g.prop(ao, P.MP_AMBIENT_OCCLUSION)      # 引擎自己那份沒有方向的天光關掉，不然算兩次
    err = list(bw.MEL.recompile_material(mat) or [])
    if err: raise RuntimeError("M_AzrCloudVolSun 編譯錯誤：%s" % err)
    bw.EAL.save_loaded_asset(mat)



def sun_vis(mpc, vs, vv, shape, smpc=None):
    """M_AzrCloudVolVis：太陽被固定立體雲擋住幾成（ue/Shaders/AzrCloudVolVis.ush），畫在海面演員的 4×4 小圖上；azr.CloudVol 0 時海面仍用舊的 M_AzrSunVis。參數名稱兩個材質一樣"""
    mat = bw.load_or_create(bw.ROOT + "/Materials/M_AzrCloudVolVis", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat)
    for k, v in (("material_domain", U.MaterialDomain.MD_SURFACE), ("blend_mode", U.BlendMode.BLEND_TRANSLUCENT), ("shading_model", U.MaterialShadingModel.MSM_UNLIT)): bw.setp(mat, k, v)
    g = bw.Graph(mat, mpc); cam, mix, frame = g.node(U.MaterialExpressionVectorParameter, -1900), g.node(U.MaterialExpressionScalarParameter, -1900), g.node(U.MaterialExpressionScalarParameter, -1900)
    for n, name in ((cam, "SunVisCamCm"), (mix, "SunVisMix"), (frame, "SunVisFrame")): bw.setp(n, "parameter_name", name)
    bw.setp(mix, "default_value", 1.0)
    inp = [("Uv", g.node(U.MaterialExpressionTextureCoordinate, -1900)), ("Frame", frame), ("CamCm", cam), ("VolS", g.texparam(vs, "AzrVolS")), ("VolV", g.texparam(vv, "AzrVolV")), ("AzrShape", g.texobj(shape))] + [(n, g.param(n)) for n in ("CloudWindOffsetYM", "CloudWindOffsetXM", "SunDirection")]
    v = g.custom("太陽看得到幾成（固定立體雲）", "return AzrVolVis_Ray(Uv, Frame, CamCm.xyz, float2(CloudWindOffsetYM, CloudWindOffsetXM), normalize(SunDirection.xyz), VolS, VolV, AzrShape, VolSSampler);", inp, U.CustomMaterialOutputType.CMOT_FLOAT1, include="/Project/AzrWeather/AzrCloudVolVis.ush")
    g.prop(v, U.MaterialProperty.MP_EMISSIVE_COLOR); g.prop(mix, U.MaterialProperty.MP_OPACITY)
    err = list(bw.MEL.recompile_material(mat) or [])
    if err: raise RuntimeError("M_AzrCloudVolVis 編譯錯誤：%s" % err)
    bw.EAL.save_loaded_asset(mat)


if __name__ == "__main__":
    bw.TEX_DIR = bw.ROOT + "/Textures/CloudsReal"; mpc = bw.EAL.load_asset(bw.MPC_PATH); shape = bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrRealShape")
    if not mpc or not shape: raise RuntimeError("缺 MPC_AzrWeather 或 VT_AzrRealShape：先跑 build_weather_content.py、build_cloud_vol.py")
    # 雲形（S、V）和天空光（G0、G1）一定要同一份：每次四張一起重匯。以前 S、V 沿用專案裡的，漏跑 build_cloud_vol.py 就一直是舊雲形配新天空光（2026-12-26）
    tex = [cv.volume("T_AzrVolS.png", "VT_AzrVolS", 2048, True), cv.volume("T_AzrVolV.png", "VT_AzrVolV", 1024, False)]
    material(mpc, sun_mpc(), *tex, cv.volume("T_AzrVolG0.png", "VT_AzrVolG0", 512, False), cv.volume("T_AzrVolG1.png", "VT_AzrVolG1", 512, False), shape, high_map(), sun_volume())
    sun_vis(mpc, *tex, shape)
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    print("[build_cloud_vol_sun] 完成")
