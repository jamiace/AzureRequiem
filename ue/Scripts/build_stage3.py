# -*- coding: utf-8 -*-
"""第三關地圖：匯入航照、建材質、匯入網格，存成 /Game/AzrWeather/Stage3/DA_AzrStage3。先跑 tools/ue/stage3/export.ts、textures.mjs。
  環境變數：AZR_S3_MESH＝.s3m 和 manifest.json 的資料夾；AZR_S3_PHOTO＝航照 PNG；AZR_S3_ASSETS＝facades.png 等；
           AZR_S3_STEP＝要做哪幾步（T 航照、R 主要道路和樹色、L 路疊在一起處的路燈光圖（street_lamps.py）、M 材質、G 網格、D 資料表，預設全部）；AZR_S3_PART＝k/n 只做第 k 份（分幾個程式跑，省記憶體）；AZR_S3_FALLBACK＝備用網格留幾成（雲端拍圖用 1，出貨用小的）"""
import filecmp, json, os, shutil, struct, sys, zlib
import unreal as U
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weather_content as bw

E = os.environ.get
MESH, PHOTO, ASSETS, STEP = E("AZR_S3_MESH", ""), E("AZR_S3_PHOTO", ""), E("AZR_S3_ASSETS", ""), E("AZR_S3_STEP", "TRLMGD")
PK, PN = [int(x) for x in E("AZR_S3_PART", "0/1").split("/")]
ONLY = [x for x in E("AZR_S3_ONLYMAT", "").split(",") if x]      # 只重建這幾個材質（逗號分開），貼圖用已經匯入的、航照的材質不動：改 .ush 之後試拍用
FALL = float(E("AZR_S3_FALLBACK", "0.02"))
ROOT = bw.ROOT + "/Stage3"
TEX, MAT, MSH = ROOT + "/Photo", ROOT + "/Materials", ROOT + "/Mesh"
A3 = "/Project/AzrWeather/AzrStage3Areas.ush"
S3, V3, HAZE = "/Project/AzrWeather/AzrStage3.ush", "/Project/AzrWeather/AzrStage3Viaduct.ush", "/Project/AzrWeather/AzrHaze.ush"
F1, F2, F3, F4 = (getattr(U.CustomMaterialOutputType, "CMOT_FLOAT%d" % k) for k in (1, 2, 3, 4))
MP, MEL, EAL = U.MaterialProperty, bw.MEL, bw.EAL
KIND_MAT = {"B": "M_S3City", "V": "M_S3Viaduct", "F": "M_S3Flat", "K": "M_S3Flat", "R": "M_S3Road", "W": "M_S3Water", "L": "M_S3Lamp", "U": "M_S3Tunnel", "A": "M_S3Airport"}
CULL_KM = {"R": 9.0, "K": 14.0, "S": 7.0}      # 遠處的街道看航照就好，不畫【提案】
man = json.load(open(MESH + "/manifest.json", encoding="utf-8"))
areas = json.load(open(MESH + "/areas.json", encoding="utf-8"))      # tools/ue/stage3/areas.ts：機場（A）、運動場（S）、台北港鋪面的範圍
man["items"] += areas["items"]; PORT = areas["port"]
photos = sorted({i["photo"] for i in man["items"] if i.get("photo")})


def import_tex(path, dest, name):
    t = U.AssetImportTask()
    for a, b in (("filename", path), ("destination_path", dest), ("destination_name", name), ("replace_existing", True), ("automated", True), ("save", False)):
        t.set_editor_property(a, b)
    bw.AT.import_asset_tasks([t])
    x = EAL.load_asset(dest + "/" + name)
    if x is None: bw.fail("匯入失敗：" + path)
    return x


def photo_px(n):
    """航照原圖的寬（PNG 檔頭）。不能問貼圖物件：串流還沒載進來時它回 32，運動場的線會整個淡掉"""
    with open("%s/%s.png" % (PHOTO, n), "rb") as f: return int.from_bytes(f.read(24)[16:20], "big")


def step_photos():
    """航照：BC1、sRGB、有 mip、可以串流（遠的只留小的那幾層）"""
    for k, n in enumerate(photos):
        if k % PN != PK: continue
        x = import_tex("%s/%s.png" % (PHOTO, n), TEX, "T_S3_" + n)
        if x is None: continue
        for p, v in (("srgb", True), ("compression_settings", U.TextureCompressionSettings.TC_DEFAULT), ("compression_no_alpha", True), ("address_x", U.TextureAddress.TA_CLAMP), ("address_y", U.TextureAddress.TA_CLAMP),
                     ("mip_gen_settings", U.TextureMipGenSettings.TMGS_SIMPLE_AVERAGE), ("lod_group", U.TextureGroup.TEXTUREGROUP_WORLD), ("never_stream", False)):
            bw.setp(x, p, v)
        EAL.save_loaded_asset(x)


