# -*- coding: utf-8 -*-
"""手機版的資產：開機用的空地圖、打包標籤（電腦版內容＝chunk 1），和備用簡化版的兩張不受光材質。重跑安全（材質整張圖重建）。
用法：UnrealEditor-Cmd.exe <repo>/ue/AzureRequiem.uproject -ExecutePythonScript=<repo>/ue/Scripts/build_mobile_content.py -unattended -RenderOffscreen（不能加 -nullrhi：建材質要有繪圖；不能用 -run=pythonscript：拿不到 StaticMeshEditorSubsystem）
建：/Game/AzrMobile/M_AzrMobileSky、M_AzrMobileIsland、T_AzrMobileBlank、VT_AzrMobileBlank、Maps/MobileFly、/Game/AzrWeather/PAL_AzrMobileChunk
著色器本體在 ue/Shaders/AzrMobile.ush；參數由 AAzrMobileGameMode 每格寫。未實測：還沒在 UE 5.9 跑過。"""
import json, os, struct, tempfile, zlib
import unreal as U

MEL, EAL, AT = U.MaterialEditingLibrary, U.EditorAssetLibrary, U.AssetToolsHelpers.get_asset_tools()
DIR, USH = "/Game/AzrMobile", "/Project/AzrWeather/AzrMobile.ush"
ALWAYS = getattr(U, "PropertyAccessChangeNotifyMode", None)
bad = []


def setp(o, k, v):
    o.set_editor_property(k, v, ALWAYS.ALWAYS) if ALWAYS else o.set_editor_property(k, v)


def make(path, cls, fac):
    if EAL.does_asset_exist(path):
        return EAL.load_asset(path)
    d, n = path.rsplit("/", 1); EAL.make_directory(d); return AT.create_asset(n, d, cls, fac)


def blank():
    """材質裡的貼圖參數要有預設值（執行時換成下載的素材）：8×8 灰，線性、不壓縮"""
    raw = b"".join(b"\0" + b"\x80\x80\x80\x80" * 8 for _ in range(8)); ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    f = os.path.join(tempfile.mkdtemp(), "blank.png")
    with open(f, "wb") as o: o.write(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 8, 8, 8, 6, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b""))
    t = U.AssetImportTask()
    for k, v in (("filename", f), ("destination_path", DIR), ("destination_name", "T_AzrMobileBlank"), ("replace_existing", True), ("automated", True), ("save", False)): t.set_editor_property(k, v)
    AT.import_asset_tasks([t]); a = EAL.load_asset(DIR + "/T_AzrMobileBlank"); v = make(DIR + "/VT_AzrMobileBlank", U.VolumeTexture, U.VolumeTextureFactory())
    def fix(x):
        setp(x, "srgb", False); setp(x, "compression_settings", U.TextureCompressionSettings.TC_VECTOR_DISPLACEMENTMAP); setp(x, "never_stream", True)
    # 先給來源圖、最後才給切片大小（UE 5.9 指定來源圖時會重設切片大小）
    fix(a); setp(v, "source2d_texture", a); setp(v, "source2d_tile_size_x", 4); setp(v, "source2d_tile_size_y", 4); fix(v)
    EAL.save_loaded_asset(a); EAL.save_loaded_asset(v); return a, v


class Mat(object):
    def __init__(self, name):
        self.m = make(DIR + "/" + name, U.Material, U.MaterialFactoryNew()); self.y = 0; MEL.delete_all_material_expressions(self.m)
        setp(self.m, "shading_model", U.MaterialShadingModel.MSM_UNLIT); setp(self.m, "float_precision_mode", U.MaterialFloatPrecisionMode.MFPM_FULL)

    def node(self, cls, **kw):
        e = MEL.create_material_expression(self.m, cls, -900, self.y); self.y += 160
        for k, v in kw.items(): setp(e, k, v)
        return e

    def link(self, a, o, b, i):
        if not MEL.connect_material_expressions(a, o, b, i): bad.append("%s：接不上 %s" % (self.m.get_name(), i))

    def vec4(self, name):      # 向量參數的第一個輸出只有 RGB，把 A 接回來
        p = self.node(U.MaterialExpressionVectorParameter, parameter_name=name); a = self.node(U.MaterialExpressionAppendVector); self.link(p, "", a, "A"); self.link(p, "A", a, "B"); return a

    def tex(self, name, t, volume=False):
        return self.node(U.MaterialExpressionTextureObjectParameter, parameter_name=name, texture=t, sampler_type=U.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)

    def custom(self, desc, code, ins, out):
        c = self.node(U.MaterialExpressionCustom, description=desc, code=code, output_type=out); L = []
        for n, _ in ins:
            q = U.CustomInput(); q.set_editor_property("input_name", n); L.append(q)
        setp(c, "inputs", L); setp(c, "include_file_paths", [USH])
        for n, e in ins: self.link(e, "", c, n)
        return c

    def done(self, prop, e):
        if not MEL.connect_material_property(e, "", prop): bad.append("%s：接不上輸出" % self.m.get_name())
        MEL.recompile_material(self.m); EAL.save_loaded_asset(self.m)


