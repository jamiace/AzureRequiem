#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
第六輪（2026-12-23）：網頁雲預覽器的黑海 vs UE（OceanWebPreview 1）同一個像素的數值重現，找「UE 的海偏青綠、網頁偏藍」的原因。
另外算第六輪問題 (2)：高空看地平線，雲的追蹤距離 150／300 km 時雲海在地平線前斷掉的角度。

  用法（repo 根目錄，只用 Python 標準函式庫）：python3 -I tools/ue/sea_colour_check.py [--quiet]
  結束碼 0＝內建的檢查全部通過（光譜換算比例、無差異時兩條管線逐位相同、各候選的方向）。

模型（兩條管線共用同一份大氣：瑞利 (5.802, 13.558, 33.1)e-3／km 8 km、米氏散射 3.996e-3 消光 4.44e-3／km 1.2 km、
  臭氧 (0.65, 1.881, 0.085)e-3／km 帳篷 10～40 km、地球 6,360 km、大氣頂 6,420 km）：
  - 只算單次散射（兩條管線的多次散射都是同一份大氣的物理量，下面每一個候選差異對多次散射的作用和單次散射相同，所以不影響「往哪個方向偏」的結論；
    絕對亮度會比實際暗，這裡不拿來比亮度）。
  - 網頁（src/render/VolumetricSky.ts:644 aerial 補丁、DIST_HAZE_GLSL、flatWorld.ts FlatSkyRadianceToPoint／FlatSkyRadiance、PostFX.ts:187、
    ExposeToneEffect PBR Neutral）：黑海 L＝0 → R＝S·g → 薄霧 → ×曝光 10 → PBR Neutral → sRGB → 電影調色（畫面中央，暗角 0）。
    散射光乘 SKY_SPECTRAL_RADIANCE_TO_LUMINANCE（相對值），日光是 solar_irradiance；米氏相位 Cornette–Shanks g 0.8。
    薄霧的天空色 hzC＝鏡頭高度、地平線上 2° 的天空（flatWorld 往上的視線查的是球面查表，所以這裡用球面幾何）。
  - UE（AzrHaze.ush、build_ground_content.py、AzrPost.ush）：黑海 Emissive＝薄霧的 Emissive，之後 UE 套 R＝E·Tᵤ＋Sᵤ。
    UE 的大氣被平行光（顏色＝網頁日光色 (1, 0.8939, 0.8777)、照度同網頁）照亮，散射光不乘網頁的光譜換算；米氏相位 HG g 0.8；
    大氣透視把路徑的光學厚度乘 s（UE 5.9 SkyAtmosphere.usf:651，ROG 第四輪讀原始碼）；起點 AerialPerspectiveStartDepth 0.1 km 以內沒有大氣透視。
  每個候選差異可以單獨開關（CANDIDATES），看它把顏色往哪邊推。
