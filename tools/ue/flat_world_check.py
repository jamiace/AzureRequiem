# -*- coding: utf-8 -*-
"""世界是平的（導演 2026-12-27）：專案裡不准再有把東西往下彎的公式。結束碼 0＝全部通過。說明見 ue/docs/flat-world.md
  用法（repo 根目錄）：python3 tools/ue/flat_world_check.py        1～3 只要 python3；4 要 g++
  1. 找地球半徑、直徑的數字和以前的名稱（FarBend、KitRound…）。只有 ALLOW 列的行可以有，那些都只算天空顏色或引擎內建的球殼
  2. 找「距離平方除以很大的數再加到高度上」這種寫法（數字換個樣子寫也抓得到）
  3. 材質的位移輸出：只有海浪和飛機的可動部位可以有；島、岩石、樹不准有。第三關打壞的建築、橋段往下倒也可以，但只能經過 AzrS3_Fall、AzrS3_CableFall（stage3_wpo 逐條查：沒打壞一律 0、不准用鏡頭）
  4. 真的把海面著色器編起來（沒有 g++ 的電腦不能算過：要看 sea_flat.ok 記的是不是同一份海面）：10～1,000 km、海平面～30,000 ft，沒有浪的海一定剛好在 0
  5. 天空怎麼接：0 度剛好是大氣的海平線、越高越高不回頭、頭頂不動、夜空底光兩處相同
  先跑一次自我測試：故意塞進幾種彎曲的寫法，抓不到就算失敗
"""
import hashlib, math, os, re, shutil, subprocess, sys, tempfile
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
EXT = (".py", ".h", ".cpp", ".ush", ".usf", ".json", ".sh", ".slang", ".ini", ".cs", ".inc", ".hlsl")
SKIP = ("tools/ue/flat_world_check.py", "ue/Source/AzureRequiem/Sim/AzrSimData.generated.h", "ue/Source/AzureRequiem/Flight/AzrFlightData.generated.h")      # 後兩份是網頁版匯出的飛行數據
# 半徑 6,360／6,370／6,371 km、直徑 12,720／12,740 km，公分、公尺、公里、科學記號
NUM = re.compile(r"(?<![\d.])(?:12[67]\d{2}(?:0{3}|0{5})(?!\d)|63[4-9]\d(?:0{3}|0{5})(?!\d)|1\.27\d*[eE]\+?(?:7|9)|6\.3[4-9]\d*[eE]\+?(?:3|6|8)|6360(?:\.0+)?(?![\d.])|637[018](?:\.0+)?(?![\d.])|12720(?:\.0+)?(?![\d.])|12\.72(?!\d))")
NAME = re.compile(r"[Ff]ar_?[Bb]end|KitRound|K\.Round|AZR_KIT_HF2R|AZR_KIT_2R|AZR_HZ_2RE|EarthCurv|WorldBend")
# 平方項加到高度：z += t * t / 1234567、z + dist * dist * 7.8e-8、pow(d, 2) / R2 …
SQ = re.compile(r"(?:\.z|\bz|[Hh]eight|drop|[Dd]rop)\w*\s*(?:[-+]=|=[^;]*?[-+])[^;]*?(?:(\b[\w.]+\b)\s*\*\s*\1|dot\((\w+(?:\.\w+)?),\s*\2\)|pow\([^,]+,\s*2(?:\.0*)?f?\)|\w+\s*\*\*\s*2)\s*(?:/\s*\(?\s*(?:\d{7,}|\d(?:\.\d+)?[eE]\+?[6-9]|2(?:\.0*)?f?\s*\*\s*R|R2|[\w.]*(?:EARTH|Earth|PLANET|Planet|2R)\w*)|\*\s*\d(?:\.\d+)?[eE]-0?[678])")
ALLOW = {      # 檔案 → [(行裡要有的字, 為什麼可以)]
    "ue/Shaders/AzrFlatSky.ush": [("AZR_FLATSKY_R = 6360000.0", "大氣那顆球的海平線在平視線下幾度，只拿來把天空抬平")],
    "ue/Shaders/AzrSkyKit.ush": [("AzrKit_LayerIn", "引擎雲層的上下界是球殼，算視線從哪裡進殼；雲本身是平的")],
    "ue/Shaders/AzrCloudReal.ush": [("float4(6360, -6475", "雲朵的位置，剛好同一個數字")],
    "ue/Shaders/AzrCloudRealStorm.ush": [("float4(6360, -6475", "雲朵的位置，剛好同一個數字")],
    "ue/Shaders/AzrCloud.ush": [("PlanetRadiusKm = 6360.0", "引擎雲層的球殼：自發光校正的光線長度")],
    "ue/Source/AzrWeather/Public/Core/AzrWeatherParams.h": [("kDefaultPlanetRadiusKm", "引擎大氣、雲層球殼的半徑（雲層上界多留的餘裕）")],
    "ue/Source/AzrWeather/Public/Core/AzrWeatherParamTable.h": [("SkyAtmosphereHeight", "大氣厚度的說明文字")],
    "ue/Source/AzrWeather/Public/Core/AzrWeatherMpc.h": [("SkyPlanetRadiusKm", "同 AzrCloud.ush 的球殼半徑")],
    "ue/Source/AzrWeather/Private/Core/AzrWebSky.cpp": [("RB = 6360.0, RT = 6420.0", "網頁版大氣的顏色")],
    "ue/Config/AzrWeather_MPC.json": [("SkyPlanetRadiusKm", "同 AzrCloud.ush 的球殼半徑")],
    "ue/Scripts/build_weather_content.py": [("EARTH_R_KM = 6360.0", "引擎雲層的球殼餘裕"), ("FLAT_MARGIN_DIST_KM", "引擎雲層的球殼餘裕")],
    "tools/ue/sky_lab/ue_sky.py": [("RB = 6360.0", "離線算大氣的顏色")],
    "tools/ue/sky_lab/kit_render.slang": [("R2 = 12720000.0", "照引擎雲層的球殼決定從哪裡開始算")],
    "tools/ue/sky_world/sunset_find.py": [("np.arctan(np.sqrt(h * (12720 + h)) / 6360)", "太陽畫在哪裡：和 AzrFlatSky.ush 同一條")],
    "tools/ue/sunlight/light.py": [("+ t * t * 7.86e-8; C = (1", "雲底扣光：引擎那份空氣在多高（只算空氣顏色，同 AzrCloudPass.usf 的 AzrP_AirZ）")],
    "tools/ue/sunlight/render.cpp": [("static float engstep", "照引擎雲層的球殼算一步多長")],
    "tools/ue/sky_horizon_check.py": [("R_BOT, R_TOP = 6360.0, 6420.0", "離線算大氣的顏色")],
    "tools/ue/sea_colour_check.py": [("R_BOT, R_TOP = 6360.0, 6420.0", "離線算大氣的顏色")],
    "tools/ue/export_sky_irradiance.py": [("r − 6360 km", "天光表的說明文字")],
    "tools/ue/weather_params_test.cpp": [("", "只測引擎雲層的球殼餘裕")],
    "tools/ue/cloud_parity_test.cpp": [("", "只測引擎雲層的球殼與網頁大氣的顏色")],
}
WPO = {"build_ground_content.py": "海浪", "build_f14.py": "飛機的可動部位", "build_island_real.py": "轉向鏡頭的樹圖片", "build_stage3.py": "打壞的建築和橋段"}
FAILS = []


