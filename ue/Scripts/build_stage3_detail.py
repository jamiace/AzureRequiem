# -*- coding: utf-8 -*-
"""第三關細部：匯入會議中心、情人橋、路燈、碎片，建材質，存成 /Game/AzrWeather/Stage3/Detail/DA_AzrStage3Detail。先跑 tools/ue/stage3/detail.ts、build_stage3.py（要它的 MPC_AzrStage3）。
  環境變數：AZR_S3_DETAIL＝detail.ts 的輸出資料夾；AZR_S3_MESH＝build_stage3.py 用的網格資料夾（借它的函式）；AZR_S3_FALLBACK＝備用網格留幾成（雲端拍圖用 1）"""
import json, os, shutil, sys
import unreal as U
os.environ["AZR_S3_STEP"] = ""      # 只借 build_stage3 的函式，不跑它的步驟
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_stage3 as s3
import azr_cloud_fx
from build_stage3 import bw, MP, EAL, MEL, F1, F2, F3, F4, uv, lights, finish, pick, import_tex

SRC, ROOT = os.environ["AZR_S3_DETAIL"], s3.ROOT + "/Detail"
s3.MAT = ROOT + "/Materials"
INC = "/Project/AzrWeather/AzrStage3Detail.ush"
d = json.load(open(SRC + "/detail.json", encoding="utf-8"))
mpc = EAL.load_asset(s3.ROOT + "/MPC_AzrStage3")
if mpc is None:      # 還沒跑過 build_stage3.py 的材質那一步：照它的寫法先建一份同名、同參數的
    mpc = bw.load_or_create(s3.ROOT + "/MPC_AzrStage3", U.MaterialParameterCollection, U.MaterialParameterCollectionFactoryNew()); p = U.CollectionVectorParameter()
    p.set_editor_property("parameter_name", "S3Lights"); p.set_editor_property("default_value", U.LinearColor(1, 1, 0, 1)); bw.setp(mpc, "vector_parameters", [p]); EAL.save_loaded_asset(mpc)


def vc(g):
    e = g.node(U.MaterialExpressionVertexColor, -1900)
    return [("VC", (e, "")), ("VA", (e, "A"))]


def wp(g): return g.node(U.MaterialExpressionWorldPosition, -1800)


def vec(g, name, v):
    e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", name); bw.setp(e, "default_value", U.LinearColor(*v)); return e


def tex2d(g, name, t):
    e = g.node(U.MaterialExpressionTextureSampleParameter2D, -1500); bw.setp(e, "parameter_name", name); bw.setp(e, "texture", t); bw.setp(e, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_COLOR)
    g.connect(uv(g, 0), "", e, ["UVs", "Coordinates", "UV"]); return e


# ---- 貼圖：全部 512 以下、BC1、有 mip、會重複
T = {}
for m in d["conference"]["mats"].values():
    for n in m.values():
        x = import_tex("%s/%s.png" % (SRC, n), ROOT + "/Tex", n)
        for p, v in (("srgb", True), ("compression_settings", U.TextureCompressionSettings.TC_DEFAULT), ("compression_no_alpha", True), ("mip_gen_settings", U.TextureMipGenSettings.TMGS_SIMPLE_AVERAGE), ("lod_group", U.TextureGroup.TEXTUREGROUP_WORLD)): bw.setp(x, p, v)
        EAL.save_loaded_asset(x); T[n] = x
white, black = EAL.load_asset("/Engine/EngineResources/WhiteSquareTexture"), EAL.load_asset("/Engine/EngineResources/Black")


