# -*- coding: utf-8 -*-
"""天氣實驗室的雲與天空資產：雲的噪聲貼圖、體積貼圖、MPC_AzrWeather、體積雲材質 M_AzrCloud、關卡 WeatherLab。

用法（ROG，無介面；先跑 tools/ue/convert_cloud_textures.py 產生貼圖）：
  python -I tools/ue/convert_cloud_textures.py D:/Azure_Unreal/ue_import/clouds
  UnrealEditor-Cmd.exe <repo>/ue/AzureRequiem.uproject -run=pythonscript -script="<repo>/ue/Scripts/build_weather_content.py"
  貼圖資料夾不是 D:/Azure_Unreal/ue_import/clouds 時：設環境變數 AZR_CLOUD_TEX_DIR=<資料夾>（或在 -script="... <資料夾>" 後面加參數）
  也可以在編輯器的 Python 主控台執行同一個檔案。之後再跑 build_ground_content.py（海面、島嶼會放進這裡建的關卡）。

做的事（重跑安全 / idempotent）：
  1. /Game/AzrWeather/Textures/Clouds：匯入 4 張圖（重跑時覆蓋），設成線性、不壓縮失真的格式
  2. VT_AzrCloudShape（128³）、VT_AzrCloudShapeDetail（32³）：VolumeTexture，從切片圖建（Source2DTexture＋切片大小）
  3. /Game/AzrWeather/MPC_AzrWeather：沒有就建；照 ue/Config/AzrWeather_MPC.json（參數總表產生的清單，含 Sky*／Sun*／Moon*／
     Fog*／Cloud*／Ocean*／Post*）補上缺的純量與向量（已存在的不動、不刪）。其他人要加的參數：寫進總表（會進 json），
     或加在下面 EXTRA_MPC_SCALARS／EXTRA_MPC_VECTORS
  4. /Game/AzrWeather/Materials/M_AzrCloud：Volume domain、Additive、三個 Custom 節點（保守密度、消光、反照率）
     #include /Project/AzrWeather/AzrCloud.ush（ue/Shaders/AzrCloud.ush；AzrWeather 模組啟動時對應虛擬路徑）；整張圖每次重建
  5. /Game/AzrWeather/Maps/WeatherLab：沒有就建空白關卡；確保有 SkyAtmosphere、太陽（大氣光 0）、月亮（大氣光 1）、
     SkyLight（即時擷取）、ExponentialHeightFog（體積霧）、VolumetricCloud（M_AzrCloud）、無邊界 PostProcessVolume、
     AAzrWeatherDirector（模組有載入才放）。已經有的不重複放（認類別；兩盞平行光認標籤 AzrSun／AzrMoon）
  6. 專案預設關卡（DefaultEngine.ini 的 GameMapsSettings）設成 WeatherLab

未實測：整個腳本還沒在 UE 5.9 跑過（雲端沒有 UE）。不確定的 API 都有防護，失敗會印「【失敗】/ FAILED」並繼續；
  最後印出失敗清單。不確定的地方見 ue/Shaders/README.md「未實測與不確定的 UE API」。
"""
import json
import math
import os
import sys

import unreal

# ------------------------------------------------------------------ 路徑
ROOT = "/Game/AzrWeather"
TEX_DIR = ROOT + "/Textures/Clouds"
MPC_PATH = ROOT + "/MPC_AzrWeather"
MAT_PATH = ROOT + "/Materials/M_AzrCloud"
MAP_PATH = ROOT + "/Maps/WeatherLab"
CLOUD_USH = "/Project/AzrWeather/AzrCloud.ush"
DEFAULT_TEX_SRC = "D:/Azure_Unreal/ue_import/clouds"

MEL = unreal.MaterialEditingLibrary
EAL = unreal.EditorAssetLibrary
AT = unreal.AssetToolsHelpers.get_asset_tools()
ALWAYS = getattr(unreal, "PropertyAccessChangeNotifyMode", None)
FAILS = []

# 其他人要補進 MPC、但總表（ue/Config/AzrWeather_MPC.json）還沒有的參數：(名稱, 預設值)。雲這邊目前沒有
EXTRA_MPC_SCALARS = []
EXTRA_MPC_VECTORS = []      # (名稱, (r, g, b, a))