def check(ok, what):
    print("  %s：%s" % ("通過" if ok else "失敗", what))
    if not ok: FAILS.append(what)


def read(p):
    with open(os.path.join(ROOT, p), encoding="utf-8", errors="replace") as f: return f.read()


def files():
    for base in ("ue/Shaders", "ue/Source", "ue/Scripts", "ue/Config", "tools/ue"):
        for d, ds, fs in os.walk(os.path.join(ROOT, base)):
            ds[:] = [x for x in ds if x not in ("__pycache__", "Intermediate", "Binaries")]
            for f in fs:
                p = os.path.relpath(os.path.join(d, f), ROOT).replace(os.sep, "/")
                if f.endswith(EXT) and p not in SKIP: yield p


def scan(p, text):
    """回傳 [(行號, 哪一種, 內容)]"""
    out = []
    if p.endswith(".json") and not (NAME.search(text) or "SkyPlanetRadiusKm" in text): return out      # 照片座標、參數值剛好撞到數字的太多，json 只認名稱
    for n, l in enumerate(text.split("\n"), 1):
        if len(l) > 20000: continue      # 整張資料表
        k = "以前的名稱" if NAME.search(l) else "地球半徑的數字" if NUM.search(l) else "平方項加到高度" if SQ.search(l) else ""
        if k and not (k != "以前的名稱" and any(a in l for a, _ in ALLOW.get(p, []))): out.append((n, k, l.strip()[:140]))
    return out


