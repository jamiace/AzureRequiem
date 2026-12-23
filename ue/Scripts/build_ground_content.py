# -*- coding: utf-8 -*-
"""天氣實驗室的地面參考資產（海面材質、島嶼地形材質、MPC 參數、放進 WeatherLab 關卡）。

用法（ROG，無介面）：
  UnrealEditor-Cmd.exe <repo>/ue/AzureRequiem.uproject -run=pythonscript -script=<repo>/ue/Scripts/build_ground_content.py
也可以在編輯器的 Python 主控台執行同一個檔案（關卡那一步在無介面模式若失敗，請改在編輯器裡跑）。

做的事（重跑安全：材質整張圖重建、MPC 只補缺的參數不刪任何參數、關卡裡已經有的演員不重複放）：
  1. /Game/AzrWeather/MPC_AzrWeather：沒有就建；補上海面材質會讀的 Ocean* 參數（已存在的不動）
  2. /Game/AzrWeather/Materials/M_AzrOcean：Single Layer Water（找不到這個著色模型就退回 Default Lit），
     每個輸出一個 Custom 節點，呼叫 /Project/AzrWeather/AzrOcean.ush（ue/Shaders/AzrOcean.ush）
  3. /Game/AzrWeather/Materials/M_AzrIslandTerrain：頂點色（sRGB）→ 線性 → Base Color
  4. /Game/AzrWeather/Maps/WeatherLab 存在的話：放一個 AAzrIslandActor、一個 AAzrOceanActor（已有就只更新材質欄位）

未實測：整個腳本還沒在 UE 5.9 跑過（雲端沒有 UE）。不確定的 API 都有防護，失敗會印「【失敗】」並繼續。
"""
import unreal

MPC_DIR = "/Game/AzrWeather"
MPC_NAME = "MPC_AzrWeather"
MPC_PATH = MPC_DIR + "/" + MPC_NAME
MAT_DIR = "/Game/AzrWeather/Materials"
OCEAN_MAT = MAT_DIR + "/M_AzrOcean"
TERRAIN_MAT = MAT_DIR + "/M_AzrIslandTerrain"
MAP_PATH = "/Game/AzrWeather/Maps/WeatherLab"
OCEAN_USH = "/Project/AzrWeather/AzrOcean.ush"
HAZE_USH = "/Project/AzrWeather/AzrHaze.ush"

# 海面材質會讀的 MPC 參數（缺的才補；預設值說明見 ue/Shaders/README_ocean.md）
#   前半段是總表 AzrWeatherParamTable.h 已有的（導演程式每格寫入；這裡的預設值照總表），後半段是海面演員每格寫的／海面專用的【提案】
OCEAN_SCALARS = [
    ("OceanWaveHeightM", 1.0), ("OceanWaveLengthM", 60.0), ("OceanWaveDir", 270.0), ("OceanChoppiness", 0.6),
    ("OceanRoughness", 0.05), ("OceanFoam", 0.2), ("OceanReflection", 1.0),
    ("OceanGrid", 1.0), ("OceanGridFineKm", 1.0), ("OceanGridCoarseKm", 10.0), ("CloudWindSpeedMS", 7.0),
    # 海面專用（總表沒有）
    ("OceanTimeSec", 0.0), ("OceanTimeScale", 1.0), ("OceanDisplaceRangeM", 1584.0),
    ("OceanNormalStrength", 1.0), ("OceanGridBrightness", 1.0), ("OceanPhaseG", 0.3),
    # 2026-12-22 第四輪：網格照網頁畫（只走 Emissive、顏色 hex/255 原樣、亮度 1）；0＝第三輪的舊畫法（進底色與 Opacity、線性色、亮度 0.5）
    ("OceanGridWeb", 1.0),
    # 2026-12-22 第五輪（總表／導演算的也有，這裡列出來是讓只跑海面腳本時 MPC 也補得到）：
    #   海面照網頁雲預覽器（黑海）、場景大氣透視照網頁的線性混合與它要的 s、g
    ("OceanWebPreview", 0.0), ("SkyAerialLinearFix", 0.0), ("SkyAerialScaleUE", 0.238), ("SkyAerialWebGain", 0.238),
]
# 已經建好的 MPC 裡預設值要換新的參數：(名稱, 舊預設, 新預設)。只在目前的預設值還是舊值時才換（導演自己改過的不動）。
#   build_weather_content.py 先跑、會照這份清單換（它從這個檔讀，見那邊的 _ground_mpc_lists），這裡再檢查一次
MPC_DEFAULT_MIGRATIONS = [("OceanGridBrightness", 0.5, 1.0)]
OCEAN_VECTORS = [
    ("OceanDeepColor", (0.012, 0.093, 0.223, 1.0)),            # 網頁版海水色 #1d5682 的線性值（一般材質退路用）
    ("OceanPackWave", (1.0, 60.0, 270.0, 7.0)),                # 演員每格寫：浪高、最長波長、浪的來向、風速
    ("OceanPackShape", (0.6, 1.0, 0.05, 0.2)),                 # 演員每格寫：尖銳度、法線強度、最小粗糙度、白浪
    ("OceanPackGrid", (1.0, 1.0, 10.0, 0.5)),                  # 演員每格寫：網格開關、細線 km、粗線 km、亮度
    ("OceanGridOrigin", (0.0, 0.0, 0.0, 0.0)),                 # 演員每格寫：網格原點（公分）
    ("OceanSnapDeltaCm", (0.0, 0.0, 0.0, 0.0)),                # 演員每格寫：這一格海面跟著鏡頭跳了多少（公分；沒跳＝0），給 Previous Frame Switch
    ("OceanAbsorption", (0.0033, 0.0016, 0.0011, 0.0)),        # UE 文件的範例值（單位見 README）
    ("OceanScattering", (0.00004, 0.000164, 0.000316, 0.0)),   # 依網頁版海水色反推（見 README）
    ("OceanFoamColor", (0.8, 0.84, 0.88, 1.0)),                # 網頁版 uFoamCol
]