# 雲材質讀的 MPC 純量 → AzrCloud.ush 的 AzrCloudParams 欄位（HLSL 運算式；左邊同時是 Custom 節點的輸入名稱）
#   名稱來自 ue/Source/AzrWeather/Public/Core/AzrWeatherParamTable.h（FM 旗標）與 AzrWeatherMpc.h（導演程式算出來的）
CLOUD_MPC_FIELDS = [
    ("CloudBaseFt", "P.BaseFt = CloudBaseFt;"),
    ("CloudTopFt", "P.TopFt = CloudTopFt;"),
    ("CloudTowerFt", "P.TowerFt = CloudTowerFt;"),
    ("CloudLowFt", "P.LowFt = CloudLowFt;"),
    ("CloudCoverage", "P.Coverage = CloudCoverage;"),
    ("CloudDensity", "P.Density = CloudDensity;"),
    ("CloudAltoAmount", "P.AltoAmount = CloudAltoAmount;"),
    ("CloudAltoBaseFt", "P.AltoBaseFt = CloudAltoBaseFt;"),
    ("CloudAltoThickFt", "P.AltoThickFt = CloudAltoThickFt;"),
    ("CloudCirrusAmount", "P.CirrusAmount = CloudCirrusAmount;"),
    ("CloudCirrusBaseFt", "P.CirrusBaseFt = CloudCirrusBaseFt;"),
    ("CloudCirrusThickFt", "P.CirrusThickFt = CloudCirrusThickFt;"),
    ("CloudCirrusSparsity", "P.CirrusExp = CloudCirrusSparsity;"),
    ("CloudTowerActivity", "P.TowerForm.x = CloudTowerActivity;"),
    ("CloudTowerBreadth", "P.TowerForm.y = CloudTowerBreadth;"),
    ("CloudAnvil", "P.TowerForm.z = CloudAnvil;"),
    ("CloudUnderside", "P.TowerForm.w = CloudUnderside;"),
    ("CloudTowerAmount", "P.TowerAmount = CloudTowerAmount;"),
    ("CloudBaseRelief", "P.BaseRelief = CloudBaseRelief;"),
    ("CloudLowCumulus", "P.LowCumulus = CloudLowCumulus;"),
    ("CloudScale", "P.WeatherRepeat = 70.0 / max(CloudScale, 0.01);"),
    ("CloudDetailErosion", "P.DetailAmount = CloudDetailErosion;"),
    ("CloudShapeBias", "P.ShapeBias = CloudShapeBias;"),
    ("CloudTurbulence", "P.TurbDisp = CloudTurbulence;"),
    ("CloudScattering", "P.Scattering = CloudScattering;"),
    ("CloudAbsorption", "P.Absorption = CloudAbsorption;"),
    ("CloudWindOffsetXM", ""),      # 下面 AzrCloud_ApplyWind 用（UE +X＝北）
    ("CloudWindOffsetYM", ""),      # （UE +Y＝東）
    ("CloudTimeSec", ""),
    ("CloudSeed", ""),
]
# 【提案】1＝3D 雜訊與亂流圖跟著風移動（整朵雲被吹走）；0＝網頁版（只有天氣圖移動）。風 0 時兩者相同
CLOUD_NOISE_ADVECT = 1.0
# 消光換算（網頁版是 1/m）。UE 體積雲材質 Extinction 的單位【未實測】：ROG 上第一次看到雲時若整片太淡／太濃，只改這個數字
CLOUD_EXTINCTION_SCALE = 1.0

# Volumetric Advanced Output 的固定值（網頁版：scatterAnisotropy1 0.84、2 −0.25、mix 0.58；GROUND_BOUNCE 開）【提案：光線最後由導演調】
VAO_SETTINGS = [
    ("const_phase_g", 0.84),
    ("const_phase_g2", -0.25),
    ("const_phase_blend", 0.58),
    ("multi_scattering_approximation_octave_count", 2),      # UE 最多 2（網頁 8 個八度）
    ("ray_march_volume_shadow", True),
    ("ground_contribution", True),
    ("gray_scale_material", True),      # 雲的參數只有灰階（消光、反照率），光照仍是彩色
]

# 雲層（UE Volumetric Cloud 元件）的初始值；之後由 AAzrWeatherDirector 每格寫（CloudLayerBottomKm／CloudLayerHeightKm）
#   平面世界：雲的高度用世界 Z，但 UE 的雲層是繞著星球的球殼，距離 d 處平面上高度 h 的點在球殼裡的高度是 h＋d²／2R。
#   雲層頂要多留 d²／2R 才不會把遠處雲頂切掉【提案】d＝200 km → 3.1 km（見 README「平面與 UE 的球殼」）
EARTH_R_KM = 6360.0
FLAT_MARGIN_DIST_KM = 200.0
CLOUD_TRACING_MAX_KM = 300.0      # 網頁 maxRayDistance 300 km【提案】