S3_CAM = re.compile(r"[Cc]am|View|Depth|[Dd]ist|\blength\b|\bParameters\b|Eye|Screen|Primitive|Object")      # 鏡頭位置，直接或間接（距離、相對座標、深度）
S3_GET = r"AzrS3_(?:Region)?State\(State, [^()?;]+\)\.x"
S3_CALL = r"AzrS3_(?:Cable)?Fall\((?:K|" + S3_GET + r"), [^()?;]+\)"
S3_CODE = re.compile(r"(?:float I = [\w .+-]+; |float K = " + S3_GET + r"; )?return (?:D\.x < -0\.5 \? " + S3_CALL + " : )?" + S3_CALL + ";")


def stage3_wpo(py, ush):
    """第三關打壞的東西往下倒：回傳不對的地方"""
    bad = []
    for l in py.split("\n"):
        if "WORLD_POSITION_OFFSET" not in l: continue
        m = re.search(r'g\.prop\(g\.custom\("[^"]*", "([^"]*)", \[(.*)\], F3, include=S3\), MP\.MP_WORLD_POSITION_OFFSET\)\s*$', l)
        if not m or l.count("WORLD_POSITION_OFFSET") != 1: bad.append("位移要寫成一行 g.prop(g.custom(…), MP.MP_WORLD_POSITION_OFFSET)"); continue
        if not S3_CODE.fullmatch(m[1]): bad.append("位移只能是 AzrS3_Fall、AzrS3_CableFall，倒幾成只能來自狀態貼圖：" + m[1][:90])
        if S3_CAM.search(m[1] + m[2]) or not re.search(r'\("W", wp\(g\)\)', m[2]): bad.append("位移的輸入不准用鏡頭，W 要是世界位置：" + m[2][:90])
    if "WORLD_POSITION_OFFSET" in py and not re.search(r"wp = lambda g: g\.node\(U\.MaterialExpressionWorldPosition, -?\d+\)\n", py): bad.append("wp 要是單純的世界位置")
    if re.search(r"CAMERA_RELATIVE|world_position_shader_offset", py): bad.append("世界位置改成鏡頭相對座標")
    for f in ("AzrS3_Fall", "AzrS3_CableFall", "AzrS3_State", "AzrS3_RegionState", "AzrS3_Web", "AzrS3_Mod"):
        ds = list(re.finditer(r"^\w+ " + f + r"\(([^)]*)\)\s*\{", ush, re.M))
        if not ds: bad.append("找不到 " + f); continue
        for d in ds:
            k, q = d.end(), 1
            while q and k < len(ush): q += {"{": 1, "}": -1}.get(ush[k], 0); k += 1
            body = ush[d.end():k - 1]
            if f.endswith("Fall") and not re.match(r"\s*if \(K <= 0\.0\) return 0\.0;", body): bad.append(f + " 沒打壞（K＝0）時第一句就要回傳 0")
            if S3_CAM.search(d[1] + body): bad.append(f + " 用了鏡頭：" + S3_CAM.search(d[1] + body)[0])
            if f.endswith("Fall"):
                other = set(re.findall(r"\b(\w+)\(", body)) - {"if", "float2", "float3", "max", "min", "sin", "cos", "AzrS3_Web"}
                if other: bad.append(f + " 叫了別的函式：" + "、".join(sorted(other)))
    return bad


