# -*- coding: utf-8 -*-
"""島的寫實地表與樹（第九輪，CloudLook 1 用）：M_AzrIslandReal、M_AzrGrove、SM_AzrGrove_A/B/C（Nanite）。先跑過 build_weather_content.py、build_real_cloud.py。
  樹的網格自己算：python tools/ue/make_grove_meshes.py D:/Azure_Unreal/ue_data/grove（沒有用任何外部素材）"""
import os, sys
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw

SRC = os.environ.get("AZR_GROVE_DIR", "D:/Azure_Unreal/ue_data/grove")
USH, HAZE = "/Project/AzrWeather/AzrIslandReal.ush", "/Project/AzrWeather/AzrHaze.ush"
F1, F3 = U.CustomMaterialOutputType.CMOT_FLOAT1, U.CustomMaterialOutputType.CMOT_FLOAT3
MP = U.MaterialProperty


def material(name, mpc, build, **props):
    mat = bw.load_or_create(bw.ROOT + "/Materials/" + name, U.Material, U.MaterialFactoryNew())
    bw.MEL.delete_all_material_expressions(mat)
    for k, v in props.items():
        bw.setp(mat, k, v)
    build(bw.Graph(mat, mpc))
    for err in (bw.MEL.recompile_material(mat) or []):
        bw.fail("材質編譯錯誤 %s：%s" % (name, err))
    bw.EAL.save_loaded_asset(mat)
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


def day_fill(g, e, base, n, n0):
    """白天背光坡的天光補光；SkyIslandFill＝0 或太陽 12 度以下時原樣【提案】"""
    return g.custom("白天：背光坡補光", "return E + AzrIsland_DayFill(B, N, N0, SunD, K);", [("E", e), ("B", base), ("N", n), ("N0", n0), ("SunD", g.param("SunDirection")), ("K", g.param("SkyIslandFill"))], F3, include=USH)


def backlit(g, base, n):
    """低太陽逆光：背光面和岸邊淺色的沙石壓暗，不要像積雪（r24）；SkyIslandBacklit＝0 時原樣【提案】"""
    return g.custom("逆光的島", "float K = Bk * smoothstep(0.30, 0.06, SunD.z), Face = saturate(dot(normalize(N), normalize(SunD.xyz)) * 1.5 + 0.1), Y = dot(Base, float3(0.2126, 0.7152, 0.0722)); "
                    "return Base * lerp(1.0, lerp(0.30, 1.0, Face) * lerp(min(1.0, 0.11 / max(Y, 1e-3)), 1.0, 0.5 * Face), K);",
                    [("Base", base), ("N", n), ("Bk", g.param("SkyIslandBacklit")), ("SunD", g.param("SunDirection"))], F3, include=None)


