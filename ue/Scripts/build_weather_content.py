# -*- coding: utf-8 -*-
"""天氣實驗室的雲與天空資產：雲的噪聲貼圖、體積貼圖、MPC_AzrWeather、體積雲材質 M_AzrCloud、關卡 WeatherLab。

用法（ROG，無介面；先跑 tools/ue/convert_cloud_textures.py 產生貼圖）：
  python -I tools/ue/convert_cloud_textures.py D:/Azure_Unreal/ue_import/clouds
  UnrealEditor-Cmd.exe <repo>/ue/AzureRequiem.uproject -run=pythonscript -script="<repo>/ue/Scripts/build_weather_content.py"
  貼圖資料夾不是 D:/Azure_Unreal/ue_import/clouds 時：設環境變數 AZR_CLOUD_TEX_DIR=<資料夾>（或在 -script="... <資料夾>" 後面加參數）
  也可以在編輯器的 Python 主控台執行同一個檔案。之後再跑 build_ground_content.py（海面、島嶼會放進這裡建的關卡）。

執行順序（一定要照這個順序）：
  1. 編譯 AzrWeather、AzrWeatherShaders 模組（ROG Build.bat）
  2. build_weather_content.py（這個檔）：貼圖、MPC（含海面腳本要用的 Ocean* 參數，見 EXTRA_MPC_*）、雲材質、關卡
  3. build_ground_content.py：海面、島材質，放海與島。MPC 這時已經有它要的參數，不會再改 MPC，所以雲材質不會被重新編譯

做的事（重跑安全 / idempotent）：
  1. /Game/AzrWeather/Textures/Clouds：匯入 4 張圖（重跑時覆蓋），設成線性、不壓縮失真的格式
  2. VT_AzrCloudShape（128³）、VT_AzrCloudShapeDetail（32³）：VolumeTexture，從切片圖建（Source2DTexture＋切片大小）
  3. /Game/AzrWeather/MPC_AzrWeather：沒有就建；照 ue/Config/AzrWeather_MPC.json（參數總表產生的清單，含 Sky*／Sun*／Moon*／
     Fog*／Cloud*／Ocean*／Post*）補上缺的純量與向量（已存在的不動、不刪）。其他人要加的參數：寫進總表（會進 json），
     或加在下面 EXTRA_MPC_SCALARS／EXTRA_MPC_VECTORS
  4. /Game/AzrWeather/Materials/M_AzrCloud：Volume domain、Additive、兩個 Custom 節點（保守密度；介質＝消光＋附加輸出反照率、AO），附加輸出接不上時加一個不含 powder 的反照率節點
     #include /Project/AzrWeather/AzrCloud.ush（ue/Shaders/AzrCloud.ush；AzrWeather 模組啟動時對應虛擬路徑）；整張圖每次重建
  4c. /Game/AzrWeather/Materials/M_AzrNightSky（第七輪）：網頁夜空（ue/Shaders/AzrNight.ush），Unlit、Is Sky、雙面；
     銀河照片 /Game/AzrWeather/Textures/Sky/T_AzrMilkyWay（sRGB、橫向重複、縱向夾邊；來源見 DEFAULT_NIGHT_TEX）
  5. /Game/AzrWeather/Maps/WeatherLab：沒有就建空白關卡；確保有 SkyAtmosphere、太陽（大氣光 0）、月亮（大氣光 1）、
     SkyLight（即時擷取）、ExponentialHeightFog（體積霧）、VolumetricCloud（M_AzrCloud）、無邊界 PostProcessVolume、
     AAzrWeatherDirector（模組有載入才放）。已經有的不重複放（認類別；兩盞平行光認標籤 AzrSun／AzrMoon）
  6. 專案預設關卡（DefaultEngine.ini 的 GameMapsSettings）設成 WeatherLab

未實測：整個腳本還沒在 UE 5.9 跑過（雲端沒有 UE）。不確定的 API 都有防護，失敗會印「【失敗】/ FAILED」並繼續；
  最後印出失敗清單。不確定的地方見 ue/Shaders/README.md「未實測與不確定的 UE API」。
"""
import ast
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
TONEMAP_PATH = ROOT + "/Materials/M_AzrWebTonemap"
WEB_HAZE_PATH = ROOT + "/Materials/M_AzrWebHaze"   # 第五輪：takram 薄霧後製（SkyHazeMode 1）
MOON_SHADOW_PATH = ROOT + "/Materials/M_AzrMoonCloudShadow"   # 第八輪：月光的雲影（Light Function，MoonCloudShadow 1；導演程式 MoonCloudShadowMaterialPath）
MAP_PATH = ROOT + "/Maps/WeatherLab"
CLOUD_USH = "/Project/AzrWeather/AzrCloud.ush"
POST_USH = "/Project/AzrWeather/AzrPost.ush"
HAZE_USH = "/Project/AzrWeather/AzrHaze.ush"
NIGHT_USH = "/Project/AzrWeather/AzrNight.ush"
FAR_USH = "/Project/AzrWeather/AzrFarPano.ush"      # 約 12 km 以外的雲的遠景圖，也疊在夜空球上
FLATSKY_USH = "/Project/AzrWeather/AzrFlatSky.ush"      # 平的世界和天空怎麼接（ue/docs/flat-world.md）
HORIZON_USH = "/Project/AzrWeather/AzrHorizon.ush"      # 海平線遠方積雲，疊在夜空球上
NIGHT_PATH = ROOT + "/Materials/M_AzrNightSky"      # 第七輪：網頁夜空球（AAzrWeatherDirector NightSkyMaterialPath）
SKY_TEX_DIR = ROOT + "/Textures/Sky"
DEFAULT_TEX_SRC = "D:/Azure_Unreal/ue_import/clouds"
# 銀河照片（網頁 assets/sky/milky-way-eso.webp，4096×2048 等距圓柱投影）：UE 不一定能匯入 webp，先用 tools/ue/convert_night_texture.py 轉 PNG。
#   路徑不同時設環境變數 AZR_NIGHT_TEX=<png 檔>。找不到時夜空沒有銀河（網頁照片載入前也是黑圖），其他照常
DEFAULT_NIGHT_TEX = "D:/Azure_Unreal/ue_import/sky/milky-way-eso.png"

MEL = unreal.MaterialEditingLibrary
EAL = unreal.EditorAssetLibrary
AT = unreal.AssetToolsHelpers.get_asset_tools()
ALWAYS = getattr(unreal, "PropertyAccessChangeNotifyMode", None)
FAILS = []

# 其他人要補進 MPC、但總表（ue/Config/AzrWeather_MPC.json）還沒有的參數：(名稱, 預設值)。
#   海面腳本 build_ground_content.py 的 OCEAN_SCALARS／OCEAN_VECTORS 在這裡先補（從那個檔直接讀，不手抄）：
#   MPC 在建雲材質之前就有全部參數，之後跑海面腳本時不會再改 MPC → 雲材質不會因為 MPC 變動被重新編譯
def _ground_mpc_lists():
    try:
        here = os.path.dirname(os.path.abspath(__file__))
    except NameError:
        return [], []
    path = os.path.join(here, "build_ground_content.py")
    try:
        tree = ast.parse(open(path, encoding="utf-8").read())
    except Exception:
        return [], []
    got = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name) \
                and node.targets[0].id in ("OCEAN_SCALARS", "OCEAN_VECTORS", "MPC_DEFAULT_MIGRATIONS"):
            try:
                got[node.targets[0].id] = ast.literal_eval(node.value)
            except Exception:
                pass
    global MPC_DEFAULT_MIGRATIONS
    MPC_DEFAULT_MIGRATIONS = list(got.get("MPC_DEFAULT_MIGRATIONS", []))
    return list(got.get("OCEAN_SCALARS", [])), list(got.get("OCEAN_VECTORS", []))