MEL = unreal.MaterialEditingLibrary
EAL = unreal.EditorAssetLibrary
AT = unreal.AssetToolsHelpers.get_asset_tools()
ALWAYS = getattr(unreal, "PropertyAccessChangeNotifyMode", None)


def log(msg):
    unreal.log("[build_ground_content] " + msg)


def fail(msg):
    unreal.log_warning("[build_ground_content]【失敗】" + msg)


def setp(obj, name, value):
    """set_editor_property 並觸發 PostEditChange（MPC、Custom 節點、Collection Parameter 需要）"""
    if ALWAYS is not None:
        obj.set_editor_property(name, value, ALWAYS.ALWAYS)
    else:
        obj.set_editor_property(name, value)


def load_or_create(path, cls, factory):
    if EAL.does_asset_exist(path):
        a = EAL.load_asset(path)
        if a is not None:
            return a
    d, n = path.rsplit("/", 1)
    EAL.make_directory(d)
    return AT.create_asset(n, d, cls, factory)


# ------------------------------------------------------------------ 1. MPC
def ensure_mpc():
    mpc = load_or_create(MPC_PATH, unreal.MaterialParameterCollection, unreal.MaterialParameterCollectionFactoryNew())
    if mpc is None:
        fail("建不出 " + MPC_PATH)
        return None
    scal = list(mpc.get_editor_property("scalar_parameters"))
    vec = list(mpc.get_editor_property("vector_parameters"))
    have_s = set(str(p.get_editor_property("parameter_name")) for p in scal)
    have_v = set(str(p.get_editor_property("parameter_name")) for p in vec)
    add_s, add_v = [], []
    migrated = []
    for prm in scal:
        nm = str(prm.get_editor_property("parameter_name"))
        for mn, old, new in MPC_DEFAULT_MIGRATIONS:
            if nm == mn and abs(float(prm.get_editor_property("default_value")) - old) < 1e-6:
                prm.set_editor_property("default_value", float(new))
                migrated.append(nm)
    if migrated:
        setp(mpc, "scalar_parameters", scal)
        log("MPC 預設值換新：%s" % migrated)
    for n, v in OCEAN_SCALARS:
        if n in have_s:
            continue
        p = unreal.CollectionScalarParameter()
        p.set_editor_property("parameter_name", n)
        p.set_editor_property("default_value", float(v))
        scal.append(p)
        add_s.append(n)
    for n, v in OCEAN_VECTORS:
        if n in have_v:
            continue
        p = unreal.CollectionVectorParameter()
        p.set_editor_property("parameter_name", n)
        p.set_editor_property("default_value", unreal.LinearColor(*v))
        vec.append(p)
        add_v.append(n)
    if add_s:
        setp(mpc, "scalar_parameters", scal)
    if add_v:
        setp(mpc, "vector_parameters", vec)
    EAL.save_loaded_asset(mpc)
    log("MPC：補上純量 %s、向量 %s" % (add_s or "（無）", add_v or "（無）"))
    return mpc