def atlas(name, layers, srgb):
    """外牆、屋頂圖集（一張直的長條，每層 128 見方）→ 貼圖陣列"""
    if ONLY: return EAL.load_asset(ROOT + "/City/TA_" + name)
    from_dir = os.path.join(os.environ.get("TMPDIR", "/tmp"), "s3_atlas"); src = []
    for k in range(layers):
        x = import_tex("%s/%s_%02d.png" % (from_dir, name, k), ROOT + "/City/Src", "T_%s_%02d" % (name, k))
        if x is None: return None
        bw.setp(x, "srgb", srgb); bw.setp(x, "compression_settings", U.TextureCompressionSettings.TC_DEFAULT if srgb else U.TextureCompressionSettings.TC_MASKS); bw.setp(x, "mip_gen_settings", U.TextureMipGenSettings.TMGS_SIMPLE_AVERAGE)
        EAL.save_loaded_asset(x); src.append(x)
    a = bw.load_or_create(ROOT + "/City/TA_" + name, U.Texture2DArray, U.Texture2DArrayFactory())
    bw.setp(a, "source_textures", src); bw.setp(a, "srgb", srgb); bw.setp(a, "compression_settings", U.TextureCompressionSettings.TC_DEFAULT if srgb else U.TextureCompressionSettings.TC_MASKS)
    bw.setp(a, "mip_gen_settings", U.TextureMipGenSettings.TMGS_SIMPLE_AVERAGE)
    for p in ("address_x", "address_y"): bw.setp(a, p, U.TextureAddress.TA_WRAP)
    bw.setp(a, "never_stream", True); EAL.save_loaded_asset(a)
    return a


def flat_tex(name, path, comp, mips=False, srgb=False, dest="/City"):
    x = import_tex(path, ROOT + dest, name)
    if x is None: return None
    for p, v in (("srgb", srgb), ("compression_settings", comp), ("mip_gen_settings", U.TextureMipGenSettings.TMGS_SIMPLE_AVERAGE if mips else U.TextureMipGenSettings.TMGS_NO_MIPMAPS), ("never_stream", True), ("address_x", U.TextureAddress.TA_CLAMP), ("address_y", U.TextureAddress.TA_CLAMP)): bw.setp(x, p, v)
    EAL.save_loaded_asset(x); return x


def tex_array(name, comp, folder):
    """<folder>/<name>_0.png、_1.png… 合成一個貼圖陣列 TA_<name>"""
    src = []
    while os.path.exists("%s/%s_%d.png" % (folder, name, len(src))):
        x = flat_tex("T_%s_%d" % (name, len(src)), "%s/%s_%d.png" % (folder, name, len(src)), comp, dest="/City/Src")
        if x is None: return
        src.append(x)
    a = bw.load_or_create(ROOT + "/City/TA_" + name, U.Texture2DArray, U.Texture2DArrayFactory())
    for p, v in (("source_textures", src), ("srgb", False), ("compression_settings", comp), ("mip_gen_settings", U.TextureMipGenSettings.TMGS_NO_MIPMAPS), ("address_x", U.TextureAddress.TA_CLAMP), ("address_y", U.TextureAddress.TA_CLAMP), ("never_stream", True)): bw.setp(a, p, v)
    EAL.save_loaded_asset(a); bw.log("%s：%d 層" % (name, len(src)))
    if len(src) < 2: bw.fail("道路貼圖沒有讀到：" + name)


def step_lampmap():
    """兩條路疊在一起的地方，路燈照在地上的光（tools/ue/stage3/street_lamps.py 和燈位一起算出來）"""
    D = E("AZR_S3_DETAIL", MESH); tex_array("S3_LampMap", U.TextureCompressionSettings.TC_ALPHA, D); flat_tex("T_S3_LampIdx", D + "/S3_LampIdx.png", U.TextureCompressionSettings.TC_VECTOR_DISPLACEMENTMAP)