F3, F4 = U.CustomMaterialOutputType.CMOT_FLOAT3, U.CustomMaterialOutputType.CMOT_FLOAT4
P = ["P%d" % i for i in range(12)]
UNPACK = "AzrM K = AzrM_Unpack(%s);\n" % ", ".join(P)


def sky(t, v):
    m = Mat("M_AzrMobileSky"); setp(m.m, "two_sided", True)      # 鏡頭在球裡面
    ins = [(p, m.vec4(p)) for p in P] + [("Cam", m.vec4("Cam")), ("V", m.node(U.MaterialExpressionCameraVectorWS)), ("Map", m.tex("Map", t)), ("Noise", m.tex("Noise", v)), ("Shore", m.tex("Shore", t))]
    m.done(U.MaterialProperty.MP_EMISSIVE_COLOR, m.custom("AzrMobileSky", UNPACK + "return AzrM_SkyPixel(K, Map, Noise, Shore, MapSampler, Cam.xyz, -normalize(V), Parameters.SvPosition.xy, K.PixRad);", ins, F3))


def island(t, v):
    m = Mat("M_AzrMobileIsland"); rel = m.node(U.MaterialExpressionWorldPosition, world_position_shader_offset=U.WorldPositionIncludedOffsets.WPT_CAMERA_RELATIVE_NO_OFFSETS)
    vc = m.node(U.MaterialExpressionVertexColor); nrm = m.node(U.MaterialExpressionVertexNormalWS)
    ins = [(p, m.vec4(p)) for p in P] + [("Cam", m.vec4("Cam")), ("Rel", rel), ("N", nrm), ("Vc", vc), ("V", m.node(U.MaterialExpressionCameraVectorWS)), ("Map", m.tex("Map", t)), ("Noise", m.tex("Noise", v)), ("Shore", m.tex("Shore", t))]
    code = UNPACK + "float3 c = Vc.rgb; c = lerp(c / 12.92, pow((c + 0.055) / 1.055, 2.4), step(0.04045, c));      // 頂點色存的是 sRGB\n" \
        "return AzrM_IslandPixel(K, Map, Noise, Shore, MapSampler, Cam.xyz, -normalize(V), Cam.xyz + Rel / 100.0, normalize(N), c, Parameters.SvPosition.xy);"
    e = m.custom("AzrMobileIsland", code, ins, F3)
    # 跟著地球往下彎（公分），和天空球裡的海同一個半徑
    w = m.custom("AzrMobileBend", "return float3(0.0, 0.0, -AzrM_Bend(length(Rel.xy) / 100.0) * 100.0);", [("Rel", rel)], F3)
    if not MEL.connect_material_property(w, "", U.MaterialProperty.MP_WORLD_POSITION_OFFSET): bad.append("島：接不上位移")
    m.done(U.MaterialProperty.MP_EMISSIVE_COLOR, e)


def level():
    path = DIR + "/Maps/MobileFly"; L = U.get_editor_subsystem(U.LevelEditorSubsystem)
    if not EAL.does_asset_exist(path):
        EAL.make_directory(DIR + "/Maps")
        if not L.new_level(path): bad.append("建不出地圖"); return
    else: L.load_level(path)
    w = U.get_editor_subsystem(U.UnrealEditorSubsystem).get_editor_world(); s = w.get_world_settings()
    setp(s, "default_game_mode", U.load_class(None, "/Script/AzrWeather.AzrMobileGameMode")); setp(s, "force_no_precomputed_lighting", True)
    if not L.save_current_level(): bad.append("地圖存不起來")