# ------------------------------------------------------------------ 材質小工具
class Graph(object):
    def __init__(self, mat, mpc):
        self.mat, self.mpc, self.y = mat, mpc, 0
        self.params = {}

    def node(self, cls, x=-1200, y=None):
        if y is None:
            y = self.y
            self.y += 140
        return MEL.create_material_expression(self.mat, cls, x, y)

    def param(self, name, rgb=False):
        """MPC 參數節點（同名只建一次）；rgb=True 再接一個只取 RGB 的遮罩"""
        key = (name, rgb)
        if key in self.params:
            return self.params[key]
        e = self.node(unreal.MaterialExpressionCollectionParameter, -1800)
        setp(e, "collection", self.mpc)
        setp(e, "parameter_name", name)
        if rgb:
            m = self.node(unreal.MaterialExpressionComponentMask, -1600)
            for c, on in (("r", True), ("g", True), ("b", True), ("a", False)):
                m.set_editor_property(c, on)
            self.connect(e, "", m, "")
            e = m
        self.params[key] = e
        return e

    def const(self, v):
        e = self.node(unreal.MaterialExpressionConstant, -1600)
        e.set_editor_property("r", float(v))
        return e

    def connect(self, a, out, b, inp):
        names = inp if isinstance(inp, (list, tuple)) else [inp]
        for n in names:
            if MEL.connect_material_expressions(a, out, b, n):
                return True
        fail("接不上 %s → %s.%s" % (a.get_name(), b.get_name(), names))
        return False

    def custom(self, desc, code, inputs, out_type, include=OCEAN_USH):
        c = self.node(unreal.MaterialExpressionCustom, -700)
        setp(c, "description", desc)
        setp(c, "code", code)
        setp(c, "output_type", out_type)
        ins = []
        for n, _ in inputs:
            ci = unreal.CustomInput()
            ci.set_editor_property("input_name", n)
            ins.append(ci)
        setp(c, "inputs", ins)
        if include:
            setp(c, "include_file_paths", [include])
        for n, src in inputs:
            self.connect(src, "", c, n)
        return c

    def prop(self, e, prop, out=""):
        if not MEL.connect_material_property(e, out, prop):
            fail("接不上材質輸出 %s" % prop)


def fresh_material(path):
    mat = load_or_create(path, unreal.Material, unreal.MaterialFactoryNew())
    if mat is None:
        fail("建不出 " + path)
        return None
    MEL.delete_all_material_expressions(mat)
    return mat