def stage3_selftest():
    """好的例子要過，壞的一個都不能漏"""
    ush = "float AzrS3_Mod(float x, float y) { return x - y * floor(x / y); }\nfloat3 AzrS3_Web(float3 WCm) { return WCm * 0.01; }\nfloat2 AzrS3_State(Texture2D T, float Index) { return T.Load(int3(0, 0, 0)).rg; }\nfloat2 AzrS3_RegionState(Texture2D T, float R) { return AzrS3_State(T, R); }\nfloat3 AzrS3_Fall(float K, float H, float Seed, float3 WCm)\n{\n\tif (K <= 0.0) return 0.0;\n\tfloat3 W = AzrS3_Web(WCm);\n\treturn float3(0, 0, -H * K);\n}\nfloat3 AzrS3_CableFall(float K, float H, float3 WCm) { if (K <= 0.0) return 0.0; return float3(0, 0, -H * K); }\n"
    py = 'wp = lambda g: g.node(U.MaterialExpressionWorldPosition, -1800)\n        g.prop(g.custom("倒塌", "float K = AzrS3_RegionState(State, D.x).x; return D.x < -0.5 ? AzrS3_CableFall(K, D.y, W) : AzrS3_Fall(K, D.y, D.x, W);", [("D", uv(g, 2)), ("W", wp(g))], F3, include=S3), MP.MP_WORLD_POSITION_OFFSET)\n'
    fall, k0 = "return float3(0, 0, -H * K);\n}", "if (K <= 0.0) return 0.0;\n\t"
    bad = [("第三個函式接位移", py.replace("AzrS3_Fall(K", "AzrS3_Sink(K"), ush), ("K＝0 不回傳 0", py, ush.replace(k0, "")), ("K＝0 回傳別的", py, ush.replace(k0, "if (K <= 0.0) return 0.01;\n\t")),
           ("函式裡用鏡頭位置", py, ush.replace(fall, "return float3(0, 0, -H * K * (WCm.x - ResolvedView.WorldCameraOrigin.x));\n}")), ("函式裡用鏡頭距離", py, ush.replace(fall, "float CamDist = 1.0; return float3(0, 0, -CamDist * K);\n}")),
           ("函式裡用鏡頭相對座標", py, ush.replace(fall, "return float3(0, 0, -length(W) * K);\n}")), ("材質把鏡頭接進來", py.replace('("W", wp(g))', '("W", wp(g)), ("C", g.node(U.MaterialExpressionCameraPositionWS, -1800))'), ush),
           ("世界位置換成鏡頭相對", py + "WPT_CAMERA_RELATIVE_NO_OFFSETS", ush), ("倒幾成不是讀狀態貼圖", py.replace("AzrS3_RegionState(State, D.x).x", "D.y * 0.01"), ush), ("後面再加一項", py.replace("D.x, W);", "D.x, W) + W * 1e-6;"), ush)]
    miss = [n for n, a, b in bad if not stage3_wpo(a, b)]
    check(not miss and not stage3_wpo(py, ush), "第三關往下倒：%d 個壞例子都擋得下來、好的會過%s" % (len(bad), "；漏掉：" + "、".join(miss) if miss else "；好的也被擋" if stage3_wpo(py, ush) else ""))


def selftest():
    print("== 自我測試：故意塞彎曲的寫法")
    bad = ["m.z += t * t / 12720000.0;", "float z = cam.z + d.z * t + t * t / 1.272e7;", "p.z += dot(p.xy, p.xy) / (2 * R);", "WPO.z = -dist * dist * 7.86e-8;", "AzrFarBend_WPO(P, C)", "K(Round, 1), V(CloudRealKitRound, 1)", "drop = r ** 2 / 2 / 6.36e6",
           "o.z -= d * d / 1274200000.0;", "const float R = 6371000.f;", "float dip = acos(6360.0 / (6360.0 + h));"]
    miss = [b for b in bad if not scan("ue/Shaders/x.ush", b)]
    check(not miss, "%d 種寫法都抓得到%s" % (len(bad), "；漏掉：" + "；".join(miss) if miss else ""))
    good = ["float z = cam.z + d.z * t;", "r2 = x * x + y * y;", "float f = 1.0 - exp(-x * x);", "l.z = 0.5 * l.z * l.z;"]
    hit = [b for b in good if scan("ue/Shaders/x.ush", b)]
    check(not hit, "平的寫法不會誤報%s" % ("；誤報：" + "；".join(hit) if hit else ""))