def step_roads():
    """畫在地面上的主要道路（tools/ue/stage3/roads.py）：距離、標線各一個貼圖陣列（數值不能壓縮），加索引和遠處的縮小版；樹的底色圖"""
    C = U.TextureCompressionSettings
    tex_array("S3_Road", C.TC_GRAYSCALE, MESH); tex_array("S3_Mark", C.TC_VECTOR_DISPLACEMENTMAP, MESH)
    flat_tex("T_S3_RoadIdx", MESH + "/S3_RoadIdx.png", C.TC_VECTOR_DISPLACEMENTMAP); flat_tex("T_S3_RoadFar", MESH + "/S3_RoadFar.png", C.TC_ALPHA, True); flat_tex("T_S3_Port", MESH + "/S3_Port.png", C.TC_VECTOR_DISPLACEMENTMAP); flat_tex("T_S3_Containers", MESH + "/S3_Containers.png", C.TC_VECTOR_DISPLACEMENTMAP, True); flat_tex("T_S3_Signs", MESH + "/S3_Signs.png", C.TC_DEFAULT, True, True); flat_tex("T_S3_River", ASSETS + "/river_tint.png", C.TC_GRAYSCALE); flat_tex("T_S3_TreeColor", MESH + "/S3_TreeColor.png", C.TC_DEFAULT, True, True)


def material(name, build, broken=False, **props):
    if ONLY and name not in ONLY: return EAL.load_asset(MAT + "/" + name)
    m = bw.load_or_create(MAT + "/" + name, U.Material, U.MaterialFactoryNew()); MEL.delete_all_material_expressions(m)
    for k, v in dict(dict(used_with_nanite=True, tangent_space_normal=False), **props).items(): bw.setp(m, k, v)
    g = bw.Graph(m, EAL.load_asset("/Game/AzrWeather/MPC_AzrWeather")); g.broken = broken; build(g)
    for e in (MEL.recompile_material(m) or []): bw.fail("材質編譯錯誤 %s：%s" % (name, e))
    EAL.save_loaded_asset(m)
    return m


def uv(g, k):
    e = g.node(U.MaterialExpressionTextureCoordinate, -1900); bw.setp(e, "coordinate_index", k); return e


def lights(g, mpc3, n="S3Lights"):
    e = g.node(U.MaterialExpressionCollectionParameter, -1900); bw.setp(e, "collection", mpc3); bw.setp(e, "parameter_name", n); return e


def night_spec(g, day=0.2):
    """路面的反光：白天照舊；月亮出來以後收到 0。斜斜看出去，月光在路面上反成整片灰白，路燈的光圈都被蓋掉（12-31 驗收量到）"""
    return g.custom("路面反光：夜裡收掉", "return %.3f * smoothstep(-0.12, -0.02, SunD.z);" % day, [("SunD", g.param("SunDirection"))], F1)


def finish(g, base, rough=0.9, spec=0.2, glow=None, n=None, keep=None, screen=None):
    """底色、法線、粗糙；夜裡的環境光和第一關的島同一條式子（build_island_real.py 的 night）。keep：外面的光留幾成；glow：燈光，1＝畫面剛好白（網頁的單位；不換算的話夜裡整個畫面會死白）；screen：直接指定螢幕上的亮度（隧道裡）"""
    n = n or g.node(U.MaterialExpressionVertexNormalWS, -1800)
    nl = g.custom("夜間環境光", "float K = 1.0 - exp(-length(W - Cam) * 0.01 * NA.w); float Tw = smoothstep(-0.26, -0.12, SunD.z); float3 Bn = lerp(Base, dot(Base, float3(0.2126, 0.7152, 0.0722)), 0.55 * Tw) * lerp(1.0, 0.42, Tw); return lerp(AzrHaze_WebGroundAmbient(Bn, N, Sky, Ground), NA.rgb * lerp(float3(3.4, 3.4, 3.4), float3(1.75, 0.80, 0.85), Tw), K)%s;" % (" + Glow * View.OneOverPreExposure" if glow else ""),
                  [("W", g.node(U.MaterialExpressionWorldPosition, -1800)), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800)), ("NA", g.param("CloudNightAmbient")), ("SunD", g.param("SunDirection")), ("Base", base), ("N", n), ("Sky", g.param("GroundWebAmbientSky")), ("Ground", g.param("GroundWebAmbientGround"))] + ([("Glow", glow)] if glow else []), F3, include=[HAZE, S3])
    nl = g.custom("影子裡的天光", "return E + AzrS3_ShadeFill(B, N, MaterialExpressionSkyAtmosphereLightIlluminanceOnGround(Parameters, 0), SunD.z, R.a) + AzrS3_NightFill(B, N, SunD, K);", [("E", nl), ("B", base), ("N", n), ("SunD", g.param("SunDirection")), ("R", (lights(g, EAL.load_asset(ROOT + "/MPC_AzrStage3")), "")), ("K", g.param("SkyIslandFill"))], F3, include=S3)
    if keep: nl = g.custom("隧道裡", "return E * K + S * View.OneOverPreExposure;", [("E", nl), ("K", keep), ("S", screen)], F3); base = g.custom("隧道裡照不到外面", "return B * K;", [("B", base), ("K", keep)], F3)
    g.prop(base, MP.MP_BASE_COLOR); g.prop(n, MP.MP_NORMAL); g.prop(nl, MP.MP_EMISSIVE_COLOR)
    if keep: spec = g.custom("隧道裡照不到外面的反光", "return S * K;", [("S", night_spec(g, spec)), ("K", keep)], F1)      # 月光、陽光照不進隧道，反光也要跟著收掉，不然夜裡半邊路面泛白（12-30 驗收量到）
    for v, p in ((rough, MP.MP_ROUGHNESS), (spec, MP.MP_SPECULAR)):
        g.prop(g.custom("數值", "return %.3f;" % v, [], F1) if isinstance(v, float) else v, p)