# 已經建好的 MPC 裡要換新預設值的參數 (名稱, 舊預設, 新預設)：從 build_ground_content.py 讀（只在目前還是舊值時換；在建雲材質之前換，之後不再動 MPC）
MPC_DEFAULT_MIGRATIONS = []
EXTRA_MPC_SCALARS, EXTRA_MPC_VECTORS = _ground_mpc_lists()      # 向量：(名稱, (r, g, b, a))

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
    ("CloudPowder", "P.PowderScale = CloudPowder;"),                  # 網頁 powderScale（powderExponent 150 固定）
    ("CloudSkyLight", "P.SkyLightK = CloudSkyLight * 1.36;"),         # 網頁 skyLightScale＝skyLight × 1.36（VolumetricSky.ts）
    ("CloudSkyGrey", "P.SkyGrey = CloudSkyGrey;"),                     # 網頁 uSkyGrey（雲受的天光去飽和）
    ("CloudGroundBounce", "P.GroundBounce = CloudGroundBounce;"),      # 網頁 groundBounceScale
    ("CloudWebAmbient", "P.WebAmbient = CloudWebAmbient;"),            # 1＝天光與地面反光照網頁算式（Emissive）
    ("CloudSkipEmptyLayers", "P.SkipEmptyLayers = CloudSkipEmptyLayers;"),   # O1：濃度 0 的層不取樣（結果逐位元相同）
    ("CloudPreciseNearKm", "P.PreciseNearKm = CloudPreciseNearKm;"),         # 近處天氣圖全精度過濾（進雲直條紋）
    ("CloudTopEarlyOut", "P.TopEarlyOut = CloudTopEarlyOut;"),               # E1：確定在雲頂上界以上就不算主密度（結果逐位元相同，cloud_parity_test 證明）
    ("CloudDebugNoiseSwap", "P.DebugNoiseSwap = CloudDebugNoiseSwap;"),      # 診斷：3D 雜訊換軸
    ("CloudDebugWeatherOnly", "P.DebugWeatherOnly = CloudDebugWeatherOnly;"),  # 診斷：只用天氣圖粗密度
    ("CloudLayerBottomKm", "P.LayerBottomKm = CloudLayerBottomKm;"),   # Emissive 校正：UE 雲層元件實際的下界、厚度（km）
    ("CloudLayerHeightKm", "P.LayerHeightKm = CloudLayerHeightKm;"),
    ("SkyPlanetRadiusKm", "P.PlanetRadiusKm = SkyPlanetRadiusKm;"),    # UE 大氣的星球半徑（km）
    ("CloudWindOffsetXM", ""),      # 下面 AzrCloud_ApplyWind 用（UE +X＝北）
    ("CloudWindOffsetYM", ""),      # （UE +Y＝東）
    ("CloudNoiseShiftXM", ""),      # 同一段風位移、以 5,000 m 折回（3D 雜訊用）
    ("CloudNoiseShiftYM", ""),
    ("CloudTimeSec", ""),
    ("CloudSeed", ""),
]
# 【提案】1＝3D 雜訊與亂流圖跟著風移動（整朵雲被吹走）；0＝網頁版（只有天氣圖移動）。風 0 時兩者相同
CLOUD_NOISE_ADVECT = 1.0
# 消光換算（網頁版是 1/m）。UE 體積雲材質 Extinction 的單位【未實測】：ROG 上第一次看到雲時若整片太淡／太濃，只改這個數字
CLOUD_EXTINCTION_SCALE = 1.0

# Volumetric Advanced Output 的固定值（網頁版：scatterAnisotropy1 0.84、2 −0.25、mix 0.58；GROUND_BOUNCE 開）【提案：光線最後由導演調】
#   多重散射：網頁 8 階（每階貢獻、遮蔽、相位都 ×0.5，takram clouds.frag approximateMultipleScattering），UE 最多 2 階額外（共 3 項）。
#   UE 的三項用 tools/ue/cloud_ms_fit.py 擬合網頁 8 項在光學深度 0～40 的能量曲線（薄雲 0～5 加權 3 倍，假設 A＝UE 往鏡頭的透射只有一條）：
#   貢獻 0.53、遮蔽 0.386（照引擎實際算式擬合，加權 RMS 5%）【提案】。和總表 CloudMsContribution／CloudMsOcclusion 的預設值相同（兩邊要一起改）。
#   面板可調（MPC CloudMsContribution／CloudMsOcclusion／CloudMsEccentricity 接到節點的輸入）；接不上時用下面的 const 值
VAO_SETTINGS = [
    ("const_phase_g", 0.84),
    ("const_phase_g2", -0.25),
    ("const_phase_blend", 0.58),
    ("multi_scattering_approximation_octave_count", 2),      # UE 最多 2（網頁 8 個八度）
    ("const_multi_scattering_contribution", 0.53),
    ("const_multi_scattering_occlusion", 0.386),
    ("const_multi_scattering_eccentricity", 0.5),
    ("ray_march_volume_shadow", True),
    # 地面反光：網頁的算法（天光＋(1−雲量)×日光、×0.3/π、×1/4π、×groundBounce，只在主雲層內）移植成 Emissive（AzrCloud.ush
    #   AzrCloud_UE_WebAmbient），UE 內建的地面反光關掉（不然算兩次）。面板 CloudWebAmbient 關掉時雲底就沒有地面反光（UE 這格不能每格切）
    ("ground_contribution", False),
    # Emissive 是彩色（天光是藍色）；灰階材質模式下 UE 是否還保留彩色 Emissive【未實測】→ 關掉灰階模式（成本稍高、結果一定對）
    ("gray_scale_material", False),
]

# 雲層（UE Volumetric Cloud 元件）的初始值；之後由 AAzrWeatherDirector 每格寫（CloudLayerBottomKm／CloudLayerHeightKm）
#   平面世界：雲的高度用世界 Z，但 UE 的雲層是繞著星球的球殼，距離 d 處平面上高度 h 的點在球殼裡的高度是 h＋d²／2R。
#   雲層頂要多留 d²／2R 才不會把遠處雲頂切掉【提案】d＝200 km → 3.1 km（見 README「平面與 UE 的球殼」）
EARTH_R_KM = 6360.0
CLOUD_TRACING_MAX_KM = 150.0      # 和總表 CloudTracingMaxKm 相同（2026-12-22 ROG 對照拍攝選定；網頁 maxRayDistance 300 km）
FLAT_MARGIN_DIST_KM = CLOUD_TRACING_MAX_KM      # 和導演程式 CloudLayerExtent 相同：d＝追蹤距離 → 150²／(2×6360)＝1.77 km
CLOUD_SHADOW_TRACING_KM = 50.0    # 【提案】和總表 CloudShadowTracingKm 預設相同
WEATHER_TEX_N = 512               # 天氣圖邊長（像素）：build_textures 讀實際匯入的大小後覆寫，寫進雲材質的 P.WeatherTexN
SKY_IRR_ROWS = 7                  # 網頁天光表的高度格數（0～24 km，每 4 km；和 C++ azrw::kWebSkyIrrRows、AzrCloud.ush SkyE[7] 相同）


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
    wrap = enum("TextureAddress", "TA_WRAP", "TA_Wrap")
    for prop in ("address_x", "address_y", "address_z", "address_mode"):
        try:
            tex.get_editor_property(prop)
        except Exception:
            continue
        setp(tex, prop, wrap)
    # 貼圖群組用 Effects（有過濾）：原本的 EffectsNotFiltered 預設是點取樣（point），群組沒被覆寫時天氣圖與雜訊會變成一格一格的
    for prop, val in (("never_stream", True), ("lod_group", enum("TextureGroup", "TEXTUREGROUP_EFFECTS", "TEXTUREGROUP_Effects"))):
        if val is None:
            continue
        try:
            tex.get_editor_property(prop)
        except Exception:
            continue
        setp(tex, prop, val)
    # 過濾方式明確指定（不跟群組）：有 mip 的 2D 圖三線性、體積貼圖（無 mip）雙線性＝3D 線性內插（和網頁 WebGL LINEAR 相同）
    flt = enum("TextureFilter", "TF_TRILINEAR", "TF_Trilinear") if mips else enum("TextureFilter", "TF_BILINEAR", "TF_Bilinear")
    if flt is not None:
        setp(tex, "filter", flt)
        try:
            if tex.get_editor_property("filter") != flt:
                fail("%s 的過濾方式設不上去 / filter not applied" % tex.get_name())
        except Exception:
            pass
    else:
        fail("找不到 TextureFilter 列舉：%s 的過濾方式沒設 / filter enum missing" % tex.get_name())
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
    weather_tex_size(out["weather"], os.path.join(src, "T_AzrCloudWeather.tga"))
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