"""
import math
import sys

R_BOT, R_TOP = 6360.0, 6420.0
RAY = (5.802e-3, 13.558e-3, 33.1e-3)
RAY_H = 8.0
MIE_S, MIE_E, MIE_H, MIE_G = 3.996e-3, 4.44e-3, 1.2, 0.8
OZ = (0.65e-3, 1.881e-3, 0.085e-3)
SOLAR = (1.474, 1.8504, 1.91198)
SUN2LUM = (98242.786222, 69954.398112, 66475.012354)
SKY2LUM = (114974.916437, 71305.954816, 65310.548555)
LUM = (0.2126, 0.7152, 0.0722)
FT = 0.3048


def dot3(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
def mul3(a, b): return tuple(x * y for x, y in zip(a, b))
def scl3(a, k): return tuple(x * k for x in a)
def add3(a, b): return tuple(x + y for x, y in zip(a, b))
def lerp3(a, b, t): return tuple(x + (y - x) * t for x, y in zip(a, b))
def norm3(a):
    l = math.sqrt(dot3(a, a))
    return tuple(x / l for x in a)


_LUMK = 1.0 / dot3(LUM, SUN2LUM)
SUN2REL = tuple(x * _LUMK for x in SUN2LUM)
SKY2REL = tuple(x * _LUMK for x in SKY2LUM)
SUN_TOP = mul3(SOLAR, SUN2REL)                               # 網頁大氣頂的日光（相對亮度單位，亮度 1.7505）
_m = max(SUN_TOP)
SUN_COLOR = tuple(x / _m for x in SUN_TOP)                   # 網頁日光色 (1, 0.8939, 0.8777)＝UE SunWebColor
# 網頁天空／大氣透視的散射光 ÷ UE（同一個日光照度）：sky2lum ÷ sun2lum（逐色）。這就是第六輪的 SkySpectralFix
SPECTRAL = tuple(a / b for a, b in zip(SKY2LUM, SUN2LUM))


def ozone_density(h):
    v = h / 15.0 - 2.0 / 3.0 if h < 25.0 else 8.0 / 3.0 - h / 15.0
    return min(max(v, 0.0), 1.0)


def extinction(h):
    h = max(h, 0.0)
    er, em, eo = math.exp(-h / RAY_H), math.exp(-h / MIE_H), ozone_density(h)
    return tuple(RAY[c] * er + MIE_E * em + OZ[c] * eo for c in range(3))


def altitude(p):      # p：以地心為原點的 km 座標
    return math.sqrt(dot3(p, p)) - R_BOT


def sun_transmittance(p, sdir, n=48):
    """球面：這一點往太陽到大氣頂的透射（碰到地面＝0）"""
    r = math.sqrt(dot3(p, p))
    mu = dot3(p, sdir) / r
    disc = r * r * (mu * mu - 1.0) + R_BOT * R_BOT
    if mu < 0 and disc >= 0:
        return (0.0, 0.0, 0.0)
    d = -r * mu + math.sqrt(max(0.0, r * r * (mu * mu - 1.0) + R_TOP * R_TOP))
    od = [0.0, 0.0, 0.0]
    for i in range(n):
        t = (i + 0.5) / n * d
        e = extinction(altitude(add3(p, scl3(sdir, t))))
        for c in range(3): od[c] += e[c] * d / n
    return tuple(math.exp(-x) for x in od)


def phase_ray(c): return 3.0 / (16.0 * math.pi) * (1.0 + c * c)
def phase_cs(g, c):   # Cornette–Shanks（three-atmosphere MiePhaseFunction）
    k = 3.0 / (8.0 * math.pi) * (1.0 - g * g) / (2.0 + g * g)
    return k * (1.0 + c * c) / pow(1.0 + g * g - 2.0 * g * c, 1.5)
def phase_hg(g, c): return (1.0 - g * g) / (4.0 * math.pi * pow(1.0 + g * g - 2.0 * g * c, 1.5))


def inscatter(o, v, dist, sdir, opt):
    """o 起點、v 視線、dist 長度（km）。opt：mie＝'cs'／'hg'、odk＝光學厚度倍率（UE 的 s）、start＝這個距離以內不算（km）。
    回傳 (散射光（乘日光照度 1、相位已乘）, 透射)。散射光還沒乘日光照度"""
    n = 384
    nu = dot3(v, sdir)
    pm = phase_cs(MIE_G, nu) if opt.get("mie", "cs") == "cs" else phase_hg(MIE_G, nu)
    pr = phase_ray(nu)
    k = opt.get("odk", 1.0)
    t0 = opt.get("start", 0.0)
    L = [0.0, 0.0, 0.0]
    od = [0.0, 0.0, 0.0]
    for i in range(n):
        t = (i + 0.5) / n * dist
        ds = dist / n
        p = add3(o, scl3(v, t))
        h = altitude(p)
        e = extinction(h)
        if t >= t0:
            ts = sun_transmittance(p, sdir)
            sr, sm = math.exp(-max(h, 0) / RAY_H), math.exp(-max(h, 0) / MIE_H)
            for c in range(3):
                src = (RAY[c] * sr * pr + MIE_S * sm * pm) * ts[c]
                L[c] += src * math.exp(-(od[c] + 0.5 * e[c] * ds * k)) * ds * k
            for c in range(3): od[c] += e[c] * ds * k
    return tuple(L), tuple(math.exp(-x) for x in od)


def sky_radiance(h_km, v, sdir, opt):
    """球面天空：從高度 h 沿 v 走到大氣頂（往上的視線）"""
    o = (0.0, 0.0, R_BOT + h_km)
    r = R_BOT + h_km
    mu = v[2]
    d = -r * mu + math.sqrt(max(0.0, r * r * (mu * mu - 1.0) + R_TOP * R_TOP))
    L, _ = inscatter(o, v, d, sdir, dict(opt, odk=1.0, start=0.0))
    return L


def pbr_neutral(c):
    x = min(c)
    off = x - 6.25 * x * x if x < 0.08 else 0.04
    c = [v - off for v in c]
    peak = max(c)
    if peak < 0.76: return tuple(c)
    d = 0.24
    np_ = 1.0 - d * d / (peak + d - 0.76)
    c = [v * np_ / peak for v in c]
    g = 1.0 - 1.0 / (0.15 * (peak - np_) + 1.0)
    return tuple(v + (np_ - v) * g for v in c)


def srgb(c): return tuple(v * 12.92 if v <= 0.0031308 else 1.055 * pow(v, 1 / 2.4) - 0.055 for v in c)


def web_look(col):   # PostFX.ts 白天（golden/night/storm 0），畫面中央暗角 0
    S, H = (0.96, 1.0, 1.05, 1.14), (1.05, 1.01, 0.94, 1.16)
    cL = dot3(col, LUM)
    cg = lerp3((cL, cL, cL), col, H[3])
    t = min(max((cL - 0.02) / (0.6 - 0.02), 0.0), 1.0)
    t = t * t * (3 - 2 * t)
    cg = mul3(cg, lerp3(S[:3], H[:3], t))
    cg = tuple(max((v - 0.42) * S[3] + 0.42, 0.0) for v in cg)
    return tuple(min(max(v, 0.0), 1.0) for v in cg)


def display(lin, exposure=10.0):
    c = pbr_neutral(tuple(max(v, 0.0) * exposure for v in lin))
    c = tuple(min(max(v, 0.0), 1.0) for v in c)
    return web_look(srgb(c))


def hue_deg(c):
    mx, mn = max(c), min(c)
    if mx - mn < 1e-9: return float("nan")
    r, g, b = c
    if mx == b: h = 60.0 * (4.0 + (r - g) / (mx - mn))
    elif mx == g: h = 60.0 * (2.0 + (b - r) / (mx - mn))
    else: h = 60.0 * (((g - b) / (mx - mn)) % 6.0)
    return h


HAZE = {"k": 11.4, "max": 0.375, "sat": 1.9, "lift": 0.45}


def haze_factor(T, haze):
    hzOd = -math.log(max(dot3(tuple(min(max(t, 0.0), 1.0) for t in T), LUM), 1e-4))
    return (1.0 - math.exp(-hzOd * HAZE["k"] * haze / 0.4)) * HAZE["max"]


def haze_hue(skyC):
    hzL = max(dot3(skyC, LUM), 1e-6)
    h = tuple(max(1.0 + (c / hzL - 1.0) * HAZE["sat"], 0.0) for c in skyC)
    l = max(dot3(h, LUM), 1e-6)
    return tuple(x / l for x in h), hzL


def sun_dir():
    """網頁太陽模型（AtmosphereCycle.solarLighting）：緯度 24°、春分（赤緯 0）、13:00（時角 15°）。座標 (東, 北, 上)"""
    lat, H = math.radians(24.0), math.radians(15.0)
    return norm3((-math.sin(H), -math.sin(lat) * math.cos(H), math.cos(lat) * math.cos(H)))


def view_dir(heading_deg, pitch_deg):
    a, p = math.radians(heading_deg), math.radians(pitch_deg)
    return (math.sin(a) * math.cos(p), math.cos(a) * math.cos(p), math.sin(p))


CANDIDATES = [
    ("spectral", "光譜換算：網頁散射光 × sky2lum（日光 × sun2lum），UE 散射光 × 日光色"),
    ("mie", "米氏相位：網頁 Cornette–Shanks，UE HG"),
    ("scale", "大氣透視倍率：網頁 S·g（整份路徑），UE 路徑光學厚度 × s"),
    ("start", "UE 大氣透視起點 0.1 km（AerialPerspectiveStartDepth 預設）"),
]


def pixel(cam_ft, heading, sdir, weather, ue, diffs, fix=False, hzk=1.0, distk=1.0, lin=False):
    """一個黑海像素的最後顯示值（sRGB 0～1）。ue＝False：網頁管線；True：UE 管線，diffs＝要開的候選差異（集合）。
    第七輪（1,000 ft 亮度）：hzk＝UE 的「地平線上 2° 天空亮度」倍率（薄霧的天空色節點）；distk＝大氣透視的距離倍率（網頁 cameraNear 假說用）；
    lin＝True 時回傳色調映射前的線性值（×曝光 10 之前）"""
    h = cam_ft * FT / 1000.0
    v = view_dir(heading, -35.0)
    dist = h / 0.573576436 * distk       # sin 35°
    o = (0.0, 0.0, R_BOT + h)
    g = weather["aerial"] * 0.85
    mie = "hg" if (ue and "mie" in diffs) else "cs"
    sun_top = SUN_TOP
    # 散射光的光譜：網頁＝日光 × sky2lum（相對）＝SOLAR × SKY2REL；UE＝同照度的日光色 × 光譜不換算 → SUN_TOP（＝SOLAR × SUN2REL）
    spec = SUN_TOP if (ue and "spectral" in diffs and not fix) else mul3(SOLAR, SKY2REL)
    if ue and "scale" in diffs:
        S1, T1 = inscatter(o, v, dist, sdir, {"mie": mie, "odk": g, "start": 0.1 if "start" in diffs else 0.0})
        S = mul3(S1, spec)
        Tm = sum(T1) / 3.0
    else:
        S1, T1 = inscatter(o, v, dist, sdir, {"mie": mie, "start": (0.1 if (ue and "start" in diffs) else 0.0)})
        S = scl3(mul3(S1, spec), g)
        Tm = 1.0 - g + g * sum(T1) / 3.0
    # 薄霧：光學厚度用整份（不乘 g）的透射；天空色＝鏡頭高度、同方位地平線上 2°
    _, Tfull = inscatter(o, v, dist, sdir, {"mie": mie})
    F = haze_factor(Tfull, weather["haze"])
    hv = norm3((v[0], v[1], 0.0))
    sd = norm3((hv[0], hv[1], 0.035))
    skyC = scl3(mul3(sky_radiance(h, sd, sdir, {"mie": mie}), spec), hzk if ue else 1.0)
    hzH, hzL = haze_hue(skyC)
    if not ue:
        R = S
        rdL = dot3(R, LUM)
        tgt = scl3(hzH, rdL + (max(hzL, rdL) - rdL) * HAZE["lift"])
        R = lerp3(R, tgt, F)
    else:
        m = tuple((1.0 - F) + hh * F * (1.0 - HAZE["lift"]) for hh in hzH)
        e = tuple(max((mm - 1.0) * s + hh * F * HAZE["lift"] * hzL, 0.0) / max(Tm, 1e-4) for mm, s, hh in zip(m, S, hzH))
        R = add3(scl3(e, Tm), S)
    if lin:
        return R
    return display(R)


def to255(c): return tuple(int(round(v * 255)) for v in c)


def main():
    quiet = "--quiet" in sys.argv
    fails = 0

    def check(ok, msg):
        nonlocal fails
        if not ok:
            fails += 1
            print("FAIL", msg)
        elif not quiet:
            print("  ok", msg)

    sdir = sun_dir()
    print("== 光譜換算（網頁散射光 ÷ UE，同一個日光照度）")
    print("   sky2lum／sun2lum ＝ (%.5f, %.5f, %.5f)，亮度 %.4f；正規化成亮度 1：(%.4f, %.4f, %.4f)" % (
        SPECTRAL + (dot3(SPECTRAL, LUM),) + tuple(x / dot3(SPECTRAL, LUM) for x in SPECTRAL)))
    check(abs(SPECTRAL[0] - 1.17031) < 1e-4 and abs(SPECTRAL[2] - 0.98248) < 1e-4, "光譜比例 (1.1703, 1.0193, 0.9825)")
    check(abs(SUN_COLOR[1] - 0.8939) < 1e-4 and abs(SUN_COLOR[2] - 0.8777) < 1e-4, "網頁日光色 (1, 0.8939, 0.8777)")
    sun_el = math.degrees(math.asin(sdir[2]))
    print("   太陽仰角 %.2f°（網頁 13:00、24°N、春分）" % sun_el)

    weathers = {"晴": {"aerial": 0.28, "haze": 0.4}, "多雲": {"aerial": 0.42, "haze": 0.6}}
    print("\n== 黑海像素（往下 35°，畫面中央）：網頁 vs UE。色相（°，藍 240、青 180；越小越偏青綠）")
    print("   方位＝視線朝向（0 北、90 東…）；sRGB 0～255，含 PBR Neutral、sRGB、電影調色")
    allset = {k for k, _ in CANDIDATES}
    shifts = {k: [] for k, _ in CANDIDATES}
    total, fixed, split = [], [], []
    for wname, w in weathers.items():
        for ft in (1000, 10000):
            for hd in (0, 90, 180, 270):
                web = pixel(ft, hd, sdir, w, False, set())
                same = pixel(ft, hd, sdir, w, True, set())
                ue = pixel(ft, hd, sdir, w, True, allset)
                uefix = pixel(ft, hd, sdir, w, True, allset, fix=True)
                hw, hu, hf = hue_deg(web), hue_deg(ue), hue_deg(uefix)
                total.append(hu - hw)
                fixed.append(hf - hw)
                line = "   %s %6s ft 方位 %3d：網頁 %s 色相 %.1f｜UE %s %.1f｜UE＋光譜補正 %s %.1f" % (
                    wname, format(ft, ","), hd, to255(web), hw, to255(ue), hu, to255(uefix), hf)
                split.append(hue_deg(same) - hw)
                line += "｜拆法 %+.1f" % (hue_deg(same) - hw)
                for k, _ in CANDIDATES:
                    one = pixel(ft, hd, sdir, w, True, {k})
                    shifts[k].append(hue_deg(one) - hw)
                    line += "｜%s %+.1f" % (k, hue_deg(one) - hw)
                print(line)
    print("\n== 各候選單獨打開時的色相差（UE − 網頁，°；負＝UE 偏青綠），16 個像素的平均／範圍")
    for k, desc in CANDIDATES:
        s = shifts[k]
        print("   %-8s 平均 %+.2f（%+.2f～%+.2f）  %s" % (k, sum(s) / len(s), min(s), max(s), desc))
    print("   （拆法    平均 %+.2f（%+.2f～%+.2f）  候選都關時：UE 材質把網頁的薄霧拆成「底色×m＋Emissive」的近似，AzrHaze.ush ③）" % (sum(split) / len(split), min(split), max(split)))
    print("   全部       平均 %+.2f（%+.2f～%+.2f）" % (sum(total) / len(total), min(total), max(total)))
    print("   全部＋光譜補正 平均 %+.2f（%+.2f～%+.2f）" % (sum(fixed) / len(fixed), min(fixed), max(fixed)))
    # 結論的檢查：光譜差異讓 UE 偏青綠（色相變小），補正後的殘差比補正前小
    check(sum(shifts["spectral"]) / 16 < -0.5, "光譜差異把 UE 推向青綠（平均色相差 < −0.5°）")
    check(abs(sum(fixed)) < abs(sum(total)), "光譜補正後色相差變小")

    # ---------------- 問題 (2)：高空看地平線，雲海在哪個俯角斷掉
    print("\n== 問題 (2)：鏡頭 30,000 ft 平視，平面世界的雲頂（高度 h）在追蹤距離 D 以內才畫得到 → 俯角小於 asin((鏡頭−雲頂)/D) 的視線看不到雲海")
    cam = 30000 * FT / 1000.0
    for label, top_ft in (("陰 主雲頂 12,000 ft", 12000), ("陰 高積雲頂 ≈20,190 ft", 12000 + 1500 / FT + 3280), ("多雲 主雲頂 13,000 ft", 13000),
                          ("晴 主雲頂 16,000 ft", 16000)):
        dz = cam - top_ft * FT / 1000.0
        row = "   %-20s 高差 %.2f km：" % (label, dz)
        for D in (150.0, 300.0, 500.0):
            row += " D %3d km → 斷在水平線下 %.2f°；" % (D, math.degrees(math.asin(min(dz / D, 1.0))))
        print(row)
    # 1,080 像素高、垂直視角 60°（約 18 像素／度）時的帶子高度
    dz = cam - 12000 * FT / 1000.0
    for D in (150.0, 300.0):
        print("   陰 主雲頂、D %d km：帶子約 %.0f 像素高（1,080p、垂直視角 60°）" % (D, math.degrees(math.asin(dz / D)) * 1080 / 60))
    # 球殼餘裕：平面上距離 D、高度 h 的點在 UE 球殼裡是 h＋D²/2R
    for D in (150.0, 300.0):
        print("   D %d km 的球殼餘裕 D²/2R＝%.2f km" % (D, D * D / (2 * R_BOT)))
    check(abs(150.0 ** 2 / (2 * R_BOT) - 1.7689) < 1e-3, "150 km 的球殼餘裕 1.77 km（和 CloudLayerExtent 相同）")

    # ---------------- 第七輪：1,000 ft 黑海比網頁暗（ROG 第六輪：UE (0,3,13)、網頁 (0,13,39)，晴、往下 35°）
    print("\n== 第七輪：1,000 ft 黑海的亮度（晴、往下 35°、4 個方位平均；單次散射模型，絕對亮度比實際暗，只看比例）")
    w = weathers["晴"]
    allfix = {k for k, _ in CANDIDATES}

    def lum_at(ft, ue, diffs=frozenset(), fix=False, hzk=1.0, distk=1.0):
        return sum(dot3(pixel(ft, hd, sdir, w, ue, set(diffs), fix=fix, hzk=hzk, distk=distk, lin=True), LUM) for hd in (0, 90, 180, 270)) / 4.0

    web1 = lum_at(1000, False)
    ue1 = lum_at(1000, True, allfix, fix=True)
    ue1_nostart = lum_at(1000, True, allfix - {"start"}, fix=True)
    print("   線性亮度（×曝光 10 之前）：網頁 %.3g｜UE（四項候選＋光譜補正）%.3g（網頁的 %.2f 倍）｜UE 不算 0.1 km 起點 %.3g（%.2f 倍）" % (
        web1, ue1, ue1 / web1, ue1_nostart, ue1_nostart / web1))
    print("   顯示值：網頁 %s｜UE %s（ROG 實拍：網頁 (0,13,39)、UE (0,3,13)）" % (
        to255(pixel(1000, 0, sdir, w, False, set())), to255(pixel(1000, 0, sdir, w, True, allfix, fix=True))))
    start_k = abs(ue1 - ue1_nostart) / max(ue1, 1e-12)
    print("   ① UE 大氣透視 0.1 km 起點：只改 %.1f%%（1,000 ft 斜距 531 m，起點只吃掉前 19%% 的路徑，但近處的散射本來就少）→ 不是主因" % (start_k * 100))
    # ② 網頁 cameraNear 假說（換高度後主鏡頭 near 沒更新、距離 ×10）：網頁會更亮很多 → 用實拍的網頁值反推不成立
    web_near = lum_at(1000, False, distk=10.0)
    print("   ② 網頁距離算錯 ×10（第五輪預覽器的海面距離問題）：網頁會變成 %.3g（%.1f 倍）、顯示 %s，比實拍 (0,13,39) 亮太多 → 實拍那張不是這個問題" % (
        web_near, web_near / web1, to255(pixel(1000, 0, sdir, w, False, set(), distk=10.0))))
    # ③ 薄霧的天空色（地平線上 2°）亮度：1,000 ft 的黑海幾乎全是薄霧往天空抬的那一份（F × 0.45 × 天空亮度）
    hz_rows = []
    for k in (1.0, 1.25, 1.5, 2.0, 3.0):
        hz_rows.append((k, lum_at(1000, True, allfix, fix=True, hzk=k)))
    print("   ③ UE 的天空色節點（地平線上 2°）亮度 × k 時 UE 的線性亮度：" + "、".join("k %.3g → %.3g（網頁的 %.2f 倍）" % (k, v, v / web1) for k, v in hz_rows))
    share = (hz_rows[1][1] - hz_rows[0][1]) / 0.25 / max(hz_rows[0][1], 1e-12)
    print("     亮度對 k 的比例 ≈ %.2f（1＝整個像素都來自薄霧的天空色）。實拍 UE 比網頁暗很多（藍 13 vs 39）：模型裡兩條管線在天空相同時只差 1%%，所以最可能是 UE 的地平線上 2° 天空本身比網頁暗，"
          "第六輪 SkyHazeDebug 1 已確認節點值＝UE 自己的天空，所以要比的是「UE 天空 vs 網頁天空在地平線上 2°」——雲端沒有網頁的實拍值，未實測" % share)
    check(start_k < 0.1, "1,000 ft：0.1 km 起點的影響 < 10%（不是 3 倍的主因）")
    check(web_near > 2.0 * web1, "網頁距離 ×10 會變亮很多（實拍網頁沒有這麼亮 → 排除）")
    check(share > 0.5, "1,000 ft 黑海亮度主要來自薄霧的天空色（比例 > 0.5）")

    print("\n== %s：%d 項失敗" % ("全部通過" if fails == 0 else "有失敗", fails))
    return 0 if fails == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