# ------------------------------------------------------------------ 遠景薄霧（網頁 DIST_HAZE；ue/Shaders/AzrHaze.ush）
def haze_nodes(g, wp, cam, camrel):
    """回傳 (m 節點（float3，乘在底色上）, Emissive 節點（float3，加上去）, 說明)。
    SkyHazeParams.x（k）＝0（面板 SkyDistHaze 關）時 m＝1、Emissive＝0，和沒有薄霧相同。
    天空色：UE「Sky Atmosphere View Luminance」節點往 AzrHaze_SkyDir 方向；接不上時退回天光球諧（近似，見 AzrHaze.ush ②）。
    大氣透視：UE「Sky Atmosphere Aerial Perspective」節點在這一點；接不上時 S＝0、T＝1（Emissive 少了扣掉散射光的那一項）。兩個節點在 Surface 材質能不能用【未實測】"""
    F1, F3 = unreal.CustomMaterialOutputType.CMOT_FLOAT1, unreal.CustomMaterialOutputType.CMOT_FLOAT3
    F4 = getattr(unreal.CustomMaterialOutputType, "CMOT_FLOAT4", F3)
    note = []
    prm, ray, mie = g.param("SkyHazeParams"), g.param("SkyHazeRayleigh"), g.param("SkyHazeMie")
    sdir = g.custom("薄霧：天空色的方向", "return AzrHaze_SkyDir(normalize(CamRelCm));", [("CamRelCm", camrel)], F3, include=HAZE_USH)
    sky = None
    vl_cls = getattr(unreal, "MaterialExpressionSkyAtmosphereViewLuminance", None)
    if vl_cls is not None:
        vl = g.node(vl_cls, -1000)
        ok = False
        for pin in ("WorldDirection", "World Direction", "Direction"):
            try:
                if MEL.connect_material_expressions(sdir, "", vl, pin):
                    ok = True
                    break
            except Exception:
                pass
        if ok:
            sky = vl
            note.append("天空色＝Sky Atmosphere View Luminance")
        else:
            fail("Sky Atmosphere View Luminance 沒有方向輸入：薄霧的天空色改用天光球諧（近似）")
    else:
        fail("找不到 MaterialExpressionSkyAtmosphereViewLuminance：薄霧的天空色改用天光球諧（近似）")
    if sky is None:
        sky = g.custom("薄霧：天空色（天光球諧退路）",
                       "float4 N = float4(Dir, 1.0);\n"
                       "float3 i0 = float3(dot(View.SkyIrradianceEnvironmentMap[0], N), dot(View.SkyIrradianceEnvironmentMap[1], N), dot(View.SkyIrradianceEnvironmentMap[2], N));\n"
                       "float4 vB = N.xyzz * N.yzzx;\n"
                       "float3 i1 = float3(dot(View.SkyIrradianceEnvironmentMap[3], vB), dot(View.SkyIrradianceEnvironmentMap[4], vB), dot(View.SkyIrradianceEnvironmentMap[5], vB));\n"
                       "float3 i2 = View.SkyIrradianceEnvironmentMap[6].xyz * (Dir.x * Dir.x - Dir.y * Dir.y);\n"
                       "return max(float3(0.0, 0.0, 0.0), i0 + i1 + i2) * View.SkyLightColor.rgb;",
                       [("Dir", sdir)], F3, include=None)
        note.append("天空色＝天光球諧（退路）")
    # 第八輪 SkyHazeSkySource（AzrHaze.ush AzrHaze_WebSkyC）：1＝天空色改用網頁 hzC 查表（MPC SkyHazeWeb0～8，導演程式依鏡頭高度、太陽仰角算好，
    #   和網頁同一套 Bruneton 表，第八輪 tools/ue/sky_horizon_check.py 驗過）；0＝上面的 UE 節點（和第七輪相同）
    wins = [("SkyC", sky), ("Dir", sdir), ("SunDirection", g.param("SunDirection"))] + [("W%d" % i, g.param("SkyHazeWeb%d" % i)) for i in range(9)]
    sky = g.custom("薄霧：天空色（網頁查表／UE 節點）",
                   "return AzrHaze_WebSkyC(SkyC.rgb, Dir, SunDirection.xyz, W0, W1, W2, W3, W4, W5, W6, W7, W8);", wins, F3, include=HAZE_USH)
    note.append("天空色可切網頁查表（SkyHazeSkySource）")
    ap = None
    ap_cls = getattr(unreal, "MaterialExpressionSkyAtmosphereAerialPerspective", None)
    if ap_cls is not None:
        apn = g.node(ap_cls, -1000)
        try:
            if MEL.connect_material_expressions(wp, "", apn, "WorldPosition") or MEL.connect_material_expressions(wp, "", apn, "World Position"):
                ap = apn
        except Exception:
            pass
    if ap is None:
        fail("Sky Atmosphere Aerial Perspective 節點接不上：薄霧的 Emissive 不扣大氣散射光（S＝0、T＝1）")
        ap = g.custom("薄霧：沒有大氣透視節點的退路", "return float4(0.0, 0.0, 0.0, 1.0);", [], F4, include=None)
        note.append("大氣透視＝退路（S 0、T 1）")
    else:
        note.append("大氣透視＝Sky Atmosphere Aerial Perspective")
    # 第五輪 SkyAerialLinearFix（AzrHaze.ush AzrHaze_UE_MulFix／AddFix）：關＝和第四輪的 AzrHaze_UE_Mul／Add 逐位元相同。
    #   開＝把 UE 的 L·T^s＋S(s) 補成網頁的 L·mix(1, T, g)＋S·g；要扣掉多出來的散射光時 Emissive 是負的，受光材質做不到 → 夾 0（只修正透射那一半）
    #   UE 5.9（MaterialShared.cpp:6676）：受光材質開「允許負的 Emissive」是編譯錯誤（只有 Unlit 可以），整個材質會變成預設材質 → 一律關
    allow_neg = 0.0
    for prop in ("allow_negative_emissive_color", "b_allow_negative_emissive_color"):
        try:
            if g.mat.get_editor_property(prop):
                setp(g.mat, prop, False)
        except Exception:
            continue
        break
    fix = [("Ap", ap), ("On", g.param("SkyAerialLinearFix")), ("Sc", g.param("SkyAerialScaleUE")), ("Gn", g.param("SkyAerialWebGain"))]
    # 第六輪 SkyHazeDebug 1（診斷）：底色倍率 0、Emissive＝天空色節點（AzrHaze_UE_DebugSky，畫面上＝節點值）；0＝和第五輪相同
    ins = [("CamRelCm", camrel), ("CamCm", cam), ("SkyC", sky), ("Prm", prm), ("Ray", ray), ("Mie", mie), ("Dbg", g.param("SkyHazeDebug"))]
    mul = g.custom("薄霧：底色倍率 m（含大氣透視線性補償）",
                   "return Dbg > 0.5 ? float3(0.0, 0.0, 0.0) : AzrHaze_UE_MulFix(CamRelCm, CamCm, SkyC.rgb, Prm, Ray, Mie, Ap, On, Sc, Gn);", ins + fix, F3, include=HAZE_USH)
    add = g.custom("薄霧：Emissive（含大氣透視線性補償）",
                   "return Dbg > 0.5 ? AzrHaze_UE_DebugSky(SkyC.rgb, Ap) : AzrHaze_UE_AddFix(CamRelCm, CamCm, SkyC.rgb, Prm, Ray, Mie, Ap, On, Sc, Gn, %.1f);" % allow_neg,
                   ins + fix, F3, include=HAZE_USH)
    return mul, add, "、".join(note)