def terrain(g):
    wp, vn = g.node(U.MaterialExpressionWorldPosition, -1800), g.node(U.MaterialExpressionVertexNormalWS, -1800)
    m = g.texobj(bw.EAL.load_asset(bw.ROOT + "/Textures/CloudsReal/T_AzrRealMap"))
    ins = [("Map", m), ("W", wp), ("N0", vn)]
    def out(d, field, t):
        return g.custom("島：" + d, "return AzrIsland_Surface(Map, MapSampler, W, N0).%s;" % field, ins, t, include=USH)
    base, nrm = out("底色", "Base", F3), out("法線", "N", F3)
    base = backlit(g, base, vn)
    # 山谷水氣：底色和法線往水氣靠，明暗交給引擎（日落時自然是天色）
    cam = g.node(U.MaterialExpressionCameraPositionWS, -1800)
    bk = back(g, wp, cam)
    va = g.custom("山谷水氣", "return AzrIsland_Vapour(Map, MapSampler, W, Cam) * 1.0 * lerp(0.12, 0.85, smoothstep(0.55, 0.10, SunD.z)) * lerp(1.0, 0.45, smoothstep(-0.15, -0.35, SunD.z));      // 水氣清晨、傍晚濃，中午曬散", [("Map", m), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F1, include=USH)
    bv = g.custom("底色＋水氣", "float Tw = smoothstep(0.02, -0.10, SunD.z) * smoothstep(-0.30, -0.16, SunD.z); return AzrIsland_VapourBase(lerp(B, dot(B, float3(0.2126, 0.7152, 0.0722)) * float3(1.10, 0.92, 0.98), 0.60 * Tw), A);", [("B", base), ("A", va), ("SunD", g.param("SunDirection"))], F3, include=USH)
    g.prop(back_base(g, bv, vn, wp, cam, bk), MP.MP_BASE_COLOR)
    nv = g.custom("法線＋水氣", "return AzrIsland_VapourN(N, W, Cam, A);", [("N", nrm), ("W", wp), ("Cam", cam), ("A", va)], F3, include=USH)
    g.prop(g.custom("逆光：法線", "return AzrIsland_BackN(N, N0, K);", [("N", nv), ("N0", vn), ("K", bk)], F3, include=USH), MP.MP_NORMAL)
    g.prop(out("粗糙度", "Rough", F1), MP.MP_ROUGHNESS)
    g.prop(g.custom("逆光：高光", "return S * (1.0 - 0.9 * K);", [("S", out("高光", "Spec", F1)), ("K", bk)], F1, include=USH), MP.MP_SPECULAR)
    g.prop(day_fill(g, back_glow(g, night(g, back_base(g, base, vn, wp, cam, bk), vn), wp, cam, bk), bv, nv, vn), MP.MP_EMISSIVE_COLOR)


def grove(g):
    wp, vn, uv = g.node(U.MaterialExpressionWorldPosition, -1800), g.node(U.MaterialExpressionVertexNormalWS, -1800), g.node(U.MaterialExpressionTextureCoordinate, -1800)
    base = g.custom("樹：底色", """float n = AzrIsland_Noise(W.xy * 0.01 / 90.0), t = UV.x;
float v = 1.0 - UV.y;      // 匯入 OBJ 時 V 上下顛倒
float3 c = lerp(float3(0.022, 0.040, 0.011), float3(0.058, 0.078, 0.020), saturate(t * 0.7 + n * 0.5 - 0.1));
c = lerp(c, float3(0.085, 0.080, 0.028), 0.5 * smoothstep(0.86, 1.0, t));
return c * lerp(0.16, 1.25, v * v);""", [("W", wp), ("UV", uv)], F3, include=USH)
    base = backlit(g, base, vn)
    m, cam = g.texobj(bw.EAL.load_asset(bw.ROOT + "/Textures/CloudsReal/T_AzrRealMap")), g.node(U.MaterialExpressionCameraPositionWS, -1800)
    bk = back(g, wp, cam)
    va = g.custom("山谷水氣", "return AzrIsland_Vapour(Map, MapSampler, W, Cam) * 0.6 * lerp(0.12, 0.85, smoothstep(0.55, 0.10, SunD.z)) * lerp(1.0, 0.45, smoothstep(-0.15, -0.35, SunD.z));      // 水氣清晨、傍晚濃，中午曬散", [("Map", m), ("W", wp), ("Cam", cam), ("SunD", g.param("SunDirection"))], F1, include=USH)
    bv = g.custom("底色＋水氣", "float Tw = smoothstep(0.02, -0.10, SunD.z) * smoothstep(-0.30, -0.16, SunD.z); return AzrIsland_VapourBase(lerp(B, dot(B, float3(0.2126, 0.7152, 0.0722)) * float3(1.10, 0.92, 0.98), 0.60 * Tw), A);", [("B", base), ("A", va), ("SunD", g.param("SunDirection"))], F3, include=USH)
    g.prop(back_base(g, bv, vn, wp, cam, bk), MP.MP_BASE_COLOR)
    g.prop(g.custom("樹：透光", "return B * float3(0.9, 1.1, 0.45) * (1.0 - 0.6 * K);", [("B", base), ("K", bk)], F3, include=USH), MP.MP_SUBSURFACE_COLOR)
    g.prop(g.custom("樹：粗糙度", "return 0.8;", [], F1, include=USH), MP.MP_ROUGHNESS)
    g.prop(g.custom("樹：高光", "return 0.2 * (1.0 - 0.9 * K);", [("K", bk)], F1, include=USH), MP.MP_SPECULAR)
    g.prop(day_fill(g, back_glow(g, night(g, back_base(g, base, vn, wp, cam, bk), vn), wp, cam, bk), bv, vn, vn), MP.MP_EMISSIVE_COLOR)


def meshes(mat):
    for k in "ABC":
        name = "SM_AzrGrove_" + k
        t = U.AssetImportTask()
        for a, b in (("filename", SRC + "/" + name + ".obj"), ("destination_path", bw.ROOT + "/Meshes"), ("destination_name", name), ("automated", True), ("replace_existing", True), ("save", True)):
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
            for p in ("preserve_area",):      # 遠處的葉團不要越縮越小
                try: ns.set_editor_property(p, True)
                except Exception: pass
            m.set_editor_property("nanite_settings", ns)
        except Exception as e:
            bw.fail("開 Nanite：%s" % e)
        b = m.get_bounds()
        bw.EAL.save_loaded_asset(m)
        bw.log("%s：中心 %s、半徑 %s（cm）" % (name, b.origin, b.box_extent))


def main():
    mpc = bw.EAL.load_asset("/Game/AzrWeather/MPC_AzrWeather")
    material("M_AzrIslandReal", mpc, terrain, blend_mode=U.BlendMode.BLEND_OPAQUE, shading_model=U.MaterialShadingModel.MSM_DEFAULT_LIT, tangent_space_normal=False, used_with_nanite=True)
    meshes(material("M_AzrGrove", mpc, grove, blend_mode=U.BlendMode.BLEND_OPAQUE, shading_model=U.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE, two_sided=True,
                    used_with_nanite=True, used_with_instanced_static_meshes=True))
    bw.log("島與樹完成，失敗 %d 項：%s" % (len(getattr(bw, "FAILS", [])), getattr(bw, "FAILS", [])))


main()
