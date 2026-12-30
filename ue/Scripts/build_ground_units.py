# -*- coding: utf-8 -*-
"""防空砲、飛彈車、艦艇的網格、貼圖、材質和航跡材質（/Game/AzrWeather/GroundUnits）。先跑 tools/ue/ground_units/make_ground_units.py，再：
  UnrealEditor-Cmd <repo>/ue/AzureRequiem.uproject -run=pythonscript -script=<repo>/ue/Scripts/build_ground_units.py      （環境變數 AZR_GROUND_UNITS_DIR＝make_ground_units.py 的輸出；AZR_GROUND_UNITS_STEP=mat 只重建材質）"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
import azr_cloud_fx

SRC = os.environ.get("AZR_GROUND_UNITS_DIR", "D:/Azure_Unreal/ue_import/ground_units"); DIR = bw.ROOT + "/GroundUnits"; C = U.CustomMaterialOutputType; F1, F3, P = C.CMOT_FLOAT1, C.CMOT_FLOAT3, U.MaterialProperty; S = U.MaterialSamplerType
SETS = [("AaGun", ("Base", "Orm", "Normal")), ("Sam", ("Base", "Orm", "Normal")), ("Ship", ("Base", "Orm", "Normal", "Glow"))]


def begin(name, **kw):
    mat = bw.load_or_create(DIR + "/" + name, U.Material, U.MaterialFactoryNew()); bw.MEL.delete_all_material_expressions(mat); bw.setp(mat, "two_sided", True)
    for k, v in kw.items(): bw.setp(mat, k, v)
    return mat, bw.Graph(mat, bw.EAL.load_asset(bw.MPC_PATH))


def scalar(g, name, v): e = g.node(U.MaterialExpressionScalarParameter, -1900); bw.setp(e, "parameter_name", name); bw.setp(e, "default_value", v); return (name, e)


def tex(g, k, path, st): e = g.node(U.MaterialExpressionTextureSampleParameter2D, -1900); bw.setp(e, "parameter_name", k); bw.setp(e, "texture", bw.EAL.load_asset(path)); bw.setp(e, "sampler_type", st); return e


def finish(mat):
    err = list(bw.MEL.recompile_material(mat) or [])
    if err: raise RuntimeError("%s 編譯錯誤：%s" % (mat.get_name(), err))
    bw.EAL.save_loaded_asset(mat)


if os.environ.get("AZR_GROUND_UNITS_STEP") != "mat":
    n = U.AzrF14.save_meshes(SRC + "/ground.bin", DIR + "/SM_AzrGround_")
    if n != 3: raise RuntimeError("網格沒有存齊：%d（%s）" % (n, SRC))
    bw.TEX_DIR = DIR
    for nm, ks in SETS:
        for k in ks:
            a = "T_Azr%s%s" % (nm, k); t = bw.import_texture(SRC, a + ".png", a); bw.setp(t, "srgb", k in ("Base", "Glow")); bw.setp(t, "never_stream", True)
            if k == "Normal": bw.setp(t, "compression_settings", U.TextureCompressionSettings.TC_NORMALMAP)
            bw.EAL.save_loaded_asset(t)

# 船身、砲身、車身。係數照網頁版 GltfModels.ts prepare()：金屬感 .35 × 貼圖、粗糙度 × 貼圖；燒黑照 gltfInstance(tint)：顏色 ×（.06, .055, .05）、金屬感 × .4、反光 × .3
mat, g = begin("M_AzrGroundUnit", shading_model=U.MaterialShadingModel.MSM_DEFAULT_LIT)
burn = scalar(g, "Burn", 0.0); base, orm = tex(g, "Base", DIR + "/T_AzrShipBase", S.SAMPLERTYPE_COLOR), tex(g, "Orm", DIR + "/T_AzrShipOrm", S.SAMPLERTYPE_LINEAR_COLOR)
g.prop(g.custom("顏色", "return T * lerp(1.0, float3(0.06, 0.055, 0.05), Burn);", [("T", (base, "RGB")), burn], F3), P.MP_BASE_COLOR)
g.prop(g.custom("金屬感", "return T * 0.35 * lerp(1.0, 0.4, Burn);", [("T", (orm, "B")), burn], F1), P.MP_METALLIC)
g.prop(g.custom("粗糙度", "return T * Rough;", [("T", (orm, "G")), scalar(g, "Rough", 1.0)], F1), P.MP_ROUGHNESS)
g.prop(g.custom("反光", "return 0.5 * lerp(1.0, 0.3, Burn);", [burn], F1), P.MP_SPECULAR)
g.prop(g.custom("glTF 的法線貼圖上下相反", "return normalize(N * float3(Bump, -Bump, 1.0));", [("N", (tex(g, "Normal", DIR + "/T_AzrShipNormal", S.SAMPLERTYPE_NORMAL), "RGB")), scalar(g, "Bump", 1.0)], F3), P.MP_NORMAL)
g.prop(g.custom("船橋的燈（網頁的 1＝畫面剛好白）", "return T * GlowK * View.OneOverPreExposure;", [("T", (tex(g, "Glow", DIR + "/T_AzrShipGlow", S.SAMPLERTYPE_COLOR), "RGB")), scalar(g, "GlowK", 0.0)], F3), P.MP_EMISSIVE_COLOR); finish(mat)

# 航跡
H = "/Project/AzrWeather/AzrWake.ush"
mat, g = begin("M_AzrWake", shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_TRANSLUCENT, apply_cloud_fogging=True, disable_depth_test=True)
uv, wp, cam = g.node(U.MaterialExpressionTextureCoordinate, -1900), g.node(U.MaterialExpressionWorldPosition, -1900), g.node(U.MaterialExpressionCameraPositionWS, -1900)
uv1 = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(uv1, "coordinate_index", 1); seen = g.custom("真正看到的那一點", "return AzrWake_Seen(W, Cam, SceneZ, PixelZ);", [("W", wp), ("Cam", cam), ("SceneZ", g.node(U.MaterialExpressionSceneDepth, -1900)), ("PixelZ", g.node(U.MaterialExpressionPixelDepth, -1900))], F3, include=H)
hull = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(hull, "parameter_name", "Hull"); bw.setp(hull, "default_value", U.LinearColor(0, 0, 1, 0))
env = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(env, "parameter_name", "Env"); bw.setp(env, "texture", U.load_asset("/Engine/EngineResources/DefaultTextureCube")); bw.setp(env, "sampler_type", S.SAMPLERTYPE_LINEAR_COLOR)
def sh(n): e = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(e, "parameter_name", "AzrSh" + n); bw.setp(e, "texture", U.load_asset("/Engine/EngineResources/WhiteSquareTexture")); bw.setp(e, "sampler_type", S.SAMPLERTYPE_LINEAR_COLOR); return ("Sh" + n, e)
def vec(n): e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", "AzrSh" + n); bw.setp(e, "default_value", U.LinearColor(0, 0, 0, 0)); return ("Sh" + n, (e, "RGBA"))
g.prop(g.custom("白沫照到的光", "return AzrWake_Color(S, float2(CloudWindOffsetYM, CloudWindOffsetXM), ShadowK, Env, EnvSampler, ShA, ShB, ShC, ShW, ShASampler);",
                [("S", seen), ("CloudWindOffsetYM", g.param("CloudWindOffsetYM")), ("CloudWindOffsetXM", g.param("CloudWindOffsetXM")), scalar(g, "ShadowK", 1.0), ("Env", env), sh("A"), sh("B"), vec("C"), vec("W")], F3, include=H), P.MP_EMISSIVE_COLOR)
g.prop(g.custom("濃淡", "return Keep * Fade * AzrWake_Alpha(AS, G, W, S, Cam, Hull);", [("AS", uv), ("G", uv1), ("W", wp), ("S", seen), ("Cam", cam), ("Hull", (hull, "RGBA")), scalar(g, "Fade", 1.0), ("Keep", azr_cloud_fx.keep(g))], F1, include=H), P.MP_OPACITY); finish(mat)
if bw.FAILS: raise RuntimeError("失敗：%s" % bw.FAILS)
print("[build_ground_units] 完成")