def DP(g):      # 這一點離鏡頭幾公尺
    return ("Dp", g.custom("離鏡頭幾公尺", "return D * 0.01;", [("D", g.node(U.MaterialExpressionPixelDepth, -1900))], F1))


def pick(g, c, name, t): return g.custom("取" + name, "return X;", [("X", (c, name))], t)


def no_state():
    """狀態貼圖的預設值（全 0＝沒有打壞）。遊戲裡第一次打壞時換成真的那張"""
    f = os.path.join(os.environ.get("TMPDIR", "/tmp"), "s3_nostate.png"); ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    open(f, "wb").write(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 6, 0, 0, 0)) + ch(b"IDAT", zlib.compress((b"\0" + b"\0" * 16) * 4)) + ch(b"IEND", b""))
    x = import_tex(f, ROOT + "/City", "T_S3NoState")
    for p, v in (("srgb", False), ("compression_settings", U.TextureCompressionSettings.TC_VECTOR_DISPLACEMENTMAP), ("mip_gen_settings", U.TextureMipGenSettings.TMGS_NO_MIPMAPS), ("never_stream", True)): bw.setp(x, p, v)
    EAL.save_loaded_asset(x); return x


def base_param(g):
    e = g.node(U.MaterialExpressionScalarParameter, -1900); bw.setp(e, "parameter_name", "StateBase"); bw.setp(e, "default_value", 0.0); return e


FALL_PROPS = dict(max_world_position_offset_displacement=30000.0)      # 最多往下壓 300 m（Nanite 挑要畫哪幾塊時要知道）
NIGHT = "smoothstep(0.02, -0.08, SunD.z)"      # 太陽下山後窗戶才亮