def label():
    """電腦版的內容整個資料夾標成 chunk 1：手機版的 APK 不帶它，由程式下載（Config/Android/AndroidGame.ini）"""
    d = "/Game/AzrWeather"
    if not EAL.does_asset_exist(d + "/Maps/WeatherLab"): bad.append("Content 裡沒有電腦版的 AzrWeather：先跑 package.ps1 -Step sync"); return
    f = U.DataAssetFactory(); setp(f, "data_asset_class", U.PrimaryAssetLabel.static_class()); a = make(d + "/PAL_AzrMobileChunk", U.PrimaryAssetLabel, f)
    if not a: bad.append("建不出打包標籤"); return
    r = U.PrimaryAssetRules(); r.set_editor_property("priority", 100); r.set_editor_property("chunk_id", 1); r.set_editor_property("apply_recursively", True); r.set_editor_property("cook_rule", U.PrimaryAssetCookRule.ALWAYS_COOK)
    setp(a, "rules", r); setp(a, "label_assets_in_my_directory", True); EAL.save_loaded_asset(a)


TMP = "/Game/AzrMobile/Tmp"      # 只在記憶體裡，不存檔
GROVES = ["SM_AzrGrove_" + k for k in "ABCDE"]
GROVE_LODS = os.environ.get("AZR_GROVE_LOD_DIR", "D:/azr_store/mobile_out/grove_lods")      # tools/ue/mobile/make_grove_lods.py 的輸出


def grove_lods(SM, a):
    """遠看用的三層樹。不用引擎的自動簡化：它會先丟掉小葉，只剩葉團裡的暗粗塊。近處那層不動；換層的大小是【提案】"""
    name = a.get_name(); info = os.path.join(GROVE_LODS, "grove_lods.json")
    if not os.path.isfile(info): bad.append("沒有 %s（先跑 tools/ue/mobile/make_grove_lods.py）" % info); return
    with open(info) as f: want = json.load(f)[name[-1]]
    if a.get_num_triangles(0) != want[0]: bad.append("%s 有 %d 個三角形，遠樹是照 %d 個的那一版做的：樹的版本不同" % (name, a.get_num_triangles(0), want[0])); return
    for i in (1, 2, 3):
        t = U.AssetImportTask(); src = "%s_L%d" % (name, i)
        for k, v in (("filename", "%s/%s.obj" % (GROVE_LODS, src)), ("destination_path", TMP), ("destination_name", src), ("automated", True), ("replace_existing", True), ("save", False)): t.set_editor_property(k, v)
        U.AssetToolsHelpers.get_asset_tools().import_asset_tasks([t]); m = EAL.load_asset(TMP + "/" + src)
        if not isinstance(m, U.StaticMesh) or SM.set_lod_from_static_mesh(a, i, m, 0, True) != i: bad.append("%s：第 %d 層放不進去" % (name, i)); return
    if not SM.set_lod_screen_sizes(a, [1.0, 0.12, 0.045, 0.015]): bad.append("%s：換層大小設不進去" % name)
    got = [a.get_num_triangles(i) for i in range(a.get_num_lods())]; U.log("[build_mobile_content] %s：%s" % (name, got))
    if got != want: bad.append("%s：各層三角形 %s，應該是 %s" % (name, got, want))


def meshes():
    """手機沒有 Nanite，會改畫替代網格；電腦版的岩石替代網格只留 1% 的三角形，在手機上會變成幾塊大平面。這裡只改這份複製過來的內容：岩石改成 100%，樹叢加上三層遠看用的網格"""
    n = tris = 0; SM = U.get_editor_subsystem(U.StaticMeshEditorSubsystem)
    for d in ("/Game/AzrWeather/Ground/Rock", "/Game/AzrWeather/Meshes"):
        for p in EAL.list_assets(d, recursive=True):
            a = EAL.load_asset(p)
            if not isinstance(a, U.StaticMesh): continue
            s = SM.get_nanite_settings(a)
            if a.get_name() in GROVES:
                s.set_editor_property("enabled", False); SM.set_nanite_settings(a, s, True); grove_lods(SM, a); EAL.save_loaded_asset(a)
            elif s.get_editor_property("enabled") and s.get_editor_property("fallback_percent_triangles") < 1.0:
                s.set_editor_property("fallback_target", U.NaniteFallbackTarget.PERCENT_TRIANGLES); s.set_editor_property("fallback_percent_triangles", 1.0); SM.set_nanite_settings(a, s, True); EAL.save_loaded_asset(a)
            n += 1; tris += a.get_num_triangles(0)
    U.log("[build_mobile_content] 手機要直接畫的網格 %d 個、共 %d 個三角形" % (n, tris))


label(); meshes(); tex, vol = blank(); sky(tex, vol); island(tex, vol); level()
for b in bad: U.log_error("[build_mobile_content]【失敗】" + b)
U.log("[build_mobile_content] " + ("有 %d 項失敗" % len(bad) if bad else "完成"))