def conf(g):
    L, a, e = lights(g, mpc), tex2d(g, "Map", white), tex2d(g, "Emi", black)
    c = g.custom("會議中心", "float3 Gl; float3 C = AzrS3D_Conf(Tex, Em, B, D, AzrS3_Lin(VC.rgb), VA, W, Dmg, S3L.z, Gl); Glow = Gl; return C;",
                 [("Tex", (a, "RGB")), ("Em", (e, "RGB")), ("B", uv(g, 1)), ("D", uv(g, 2)), ("W", wp(g)), ("Dmg", (vec(g, "Dmg", (0, 1, 1, d["conference"]["y"])), "RGBA")), ("S3L", (L, ""))] + vc(g), F3, include=[s3.S3, INC], outputs=[("Glow", F3)])
    gl = [("G", g.custom("玻璃", "return B.x;", [("B", uv(g, 1))], F1))]
    finish(g, c, g.custom("粗糙：玻璃", "return lerp(0.8, 0.12, G);", gl, F1), g.custom("高光：玻璃", "return lerp(0.2, 1.0, G);", gl, F1), pick(g, c, "Glow", F3))


def lovers(g):
    L, o = lights(g, mpc), vec(g, "Dmg", (0, 1, 1, 0))
    c = g.custom("情人橋", "float3 C = AzrS3D_Scorch(AzrS3_Lin(VC.rgb), Dmg.x, AzrS3D_Web(W)); Glow = AzrS3D_Lovers(C, W, 1.0 - Dmg.z, S3L.z); return C;", [vc(g)[0], ("W", wp(g)), ("Dmg", (o, "RGBA")), ("S3L", (L, ""))], F3, include=[s3.S3, INC], outputs=[("Glow", F3)])
    finish(g, c, 0.7, 0.25, pick(g, c, "Glow", F3))


def pole(g):      # 頂點色 a＝燈罩底下發光的那一面；桿子被自己的燈照到一點（0.3【提案】），不然夜裡全黑，燈頭看起來飄在路外
    L = lights(g, mpc)
    c = g.custom("燈桿", "float3 C = AzrS3_Lin(VC.rgb); Glow = float3(1.0, 0.86, 0.66) * 3.0 * step(0.5, VA) * S3L.z + AzrS3_LampLit(C, 0.3, S3L.z); return C;", vc(g) + [("S3L", (L, ""))], F3, include=[s3.S3, INC], outputs=[("Glow", F3)])
    finish(g, c, 0.6, 0.3, pick(g, c, "Glow", F3))


def glow(g):
    L = lights(g, mpc)
    e = g.custom("燈頭光點", "return AzrS3_LampDot(length(W - DFHackToFloat(ResolvedView.WorldCameraOrigin)) * 0.01) * S3L.z * ResolvedView.OneOverPreExposure;", [("S3L", (L, "")), ("W", wp(g))], F3, include=[s3.S3])
    g.prop(e, MP.MP_EMISSIVE_COLOR)


def halo(g):      # 燈頭的光暈：一顆加亮的球，正中間最亮、到輪廓剛好是 0；從哪個方向看都是圓的，不用每格轉向鏡頭。雲擋住的地方跟著淡
    L = lights(g, mpc); n = g.node(U.MaterialExpressionPixelNormalWS, -1900); v = g.node(U.MaterialExpressionCameraVectorWS, -1900)
    e = g.custom("光暈", "float m = saturate(dot(normalize(N), V)), a = 1.0 - m * m; float r = sqrt(a); float k = (1.0 - r) * (1.0 - r); return float3(1.0, 0.72, 0.42) * (k * k * 1.6 + k * 0.16) * S3L.z * Keep * ResolvedView.OneOverPreExposure;", [("N", (n, "")), ("V", (v, "")), ("S3L", (L, "")), ("Keep", azr_cloud_fx.keep(g))], F3)
    g.prop(e, MP.MP_EMISSIVE_COLOR)


def chunk(g):      # 碎片：每一塊的顏色在自訂資料 0～2
    k = []
    for i in range(3):
        e = g.node(U.MaterialExpressionPerInstanceCustomData, -1900); bw.setp(e, "data_index", i); bw.setp(e, "const_default_value", 0.5); k.append(("K%d" % i, e))
    finish(g, g.custom("碎片", "return float3(K0, K1, K2);", k, F3), 0.95, 0.2)


def lit(name, fn, **kw): return s3.material(name, fn, **kw)