def log(msg):
    unreal.log("[build_weather_content] " + msg)


def fail(msg):
    FAILS.append(msg)
    unreal.log_warning("[build_weather_content]【失敗】/ FAILED: " + msg)


def setp(obj, name, value):
    """set_editor_property 並觸發 PostEditChange（VolumeTexture、MPC、Custom 節點、Collection Parameter 需要）"""
    try:
        if ALWAYS is not None:
            obj.set_editor_property(name, value, ALWAYS.ALWAYS)
        else:
            obj.set_editor_property(name, value)
        return True
    except Exception as e:
        fail("設定 %s.%s 失敗 / cannot set (%s)" % (obj.get_name() if hasattr(obj, "get_name") else obj, name, e))
        return False


def enum(cls_name, *names):
    """取 unreal 列舉值，名稱各版本不同時依序試"""
    cls = getattr(unreal, cls_name, None)
    if cls is None:
        return None
    for n in names:
        if hasattr(cls, n):
            return getattr(cls, n)
    return None


def load_or_create(path, cls, factory):
    if EAL.does_asset_exist(path):
        a = EAL.load_asset(path)
        if a is not None:
            return a
    d, n = path.rsplit("/", 1)
    EAL.make_directory(d)
    return AT.create_asset(n, d, cls, factory)


def tex_src_dir():
    for a in sys.argv[1:]:
        if os.path.isdir(a):
            return a
    return os.environ.get("AZR_CLOUD_TEX_DIR", DEFAULT_TEX_SRC)


# ------------------------------------------------------------------ 1. 匯入貼圖 / import textures
def import_texture(src_dir, file_name, asset_name):
    path = os.path.join(src_dir, file_name)
    if not os.path.isfile(path):
        fail("找不到 %s（先跑 tools/ue/convert_cloud_textures.py）/ missing source file" % path)
        return None
    EAL.make_directory(TEX_DIR)
    task = unreal.AssetImportTask()
    task.set_editor_property("filename", path)
    task.set_editor_property("destination_path", TEX_DIR)
    task.set_editor_property("destination_name", asset_name)
    task.set_editor_property("replace_existing", True)
    task.set_editor_property("automated", True)
    task.set_editor_property("save", False)
    AT.import_asset_tasks([task])
    tex = EAL.load_asset(TEX_DIR + "/" + asset_name)
    if tex is None:
        fail("匯入失敗 / import failed: " + path)
    return tex


def set_texture_settings(tex, gray, mips):
    """線性、不失真：灰階 → G8（TC_Grayscale）；RGBA → BGRA8（TC_VectorDisplacementmap）；重複、不串流"""
    if tex is None:
        return
    setp(tex, "srgb", False)
    cs = enum("TextureCompressionSettings", "TC_GRAYSCALE", "TC_Grayscale") if gray else \
        enum("TextureCompressionSettings", "TC_VECTOR_DISPLACEMENTMAP", "TC_VectorDisplacementmap")
    if cs is not None:
        setp(tex, "compression_settings", cs)
    mg = enum("TextureMipGenSettings", "TMGS_SIMPLE_AVERAGE", "TMGS_SimpleAverage") if mips else \
        enum("TextureMipGenSettings", "TMGS_NO_MIPMAPS", "TMGS_NoMipmaps")
    if mg is not None:
        setp(tex, "mip_gen_settings", mg)
    flt = enum("TextureFilter", "TF_TRILINEAR", "TF_Trilinear") if mips else enum("TextureFilter", "TF_BILINEAR", "TF_Bilinear")
    if flt is not None:
        setp(tex, "filter", flt)
    wrap = enum("TextureAddress", "TA_WRAP", "TA_Wrap")
    for prop in ("address_x", "address_y", "address_mode"):
        try:
            tex.get_editor_property(prop)
        except Exception:
            continue
        setp(tex, prop, wrap)
    for prop, val in (("never_stream", True), ("lod_group", enum("TextureGroup", "TEXTUREGROUP_EFFECTS_NOT_FILTERED", "TEXTUREGROUP_EffectsNotFiltered"))):
        if val is None:
            continue
        try:
            tex.get_editor_property(prop)
        except Exception:
            continue
        setp(tex, prop, val)
    EAL.save_loaded_asset(tex)