def _tga_size(path):
    """TGA 檔頭第 12～15 位元組＝寬、高（little endian）"""
    try:
        with open(path, "rb") as f:
            h = f.read(18)
        if len(h) < 18:
            return None
        return h[12] | (h[13] << 8), h[14] | (h[15] << 8)
    except Exception:
        return None


def weather_tex_size(tex, src_path):
    """第五輪：天氣圖邊長不再寫死 512。讀來源 TGA 檔頭與匯入後的貼圖大小，兩者要一致、正方形、2 的次方，
    否則【失敗】（雲材質的 Load 折回、雙線性的格心都靠這個數字）。另外鎖住 LOD 偏移 0、不串流：顯示卡上的第 0 層一定是原尺寸"""
    global WEATHER_TEX_N
    if tex is None:
        return
    for prop, val in (("lod_bias", 0), ("never_stream", True)):
        try:
            tex.get_editor_property(prop)
        except Exception:
            fail("天氣圖沒有屬性 %s：可能被縮小或串流，P.WeatherTexN 會和顯示卡上的大小不同 / no property" % prop)
            continue
        setp(tex, prop, val)
    try:
        if int(tex.get_editor_property("lod_bias")) != 0 or not tex.get_editor_property("never_stream"):
            fail("天氣圖的 LOD 偏移／不串流設不上去 / lod_bias or never_stream not applied")
    except Exception:
        pass
    src_wh = _tga_size(src_path)
    asset_wh = None
    try:
        asset_wh = (int(tex.blueprint_get_size_x()), int(tex.blueprint_get_size_y()))
    except Exception:
        try:
            src_info = tex.get_editor_property("source")
            asset_wh = (int(src_info.get_size_x()), int(src_info.get_size_y()))
        except Exception:
            pass
    wh = asset_wh or src_wh
    if wh is None:
        fail("讀不到天氣圖的大小：雲材質沿用 %d / weather size unknown" % WEATHER_TEX_N)
        EAL.save_loaded_asset(tex)
        return
    if src_wh is not None and asset_wh is not None and src_wh != asset_wh:
        fail("天氣圖的來源 %s 和匯入後 %s 大小不同（被縮小？）/ source vs asset size mismatch" % (src_wh, asset_wh))
    w, h = wh
    if w != h or w <= 0 or (w & (w - 1)) != 0:
        fail("天氣圖 %d×%d 不是正方形或不是 2 的次方：雲材質的折回取樣會錯，請重轉貼圖 / weather texture must be square power of two" % (w, h))
    else:
        WEATHER_TEX_N = w
        log("天氣圖 / weather texture: %d×%d → P.WeatherTexN" % (w, h))
    EAL.save_loaded_asset(tex)


