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
  5. 新海面 OceanV2（ue/docs/ocean-v2-design.md）：匯入 tools/ue/ocean_v2_bake.py 烤好的浪貼圖（6 張 16 位元 PNG → VolumeTexture），
     建 /Game/AzrWeather/Materials/M_AzrOceanV2（舊的 M_AzrOcean 不動；海面演員依總表 OceanV2 切換）。
     浪貼圖資料夾：環境變數 AZR_OCEAN_V2_DIR，預設 D:/Azure_Unreal/ue_import/ocean_v2（先跑 python -I tools/ue/ocean_v2_bake.py D:/Azure_Unreal/ue_import/ocean_v2）

未實測：整個腳本還沒在 UE 5.9 跑過（雲端沒有 UE）。不確定的 API 都有防護，失敗會印「【失敗】」並繼續。
"""
import os
import sys
import unreal
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

MPC_DIR = "/Game/AzrWeather"
MPC_NAME = "MPC_AzrWeather"
MPC_PATH = MPC_DIR + "/" + MPC_NAME
MAT_DIR = "/Game/AzrWeather/Materials"
OCEAN_MAT = MAT_DIR + "/M_AzrOcean"
TERRAIN_MAT = MAT_DIR + "/M_AzrIslandTerrain"
MAP_PATH = "/Game/AzrWeather/Maps/WeatherLab"
OCEAN_USH = "/Project/AzrWeather/AzrOcean.ush"
OCEAN_V2_USH = "/Project/AzrWeather/AzrOceanV2.ush"
ONLY = os.environ.get("AZR_GROUND_ONLY", "")      # ocean_v2＝只重建 M_AzrOceanV2 和太陽的雲影 M_AzrSunCloudShadow（改了海面的 .ush 或這支的海面材質時用），關卡、島、舊海面都不動
HALF_USH = "/Project/AzrWeather/AzrShadowHalf.ush"      # 山影、雲影隔點算
SEA_SHADOW_USH = "/Project/AzrWeather/AzrSeaShadow.ush"      # 雲影落在海面
OCEAN_V2_MAT = MAT_DIR + "/M_AzrOceanV2"
S3_USH, S3_RIVER = "/Project/AzrWeather/AzrStage3.ush", "/Game/AzrWeather/Stage3/City/T_S3_River"      # 第三關的河
SUN_SHADOW_MAT = MAT_DIR + "/M_AzrSunCloudShadow"      # 島、樹、飛機的雲影：掛在太陽上的 Light Function
ISLE_CLOUD_MAT = MAT_DIR + "/M_AzrIsleCloudMap"      # 高過雲底的山坡：雲影畫成固定在島上的圖（AzrIsleCloudMap.cpp）
PLANE_SHADE_USH = "/Project/AzrWeather/AzrPlaneShade.ush"
SHADOW_MAP_MAT = MAT_DIR + "/M_AzrCloudShadowMap"      # 島、樹、飛機的雲影：掛在太陽上的 Light Function
OCEAN_V2_TEX_DIR = "/Game/AzrWeather/Textures/OceanV2"
OCEAN_V2_SRC = os.environ.get("AZR_OCEAN_V2_DIR", "D:/Azure_Unreal/ue_import/ocean_v2")
OCEAN_V2_TILES = (256, 256, 128)      # 每層的切片大小（＝ AzrOceanV2.ush AZR_V2_RES）
ISLE_SHADOW_USH = "/Project/AzrWeather/AzrIsleShadow.ush"      # 島投在海、地面、飛機上的影子
BLAST_SHADE_MAT = MAT_DIR + "/M_AzrBlastShade"
ISLE_SHADOW_MAT = MAT_DIR + "/M_AzrIsleShadow"      # 掛在月亮上的那一份（太陽的併在 M_AzrSunCloudShadow）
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
    # 新海面 OceanV2（總表也有；這裡列出來是讓只跑海面腳本時 MPC 也補得到）
    ("OceanV2", 1.0), ("OceanV2Swell", 0.5), ("OceanV2FetchKm", 120.0), ("OceanV2Whitecap", 1.0), ("OceanV2Surf", 0.5), ("OceanV2ShoreFoam", 1.0),
    ("IsleAmbient", 0.0),      # azr.IsleAmbient：島的天光遮蔽圖（關掉 Lumen 時用）
    ("OceanV2ShallowM", 100.0), ("OceanV2DeepM", 700.0), ("OceanV2CrestSSS", 1.0), ("OceanV2MinRough", 0.03),
    ("OceanSea22Sky", 0.0), ("OceanSea22Spark", 0.0), ("OceanSea22Trough", 0.0), ("OceanSea22Isle", 0.0), ("OceanSea22Haze", 0.0), ("OceanSea22Near", 0.0), ("OceanSea22Line", 0.0), ("OceanSea22Fly", 0.0), ("OceanSea22Grad", 0.0), ("OceanSea22Ripple", 0.0), ("OceanSea22Night", 0.0), ("OceanSea22Day", 0.0), ("OceanSea22Glow", 0.0), ("OceanSea22Rich", 0.0), ("OceanSea22Shore", 0.0), ("OceanSea22High", 0.0), ("OceanSea22Even", 0.0), ("OceanSea22Fan", 0.0), ("OceanSea22Real", 0.0), ("OceanSea22Surf", 0.0), ("OceanSea22Occ", 1.0), ("CloudRealKitHaze", 0.0), ("CloudRealKitCity", 0.0), ("CloudRealKitCityE", 0.0), ("CloudRealKitCityN", 0.0),      # 日落的海（0＝關）【提案】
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
    # 新海面 OceanV2：海面演員每格寫（AzrOceanActor UpdateV2）；導演程式寫外海的散射／吸收
    ("OceanV2PackGain", (0.25, 0.2, 0.03, 0.6)),               # 三層的高度標準差（m）、實際尖銳度
    ("OceanV2PackFoam", (0.8, 0.07, 0.003, 1.0)),              # 白浪：J 門檻、J 標準差、遠處覆蓋率、岸邊泡沫倍數
    ("OceanV2PackShore", (0.5, 100.0, 700.0, 1.0)),            # 碎浪高 m、開始轉藍 m、完全深藍 m、浪頭透光
    ("OceanV2PackMisc", (7.2, 0.03, 8.0, 1.0)),                # 海面風 U10、最小粗糙度、頂點格距 m、法線強度
    ("OceanIsleDisc", (0.0, 0.0, 1e9, 1e9)),                   # 包住整座島的圓（中心 X、Y、半徑，m）和最高點（m）：海面算島的倒影時，碰不到的方向不找
    ("OceanShoreBox", (0.0, 0.0, 0.0, 0.0)),                   # 岸邊距離場範圍（cm）：左下 X、Y、邊長、開關
    ("OceanScatteringDeep", (0.00004, 0.000164, 0.000316, 0.0)),   # 外海深藍（OceanRealTint 0 那組）【提案】
    ("OceanAbsorptionDeep", (0.0033, 0.0016, 0.0011, 0.0)),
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

    def texparam(self, tex, name):
        """遊戲裡可以換成別張的貼圖（起飛時選的天空），和雲的材質用同一個做法"""
        import os, sys
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import build_weather_content as bw
        return bw.Graph.texparam(self, tex, name)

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

    def texobj(self, tex):
        e = self.node(unreal.MaterialExpressionTextureObject, -1900)
        setp(e, "texture", tex)
        return e

    def custom(self, desc, code, inputs, out_type, include=OCEAN_USH, outputs=None):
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
        if outputs:      # 附加輸出（一次算完所有海面輸出）：[(名稱, 型別)]；接的時候用 g.prop(節點, 屬性, 名稱)
            outs = []
            for n, t in outputs:
                o = unreal.CustomOutput()
                o.set_editor_property("output_name", n)
                o.set_editor_property("output_type", t)
                outs.append(o)
            setp(c, "additional_outputs", outs)
        if include:
            setp(c, "include_file_paths", list(include) if isinstance(include, (list, tuple)) else [include])
        for n, src in inputs:
            if isinstance(src, tuple):      # (節點, 輸出名稱)：接附加輸出
                self.connect(src[0], src[1], c, n)
            else:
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


# ------------------------------------------------------------------ 2b. 新海面 OceanV2（浪貼圖、M_AzrOceanV2）
def _enum(enum_name, *names):
    e = getattr(unreal, enum_name, None)
    for n in names:
        if e is not None and hasattr(e, n):
            return getattr(e, n)
    return None


def _tex_settings(tex, mips):
    """浪貼圖：線性、16 位元浮點（TC_HDR＝RGBA16F）、重複、不串流；VolumeTexture 要 mip（遠處用平均過的浪），來源 2D 圖不要"""
    setp(tex, "srgb", False)
    cs = _enum("TextureCompressionSettings", "TC_HDR")
    if cs is not None:
        setp(tex, "compression_settings", cs)
    mg = _enum("TextureMipGenSettings", "TMGS_SIMPLE_AVERAGE", "TMGS_SimpleAverage") if mips else _enum("TextureMipGenSettings", "TMGS_NO_MIPMAPS", "TMGS_NoMipmaps")
    if mg is not None:
        setp(tex, "mip_gen_settings", mg)
    wrap = _enum("TextureAddress", "TA_WRAP", "TA_Wrap")
    for prop in ("address_x", "address_y", "address_z", "address_mode"):
        try:
            tex.get_editor_property(prop)
        except Exception:
            continue
        setp(tex, prop, wrap)
    for prop, val in (("never_stream", True), ("lod_group", _enum("TextureGroup", "TEXTUREGROUP_EFFECTS", "TEXTUREGROUP_Effects")),
                      ("filter", _enum("TextureFilter", "TF_TRILINEAR", "TF_Trilinear"))):
        if val is None:
            continue
        try:
            tex.get_editor_property(prop)
            setp(tex, prop, val)
        except Exception:
            pass
    EAL.save_loaded_asset(tex)


def ocean_v2_textures():
    """6 張浪貼圖（第 0、1、2 層 × A、B）→ VolumeTexture。回傳 {"A0": tex, ...}；缺檔回傳 None"""
    out = {}
    if ONLY in ("ocean_v2", "ocean_s3"):      # 只重建海面材質：貼圖用已經匯好的
        out = {t + str(c): EAL.load_asset(OCEAN_V2_TEX_DIR + "/VT_AzrOceanV2_%s%d" % (t, c)) for c in range(3) for t in ("A", "B")}
        if all(out.values()):
            return out
        fail("浪貼圖還沒匯入：先不加 AZR_GROUND_ONLY 整支跑一次")
        return None
    EAL.make_directory(OCEAN_V2_TEX_DIR)
    for c in range(3):
        for tag in ("A", "B"):
            name = "T_AzrOceanV2_%s%d" % (tag, c)
            path = os.path.join(OCEAN_V2_SRC, name + ".png")
            if not os.path.isfile(path):
                fail("找不到 %s（先跑 python -I tools/ue/ocean_v2_bake.py %s）：不建新海面材質" % (path, OCEAN_V2_SRC))
                return None
            t = unreal.AssetImportTask()
            for k, v in (("filename", path), ("destination_path", OCEAN_V2_TEX_DIR), ("destination_name", name + "_Atlas"),
                         ("replace_existing", True), ("automated", True), ("save", False)):
                t.set_editor_property(k, v)
            AT.import_asset_tasks([t])
            src = EAL.load_asset(OCEAN_V2_TEX_DIR + "/" + name + "_Atlas")
            if src is None:
                fail("匯入失敗：" + path)
                return None
            _tex_settings(src, mips=False)
            vpath = OCEAN_V2_TEX_DIR + "/V" + name
            fac = unreal.VolumeTextureFactory() if hasattr(unreal, "VolumeTextureFactory") else None
            vt = load_or_create(vpath, unreal.VolumeTexture, fac)
            if vt is None:
                fail("建不出 VolumeTexture " + vpath)
                return None
            # 先給來源圖、最後才給切片大小（UE 5.9 指定來源圖時會重設切片大小；同 build_weather_content.py build_volume）
            setp(vt, "source2d_texture", src)
            setp(vt, "source2d_tile_size_x", OCEAN_V2_TILES[c])
            setp(vt, "source2d_tile_size_y", OCEAN_V2_TILES[c])
            _tex_settings(vt, mips=True)
            out[tag + str(c)] = vt
            log("浪貼圖 %s（切片 %d，來源 %s）" % (vpath, OCEAN_V2_TILES[c], name))
    return out


# 只有雲影圖用：核彈推開雲、雲隨時間變形。海面和島的材質從雲影圖拿影子，自己不帶（帶了編譯久很多）；雲影圖還沒畫好的那一兩秒、高過雲底的山頂，影子是沒推開、沒變形的
DIS_CODE = "AzrDis_Set(DisA0, DisB0, DisA1, DisB1);\nAzrVolT = DisFire.w;\n"      # DisFire 第四個數＝雲隨時間變形到第幾秒（azr.CloudFlow），影子跟著雲變


def custom_define(name, value="1"):
    d = unreal.CustomDefine()
    d.set_editor_property("define_name", name)
    d.set_editor_property("define_value", value)
    return d


def shadow_inputs(g, name, use_map=True):
    """雲影要的輸入：風、固定立體雲的貼圖、開關（name）、濃度（name + K）。海面和太陽的雲影共用"""
    import build_cloud_vol_sun as _s      # AzrVolHi2 預設接 4×4 小圖，azr.CloudHigh 2、3 時程式才接真的（AZR_HI2_LAZY=0 回舊做法）
    vols = [EAL.load_asset("/Game/AzrWeather/Textures/CloudsReal/" + n) for n in ("VT_AzrVolS", "VT_AzrVolV", "VT_AzrRealShape", "T_AzrVolHi")]
    vols.append(EAL.load_asset(_s.HI2_DIR + "/T_AzrVolHi2") if os.environ.get("AZR_HI2_LAZY", "1") == "0" else _s.hi2_stub())
    if not all(vols):
        fail("缺 VT_AzrVolS、VT_AzrVolV、VT_AzrRealShape、T_AzrVolHi 或 T_AzrVolHi2：先跑 build_cloud_vol.py、build_cloud_vol_sun.py，海面和島才有雲影")
        return None
    out = [("CloudWindOffsetYM", g.param("CloudWindOffsetYM")), ("CloudWindOffsetXM", g.param("CloudWindOffsetXM"))]
    for inp, pname in (("VolOn", name), ("VolK", name + "K")):
        e = g.node(unreal.MaterialExpressionScalarParameter, -1900)
        setp(e, "parameter_name", pname)
        setp(e, "default_value", 0.0)
        out.append((inp, e))
    out += [(n, g.texobj(t) if n == "AzrShape" else g.texparam(t, "Azr" + n)) for n, t in zip(("VolS", "VolV", "AzrShape", "VolHi", "VolHi2"), vols)]      # 參數名稱同 AzrWeatherDirector.cpp 的 BindSky
    import build_cloud_vol_sun as sun
    if not use_map:
        return out + sun.disturb(Graph(g.mat, sun.sun_mpc()))      # 用的節點開頭要加 DIS_CODE、用 additional_defines 打開 AZR_DISTURB、AZR_FLOW
    # 雲影圖（AzrCloudShadowMap.cpp 畫好後換上）：還沒畫好時 AzrShW 是 0，照舊逐步走
    white = EAL.load_asset("/Engine/EngineResources/WhiteSquareTexture")
    for inp in ("ShA", "ShB"):
        e = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
        for k, v in (("parameter_name", "Azr" + inp), ("texture", white), ("sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_COLOR)):
            setp(e, k, v)
        out.append((inp, e))
    for inp in ("ShC", "ShW"):
        e = g.node(unreal.MaterialExpressionVectorParameter, -1900)
        setp(e, "parameter_name", "Azr" + inp)
        setp(e, "default_value", unreal.LinearColor(0.0, 0.0, 0.0, 0.0))
        out.append((inp, (e, "RGBA")))
    return out


def isle_inputs(g):
    """島的影子圖要的輸入（AzrIslandShadowMap.cpp 每格寫；AzrIsBox 第四個數 0＝沒開，不查圖）"""
    out = []
    white = EAL.load_asset("/Engine/EngineResources/WhiteSquareTexture")
    for inp in ("IsA", "IsB"):
        e = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
        for k, v in (("parameter_name", "Azr" + inp), ("texture", white), ("sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_COLOR)):
            setp(e, k, v)
        out.append((inp, e))
    for inp in ("IsBox", "IsAxA", "IsAxB"):
        e = g.node(unreal.MaterialExpressionVectorParameter, -1900)
        setp(e, "parameter_name", "Azr" + inp)
        setp(e, "default_value", unreal.LinearColor(0.0, 0.0, 1.0, 0.0))
        out.append((inp, (e, "RGBA")))
    e = g.node(unreal.MaterialExpressionScalarParameter, -1900)
    setp(e, "parameter_name", "AzrIsMix")
    setp(e, "default_value", 1.0)
    return out + [("IsMix", e)]


def tex_vec_params(g, texs, vecs):
    """遊戲每格寫的貼圖和向量參數；輸入名 Xx → 參數名 AzrXx"""
    out = []
    white = EAL.load_asset("/Engine/EngineResources/WhiteSquareTexture")
    for inp in texs:
        e = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
        for k, v in (("parameter_name", "Azr" + inp), ("texture", white), ("sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_COLOR)):
            setp(e, k, v)
        out.append((inp, e))
    for inp in vecs:
        e = g.node(unreal.MaterialExpressionVectorParameter, -1900)
        setp(e, "parameter_name", "Azr" + inp)
        setp(e, "default_value", unreal.LinearColor(0.0, 0.0, 1.0, 0.0))
        out.append((inp, (e, "RGBA")))
    return out


def plane_inputs(g):
    """海面、地面上的機影（AzrPlaneShade.ush 的 AzrPlane_Ground）：位置讀 MPC_AzrTrueSun，方向和開關是 AzrPlL"""
    import build_cloud_vol_sun as sun
    gs = Graph(g.mat, sun.sun_mpc())
    gs.y = g.y
    out = [(n, gs.param(n)) for n in sun.PLANE] + tex_vec_params(gs, (), ("PlL",))
    g.y = gs.y
    return out


LIGHT_DIST = "length(W - DFHackToFloat(ResolvedView.WorldCameraOrigin)) * 0.01"
PLANE_LIT = "AzrPlane_Ground(%s, %s, PlL, PlanePos, PlaneFwd, PlaneUp)"
ISLE_LIT = "AzrIsle_Lit(%s, IsA, IsB, IsBox, IsAxA, IsAxB, IsMix)"


# 隔點算（azr.ShadowHalf，AzrShadowHalf.cpp）：先讀棋盤算好的一半，讀不到才自己算
HALF_READ = "float s = 1.0; bool Got = false;\n#if !AZR_SHADOW_HALF_PASS\nGot = AzrHalf_Read(HalfTex, HalfV, Parameters.ScreenPosition, s);\n#endif\n[branch] if (!Got)\n{\n%s}\nreturn float3(s, s, s);"


def build_isle_shadow(mpc):
    """M_AzrIsleShadow：月亮當班時掛在月光上：島的影子 × 雲影（和太陽同一套 AzrSun_Lit，方向換成月亮）"""
    mat = fresh_material(ISLE_SHADOW_MAT)
    if mat is None:
        return None
    setp(mat, "material_domain", unreal.MaterialDomain.MD_LIGHT_FUNCTION)
    g = Graph(mat, mpc)
    vols = shadow_inputs(g, "SunVolShadow")
    if vols is None:
        return None
    s = g.custom("月光的影子", HALF_READ % ("if (!(W.z > -6000.0 && W.z < 2500000.0 && abs(W.x) < 4e7 && abs(W.y) < 4e7)) return 1.0;\ns = lerp(IcW.z, 1.0, %s);\n[branch] if (s > IcW.z && VolOn > 0.5 && VolK > 0.0) s = max(IcW.z, s * AzrSun_Lit(W, MoonDirection.xyz, float2(CloudWindOffsetYM, CloudWindOffsetXM), VolOn, VolK, IcA, IcB, IcBox, IcW, VolS, VolV, ShA, ShB, ShC, ShW, VolHi, VolHi2, VolHiSampler, AzrShape, VolSSampler, VolOn - 1.0));\ns *= %s;\n" % (ISLE_LIT % "W", PLANE_LIT % ("W", LIGHT_DIST))),
                 [("W", g.node(unreal.MaterialExpressionWorldPosition, -1800)), ("MoonDirection", g.param("MoonDirection"))] + vols + isle_inputs(g) + tex_vec_params(g, ("IcA", "IcB", "HalfTex"), ("IcBox", "IcW", "HalfV")) + plane_inputs(g), unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=[SEA_SHADOW_USH, ISLE_SHADOW_USH, PLANE_SHADE_USH, HALF_USH])
    g.prop(s, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("材質編譯錯誤 %s：%s" % (mat.get_name(), err))
    EAL.save_loaded_asset(mat)
    log("島的影子材質：" + ISLE_SHADOW_MAT)
    return mat


def build_blast_shade(mpc):
    """M_AzrBlastShade：掛在核爆的點光上（AzrCloudNuke.cpp）：往爆心走島的高度圖，山後面照不到"""
    mat = fresh_material(BLAST_SHADE_MAT)
    if mat is None:
        return None
    setp(mat, "material_domain", unreal.MaterialDomain.MD_LIGHT_FUNCTION)
    g = Graph(mat, mpc)
    s = g.custom("核爆的山影", "float s = AzrIsle_Blast(W * 0.01, BlastAt.xyz, IcH, IcBox); return float3(s, s, s);",
                 [("W", g.node(unreal.MaterialExpressionWorldPosition, -1800))] + tex_vec_params(g, ("IcH",), ("IcBox", "BlastAt")), unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=ISLE_SHADOW_USH)
    g.prop(s, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("材質編譯錯誤 %s：%s" % (mat.get_name(), err))
    EAL.save_loaded_asset(mat)
    log("核爆的山影材質：" + BLAST_SHADE_MAT)
    return mat


def build_sun_shadow(mpc):
    """M_AzrSunCloudShadow：掛在太陽上（AzrWeatherDirector::UpdateSunCloudShadow）。島、樹、飛機上的雲影，和海面同一套算法（AzrSeaShadow.ush 的 AzrSun_Lit）"""
    mat = fresh_material(SUN_SHADOW_MAT)
    if mat is None:
        return None
    setp(mat, "material_domain", unreal.MaterialDomain.MD_LIGHT_FUNCTION)
    g = Graph(mat, mpc)
    vols = shadow_inputs(g, "SunVolShadow")
    if vols is None:
        return None
    s = g.custom("太陽的雲影", HALF_READ % ("if (!(W.z > -6000.0 && W.z < 2500000.0 && abs(W.x) < 4e7 && abs(W.y) < 4e7)) return 1.0;\nfloat a = %s; s = IcW.z;\n[branch] if (a > 0.0) s = max(s, a * AzrSun_Lit(W, SunDirection.xyz, float2(CloudWindOffsetYM, CloudWindOffsetXM), VolOn, VolK, IcA, IcB, IcBox, IcW, VolS, VolV, ShA, ShB, ShC, ShW, VolHi, VolHi2, VolHiSampler, AzrShape, VolSSampler, VolOn - 1.0));\ns *= %s;\n" % (ISLE_LIT % "W", PLANE_LIT % ("W", LIGHT_DIST))),      # 山影裡的點不必再查雲；山影和雲影蓋在同一處時不疊著黑兩次，最暗就是 IcW.z（azr.IsleShadowKeep）
                 [("W", g.node(unreal.MaterialExpressionWorldPosition, -1800)), ("SunDirection", g.param("SunDirection"))] + vols + isle_inputs(g) + tex_vec_params(g, ("IcA", "IcB", "HalfTex"), ("IcBox", "IcW", "HalfV")) + plane_inputs(g), unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=[SEA_SHADOW_USH, ISLE_SHADOW_USH, PLANE_SHADE_USH, HALF_USH])
    g.prop(s, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("材質編譯錯誤 %s：%s" % (mat.get_name(), err))
    EAL.save_loaded_asset(mat)
    log("太陽的雲影材質：" + SUN_SHADOW_MAT)
    return mat


def build_shadow_map(mpc):
    """M_AzrCloudShadowMap：把雲影先畫成圖（AzrCloudShadowMap.cpp 每格畫一小塊），海面和島每點查一次（AzrSeaShadow.ush 的 AzrSM_Draw）"""
    mat = fresh_material(SHADOW_MAP_MAT)
    if mat is None:
        return None
    setp(mat, "shading_model", unreal.MaterialShadingModel.MSM_UNLIT)
    g = Graph(mat, mpc)
    vols = shadow_inputs(g, "SunVolShadow", use_map=False)
    if vols is None:
        return None
    vec = []
    for inp in ("Sq", "SunL"):
        e = g.node(unreal.MaterialExpressionVectorParameter, -1900)
        setp(e, "parameter_name", "AzrSh" + inp)
        setp(e, "default_value", unreal.LinearColor(0.0, 0.0, 1.0, 0.0))
        vec.append((inp, (e, "RGBA")))
    keep = [v for v in vols if v[0] in ("VolOn", "VolS", "VolV", "AzrShape", "VolHi", "VolHi2") or v[0].startswith("Dis")]
    s = g.custom("雲影圖", DIS_CODE + "return AzrSM_Draw(Uv, Sq, normalize(SunL.xyz), VolOn, VolS, VolV, VolHi, VolHi2, VolHiSampler, AzrShape, VolSSampler, VolOn - 1.0);",
                 [("Uv", g.node(unreal.MaterialExpressionTextureCoordinate, -1900))] + vec + keep, unreal.CustomMaterialOutputType.CMOT_FLOAT1, include=SEA_SHADOW_USH)
    setp(s, "additional_defines", [custom_define(n) for n in ("AZR_DISTURB", "AZR_FLOW")])
    g.prop(s, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("材質編譯錯誤 %s：%s" % (mat.get_name(), err))
    EAL.save_loaded_asset(mat)
    log("雲影圖材質：" + SHADOW_MAP_MAT)
    return mat


def build_isle_cloud_map(mpc):
    """M_AzrIsleCloudMap：高過雲底的山坡收到幾成陽光，畫成固定在島上的圖（AzrSeaShadow.ush 的 AzrIC_Draw）"""
    mat = fresh_material(ISLE_CLOUD_MAT)
    if mat is None:
        return None
    setp(mat, "shading_model", unreal.MaterialShadingModel.MSM_UNLIT)
    g = Graph(mat, mpc)
    vols = shadow_inputs(g, "SunVolShadow", use_map=False)
    if vols is None:
        return None
    s = g.custom("山坡雲影圖", DIS_CODE + "return float3(AzrIC_Draw(Uv, IcBox, float2(CloudWindOffsetYM, CloudWindOffsetXM), normalize(ShSunL.xyz), IcH, VolOn, VolS, VolV, VolHi, VolHi2, VolHiSampler, AzrShape, VolSSampler, VolOn - 1.0), 0.0);",
                 [("Uv", g.node(unreal.MaterialExpressionTextureCoordinate, -1900))] + vols + tex_vec_params(g, ("IcH",), ("IcBox", "ShSunL")), unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=SEA_SHADOW_USH)
    setp(s, "additional_defines", [custom_define(n) for n in ("AZR_DISTURB", "AZR_FLOW")])
    g.prop(s, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("材質編譯錯誤 %s：%s" % (mat.get_name(), err))
    EAL.save_loaded_asset(mat)
    log("山坡雲影圖材質：" + ISLE_CLOUD_MAT)
    return mat


def build_ocean_v2(mpc, river=None):
    """river＝第三關的河水比例圖：另外建一份 M_AzrOceanV2_S3（河染成深濁綠、浪壓小），第一、二關用的那份一個字都不變"""
    tex = ocean_v2_textures()
    if tex is None:
        return None
    mat = fresh_material(OCEAN_V2_MAT + ("_S3" if river else ""))
    if mat is None:
        return None
    has_slw = hasattr(unreal.MaterialShadingModel, "MSM_SINGLE_LAYER_WATER") and hasattr(unreal, "MaterialExpressionSingleLayerWaterMaterialOutput")
    if not has_slw:
        fail("沒有 Single Layer Water：新海面需要它（散射／吸收隨離岸距離變），不建 M_AzrOceanV2")
        return None
    mat.set_editor_property("blend_mode", unreal.BlendMode.BLEND_OPAQUE)
    mat.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_SINGLE_LAYER_WATER)
    mat.set_editor_property("tangent_space_normal", False)
    mat.set_editor_property("two_sided", False)
    g = Graph(mat, mpc)
    F1, F3 = unreal.CustomMaterialOutputType.CMOT_FLOAT1, unreal.CustomMaterialOutputType.CMOT_FLOAT3
    inc = [OCEAN_USH, OCEAN_V2_USH]
    wp = g.node(unreal.MaterialExpressionWorldPosition, -1800)
    cam = g.node(unreal.MaterialExpressionCameraPositionWS, -1800)
    camrel = g.node(unreal.MaterialExpressionSubtract, -1600)
    g.connect(wp, "", camrel, "A"); g.connect(cam, "", camrel, "B")
    # 像素用「不含 WPO 的世界座標」取樣浪（浪的原始位置；法線在著色器裡用 Jacobian 換到位移後的表面）
    wp0 = g.node(unreal.MaterialExpressionWorldPosition, -1800)
    excl = _enum("WorldPositionIncludedOffsets", "WPT_EXCLUDE_ALL_SHADER_OFFSETS", "WPT_ExcludeAllShaderOffsets")
    try:
        if excl is None:
            raise RuntimeError("沒有 WorldPositionIncludedOffsets")
        setp(wp0, "world_position_shader_offset", excl)
    except Exception as e:
        fail("World Position 設不了「不含 WPO」（%s）：像素改用含 WPO 的位置取樣，浪峰附近的法線會偏一點" % e)
    gridq = g.node(unreal.MaterialExpressionSubtract, -1600)
    g.connect(wp, "", gridq, "A"); g.connect(g.param("OceanGridOrigin", True), "", gridq, "B")
    T = g.param("OceanTimeSec")
    W, C, G = g.param("OceanPackWave"), g.param("OceanPackShape"), g.param("OceanPackGrid")
    Gain, Fm, ShP, Mi, Box = (g.param(n) for n in ("OceanV2PackGain", "OceanV2PackFoam", "OceanV2PackShore", "OceanV2PackMisc", "OceanShoreBox"))
    if river:      # 河裡的浪高、碎浪、白浪收小【提案】：網頁版的河和海是同一片浪，只換顏色
        riv, F4 = [("RivT", g.texobj(river)), ("P", wp)], unreal.CustomMaterialOutputType.CMOT_FLOAT4
        Gain = g.custom("河：浪高", "return float4(X.xyz * lerp(1.0, 0.12, AzrS3_River(RivT, RivTSampler, P)), X.w);", [("X", Gain)] + riv, F4, include=S3_USH)
        ShP = g.custom("河：沒有碎浪", "return float4(X.x * (1.0 - AzrS3_River(RivT, RivTSampler, P)), X.yzw);", [("X", ShP)] + riv, F4, include=S3_USH)
        Fm = g.custom("河：沒有白浪", "float K = 1.0 - AzrS3_River(RivT, RivTSampler, P); return float4(X.xy, X.zw * K);", [("X", Fm)] + riv, F4, include=S3_USH)
    texin = [("OcA0", g.texobj(tex["A0"])), ("OcB0", g.texobj(tex["B0"])), ("OcA1", g.texobj(tex["A1"])), ("OcB1", g.texobj(tex["B1"])),
             ("OcA2", g.texobj(tex["A2"])), ("OcB2", g.texobj(tex["B2"]))]
    shore = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
    setp(shore, "parameter_name", "OceanShoreTex")
    deft = None
    for pth in ("/Engine/EngineResources/Black.Black", "/Engine/EngineResources/DefaultTexture.DefaultTexture"):
        deft = unreal.load_asset(pth)
        if deft is not None:
            break
    if deft is not None:
        setp(shore, "texture", deft)
    else:
        fail("找不到引擎的預設貼圖：岸邊距離場參數沒有預設值（OceanShoreBox.w＝0 時不會讀它）")
    texin.append(("OcShore", shore))
    # 太陽看得到幾成（4×4 小圖，海面演員每格畫 M_AzrSunVis）：沒接上時是全白＝沒擋      //occ
    sunvis = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
    setp(sunvis, "parameter_name", "OceanSunVisTex")
    white = unreal.load_asset("/Engine/EngineResources/WhiteSquareTexture.WhiteSquareTexture")
    if white is not None:
        setp(sunvis, "texture", white)
    else:
        fail("找不到引擎的白貼圖：OceanSunVisTex 沒有預設值")
    tex_args = "OcA0, OcA0Sampler, OcB0, OcB0Sampler, OcA1, OcA1Sampler, OcB1, OcB1Sampler"
    # 省時間的開關（AzrOceanV2.ush 的 AZR_OC_SKIP、AZR_OC_OFF；海面演員依 azr.OceanSkip、azr.OceanOff 寫）
    ocsw = []
    for inp in ("OcSkip", "OcOff"):
        e = g.node(unreal.MaterialExpressionScalarParameter, -1900)
        setp(e, "parameter_name", "Azr" + inp)
        setp(e, "default_value", 0.0)
        ocsw.append((inp, e))
    ocps = []      # 只有像素用的開關
    for inp in ("OcIsleTab", "OcSkyTab", "OcNoise", "OcIsleCol", "OcNight", "OcWave", "OcRate", "OcFilter"):
        e = g.node(unreal.MaterialExpressionScalarParameter, -1900)
        setp(e, "parameter_name", "Azr" + inp)
        setp(e, "default_value", 0.0)
        ocps.append((inp, e))
    # 島倒影的山高表：載入時由島演員烤好、海面演員換上（azr.OceanIsleTab）；沒換上以前開關是 0，這張預設圖不會被讀
    isletab = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
    setp(isletab, "parameter_name", "OceanIsleTab")
    setp(isletab, "texture", tex["A0"])
    setp(isletab, "sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    # 左右平均過的天空小圖：海面演員每次進場建一張 128×32 的圖換進來（azr.OceanSkyTab），沒換之前接黑圖、開關是 0
    skytab = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
    setp(skytab, "parameter_name", "AzrOcSkyTex")
    setp(skytab, "sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    setp(skytab, "texture", unreal.load_asset("/Engine/EngineResources/Black"))
    # 浪紋雜訊的亂數表：海面演員建一張 289×289 換進來（azr.OceanNoise），沒換之前接黑圖、開關是 0
    noise = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
    setp(noise, "parameter_name", "AzrOcNoiseTex")
    setp(noise, "sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
    setp(noise, "texture", unreal.load_asset("/Engine/EngineResources/Black"))
    # 月光下的雲影（azr.MoonCloudShadow）：海面演員每格寫月亮在哪、現在是不是算月亮的
    moonsh = g.node(unreal.MaterialExpressionVectorParameter, -1900)
    setp(moonsh, "parameter_name", "AzrOcMoonSh")
    setp(moonsh, "default_value", unreal.LinearColor(0.0, 0.0, 1.0, 0.0))
    # 爆炸、尾焰、曳光彈的光（azr.SeaLamps）：海面演員每格寫最亮的兩盞，沒有就是 0
    lamps = []
    for nm in ("Pl0", "Pl0c", "Pl1", "Pl1c"):
        e = g.node(unreal.MaterialExpressionVectorParameter, -1900)
        setp(e, "parameter_name", "AzrOc" + nm)
        setp(e, "default_value", unreal.LinearColor(0.0, 0.0, 0.0, 0.0))
        lamps.append(("Oc" + nm, (e, "RGBA")))
    # 三層浪的法線貼圖（azr.OceanWave）：海面演員建八張、每格重切；沒換之前接黑圖、開關是 0
    waves = []
    for nm in ('W0a', 'W0b', 'W1a', 'W1b', 'W2a', 'W2b', 'W1p', 'W1q'):
        e = g.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
        setp(e, "parameter_name", "AzrOcWave" + nm)
        setp(e, "sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
        setp(e, "texture", unreal.load_asset("/Engine/EngineResources/Black"))
        waves.append(("Oc" + nm, e))
    # 頂點位移（＋上一格，給 TSR 的速度；同舊材質）
    vs_in = [("PosCm", wp), ("CamRelCm", camrel), ("T", T), ("W", W), ("Gain", Gain), ("ShP", ShP), ("Mi", Mi), ("Box", Box), ("RangeM", g.param("OceanDisplaceRangeM")), ("SunDirection", g.param("SunDirection"))] + texin[:4] + [texin[6]] + ocsw
    vs_code = "AZR_OC_SKIP = OcSkip;\nAZR_OC_OFF = OcOff >= 64.0 ? 64.0 : 0.0;\nAZR_SEA55_ON = AzrV2_On55(SunDirection.w);\nreturn AzrOceanV2_WPO(" + tex_args + ", OcShore, OcShoreSampler, PosCm, CamRelCm, T, W, Gain, ShP, Mi, Box, RangeM);"
    wpo = g.custom("新海面位移", vs_code, vs_in, F3, include=inc)
    wpo_out = wpo
    pfs_cls = getattr(unreal, "MaterialExpressionPreviousFrameSwitch", None)
    if pfs_cls is not None:
        snap = g.param("OceanSnapDeltaCm", True)
        wp_prev = g.node(unreal.MaterialExpressionAdd, -1500)
        g.connect(wp, "", wp_prev, "A"); g.connect(snap, "", wp_prev, "B")
        rel_prev = g.node(unreal.MaterialExpressionAdd, -1500)
        g.connect(camrel, "", rel_prev, "A"); g.connect(snap, "", rel_prev, "B")
        vs_prev = [("PosCm", wp_prev), ("CamRelCm", rel_prev)] + vs_in[2:]
        wpo_p = g.custom("新海面位移（上一格，給速度）", vs_code, vs_prev, F3, include=inc)
        prev = g.node(unreal.MaterialExpressionAdd, -400)
        g.connect(wpo_p, "", prev, "A"); g.connect(snap, "", prev, "B")
        pfs = g.node(pfs_cls, -250)
        if g.connect(wpo, "", pfs, ["CurrentFrame", "Current Frame"]) and g.connect(prev, "", pfs, ["PreviousFrame", "Previous Frame"]):
            wpo_out = pfs
    else:
        fail("找不到 Previous Frame Switch 節點：海面跳格的那一格速度會錯（TSR 可能拖影）")
    g.prop(wpo_out, unreal.MaterialProperty.MP_WORLD_POSITION_OFFSET)
    # 像素：一個 Custom 節點算完全部（附加輸出），不會每個輸出各算一次浪
    ps_in = [("P0Cm", wp0), ("CamRelCm", camrel), ("T", T), ("W", W), ("Gain", Gain), ("Fm", Fm), ("ShP", ShP), ("Mi", Mi), ("Box", Box),
             ("ScatSh", g.param("OceanScattering")), ("ScatDp", g.param("OceanScatteringDeep")), ("AbsSh", g.param("OceanAbsorption")), ("AbsDp", g.param("OceanAbsorptionDeep")),
             ("SunDirection", g.param("SunDirection")), ("SunE", g.param("SunGroundIlluminance")), ("Refl", g.param("OceanReflection")),
             ("Sea22Sky", g.param("OceanSea22Sky")), ("Sea22Spark", g.param("OceanSea22Spark")),
             ("Sea22Trough", g.param("OceanSea22Trough")), ("Sea22Isle", g.param("OceanSea22Isle")), ("Sea22Haze", g.param("OceanSea22Haze")), ("Sea22Near", g.param("OceanSea22Near")), ("Sea22Line", g.param("OceanSea22Line")), ("Sea22Fly", g.param("OceanSea22Fly")), ("Sea22Grad", g.param("OceanSea22Grad")), ("Sea22Ripple", g.param("OceanSea22Ripple")), ("Sea22Night", g.param("OceanSea22Night")), ("Sea22Day", g.param("OceanSea22Day")), ("Sea22Glow", g.param("OceanSea22Glow")), ("Sea22Rich", g.param("OceanSea22Rich")), ("Sea22Shore", g.param("OceanSea22Shore")), ("Sea22High", g.param("OceanSea22High")), ("Sea22Even", g.param("OceanSea22Even")), ("Sea22Fan", g.param("OceanSea22Fan")), ("Sea22Real", g.param("OceanSea22Real")), ("Sea22Surf", g.param("OceanSea22Surf")), ("Sea22Occ", g.param("OceanSea22Occ")), ("OcSunVis", sunvis), ("Sea22KitHaze", g.param("CloudRealKitHaze")), ("Sea22SkyE", g.param("CloudSkyIrr0")), ("Sea22City", g.param("CloudRealKitCity")), ("Sea22CityE", g.param("CloudRealKitCityE")), ("Sea22CityN", g.param("CloudRealKitCityN")), ("Sea22NightA", g.param("CloudNightAmbient"))] + texin
    # 雲影：海面自己往太陽穿過固定立體雲（AzrSeaShadow.ush）。OceanVolShadow 由海面演員寫：azr.CloudVol 開著是 1，再加上層雲是 2
    vols = shadow_inputs(g, "OceanVolShadow")
    if vols is None:
        return None
    # 雲完全擋住的海不畫（azr.CloudPass.HideSea，AzrCloudPass.cpp 每格先畫好小圖：1＝這一帶的海整個在濃雲後面）。圖還沒建就接引擎的黑圖＝照常畫
    hide = g.node(unreal.MaterialExpressionTextureObject, -1900)
    hide_tex = "/Game/AzrWeather/Textures/RT_AzrCloudHide"
    hide_tex = unreal.load_asset(hide_tex) if EAL.does_asset_exist(hide_tex) else unreal.load_asset("/Engine/EngineResources/Black.Black")
    setp(hide, "texture", hide_tex)
    setp(hide, "sampler_type", unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR if isinstance(hide_tex, unreal.TextureRenderTarget2D) else unreal.MaterialSamplerType.SAMPLERTYPE_COLOR)
    ps_in += [("CloudHide", hide), ("MoonDirection", g.param("MoonDirection"))] + vols + ocsw + ocps + [("OcIsle", isletab), ("OcSky", skytab), ("OcNoiseT", noise)] + waves + lamps + [("OcMoonSh", (moonsh, "RGBA")), ("IsleDisc", g.param("OceanIsleDisc"))] + tex_vec_params(g, ("IcH",), ("IcBox",)) + isle_inputs(g) + plane_inputs(g)
    ps_code = ("if (CloudHide.SampleLevel(View.SharedPointClampedSampler, GetViewportUV(Parameters), 0).r > 0.5)\n{\n"
               # 便宜的平海：只有天空的光。太陽、月亮光路左右 30 度內照常畫（比旁邊亮很多倍，雲只透 2% 也看得到）
               "  float2 Vh = CamRelCm.xy / max(length(CamRelCm.xy), 1.0);\n"
               "  bool Path = (SunDirection.w > -4.0 && dot(Vh, SunDirection.xy / max(length(SunDirection.xy), 1e-4)) > 0.866) || (SunDirection.w < 0.0 && MoonDirection.z > 0.0 && dot(Vh, MoonDirection.xy / max(length(MoonDirection.xy), 1e-4)) > 0.866);\n"
               "  [branch] if (!Path)\n  {\n"
               "    float3 Sk = max(float3(dot(View.SkyIrradianceEnvironmentMap[0], float4(0, 0, 1, 1)), dot(View.SkyIrradianceEnvironmentMap[1], float4(0, 0, 1, 1)), dot(View.SkyIrradianceEnvironmentMap[2], float4(0, 0, 1, 1))), 0.0) * View.SkyLightColor.rgb;\n"
               "    AzrRough = 1.0; AzrFoam = 0.0; AzrScat = ScatDp.rgb; AzrAbs = AbsDp.rgb; AzrSss = 0.0; AzrDeep = 1.0; AzrHit = 1.0; AzrLit = 0.0;\n"
               "    AzrIsl = Sk * (0.02 + 0.98 * pow(1.0 - saturate(-CamRelCm.z / max(length(CamRelCm), 1.0)), 5.0)) * saturate(Refl * 1.5);\n"
               "    return float3(0, 0, 1);\n  }\n}\n"
               "float3 OcMv = AzrOc_Stagger(OcRate, Parameters.SvPosition.y, P0Cm);\nP0Cm += OcMv;\nCamRelCm += OcMv;\nAZR_OC_SKIP = OcSkip;\nAZR_OC_OFF = OcOff;\nAZR_OC_ISLETAB = OcIsleTab;\nAZR_OC_SKYTAB = OcSkyTab;\nAZR_OC_NOISE = OcNoise;\nAZR_OC_ISLECOL = OcIsleCol;\nAZR_OC_NIGHT = OcNight;\nAZR_OC_WAVE = saturate(OcWave);\nAZR_OC_FILTER = OcFilter;\nAZR_ISLE_DISC = IsleDisc;\nAZRSS_MOON = OcMoonSh;\nAZR_SEA_MOON = OcMoonSh;\nAZR_SEA_SUN = 1.0;\nif (!AzrOc_Off(8.0)) AZR_SEA_SUN = AzrSea_Lit(P0Cm, CamRelCm, float2(CloudWindOffsetYM, CloudWindOffsetXM), VolOn, VolK, VolS, VolV, ShA, ShB, ShC, ShW, VolHi, VolHi2, VolHiSampler, AzrShape, VolSSampler, VolOn - 1.0) * " + ISLE_LIT % "P0Cm" + " * " + PLANE_LIT % ("P0Cm", "length(CamRelCm) * 0.01") + ";\nAZR_SEA55_ON = AzrV2_On55(SunDirection.w);\nAZR_SEA22_SKY = saturate(Sea22Sky);\nAZR_SEA22_SPARK = saturate(Sea22Spark);\nAZR_SEA22_TROUGH = saturate(Sea22Trough);\nAZR_SEA22_ISLE = saturate(Sea22Isle);\nAZR_SEA22_HAZE = saturate(Sea22Haze);\nAZR_SEA22_NEAR = saturate(Sea22Near);\nAZR_SEA22_LINE = saturate(Sea22Line);\nAZR_SEA22_FLY = saturate(Sea22Fly);\nAZR_SEA22_GRAD = saturate(Sea22Grad);\nAZR_SEA22_RIPPLE = saturate(Sea22Ripple);\nAZR_SEA22_NIGHT = saturate(Sea22Night);\nAZR_SEA22_DAY = saturate(Sea22Day);\nAZR_SEA22_GLOW = saturate(Sea22Glow);\nAZR_SEA22_RICH = saturate(Sea22Rich);\nAZR_SEA22_SHORE = saturate(Sea22Shore);\nAZR_SEA22_HIGH = saturate(Sea22High);\nAZR_SEA22_EVEN = saturate(Sea22Even);\nAZR_SEA22_FAN = saturate(Sea22Fan);\nAZR_SEA22_REAL = saturate(Sea22Real) * saturate(100.0 * (Sea22Sky + Sea22Glow + Sea22Spark));\nAZR_SEA50_SURF = saturate(Sea22Surf) * saturate(100.0 * (Sea22Sky + Sea22Glow + Sea22Spark));\nAZR_SEA22_VIS = AzrV2_SunVis(OcSunVis, View.SharedBilinearClampedSampler, Sea22Occ);\nAZR_SEA22_KITHAZE = saturate(Sea22KitHaze);\nAZR_SEA22_KITLUM = dot(Sea22SkyE.rgb, float3(0.2126, 0.7152, 0.0722));\nAZR_SEA22_CITY = float3(Sea22City, Sea22CityE, Sea22CityN);\nAZR_SEA22_CITYLUM = Sea22NightA.z / 0.034;\n"      # 要在 Surface 之前寫入
               "AzrV2Out S = AzrOceanV2_Surface(" + tex_args + ", OcA2, OcA2Sampler, OcB2, OcB2Sampler, OcShore, OcShoreSampler, OcIsle, View.SharedBilinearWrappedSampler, OcSky, OcSkySampler, OcNoiseT, View.SharedBilinearWrappedSampler, OcW0a, OcW0b, OcW1a, OcW1b, OcW2a, OcW2b, OcW1p, OcW1q, View.SharedTrilinearWrappedSampler, P0Cm, CamRelCm, T, W, Gain, Fm, ShP, Mi, Box, "
               "ScatSh.rgb, ScatDp.rgb, AbsSh.rgb, AbsDp.rgb, SunDirection, SunE.rgb);\n"
               "AzrRough = S.Rough;\nAzrFoam = S.Foam;\nAzrScat = S.Scat;\nAzrAbs = S.Abs;\nAzrSss = S.Sss;\nAzrDeep = S.Deep;\nAzrLit = S.Lit;\n"
               "float3 V = normalize(-CamRelCm);\n"
               "[branch] if (OcPl0c.r > 0.0)\n{\n  AzrSss += AzrV2_PointLight(P0Cm * 0.01, S.Normal, V, S.Rough, OcPl0, OcPl0c.rgb) * (OcPl0.w < 0.0 ? AzrIsle_Blast(P0Cm * 0.01, OcPl0.xyz, IcH, IcBox) : 1.0);\n  [branch] if (OcPl1c.r > 0.0) AzrSss += AzrV2_PointLight(P0Cm * 0.01, S.Normal, V, S.Rough, OcPl1, OcPl1c.rgb);\n}\n"
               "uint2 Px = uint2(Parameters.SvPosition.xy);\n"
               "float2 Rnd = float2(ViewScalarBlueNoise(Px, View.StateFrameIndex), ViewScalarBlueNoise(Px + uint2(37, 71), View.StateFrameIndex));\n"
               # 這份亂數每格都換，本來靠抗鋸齒抹平；海面不套抗鋸齒（導演 12-27 19:02），濾波開著就不用亂數：那份起伏全部留在粗糙度
               "float RndPart = 0.9;\nif (AZR_OC_FILTER > 0.5) { Rnd = float2(0.5, 0.5); RndPart = 0.0; }\n"
               "float DistM = length(CamRelCm) * 0.01;\nfloat RjR = AzrV2_ReflRough(S.Rough, DistM);\n"
               "float4 Jn = AzrV2_JitterNormal(S.Normal, V, RjR, Rnd, RndPart, DistM);\n"
               "AzrRough = max(Jn.w, AzrV2_ReflMinRough(DistM));\n"
               "float3 Rf = reflect(-V, AzrV2_JitterNormal(S.NormalIsl, V, RjR, Rnd, RndPart, DistM).xyz);\nRf.z = abs(Rf.z);\n"
               "float3 SkyL = max(float3(dot(View.SkyIrradianceEnvironmentMap[0], float4(0, 0, 1, 1)), dot(View.SkyIrradianceEnvironmentMap[1], float4(0, 0, 1, 1)), dot(View.SkyIrradianceEnvironmentMap[2], float4(0, 0, 1, 1))), 0.0) * View.SkyLightColor.rgb;\n"
               "float3 SunN = SunE.rgb / max(sin(radians(max(SunDirection.w, 0.0))), 0.08) * smoothstep(-2.0, 3.0, SunDirection.w);\n"
               "float Az = (Rnd.y - 0.5) * (Rnd.x + 0.3) * 0.075;\nfloat3 Ri = float3(Rf.x - Rf.y * Az, Rf.y + Rf.x * Az, Rf.z);\n"      # 左右也散開一點，島倒影的邊才不會像刀切
               "float Hit = 0.0, HitZ = 0.0;\n"      # Hit＝島蓋住多少（0～1，柔邊；r13d 以前是 step，每片浪面不是全島就是全天）
               "float4 Isl = float4(0.0, 0.0, 0.0, 0.0);\n"
               # azr.OceanSkip 2：太陽 9 度以下、夜裡，島的倒影在 AzrOceanV2_Surface 已經算進去了，這裡再疊一次既重複又花時間
               "if ((OcSkip < 1.5 && OcIsleCol < 0.5) || AZR_OC_K49 < 0.999) Isl = AzrV2_IslandReflect(OcShore, OcShoreSampler, OcIsle, View.SharedBilinearWrappedSampler, P0Cm.xy * 0.01, Ri, Box, normalize(SunDirection.xyz), SunN, SkyL, AzrV2_ReflWidth(S.Rough, DistM), frac(Rnd.x + Rnd.y * 7.0), Hit, HitZ);\n"
               "if (Hit > 0.0)\n{\n"
               "#if MATERIAL_SHADINGMODEL_SINGLELAYERWATER && !HIT_PROXY_SHADER && !SCENE_TEXTURES_DISABLED\n"
               "  float3 HitRel = CamRelCm + float3(Ri.xy * (Isl.w * 100.0 / max(length(Ri.xy), 1e-4)), HitZ * 100.0);\n"
               "  float4 Hc = mul(float4(HitRel + ResolvedView.TranslatedWorldCameraOrigin, 1.0), ResolvedView.TranslatedWorldToClip);\n"
               "  float2 Hs = Hc.xy / max(Hc.w, 1.0);\n"
               "  if (Hc.w > 1.0 && all(abs(Hs) < 0.995))\n  {\n"
               "    float2 Huv = Hs * ResolvedView.ScreenPositionScaleBias.xy + ResolvedView.ScreenPositionScaleBias.wz;\n"
               "    float Hd = ConvertFromDeviceZ(SingleLayerWater.SceneDepthWithoutSingleLayerWaterTexture.SampleLevel(View.SharedPointClampedSampler, Huv, 0).r);\n"
               "    float Kd = (1.0 - smoothstep(0.5, 1.0, abs(Hd - Hc.w) / (0.08 * Hc.w + 30000.0))) * (1.0 - smoothstep(0.90, 0.995, max(abs(Hs.x), abs(Hs.y))));\n"      # 畫面取色和自己配的顏色之間也漸變
               "    if (Kd > 0.0) Isl.rgb = lerp(Isl.rgb, SingleLayerWater.SceneColorWithoutSingleLayerWaterTexture.SampleLevel(View.SharedBilinearClampedSampler, Huv, 0).rgb * ResolvedView.OneOverPreExposure, Kd);\n"
               "  }\n#endif\n"
               "  Isl.rgb = AzrV2_ReflTint(lerp(Isl.rgb, SkyL * 0.9, 1.0 - exp(-Isl.w / 90000.0)), SkyL, S.Deep, DistM);\n}\n"
               "float Fr = (0.02 + 0.98 * pow(1.0 - saturate(dot(V, Jn.xyz)), 5.0)) * saturate(Refl * 1.5);\n"
               # azr.OceanIsleCol：日落、夜晚的海（K49）把島真正的顏色照天空倒影同一份反射量加進去；先抓畫面上那座山，抓不到（畫面外、被別的東西擋住）才照天光和太陽算
               "[branch] if (AzrV2_gIsW > 0.0005)\n{\n"
               "  float3 IsC = float3(0.0, 0.0, 0.0);\n  float Ks = 0.0;\n  float2 Id = AzrV2_gIsR.xy / max(length(AzrV2_gIsR.xy), 1e-4);\n"
               "#if MATERIAL_SHADINGMODEL_SINGLELAYERWATER && !HIT_PROXY_SHADER && !SCENE_TEXTURES_DISABLED\n"
               "  float4 Ic = mul(float4(CamRelCm + float3(Id * AzrV2_gIsH.x, AzrV2_gIsH.y) * 100.0 + ResolvedView.TranslatedWorldCameraOrigin, 1.0), ResolvedView.TranslatedWorldToClip);\n"
               "  float2 Ip = Ic.xy / max(Ic.w, 1.0);\n"
               "  float Io = max(max(abs(Ip.x), abs(Ip.y)) - 0.98, 0.0);\n"      # 打中的點跑出畫面多遠（半個畫面＝1）
               "  [branch] if (Ic.w > 1.0 && Io < 1.2)\n  {\n"
               "    float2 Iuv = clamp(Ip, -0.98, 0.98) * ResolvedView.ScreenPositionScaleBias.xy + ResolvedView.ScreenPositionScaleBias.wz;\n"
               "    float Dz = ConvertFromDeviceZ(SingleLayerWater.SceneDepthWithoutSingleLayerWaterTexture.SampleLevel(View.SharedPointClampedSampler, Iuv, 0).r);\n"
               "    Ks = (1.0 - smoothstep(0.5, 1.0, abs(Dz - Ic.w) / ((0.08 * Ic.w + 30000.0) * (1.0 + 2.0 * Io)))) * (1.0 - smoothstep(0.0, 1.2, Io));\n"      # 剛出畫面的先沿用畫面邊上那塊山，出去越遠越換成自己算的：以前在邊上 5% 內換完，貼近島時海上多一條直邊的紅帶（ROG 12-27）
               "    if (Ks > 0.0) IsC = SingleLayerWater.SceneColorWithoutSingleLayerWaterTexture.SampleLevel(View.SharedBilinearClampedSampler, Iuv, 0).rgb * ResolvedView.OneOverPreExposure * Ks;\n"
               "  }\n#endif\n"
               "  [branch] if (Ks < 0.999) IsC += AzrV2_IslandShade(OcShore, OcShoreSampler, P0Cm.xy * 0.01 + Id * AzrV2_gIsH.x, Box, normalize(SunDirection.xyz), SunN * AZR_SEA_SUN, SkyL) * (1.0 - Ks);\n"
               # 山到這片海之間還隔著空氣：用引擎同一份大氣透視，照倒影走的距離讀一次（畫面上那座山的顏色還沒疊空氣）
               "  float4 IsA = MaterialExpressionSkyAtmosphereAerialPerspective(Parameters, ResolvedView.TranslatedWorldCameraOrigin + float3(Id * (AzrV2_gIsH.x * 100.0), 0.0));\n"
               "  IsA.rgb = min(IsA.rgb, AzrV2_gIsA * (1.0 - IsA.a));\n"      # 空氣再厚，也不會比海映到的海平線天更亮：旁邊的海用的就是那份天色，兩邊才對得上
               "  AzrSss += (IsC * IsA.a + IsA.rgb) * AzrV2_gIsW;\n}\n"
               "AzrIsl = Isl.rgb * (Fr * Hit) * (1.0 - S.Foam) * (OcIsleCol > 0.5 ? 1.0 - AZR_OC_K49 : 1.0);\nAzrHit = max(Hit, AzrV2_ReflDown(S.Normal, V, DistM));\n"
               "AzrHit = 1.0 - (1.0 - AzrHit) * lerp(1.0, min(1.0, 0.45 / max(Refl, 0.01)), AzrV2_gGlow);\n"      # 遠海換成同方位天色時，引擎自己的倒影不再依各天空的 OceanReflection 疊上去（1.0 的天空會整片發白）
               "if (Refl < 1.0) AzrHit = 1.0 - (1.0 - AzrHit) * lerp(1.0, 1.0 / max(Refl, 0.3), AzrV2_gSun);\n"      # 白天海調藍（azr.SeaMid）只收天空的倒影，太陽的亮光照舊
               # 打中島時鏡面反射關成 0，引擎會以為這裡完全不反光、把水裡的光整份放出來 → 暗崖下面反而發亮；自己扣掉反射走的那一份（總消光不變）
               "float3 ScLost = AzrScat * (Hit * Fr);\nAzrScat -= ScLost;\nAzrAbs += ScLost;\nAzrV2_gOutScat = AzrScat;\nAzrV2_gOutAbs = AzrAbs;\n"
               "return Jn.xyz;")
    surf = g.custom("新海面：法線＋粗糙度＋泡沫＋水色＋浪頭透光", ps_code, ps_in, F3, include=inc + [SEA_SHADOW_USH, ISLE_SHADOW_USH, PLANE_SHADE_USH],
                    outputs=[("AzrRough", F1), ("AzrFoam", F1), ("AzrScat", F3), ("AzrAbs", F3), ("AzrSss", F3), ("AzrDeep", F1), ("AzrIsl", F3), ("AzrHit", F1), ("AzrLit", F3)])
    g.prop(g.custom("河：水面平一點", "return normalize(lerp(N, float3(0.0, 0.0, 1.0), 0.6 * AzrS3_River(RivT, RivTSampler, P)));", [("N", surf)] + riv, F3, include=S3_USH) if river else surf, unreal.MaterialProperty.MP_NORMAL)
    g.prop(surf, unreal.MaterialProperty.MP_ROUGHNESS, "AzrRough")
    gweb = g.param("OceanGridWeb")
    hz_mul, hz_add, hz_note = haze_nodes(g, wp, cam, camrel)
    pv = g.param("OceanWebPreview")
    keep = g.custom("預覽器黑海：保留比例 1 − pv", "return 1.0 - saturate(Pv);", [("Pv", pv)], F1, include=None)
    base = g.custom("新海面表層顏色（泡沫＋舊網格畫法）",
                    "float4 L = AzrOcean_Grid(GridQCm, GridWeb >= 0.5 ? 0.0 : G.x, G.y, G.z);\nreturn lerp(FoamCol.rgb, L.rgb, L.a);",
                    [("GridQCm", gridq), ("G", G), ("GridWeb", gweb), ("FoamCol", g.param("OceanFoamColor"))], F3, include=OCEAN_USH)
    base = g.custom("泡沫也吃雲影", "return Base * Lit;", [("Base", base), ("Lit", (surf, "AzrLit"))], F3, include=None)
    g.prop(mul_node(g, mul_node(g, base, hz_mul), keep), unreal.MaterialProperty.MP_BASE_COLOR)
    spec = g.node(unreal.MaterialExpressionMultiply, -700)
    g.connect(g.const(0.25), "", spec, "A"); g.connect(g.param("OceanReflection"), "", spec, "B")
    nohit = g.custom("島的倒影蓋住天空的倒影", "return 1.0 - Hit;", [("Hit", (surf, "AzrHit"))], F1, include=None)
    g.prop(mul_node(g, mul_node(g, spec, lum_node(g, hz_mul)), mul_node(g, keep, nohit)), unreal.MaterialProperty.MP_SPECULAR)
    emis = g.custom("網格自發光", "return AzrOcean_GridEmissive(GridQCm, G, GridWeb);", [("GridQCm", gridq), ("G", G), ("GridWeb", gweb)], F3)
    emis_out = emis
    if hasattr(unreal, "MaterialExpressionEyeAdaptationInverse"):
        ea = g.node(unreal.MaterialExpressionEyeAdaptationInverse, -400)
        if g.connect(emis, "", ea, ["LightValueInput", "Light Value", "LightValue"]):
            emis_out = ea
    nap = g.node(unreal.MaterialExpressionSkyAtmosphereAerialPerspective, -1000)
    MEL.connect_material_expressions(wp, "", nap, "WorldPosition") or MEL.connect_material_expressions(wp, "", nap, "World Position")
    nh = g.custom("夜晚遠景", "return NA.rgb * 3.4 * (1.0 - exp(-length(CamRelCm) * 0.01 * NA.w)) / max(Ap.a, 0.04);", [("Ap", nap), ("NA", g.param("CloudNightAmbient")), ("CamRelCm", camrel)], F3, include=None)
    sss = g.custom("浪頭透光 × 薄霧 × 預覽器", "return (Sss + Isl) * M * K;", [("Sss", (surf, "AzrSss")), ("Isl", (surf, "AzrIsl")), ("M", hz_mul), ("K", keep)], F3, include=None)
    g.prop(add_node(g, add_node(g, add_node(g, mul_node(g, emis_out, hz_mul), hz_add), nh), sss), unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    op = g.custom("泡沫與網格覆蓋率",
                  "float g = AzrOcean_Grid(GridQCm, GridWeb >= 0.5 ? 0.0 : G.x, G.y, G.z).a;\nreturn lerp(saturate(Foam + g - Foam * g), 1.0, saturate(Pv));",
                  [("Foam", (surf, "AzrFoam")), ("GridQCm", gridq), ("G", G), ("GridWeb", gweb), ("Pv", pv)], F1, include=OCEAN_USH)
    g.prop(op, unreal.MaterialProperty.MP_OPACITY)
    # 水色、吸收這兩格不可以直接接 surf：引擎把單層水的每個輸出各編成一個函式，接上去整片海就各重算一次（12-27 查到以前每個像素算了三次）。
    # 改讀 surf 算完時存下來的那一份（AzrOceanV2.ush 的 static）；引擎一定先算材質的法線、顏色，才問這兩格
    kept = [g.custom(d, "return %s;" % v, [], F3, include=inc) for d, v in (("水色（surf 算好的）", "AzrV2_gOutScat"), ("吸收（surf 算好的）", "AzrV2_gOutAbs"))]
    out = g.node(unreal.MaterialExpressionSingleLayerWaterMaterialOutput, -200)
    body = g.custom("海水濃淡（V2）", "if (frac(floor(OcOff / 32.0) * 0.5) > 0.25) return Scat;\nreturn Scat * lerp(1.0, AzrOcean_BodyVar(PosCm, T, W.z, lerp(0.25, 1.0, saturate(Tq.a * 2.5))), lerp(0.15, 0.75, smoothstep(500.0, 4000.0, length(CamRelCm) * 0.01)));",      # 近處收掉：不然低飛時像一塊塊礁石，蓋過浪
                    [("PosCm", wp), ("CamRelCm", camrel), ("T", T), ("W", W), ("Scat", kept[0]), ("Tq", g.param("OceanScattering")), ocsw[1]], F3)
    if river:      # 散射、吸收換成濁水的：顏色由太陽和天空照出來，夜裡跟著暗
        body = g.custom("河：散射", "return lerp(S, AZR_S3_RIVER * AZR_S3_MURK, AzrS3_River(RivT, RivTSampler, P));", [("S", body)] + riv, F3, include=S3_USH)
        kept[1] = g.custom("河：吸收", "return lerp(S, (1.0 - AZR_S3_RIVER) * AZR_S3_MURK, AzrS3_River(RivT, RivTSampler, P));", [("S", kept[1])] + riv, F3, include=S3_USH)
    g.connect(mul_node(g, body, keep), "", out, ["ScatteringCoefficients", "Scattering Coefficients"])
    g.connect(kept[1], "", out, ["AbsorptionCoefficients", "Absorption Coefficients"])
    g.connect(g.param("OceanPhaseG"), "", out, ["PhaseG", "Phase G"])
    g.connect(g.const(1.0), "", out, ["ColorScaleBehindWater", "Color Scale Behind Water"])
    MEL.layout_material_expressions(mat)
    for err in (MEL.recompile_material(mat) or []):
        fail("材質編譯錯誤 %s：%s" % (mat.get_name(), err))
    EAL.save_loaded_asset(mat)
    log("新海面材質：%s（薄霧：%s）" % (OCEAN_V2_MAT, hz_note))
    return mat


# ------------------------------------------------------------------ 3. 島嶼地形材質
def build_terrain(mpc):
    mat = fresh_material(TERRAIN_MAT)
    if mat is None:
        return None
    mat.set_editor_property("blend_mode", unreal.BlendMode.BLEND_OPAQUE)
    mat.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_DEFAULT_LIT)
    setp(mat, "used_with_nanite", True)      # 投影子的那份地形是 Nanite，也用這個材質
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
def place_actors(ocean_mat, terrain_mat, mpc, ocean_v2=None):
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
        if ocean_v2 is not None:
            try:
                oc.set_editor_property("ocean_material_v2", ocean_v2)
            except Exception as e:
                fail("海面演員沒有 OceanMaterialV2 欄位（模組沒重新編譯？）：%s" % e)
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
    if ONLY == "ocean_s3":      # 只建第三關的海面（先跑 build_stage3.py 的 R 步驟）
        x = EAL.load_asset(S3_RIVER)
        build_ocean_v2(mpc, x) if x else fail("沒有第三關的河水比例圖 " + S3_RIVER)
        log("完成（第三關的海面）")
        return
    if ONLY == "ocean_v2":
        build_ocean_v2(mpc)
        if EAL.does_asset_exist(S3_RIVER): build_ocean_v2(mpc, EAL.load_asset(S3_RIVER))
        build_sun_shadow(mpc)
        build_isle_shadow(mpc)
        build_blast_shade(mpc)
        build_shadow_map(mpc)
        build_isle_cloud_map(mpc)
        log("完成（只重建新海面、太陽雲影的材質）")
        return
    ocean = build_ocean(mpc)
    ocean_v2 = build_ocean_v2(mpc)
    build_sun_shadow(mpc)
    build_isle_shadow(mpc)
    build_blast_shade(mpc)
    build_shadow_map(mpc)
    build_isle_cloud_map(mpc)
    terrain = build_terrain(mpc)
    place_actors(ocean, terrain, mpc, ocean_v2)
    log("完成")


main()