M = {"Conf": lit("M_S3Conf", conf, two_sided=True), "Lovers": lit("M_S3Lovers", lovers), "Pole": lit("M_S3LampPole", pole, used_with_instanced_static_meshes=True),
     "Glow": lit("M_S3LampGlow", glow, used_with_nanite=False, used_with_instanced_static_meshes=True, two_sided=True, shading_model=U.MaterialShadingModel.MSM_UNLIT), "Halo": lit("M_S3LampHalo", halo, used_with_nanite=False, used_with_instanced_static_meshes=True, shading_model=U.MaterialShadingModel.MSM_UNLIT, blend_mode=U.BlendMode.BLEND_ADDITIVE), "Chunk": lit("M_S3Chunk", chunk, used_with_nanite=False, used_with_instanced_static_meshes=True)}
MI = {}
for k, t in d["conference"]["mats"].items():
    mi = bw.load_or_create(s3.MAT + "/MI_S3Conf_" + k, U.MaterialInstanceConstant, U.MaterialInstanceConstantFactoryNew()); MEL.set_material_instance_parent(mi, M["Conf"])
    for p, n in (("Map", "map"), ("Emi", "emi")):
        if n in t and not MEL.set_material_instance_texture_parameter_value(mi, p, T[t[n]]): bw.fail("貼圖沒有設進材質：" + k)
    MEL.update_material_instance(mi); EAL.save_loaded_asset(mi); MI[k] = mi

# ---- 網格、資料表
f = U.DataAssetFactory(); f.set_editor_property("data_asset_class", U.AzrStage3DetailData)
A = bw.load_or_create(ROOT + "/DA_AzrStage3Detail", U.AzrStage3DetailData, f)
ue = lambda x, y, z: U.Vector(-z * 100.0, x * 100.0, y * 100.0)


def mesh(name, mat, nanite=True):
    m = U.AzrStage3Data.import_mesh("%s/%s.s3m" % (SRC, name), "%s/Mesh/SM_%s" % (ROOT, name), mat, s3.FALL if nanite else 1.0)
    if m is None: bw.fail("匯入網格失敗：" + name); return None
    if not nanite:
        n = m.get_editor_property("nanite_settings"); n.set_editor_property("enabled", False); m.set_editor_property("nanite_settings", n); EAL.save_loaded_asset(m, False)
    return m


conf_m, lov = [], None
for i in d["items"]:
    if i["name"] == "Lovers": lov = mesh("Lovers", M["Lovers"])
    elif i["name"].startswith("Conf_"): conf_m.append(mesh(i["name"], MI[i["mat"]]))
c, l = d["conference"], d["lovers"]
for k, v in (("conference", conf_m), ("lovers", lov), ("pole", mesh("Lamp_Pole", M["Pole"])), ("glow", mesh("Lamp_Glow", M["Glow"], False)), ("chunk", mesh("Chunk", M["Chunk"], False)), ("halo", mesh("Lamp_Halo", M["Halo"], False)), ("conference_cm", ue(c["x"], c["y"], c["z"])),
             ("fires", [U.Vector4(-q["p"][2], q["p"][0], q["p"][1], q["at"]) for q in c["fires"]]), ("fire_size", [q["size"] for q in c["fires"]]),
             ("lovers_cm", ue(l["x"], l["y"], l["z"])), ("lovers_boxes", [U.Vector4(-b[1], b[0], b[2], b[3]) for b in l["boxes"]]), ("lovers_bottom", [b[4] for b in l["boxes"]]), ("lovers_axis", U.Vector(-l["ax"][2], l["ax"][0], 0.0)), ("params", mpc)):
    A.set_editor_property(k, v)
EAL.save_loaded_asset(A, False)
dst = U.Paths.convert_relative_path_to_full(U.Paths.project_content_dir()) + "AzrWeather/Stage3Data"; os.makedirs(dst, exist_ok=True); [shutil.copy(SRC + "/" + f, dst) for f in ("stage3_lamps.bin", "stage3_street_lamps.bin")]
F = getattr(bw, "FAILS", [])
bw.log("第三關細部完成，失敗 %d 項：%s" % (len(F), F))