def step_materials():
    mpc3 = bw.load_or_create(ROOT + "/MPC_AzrStage3", U.MaterialParameterCollection, U.MaterialParameterCollectionFactoryNew())
    ps = list(mpc3.get_editor_property("vector_parameters")); have = [str(p.get_editor_property("parameter_name")) for p in ps]
    for n, v in (("S3Lights", (1, 1, 0, 0.3)), ("S3Eye", (1, 0, 0, 0))):      # S3Eye.r：白天從外面看隧道裡，燈亮著的牆面剩幾成（眼睛還沒適應暗處）
        if n in have: continue
        p = U.CollectionVectorParameter(); p.set_editor_property("parameter_name", n); p.set_editor_property("default_value", U.LinearColor(*v)); ps.append(p)
    if len(ps) > len(have): bw.setp(mpc3, "vector_parameters", ps); EAL.save_loaded_asset(mpc3)
    nos = EAL.load_asset(ROOT + "/City/T_S3NoState") if ONLY else no_state()
    white = EAL.load_asset(TEX + "/T_S3_" + photos[0]) if photos else None
    fac, facm, roof = atlas("facades", 19, True), atlas("facades_mask", 19, False), atlas("roofs", 8, True)
    wp = lambda g: g.node(U.MaterialExpressionWorldPosition, -1800)

    def vc(g):
        e = g.node(U.MaterialExpressionVertexColor, -1900)
        return [("VC", (e, "")), ("VA", (e, "A"))]

    PORTBOX = "float4(%.1f, %.1f, %.1f, %.1f)" % (PORT["x0"], PORT["z0"], PORT["w"], PORT["h"])

    def sports(g):      # 運動場：底色和底下的地面同一個算法、同一張航照，花樣只加比航照細的部分
        t = g.node(U.MaterialExpressionTextureObjectParameter, -1500); bw.setp(t, "parameter_name", "Photo"); bw.setp(t, "texture", white); bw.setp(t, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_COLOR)
        b = g.node(U.MaterialExpressionVectorParameter, -1500); bw.setp(b, "parameter_name", "PhotoBox"); bw.setp(b, "default_value", U.LinearColor(0, 0, 4096, 1))
        c = g.custom("運動場", "float3 P = Ph.Sample(PhSampler, (AzrS3_Web(W).xz - Bx.xy) / Bx.z).rgb; float3 C = AzrS3_Ground(P, float4(1, 1, 1, 0), W); return AzrA3_Sports(C, A, B, D.x, D.y, VC, W, Tx);",
                     [("Ph", t), ("Bx", (b, "")), ("Tx", (b, "A")), ("A", uv(g, 0)), ("B", uv(g, 1)), ("D", uv(g, 2)), ("W", wp(g)), vc(g)[0]], F3, include=[S3, A3])
        finish(g, c, spec=0.1)

    def airport(g):
        c = g.custom("機場", "float3 Gl; float3 C = AzrA3_Airport(float4(A, B), D.x, AzrS3_Web(W), S3L.z, Gl) * AZR_S3_CITY; Glow = Gl; return C;", [("A", uv(g, 0)), ("B", uv(g, 1)), ("D", uv(g, 2)), ("W", wp(g)), ("S3L", (lights(g, mpc3), ""))], F3, include=[S3, A3], outputs=[("Glow", F3)])
        finish(g, c, 0.85, night_spec(g), pick(g, c, "Glow", F3))

    def ground(g):
        t = g.node(U.MaterialExpressionTextureSampleParameter2D, -1500); bw.setp(t, "parameter_name", "Photo"); bw.setp(t, "texture", white); bw.setp(t, "sampler_type", U.MaterialSamplerType.SAMPLERTYPE_COLOR); g.connect(uv(g, 0), "", t, ["UVs", "Coordinates", ""])
        tx = lambda n: g.texobj(EAL.load_asset(ROOT + "/City/" + n))
        c = g.custom("地面", "float3 Gl; float3 C = AzrS3_Ground(P, float4(AzrS3_Lin(VC.rgb), VA), W); C = AzrS3_MainRoad(C, W, S3L.z, Idx, Far, FarSampler, Rd, RdSampler, Mk, MkSampler, Dp, Gl); C = AzrA3_PortGround(C, W, %s, Pt, PtSampler, S3L.z, Gl); Glow = Gl; return C;" % PORTBOX,
                     [("P", (t, "RGB")), ("W", wp(g)), vc(g)[0], vc(g)[1], ("S3L", (lights(g, mpc3), "")), ("Idx", tx("T_S3_RoadIdx")), ("Far", tx("T_S3_RoadFar")), ("Rd", tx("TA_S3_Road")), ("Mk", tx("TA_S3_Mark")), ("Pt", tx("T_S3_Port")), DP(g)], F3, include=[S3, A3], outputs=[("Glow", F3)])
        finish(g, c, spec=night_spec(g, 0.1), glow=pick(g, c, "Glow", F3))      # 逆光斜看時遠處的山不要發白

    # 建築、高架各兩份：完好的那份不讀狀態（和原本一樣快）；打壞的那一塊才換成 …Broken（燒黑、瓦礫色、熄燈、往下倒）
    def city(g):
        L = lights(g, mpc3)
        c = g.custom("建築", "float3 Gl; float Gs; float3 C = AzrS3_City(A, B.x, B.y, D.x, D.y, AzrS3_Lin(VC.rgb), W, Cam, N, S3L.xy, %s, Far, FarSampler, Fac, FacSampler, FacM, FacMSampler, Roof, RoofSampler, Gl, Gs); %s Glow = Gl * (1.0 - St.x) * (1.0 - 0.7 * St.y); Glass = Gs * (1.0 - max(St.x, St.y)); return AzrS3_Broken(C, St, float3(0.3, 0.285, 0.265), W);" % (NIGHT, "float2 St = AzrS3_State(State, Base + D.y - 1.0);" if g.broken else "float2 St = 0.0;"),
                     [("A", uv(g, 0)), ("B", uv(g, 1)), ("D", uv(g, 2)), ("W", wp(g)), ("S3L", (L, "")), ("SunD", g.param("SunDirection")), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800)), ("N", g.node(U.MaterialExpressionVertexNormalWS, -1800)), ("Far", g.texobj(EAL.load_asset(ROOT + "/City/T_S3_RoadFar"))), ("Fac", g.texobj(fac)), ("FacM", g.texobj(facm)), ("Roof", g.texobj(roof)), vc(g)[0]] + ([("State", g.texparam(nos, "State")), ("Base", base_param(g))] if g.broken else []), F3, include=S3, outputs=[("Glow", F3), ("Glass", F1)])
        gs = pick(g, c, "Glass", F1)
        finish(g, c, g.custom("粗糙：玻璃", "return lerp(0.85, 0.25, G);", [("G", gs)], F1), g.custom("高光：玻璃", "return lerp(0.2, 0.5, G);", [("G", gs)], F1), pick(g, c, "Glow", F3))
        if not g.broken: return
        g.prop(g.custom("倒塌", "float I = Base + D.y - 1.0; return AzrS3_Fall(AzrS3_State(State, I).x, A.y, I, W);", [("A", uv(g, 0)), ("D", uv(g, 2)), ("W", wp(g)), ("State", g.texparam(nos, "State")), ("Base", base_param(g))], F3, include=S3), MP.MP_WORLD_POSITION_OFFSET)

    def viaduct(g):      # 頂點色 A：台64 匝道落地的地方柏油要多像街道（街道不乘 AZR_S3_CITY，高架有乘，直接接會差一截）
        L = lights(g, mpc3)
        c = g.custom("高架", "float4 Le; float We; float3 C = AzrV3_Color(A, floor(B.x + 0.5) + B.y, AzrS3_Web(W), S3L.z, Le, We) * AZR_S3_CITY; %s C = AzrS3_Broken(C, St, float3(0.22, 0.21, 0.2), W); Le *= 1.0 - St.x; We *= (1.0 - St.x) * (1.0 - 0.7 * St.y); Glow = AzrS3_LampLit(C / AZR_S3_CITY, Le.x, 1.0) + float3(1.0, 0.8, 0.52) * We * 1.35 * S3L.z; return C * lerp(1.0, 1.0 / AZR_S3_CITY, VA);" % ("float2 St = AzrS3_RegionState(State, D.x);" if g.broken else "float2 St = 0.0;"),
                     [("A", uv(g, 0)), ("B", uv(g, 1)), ("D", uv(g, 2)), ("W", wp(g)), ("S3L", (L, "")), ("VA", (g.node(U.MaterialExpressionVertexColor, -1900), "A"))] + ([("State", g.texparam(nos, "State"))] if g.broken else []), F3, include=[S3, V3], outputs=[("Glow", F3)])
        finish(g, c, 0.85, night_spec(g), pick(g, c, "Glow", F3))
        if not g.broken: return
        g.prop(g.custom("倒塌", "float K = AzrS3_RegionState(State, D.x).x; return D.x < -0.5 ? AzrS3_CableFall(K, D.y, W) : AzrS3_Fall(K, D.y, D.x, W);", [("D", uv(g, 2)), ("W", wp(g)), ("State", g.texparam(nos, "State"))], F3, include=S3), MP.MP_WORLD_POSITION_OFFSET)

    def tunnel(g):
        v = g.node(U.MaterialExpressionVertexColor, -1900); n = g.node(U.MaterialExpressionVertexNormalWS, -1800)
        c = g.custom("隧道", "if (B.x > 49.5) { Keep = 1.0; Screen = 0.0; return AzrS3_PortalPaint(A, B, Texture2DSample(Sg, SgSampler, A).rgb, S3L.z, N.z, Screen); } float3 Te; float2 Sp; float On = step(0.5, VC.b); float3 L = float3(D, B.y); float3 C = AzrV3_TunnelColor(A, B.x, AzrS3_Web(W), float4(L, On), 0.0, Te, Sp); Keep = 1.0; Screen = 0.0; if (On > 0.5) { float K; Screen = AzrS3_TunnelLight(C, N, normalize(Cam - W), (Cam - W) * 0.01, L, AzrS3_Lin(VC.rgb).rg * 2.0 - 1.0, VA * 64.0, Sp, %s, K) * Eye.r + Te * sqrt(Eye.r); Keep = K; } return C;" % NIGHT,
                     [("A", uv(g, 0)), ("B", uv(g, 1)), ("D", uv(g, 2)), ("W", wp(g)), ("Cam", g.node(U.MaterialExpressionCameraPositionWS, -1800)), ("N", n), ("SunD", g.param("SunDirection")), ("VC", (v, "")), ("VA", (v, "A")), ("S3L", (lights(g, mpc3), "")), ("Eye", (lights(g, mpc3, "S3Eye"), "")), ("Sg", g.texobj(EAL.load_asset(ROOT + "/City/T_S3_Signs")))], F3, include=[S3, V3], outputs=[("Keep", F1), ("Screen", F3)])
        finish(g, c, 0.7, 0.2, keep=pick(g, c, "Keep", F1), screen=pick(g, c, "Screen", F3))

    def flat(g):
        tx = lambda n: g.texobj(EAL.load_asset(ROOT + "/City/" + n))
        c = g.custom("頂點色、貨櫃", "Glow = 0.0; if (D.x < 0.5) return AzrS3_Lin(VC.rgb) * AZR_S3_CITY; float3 C = AzrA3_Container(float4(A, B), Ct, CtSampler) * AZR_S3_CITY; float4 m = S3L.z > 0.0 ? AzrA3_PortMap(AzrS3_Web(W).xz, %s, Pt, PtSampler) : 0.0; Glow = C * float3(1.0, 0.92, 0.8) * (m.b * 2.8 + m.a * 1.8) * S3L.z * AZR_S3_LAMPK; return C;" % PORTBOX,
                     [vc(g)[0], ("A", uv(g, 0)), ("B", uv(g, 1)), ("D", uv(g, 2)), ("W", wp(g)), ("S3L", (lights(g, mpc3), "")), ("Ct", tx("T_S3_Containers")), ("Pt", tx("T_S3_Port"))], F3, include=[S3, A3], outputs=[("Glow", F3)])
        finish(g, c, 0.8, 0.25, pick(g, c, "Glow", F3))

    def road(g):
        tx = lambda n: g.texobj(EAL.load_asset(ROOT + "/City/" + n))
        L = lights(g, mpc3)
        c = g.custom("街道", "float3 Gl; float3 C = AzrS3_Road(A, float3(B, D.x), W, S3L.z, LI, LM, LMSampler, Dp, Gl); Glow = Gl; return C;", [("A", uv(g, 0)), ("B", uv(g, 1)), ("D", uv(g, 2)), ("W", wp(g)), ("S3L", (L, "")), ("LI", tx("T_S3_LampIdx")), ("LM", tx("TA_S3_LampMap")), DP(g)], F3, include=S3, outputs=[("Glow", F3)])
        finish(g, c, 0.85, night_spec(g), pick(g, c, "Glow", F3))

    def water(g):      # 河的上游段、埤塘：深濁綠（導演：河水深濁綠）
        finish(g, g.custom("濁水", "return AZR_S3_RIVER * 0.75;", [], F3, include=S3), 0.2, 0.2, n=g.custom("水面朝上", "return float3(0.0, 0.0, 1.0);", [], F3))      # 天空的倒影壓低：網頁版河面的反射有上限，不會白白一片；法線固定朝上：格子邊緣的法線歪掉會反出白色細線

    gm = material("M_S3Ground", ground, two_sided=False); sm = material("M_S3Sports", sports, two_sided=True); material("M_S3Airport", airport, two_sided=True)
    material("M_S3City", city); material("M_S3Viaduct", viaduct, two_sided=True); material("M_S3CityBroken", city, True, **FALL_PROPS); material("M_S3ViaductBroken", viaduct, True, two_sided=True, **FALL_PROPS); material("M_S3Tunnel", tunnel, two_sided=True); material("M_S3Flat", flat, two_sided=True); material("M_S3Road", road, two_sided=True); material("M_S3Water", water, two_sided=True)
    def lamp(g):      # 吊車燈頭：夜裡才亮（網頁版 craneLamps）
        c = g.custom("燈色", "return AzrS3_Lin(VC.rgb);", [vc(g)[0]], F3, include=S3); finish(g, c, 0.6, 0.2, g.custom("燈頭", "return C * 2.6 * S3L.z;", [("C", c), ("S3L", (lights(g, mpc3), ""))], F3))
    material("M_S3Lamp", lamp)
    if ONLY: return
    for n in photos:
        mi = bw.load_or_create(MAT + "/MI_S3_" + n, U.MaterialInstanceConstant, U.MaterialInstanceConstantFactoryNew()); MEL.set_material_instance_parent(mi, gm)
        x = EAL.load_asset(TEX + "/T_S3_" + n)
        if x is None or not MEL.set_material_instance_texture_parameter_value(mi, "Photo", x): bw.fail("航照沒有設進材質：" + n)
        MEL.update_material_instance(mi); EAL.save_loaded_asset(mi)
        q = next((i for i in areas["items"] if i.get("photo") == n), None)
        if q is None: continue
        mi = bw.load_or_create(MAT + "/MI_S3S_" + n, U.MaterialInstanceConstant, U.MaterialInstanceConstantFactoryNew()); MEL.set_material_instance_parent(mi, sm); MEL.set_material_instance_texture_parameter_value(mi, "Photo", x)
        MEL.set_material_instance_vector_parameter_value(mi, "PhotoBox", U.LinearColor(q["box"][0], q["box"][1], q["box"][2], q["box"][2] / photo_px(n) / 2)); MEL.update_material_instance(mi); EAL.save_loaded_asset(mi)      # a＝航照一格幾公尺（真實，地圖是 2 倍大）


