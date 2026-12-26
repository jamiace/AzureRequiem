# -*- coding: utf-8 -*-
"""島的寫實地表與樹（第九輪，CloudLook 1 用）：M_AzrIslandReal、M_AzrGrove、SM_AzrGrove_A～E（Nanite）。先跑過 build_weather_content.py、build_real_cloud.py。
  樹的網格自己算：python tools/ue/make_grove_meshes.py D:/Azure_Unreal/ue_data/grove（沒有用任何外部素材）"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw
import azr_far_bend as far_bend

SRC = os.environ.get("AZR_GROVE_DIR", "D:/Azure_Unreal/ue_data/grove")
USH, HAZE = "/Project/AzrWeather/AzrIslandReal.ush", "/Project/AzrWeather/AzrHaze.ush"
F1, F3, F4 = U.CustomMaterialOutputType.CMOT_FLOAT1, U.CustomMaterialOutputType.CMOT_FLOAT3, U.CustomMaterialOutputType.CMOT_FLOAT4
MP = U.MaterialProperty
TESTS = os.environ.get("AZR_ISLE_TESTS", "0") == "1"


def material(name, mpc, build, **props):
    mat = bw.load_or_create(bw.ROOT + "/Materials/" + name, U.Material, U.MaterialFactoryNew())
    bw.MEL.delete_all_material_expressions(mat)
    for k, v in props.items():
        bw.setp(mat, k, v)
    build(bw.Graph(mat, mpc))
    for err in (bw.MEL.recompile_material(mat) or []):
        bw.fail("材質編譯錯誤 %s：%s" % (name, err))
    bw.EAL.save_loaded_asset(mat)
    far_bend.tiers(mat)
    return mat


def night(g, base, n):
    """網頁黃昏到夜裡的半球環境光（白天是 0），和 M_AzrIslandTerrain 相同"""
    return g.custom("夜間環境光", "float K = 1.0 - exp(-length(W - Cam) * 0.01 * NA.w); float Tw = smoothstep(-0.26, -0.12, SunD.z); float3 Bn = lerp(Base, dot(Base, float3(0.2126, 0.7152, 0.0722)), 0.55 * Tw) * lerp(1.0, 0.42, Tw); return lerp(AzrHaze_WebGroundAmbient(Bn, N, Sky, Ground), NA.rgb * lerp(float3(3.4, 3.4, 3.4), float3(1.75, 0.80, 0.85), Tw), K);",
                    [("W", far_bend.rest(g)), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800)), ("NA", g.param("CloudNightAmbient")), ("SunD", g.param("SunDirection")), ("Base", base), ("N", n), ("Sky", g.param("GroundWebAmbientSky")), ("Ground", g.param("GroundWebAmbientGround"))], F3, include=HAZE)


def back(g, wp, cam):
    """逆光剪影的程度 0～1（白天、背著太陽＝0）；數值都在 AzrIslandReal.ush 的 AZR_BACK_*"""
    return g.custom("逆光程度", "return AzrIsland_Back(W, Cam, SunD);", [("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F1, include=USH)


def back_base(g, base, n, wp, cam, k):
    return g.custom("逆光：底色", "return AzrIsland_BackBase(B, normalize(N), W, Cam, SunD, K);", [("B", base), ("N", n), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection")), ("K", k)], F3, include=USH)


def back_glow(g, e, wp, cam, k):
    return g.custom("逆光：遠處融進天色", "return E + AzrIsland_BackSky(W, Cam, K);", [("E", e), ("W", wp), ("Cam", cam), ("K", k)], F3, include=USH)


def sky_left(g, n):
    """島自己擋掉幾成天光：azr.IsleAmbient 0＝1（原樣）。接環境遮蔽（引擎的天光會乘），也給白天補光用"""
    d = os.environ.get("AZR_ISLE_AMB_DIR", "D:/Azure_Unreal/ue_import/island_ambient"); x = bw.EAL.load_asset(bw.ROOT + "/Textures/T_AzrIsleAmb") if AMB else None
    if x is None and not AMB:
        x = bw.import_texture(d, "T_AzrIsleAmb.png", "T_AzrIsleAmb")
        if x is None: return None      # import_texture 已經報失敗；材質照舊
        bw.set_texture_settings(x, gray=False, mips=True); bw.EAL.save_loaded_asset(x)
    AMB.append(1)
    g.isle_amb = g.texobj(x) if x is not None else None
    return g.custom("天光剩幾成", "return AzrIsland_SkyLeft(Amb, AmbSampler, W, N, K);", [("Amb", g.isle_amb), ("W", far_bend.rest(g)), ("N", n), ("K", g.param("IsleAmbient"))], F1, include=USH) if x is not None else None


AMB = []      # 圖匯入過了


def day_fill(g, e, base, n, n0, left=None):
    """白天背光坡的天光補光；SkyIslandFill＝0 或太陽 12 度以下時原樣【提案】"""
    more = [("Left", left), ("Amb", g.isle_amb), ("AmbK", g.param("IsleAmbient")), ("W", far_bend.rest(g))] if left is not None else []
    return g.custom("白天：背光坡補光", "return E + AzrIsland_DayFill(B, N, N0, SunD, K)%s;" % (" * AzrIsland_FillLeft(Amb, AmbSampler, W, N, Left, AmbK)" if left is not None else ""), [("E", e), ("B", base), ("N", n), ("N0", n0), ("SunD", g.param("SunDirection")), ("K", g.param("SkyIslandFill"))] + more, F3, include=USH)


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


def slopes(g):
    """少讀圖的版本要的兩張坡度圖；由 tools/ue/make_island_slope.py 從 T_AzrRealMap.png 算出來。T_AzrRealMap 換了要重算"""
    d = os.environ.get("AZR_ISLE_SLOPE_DIR", "D:/Azure_Unreal/ue_import/island_slope"); t = []
    for k in "GB":
        x = bw.import_texture(d, "T_AzrIsleSlope%s.png" % k, "T_AzrIsleSlope" + k)
        if x is None: return None
        bw.set_texture_settings(x, gray=False, mips=True); bw.EAL.save_loaded_asset(x); t.append(x)
    return [("MG", g.texobj(t[0])), ("MB", g.texobj(t[1]))]


def terrain(g, one=False, detail=True, fast=False):
    """one＝地表函式一個像素只算一次、五個輸出一起拿（原本每個輸出各呼叫一次）；detail＝要不要近景細節（關掉只給量時間用）；fast＝同一條式子、少讀一半的圖（azr.IsleGround 4，要和 one 一起用）"""
    far_bend.wire(g, g.mat)      # 40 km 外跟著海面往下彎；底下的世界座標都用還原過的（far_bend.rest）
    wp, vn = far_bend.rest(g), g.node(U.MaterialExpressionVertexNormalWS, -1800)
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
    base = backlit(g, base, vn)
    # 山谷水氣：底色和法線往水氣靠，明暗交給引擎（日落時自然是天色）
    cam = g.node(U.MaterialExpressionCameraPositionWS, -1800)
    bk = back(g, wp, cam)
    va = g.custom("山谷水氣", "return AzrIsland_Vapour(Map, MapSampler, W, Cam) * AzrIsland_VapourK(SunD.z);", [("Map", m), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F1, include=USH)
    bv = g.custom("底色＋水氣", "float Tw = smoothstep(0.02, -0.10, SunD.z) * smoothstep(-0.30, -0.16, SunD.z); return AzrIsland_VapourBase(lerp(B, dot(B, float3(0.2126, 0.7152, 0.0722)) * float3(1.10, 0.92, 0.98), 0.60 * Tw), A, SunD.z);", [("B", base), ("A", va), ("SunD", g.param("SunDirection"))], F3, include=USH)
    g.prop(inner(g, back_base(g, bv, vn, wp, cam, bk), F3), MP.MP_BASE_COLOR)
    nv = g.custom("法線＋水氣", "return AzrIsland_VapourN(N, W, Cam, A);", [("N", nrm), ("W", wp), ("Cam", cam), ("A", va)], F3, include=USH)
    g.prop(g.custom("逆光：法線", "return AzrIsland_BackN(N, N0, K, SunD);", [("N", nv), ("N0", vn), ("K", bk), ("SunD", g.param("SunDirection"))], F3, include=USH), MP.MP_NORMAL)
    g.prop(out("粗糙度", "Rough", F1), MP.MP_ROUGHNESS)
    g.prop(inner(g, g.custom("逆光：高光", "return S * (1.0 - 0.9 * K);", [("S", out("高光", "Spec", F1)), ("K", bk)], F1, include=USH), F1), MP.MP_SPECULAR)
    left = sky_left(g, nv)
    if left is not None: g.prop(left, MP.MP_AMBIENT_OCCLUSION)
    g.prop(inner(g, day_fill(g, back_glow(g, night(g, back_base(g, base, vn, wp, cam, bk), vn), wp, cam, bk), bv, nv, vn, left), F3), MP.MP_EMISSIVE_COLOR)


def grove(g):
    far_bend.wire(g, g.mat)
    wp, vn, uv = far_bend.rest(g), g.node(U.MaterialExpressionVertexNormalWS, -1800), g.node(U.MaterialExpressionTextureCoordinate, -1800)
    m, cam = g.texobj(bw.EAL.load_asset(bw.ROOT + "/Textures/CloudsReal/T_AzrRealMap")), g.node(U.MaterialExpressionCameraPositionWS, -1800)
    base = g.custom("樹：底色", "return AzrGrove_Base(W, UV.x, AzrGrove_Vis(1.0 - UV.y, W, Cam, SunD.z));      // 匯入 OBJ 時 V 上下顛倒", [("W", wp), ("UV", uv), ("Cam", cam), ("SunD", g.param("SunDirection"))], F3, include=USH)
    base = g.custom("樹：遠處收成草坡的顏色", "return AzrGrove_Far(B, W, Cam, SunD.z);", [("B", base), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F3, include=USH)
    base = backlit(g, base, vn)
    bk = back(g, wp, cam)
    va = g.custom("山谷水氣", "return AzrIsland_Vapour(Map, MapSampler, W, Cam) * AzrIsland_VapourTree(SunD.z) * AzrIsland_VapourK(SunD.z);", [("Map", m), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F1, include=USH)
    bv = g.custom("底色＋水氣", "float Tw = smoothstep(0.02, -0.10, SunD.z) * smoothstep(-0.30, -0.16, SunD.z); return AzrIsland_VapourBase(lerp(B, dot(B, float3(0.2126, 0.7152, 0.0722)) * float3(1.10, 0.92, 0.98), 0.60 * Tw), A, SunD.z);", [("B", base), ("A", va), ("SunD", g.param("SunDirection"))], F3, include=USH)
    g.prop(back_base(g, bv, vn, wp, cam, bk), MP.MP_BASE_COLOR)
    g.prop(g.custom("樹：透光", "return B * float3(0.9, 1.1, 0.45) * (1.0 - 0.6 * K);", [("B", base), ("K", bk)], F3, include=USH), MP.MP_SUBSURFACE_COLOR)
    g.prop(g.custom("樹：粗糙度", "return 0.8;", [], F1, include=USH), MP.MP_ROUGHNESS)
    g.prop(g.custom("樹：高光", "return 0.2 * (1.0 - 0.9 * K);", [("K", bk)], F1, include=USH), MP.MP_SPECULAR)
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


def main():
    mpc = bw.EAL.load_asset("/Game/AzrWeather/MPC_AzrWeather")
    # 雙面：各塊分開簡化後接縫會裂開不到一個像素，單面時從裂縫鑽進去只看得到背面、一路穿到天空（日落的亮點、白天暗崖上的細白線）
    material("M_AzrIslandReal", mpc, terrain, two_sided=True, blend_mode=U.BlendMode.BLEND_OPAQUE, shading_model=U.MaterialShadingModel.MSM_DEFAULT_LIT, tangent_space_normal=False, used_with_nanite=True)
    grove_mat = material("M_AzrGrove", mpc, grove, blend_mode=U.BlendMode.BLEND_OPAQUE, shading_model=U.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE, two_sided=True,
                    used_with_nanite=True, used_with_instanced_static_meshes=True)
    meshes(grove_mat)
    isle = dict(two_sided=True, blend_mode=U.BlendMode.BLEND_OPAQUE, shading_model=U.MaterialShadingModel.MSM_DEFAULT_LIT, tangent_space_normal=False, used_with_nanite=True)
    material("M_AzrIslandReal_One", mpc, lambda g: terrain(g, one=True), **isle)      # 遊戲預設用這個（azr.IsleGround 1）；上面那份留著當對照
    material("M_AzrIslandReal_Fast", mpc, lambda g: terrain(g, one=True, fast=True), **isle)      # 少讀一半的圖（azr.IsleGround 4）；並排過才換成預設，換了就把舊算法刪掉
    if TESTS:      # 省時間的候選與量測用（tools/ue/island_perf/README.md）；遊戲預設不用，量過、並排過才換上
        material("M_AzrIslandReal_NoNear", mpc, lambda g: terrain(g, detail=False), **isle)
        meshes(grove_mat, "SM_AzrGroveVox_", U.NaniteShapePreservation.VOXELIZE)
    for p in far_bend.audit():
        bw.fail("遠處下彎漏接：%s（登記或接上，見 ue/docs/far-bend.md）" % p)
    bw.log("島與樹完成，失敗 %d 項：%s" % (len(getattr(bw, "FAILS", [])), getattr(bw, "FAILS", [])))


main()
