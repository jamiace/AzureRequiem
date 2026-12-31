# -*- coding: utf-8 -*-
"""第三關 Hastur 的亮件網格和三個材質（/Game/AzrWeather/Hastur）。先跑 tools/ue/planes/hastur_boss.py，機身用 build_planes.py（AZR_PLANES_ONLY=hastur、AZR_PLANES_DIR＝同一個輸出資料夾），再：
  UnrealEditor-Cmd <repo>/ue/AzureRequiem.uproject -run=pythonscript -script=<repo>/ue/Scripts/build_hastur.py      （環境變數 AZR_HASTUR_DIR＝hastur_boss.py 的輸出；AZR_HASTUR_STEP=mat 只做材質）
以前的黃色電漿殼（SM_HasturShell_00、SM_HasturSkin_00、M_AzrHasturShell、M_AzrHasturGlow）不用了，這支會刪掉"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_f14 as f, build_weather_content as bw

SRC = os.environ.get("AZR_HASTUR_DIR", "D:/Azure_Unreal/ue_import/hastur_ue"); DIR = bw.ROOT + "/Hastur"; USH = "/Project/AzrWeather/AzrHastur.ush"; F1, F3, P = f.F1, f.F3, f.P


def new(name, **kw):
    m = bw.load_or_create(DIR + "/" + name, U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(m)
    for k, v in kw.items(): bw.setp(m, k, v)
    return m, bw.Graph(m, bw.EAL.load_asset(bw.MPC_PATH))


def uv(g, i): t = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(t, "coordinate_index", i); return t
def scene(g, i): e = g.node(U.MaterialExpressionSceneTexture, -1900); bw.setp(e, "scene_texture_id", i); return (e, "Color")
def S(g, n, v=0.0): return (n, f.scalar(g, n, v))


def lamp():
    """刀翼的溝和後緣、背鰭、核心：模型上會亮的零件。平常紅、電漿開著變藍白"""
    m, g = new("M_AzrHasturLamp", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_OPAQUE, two_sided=False)
    g.prop(g.custom("亮件", "const float f = saturate(dot(N, V)); return lerp(float3(2.6, 0.16, 0.07), float3(0.7, 1.7, 3.2), K) * (0.75 + 0.55 * f * f) * lerp(0.86 + 0.14 * sin(T * 2.6), 1.25, K) * 1.6 * max(View.OneOverPreExposure, 1e-3);",
        [("N", g.node(U.MaterialExpressionVertexNormalWS, -1900)), ("V", g.node(U.MaterialExpressionCameraVectorWS, -1900)), S(g, "K"), S(g, "T")], F3), P.MP_EMISSIVE_COLOR); f.finish(m)


def field():
    """外面的光：一個方塊，鏡頭可能在裡面，所以畫背面、不比深度，被機身和地形擋住由著色器自己看深度（做法同第一關的 M_AzrPlasma）"""
    m, g = new("M_AzrHasturField", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_ALPHA_COMPOSITE, apply_cloud_fogging=True, two_sided=True, disable_depth_test=True)
    def local(cls):      # 世界位置 → 方塊自己的座標（−50～50）
        w, t = g.node(cls, -2100), g.node(U.MaterialExpressionTransformPosition, -1900); bw.setp(t, "transform_source_type", U.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_WORLD); bw.setp(t, "transform_type", U.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_LOCAL); g.connect(w, "", t, ["", "Input"]); return t
    ins = [("Cam", local(U.MaterialExpressionCameraPositionWS)), ("Pix", local(U.MaterialExpressionWorldPosition)), ("Depth", g.node(U.MaterialExpressionSceneDepth, -1900)), ("Keep", f.keep(g))]
    for n, d in (("Mid", (0, 0, 0, 100)), ("Size", (40, 20, 20, 0)), ("State", (0, 0, 0, 0))): e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", n); bw.setp(e, "default_value", U.LinearColor(*d)); ins += [(n + "V", e), (n + "W", (e, "A"))]
    c = g.custom("Hastur 的光", """Cover = 0.0; if (Parameters.TwoSidedSign > 0.0) return 0.0;
const float3 Ro = Cam * SizeV * 0.01 + MidV, Rp = Pix * SizeV * 0.01 + MidV; const float L = length(Rp - Ro), Px = MidW * 2.0 * View.ViewSizeAndInvSize.w / View.ViewToClip._m11;
const float4 c = AzrHas_Field(Ro, (Rp - Ro) / L, min(Depth / max(Parameters.SvPosition.w, 1e-3) * L, 1e7), Px, Keep, StateV.x, StateV.y, StateV.z, StateW, 10.0); Cover = c.a; return c.rgb * max(View.OneOverPreExposure, 1e-3);""", ins, F3, include=USH, outputs=[("Cover", F1)])
    g.prop(c, P.MP_EMISSIVE_COLOR); g.prop(c, P.MP_OPACITY, "Cover"); f.finish(m)


def grade():
    m, g = new("M_AzrHasturGrade", material_domain=U.MaterialDomain.MD_POST_PROCESS, blendable_location=bw.enum("BlendableLocation", "BL_SCENE_COLOR_AFTER_TONEMAPPING", "BL_AFTER_TONEMAPPING"))
    g.prop(g.custom("視覺干擾：整個畫面偏黃", "return AzrHas_Grade(C.rgb, K);", [("C", scene(g, U.SceneTextureId.PPI_POST_PROCESS_INPUT0)), S(g, "K")], F3, include=USH), P.MP_EMISSIVE_COLOR); f.finish(m)


if __name__ == "__main__":
    if os.environ.get("AZR_HASTUR_STEP") != "mat":
        n = U.AzrF14.save_meshes(SRC + "/hastur_lamp.bin", DIR + "/SM_HasturLamp_"); print("[build_hastur] 亮件網格 %d 個" % n)
        if n != 1: raise RuntimeError("亮件沒有存成：%d" % n)
    lamp(); field(); grade()
    for old in ("SM_HasturShell_00", "SM_HasturSkin_00", "SM_HasturHull_00", "M_AzrHasturShell", "M_AzrHasturGlow"):
        if bw.EAL.does_asset_exist(DIR + "/" + old): print("[build_hastur] 刪掉舊的 %s：%s" % (old, bw.EAL.delete_asset(DIR + "/" + old)))
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    print("[build_hastur] 完成")