def words():
    print("== 1、2：公式和名稱")
    n, bad, used = 0, [], set()
    for p in files():
        t = read(p); n += 1
        for i, k, l in scan(p, t): bad.append("%s:%d（%s）%s" % (p, i, k, l))
        for a, _ in ALLOW.get(p, []):
            if a in t: used.add((p, a))
    check(not bad, "%d 個檔都沒有把東西往下彎的寫法%s" % (n, "\n      " + "\n      ".join(bad[:40]) if bad else ""))
    dead = [p + "：" + a for p in ALLOW for a, _ in ALLOW[p] if (p, a) not in used]
    check(not dead, "可以有的 %d 處都還在（名單沒有過期）%s" % (sum(map(len, ALLOW.values())), "；過期：" + "、".join(dead) if dead else ""))
    # 雲底扣光問「引擎那份空氣在多高」是唯一還照圓算的地方：公式一處、用兩處（雲底空氣小圖、逐點扣光），多一處就要重新看它是不是拿去擺東西
    use = [(p, l) for p in files() if p.endswith((".usf", ".ush")) for l in read(p).split("\n") if "AzrP_AirZ(" in l]; ok = ("t0 = 300000.0 * a * a", "AzrP_AirOut(")
    check(len(use) == 3 and all(p == "ue/Shaders/AzrCloudPass.usf" and (l.startswith("float AzrP_AirZ(") or any(k in l for k in ok)) for p, l in use), "空氣照圓算的高度只用在雲底扣光（%d 行）" % len(use))
    gone = [p for p in ("ue/Shaders/AzrFarBend.ush", "ue/Source/AzrWeather/Public/AzrFarBend.h", "ue/Source/AzrWeather/Public/Core/AzrFarBendCore.h", "ue/Scripts/azr_far_bend.py", "ue/Config/AzrFarBend.json", "ue/docs/far-bend.md") if os.path.exists(os.path.join(ROOT, p))]
    check(not gone, "舊的檔都刪掉了%s" % ("；還在：" + "、".join(gone) if gone else ""))


def materials():
    print("== 3：材質的位移輸出")
    bad = ["ue/Scripts/build_stage3.py " + x for x in stage3_wpo(read("ue/Scripts/build_stage3.py"), read("ue/Shaders/AzrStage3.ush"))]
    for p in files():
        if not p.startswith("ue/Scripts/"): continue
        t = read(p); f = os.path.basename(p)
        if "WORLD_POSITION_OFFSET" in t and f not in WPO: bad.append(p + " 接了位移")
        if f == "build_island_real.py" and (t.count("WORLD_POSITION_OFFSET") != 1 or "WORLD_POSITION_OFFSET" not in t[t.index("def card("):t.index("def cards(")]): bad.append(p + " 除了樹圖片（card）還有東西接了位移")      # 島和地面不可以有位移
        for m in re.finditer(r"max_world_position_offset_displacement\W+([\d.]+)", t):
            if float(m[1]) > 0 and f not in WPO: bad.append(p + " 開了位移上限")
    check(not bad, "只有%s有位移%s" % ("、".join(WPO.values()), "；" + "、".join(bad) if bad else ""))


CPP = r'''
#include "ocean_v2_shim.h"
#include "AzrOcean_cpu.h"
#include "AzrOceanV2_cpu.h"
#include <cstdio>
float g_ddx = 0, g_fw = 0;
int main() {
  Texture3D t3; Texture2D t2; SamplerState s; const float4 z(0, 0, 0, 0); double a2 = 0, a1 = 0;
  for (int a = 0; a < 16; a++) for (double h = 0; h <= 9144.01; h += 1524) for (double km = 10; km <= 1000.01; km *= 1.05) {
    const double th = a * 0.39 + 0.1; const float3 C(-3.0e6f, 1.0e6f, float(h * 100)), P(float(C.x + km * 1e5 * std::cos(th)), float(C.y + km * 1e5 * std::sin(th)), 0.f);
    a2 = std::max(a2, double(std::fabs(AzrOceanV2_WPO(t3, s, t3, s, t3, s, t3, s, t2, s, P, P - C, 0.f, z, z, z, z, z, 1584.f).z)));
    a1 = std::max(a1, double(std::fabs(AzrOcean_WPO(P, P - C, 0.f, 0.f, 263.f, 270.f, 0.6f, 1584.f).z)));
  }
  std::printf("%.9g %.9g\n", a2, a1);
}
'''


