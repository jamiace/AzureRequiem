# -*- coding: utf-8 -*-
"""飛彈和打靶場標靶的網格、貼圖、材質（/Game/AzrWeather/Arms）。先跑 tools/ue/arms/make_arms.py，再：
  UnrealEditor-Cmd <repo>/ue/AzureRequiem.uproject -run=pythonscript -script=<repo>/ue/Scripts/build_arms.py      （環境變數 AZR_ARMS_DIR＝make_arms.py 的輸出）"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw

SRC = os.environ.get("AZR_ARMS_DIR", "D:/Azure_Unreal/ue_import/arms_ue"); DIR = bw.ROOT + "/Arms"; F1, F3, P = U.CustomMaterialOutputType.CMOT_FLOAT1, U.CustomMaterialOutputType.CMOT_FLOAT3, U.MaterialProperty


def begin(name):
    mat = bw.load_or_create(DIR + "/" + name, U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat); bw.setp(mat, "shading_model", U.MaterialShadingModel.MSM_DEFAULT_LIT); bw.setp(mat, "two_sided", True); return mat, bw.Graph(mat, None)


def uv(g, i): t = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(t, "coordinate_index", i); return t


def finish(mat):
    err = list(bw.MEL.recompile_material(mat) or [])
    if err: raise RuntimeError("%s 編譯錯誤：%s" % (mat.get_name(), err))
    bw.EAL.save_loaded_asset(mat)


n = U.AzrF14.save_meshes(SRC + "/arms.bin", DIR + "/SM_Arms_")
if n != 2: raise RuntimeError("網格沒有存齊：%d（%s）" % (n, SRC))
mat, g = begin("M_AzrTarget")      # 顏色、金屬感、粗糙度存在貼圖座標（make_arms.py）；SaveMeshes 把第 8～10 個數換過軸、乘 100
a, b, c = uv(g, 0), uv(g, 1), uv(g, 2)
g.prop(g.custom("顏色", "return float3(B.y, C.x, -B.x) / 100.0;", [("B", b), ("C", c)], F3), P.MP_BASE_COLOR); g.prop(g.custom("金屬感", "return A.x;", [("A", a)], F1), P.MP_METALLIC); g.prop(g.custom("粗糙度", "return A.y;", [("A", a)], F1), P.MP_ROUGHNESS); finish(mat)
bw.TEX_DIR = DIR; T = {}
for k in ("Base", "Orm", "Normal"):
    t = bw.import_texture(SRC, "T_AzrAim9%s.png" % k, "T_AzrAim9" + k); bw.setp(t, "srgb", k == "Base"); bw.setp(t, "never_stream", True); k == "Normal" and bw.setp(t, "compression_settings", U.TextureCompressionSettings.TC_NORMALMAP); bw.EAL.save_loaded_asset(t); T[k] = t
mat, g = begin("M_AzrMissile")
def tex(k, st): e = g.node(U.MaterialExpressionTextureSample, -1900); bw.setp(e, "texture", T[k]); bw.setp(e, "sampler_type", st); return e
S = U.MaterialSamplerType; o = tex("Orm", S.SAMPLERTYPE_LINEAR_COLOR); g.prop(tex("Base", S.SAMPLERTYPE_COLOR), P.MP_BASE_COLOR, "RGB"); g.prop(o, P.MP_ROUGHNESS, "G"); g.prop(o, P.MP_METALLIC, "B")
g.prop(g.custom("glTF 的法線貼圖上下相反", "return N * float3(1.0, -1.0, 1.0);", [("N", (tex("Normal", S.SAMPLERTYPE_NORMAL), "RGB"))], F3), P.MP_NORMAL); finish(mat)
if bw.FAILS: raise RuntimeError("失敗：%s" % bw.FAILS)
print("[build_arms] 完成")