def build_textures():
    src = tex_src_dir()
    log("貼圖來源 / texture source: " + src)
    meta = {}
    try:
        with open(os.path.join(src, "cloud_textures.json"), encoding="utf-8") as f:
            meta = json.load(f)
    except Exception as e:
        fail("讀不到 cloud_textures.json（%s）；用預設切片大小 / using default tile sizes" % e)
    tiles = {v.get("file"): v for v in meta.get("volumes", [])}
    out = {}
    out["weather"] = import_texture(src, "T_AzrCloudWeather.tga", "T_AzrCloudWeather")
    set_texture_settings(out["weather"], gray=False, mips=True)
    out["turb"] = import_texture(src, "T_AzrCloudTurbulence.tga", "T_AzrCloudTurbulence")
    set_texture_settings(out["turb"], gray=False, mips=True)
    for key, file_name, asset, vt_name, n in (
            ("shape", "T_AzrCloudShape_Atlas.png", "T_AzrCloudShape_Atlas", "VT_AzrCloudShape", 128),
            ("detail", "T_AzrCloudShapeDetail_Atlas.png", "T_AzrCloudShapeDetail_Atlas", "VT_AzrCloudShapeDetail", 32)):
        t2 = import_texture(src, file_name, asset)
        set_texture_settings(t2, gray=True, mips=False)
        size = int(tiles.get(file_name, {}).get("tileSizeX", n))
        out[key] = build_volume(t2, vt_name, size)
    return out


def build_volume(src2d, name, tile):
    if src2d is None:
        return None
    path = TEX_DIR + "/" + name
    fac = unreal.VolumeTextureFactory() if hasattr(unreal, "VolumeTextureFactory") else None
    vt = load_or_create(path, unreal.VolumeTexture, fac)
    if vt is None:
        fail("建不出體積貼圖 / cannot create VolumeTexture " + path)
        return None
    # 先給來源圖、再給切片大小：UE 5.9 指定來源圖時會用 SetDefaultSource2DTileSize 重設切片大小（16×8 張的圖會算成 186×93），
    # 所以切片大小要最後設；UE 在 PostEditChange 依「先往右、再往下」把切片排成 Z 軸（UpdateSourceFromSourceTexture）
    setp(vt, "source2d_texture", src2d)
    setp(vt, "source2d_tile_size_x", tile)
    setp(vt, "source2d_tile_size_y", tile)
    set_texture_settings(vt, gray=True, mips=False)
    log("體積貼圖 / volume texture %s（切片 %d×%d，來源 %s）" % (path, tile, tile, src2d.get_name()))
    return vt


