# -*- coding: utf-8 -*-
"""第三關 Hastur 的電漿殼網格和三個材質（/Game/AzrWeather/Hastur）。機身用無人機那份（build_planes.py 的 uav）。先跑 tools/ue/planes/export-hastur-shell.ts、close_shell.py，再：
  UnrealEditor-Cmd <repo>/ue/AzureRequiem.uproject -run=pythonscript -script=<repo>/ue/Scripts/build_hastur.py      （環境變數 AZR_HASTUR_DIR＝放 hastur_shell.bin、hastur_shell_closed.bin 的資料夾；AZR_HASTUR_STEP=mat 只做材質）"""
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


def shell():
    m, g = new("M_AzrHasturShell", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_ALPHA_COMPOSITE, apply_cloud_fogging=True, two_sided=False)
    # 殼自己疊好幾層，只畫最外面那一層（網頁先畫一次只寫深度的；這裡看自訂深度，由 AzrHasturFx 另一份不上畫面的網格寫）。容差只夠蓋掉數值誤差：放到 20 公分就會透出後面幾層，變成碎三角形
    c = g.custom("電漿殼", "if (Parameters.SvPosition.w > Front.r * 1.000005 + 0.2) { Cover = 0.0; return 0.0; }\nconst float4 c = Keep * AzrHas_Shell(float3(T1.y, T2.x, -T1.x) * 0.01, N, V, K, T); Cover = c.a; return c.rgb * AzrFx_FlameNits(View.OneOverPreExposure);",
        [("Front", scene(g, U.SceneTextureId.PPI_CUSTOM_DEPTH)), ("T1", uv(g, 1)), ("T2", uv(g, 2)), ("N", g.node(U.MaterialExpressionVertexNormalWS, -1900)), ("V", g.node(U.MaterialExpressionCameraVectorWS, -1900)), S(g, "K"), S(g, "T"), ("Keep", f.keep(g))], F3, include=USH, outputs=[("Cover", F1)])
    g.prop(c, P.MP_EMISSIVE_COLOR); g.prop(c, P.MP_OPACITY, "Cover"); f.finish(m)


def glow():
    """機身自己發金光：網頁把塗裝的自發光換成 (1, .82, .5) × 2.4；這裡疊一層一樣大的，只加光"""
    m, g = new("M_AzrHasturGlow", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_ALPHA_COMPOSITE, apply_cloud_fogging=True, two_sided=False)
    g.prop(g.custom("機身的金光", "return Keep * K * float3(1.0, 0.82, 0.5) * AzrFx_FlameNits(View.OneOverPreExposure);", [S(g, "K"), ("Keep", f.keep(g))], F3, include=USH), P.MP_EMISSIVE_COLOR); f.const(g, P.MP_OPACITY, 0.0); f.finish(m)


def grade():
    m, g = new("M_AzrHasturGrade", material_domain=U.MaterialDomain.MD_POST_PROCESS, blendable_location=bw.enum("BlendableLocation", "BL_SCENE_COLOR_AFTER_TONEMAPPING", "BL_AFTER_TONEMAPPING"))
    g.prop(g.custom("視覺干擾：整個畫面偏黃", "return AzrHas_Grade(C.rgb, K);", [("C", scene(g, U.SceneTextureId.PPI_POST_PROCESS_INPUT0)), S(g, "K")], F3, include=USH), P.MP_EMISSIVE_COLOR); f.finish(m)


if __name__ == "__main__":
    if os.environ.get("AZR_HASTUR_STEP") != "mat":
        for bin_, to in (("hastur_shell_closed.bin", "SM_HasturSkin_"), ("hastur_shell.bin", "SM_HasturShell_"), ("hastur_hull.bin", "SM_HasturHull_")):      # 換了模型就有 hastur_hull.bin（機身發光用），沒有 hastur_shell.bin；現在相反。 補平的（遊戲用）、網頁版原樣的（azr.HasturShellWeb 1 比對用）
            if bin_ != "hastur_shell_closed.bin" and not os.path.isfile(SRC + "/" + bin_): print("[build_hastur] 沒有 %s，跳過" % bin_); continue
            n = U.AzrF14.save_meshes(SRC + "/" + bin_, DIR + "/" + to); print("[build_hastur] %s 網格 %d 個" % (bin_, n))
            if n != 1: raise RuntimeError("電漿殼沒有存成：%s %d" % (bin_, n))
    shell(); glow(); grade()
    if bw.FAILS: raise RuntimeError("失敗 %d 項：%s" % (len(bw.FAILS), bw.FAILS))
    print("[build_hastur] 完成")
