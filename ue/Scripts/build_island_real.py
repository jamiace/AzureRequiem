# -*- coding: utf-8 -*-
"""島的寫實地表與樹（第九輪，CloudLook 1 用）：M_AzrIslandReal、M_AzrGrove、SM_AzrGrove_A～E（Nanite）。先跑過 build_weather_content.py、build_real_cloud.py。
  樹的網格自己算：python tools/ue/make_grove_meshes.py D:/Azure_Unreal/ue_data/grove（沒有用任何外部素材）"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw

SRC = os.environ.get("AZR_GROVE_DIR", "D:/Azure_Unreal/ue_data/grove")
CANOPY = os.environ.get("AZR_CANOPY_DIR", "D:/Azure_Unreal/ue_data/canopy")      # tools/ue/canopy_bake.py 的輸出
CAN = "/Project/AzrWeather/AzrCanopy.ush"
USH, HAZE = "/Project/AzrWeather/AzrIslandReal.ush", "/Project/AzrWeather/AzrHaze.ush"
ISH = "/Project/AzrWeather/AzrIsleShadow.ush"      # 島自己的山影圖
F1, F3, F4 = U.CustomMaterialOutputType.CMOT_FLOAT1, U.CustomMaterialOutputType.CMOT_FLOAT3, U.CustomMaterialOutputType.CMOT_FLOAT4
MP = U.MaterialProperty
ONLY = os.environ.get("AZR_ISLE_ONLY", "")      # materials＝只重建材質和樹的圖片，不重匯多邊形的樹；tree＝只重建貼圖樹那一份；stage3＝只建第三關的樹
TESTS = os.environ.get("AZR_ISLE_TESTS", "0") == "1"


def material(name, mpc, build, **props):
    mat = bw.load_or_create(bw.ROOT + "/Materials/" + name, U.Material, U.MaterialFactoryNew())
    bw.MEL.delete_all_material_expressions(mat)
    for k, v in props.items():
        bw.setp(mat, k, v)
    build(bw.Graph(mat, mpc))
    for err in (bw.MEL.recompile_material(mat) or []):
        bw.fail("材質編譯錯誤 %s：%s" % (name, err))
    mat.set_editor_property("max_world_position_offset_displacement", 0.0)      # 以前往下彎時開到 4,200 m，會讓 Nanite 剔不掉東西；世界改平以後沒有位移
    bw.EAL.save_loaded_asset(mat)
    for k in range(7):      # 以前照距離換的位移上限實例，不用了
        p = "%s/Materials/%s_W%d" % (bw.ROOT, name, k)
        if bw.EAL.does_asset_exist(p) and not bw.EAL.delete_asset(p):
            bw.fail("刪不掉舊的 " + p)
    return mat


def night(g, base, n):
    """網頁黃昏到夜裡的半球環境光（白天是 0），和 M_AzrIslandTerrain 相同"""
    return g.custom("夜間環境光", "float K = 1.0 - exp(-length(W - Cam) * 0.01 * NA.w); float Tw = smoothstep(-0.26, -0.12, SunD.z); float3 Bn = lerp(Base, dot(Base, float3(0.2126, 0.7152, 0.0722)), 0.55 * Tw) * lerp(1.0, 0.42, Tw); return lerp(AzrHaze_WebGroundAmbient(Bn, N, Sky, Ground), NA.rgb * lerp(float3(3.4, 3.4, 3.4), float3(1.75, 0.80, 0.85), Tw), K);",
                    [("W", g.node(U.MaterialExpressionWorldPosition, -1800)), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800)), ("NA", g.param("CloudNightAmbient")), ("SunD", g.param("SunDirection")), ("Base", base), ("N", n), ("Sky", g.param("GroundWebAmbientSky")), ("Ground", g.param("GroundWebAmbientGround"))], F3, include=HAZE)


def back(g, wp, cam):
    """逆光剪影的程度 0～1（白天、背著太陽＝0）；數值都在 AzrIslandReal.ush 的 AZR_BACK_*"""
    return g.custom("逆光程度", "return AzrIsland_Back(W, Cam, SunD);", [("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F1, include=USH)


def back_base(g, base, n, wp, cam, k):
    return g.custom("逆光：底色", "return AzrIsland_BackBase(B, normalize(N), W, Cam, SunD, K);", [("B", base), ("N", n), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection")), ("K", k)], F3, include=USH)


def back_glow(g, e, wp, cam, k):
    return g.custom("逆光：遠處融進天色", "return E + AzrIsland_BackSky(W, Cam, K);", [("E", e), ("W", wp), ("Cam", cam), ("K", k)], F3, include=USH)


def sky_left(g, n):
    """島自己擋掉幾成天光：azr.IsleAmbient 0＝1（原樣）。接環境遮蔽（引擎的天光會乘），也給白天補光用"""
    if not AMB:
        x = bw.import_texture(os.environ.get("AZR_ISLE_AMB_DIR", "D:/Azure_Unreal/ue_import/island_ambient"), "T_AzrIsleAmb.png", "T_AzrIsleAmb")
        if x is not None: bw.set_texture_settings(x, gray=False, mips=True); bw.EAL.save_loaded_asset(x)
        AMB.append(x)      # 三個材質共用同一張；沒有圖就照舊（import_texture 已經報失敗）
    x = AMB[0]
    g.isle_amb = g.texobj(x) if x is not None else None
    return g.custom("天光剩幾成", "return AzrIsland_SkyLeft(Amb, AmbSampler, W, N, K);", [("Amb", g.isle_amb), ("W", g.node(U.MaterialExpressionWorldPosition, -1800)), ("N", n), ("K", g.param("IsleAmbient"))], F1, include=USH) if x is not None else None


AMB = []      # 圖匯入過了


def isle_inputs(g):
    """山影圖（AzrIslandShadowMap.cpp 每格寫進來；AzrIsBox 第四個數 0＝沒開，不查圖）。參數名稱和 build_ground_content.py 的 isle_inputs 一樣"""
    white, out = bw.EAL.load_asset("/Engine/EngineResources/WhiteSquareTexture"), []
    for k in ("IsA", "IsB"):
        e = g.node(U.MaterialExpressionTextureObjectParameter, -1900); bw.setp(e, "parameter_name", "Azr" + k); bw.setp(e, "texture", white); bw.setp(e, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_COLOR); out.append((k, e))
    for k in ("IsBox", "IsAxA", "IsAxB"):
        e = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(e, "parameter_name", "Azr" + k); bw.setp(e, "default_value", U.LinearColor(0.0, 0.0, 1.0, 0.0)); out.append((k, (e, "RGBA")))
    e = g.node(U.MaterialExpressionScalarParameter, -1900); bw.setp(e, "parameter_name", "AzrIsMix"); bw.setp(e, "default_value", 1.0)
    k = g.node(U.MaterialExpressionScalarParameter, -1900); bw.setp(k, "parameter_name", "AzrIsCastK"); bw.setp(k, "default_value", 0.0)      # azr.IsleFillCast
    return out + [("IsMix", e), ("CastK", k)]


SHUT = "float Shut = 0.0; [branch] if (IsBox.w > 0.0 && SunD.z > 0.0) Shut = 1.0 - AzrIsle_Lit(W, IsA, IsB, IsBox, IsAxA, IsAxB, IsMix); "      # 樹：這一點被別的山擋住太陽幾成


def day_fill(g, e, base, n, n0, left=None):
    """白天背光坡的天光補光；SkyIslandFill＝0 時原樣；補多少跟著太陽、月亮的高度走（C++ ShadowFill）；朝著太陽但被別的山擋住的坡，看山影圖才知道在影子裡【提案】"""
    more = [("Left", left), ("Amb", g.isle_amb), ("AmbK", g.param("IsleAmbient"))] if left is not None else []
    code = ("float Cast = 0.0; [branch] if (K > 0.0 && CastK * IsBox.w > 0.0 && max(dot(N0, SunD.xyz), dot(N0, MoonD.xyz)) > 0.0) Cast = CastK * (1.0 - AzrIsle_Lit(W, IsA, IsB, IsBox, IsAxA, IsAxB, IsMix));\n"
            "return E + AzrIsland_DayFill(B, N, N0, SunD, MoonD.xyz, K, Cast)%s;" % (" * AzrIsland_FillLeft(Amb, AmbSampler, W, N, Left, AmbK)" if left is not None else ""))
    return g.custom("白天：背光坡補光", code, [("E", e), ("B", base), ("N", n), ("N0", n0), ("W", g.node(U.MaterialExpressionWorldPosition, -1800)), ("SunD", g.param("SunDirection")), ("MoonD", g.param("MoonDirection")), ("K", g.param("SkyIslandFill"))] + more + isle_inputs(g), F3, include=[USH, ISH])


def backlit(g, base, n):
    """低太陽逆光：背光面和岸邊淺色的沙石壓暗，不要像積雪（r24）；SkyIslandBacklit＝0 時原樣【提案】"""
    return g.custom("逆光的島", "float K = Bk * smoothstep(0.30, 0.06, SunD.z), Face = saturate(dot(normalize(N), normalize(SunD.xyz)) * 1.5 + 0.1), Y = dot(Base, float3(0.2126, 0.7152, 0.0722)); "
                    "return Base * lerp(1.0, lerp(0.30, 1.0, Face) * lerp(min(1.0, 0.11 / max(Y, 1e-3)), 1.0, 0.5 * Face), K);",
                    [("Base", base), ("N", n), ("Bk", g.param("SkyIslandBacklit")), ("SunD", g.param("SunDirection"))], F3, include=None)


ISLE_INNER = 0.06      # 地表的背面（從拼縫的裂縫看進去的地底）留幾成亮；1＝不壓暗【提案】


def inner(g, x, t):
    """從裂縫看進去的是地底：壓暗，太陽照得到也不會變成亮線"""
    return x if ISLE_INNER >= 1.0 else g.custom("背面壓暗", "return X * (F > 0.0 ? 1.0 : %.3f);" % ISLE_INNER, [("X", x), ("F", g.node(U.MaterialExpressionTwoSidedSign, -1800))], t, include=None)


def near(g, base, nrm, rock, wp, vn):
    """2 km 內疊草叢、碎石、岩面細紋；圖由 tools/ue/make_island_detail.py 產生，沒有圖就照舊"""
    d = os.environ.get("AZR_ISLE_NEAR_DIR", "D:/Azure_Unreal/ue_import/island_near"); t = []
    for k in ("Grass", "Rock"):
        x = bw.import_texture(d, "T_AzrIsleNear%s.png" % k, "T_AzrIsleNear%s" % k)
        if x is None:
            return base, nrm
        bw.set_texture_settings(x, gray=False, mips=True)
        bw.EAL.save_loaded_asset(x)
        t.append(g.texobj(x))
    dd = g.custom("近景細節", "return AzrIsland_Near(Grs, GrsSampler, Rck, RckSampler, W, N0, Cam, Rock);", [("Grs", t[0]), ("Rck", t[1]), ("W", wp), ("N0", vn), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800)), ("Rock", rock)], F4, include=USH)
    return (g.custom("近景細節：底色", "return AzrIsland_NearBase(B, D);", [("B", base), ("D", dd)], F3, include=USH),
            g.custom("近景細節：法線", "return AzrIsland_NearN(N, D);", [("N", nrm), ("D", dd)], F3, include=USH))


def canopy_tex(name):
    """線性、BC7、有 mip；圖由 tools/ue/canopy_bake.py 產生"""
    if not os.path.isfile(os.path.join(CANOPY, name + ".png")):      # 沒有原圖（雲端、別台電腦）：沿用已經匯入的那張。以前會接成空的，樹變成一片片黑板
        x = bw.EAL.load_asset(bw.TEX_DIR + "/" + name) if bw.EAL.does_asset_exist(bw.TEX_DIR + "/" + name) else None
        if x is not None: print("[build_island_real] 沒有 %s.png，沿用已經匯入的" % name); return x
    x = bw.import_texture(CANOPY, name + ".png", name)
    if x is not None:
        bw.set_texture_settings(x, gray=False, mips=True)
        if name != "T_AzrCanopyNone":
            bw.setp(x, "compression_settings", U.TextureCompressionSettings.TC_BC7)
        bw.EAL.save_loaded_asset(x)
    return x


def trim(g):
    """azr.IsleTrim：1＝乘上去是 0 的東西不算（AzrIslandActor 設）"""
    e = g.node(U.MaterialExpressionScalarParameter, -1900); bw.setp(e, "parameter_name", "IsleTrim"); bw.setp(e, "default_value", 0.0); return e


def canopy(g, base, nrm, rough, spec, wp, vn):
    """樹冠畫在地面上：樹種在哪裡由 AzrIslandActor 開場時寫成兩張圖塞進來（CanopyCells、CanopyCover、CanopyGrid）；沒塞＝沒有樹"""
    none = canopy_tex("T_AzrCanopyNone"); t = [canopy_tex("T_AzrCanopy" + k) for k in "ANH"]
    if none is None or None in t:
        return base, nrm, rough, spec
    grid = g.node(U.MaterialExpressionVectorParameter, -1900); bw.setp(grid, "parameter_name", "CanopyGrid"); bw.setp(grid, "default_value", U.LinearColor(0, 0, 21, 0))
    c = g.custom("樹冠：畫在地面", SHUT + "AzrIslandOut I; I.Base = B; I.N = N; I.Rough = R; I.Spec = S; I.Rock = 0.0; if (Grid.w > 0.5) { AzrCanopyIn G; G.o = Grid.xy; G.step = Grid.z; G.n = Grid.w; "
                 "I = AzrCanopy_Apply(I, Cells, Cover, CoverSampler, TA, TASampler, TN, TNSampler, TH, THSampler, G, Map, MapSampler, W, N0, Cam, SunD.xyz, Shut, Trim); } OutN = I.N; OutRough = I.Rough; OutSpec = I.Spec; return I.Base;",
                 [("B", base), ("N", nrm), ("R", rough), ("S", spec), ("Cells", g.texparam(none, "CanopyCells")), ("Cover", g.texparam(none, "CanopyCover")), ("TA", g.texobj(t[0])), ("TN", g.texobj(t[1])), ("TH", g.texobj(t[2])), ("Map", g.texobj(bw.EAL.load_asset(bw.ROOT + "/Textures/CloudsReal/T_AzrRealMap"))),
                  ("Grid", (grid, "RGBA")), ("W", wp), ("N0", vn), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800)), ("SunD", g.param("SunDirection")), ("Trim", trim(g))] + isle_inputs(g),
                 F3, include=[CAN, ISH], outputs=[("OutN", F3), ("OutRough", F1), ("OutSpec", F1)])
    one = lambda o, t_: g.custom("樹冠：取" + o, "return X;", [("X", (c, o))], t_, include=USH)
    return c, one("OutN", F3), one("OutRough", F1), one("OutSpec", F1)


def slopes(g):
    """少讀圖的版本要的兩張坡度圖；由 tools/ue/make_island_slope.py 從 T_AzrRealMap.png 算出來。T_AzrRealMap 換了要重算"""
    d = os.environ.get("AZR_ISLE_SLOPE_DIR", "D:/Azure_Unreal/ue_import/island_slope"); t = []
    for k in "GB":
        x = bw.import_texture(d, "T_AzrIsleSlope%s.png" % k, "T_AzrIsleSlope" + k)
        if x is None: return None
        bw.set_texture_settings(x, gray=False, mips=True); bw.EAL.save_loaded_asset(x); t.append(x)
    return [("MG", g.texobj(t[0])), ("MB", g.texobj(t[1]))]


def terrain(g, one=False, detail=True, trees=False, fast=False):
    """trees＝樹冠畫在地面上（多邊形的樹不種了）；one＝地表函式一個像素只算一次、五個輸出一起拿（原本每個輸出各呼叫一次）；detail＝要不要近景細節（關掉只給量時間用）；fast＝同一條式子、少讀一半的圖（azr.IsleGround 4，要和 one 一起用）"""
    wp, vn = g.node(U.MaterialExpressionWorldPosition, -1800), g.node(U.MaterialExpressionVertexNormalWS, -1800)
    m = g.texobj(bw.EAL.load_asset(bw.ROOT + "/Textures/CloudsReal/T_AzrRealMap"))
    ins = [("Map", m), ("W", wp), ("N0", vn)]; sl = slopes(g) if fast else []
    if sl is None: return bw.fail("沒有坡度圖，M_AzrIslandReal_Fast 沒有建（先跑 tools/ue/make_island_slope.py）")
    if one:
        surf = g.custom("島：一次算完", "AzrIslandOut O = %s; OutN = O.N; OutRock = O.Rock; OutRough = O.Rough; OutSpec = O.Spec; return O.Base;" % ("AzrIsland_SurfaceFast(Map, MG, MB, MapSampler, W, N0, Cam, AzrIsland_SteepK(W, Cam), 1.0)" if fast else "AzrIsland_Surface(Map, MapSampler, W, N0, Cam, AzrIsland_SteepK(W, Cam))"),
                        ins + sl + [("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800))], F3, include=USH, outputs=[("OutN", F3), ("OutRock", F1), ("OutRough", F1), ("OutSpec", F1)])
    def out(d, field, t, steep=False):      # steep＝底色和法線：2 km 內陡坡換新貼法，要鏡頭位置；岩石、粗糙、高光和鏡頭無關
        if one:
            # 附加輸出轉一手成單輸出的節點，後面接法和原本一樣
            return surf if field == "Base" else g.custom("島：取" + d, "return X;", [("X", (surf, "Out" + field))], t, include=USH)
        c = [("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800))] if steep else []
        return g.custom("島：" + d, "return AzrIsland_Surface(Map, MapSampler, W, N0, %s).%s;" % ("Cam, AzrIsland_SteepK(W, Cam)" if steep else "W, 0.0", field), ins + c, t, include=USH)
    base, nrm = out("底色", "Base", F3, True), out("法線", "N", F3, True)
    if detail:
        base, nrm = near(g, base, nrm, out("岩石程度", "Rock", F1), wp, vn)
    rough, spec = out("粗糙度", "Rough", F1), out("高光", "Spec", F1)
    if trees:
        base, nrm, rough, spec = canopy(g, base, nrm, rough, spec, wp, vn)
    base = backlit(g, base, vn)
    # 山谷水氣：底色和法線往水氣靠，明暗交給引擎（日落時自然是天色）
    cam = g.node(U.MaterialExpressionCameraPositionWS, -1800)
    bk = back(g, wp, cam)
    va = g.custom("山谷水氣", "return AzrIsland_Vapour(Map, MapSampler, W, Cam, Trim) * AzrIsland_VapourK(SunD.z);", [("Map", m), ("W", wp), ("Cam", cam), ("Trim", trim(g)), ("SunD", g.param("SunDirection"))], F1, include=USH)
    bv = g.custom("底色＋水氣", "float Tw = smoothstep(0.02, -0.10, SunD.z) * smoothstep(-0.30, -0.16, SunD.z); return AzrIsland_VapourBase(lerp(B, dot(B, float3(0.2126, 0.7152, 0.0722)) * float3(1.10, 0.92, 0.98), 0.60 * Tw), A, SunD.z);", [("B", base), ("A", va), ("SunD", g.param("SunDirection"))], F3, include=USH)
    g.prop(inner(g, back_base(g, bv, vn, wp, cam, bk), F3), MP.MP_BASE_COLOR)
    nv = g.custom("法線＋水氣", "return AzrIsland_VapourN(N, W, Cam, A);", [("N", nrm), ("W", wp), ("Cam", cam), ("A", va)], F3, include=USH)
    g.prop(g.custom("逆光：法線", "return AzrIsland_BackN(N, N0, K, SunD);", [("N", nv), ("N0", vn), ("K", bk), ("SunD", g.param("SunDirection"))], F3, include=USH), MP.MP_NORMAL)
    g.prop(rough, MP.MP_ROUGHNESS)
    g.prop(inner(g, g.custom("逆光：高光", "return S * (1.0 - 0.9 * K);", [("S", spec), ("K", bk)], F1, include=USH), F1), MP.MP_SPECULAR)
    left = sky_left(g, nv)
    if left is not None: g.prop(left, MP.MP_AMBIENT_OCCLUSION)
    g.prop(inner(g, day_fill(g, back_glow(g, night(g, back_base(g, base, vn, wp, cam, bk), vn), wp, cam, bk), bv, nv, vn, left), F3), MP.MP_EMISSIVE_COLOR)


def grove(g):
    grove_look(g, g.node(U.MaterialExpressionWorldPosition, -1800), g.node(U.MaterialExpressionVertexNormalWS, -1800))


def interp(g, x):
    """頂點算好、像素拿來用（一叢一個值）"""
    e = g.node(U.MaterialExpressionVertexInterpolator, -900); g.connect(x, "", e, ["VS", "Input", ""]); return e


# 第三關的樹：腳下地表的綠從航照來（tools/ue/stage3/roads.py 的 S3_TreeColor，x −16128～28224、z −12096～44352），不是島的圖
S3_TINT = ("AzrCard_Base(Map, MapSampler, C,", "AzrCard_BaseG(Map.SampleLevel(MapSampler, (float2(W.y, -W.x) * 0.01 - float2(-16128.0, -12096.0)) / float2(44416.0, 56448.0), 0).rgb * 0.9, C,")


def card(g, s3=None):
    """樹的圖片：4.8 km 內（稜線上 9 km）一叢一片面向鏡頭的四邊形（AzrCanopy.ush 後半）"""
    wp, uv, cam = g.node(U.MaterialExpressionWorldPosition, -2100), g.node(U.MaterialExpressionTextureCoordinate, -2100), g.node(U.MaterialExpressionCameraPositionWS, -2100)
    o = g.node(U.MaterialExpressionTransformPosition, -1900); bw.setp(o, "transform_source_type", U.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_INSTANCE); bw.setp(o, "transform_type", U.MaterialPositionTransformSource.TRANSFORMPOSSOURCE_WORLD)
    ridge = g.node(U.MaterialExpressionScalarParameter, -2100); bw.setp(ridge, "parameter_name", "CardRidge"); bw.setp(ridge, "default_value", 0.0)      # 1＝稜線上的樹，AzrIslandActor 設
    zero = g.node(U.MaterialExpressionConstant3Vector, -2100); g.connect(zero, "", o, ["", "Input"]); ax = []
    for v in ((1, 0, 0), (0, 1, 0), (0, 0, 1)):
        k, t = g.node(U.MaterialExpressionConstant3Vector, -2100), g.node(U.MaterialExpressionTransform, -1900); bw.setp(k, "constant", U.LinearColor(*v)); bw.setp(t, "transform_source_type", U.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_INSTANCE); bw.setp(t, "transform_type", U.MaterialVectorCoordTransform.TRANSFORM_WORLD)
        g.connect(k, "", t, ["", "Input"]); ax.append(t)
    g.prop(g.custom("樹圖片：面向鏡頭", "return AzrCard_WPO(W, O, Az, UV, Cam, Ridge);", [("Ridge", ridge), ("W", wp), ("O", o), ("Az", ax[2]), ("UV", uv), ("Cam", cam)], F3, include=CAN), MP.MP_WORLD_POSITION_OFFSET)
    up = g.custom("樹圖片：上方向", "return normalize(Az);", [("Az", ax[2])], F3, include=CAN)
    to = g.custom("樹圖片：往鏡頭", "return normalize(Cam - O - Az * (AZR_CARD_Z * 100.0));", [("Cam", cam), ("O", o), ("Az", ax[2])], F3, include=CAN)
    tl = g.custom("樹圖片：往鏡頭（樹叢座標）", "return normalize(float3(dot(To, Ax), dot(To, Ay), dot(To, Az)));", [("To", to), ("Ax", ax[0]), ("Ay", ax[1]), ("Az", ax[2])], F3, include=CAN)
    k = g.custom("樹圖片：淡入淡出", "return AzrCanopy_CardK(O * 0.01, Cam * 0.01, Up, Ridge);", [("Ridge", ridge), ("O", o), ("Cam", cam), ("Up", up)], F1, include=CAN)
    up, to, tl, k = interp(g, up), interp(g, to), interp(g, tl), interp(g, k); sd = interp(g, g.custom("樹圖片：每棵一個亂數", "return frac(O.x * 0.000737 + O.y * 0.001291);", [("O", o)], F1)); none = canopy_tex("T_AzrCanopyNone")
    h = g.custom("樹圖片：取樣", SHUT + "float2 q = float2(UV.x - 0.5, 0.5 - UV.y); float3 T = normalize(To), U = normalize(Up); AzrCardHit C = AzrCard_At(TC, TCSampler, TT, TTSampler, q, ddx(q), ddy(q), normalize(ToL)); "
                 "OutN = AzrCard_WorldN(C.n, T, U); OutThin = AzrCard_Thin(C, U, W, Cam, SunD.xyz, Shut); OutMask = C.cov * AzrCard_Keep(q, K, Seed, C.open); return AzrCard_Base(Map, MapSampler, C, OutN, U, W, Cam, SunD.xyz, Shut);".replace(*S3_TINT if s3 else ("", "")),
                 [("Map", g.texobj(s3 or bw.EAL.load_asset(bw.ROOT + "/Textures/CloudsReal/T_AzrRealMap"))), ("TC", g.texparam(none, "Card")), ("TT", g.texparam(none, "CardT")), ("UV", uv), ("To", to), ("Up", up), ("ToL", tl), ("K", k), ("Seed", sd), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))] + isle_inputs(g), F3, include=[CAN, ISH], outputs=[("OutN", F3), ("OutMask", F1), ("OutThin", F1)])
    n = g.custom("樹圖片：取法線", "return X;", [("X", (h, "OutN"))], F3, include=USH)
    g.prop(g.custom("樹圖片：取形狀", "return X;", [("X", (h, "OutMask"))], F1, include=USH), MP.MP_OPACITY_MASK); g.prop(n, MP.MP_NORMAL)
    grove_look(g, wp, n, h, s3=s3, thin=g.custom("樹圖片：取透光", "return X;", [("X", (h, "OutThin"))], F1, include=USH))


def cards(s3=None):
    """四邊形網格＋五種樹各一個材質實例；s3＝第三關的樹色圖（只多建 M_S3GroveCard 和五個實例）"""
    mpc, pre = bw.EAL.load_asset("/Game/AzrWeather/MPC_AzrWeather"), "M_S3GroveCard" if s3 else "M_AzrGroveCard"
    mat = material(pre, mpc, lambda g: card(g, s3), blend_mode=U.BlendMode.BLEND_MASKED, opacity_mask_clip_value=0.36, shading_model=U.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE, two_sided=True, tangent_space_normal=False, used_with_instanced_static_meshes=True)
    for k in "ABCDE":
        c, t = canopy_tex("T_AzrGroveCard_" + k), canopy_tex("T_AzrGroveCardT_" + k)
        mi = bw.load_or_create(bw.ROOT + "/Materials/" + pre + "_" + k, U.MaterialInstanceConstant, U.MaterialInstanceConstantFactoryNew()); bw.MEL.set_material_instance_parent(mi, mat)
        for n, x in (("Card", c), ("CardT", t)):
            if x is None or not bw.MEL.set_material_instance_texture_parameter_value(mi, n, x): bw.fail("樹圖片 %s：%s 沒有設進去" % (k, n))
        bw.MEL.update_material_instance(mi); bw.EAL.save_loaded_asset(mi)
    if s3 and bw.EAL.does_asset_exist(bw.ROOT + "/Meshes/SM_AzrGroveCard"): return
    t = U.AssetImportTask()
    for a, b in (("filename", CANOPY + "/SM_AzrGroveCard.obj"), ("destination_path", bw.ROOT + "/Meshes"), ("destination_name", "SM_AzrGroveCard"), ("automated", True), ("replace_existing", True), ("save", True)): t.set_editor_property(a, b)
    U.AssetToolsHelpers.get_asset_tools().import_asset_tasks([t]); m = bw.EAL.load_asset(bw.ROOT + "/Meshes/SM_AzrGroveCard")
    if not isinstance(m, U.StaticMesh): bw.fail("匯入樹圖片的四邊形失敗"); return
    m.set_material(0, mat); ns = m.get_editor_property("nanite_settings"); ns.set_editor_property("enabled", False); m.set_editor_property("nanite_settings", ns); bw.EAL.save_loaded_asset(m)
    e = m.get_bounds().box_extent; bw.log("樹圖片的四邊形：半徑 %s（cm，應該是 1600、1600、1600）" % e)
    if abs(e.x - 1600) > 1 or abs(e.y - 1600) > 1 or abs(e.z - 1600) > 1: bw.fail("樹圖片的四邊形匯入後大小不對：%s" % e)


def grove_look(g, wp, vn, painted=None, thin=None, s3=None):
    """樹的顏色、水氣、夜間、透光。painted＝樹圖片已經算好的底色；None＝多邊形的樹；thin＝透光剩幾成"""
    uv = g.node(U.MaterialExpressionTextureCoordinate, -1800)
    m, cam = g.texobj(bw.EAL.load_asset(bw.ROOT + "/Textures/CloudsReal/T_AzrRealMap")), g.node(U.MaterialExpressionCameraPositionWS, -1800)
    base = painted or g.custom("樹：底色", "return AzrGrove_Base(W, UV.x, AzrGrove_Vis(1.0 - UV.y, W, Cam, SunD.z));      // 匯入 OBJ 時 V 上下顛倒", [("W", wp), ("UV", uv), ("Cam", cam), ("SunD", g.param("SunDirection"))], F3, include=USH)
    base = painted or g.custom("樹：遠處收成草坡的顏色", "return AzrGrove_Far(B, W, Cam, SunD.z);", [("B", base), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F3, include=USH)
    base = backlit(g, base, vn)
    bk = back(g, wp, cam)
    # 第三關（s3）沒有島的山谷水氣、遮蔽圖和背光坡補光：那三張圖只有島的範圍
    va = g.custom("山谷水氣", "return 0.0;", [], F1, include=USH) if s3 else g.custom("山谷水氣", "return AzrIsland_Vapour(Map, MapSampler, W, Cam) * AzrIsland_VapourTree(SunD.z) * AzrIsland_VapourK(SunD.z);", [("Map", m), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F1, include=USH)
    bv = g.custom("底色＋水氣", "float Tw = smoothstep(0.02, -0.10, SunD.z) * smoothstep(-0.30, -0.16, SunD.z); return AzrIsland_VapourBase(lerp(B, dot(B, float3(0.2126, 0.7152, 0.0722)) * float3(1.10, 0.92, 0.98), 0.60 * Tw), A, SunD.z);", [("B", base), ("A", va), ("SunD", g.param("SunDirection"))], F3, include=USH)
    g.prop(back_base(g, bv, vn, wp, cam, bk), MP.MP_BASE_COLOR)
    g.prop(g.custom("樹：透光", "return B * %s * (1.0 - 0.6 * K) * T;" % ("AZR_CARD_TRANS" if thin else "float3(0.9, 1.1, 0.45)"), [("B", base), ("K", bk), ("T", thin or g.custom("樹：透光多少", "return 1.0;", [], F1, include=USH))], F3, include=CAN if thin else USH), MP.MP_SUBSURFACE_COLOR)
    g.prop(g.custom("樹：粗糙度", "return 0.8;", [], F1, include=USH), MP.MP_ROUGHNESS)
    g.prop(g.custom("樹：高光", "return 0.2 * (1.0 - 0.9 * K);", [("K", bk)], F1, include=USH), MP.MP_SPECULAR)
    if s3: g.prop(back_glow(g, night(g, back_base(g, base, vn, wp, cam, bk), vn), wp, cam, bk), MP.MP_EMISSIVE_COLOR); return
    left = sky_left(g, vn)
    if left is not None: g.prop(left, MP.MP_AMBIENT_OCCLUSION)
    g.prop(day_fill(g, back_glow(g, night(g, back_base(g, base, vn, wp, cam, bk), vn), wp, cam, bk), bv, vn, vn, left), MP.MP_EMISSIVE_COLOR)


def keep_area(ns, name, shape=None):
    """shape 預設保面積。遠處簡化時保住葉子的總面積，不然小葉全被丟掉、只剩葉團裡的粗塊。UE 5.7 起 preserve_area 改名 shape_preservation；設不進去要報失敗，不可以默默跳過（r39 就是這樣）"""
    want = shape or U.NaniteShapePreservation.PRESERVE_AREA
    try:
        ns.set_editor_property("shape_preservation", want)
        got = ns.get_editor_property("shape_preservation")
        bw.log("%s：Nanite 遠處保形＝%s" % (name, got))
        if got != want: bw.fail("%s：Nanite 保形設不進去，現在是 %s" % (name, got))
    except Exception as e:
        bw.fail("%s：Nanite 保形設不進去：%s" % (name, e))


def meshes(mat, prefix="SM_AzrGrove_", shape=None):
    want = shape or U.NaniteShapePreservation.PRESERVE_AREA
    for k in "ABCDE":
        name = prefix + k
        t = U.AssetImportTask()
        for a, b in (("filename", SRC + "/SM_AzrGrove_" + k + ".obj"), ("destination_path", bw.ROOT + "/Meshes"), ("destination_name", name), ("automated", True), ("replace_existing", True), ("save", True)):
            t.set_editor_property(a, b)
        U.AssetToolsHelpers.get_asset_tools().import_asset_tasks([t])
        got = [str(p) for p in t.get_editor_property("imported_object_paths")]
        m = bw.EAL.load_asset(bw.ROOT + "/Meshes/" + name)
        if not isinstance(m, U.StaticMesh):
            bw.fail("匯入樹 %s 失敗：%s" % (name, got))
            continue
        m.set_material(0, mat)
        try:
            ns = m.get_editor_property("nanite_settings")
            ns.set_editor_property("enabled", True)
            keep_area(ns, name, want)
            m.set_editor_property("nanite_settings", ns)
            if m.get_editor_property("nanite_settings").get_editor_property("shape_preservation") != want: bw.fail("%s：網格上的 Nanite 保形沒有生效" % name)
        except Exception as e:
            bw.fail("開 Nanite：%s" % e)
        b = m.get_bounds()
        bw.EAL.save_loaded_asset(m)
        bw.log("%s：中心 %s、半徑 %s（cm）" % (name, b.origin, b.box_extent))


def tree(mpc, isle):
    """樹改用貼圖（導演 2026-12-27：不要真的用多邊形的樹）：azr.IsleTreePaint 1 用這一份，0 換回原本的地面＋多邊形的樹"""
    material("M_AzrIslandReal_Tree", mpc, lambda g: terrain(g, one=True, trees=True), **isle)
    material("M_AzrIslandReal_TreeFast", mpc, lambda g: terrain(g, one=True, trees=True, fast=True), **isle)      # 地面用少讀圖的那份（azr.IsleGround 4）
    cards()


def main():
    mpc = bw.EAL.load_asset("/Game/AzrWeather/MPC_AzrWeather")
    isle = dict(two_sided=True, blend_mode=U.BlendMode.BLEND_OPAQUE, shading_model=U.MaterialShadingModel.MSM_DEFAULT_LIT, tangent_space_normal=False, used_with_nanite=True)
    if ONLY == "stage3":      # 第三關的樹（先跑 build_stage3.py 的 R 步驟）
        x = bw.EAL.load_asset(bw.ROOT + "/Stage3/City/T_S3_TreeColor"); cards(x) if x else bw.fail("沒有第三關的樹色圖")
        bw.log("第三關的樹完成，失敗 %d 項：%s" % (len(getattr(bw, "FAILS", [])), getattr(bw, "FAILS", [])))
        return
    if ONLY == "tree":
        tree(mpc, isle)
        bw.log("貼圖樹完成，失敗 %d 項：%s" % (len(getattr(bw, "FAILS", [])), getattr(bw, "FAILS", [])))
        return
    # 雙面：各塊分開簡化後接縫會裂開不到一個像素，單面時從裂縫鑽進去只看得到背面、一路穿到天空（日落的亮點、白天暗崖上的細白線）
    material("M_AzrIslandReal", mpc, terrain, two_sided=True, blend_mode=U.BlendMode.BLEND_OPAQUE, shading_model=U.MaterialShadingModel.MSM_DEFAULT_LIT, tangent_space_normal=False, used_with_nanite=True)
    grove_mat = material("M_AzrGrove", mpc, grove, blend_mode=U.BlendMode.BLEND_OPAQUE, shading_model=U.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE, two_sided=True,
                    used_with_nanite=True, used_with_instanced_static_meshes=True)
    if ONLY != "materials":
        meshes(grove_mat)
    material("M_AzrIslandReal_One", mpc, lambda g: terrain(g, one=True), **isle)      # 遊戲預設用這個（azr.IsleGround 1）；上面那份留著當對照
    material("M_AzrIslandReal_Fast", mpc, lambda g: terrain(g, one=True, fast=True), **isle)      # 少讀一半的圖（azr.IsleGround 4）；並排過才換成預設，換了就把舊算法刪掉
    tree(mpc, isle)
    if TESTS:      # 省時間的候選與量測用（tools/ue/island_perf/README.md）；遊戲預設不用，量過、並排過才換上
        material("M_AzrIslandReal_NoNear", mpc, lambda g: terrain(g, detail=False), **isle)
        meshes(grove_mat, "SM_AzrGroveVox_", U.NaniteShapePreservation.VOXELIZE)
    bw.log("島與樹完成，失敗 %d 項：%s" % (len(getattr(bw, "FAILS", [])), getattr(bw, "FAILS", [])))


main()
