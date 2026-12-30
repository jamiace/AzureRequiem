# -*- coding: utf-8 -*-
"""第一關暴君的電漿匿蹤：兩張立體圖和材質 /Game/AzrWeather/Plasma/M_AzrPlasma。先跑 tools/ue/plasma/bake.py，再：
  UnrealEditor-Cmd <repo>/ue/AzureRequiem.uproject -run=pythonscript -script=<repo>/ue/Scripts/build_plasma.py      （環境變數 AZR_PLASMA_DIR＝bake.py 的輸出；AZR_PLASMA_STEP=mat 只做材質，改 AzrPlasma.ush 後用這個）
立體圖不壓縮、不縮小，載入後共約 2.1 MB。貼圖放 Textures/，來源切片圖才不會進安裝檔"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_f14 as f, build_weather_content as bw

SRC = os.environ.get("AZR_PLASMA_DIR", "D:/Azure_Unreal/ue_import/plasma"); USH = "/Project/AzrWeather/AzrPlasma.ush"; F1, F3, P = f.F1, f.F3, f.P


def volume(png, name, tx, ty):
    s = bw.import_texture(SRC, png, "T_" + name + "_Atlas"); bw.set_texture_settings(s, False, False); bw.EAL.save_loaded_asset(s)
    v = bw.load_or_create(bw.TEX_DIR + "/VT_" + name, U.VolumeTexture, U.VolumeTextureFactory()); bw.setp(v, "source2d_texture", s); bw.setp(v, "source2d_tile_size_x", tx); bw.setp(v, "source2d_tile_size_y", ty); bw.set_texture_settings(v, False, False); bw.EAL.save_loaded_asset(v)


def material():
    m = bw.load_or_create(bw.ROOT + "/Plasma/M_AzrPlasma", U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(m); g = bw.Graph(m, bw.EAL.load_asset(bw.MPC_PATH))
    # 鏡頭可能飛進方塊裡，所以畫背面、不比深度，被機身擋住由著色器自己看深度
    for k, v in (("shading_model", U.MaterialShadingModel.MSM_UNLIT), ("blend_mode", U.BlendMode.BLEND_ALPHA_COMPOSITE), ("apply_cloud_fogging", True), ("two_sided", True), ("disable_depth_test", True), ("refraction_method", U.RefractionMode.RM_2D_OFFSET)): bw.setp(m, k, v)
    def local(cls):      # 世界位置 → 方塊自己的座標（−50～50）
        w, t = g.node(cls, -2100), g.node(U.MaterialExpressionTransformPosition, -1900); bw.setp(t, "transform_source_type", U.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_WORLD); bw.setp(t, "transform_type", U.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_LOCAL); g.connect(w, "", t, ["", "Input"]); return t
    def vec(n, d): e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", n); bw.setp(e, "default_value", U.LinearColor(*d)); return e
    ins = []
    for n, d in (("Mid", (0, 0, 0, .05)), ("Size", (40, 20, 20, 0)), ("Stage", (-60, 0, 0, 0)), ("Glow", (9, .09, 2.0, .9)), ("Path", (0, 0, 0, 1))): e = vec(n, d); ins += [(n + "V", e), (n + "W", (e, "A"))]
    for n, t in (("MapT", "Map"), ("NoiT", "Noise")): ins.append((n, g.texobj(bw.EAL.load_asset(bw.TEX_DIR + "/VT_AzrPlasma" + t))))
    code = """Cover = 0.0; if (Parameters.TwoSidedSign > 0.0) return 0.0;
const float3 Ro = Cam * SizeV * 0.01 + MidV, Rp = Pix * SizeV * 0.01 + MidV; const float L = length(Rp - Ro); AzrPlasma S; S.On = 1.0; S.Front = StageV.x; S.Burn = StageV.y; S.Gone = StageV.z; S.T = StageW; S.Wide = SizeW; S.Gain = GlowV.z; S.Cover = GlowW; S.Mode = PathW; S.BendY = PathV.x; S.BendZ = PathV.y;
const float4 c = AzrPl_Box(Ro, (Rp - Ro) / L, min(Depth / max(Parameters.SvPosition.w, 1e-3) * L, 1e7), MidW, Keep, GlowV.x, GlowV.y, InterleavedGradientNoise(Parameters.SvPosition.xy, View.StateFrameIndexMod8), S, MapT, MapTSampler, NoiT, NoiTSampler); Cover = c.a; return c.rgb * max(View.OneOverPreExposure, 1e-3);"""
    ins = [("Cam", local(U.MaterialExpressionCameraPositionWS)), ("Pix", local(U.MaterialExpressionWorldPosition)), ("Depth", g.node(U.MaterialExpressionSceneDepth, -1900)), ("Keep", f.keep(g))] + ins
    c = g.custom("電漿", code, ins, F3, include=USH, outputs=[("Cover", F1)])
    # 熱擾動用引擎的折射那一道（後燃器的熱浪本來就在用，不多開畫面緩衝）
    heat = """if (Parameters.TwoSidedSign > 0.0) return 0.0;
const float3 Ro = Cam * SizeV * 0.01 + MidV, Rp = Pix * SizeV * 0.01 + MidV; const float L = length(Rp - Ro); AzrPlasma S; S.On = 1.0; S.Front = StageV.x; S.Burn = StageV.y; S.Gone = StageV.z; S.T = StageW; S.Wide = SizeW; S.Gain = 1.0; S.Cover = 0.0; S.Mode = PathW; S.BendY = 0.0; S.BendZ = 0.0;
if (PathW > 8.5) return 0.0;
return Keep * AzrPl_Heat(Ro, (Rp - Ro) / L, min(Depth / max(Parameters.SvPosition.w, 1e-3) * L, 1e7), S, MapT, MapTSampler, NoiT, NoiTSampler) / max(MidW, 1e-3) * View.ViewSizeAndInvSize.zw;"""
    g.prop(g.custom("熱擾動", heat, ins, U.CustomMaterialOutputType.CMOT_FLOAT2, include=USH), P.MP_REFRACTION)
    g.prop(c, P.MP_EMISSIVE_COLOR); g.prop(c, P.MP_OPACITY, "Cover"); f.finish(m)


if os.environ.get("AZR_PLASMA_STEP") != "mat": volume("plasma_map.png", "AzrPlasmaMap", 160, 64); volume("plasma_noise.png", "AzrPlasmaNoise", 32, 32)
material()
if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
print("[build_plasma] 完成")