# ------------------------------------------------------------------ 2. MPC
def mpc_manifest():
    cands = []
    try:
        cands.append(os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_dir()), "Config", "AzrWeather_MPC.json"))
    except Exception:
        pass
    try:
        cands.append(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Config", "AzrWeather_MPC.json"))
    except NameError:
        pass
    for p in cands:
        if os.path.isfile(p):
            with open(p, encoding="utf-8") as f:
                return json.load(f), p
    return None, None


def ensure_mpc():
    mpc = load_or_create(MPC_PATH, unreal.MaterialParameterCollection, unreal.MaterialParameterCollectionFactoryNew())
    if mpc is None:
        fail("建不出 / cannot create " + MPC_PATH)
        return None
    man, mpath = mpc_manifest()
    want_s = list(EXTRA_MPC_SCALARS)
    want_v = list(EXTRA_MPC_VECTORS)
    if man is None:
        fail("找不到 ue/Config/AzrWeather_MPC.json：只補雲材質要用的參數 / manifest missing, adding cloud params only")
        want_s += [(n, 0.0) for n, _ in CLOUD_MPC_FIELDS]
    else:
        log("MPC 清單 / manifest: " + mpath)
        want_s += [(s["name"], float(s.get("default", 0.0))) for s in man.get("scalars", [])]
        want_v += [(v["name"], tuple(v.get("default", (0.0, 0.0, 0.0, 0.0)))) for v in man.get("vectors", [])]
    scal = list(mpc.get_editor_property("scalar_parameters"))
    vec = list(mpc.get_editor_property("vector_parameters"))
    have_s = set(str(p.get_editor_property("parameter_name")) for p in scal)
    have_v = set(str(p.get_editor_property("parameter_name")) for p in vec)
    add_s, add_v = [], []
    for n, v in want_s:
        if n in have_s:
            continue
        p = unreal.CollectionScalarParameter()
        p.set_editor_property("parameter_name", n)
        p.set_editor_property("default_value", float(v))
        scal.append(p)
        have_s.add(n)
        add_s.append(n)
    for n, v in want_v:
        if n in have_v:
            continue
        p = unreal.CollectionVectorParameter()
        p.set_editor_property("parameter_name", n)
        p.set_editor_property("default_value", unreal.LinearColor(*[float(x) for x in v]))
        vec.append(p)
        have_v.add(n)
        add_v.append(n)
    if add_s:
        setp(mpc, "scalar_parameters", scal)
    if add_v:
        setp(mpc, "vector_parameters", vec)
    EAL.save_loaded_asset(mpc)
    missing = [n for n, _ in CLOUD_MPC_FIELDS if n not in have_s]
    if missing:
        fail("MPC 缺雲材質要的參數 / MPC lacks cloud params: %s" % missing)
    log("MPC：純量 %d 個（新增 %d）、向量 %d 個（新增 %d）/ scalars, vectors" % (len(scal), len(add_s), len(vec), len(add_v)))
    return mpc


# ------------------------------------------------------------------ 3. 雲材質 / cloud material
class Graph(object):
    def __init__(self, mat, mpc):
        self.mat, self.mpc, self.y = mat, mpc, -1600
        self.params = {}

    def node(self, cls, x=-1200, y=None):
        if y is None:
            y = self.y
            self.y += 120
        return MEL.create_material_expression(self.mat, cls, x, y)

    def param(self, name):
        if name in self.params:
            return self.params[name]
        e = self.node(unreal.MaterialExpressionCollectionParameter, -1900)
        setp(e, "collection", self.mpc)          # 先設 collection、再設名稱（PostEditChange 才找得到參數 Id）
        setp(e, "parameter_name", name)
        self.params[name] = e
        return e

    def texobj(self, tex):
        e = self.node(unreal.MaterialExpressionTextureObject, -1900)
        setp(e, "texture", tex)
        return e

    def connect(self, a, out, b, inp):
        names = inp if isinstance(inp, (list, tuple)) else [inp]
        for n in names:
            try:
                if MEL.connect_material_expressions(a, out, b, n):
                    return True
            except Exception:
                pass
        fail("接不上 / cannot connect %s → %s.%s" % (a.get_name(), b.get_name(), names))
        return False

    def custom(self, desc, code, inputs, out_type, x=-700):
        c = self.node(unreal.MaterialExpressionCustom, x)
        setp(c, "description", desc)
        setp(c, "code", code)
        setp(c, "output_type", out_type)
        ins = []
        for n, _ in inputs:
            ci = unreal.CustomInput()
            ci.set_editor_property("input_name", n)
            ins.append(ci)
        setp(c, "inputs", ins)
        setp(c, "include_file_paths", [CLOUD_USH])
        for n, src in inputs:      # src 可以是 (節點, 輸出名稱)
            node, out = src if isinstance(src, tuple) else (src, "")
            self.connect(node, out, c, n)
        return c

    def prop(self, e, prop, out=""):
        if not MEL.connect_material_property(e, out, prop):
            fail("接不上材質輸出 / cannot connect material output %s" % prop)


def params_code():
    """Custom 節點裡組 AzrCloudParams 的程式碼（從 MPC 純量填欄位）"""
    lines = ["AzrCloudParams P = AzrCloud_DefaultParams();"]
    lines += [c for _, c in CLOUD_MPC_FIELDS if c]
    lines.append("P.ExtinctionScale = %r;" % CLOUD_EXTINCTION_SCALE)
    lines.append("P = AzrCloud_ApplyWind(P, CloudWindOffsetYM, CloudWindOffsetXM, CloudTimeSec, CloudSeed, %r);" % CLOUD_NOISE_ADVECT)
    return "\n".join(lines) + "\n"


def build_cloud_material(mpc, tex):
    mat = load_or_create(MAT_PATH, unreal.Material, unreal.MaterialFactoryNew())
    if mat is None:
        fail("建不出 / cannot create " + MAT_PATH)
        return None
    MEL.delete_all_material_expressions(mat)
    setp(mat, "blend_mode", unreal.BlendMode.BLEND_ADDITIVE)      # Volume domain 要 Additive；先設它，不然改 domain 的瞬間會報編譯失敗
    dom = enum("MaterialDomain", "MD_VOLUME", "MD_Volume")
    if dom is None:
        fail("找不到 MaterialDomain.MD_VOLUME")
    else:
        setp(mat, "material_domain", dom)
    setp(mat, "shading_model", unreal.MaterialShadingModel.MSM_DEFAULT_LIT)
    # UE 5.9 要這個用途旗標，體積雲才會用這個材質；沒開時 -game 會退回引擎預設材質（整片均勻的霧）
    setp(mat, "used_with_volumetric_cloud", True)
    g = Graph(mat, mpc)
    F1 = unreal.CustomMaterialOutputType.CMOT_FLOAT1
    F4 = unreal.CustomMaterialOutputType.CMOT_FLOAT4
    wp = g.node(unreal.MaterialExpressionWorldPosition, -1900)
    cam = g.node(unreal.MaterialExpressionCameraPositionWS, -1900)
    common = [("WorldPosCm", wp), ("CameraPosCm", cam)] + [(n, g.param(n)) for n, _ in CLOUD_MPC_FIELDS]
    tw = g.texobj(tex.get("weather"))
    pc = params_code()

    # 保守密度：天氣圖決定的粗密度（x＞0 才算主材質）
    cd = g.custom("Azr 雲：保守密度 / conservative density",
                  pc + "return AzrCloud_UE_ConservativeDensity(P, WorldPosCm, CameraPosCm, AzrWeatherTex, AzrWeatherTexSampler);",
                  common + [("AzrWeatherTex", tw)], F4)
    vao_cls = getattr(unreal, "MaterialExpressionVolumetricAdvancedMaterialOutput", None)
    vai_cls = getattr(unreal, "MaterialExpressionVolumetricAdvancedMaterialInput", None)
    use_cd = False
    if vao_cls is None:
        fail("找不到 Volumetric Advanced Output 節點類別：保守密度與相位設定沒接 / VAO class missing")
    else:
        vao = g.node(vao_cls, -200, 400)
        for k, v in VAO_SETTINGS:
            try:
                vao.get_editor_property(k)
            except Exception:
                fail("Volumetric Advanced Output 沒有屬性 / no property %s" % k)
                continue
            setp(vao, k, v)
        use_cd = g.connect(cd, "", vao, ["ConservativeDensity", "Conservative Density"])
    media_inputs = common + [("AzrWeatherTex", tw), ("AzrShapeTex", g.texobj(tex.get("shape"))),
                             ("AzrDetailTex", g.texobj(tex.get("detail"))), ("AzrTurbTex", g.texobj(tex.get("turb")))]
    cd_arg = "float4(0.0, 0.0, 0.0, 0.0)"
    if use_cd and vai_cls is not None:
        vai = g.node(vai_cls, -1900)
        # 第一個輸出是 Float3，會丟掉 w（高積雲＋卷雲）；要指定 Float4 那個（UE 5.9 MaterialExpressions.cpp）
        media_inputs.append(("AzrCD", (vai, "ConservativeDensity as Float4")))
        cd_arg = "AzrCD"
    else:
        use_cd = False
        fail("讀不回保守密度（沒有 Volumetric Advanced Input）：消光節點改成整個天氣重算（結果相同、較慢）/ recomputing weather")
    ext = g.custom("Azr 雲：消光 / extinction",
                   pc + "return AzrCloud_UE_Extinction(P, WorldPosCm, CameraPosCm, %s, %s, AzrWeatherTex, AzrWeatherTexSampler, "
                        "AzrShapeTex, AzrShapeTexSampler, AzrDetailTex, AzrDetailTexSampler, AzrTurbTex, AzrTurbTexSampler);"
                   % (cd_arg, "1.0" if use_cd else "0.0"),
                   media_inputs, F1)
    # Volume domain：Extinction 用的是 Subsurface Color 那一格（MP_SUBSURFACE_COLOR），Albedo＝Base Color
    g.prop(ext, unreal.MaterialProperty.MP_SUBSURFACE_COLOR)
    alb = g.custom("Azr 雲：反照率 / albedo",
                   "AzrCloudParams P = AzrCloud_DefaultParams();\nP.Scattering = CloudScattering;\nP.Absorption = CloudAbsorption;\nreturn AzrCloud_UE_Albedo(P);",
                   [("CloudScattering", g.param("CloudScattering")), ("CloudAbsorption", g.param("CloudAbsorption"))], F1)
    g.prop(alb, unreal.MaterialProperty.MP_BASE_COLOR)
    try:
        MEL.layout_material_expressions(mat)
    except Exception:
        pass
    for err in (MEL.recompile_material(mat) or []):
        fail("雲材質編譯錯誤 / material error: %s" % err)
    EAL.save_loaded_asset(mat)
    log("雲材質 / cloud material: %s（保守密度讀回 %s）" % (MAT_PATH, "開 / on" if use_cd else "關 / off"))
    return mat


# ------------------------------------------------------------------ 4. 關卡 / level
def layer_extent_km():
    """AzrCloud.ush 預設參數（網頁晴天 v2）的雲層範圍＋平面世界的球殼餘裕"""
    ft = 0.3048
    lowest = min(9000.0, 3000.0) * ft
    bottom = max(150.0, lowest - 1500.0)
    top = max(42000.0 * ft, 16000.0 * ft, 42000.0 * ft + 2500.0 + 700.0)
    margin = FLAT_MARGIN_DIST_KM ** 2 / (2.0 * EARTH_R_KM)
    return bottom / 1000.0, (top - bottom) / 1000.0 + margin


def comp_of(actor, cls_name):
    cls = getattr(unreal, cls_name, None)
    if actor is None or cls is None:
        return None
    try:
        return actor.get_component_by_class(cls)
    except Exception:
        return None


def try_set(obj, pairs, what):
    if obj is None:
        fail("%s：找不到元件 / component missing" % what)
        return
    for k, v in pairs:
        if v is None:
            continue
        try:
            obj.get_editor_property(k)
        except Exception:
            fail("%s 沒有屬性 / no property %s" % (what, k))
            continue
        setp(obj, k, v)


def build_level(cloud_mat):
    ELSU = unreal.EditorLoadingAndSavingUtils
    try:
        if not EAL.does_asset_exist(MAP_PATH):
            EAL.make_directory(MAP_PATH.rsplit("/", 1)[0])
            world = ELSU.new_blank_map(False)
            ELSU.save_map(world, MAP_PATH)
            log("新關卡 / new level " + MAP_PATH)
        ELSU.load_map(MAP_PATH)
        sub = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        actors = list(sub.get_all_level_actors())
    except Exception as e:
        fail("建立或載入關卡失敗（%s）；請在編輯器裡再跑一次 / open the editor and rerun" % e)
        return

    def has_tag(a, t):
        try:
            return unreal.Name(t) in list(a.get_editor_property("tags"))
        except Exception:
            return False

    def find(cls, tag=None):
        for a in actors:
            if isinstance(a, cls):
                if tag is None or has_tag(a, tag):
                    return a
        return None

    def spawn(cls, label, loc=(0, 0, 0), rot=(0, 0, 0), tag=None):
        a = sub.spawn_actor_from_class(cls, unreal.Vector(*loc), unreal.Rotator(*rot))
        if a is None:
            fail("放不進 / cannot spawn " + label)
            return None
        a.set_actor_label(label)
        if tag:
            try:
                a.set_editor_property("tags", [unreal.Name(tag)])
            except Exception:
                fail("設不了標籤 / cannot tag " + label)
        actors.append(a)
        log("放入 / spawned " + label)
        return a

    movable = enum("ComponentMobility", "MOVABLE", "Movable")

    def make_movable(a):
        try:
            a.root_component.set_mobility(movable)
        except Exception:
            pass

    sky = find(unreal.SkyAtmosphere) or spawn(unreal.SkyAtmosphere, "AzrSkyAtmosphere")
    # 太陽（大氣光 0）、月亮（大氣光 1）。方向由 AAzrWeatherDirector 每格算；這裡只是初始值（預覽器 13:00 的大概方向）
    sun = find(unreal.DirectionalLight, "AzrSun") or spawn(unreal.DirectionalLight, "AzrSun", (0, 0, 1000), (-60, 180, 0), "AzrSun")
    moon = find(unreal.DirectionalLight, "AzrMoon") or spawn(unreal.DirectionalLight, "AzrMoon", (0, 0, 1000), (30, 0, 0), "AzrMoon")
    for a, idx, cloud_shadow in ((sun, 0, True), (moon, 1, False)):
        if a is None:
            continue
        make_movable(a)
        try_set(comp_of(a, "DirectionalLightComponent"), [
            ("atmosphere_sun_light", True), ("atmosphere_sun_light_index", idx), ("cast_cloud_shadows", cloud_shadow),
            ("cast_shadows_on_clouds", idx == 0)], "平行光 / directional light %d" % idx)
    if moon is not None:
        try_set(comp_of(moon, "DirectionalLightComponent"), [("intensity", 0.05)], "月亮 / moon")      # 【提案】導演程式會覆寫
    sl = find(unreal.SkyLight) or spawn(unreal.SkyLight, "AzrSkyLight", (0, 0, 500))
    if sl is not None:
        make_movable(sl)
        try_set(comp_of(sl, "SkyLightComponent"), [("real_time_capture", True)], "天光 / sky light")
    fog = find(unreal.ExponentialHeightFog) or spawn(unreal.ExponentialHeightFog, "AzrHeightFog")
    if fog is not None:
        try_set(comp_of(fog, "ExponentialHeightFogComponent"), [("enable_volumetric_fog", True)], "高度霧 / height fog")
    cloud = find(unreal.VolumetricCloud) or spawn(unreal.VolumetricCloud, "AzrVolumetricCloud")
    if cloud is not None:
        bottom, height = layer_extent_km()
        try_set(comp_of(cloud, "VolumetricCloudComponent"), [
            ("material", cloud_mat), ("layer_bottom_altitude", bottom), ("layer_height", height),
            ("tracing_max_distance", CLOUD_TRACING_MAX_KM), ("tracing_start_max_distance", 350.0)], "體積雲 / volumetric cloud")
        log("雲層 / cloud layer：下界 %.3f km、厚 %.3f km（含平面餘裕 %.2f km）" % (bottom, height, FLAT_MARGIN_DIST_KM ** 2 / (2 * EARTH_R_KM)))
    ppv = find(unreal.PostProcessVolume) or spawn(unreal.PostProcessVolume, "AzrPostProcess")
    if ppv is not None:
        try_set(ppv, [("unbound", True)], "後製 / post process volume")
    director_cls = unreal.load_class(None, "/Script/AzrWeather.AzrWeatherDirector")
    if director_cls is None:
        fail("找不到 AAzrWeatherDirector（AzrWeather 模組沒有編譯或沒有載入）：關卡裡沒有放導演 / director class missing")
    else:
        d = None
        for a in actors:
            try:
                if a.get_class() == director_cls:
                    d = a
                    break
            except Exception:
                pass
        if d is None:
            d = sub.spawn_actor_from_class(director_cls, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
            if d is not None:
                d.set_actor_label("AzrWeatherDirector")
                log("放入 / spawned AzrWeatherDirector")
        if d is not None:
            for k, v in (("cloud_material_path", MAT_PATH + "." + MAT_PATH.rsplit("/", 1)[1]), ("weather_mpc_path", MPC_PATH + "." + MPC_PATH.rsplit("/", 1)[1])):
                try:
                    setp(d, k, unreal.SoftObjectPath(v))
                except Exception as e:
                    fail("導演的 %s 設不了（%s）" % (k, e))
    try:
        unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).save_current_level()
    except Exception:
        try:
            ELSU.save_dirty_packages(True, True)
        except Exception as e:
            fail("存關卡失敗 / cannot save level (%s)" % e)
    log("關卡 / level: " + MAP_PATH)


# ------------------------------------------------------------------ 5. 專案預設關卡 / default map
def set_default_map():
    obj = MAP_PATH + "." + MAP_PATH.rsplit("/", 1)[1]
    try:
        ini = os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_config_dir()), "DefaultEngine.ini")
    except Exception as e:
        fail("找不到專案 Config 資料夾（%s）" % e)
        return
    section = "[/Script/EngineSettings.GameMapsSettings]"
    keys = {"EditorStartupMap": obj, "GameDefaultMap": obj}
    lines = []
    if os.path.isfile(ini):
        with open(ini, encoding="utf-8-sig") as f:
            lines = f.read().splitlines()
    out, in_sec, seen_sec, done = [], False, False, set()
    for ln in lines:
        s = ln.strip()
        if s.startswith("[") and s.endswith("]"):
            if in_sec:
                out += ["%s=%s" % (k, v) for k, v in keys.items() if k not in done]
                done.update(keys)
            in_sec = s == section
            seen_sec = seen_sec or in_sec
            out.append(ln)
            continue
        if in_sec and "=" in s and s.split("=", 1)[0] in keys:
            k = s.split("=", 1)[0]
            out.append("%s=%s" % (k, keys[k]))
            done.add(k)
            continue
        out.append(ln)
    if in_sec:
        out += ["%s=%s" % (k, v) for k, v in keys.items() if k not in done]
        done.update(keys)
    if not seen_sec:
        out += ["", section] + ["%s=%s" % (k, v) for k, v in keys.items()]
    with open(ini, "w", encoding="utf-8") as f:
        f.write("\n".join(out).strip("\n") + "\n")
    log("預設關卡 / default map → %s（%s）" % (obj, ini))


def main():
    log("開始 / start")
    tex = build_textures()
    mpc = ensure_mpc()
    mat = build_cloud_material(mpc, tex) if mpc is not None else None
    build_level(mat)
    set_default_map()
    if FAILS:
        unreal.log_warning("[build_weather_content] 完成，但有 %d 項失敗 / done with %d failures:" % (len(FAILS), len(FAILS)))
        for f in FAILS:
            unreal.log_warning("  - " + f)
    else:
        log("完成，沒有失敗 / done, no failures")


main()