def build_volume(src2d, name, tile, tile_x=None):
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
    setp(vt, "source2d_tile_size_x", tile_x or tile)
    setp(vt, "source2d_tile_size_y", tile)
    set_texture_settings(vt, gray=True, mips=False)
    log("體積貼圖 / volume texture %s（切片 %d×%d，來源 %s）" % (path, tile_x or tile, tile, src2d.get_name()))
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
    want_s, want_v = [], []
    if man is None:
        fail("找不到 ue/Config/AzrWeather_MPC.json：只補雲材質要用的參數 / manifest missing, adding cloud params only")
        want_s += [(n, 0.0) for n, _ in CLOUD_MPC_FIELDS]
    else:
        log("MPC 清單 / manifest: " + mpath)
        want_s += [(s["name"], float(s.get("default", 0.0))) for s in man.get("scalars", [])]
        want_v += [(v["name"], tuple(v.get("default", (0.0, 0.0, 0.0, 0.0)))) for v in man.get("vectors", [])]
    # 總表優先（同名時用總表的預設值），再補海面腳本要的
    if not EXTRA_MPC_SCALARS and not EXTRA_MPC_VECTORS:
        fail("讀不到 build_ground_content.py 的 OCEAN_SCALARS／OCEAN_VECTORS：之後跑海面腳本會改 MPC、雲材質會重新編譯 / ocean MPC lists missing")
    want_s += list(EXTRA_MPC_SCALARS)
    want_v += list(EXTRA_MPC_VECTORS)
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
        log("MPC 預設值換新 / defaults migrated: %s" % migrated)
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
    if add_s or migrated:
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

    def texparam(self, tex, name):
        """同 texobj，但遊戲裡可以換成別張（起飛時選的天空）"""
        e = self.node(unreal.MaterialExpressionTextureObjectParameter, -1900)
        setp(e, "parameter_name", name)
        setp(e, "texture", tex)
        same = self.texobj(tex)      # 取樣種類照同一張圖的一般節點，兩種寫法才不會一個當顏色、一個當線性
        setp(e, "sampler_type", same.get_editor_property("sampler_type"))
        unreal.MaterialEditingLibrary.delete_material_expression(self.mat, same)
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

    def custom(self, desc, code, inputs, out_type, x=-700, include=None, outputs=None):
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
        if outputs:      # 附加輸出 [(名稱, 型別)]：一次算完、多個地方用；接的時候寫 (節點, 名稱)
            outs = []
            for n, t in outputs:
                o = unreal.CustomOutput(); o.set_editor_property("output_name", n); o.set_editor_property("output_type", t); outs.append(o)
            setp(c, "additional_outputs", outs)
        setp(c, "include_file_paths", include if isinstance(include, list) else [include or CLOUD_USH])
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
    lines.append("P.WeatherTexN = %d.0;" % WEATHER_TEX_N)
    lines.append("P.ExtinctionScale = %r;" % CLOUD_EXTINCTION_SCALE)
    lines.append("P = AzrCloud_ApplyWind(P, CloudWindOffsetYM, CloudWindOffsetXM, CloudNoiseShiftYM, CloudNoiseShiftXM, CloudTimeSec, CloudSeed, %r);" % CLOUD_NOISE_ADVECT)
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
    F3 = unreal.CustomMaterialOutputType.CMOT_FLOAT3
    # 大世界座標（LWC）：「世界座標 − 鏡頭」在材質圖裡（LWC 精度）先相減，Custom 節點只收一般 float（RelCm、CamCm）
    wp = g.node(unreal.MaterialExpressionWorldPosition, -1900)
    cam = g.node(unreal.MaterialExpressionCameraPositionWS, -1900)
    rel = g.node(unreal.MaterialExpressionSubtract, -1750)
    g.connect(wp, "", rel, "A")
    g.connect(cam, "", rel, "B")
    common = [("RelCm", rel), ("CamCm", cam)] + [(n, g.param(n)) for n, _ in CLOUD_MPC_FIELDS]
    tw = g.texobj(tex.get("weather"))
    pc = params_code()

    # 保守密度（float3）：天氣圖決定的粗密度（x＞0 才算主材質）
    cd = g.custom("Azr 雲：保守密度 / conservative density",
                  pc + "return AzrCloud_UE_ConservativeDensity(P, RelCm, CamCm, AzrWeatherTex, AzrWeatherTexSampler);",
                  common + [("AzrWeatherTex", tw)], F3)
    vao_cls = getattr(unreal, "MaterialExpressionVolumetricAdvancedMaterialOutput", None)
    vai_cls = getattr(unreal, "MaterialExpressionVolumetricAdvancedMaterialInput", None)
    use_cd = False
    if vao_cls is None:
        fail("找不到 Volumetric Advanced Output 節點類別：保守密度與相位、多重散射設定沒接 / VAO class missing")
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
        # 多重散射三個值接 MPC（面板可調）；接不上就用上面的 const
        for mpc_name, pins in (("CloudMsContribution", ["MultiScatteringContribution", "Multi Scattering Contribution"]),
                               ("CloudMsOcclusion", ["MultiScatteringOcclusion", "Multi Scattering Occlusion"]),
                               ("CloudMsEccentricity", ["MultiScatteringEccentricity", "Multi Scattering Eccentricity"])):
            g.connect(g.param(mpc_name), "", vao, pins)
    media_inputs = common + [("AzrWeatherTex", tw), ("AzrShapeTex", g.texobj(tex.get("shape"))),
                             ("AzrDetailTex", g.texobj(tex.get("detail"))), ("AzrTurbTex", g.texobj(tex.get("turb")))]
    # 網頁的天光與地面反光（Emissive）要的兩個入射光：
    #   天光＝UE SkyLight 的球諧漫射亮度（正上方，E/π；見下面 AzrSh）
    #   地面日光照度＝MPC 向量 SunGroundIlluminance（導演程式用網頁的大氣透射算）
    #   網頁天光表（CloudSkyIrradiance 1、2）：MPC 向量 CloudSkyIrr0～6（導演程式用網頁 three-atmosphere 的照度表算，高度 0～24 km 每 4 km 一格）
    #   細節侵蝕的抖動（CloudDetailDither）：每像素（SvPosition）每格（MPC CloudFrameIndex）不同，網頁是每像素 STBN【未實測：體積雲的著色器裡 SvPosition 是不是像素座標】
    media_inputs += [("CloudSkyIrradiance", g.param("CloudSkyIrradiance")), ("CloudDetailDither", g.param("CloudDetailDither")),
                     ("CloudFrameIndex", g.param("CloudFrameIndex"))]
    media_inputs += [("CloudSkyIrr%d" % k, g.param("CloudSkyIrr%d" % k)) for k in range(SKY_IRR_ROWS)]
    ambient_code = "P.SkyIrrMode = CloudSkyIrradiance;\n" + "".join("P.SkyE[%d] = CloudSkyIrr%d.rgb;\n" % (k, k) for k in range(SKY_IRR_ROWS))
    # Emissive 校正（UE 每階多重散射各加一次 Emissive）要的步長與每階遮蔽
    for n in ("CloudStepM", "CloudStepFullKm", "CloudTraceMaxKm", "CloudMsOcclusion"):
        media_inputs.append((n, g.param(n)))
    ambient_code += "P.StepM = CloudStepM; P.StepFullKm = CloudStepFullKm; P.TraceMaxKm = CloudTraceMaxKm; P.MsOcclusion = CloudMsOcclusion;\n"
    ambient_code += "P.Jitter = CloudDetailDither > 0.5 ? AzrCloud_PixelJitter(Parameters.SvPosition.xy, CloudFrameIndex) : 0.5;\n"
    # UE 天光（CloudSkyIrradiance 0）：Sky Light Env Map Sample 節點只准用在 Surface 材質（UE 5.9 實測：Volume 材質編譯失敗），
    #   改直接讀 UE 天光的球諧係數，方向 (0,0,1)＝ReflectionEnvironmentShared.ush GetSkySHDiffuse 代入正上方（漫射亮度 E/π）
    ambient_code += ("float3 AzrSh = float3(View.SkyIrradianceEnvironmentMap[0].z + View.SkyIrradianceEnvironmentMap[0].w + View.SkyIrradianceEnvironmentMap[3].z,\n"
                     "  View.SkyIrradianceEnvironmentMap[1].z + View.SkyIrradianceEnvironmentMap[1].w + View.SkyIrradianceEnvironmentMap[4].z,\n"
                     "  View.SkyIrradianceEnvironmentMap[2].z + View.SkyIrradianceEnvironmentMap[2].w + View.SkyIrradianceEnvironmentMap[5].z);\n"
                     "P.SkyUp = max(AzrSh, float3(0.0, 0.0, 0.0)) * View.SkyLightColor.rgb;\nP.SunGround = AzrSunGround.rgb;\n")
    media_inputs += [("AzrSunGround", g.param("SunGroundIlluminance"))]
    # 第七輪（夜晚）：網頁的月光照雲與夜間環境光（AzrCloud.ush AzrCloud_UE_Media 夜晚段落）。MPC 向量 MoonDirection（UE X 北、Y 東 → east, north, 上）、
    #   MoonCloudLight（網頁 uMoonCol × S，W＝步數上限）、CloudNightAmbient；純量 CloudMoonMarch（光學深度的做法）
    media_inputs += [("MoonDirection", g.param("MoonDirection")), ("MoonCloudLight", g.param("MoonCloudLight")),
                     ("CloudNightAmbient", g.param("CloudNightAmbient")), ("CloudMoonMarch", g.param("CloudMoonMarch"))]
    ambient_code += ("P.MoonDir = normalize(float3(MoonDirection.y, MoonDirection.x, MoonDirection.z) + float3(0.0, 0.0, 1e-6));\n"
                     "P.MoonCol = MoonCloudLight.rgb; P.MoonSteps = MoonCloudLight.a; P.MoonMarch = CloudMoonMarch;\n"
                     "P.NightAmb = CloudNightAmbient.rgb;\n")
    # 大氣透視補足（SkyAerialMode 2＝模式 B，AzrCloud.ush AzrCloud_UE_AerialSeg）：一個 Sky Atmosphere Aerial Perspective 節點（這一點），
    #   K 倍的那一份由著色器換算。節點可以用在 Volume domain（體積雲）材質（ROG 編譯通過、實拍有作用）：
    #   ROG 上雲材質若編譯失敗（記錄檔 Failed to compile Material M_AzrCloud），設環境變數 AZR_CLOUD_AERIAL_NODE=0 重跑這個腳本（不接節點＝模式 B 等於第三輪）
    ap_cls = getattr(unreal, "MaterialExpressionSkyAtmosphereAerialPerspective", None)
    ap_ok = False
    if os.environ.get("AZR_CLOUD_AERIAL_NODE", "1") == "0":
        log("AZR_CLOUD_AERIAL_NODE=0：雲材質不接大氣透視節點（模式 B 不作用）/ aerial perspective nodes skipped")
    elif ap_cls is None:
        fail("找不到 MaterialExpressionSkyAtmosphereAerialPerspective：雲的大氣透視補足（模式 B）不作用 / no aerial perspective node class")
    else:
        ap_near = g.node(ap_cls, -1600)
        pins = ["WorldPosition", "World Position"]
        ap_ok = g.connect(wp, "", ap_near, pins)
        if ap_ok:
            media_inputs += [("AzrApNear", ap_near), ("CloudAerialK", g.param("CloudAerialK"))]
            ambient_code += "P.ApNear = AzrApNear; P.AerialExtra = CloudAerialK > 1.0001 ? CloudAerialK : 0.0;\n"
        else:
            fail("大氣透視節點接不上：雲的大氣透視補足（模式 B）不作用 / aerial perspective nodes not connected")
    cd_arg = "float3(0.0, 0.0, 0.0)"
    if use_cd and vai_cls is not None:
        vai = g.node(vai_cls, -1900)
        media_inputs.append(("AzrCD", vai))
        cd_arg = "AzrCD.xyz"
    else:
        use_cd = False
        fail("讀不回保守密度（沒有 Volumetric Advanced Input）：消光節點改成整個天氣重算（結果相同、較慢）/ recomputing weather")
    # 介質節點：回傳消光；附加輸出 AzrAlbedo（反照率，含 powder）、AzrAO（UE 內建天光的遮蔽）、AzrEmissive（網頁的天光＋地面反光）
    ext = g.custom("Azr 雲：消光＋反照率＋天光 / extinction, albedo, sky AO, web ambient",
                   pc + ambient_code + "AzrCloudUEOut O = AzrCloud_UE_Media(P, RelCm, CamCm, %s, %s, AzrWeatherTex, AzrWeatherTexSampler, "
                        "AzrShapeTex, AzrShapeTexSampler, AzrDetailTex, AzrDetailTexSampler, AzrTurbTex, AzrTurbTexSampler);\n"
                        "AzrAlbedo = O.AlbedoRGB;\nAzrAO = O.AO;\nAzrEmissive = O.Emissive;\nreturn O.Extinction;"
                   % (cd_arg, "1.0" if use_cd else "0.0"),
                   media_inputs, F1)
    extra_ok = False
    co_cls = getattr(unreal, "CustomOutput", None)
    if co_cls is not None:
        outs = []
        for n, t in (("AzrAlbedo", F3), ("AzrAO", F1), ("AzrEmissive", F3)):      # 反照率是彩色（大氣透視補足的透射，模式 B）
            o = co_cls()
            try:
                o.set_editor_property("output_name", n)
                o.set_editor_property("output_type", t)
                outs.append(o)
            except Exception as e:
                fail("Custom 節點附加輸出設不了（%s）/ cannot set additional output" % e)
        extra_ok = len(outs) == 3 and setp(ext, "additional_outputs", outs)
    else:
        fail("找不到 unreal.CustomOutput：Custom 節點沒有附加輸出 / no CustomOutput class")
    # Volume domain：Extinction 用的是 Subsurface Color 那一格（MP_SUBSURFACE_COLOR），Albedo＝Base Color、天光＝Ambient Occlusion
    g.prop(ext, unreal.MaterialProperty.MP_SUBSURFACE_COLOR)
    # 第六輪診斷（只給 ROG 量雲影圖成本，畫面不對）：AZR_CLOUD_EXT_ONLY=1 時只接消光，反照率、AO、Emissive 用常數。
    #   雲影圖只讀消光；這個材質和正式材質的「雲影圖」時間一樣＝編譯器已經把反照率、Emissive、大氣透視節點從雲影圖那一份刪掉（沒有可省的）；
    #   比較快＝沒刪掉 → 下一輪把消光拆成獨立的 Custom 節點。量完要不設這個變數重跑腳本，換回正式材質
    ext_only = os.environ.get("AZR_CLOUD_EXT_ONLY", "0") == "1"
    if ext_only:
        log("AZR_CLOUD_EXT_ONLY=1：診斷用雲材質（只有消光，反照率 1、AO 0、沒有 Emissive）——量完雲影圖時間要換回正式材質 / diagnostic extinction-only material")
        extra_ok = False
        ext.set_editor_property("code", ext.get_editor_property("code").replace("AzrAlbedo = O.AlbedoRGB;\nAzrAO = O.AO;\nAzrEmissive = O.Emissive;\n", ""))
        for v, mp in ((1.0, unreal.MaterialProperty.MP_BASE_COLOR), (0.0, unreal.MaterialProperty.MP_AMBIENT_OCCLUSION)):
            c = g.node(unreal.MaterialExpressionConstant, -400)
            c.set_editor_property("r", v)
            g.prop(c, mp)
    elif extra_ok and MEL.connect_material_property(ext, "AzrAlbedo", unreal.MaterialProperty.MP_BASE_COLOR) \
            and MEL.connect_material_property(ext, "AzrAO", unreal.MaterialProperty.MP_AMBIENT_OCCLUSION):
        log("反照率（含 powder）與天光 AO 從介質節點接出 / albedo with powder and sky AO connected")
        if not MEL.connect_material_property(ext, "AzrEmissive", unreal.MaterialProperty.MP_EMISSIVE_COLOR):
            fail("Emissive 接不上：雲沒有網頁的天光與地面反光（雲的暗面會比網頁暗）/ emissive not connected")
    else:
        # 退路：反照率＝散射 ÷ 消光（沒有 powder）、天光不接（UE 預設 AO＝1，天光比網頁亮）。這兩項和網頁不同，要回報
        fail("介質節點的附加輸出接不上：反照率改成沒有 powder 的固定值、天光 AO 沒接（和網頁不同）/ albedo without powder, no sky AO")
        ext.set_editor_property("code", ext.get_editor_property("code").replace("AzrAlbedo = O.AlbedoRGB;\nAzrAO = O.AO;\nAzrEmissive = O.Emissive;\n", ""))
        alb = g.custom("Azr 雲：反照率（沒有 powder 的退路）/ albedo fallback",
                       "return CloudScattering / max(CloudScattering + CloudAbsorption, 1e-6);",
                       [("CloudScattering", g.param("CloudScattering")), ("CloudAbsorption", g.param("CloudAbsorption"))], F1)
        g.prop(alb, unreal.MaterialProperty.MP_BASE_COLOR)
    try:
        MEL.layout_material_expressions(mat)
    except Exception:
        pass
    for err in (MEL.recompile_material(mat) or []):
        fail("雲材質編譯錯誤 / material error: %s" % err)
    EAL.save_loaded_asset(mat)
    log("雲材質 / cloud material: %s（保守密度讀回 %s；大氣透視補足節點 %s）" % (MAT_PATH, "開 / on" if use_cd else "關 / off", "接上 / on" if ap_ok else "沒接 / off"))
    return mat