def mul_node(g, a, b, x=-500):
    e = g.node(unreal.MaterialExpressionMultiply, x)
    g.connect(a, "", e, "A")
    g.connect(b, "", e, "B")
    return e


def add_node(g, a, b, x=-450):
    e = g.node(unreal.MaterialExpressionAdd, x)
    g.connect(a, "", e, "A")
    g.connect(b, "", e, "B")
    return e


def lum_node(g, m):
    return g.custom("亮度（Rec.709）", "return dot(M, float3(0.2126, 0.7152, 0.0722));", [("M", m)], unreal.CustomMaterialOutputType.CMOT_FLOAT1, include=None)


# ------------------------------------------------------------------ 2. 海面材質
def build_ocean(mpc):
    mat = fresh_material(OCEAN_MAT)
    if mat is None:
        return None
    has_slw = hasattr(unreal.MaterialShadingModel, "MSM_SINGLE_LAYER_WATER") and hasattr(unreal, "MaterialExpressionSingleLayerWaterMaterialOutput")
    mat.set_editor_property("blend_mode", unreal.BlendMode.BLEND_OPAQUE)
    mat.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_SINGLE_LAYER_WATER if has_slw else unreal.MaterialShadingModel.MSM_DEFAULT_LIT)
    mat.set_editor_property("tangent_space_normal", False)      # Custom 節點回傳世界座標法線
    mat.set_editor_property("two_sided", False)
    g = Graph(mat, mpc)
    F1, F3 = unreal.CustomMaterialOutputType.CMOT_FLOAT1, unreal.CustomMaterialOutputType.CMOT_FLOAT3

    wp = g.node(unreal.MaterialExpressionWorldPosition, -1800)
    cam = g.node(unreal.MaterialExpressionCameraPositionWS, -1800)
    camrel = g.node(unreal.MaterialExpressionSubtract, -1600)       # 世界座標 − 鏡頭（大座標相減在 LWC 精度下做，再降成 float）
    g.connect(wp, "", camrel, "A"); g.connect(cam, "", camrel, "B")
    gridq = g.node(unreal.MaterialExpressionSubtract, -1600)        # 世界座標 − 網格原點
    g.connect(wp, "", gridq, "A"); g.connect(g.param("OceanGridOrigin", True), "", gridq, "B")
    T = g.param("OceanTimeSec")
    W, C, G = g.param("OceanPackWave"), g.param("OceanPackShape"), g.param("OceanPackGrid")
    common = [("PosCm", wp), ("CamRelCm", camrel), ("T", T), ("W", W), ("C", C)]

    wpo = g.custom("海面位移", "return AzrOcean_WPO(PosCm, CamRelCm, T, W.x, W.y, W.z, C.x, RangeM);",
                   common + [("RangeM", g.param("OceanDisplaceRangeM"))], F3)
    # 海面跟著鏡頭每 8 m 跳一格：跳的那一格，UE 算速度時用「上一格的演員位置」，整片海面看起來瞬移 8 m，TSR 的歷史會被丟掉／拖影。
    #   Previous Frame Switch 的「上一格」輸入加上跳格位移 OceanSnapDeltaCm → 上一格的世界位置＝這一格的頂點位置（只剩浪本身的動作）。
    #   （UPrimitiveComponent::ResetSceneVelocity 在同一格移動時無效，UE 論壇 Epic 人員的說法；所以改在材質裡做）。未實測
    pfs_cls = getattr(unreal, "MaterialExpressionPreviousFrameSwitch", None)
    wpo_out = wpo
    if pfs_cls is not None:
        # 上一格：在「這一格的頂點位置」（上一格位置＋跳格位移）算浪，再加上跳格位移
        snap = g.param("OceanSnapDeltaCm", True)
        wp_prev = g.node(unreal.MaterialExpressionAdd, -1500)
        g.connect(wp, "", wp_prev, "A"); g.connect(snap, "", wp_prev, "B")
        rel_prev = g.node(unreal.MaterialExpressionAdd, -1500)
        g.connect(camrel, "", rel_prev, "A"); g.connect(snap, "", rel_prev, "B")
        wpo_p = g.custom("海面位移（上一格，給速度）", "return AzrOcean_WPO(PosCm, CamRelCm, T, W.x, W.y, W.z, C.x, RangeM);",
                         [("PosCm", wp_prev), ("CamRelCm", rel_prev), ("T", T), ("W", W), ("C", C), ("RangeM", g.param("OceanDisplaceRangeM"))], F3)
        prev = g.node(unreal.MaterialExpressionAdd, -400)
        g.connect(wpo_p, "", prev, "A"); g.connect(snap, "", prev, "B")
        pfs = g.node(pfs_cls, -250)
        if g.connect(wpo, "", pfs, ["CurrentFrame", "Current Frame"]) and g.connect(prev, "", pfs, ["PreviousFrame", "Previous Frame"]):
            wpo_out = pfs
    else:
        fail("找不到 Previous Frame Switch 節點：海面跳格的那一格速度會錯（TSR 可能拖影）")
    g.prop(wpo_out, unreal.MaterialProperty.MP_WORLD_POSITION_OFFSET)
    slope = EAL.load_asset("/Game/AzrWeather/Textures/CloudsReal/T_AzrOceanSlope")      # build_real_cloud.py 匯入
    if slope is None:
        fail("找不到 T_AzrOceanSlope（先跑 build_real_cloud.py）：海面用舊的正弦波紋")
        nrm = g.custom("海面法線", "return AzrOcean_Normal(PosCm, CamRelCm, T, W, C);", common, F3)
    else:
        st = g.node(unreal.MaterialExpressionTextureObject, -1800)
        st.set_editor_property("texture", slope)
        nrm = g.custom("海面法線", "return AzrOcean_NormalTex(PosCm, CamRelCm, T, W, C, Slope, SlopeSampler);", common + [("Slope", st)], F3)
    g.prop(nrm, unreal.MaterialProperty.MP_NORMAL)
    rough = g.custom("海面粗糙度", "return AzrOcean_Roughness(PosCm, CamRelCm, T, W, C);", common, F1)
    g.prop(rough, unreal.MaterialProperty.MP_ROUGHNESS)
    use_deep = "0.0" if has_slw else "1.0"
    gweb = g.param("OceanGridWeb")      # 1＝網格照網頁畫（只走 Emissive、hex/255）；0＝第三輪的舊畫法
    # 遠景薄霧（網頁 DIST_HAZE）：底色、高光 × m，Emissive（網格）× m，再加薄霧的 Emissive（AzrHaze.ush）。
    #   Single Layer Water 的水體顏色乘不到 m（近似，見 AzrHaze.ush ④）
    hz_mul, hz_add, hz_note = haze_nodes(g, wp, cam, camrel)
    base = g.custom("海面表層顏色", "return AzrOcean_BaseColor(PosCm, CamRelCm, GridQCm, T, W, C, G, FoamCol.rgb, DeepCol.rgb, %s, GridWeb);" % use_deep,
                    common + [("GridQCm", gridq), ("G", G), ("FoamCol", g.param("OceanFoamColor")), ("DeepCol", g.param("OceanDeepColor")), ("GridWeb", gweb)], F3)
    # 第五輪 OceanWebPreview（網頁 ?cloudview=1 的黑海，CloudView.ts gridMat）：開＝表層顏色、高光、水體散射 × 0、Opacity 1，
    #   只剩網格 Emissive＋薄霧＋大氣透視。關（0）＝× 1、Opacity 不變（結果和第四輪相同）
    pv = g.param("OceanWebPreview")
    keep = g.custom("預覽器黑海：保留比例 1 − pv", "return 1.0 - saturate(Pv);", [("Pv", pv)], F1, include=None)
    g.prop(mul_node(g, mul_node(g, base, hz_mul), keep), unreal.MaterialProperty.MP_BASE_COLOR)
    spec = g.node(unreal.MaterialExpressionMultiply, -700)          # 水的 F0 ≈ 0.02 → UE Specular 0.25；× 反光倍率
    g.connect(g.const(0.25), "", spec, "A"); g.connect(g.param("OceanReflection"), "", spec, "B")
    g.prop(mul_node(g, mul_node(g, spec, lum_node(g, hz_mul)), keep), unreal.MaterialProperty.MP_SPECULAR)
    emis = g.custom("網格自發光", "return AzrOcean_GridEmissive(GridQCm, G, GridWeb);", [("GridQCm", gridq), ("G", G), ("GridWeb", gweb)], F3)
    emis_out = emis
    if hasattr(unreal, "MaterialExpressionEyeAdaptationInverse"):    # 亮度不隨自動曝光變（UE5 的 EyeAdaptationInverse 節點）＝網頁「場景值」（網頁場景 ×1/曝光再 ×曝光）
        ea = g.node(unreal.MaterialExpressionEyeAdaptationInverse, -400)
        if g.connect(emis, "", ea, ["LightValueInput", "Light Value", "LightValue"]):
            emis_out = ea
    else:
        fail("找不到 EyeAdaptationInverse 節點：網格的亮度會跟著曝光變（和網頁不同）")
    # 夜晚：遠處的海融進地平線的夜空色（CloudNightAmbient.w＝1/m，寫實外觀才 > 0；白天 rgb＝0）
    nap = g.node(unreal.MaterialExpressionSkyAtmosphereAerialPerspective, -1000)      # 引擎之後會再乘大氣透射，先除回來（不除，海平線會有一條黑帶）
    MEL.connect_material_expressions(wp, "", nap, "WorldPosition") or MEL.connect_material_expressions(wp, "", nap, "World Position")
    nh = g.custom("夜晚遠景", "return NA.rgb * 3.4 * (1.0 - exp(-length(CamRelCm) * 0.01 * NA.w)) / max(Ap.a, 0.04);", [("Ap", nap), ("NA", g.param("CloudNightAmbient")), ("CamRelCm", camrel)], F3, include=None)
    g.prop(add_node(g, add_node(g, mul_node(g, emis_out, hz_mul), hz_add), nh), unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    log("海面薄霧：" + hz_note)
    if has_slw:
        op = g.custom("白浪與網格覆蓋率", "return AzrOcean_Opacity(PosCm, CamRelCm, GridQCm, T, W, C, G, GridWeb);", common + [("GridQCm", gridq), ("G", G), ("GridWeb", gweb)], F1)
        op2 = g.custom("預覽器黑海：Opacity → 1", "return lerp(Op, 1.0, saturate(Pv));", [("Op", op), ("Pv", pv)], F1, include=None)
        g.prop(op2, unreal.MaterialProperty.MP_OPACITY)
        out = g.node(unreal.MaterialExpressionSingleLayerWaterMaterialOutput, -200)
        shore = EAL.load_asset("/Game/AzrWeather/Textures/CloudsReal/T_AzrShore")      # build_real_cloud.py 匯入
        if shore is None:
            fail("找不到 T_AzrShore（先跑 build_real_cloud.py）：海水沒有近岸／外海的分別")
            near = g.const(1.0)
        else:
            sh = g.node(unreal.MaterialExpressionTextureObject, -1800)
            sh.set_editor_property("texture", shore)
            near = g.custom("離岸遠近", "return AzrOcean_Near(PosCm, Shore, ShoreSampler);", [("PosCm", wp), ("Shore", sh)], F1)
        scat4 = g.param("OceanScattering")
        body = g.custom("海水濃淡", "return AzrOcean_Scat(Scat, Near) * AzrOcean_BodyVar(PosCm, T, W.z, lerp(0.25, 1.0, saturate(Scat.a * 2.5)));", [i for i in common if i[0] in ("PosCm", "T", "W")] + [("Scat", scat4), ("Near", near)], F3)
        g.connect(mul_node(g, body, keep), "", out, ["ScatteringCoefficients", "Scattering Coefficients"])
        g.connect(g.custom("海水吸收", "return AzrOcean_Abs(Ab.rgb, Scat.a, Near);", [("Ab", g.param("OceanAbsorption")), ("Scat", scat4), ("Near", near)], F3), "", out, ["AbsorptionCoefficients", "Absorption Coefficients"])
        g.connect(g.param("OceanPhaseG"), "", out, ["PhaseG", "Phase G"])
        g.connect(g.const(1.0), "", out, ["ColorScaleBehindWater", "Color Scale Behind Water"])
    else:
        fail("這個版本沒有 Single Layer Water（或 Python 找不到它）：改用 Default Lit，海水底色 = OceanDeepColor")
    MEL.layout_material_expressions(mat)
    for err in (MEL.recompile_material(mat) or []):
        fail("材質編譯錯誤 %s：%s" % (mat.get_name(), err))
    EAL.save_loaded_asset(mat)
    log("海面材質：%s（%s）" % (OCEAN_MAT, "Single Layer Water" if has_slw else "Default Lit"))
    return mat


# ------------------------------------------------------------------ 3. 島嶼地形材質
def build_terrain(mpc):
    mat = fresh_material(TERRAIN_MAT)
    if mat is None:
        return None
    mat.set_editor_property("blend_mode", unreal.BlendMode.BLEND_OPAQUE)
    mat.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_DEFAULT_LIT)
    g = Graph(mat, mpc)
    vc = g.node(unreal.MaterialExpressionVertexColor, -1400)
    lin = g.custom("頂點色 sRGB → 線性",
                   "float3 c = saturate(Col.rgb); float3 lo = c / 12.92; float3 hi = pow((c + 0.055) / 1.055, 2.4); return lerp(hi, lo, step(c, 0.04045));",
                   [("Col", vc)], unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=None)
    # 遠景薄霧（網頁 DIST_HAZE，AzrHaze.ush）：底色、高光 × m，Emissive＝薄霧加上去的那一份。MPC 沒有時（mpc 是 None）不接
    if mpc is not None:
        wp = g.node(unreal.MaterialExpressionWorldPosition, -1800)
        cam = g.node(unreal.MaterialExpressionCameraPositionWS, -1800)
        camrel = g.node(unreal.MaterialExpressionSubtract, -1600)
        g.connect(wp, "", camrel, "A"); g.connect(cam, "", camrel, "B")
        hz_mul, hz_add, hz_note = haze_nodes(g, wp, cam, camrel)
        g.prop(mul_node(g, lin, hz_mul), unreal.MaterialProperty.MP_BASE_COLOR)
        g.prop(mul_node(g, g.const(0.35), lum_node(g, hz_mul)), unreal.MaterialProperty.MP_SPECULAR)      # 【提案】0.35
        # 第八輪 SkyGroundNightAmbient（AzrHaze.ush AzrHaze_WebGroundAmbient）：網頁黃昏到夜裡的半球環境光（skyLight.ts sceneLights），
        #   UE 的天光在這段幾乎是 0，島才會在日落後、月光開始前全黑。白天 MPC 是 0（網頁白天的環境光 UE 天光已經有），加 0。
        nrm = g.node(unreal.MaterialExpressionVertexNormalWS, -1400)
        amb = g.custom("網頁夜間環境光",
                       "return AzrHaze_WebGroundAmbient(Base, N, Sky, Ground);",
                       [("Base", mul_node(g, lin, hz_mul)), ("N", nrm), ("Sky", g.param("GroundWebAmbientSky")), ("Ground", g.param("GroundWebAmbientGround"))],
                       unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=HAZE_USH)
        g.prop(add_node(g, hz_add, amb), unreal.MaterialProperty.MP_EMISSIVE_COLOR)
        log("島薄霧：" + hz_note + "；夜間環境光＝網頁半球光（SkyGroundNightAmbient）")
    else:
        fail("沒有 MPC：島材質沒有遠景薄霧")
        g.prop(lin, unreal.MaterialProperty.MP_BASE_COLOR)
        g.prop(g.const(0.35), unreal.MaterialProperty.MP_SPECULAR)      # 【提案】
    g.prop(g.const(0.92), unreal.MaterialProperty.MP_ROUGHNESS)     # 【提案】
    MEL.layout_material_expressions(mat)
    for err in (MEL.recompile_material(mat) or []):
        fail("材質編譯錯誤 %s：%s" % (mat.get_name(), err))
    EAL.save_loaded_asset(mat)
    log("地形材質：" + TERRAIN_MAT)
    return mat