def same(n):
    """AZR_S3_OLD＝上次匯入用的資料夾：檔案一樣、資產也在，就不用再匯入"""
    a, b = "%s/%s.s3m" % (E("AZR_S3_OLD", ""), n), "%s/%s.s3m" % (MESH, n)
    return bool(E("AZR_S3_OLD")) and os.path.exists(a) and filecmp.cmp(a, b, False) and EAL.does_asset_exist("%s/SM_%s" % (MSH, n))


def step_meshes():
    todo = [i for i in man["items"] if not same(i["name"])]; bw.log("要匯入 %d／%d 塊" % (len(todo), len(man["items"])))
    for k, i in enumerate(todo):
        if k % PN != PK: continue
        m = EAL.load_asset(MAT + "/" + (("MI_S3S_" if i["kind"] == "S" else "MI_S3_") + i["photo"] if i.get("photo") else KIND_MAT.get(i["kind"], "M_S3Flat")))
        if m is None: bw.fail("沒有材質：" + i["name"])
        if U.AzrStage3Data.import_mesh("%s/%s.s3m" % (MESH, i["name"]), "%s/SM_%s" % (MSH, i["name"]), m, FALL) is None: bw.fail("匯入網格失敗：" + i["name"])
        if k % 8 == 0: U.SystemLibrary.collect_garbage()