# ------------------------------------------------------------------ 3b. 網頁色調映射 / web tone mapping
def build_tonemap_material(mpc):
    """M_AzrWebTonemap：Post Process domain、取代 UE 的色調映射（Blendable Location＝Replacing the Tonemapper）。
    網頁 ExposeToneEffect（PBR Neutral）→ sRGB，算式在 ue/Shaders/AzrPost.ush。導演程式依 PostWebTonemap 加進後製的 Blendables。
    UE 5.9（HLSLMaterialTranslator.cpp SceneTextureLookup）：PostProcessInput0 在這個位置已經自動乘了 View.OneOverPreExposure，不可以再乘一次（乘兩次整片白，ROG 實拍確認）；
    EyeAdaptation 節點就是曝光倍率；輸出要自己做 sRGB"""
    mat = load_or_create(TONEMAP_PATH, unreal.Material, unreal.MaterialFactoryNew())
    if mat is None:
        fail("建不出 / cannot create " + TONEMAP_PATH)
        return None
    MEL.delete_all_material_expressions(mat)
    dom = enum("MaterialDomain", "MD_POST_PROCESS", "MD_PostProcess")
    if dom is None:
        fail("找不到 MaterialDomain.MD_POST_PROCESS")
        return None
    setp(mat, "material_domain", dom)
    loc = enum("BlendableLocation", "BL_REPLACING_TONEMAPPER", "BL_ReplacingTonemapper")
    if loc is None:
        fail("找不到 BlendableLocation.BL_REPLACING_TONEMAPPER：網頁色調映射沒有建 / no replacing-tonemapper location")
        return None
    setp(mat, "blendable_location", loc)
    g = Graph(mat, mpc)
    st = g.node(unreal.MaterialExpressionSceneTexture, -900)
    sid = enum("SceneTextureId", "PPI_POST_PROCESS_INPUT0", "PPI_PostProcessInput0")
    if sid is not None:
        setp(st, "scene_texture_id", sid)
    else:
        fail("找不到 SceneTextureId.PPI_POST_PROCESS_INPUT0")
    eye = g.node(unreal.MaterialExpressionEyeAdaptation, -900)
    sp = g.node(unreal.MaterialExpressionScreenPosition, -900)
    code = ("float3 c = Scene.rgb;\n"
            "c = AzrPost_WebTonemap(c, Exposure, 1.0);\n"
            "return AzrPost_WebLook(c, Uv, View.ViewSizeAndInvSize.x * View.ViewSizeAndInvSize.w, LookS, LookH, LookV);")
    tm = g.custom("Azr 網頁色調映射 PBR Neutral / web tonemap", code, [("Scene", (st, "Color")), ("Exposure", eye), ("Uv", (sp, "ViewportUV")),
                   ("LookS", g.param("PostWebLookS")), ("LookH", g.param("PostWebLookH")), ("LookV", g.param("PostWebLookV"))],
                  unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=POST_USH)
    g.prop(tm, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("網頁色調映射材質編譯錯誤 / tonemap material error: %s" % err)
    EAL.save_loaded_asset(mat)
    log("網頁色調映射材質 / web tonemap material: " + TONEMAP_PATH)
    return mat


# ------------------------------------------------------------------ 3d. 網頁夜空 / web night sky（第七輪）
def import_night_texture():
    """銀河照片 → /Game/AzrWeather/Textures/Sky/T_AzrMilkyWay。網頁：sRGB、flipY、橫向重複、縱向夾邊、有 mip（NightSky.ts loadNightGalaxy）。
    UE 貼圖的 v 由上往下（＝網頁 flipY 之後的 1 − v），材質裡取 1 − v（AzrNight.ush），所以檔案不用翻"""
    src = os.environ.get("AZR_NIGHT_TEX", DEFAULT_NIGHT_TEX)
    if not os.path.isfile(src):
        fail("找不到銀河照片 %s（先跑 tools/ue/convert_night_texture.py，或設 AZR_NIGHT_TEX）：夜空沒有銀河 / no milky way texture" % src)
        return None
    EAL.make_directory(SKY_TEX_DIR)
    task = unreal.AssetImportTask()
    task.set_editor_property("filename", src)
    task.set_editor_property("destination_path", SKY_TEX_DIR)
    task.set_editor_property("destination_name", "T_AzrMilkyWay")
    task.set_editor_property("replace_existing", True)
    task.set_editor_property("automated", True)
    task.set_editor_property("save", False)
    AT.import_asset_tasks([task])
    tex = EAL.load_asset(SKY_TEX_DIR + "/T_AzrMilkyWay")
    if tex is None:
        fail("銀河照片匯入失敗 / import failed: " + src)
        return None
    setp(tex, "srgb", True)
    for prop, val in (("address_x", enum("TextureAddress", "TA_WRAP", "TA_Wrap")), ("address_y", enum("TextureAddress", "TA_CLAMP", "TA_Clamp")),
                      ("mip_gen_settings", enum("TextureMipGenSettings", "TMGS_FROM_TEXTURE_GROUP", "TMGS_FromTextureGroup")),
                      ("filter", enum("TextureFilter", "TF_TRILINEAR", "TF_Trilinear")), ("never_stream", True)):
        if val is not None:
            setp(tex, prop, val)
    EAL.save_loaded_asset(tex)
    log("銀河照片 / milky way: %s → %s/T_AzrMilkyWay" % (src, SKY_TEX_DIR))
    return tex


def import_horizon_texture():
    """海平線遠方積雲的長條圖 T_AzrHorizon（tools/ue/tower/far_row.py）。橫向繞一圈、縱向夾邊、線性、有 mip"""
    src = os.environ.get("AZR_HORIZON_TEX", os.path.join(os.path.dirname(os.environ.get("AZR_NIGHT_TEX", DEFAULT_NIGHT_TEX)), "T_AzrHorizon.png"))
    if not os.path.isfile(src):
        log("沒有 %s：不畫海平線遠方積雲（先跑 tools/ue/tower/far_row.py，或設 AZR_HORIZON_TEX）/ no horizon texture" % src)
        return None
    tex = import_texture(os.path.dirname(src), os.path.basename(src), "T_AzrHorizon")
    if tex is not None:
        set_texture_settings(tex, gray=False, mips=True)
        clamp = enum("TextureAddress", "TA_CLAMP", "TA_Clamp")
        if clamp is not None:
            setp(tex, "address_y", clamp)
        EAL.save_loaded_asset(tex)
    return tex


def far_pano_over(g, cv, sky):
    """把遠景圖（AzrFarPano.ush）疊在天空上。圖、鏡頭位置、開關都由導演程式 UpdateFarPano 寫進材質實例；沒寫時 FarOn 0＝原本的天空。
    空氣用引擎的 Sky Atmosphere Aerial Perspective、日光照度用 Sky Atmosphere Light Illuminance，都取雲所在的位置（和引擎對體積雲的做法相同；未實測）"""
    ap_cls, li_cls = getattr(unreal, "MaterialExpressionSkyAtmosphereAerialPerspective", None), getattr(unreal, "MaterialExpressionSkyAtmosphereLightIlluminance", None)
    if ap_cls is None or li_cls is None:
        fail("找不到大氣透視或日光照度節點：遠景圖沒有接，CloudRealKitPano 要留 0 / no aerial perspective or light illuminance node")
        return sky
    F3 = unreal.CustomMaterialOutputType.CMOT_FLOAT3
    path = ROOT + "/Textures/RT_AzrFarDefault"      # 佔位：材質的貼圖參數要有一張線性的圖
    rt = EAL.load_asset(path) if EAL.does_asset_exist(path) else unreal.AssetToolsHelpers.get_asset_tools().create_asset("RT_AzrFarDefault", ROOT + "/Textures", unreal.TextureRenderTarget2D, unreal.TextureRenderTargetFactoryNew())
    if rt is None:
        fail("建不出 RT_AzrFarDefault：遠景圖沒有接 / cannot create far pano placeholder")
        return sky
    for k, v in (("render_target_format", unreal.TextureRenderTargetFormat.RTF_RGBA16F), ("size_x", 4), ("size_y", 4), ("address_x", unreal.TextureAddress.TA_WRAP), ("address_y", unreal.TextureAddress.TA_CLAMP)):
        setp(rt, k, v)
    EAL.save_loaded_asset(rt)

    def par(cls, name, **kw):
        e = g.node(cls, -900)
        setp(e, "parameter_name", name)
        for k, v in kw.items():
            setp(e, k, v)
        return e
    cam = g.node(unreal.MaterialExpressionCameraPositionWS, -900)
    on, fade = par(unreal.MaterialExpressionScalarParameter, "FarOn", default_value=0.0), par(unreal.MaterialExpressionScalarParameter, "FarFade", default_value=1.0)
    layer = par(unreal.MaterialExpressionScalarParameter, "FarLayer", default_value=2500.0)
    tx = {n: par(unreal.MaterialExpressionTextureObjectParameter, "Far" + n, texture=rt, sampler_type=unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR) for n in ("A0", "B0", "C0", "A1", "B1", "C1")}
    find = [g.custom("遠景圖：找位置與距離 %d" % k, "if (FarOn < 0.5) return float3(0.0, 0.0, 60000.0);\nreturn AzrFar_Find(TexC, TexCSampler, -normalize(CamVec), CamCm * 0.01, FarCam.xyz, FarLayer);",
                     [("CamVec", cv), ("CamCm", cam), ("FarOn", on), ("FarLayer", layer), ("TexC", tx["C%d" % k]), ("FarCam", par(unreal.MaterialExpressionVectorParameter, "FarCam%d" % k))], F3, include=FAR_USH) for k in (0, 1)]
    pos = g.custom("遠景圖：雲在哪裡", "return CamCm - normalize(CamVec) * (lerp(F1.z, F0.z, FarFade) * 100.0);", [("CamVec", cv), ("CamCm", cam), ("F0", find[0]), ("F1", find[1]), ("FarFade", fade)], F3, include=FAR_USH)
    ap, li = g.node(ap_cls, -900), g.node(li_cls, -900)
    g.connect(pos, "", ap, ["WorldPosition", "World Position"])
    g.connect(pos, "", li, ["WorldPosition", "World Position"])
    setp(li, "light_index", 0)
    ins = [("Sky", sky), ("F0", find[0]), ("F1", find[1]), ("FarOn", on), ("FarFade", fade), ("FarThin", par(unreal.MaterialExpressionScalarParameter, "FarThin", default_value=0.0)), ("Ap", ap), ("Ill", li), ("SunScale", par(unreal.MaterialExpressionVectorParameter, "FarSunScale", default_value=unreal.LinearColor(1.0, 1.0, 1.0, 1.0)))]
    return g.custom("遠景圖：疊在天空上", "if (FarOn < 0.5) return Sky;\nreturn AzrFar_Over(A0, B0, C0, A1, B1, C1, A0Sampler, F0.xy, F1.xy, FarFade, Sky, Ill.rgb * SunScale.rgb, Ap, FarThin);", ins + list(tx.items()), F3, include=FAR_USH)


def build_night_sky_material(mpc):
    """M_AzrNightSky：Surface、Unlit、Is Sky、雙面（鏡頭在球裡面）。導演程式把它貼在跟著鏡頭的 20,000 km 球上，夜晚程度 > 0 才顯示。
    Emissive＝mix(UE 物理天空（Sky Atmosphere View Luminance＋太陽 Light Disk Luminance）, 網頁 renderNightSky × SkyNightToLum, SkyNightWeb)。
    未實測：① 場景裡有 Is Sky 材質時 UE 不再自己畫天空像素（bSceneHasSkyMaterial），天空就是這個球；② 兩個大氣節點的值和 UE 自己畫的天空相同（單位、預曝光）；
    ③ 即時天光擷取會拍到這個球（夜晚的環境光、海面反射）"""
    if mpc is None:
        return None
    mat = load_or_create(NIGHT_PATH, unreal.Material, unreal.MaterialFactoryNew())
    if mat is None:
        fail("建不出 / cannot create " + NIGHT_PATH)
        return None
    MEL.delete_all_material_expressions(mat)
    setp(mat, "shading_model", unreal.MaterialShadingModel.MSM_UNLIT)
    setp(mat, "two_sided", True)
    for prop in ("is_sky", "b_is_sky"):
        try:
            mat.get_editor_property(prop)
        except Exception:
            continue
        setp(mat, prop, True)
        break
    else:
        fail("材質沒有 Is Sky 屬性：夜空球會被當成一般物件（大氣透視、霧會蓋上去）/ no is_sky property")
    g = Graph(mat, mpc)
    tex = import_night_texture()
    if tex is None:
        tex = EAL.load_asset("/Engine/EngineResources/Black.Black")
    cv = g.node(unreal.MaterialExpressionCameraVectorWS, -900)
    camcm = g.node(unreal.MaterialExpressionCameraPositionWS, -900)
    look = g.custom("天空抬到平的海平線", "return AzrFlatSky_Dir(-normalize(CamVec), CamCm.z * 0.01);", [("CamVec", cv), ("CamCm", camcm)], unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=FLATSKY_USH)
    vl_cls = getattr(unreal, "MaterialExpressionSkyAtmosphereViewLuminance", None)
    ld_cls = getattr(unreal, "MaterialExpressionSkyAtmosphereLightDiskLuminance", None)
    moon_look = g.custom("月面：只搬中心，圓盤保持圓", "return AzrFlatSky_Disk(-normalize(CamVec), normalize(MoonDirection.xyz), CamCm.z * 0.01);", [("CamVec", cv), ("CamCm", camcm), ("MoonDirection", g.param("MoonDirection"))], unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=FLATSKY_USH)
    inputs = [("CamVec", cv), ("Look", moon_look), ("Galaxy", g.texobj(tex))]
    phys = []
    if vl_cls is None:
        fail("找不到 Sky Atmosphere View Luminance 節點：夜空球的白天成分是黑的（暮光時天空會變暗）/ no view luminance node")
    else:
        vl = g.node(vl_cls, -900)
        # 世界是平的：把天空抬到海平線剛好在 0 度；0 度以下拿海平線的顏色，不會查到大氣那顆球的地面（一條黑帶）
        if not any(MEL.connect_material_expressions(look, "", vl, pin) for pin in ("WorldDirection", "World Direction", "Direction")):
            fail("View Luminance 節點沒有方向輸入：地平線以下是行星地面的顏色")
        inputs.append(("ViewLum", vl))
        phys.append("ViewLum.rgb")
    if ld_cls is None:
        fail("找不到 Sky Atmosphere Light Disk Luminance 節點：夜空球蓋住的太陽沒有日盤 / no light disk node")
    else:
        # 引擎的節點只認畫面上的方向；天空抬過，圓盤的中心跟著搬，才會在它周圍的光中間；圓盤本身不跟著壓扁。直接叫引擎同一個函式
        ld = g.custom("太陽盤：只搬中心，圓盤保持圓", "#if MATERIAL_SKY_ATMOSPHERE && PROJECT_SUPPORT_SKY_ATMOSPHERE\nFMaterialPixelParameters Q = Parameters; Q.CameraVector = -AzrFlatSky_Disk(-normalize(CamVec), normalize(MaterialExpressionSkyAtmosphereLightDirection(Parameters, 0)), CamCm.z * 0.01); return MaterialExpressionSkyAtmosphereLightDiskLuminance(Q, 0, -1.0);\n#else\nreturn float3(0.0, 0.0, 0.0);\n#endif",
                      [("CamVec", cv), ("CamCm", camcm)], unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=FLATSKY_USH)
        inputs.append(("DiskLum", ld))
        phys.append("DiskLum.rgb")
    for n in ("SkyNightWeb", "SkyNightToLum", "SkyNightSpin", "SkyNightStarK", "SkyNightGalaxyK", "SkyNightLate", "SkyNightFine", "MoonDirection"):
        inputs.append((n, g.param(n)))
    code = ("float3 Phys = %s;\n"
            "return AzrNight_UE_Sky(CamVec, float4(SkyNightWeb, SkyNightToLum, SkyNightSpin, SkyNightLate), float2(SkyNightStarK, SkyNightGalaxyK),\n"
            "  MoonDirection.xyz, Phys, Galaxy, GalaxySampler, SkyNightFine, Look);") % (" + ".join(phys) if phys else "float3(0.0, 0.0, 0.0)")
    ns = g.custom("Azr 網頁夜空 / web night sky", code, inputs, unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=NIGHT_USH)
    hz = import_horizon_texture()
    if hz is not None and vl_cls is not None and ld_cls is not None:
        # 遠方積雲的顏色取自當下的天空：太陽那邊低空（直射光、亮邊）、斜上方（雲身的藍灰）
        F3 = unreal.CustomMaterialOutputType.CMOT_FLOAT3
        lum = []
        for desc, dcode in (("太陽那邊的低空", "return normalize(float3(normalize(SunDirection.xy + 1e-5), clamp(SunDirection.z, 0.07, 0.35)));"), ("斜上方的天空", "float3 d = -normalize(CamVec); return normalize(float3(d.xy, 0.7));")):
            dn = g.custom(desc, dcode, [("CamVec", cv), ("SunDirection", g.param("SunDirection"))], F3, include=HORIZON_USH)
            q = g.node(vl_cls, -900)
            if not any(MEL.connect_material_expressions(dn, "", q, pin) for pin in ("WorldDirection", "World Direction", "Direction")):
                fail("View Luminance 節點沒有方向輸入：遠方積雲的顏色會跟著視線跑")
            lum.append(q)
        code = ("float3 Dir = -normalize(CamVec), Disk = DiskLum.rgb * (1.0 - saturate(SkyNightWeb)), Bare = max(Sky - Disk, 0.0);\n"
                "float n = saturate(SkyNightWeb), px = max(length(ddx(Dir)), length(ddy(Dir)));\n"
                "return AzrHorizon_Over(Horizon, HorizonSampler, Dir, float3(CamCm.y, CamCm.x, CamCm.z) * 0.01, SunDirection.xyz, Sky, Bare,\n"
                "  GlowLum.rgb * (1.0 - n) + Bare * 0.3 * n, UpLum.rgb * (1.0 - n) + Bare * 0.5 * n, SkyHorizonCumulus, SkyHorizonHaze, max(0.0, log2(px * 8192.0 / 6.2831853)));")
        ns = g.custom("海平線遠方積雲 / horizon cumulus", code, [("CamVec", cv), ("CamCm", g.node(unreal.MaterialExpressionCameraPositionWS, -900)), ("Sky", ns), ("DiskLum", ld), ("GlowLum", lum[0]), ("UpLum", lum[1]), ("Horizon", g.texobj(hz))]
                      + [(n, g.param(n)) for n in ("SunDirection", "SkyNightWeb", "SkyHorizonCumulus", "SkyHorizonHaze")], F3, include=HORIZON_USH)
    ns = far_pano_over(g, cv, ns)
    g.prop(ns, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("網頁夜空材質編譯錯誤 / night sky material error: %s" % err)
    EAL.save_loaded_asset(mat)
    log("網頁夜空材質 / web night sky material: " + NIGHT_PATH)
    return mat


# ------------------------------------------------------------------ 3c. takram 薄霧後製 / web haze post
def build_web_haze_material(mpc):
    """M_AzrWebHaze（第五輪，SkyHazeMode 1；ROG 實拍：雲上會有橫線，預設不用）：Post Process domain、色調映射之前
    （Blendable Location＝Scene Color After DOF，和網頁 three-clouds 在色調映射前合成相同）。
    算式＝網頁 clouds.frag approximateHaze 平面世界版（ue/Shaders/AzrHaze.ush AzrHaze_UE_TakramPost，cloud_parity_test 和網頁比對）。
    場景距離＝SceneDepth ÷ dot(視線, View.ViewForward)；深度 > 1,000 km 當天空（沒有場景）。鏡頭高＝CameraPositionWS.z（海平面＝Z 0）。
    色調映射前的位置，引擎自己把 PostProcessInput0 除掉 PreExposure、輸出再乘回去（UE 5.9 MaterialTemplate.ush SceneTextureLookup、PostProcessMaterialShaders.usf:389）→ 這裡都不要再乘"""
    if mpc is None:
        return None
    mat = load_or_create(WEB_HAZE_PATH, unreal.Material, unreal.MaterialFactoryNew())
    if mat is None:
        fail("建不出 / cannot create " + WEB_HAZE_PATH)
        return None
    MEL.delete_all_material_expressions(mat)
    dom = enum("MaterialDomain", "MD_POST_PROCESS", "MD_PostProcess")
    if dom is None:
        fail("找不到 MaterialDomain.MD_POST_PROCESS：takram 薄霧後製沒有建")
        return None
    setp(mat, "material_domain", dom)
    loc = enum("BlendableLocation", "BL_SCENE_COLOR_AFTER_DOF", "BL_SceneColorAfterDOF", "BL_AFTER_DOF", "BL_BEFORE_TONEMAPPING", "BL_BeforeTonemapping")
    if loc is None:
        fail("找不到色調映射前的 BlendableLocation：takram 薄霧後製沒有建 / no before-tonemap location")
        return None
    setp(mat, "blendable_location", loc)
    g = Graph(mat, mpc)
    st = g.node(unreal.MaterialExpressionSceneTexture, -900)
    sid = enum("SceneTextureId", "PPI_POST_PROCESS_INPUT0", "PPI_PostProcessInput0")
    if sid is not None:
        setp(st, "scene_texture_id", sid)
    else:
        fail("找不到 SceneTextureId.PPI_POST_PROCESS_INPUT0")
    sd = g.node(unreal.MaterialExpressionSceneTexture, -900)
    did = enum("SceneTextureId", "PPI_SCENE_DEPTH", "PPI_SceneDepth")
    if did is not None:
        setp(sd, "scene_texture_id", did)
    else:
        fail("找不到 SceneTextureId.PPI_SCENE_DEPTH")
    cv = g.node(unreal.MaterialExpressionCameraVectorWS, -900)
    cam = g.node(unreal.MaterialExpressionCameraPositionWS, -900)
    code = ("float3 Dir = -normalize(CamVec);\n"
            "float dz = SceneDepth.r;\n"
            "float SceneM = dz > 1e8 ? -1.0 : dz / max(dot(Dir, View.ViewForward), 1e-4) * 0.01;\n"
            "float3 c = AzrHaze_UE_TakramPost(Scene.rgb, Dir, SceneM, CamCm.z * 0.01, SunDirection.xyz, SkyHazePost, SkyHazePostSun, SkyHazePostSky);\n"
            "return c;")
    hz = g.custom("Azr takram 薄霧 / web haze", code,
                  [("Scene", (st, "Color")), ("SceneDepth", (sd, "Color")), ("CamVec", cv), ("CamCm", cam),
                   ("SunDirection", g.param("SunDirection")), ("SkyHazePost", g.param("SkyHazePost")),
                   ("SkyHazePostSun", g.param("SkyHazePostSun")), ("SkyHazePostSky", g.param("SkyHazePostSky"))],
                  unreal.CustomMaterialOutputType.CMOT_FLOAT3, include=HAZE_USH)
    g.prop(hz, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("takram 薄霧後製材質編譯錯誤 / web haze material error: %s" % err)
    EAL.save_loaded_asset(mat)
    log("takram 薄霧後製材質 / web haze material: " + WEB_HAZE_PATH)
    return mat


def build_moon_shadow_material(mpc, tex):
    """M_AzrMoonCloudShadow（第八輪，MoonCloudShadow 1）：Light Function domain，掛在月光（AzrWeatherDirector UpdateMoonCloudShadow）。
    網頁 45.24 的夜間雲影（WorldView.ts:2296、linear.ts cloudShadow）：亮度倍率＝1 − MoonCloudShadowK × smoothstep(0.07, 0.3, 月亮 sin 仰角) × (1 − e^(−光學深度))，
    光學深度＝從這一點往月亮走 16 步、只取天氣圖粗密度（AzrCloud.ush AzrCloud_UE_MoonShadow）【提案】。
    UE 的 Light Function 輸出 Emissive 的灰階當亮度倍率；World Position 節點在 Light Function 裡是被照的那一點【未實測：UE 5.9 ROG 上編譯與畫面】"""
    if mpc is None:
        return None
    mat = load_or_create(MOON_SHADOW_PATH, unreal.Material, unreal.MaterialFactoryNew())
    if mat is None:
        fail("建不出 / cannot create " + MOON_SHADOW_PATH)
        return None
    MEL.delete_all_material_expressions(mat)
    dom = enum("MaterialDomain", "MD_LIGHT_FUNCTION", "MD_LightFunction")
    if dom is None:
        fail("找不到 MaterialDomain.MD_LIGHT_FUNCTION：月光沒有雲影")
        return None
    setp(mat, "material_domain", dom)
    g = Graph(mat, mpc)
    wp = g.node(unreal.MaterialExpressionWorldPosition, -1900)
    cam = g.node(unreal.MaterialExpressionCameraPositionWS, -1900)
    rel = g.node(unreal.MaterialExpressionSubtract, -1750)
    g.connect(wp, "", rel, "A")
    g.connect(cam, "", rel, "B")
    ins = [("RelCm", rel), ("CamCm", cam)] + [(n, g.param(n)) for n, _ in CLOUD_MPC_FIELDS]
    ins += [("AzrWeatherTex", g.texobj(tex.get("weather"))), ("MoonDirection", g.param("MoonDirection")), ("MoonCloudShadowK", g.param("MoonCloudShadowK"))]
    sh = g.custom("Azr 月光雲影 / moon cloud shadow",
                  params_code() + "float s = AzrCloud_UE_MoonShadow(P, RelCm, CamCm, MoonDirection.xyz, MoonCloudShadowK, AzrWeatherTex, AzrWeatherTexSampler);\n"
                  "return float3(s, s, s);",
                  ins, unreal.CustomMaterialOutputType.CMOT_FLOAT3)
    g.prop(sh, unreal.MaterialProperty.MP_EMISSIVE_COLOR)
    for err in (MEL.recompile_material(mat) or []):
        fail("月光雲影材質編譯錯誤 / moon shadow material error: %s" % err)
    EAL.save_loaded_asset(mat)
    log("月光雲影材質 / moon cloud shadow material: " + MOON_SHADOW_PATH)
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
    # 星球中心在元件位置：元件放在 (0, 0, −R)，星球頂端＝世界原點的海平面；執行時導演每格把它移到鏡頭正下方（見 ue/Source/AzrWeather/README.md）
    if sky is not None:
        make_movable(sky)
        tm = enum("SkyAtmosphereTransformMode", "PLANET_CENTER_AT_COMPONENT_TRANSFORM", "PlanetCenterAtComponentTransform")
        try_set(comp_of(sky, "SkyAtmosphereComponent"), [("transform_mode", tm),
                ("ground_albedo", unreal.Color(89, 89, 89, 255))], "大氣 / sky atmosphere")      # 網頁 ground_albedo 0.1（線性）＝sRGB 89
        try:
            sky.set_actor_location(unreal.Vector(0.0, 0.0, -EARTH_R_KM * 100000.0), False, False)
        except Exception as e:
            fail("大氣的位置設不了（%s）/ cannot place sky atmosphere" % e)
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
        g_alb = 0.3 * 0.45      # 網頁地面反照率 0.3 × groundBounce 0.45（導演程式每格依 CloudGroundBounce 覆寫）【提案】
        g_srgb = int(round(255.0 * (12.92 * g_alb if g_alb <= 0.0031308 else 1.055 * g_alb ** (1 / 2.4) - 0.055)))
        try_set(comp_of(cloud, "VolumetricCloudComponent"), [
            ("material", cloud_mat), ("layer_bottom_altitude", bottom), ("layer_height", height),
            ("tracing_max_distance", CLOUD_TRACING_MAX_KM), ("tracing_start_max_distance", 350.0),
            ("shadow_tracing_distance", CLOUD_SHADOW_TRACING_KM),
            ("use_per_sample_atmospheric_light_transmittance", True),      # 日落時雲塔頂紅、雲底暗（網頁每一步依高度查日光）
            ("visible_in_real_time_sky_captures", True),        # 天光擷取包含雲（UE 預設；海面有雲的倒影。雲自己的天光走網頁天光表，不受影響；導演程式依 SkyLightCaptureClouds 覆寫）
            ("ground_albedo", unreal.Color(g_srgb, g_srgb, g_srgb, 255))], "體積雲 / volumetric cloud")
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
    build_tonemap_material(mpc)
    build_web_haze_material(mpc)
    build_night_sky_material(mpc)
    build_moon_shadow_material(mpc, tex)
    build_level(mat)
    set_default_map()
    if FAILS:
        unreal.log_warning("[build_weather_content] 完成，但有 %d 項失敗 / done with %d failures:" % (len(FAILS), len(FAILS)))
        for f in FAILS:
            unreal.log_warning("  - " + f)
    else:
        log("完成，沒有失敗 / done, no failures")


if __name__ != "build_weather_content":      # 被 build_real_cloud.py 匯入時只借用函式，不重建
    main()