def sea():
    print("== 4：海面")
    ok = os.path.join(ROOT, "tools/ue/sea_flat.ok"); now = hashlib.sha256("\0".join([CPP] + [read(p) for p in ("ue/Shaders/AzrOcean.ush", "ue/Shaders/AzrOceanV2.ush", "tools/ue/ocean_v2_shim.h")]).encode()).hexdigest(); was = open(ok).read().split()[0] if os.path.exists(ok) else ""
    if not shutil.which(os.environ.get("CXX", "g++")): check(was == now, "這台沒有 g++，看雲端留下的紀錄：" + ("同一份海面在雲端編過、是平的" if was == now else "這份海面沒有在有 g++ 的地方查過，不能算過。在雲端跑一次 python3 -I tools/ue/flat_world_check.py，把 tools/ue/sea_flat.ok 一起 commit")); return
    with tempfile.TemporaryDirectory() as t:
        for n in ("AzrOcean", "AzrOceanV2"):
            s = re.sub(r"^#include.*$", "", read("ue/Shaders/%s.ush" % n), flags=re.M).replace("[branch]", "").replace("[loop]", "")      # 給顯示卡編譯器的提示，C++ 看不懂；算法不變
            for a, b in ((r"\.xyz\b", ".xyz()"), (r"\.xy\b", ".xy()"), (r"\.rgb\b", ".xyz()"), (r"\.a\b", ".w"), (r"\.rg\b", ".xy()"), (r"\.r\b", ".x"), (r"\bout (float[234]?) ", r"\1& ")): s = re.sub(a, b, s)      # 和 ground_run.sh 相同
            open(os.path.join(t, n + "_cpu.h"), "w", encoding="utf-8").write(s)
        open(os.path.join(t, "t.cpp"), "w", encoding="utf-8").write(CPP)
        r = subprocess.run([os.environ.get("CXX", "g++"), "-std=c++17", "-O1", "-w", "-I" + t, "-I" + ROOT + "/tools/ue", os.path.join(t, "t.cpp"), "-o", os.path.join(t, "t")], capture_output=True, text=True, timeout=50)
        if r.returncode: check(False, "編譯不過：" + r.stderr[:1500]); return
        a2, a1 = map(float, subprocess.run([os.path.join(t, "t")], capture_output=True, text=True, check=True, timeout=30).stdout.split())
    check(a2 == 0 and a1 == 0, "10～1,000 km、0～30,000 ft，沒有浪的海都剛好在高度 0（新海面最多差 %g cm、舊海面 %g cm）" % (a2, a1))
    if a2 == 0 and a1 == 0 and was != now: open(ok, "w").write(now + "  flat_world_check.py 在有 g++ 的電腦查過這份海面\n"); check(False, "海面改過，查過是平的；紀錄已經更新，把 tools/ue/sea_flat.ok 一起 commit 就會過")


def sky():
    print("== 5：天空抬平")
    s = read("ue/Shaders/AzrFlatSky.ush"); g = lambda n: float(re.search(n + r" = ([\d.]+)", s)[1]); R, TOP = g("AZR_FLATSKY_R"), g("AZR_FLATSKY_TOP")
    dip = lambda h: math.atan(math.sqrt(h * (2 * R + h)) / R)
    def look(e, h): e = max(e, 0.); f = max(0., 1 - e / TOP); return e - (dip(h) - .0009) * f * f
    H = (0, 122, 914, 2286, 9144, 15240); E = [i * .0005 for i in range(3142)]
    check(all(abs(look(0, h) + dip(h) - .0009) < 1e-9 for h in H), "平視線剛好是大氣的海平線（多留 0.05 度，才不會查到球的地面）：400 ft %.2f 度、30,000 ft %.2f 度" % (math.degrees(dip(122)), math.degrees(dip(9144))))
    check(all(look(b, h) > look(a, h) for h in H for a, b in zip(E, E[1:])), "由下往上一路變高，不會有兩個地方是同一塊天空")
    check(all(look(e, h) == e for h in H for e in (TOP, 1., 1.5)), "仰角 %.0f 度以上不動" % math.degrees(TOP))
    f = lambda p, n: re.search(n + r" = float3\(([^)]*)\)", read(p))[1].replace(" ", "")
    check(f("ue/Shaders/AzrFlatSky.ush", "AZR_FLATSKY_FLOOR") == f("ue/Shaders/AzrNight.ush", "AzrNight_Floor"), "夜空底光在天空和遠霧相同")
    p, w, m = read("ue/Shaders/AzrCloudPass.usf"), read("ue/Scripts/build_weather_content.py"), read("ue/Shaders/AzrMobile.ush")
    check("AzrFlatSky_Dir(" in p and "AzrFlatSky_Veil(" in p and "AzrFlatSky_Dir(" in w and "AzrFlatSky_Dir(" in m and "AzrFlatSky_Veil(" in m, "雲、天空球、手機版都用同一份抬法和遠霧")


selftest(); stage3_selftest(); words(); materials(); sea(); sky()
print("== 世界是平的：%s" % ("全部通過" if not FAILS else "失敗 %d 項" % len(FAILS)))
sys.exit(1 if FAILS else 0)