# ------------------------------------------------------------------ 4. 關卡
def place_actors(ocean_mat, terrain_mat, mpc):
    if not EAL.does_asset_exist(MAP_PATH):
        log("沒有 %s，跳過放演員（關卡由別的腳本建）" % MAP_PATH)
        return
    island_cls = unreal.load_class(None, "/Script/AzrWeather.AzrIslandActor")
    ocean_cls = unreal.load_class(None, "/Script/AzrWeather.AzrOceanActor")
    if island_cls is None or ocean_cls is None:
        fail("找不到 AzrWeather 模組的類別（模組沒有編譯或沒有載入）")
        return
    try:
        unreal.EditorLoadingAndSavingUtils.load_map(MAP_PATH)
        actors_sub = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        actors = actors_sub.get_all_level_actors()
    except Exception as e:      # 無介面模式可能不給載入關卡
        fail("載入關卡失敗（%s）；請在編輯器裡再跑一次這個腳本" % e)
        return

    def find_or_spawn(cls, label):
        for a in actors:
            if a.get_class() == cls:
                return a, False
        a = actors_sub.spawn_actor_from_class(cls, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
        if a is not None:
            a.set_actor_label(label)
        return a, True

    isl, new_i = find_or_spawn(island_cls, "AzrIsland_D01")
    oc, new_o = find_or_spawn(ocean_cls, "AzrOcean")
    if isl is not None and terrain_mat is not None:
        isl.set_editor_property("terrain_material", terrain_mat)
    if oc is not None:
        if ocean_mat is not None:
            oc.set_editor_property("ocean_material", ocean_mat)
        if mpc is not None:
            oc.set_editor_property("weather_mpc", mpc)
    try:
        unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).save_current_level()
    except Exception:
        unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True, True)
    log("關卡 %s：參考島%s、海面%s" % (MAP_PATH, "（新放）" if new_i else "（已有）", "（新放）" if new_o else "（已有）"))


def main():
    mpc = ensure_mpc()
    if mpc is None:
        return
    ocean = build_ocean(mpc)
    terrain = build_terrain(mpc)
    place_actors(ocean, terrain, mpc)
    log("完成")


main()