def step_data():
    f = U.DataAssetFactory(); f.set_editor_property("data_asset_class", U.AzrStage3Data)
    d = bw.load_or_create(ROOT + "/DA_AzrStage3", U.AzrStage3Data, f); out = []
    for i in man["items"]:
        s = EAL.load_asset("%s/SM_%s" % (MSH, i["name"]))
        if s is None: bw.fail("少一塊網格：" + i["name"]); continue
        e = U.AzrStage3Item(); e.set_editor_property("mesh", s); e.set_editor_property("location_cm", U.Vector(-i["cz"] * 100.0, i["cx"] * 100.0, 0.0)); e.set_editor_property("kind", i["kind"]); e.set_editor_property("cull_cm", CULL_KM.get(i["kind"], 0.0) * 1e5); out.append(e)
    d.set_editor_property("items", out); d.set_editor_property("city_broken", EAL.load_asset(MAT + "/M_S3CityBroken")); d.set_editor_property("viaduct_broken", EAL.load_asset(MAT + "/M_S3ViaductBroken")); d.set_editor_property("params", EAL.load_asset(ROOT + "/MPC_AzrStage3")); EAL.save_loaded_asset(d, False)
    dst = U.Paths.convert_relative_path_to_full(U.Paths.project_content_dir()) + "AzrWeather/Stage3Data"; os.makedirs(dst, exist_ok=True); [shutil.copy(MESH + "/" + f, dst) for f in ("stage3_height.bin", "stage3_height_far.bin", "stage3_roofs.bin", "stage3_solid.bin", "stage3_trees.bin")]
    bw.log("第三關資料表：%d 塊" % len(out))


for c, fn in (("T", step_photos), ("R", step_roads), ("L", step_lampmap), ("M", step_materials), ("G", step_meshes), ("D", step_data)):
    if c in STEP: fn()
F = getattr(bw, "FAILS", [])
bw.log("第三關 %s（%d/%d）完成，失敗 %d 項：%s" % (STEP, PK, PN, len(F), F))
