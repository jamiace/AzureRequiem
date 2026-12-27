# -*- coding: utf-8 -*-
"""離線算「同一片雲，只改太陽時刻」。大氣用 sky_lab/ue_sky.py（照 UE SkyAtmosphere），雲光用 render.cpp（照 UE 體積雲＋AzrSunLight.ush）。
整組只有一份設定（SET），每個時刻都一樣；時刻只決定太陽、月亮的位置。曝光是同一條曲線，只看照度。
海是很簡單的示意（反射天空＋太陽倒影），不拿來評。"""
import re, copy, atexit, os, subprocess, sys, tempfile, threading
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE + "/../sky_lab"); import ue_sky as U
TMP = os.environ.get("AZR_SL_TMP", "/tmp/sl")
SET = dict(C=0, O=.016, E=.07, g1=.852, g2=-.46, blend=.096, scale=2.487, esc=.716, step=12., ext=.05, erode=.55,      # 雲（C＝0：照太陽仰角查 SUNC）
           sun=120000., moon=.20, ev=-.17, e0=60000., star=.003, mp=1.)      # 光源照度（lux）、曝光曲線見 exposure()
ATMO = dict(MieScatteringScale=.003, MieScattering=[.80, 1., 1.30], MieAbsorptionScale=.0003, MieAbsorption=[.80, 1., 1.30], RayleighScatteringScale=1., RayleighScattering=[.0068, .0135, .0300], OtherAbsorptionScale=1., OtherAbsorption=[.0024, .0020, .0002])      # 空氣：全時刻同一組。引擎預設是 680／550／440 nm，日落後會發桃紅；這組換成接近螢幕三原色的波長（紅約 620 nm 的臭氧吸收比綠強）
HAZE = dict(MieScatteringScale=.0066, MieScattering=[.80, 1., 1.25], MieAbsorptionScale=.00066, RayleighScattering=[.0068, .0165, .0340], MieAbsorption=[.80, 1., 1.25], MieAnisotropy=.86, MieExponentialDistribution=1., OtherAbsorption=[.0024, .0019, .0002])      # 傍晚的薄霧氣【提案】。空氣乾淨到幾乎沒有霧氣時，貼海只會是檸檬黃；有了它，光貼著海走得越遠越暗、越橘紅（導演照片 24、64、74）。往前散射 .86：太陽旁邊那圈金光是霧氣散出來的；.7 時太散，貼海變成整條一樣紅的帶子、太陽像硬邊白圓片


def haze(el): x = np.clip((6 - el) / 5, 0, 1); y = np.clip((el + 12) / 6, 0, 1); return float(x * x * (3 - 2 * x) * y * y * (3 - 2 * y))      # 只看太陽仰角：6 度開始有、1 度最濃；入夜（−6～−12 度）散掉。同 TrueSunHaze


DAYHAZE = dict(MieScatteringScale=.010, MieScattering=[1., 1., 1.02], MieAbsorptionScale=.0010, MieAbsorption=[1., 1., 1.02], MieExponentialDistribution=5.)      # 白天的白霧【提案】：原本只有貼海 1.2 km 厚，飛機在 4～9 km 高看不到，天是硬邊的深藍；改成 5 km 厚，遠處的雲和天才接得起來（兩支客機影片）
def low(el): return float(ss((29 - el) / 7) * ss((el - 6) / 6))      # 太陽在 6～29 度之間（下午約 15:52 以後）：1＝最多。同 TrueSunLowDay
def dayhaze(el): return float(ss((el - 4) / 8)) * (1 - .7 * low(el))      # 太陽 4～12 度漸漸變成白天的霧。太陽低時收到三成：朝太陽看，這層霧會把半個天空照成白的（12-26 16:18 實拍；導演照片 95 只有太陽旁一小圈白）【提案】。同 TrueSunDayHaze
TWIOZONE = [.0030, .00175, .0002]
def twi(el): return float(ss((.5 - el) / 3.5) * ss((el + 24) / 7))      # 日落後到入夜：臭氧少擋一點綠、多擋一點紅，天空、雲、海才是藍的，不是藍紫（導演照片 74）【提案】。同 TrueSunTwilight
OZEL = (-3., -1., 1.5, 4., 6., 8., 14.); OZ = (0., .3, .5, .7, .7, .5, 0.); OZONE = [.00065, .001881, .000085]      # 傍晚的臭氧換幾成引擎預設：原本那組紅吸得比綠多，太陽 4 度時半個天空偏橄欖綠（12-27 ROG 實拍）。照影片「雲形成波浪」2、22、26、29、32、35 秒的天空紅綠差逐格配的
SETW = ([-4., -1., 1., 4., 9.], [0., .5, 1., 1., 0.]); SETEL = (1.2, 2.7)      # 日落的天空：太陽仰角 → 用幾成；兩張認可圖拍的時候太陽的仰角
# 日落的天空，前一組＝17:58、後一組＝17:50，中間照太陽高度漸變（setx）。兩張認可圖（基準_日落08、09）的天空本來就不同：r18 拍 08 時霧加到 .055、飽和 1.6，拍 09 時沒有。用同一組霧配兩張，17:50 的雲會變黃綠
#   17:58 是認可圖沒有雲的一千多個點一起自動配的，照到雲的陽光的顏色不變（README「太陽旁過亮」）。17:50 的霧 .0264：太濃太陽會被吃掉、雲的金邊變灰；偏黃的霧（藍少散一半）海平線遠處才會是紫粉【提案】
SETAIR = (dict(MieScatteringScale=.142, MieScattering=[.98, 1.027, .598], MieAbsorptionScale=.0002, MieAbsorption=[.98, 1.027, .598], MieAnisotropy=.712, MieExponentialDistribution=.845, RayleighScattering=[.0051, .0149, .0291]),
          dict(MieScatteringScale=.0264, MieScattering=[.98, 1., .50], MieAbsorptionScale=.0035, MieAbsorption=[.98, 1., .50], MieAnisotropy=.72, MieExponentialDistribution=1.2, RayleighScattering=[.0055, .0160, .0313]))
SETOZ = ([.0031, .0021, .0023], [.0018, .0006, .0002])      # 臭氧。17:50 用臭氧調紫，照到雲的陽光會被吃掉四成多，雲上的金就沒了，所以只留一點【提案】
SETFAC = ([.80, 1.13, 2.05], [.80, .60, 1.19])      # 天空散射光乘幾倍（引擎大氣的 SkyAndAerialPerspectiveLuminanceFactor，r18 也用這個欄位）：只換天空和空氣的顏色，太陽直射不變，雲暗面自己跟著天空變【提案】
SETWT, SETSAT, SETEV = (7400., 7000.), (1.40, 1.35), (.44, -.30)      # 相機白平衡、飽和度（r18 是 6000／6500 K、1.6／1.5）、多開幾級【提案】
def setw(el): return float(np.interp(el, *SETW))      # 同 TrueSunSet
def setx(el): return float(np.clip((el - SETEL[0]) / (SETEL[1] - SETEL[0]), 0, 1))      # 0＝17:58 的藍綠，1＝17:50 的藍紫
def oz(el): return float(np.interp(el, OZEL, OZ))      # 同 TrueSunOzoneMix


SETFACTHICK, SETTHICK, OPEN = ([.95, .98, 2.12], [1.58, 1.08, 1.97]), (-.85, .25), 1.      # 雲海厚的時候改用的倍率（同 kTrueSunSetSkyThick）；17:50 多開幾級、飽和度加多少（同 kTrueSunSetThickEv、kTrueSunSetThickSat）；OPEN＝這片雲多疏，frame 會填【提案】
def thick(op): return 1 - float(ss((op - .6) / .3))      # 同 TrueSunThick
def setfac(e, op):      # 同 TrueSunSetSky
    k = thick(op); a, b = (np.asarray(SETFACTHICK[i]) * k + np.asarray(SETFAC[i]) * (1 - k) for i in (0, 1)); return 1 + (a * (1 - setx(e)) + b * setx(e) - 1) * setw(e)
def atmo(w, d=0., t=0., o=0., e=90.):
    A = {"MieAnisotropy": .8, "MieExponentialDistribution": 1.2, **ATMO}; mix = lambda A, B, w: {**A, **{k: (np.asarray(A[k]) * (1 - w) + np.asarray(v) * w).tolist() for k, v in B.items()}}
    A = mix(mix(mix(mix(A, DAYHAZE, d), HAZE, w), dict(OtherAbsorption=TWIOZONE), t), dict(OtherAbsorption=OZONE), o)
    return mix(A, dict(OtherAbsorption=(np.asarray(SETOZ[0]) * (1 - setx(e)) + np.asarray(SETOZ[1]) * setx(e)).tolist(), **{k: (np.asarray(v) * (1 - setx(e)) + np.asarray(SETAIR[1][k]) * setx(e)).tolist() for k, v in SETAIR[0].items()}), setw(e)) | {"SkyAndAerialPerspectiveLuminanceFactor": setfac(e, OPEN).tolist()}


MOON = [.64, .81, 1.12]      # 月光的顏色，同 kTrueSunMoonColor
GRADE = dict(ColorContrast=1.35, ColorContrastShadows=.76, ColorSaturation=1.12)      # 最後調色：全時刻同一組
HQ = 32      # 多次散射表邊長（引擎預設 32，HighQuality 1、SampleCount 30）


def dusk(el, E):      # 太陽低於 −5 度：引擎的天空會掉得比真的快（它的多次散射只看附近的空氣，頭頂在 −9～−10 度整片變黑），所以燈的角度停在 −5 度、亮度照實測天頂亮度往下降（hnsky.org/sqm_twilight.htm：每低一度暗 1.057 星等＝2.65 倍）。雲在這個角度已照不到直射，只影響天空光
    return max(el, -5.), E * 10 ** (.4 * 1.057 * min(max(el, -18.) + 5., 0.))


SUNEL = [3., 7., 13., 22., 40., 65.]; SUNK = (SUNEL, [2.9, 3.4, 2.6, 2.75, 2.85, 2.5]); SUNC = [.11, .13, .14, .22, .25, .28]      # 只看太陽仰角：灰階倍率、多重散射那一階多強（光在雲裡來回彈；太陽低時要橫穿很長的雲，光從上下漏掉，所以比較少）。對光子追蹤配的，33 個畫面【提案】；和 AzrTrueSun.cpp 同步


def sunk(el, P): return float(np.interp(el, *SUNK)) if P.get("sunk", 1) else 1.


SHN = 48      # 變形動態（cloud_evo/film.py）會改小


def shadow(el, top):      # 往太陽追多遠（km）、取幾點：剛好走出雲層頂（top km）。太陽低時要穿過一長串雲，追太短會漏光、點太少會漏掉中間的雲
    D = min(1.05 * top / max(np.sin(np.radians(el)), .02), 47.); return D, SHN


EVX = ([-30., -18.5, -15., -13.4, -10., -4.2, -1.2, 0., 1.2, 2.7, 4.4, 10.], [-2.2, -1.7, -1.5, -1.2, 3.2, 9.5, 12.4, 13.75, 13.9, 13.95, 14.4, 18.1])      # 照度比日落時（2,154 lux）亮幾級 → EV。只看照度、連續：白天每暗一級鏡頭補半級，太陽旁邊才留得住顏色；日落後只補八成五，天和海一路慢慢暗下來（12-26：原本補過頭，太陽下山後雲縫的天變死白、海反而變亮）；入夜補六成，夜才暗得下來
DUSKEV = ([-17., -15., -13.8, -12.8, -11.5, -10.5, -9., -7.3, -5.1, -3.9, -2.6, -.3, 1.], [0., .10, .45, .95, 1.75, 2.50, 2.32, 1.90, 1.58, 1.02, .45, .30, 0.])      # 太陽仰角 → 少開幾級。EVX 只看照度，日落後補過頭：天空從 115 亮到 189，再 16 秒掉到 73；扣掉這些就一路平順變暗。同 TrueSunDuskEv【提案】
THICKEV = ([-4, -2.7, -1.22, .11, 1.17, 1.66, 2.17, 2.68, 3.45, 4.5, 5.82, 7.15], [0, -.15, -.35, -.25, -.35, -.27, -.10, .32, .40, .27, .10, 0])      # 厚雲的傍晚多開幾級，同 AzrTrueSun.cpp 的 TrueSunThickEv【提案】
def exposure(E, P, el=-90., open=1.): return -(np.interp(el, *THICKEV) + SETTHICK[0] * setw(el) * setx(el)) * thick(open) + np.interp(el, *DUSKEV) + P["ev"] + np.interp(np.log2(E / P["e0"]) + 4.8, *EVX) - .42 * float(ss((el - 8) / 6)) + .25 * low(el) - camera(el)["EV"] - setw(el) * (SETEV[0] + (SETEV[1] - SETEV[0]) * setx(el))      # 後一項：白天多開 .42 級，反差放鬆後補回來，背光面才到影片的灰藍，太陽低時收 .25 級，同 ComputeTrueSun【提案】


LUM = np.array([.2126, .7152, .0722])


def night(P): return P["star"] * np.array([5.67, 7.07, 9.77])      # 夜空底光（星光、氣輝、暮光的多次散射尾巴）：全時刻同一個常數。照網頁版 20:12 朝北那塊天空的螢幕顏色（36、53、85）配的。AzrTrueSun.cpp 的 night、AzrNight.ush 的 AzrNight_Floor 要一起改


def meter(airs, P):      # 測光：整個天空的平均亮度（mp＝平均的次方）＋直射
    return float(np.pi * np.mean(((sum(A.grid() for A in airs) + night(P)) @ LUM) ** P["mp"]) ** (1 / P["mp"]) + sum(A.direct() for A in airs) @ LUM)


def exe(vol=False):      # vol＝固定立體雲（雲是一個資料夾：tools/ue/cloud_vol/build.sh 再跑 bake_g）
    S = HERE + "/../../../ue/Shaders"; e = TMP + ("/render_vol" if vol else "/render"); src = [HERE + "/render.cpp", S + "/AzrSunLight.ush"] + [HERE + "/../cloud_vol/tex.h", S + "/AzrCloudVol.ush", S + "/AzrCloudVolSun.ush", S + "/AzrCloudVolHigh.ush", S + "/AzrCloudDisturb.ush", S + "/AzrSunScatter.ush", S + "/../Source/AzrWeather/Public/Core/AzrCloudDisturb.h"] * vol
    if not os.path.exists(e) or os.path.getmtime(e) < max(map(os.path.getmtime, src)): subprocess.check_call((["clang++", "-w", "-DAZR_VOL", "-pthread"] if vol else ["g++", "-fopenmp"]) + ["-std=c++17", "-O3", "-march=native", "-ffast-math", "-I" + S, "-I" + S + "/../Source", src[0], "-o", e])
    return e


_run, _lock = {}, threading.Lock()


def run(vol, line):      # 雲只讀一次：算圖程式開著，一行一格
    with _lock:
        if vol not in _run: _run[vol] = subprocess.Popen([exe(os.path.isdir(vol.split("|")[0])), *vol.split("|")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True); atexit.register(_run[vol].stdin.close)
        p = _run[vol]; p.stdin.write(line); p.stdin.flush()
        if p.stdout.readline() != "ok\n": raise RuntimeError("算圖程式中斷")


VOLTOP = float(re.search(r"kVolTopKm = ([\d.]+)", open(os.path.join(HERE, "../../../ue/Source/AzrWeather/Public/Core/AzrTrueSun.h")).read()).group(1))      # 立體雲的頂（km），直接讀遊戲那一份
SUNPOS = "tsun"      # 真的太陽光的仰角（太陽剛過海平線時折射不會突然消失，見 AzrSunMoon.h）；"sun"＝NOAA 原值，比對用
def when(hour, date=(2026, 3, 20)):
    o = "/tmp/kit_render_tsun"
    if not os.path.exists(o): S = HERE + "/../../../ue/Source/AzrWeather"; subprocess.check_call(["g++", "-std=c++20", "-O1", "-I" + S + "/Public", HERE + "/../sky_lab/kit_render_sun.cpp", S + "/Private/Core/AzrWebSky.cpp", S + "/Private/Core/AzrSunMoon.cpp", "-o", o])
    return [float(x) for x in subprocess.check_output([o, SUNPOS, str(hour), *map(str, date)], text=True).split()]      # 太陽方位、仰角、月亮方位、仰角


def vec(az, el): a, e = np.radians(az), np.radians(el); return np.array([np.cos(e) * np.sin(a), np.cos(e) * np.cos(a), np.sin(e)])


def keep(cut, I, air):      # 扣掉陽光後剩的是彈來彈去的光，紅、綠至少有藍的 m 倍（m＝背太陽的天；太陽 5 度以下取 8 度高的：雲底下只有四周低處的天照得進來，不是頭頂的）；只管扣掉三到七成以上的地方。同 AzrCloudPass.usf 的 AzrP_Keep（12-27，17:58 厚雲前一團橘紅）
    k = 1 - float(ss((air.el - 5) / 3)); m = air.sky(np.array([air.az + 180.]), np.array([20. - 12. * k]), .05).ravel()[:3]; m = m / m[2]
    w = ss((cut[..., :1] / np.maximum(I[..., :1], 1e-9) - .3) / .4); r = np.maximum(I - cut, np.minimum(I, m * np.maximum(I[..., 2:] - cut[..., 2:], .2 * I[..., 2:])) * w)
    top = np.maximum(r[..., 0], m[1] * r[..., 2]); r[..., 1] += np.minimum(top - r[..., 1], 0) * w[..., 0] * k; return I - r      # 剩下的綠不可以比紅、比該有的都多：扣光時紅扣得多、綠扣得少，海平線上會剩一條綠線（12-27，1,500 ft）


def msrows(el): x = min(max((14 - el) / 6, 0), 1); return 32 + 16 * round(14 * x * x * (3 - 2 * x))      # 多重散射表高度分幾格：太陽 14 度以上照引擎 32 格，8 度以下 256。同 AzrWeatherDirector.cpp
class Air:
    """一盞光（太陽或月亮）照出來的天空"""
    _c = {}

    def __init__(s, az, el, E, col=(1., 1., 1.), hz=None, dh=None, tw=None, o3=None, se=None):
        s.az, s.el, s.E = az, el, E; q = el if se is None else se; s.mk = setfac(q, 1.) / setfac(q, OPEN); s.k = U.Sky({"SunElevationDeg": el, "DirectionalLight": {"Intensity": E, "LightColor": list(col)}, "SkyAtmosphere": atmo(haze(el) if hz is None else hz, dayhaze(el) if dh is None else dh, twi(el) if tw is None else tw, oz(el) if o3 is None else o3, el if se is None else se), "PostProcess": GRADE}, ue=not HQ, ue_hq=HQ and (HQ, msrows(el if se is None else se)))

    def sky(s, az, el, h): return s.k.sky(az - s.az, el, h, 32)
    def view(s, az, el, h, sunel):      # 平的世界看到的天空：el＝畫面上的仰角。太陽放低後重算，同 AzrSkyView.usf。sunel＝太陽（不是月亮）的仰角
        k = U.flatk(sunel)
        if k <= 0: return s.k.sky(az - s.az, el, h, 32)
        K = copy.copy(s.k); e = np.radians(float(U.flatel(s.el, h, k, True))); K.sun = np.array([np.cos(e), 0., np.sin(e)]); return K.sky(az - s.az, U.flatel(el, h, k), max(U.flatalt(h, k), .002), 32)
    def aerial(s, az, el, d, h): i, t = s.k.aerial(az - s.az, el, d, h, 16); return i, np.repeat(t.mean(-1, keepdims=True), 3, -1)      # 引擎的空氣透視只存一個「透過幾成」（三色平均，SkyAtmosphere.usf 的 RenderCameraAerialPerspectiveVolumeCS）。以前這裡分三色算，17:58 的濃霧擋紅綠多、擋藍少，離線就比遊戲紫，遊戲拍出來偏青綠（12-27）
    def grid(s): a, e = np.meshgrid(np.arange(12) * 30. + 15, np.degrees(np.arcsin((np.arange(16) + .5) / 16))); return s.k.sky(a, e, .1, 24) * s.mk
    def direct(s): return s.k.E * s.k.sun_trans(.1) * max(np.sin(np.radians(s.el)), 0)
    def ground(s): return s.k.E * s.k.sun_trans(0.0) * max(np.sin(np.radians(s.el)), 0) + s.k.irradiance(0.0)
SUNANG = 1.6071      # 太陽看起來多大（度）：網頁版放大三倍（VolumetricSky.ts 40.7 版），認可的日落也是；真實是 .54。同 AzrWeatherDirector.cpp 的 SetLightSourceAngle


def sundisc(el): return DISC + (DISCHI - DISC) * float(ss((el - 2) / 4) * ss((29 - el) / 7))      # 傍晚太陽 2～29 度之間留多一點：.05 時像一顆小月亮，光散不出來（12-26 實拍）【提案】。同 TrueSunDisc
BLOOM = (.10, (.30, .12, .10, .10, .25, .10)); DISC = .10; DISCHI = .25      # 泛光強度、六層各佔多少；太陽盤壓低後剩幾成【提案】


def bloom(F, amt, tint):      # 引擎的泛光：六層大小不同的模糊疊加（同 sky_lab/kit_render.py 的 _bloom）；大片雲會因此整片變亮 1＋amt×Σtint 倍
    from scipy.ndimage import gaussian_filter
    w = F.shape[1]; return F + amt * sum(t * gaussian_filter(F, (z / 600 * w, z / 600 * w, 0), mode="nearest") for t, z in zip(tint, (.3, 1, 2, 10, 30, 64)))


def veil(km):      # 遠霧，同 AzrFlatSky_Veil
    return 1 - np.exp(-(km / 300.) ** 2)


def disc(A, h):      # 太陽盤露出地平線幾成 × 透射：太陽是一個 0.54 度寬的圓，慢慢沉下去，不是一瞬間不見
    t = np.zeros(3); m = -np.sqrt(max(0., 1 - (U.RB / (U.RB + h)) ** 2)); s = np.sin(np.radians(A.el)); U._T(A.k.T, U.RB + h, max(s, m + 1e-4), U.RB + A.k.A[16], t); return t * np.clip((s - m) / .0094 + .5, 0, 1)


DECK = ([-5., -3.5, -2.8, -2., -1., -.4, .3, 1.2, 3., 6., 12.], np.array([[5.81, 4.95, 3.14], [12.66, 6.42, -11.49], [145.33, 20.28, -35.24], [324.96, 89.52, -70.24], [543.77, 240.52, -52.28], [737.53, 383.07, 0.2], [1037.31, 616.65, 106.4], [1455.49, 1007.54, 322.13], [2626.37, 2291.61, 1383.42], [5778.23, 5525.17, 4406.11], [0, 0, 0]]) * 1e-6)      # 低雲頭上那幾層雲被太陽照亮後灑下來的光（每 1 lux 太陽，朝上那個方向多幾 cd/m²；藍被擋掉一點所以是負的）：用算圖程式在 2,900 m 往上看、有雲減沒雲、三個位置平均。沒算它時，日落頭頂整片燒紅，底下的雲卻一點紅光都沒收到。
#   太陽 6 度以上收到 0：高太陽時其實也有這份光（正午約是藍天的四倍），但正午亮暗已經照沒有它的樣子調過，要加得整套重調【提案】


# 6 度以上：低雲頭上那幾層雲（中層雲、卷雲）被太陽照亮後灑下來的光，照遊戲自己的上層雲量的（lid_table.py：試作6、鏡頭在低雲頂 5.4 km、八個地點平均、有上層雲減沒有）。
#   每列：朝上；離太陽方位 0／45／90／135／180 度，RGB，每 1 lux 太陽多幾微 cd/m²。只加在低雲（AzrLid），不進六個方向的表，所以天空、海、上層雲、測光都不變。同 AzrTrueSun.cpp 的 kLid
LIDEL = (6, 8, 12, 18, 24, 30, 40, 52, 65)
LID = np.array([
    [6170, 5340, 4780, 14710, 11650, 8630, 8400, 6330, 4190, 2690, 1890, 750, 2400, 1530, 170, 2530, 1530, 20],
    [7740, 7090, 6480, 15320, 12820, 9880, 8730, 7060, 4900, 3360, 2570, 1270, 3280, 2340, 770, 3500, 2430, 670],
    [9780, 9770, 9520, 19520, 17830, 14960, 10830, 9680, 7550, 3960, 3410, 2150, 3910, 3210, 1660, 4200, 3380, 1630],
    [14330, 14620, 14660, 25450, 24180, 21440, 14310, 13340, 11200, 5440, 4960, 3660, 5270, 4660, 3130, 5570, 4860, 3160],
    [19290, 19580, 19710, 28520, 27220, 24520, 16420, 15440, 13300, 6850, 6320, 4960, 6590, 5960, 4420, 6880, 6180, 4510],
    [23720, 23800, 23700, 27960, 26740, 24190, 16530, 15540, 13460, 7710, 7070, 5630, 7480, 6760, 5170, 7780, 7010, 5340],
    [30600, 30700, 30670, 25940, 24820, 22520, 15860, 14970, 13080, 8620, 8010, 6590, 8260, 7610, 6160, 8530, 7870, 6410],
    [36160, 36240, 36180, 18780, 17920, 16090, 12610, 11880, 10270, 8850, 8270, 6930, 8570, 8000, 6690, 8810, 8280, 7020],
    [40830, 40870, 40720, 11990, 11420, 10150, 9950, 9380, 8100, 8880, 8320, 7040, 8930, 8400, 7160, 9200, 8730, 7590]
])


def lid(el, saz):      # 六個方向，順序同 six()
    r = np.array([np.interp(el, LIDEL, LID[:, c]) for c in range(18)]).reshape(6, 3) * 1e-6 * float(ss((el - 6) / 6)); a = (np.array([294.9, 114.9, 204.9, 24.9]) - saz + 180) % 360 - 180
    return np.vstack([r[0], r[0] * 0, [[np.interp(abs(x), (0, 45, 90, 135, 180), r[1:, c]) for c in range(3)] for x in a]])


ISLE = np.array([.12, .12, .07])      # 島的反照率（草、樹、岩石各半）【提案】；海 .06


def isle(airs, P):      # 島上比海上多反射上來的光（cd/m²）：照度 ×（島 − 海的反照率）÷ π，雲蓋住的扣掉，再扣一點空氣。同 AzrTrueSun.cpp
    return P.get("lid", 1) * sum(np.pi * A.grid().mean((0, 1)) + A.direct() for A in airs) * (1 - .7 * .35) * (ISLE - .06) * .9 / np.pi


def deck(el): return np.array([np.interp(el, DECK[0], DECK[1][:, c]) for c in range(3)])


def six(airs, saz, h, cover, P, dirs=None):
    """六個方向的天空亮度：各用 cos² 加權平均（和 render.cpp 光子離開時的權重一致）。向下＝大氣＋海面反光（海 0.06，雲蓋住的部分照不到直射）"""
    a, e = dirs or np.meshgrid(np.arange(24) * 15. + 7.5, np.degrees(np.arcsin((np.arange(24) + .5) / 12 - 1))); L = sum(A.sky(a, e, h) for A in airs) + night(P) * (e > 0)[..., None]
    g = sum(A.ground() for A in airs) * (1 - .7 * cover) * .06 / np.pi; dn = e < 0
    T = airs[0].k.aerial(a - airs[0].az, e, np.where(dn, h / np.maximum(-np.sin(np.radians(e)), .02), .01), h, 12)[1]; sn = np.sin(np.radians(np.abs(e))); F = .02 + .98 * (1 - np.clip(sn + .10, 0, 1)) ** 5
    rf = sum(A.sky(a, np.clip(np.abs(e) + 5, 2, 85), .01) for A in airs) * (F * (1 - .5 * cover))[..., None]      # 海面像鏡子一樣反射的天空：越貼海平線反得越多。漏了它，日落時雲底看下去是全黑的
    L = L + np.where(dn[..., None], (g + rf) * T, 0)
    if dirs: return L, None
    d = np.stack([np.cos(np.radians(e)) * np.cos(np.radians(a - saz)), np.cos(np.radians(e)) * np.sin(np.radians(a - saz)), np.sin(np.radians(e))], -1); o = []
    for k, s in ((2, 1), (2, -1), (0, 1), (0, -1), (1, -1), (1, 1)): w = np.maximum(d[..., k] * s, 0) ** 2; o.append((L * w[..., None]).sum((0, 1)) / w.sum() + (k == 2 and s > 0) * sum(A.k.E * deck(A.el) for A in airs))      # 左＝方位 −90 度
    return np.array(o)


def bands(airs, h, cover, P, axes=(294.9, 114.9, 204.9, 24.9)):
    """天空切成高（35 度以上）一塊、中（10～35）和低（0～10）各四個方位（＋U、−U、−V、＋V，方位照 cos² 加權），給 AzrVolSun_Band"""
    o = []
    for lo, hi in ((35, 90), (10, 35), (0, 10)):
        s = np.sin(np.radians([lo, hi])); a, e = np.meshgrid(np.arange(24) * 15. + 7.5, np.degrees(np.arcsin(s[0] + (s[1] - s[0]) * (np.arange(8) + .5) / 8))); S = six(airs, 0., h, cover, P, (a, e))[0]
        for ax in ([None] if lo == 35 else axes): w = np.ones(a.shape) if ax is None else np.maximum(np.cos(np.radians(a - ax)), 0) ** 2; o.append((S * w[..., None]).sum((0, 1)) / w.sum())
    return np.array(o)


def bandk(el): return float(ss((10 - el) / 7))      # 太陽 10 度以下慢慢換過去、3 度以下全換。同 TrueSunBandK


def skymap(airs, h, cover, P, f):
    """整張天空圖給光子追蹤（設環境變數 AZR_SKYMAP=f）：方位 72 格、仰角 64 格，越靠地平線越密。六個方向的平均會把日落後地平線那條亮帶抹掉，拿它當標準答案看不出少了什麼"""
    r = (np.arange(64) - 31.5) / 32; a, e = np.meshgrid(np.arange(72) * 5. + 2.5, np.sign(r) * r * r * 90); six(airs, 0., h, cover, P, (a, e))[0].astype("f4").tofile(f)


# 預先算好的陽光（bake_sun.py）：照太陽方位找前後兩份來混，算法同 AzrTrueSun.cpp 的 TrueSunVolSlot。回傳給 render.cpp 的模式字串
_sv = {}
def sungain(el): return 1 - .38 * float(ss((el - 5) / 10))
def sunvol(vol, sdir):
    import glob
    if vol not in _sv:
        h = sorted(int(f[-7:-3]) for f in glob.glob(vol + "/Sun_[0-9]*.u8")); _sv[vol] = [(when(x / 100)[0], x) for x in h]
    t = _sv[vol]; az = np.degrees(np.arctan2(sdir[0], sdir[1])) % 360
    if not t: return None
    i = int(np.clip(np.searchsorted([a for a, _ in t], az) - 1, 0, max(len(t) - 2, 0))); j = min(i + 1, len(t) - 1); m = 0. if i == j else float(np.clip((az - t[i][0]) / (t[j][0] - t[i][0]), 0, 1))
    return "ue:%04d:%04d:%.3f" % (t[i][1], t[j][1], m)


def cloud(vol, cam, B, w, h, sdir, mdir, Es, Em, k6, T, P, mode="ue", spp=64, sky=1., band=None):
    J = np.zeros(152, "f4"); J[0:3] = cam; J[3:6] = sdir; J[6:8] = w, h; J[8:17] = np.concatenate(B); J[17] = P.get("far", 110.); J[18:28] = P["C"] or float(np.interp(np.degrees(np.arcsin(sdir[2] if Es > 0 else mdir[2])), SUNEL, SUNC)), P["O"], P["E"], P["g1"], P["g2"], P["blend"], P["scale"] * sunk(EL := np.degrees(np.arcsin(sdir[2] if Es > 0 else mdir[2])), P), *shadow(EL, VOLTOP if os.path.isdir(vol.split("|")[0]) else 5.), P["step"]; J[28:46] = k6.ravel(); J[46:49] = P["ext"], P["erode"], Es; J[49:52] = mdir; J[52] = Em; J[56:59] = MOON; J[53] = sky; J[54] = P["esc"]; J[59:61] = P.get("at", (0, 0)); J[61] = P.get("ptpix", 10.); J[62] = P.get("pit", 0); J[68] = P.get("sv", 1) * sungain(np.degrees(np.arcsin(sdir[2]))); J[69] = P.get("svdet", 1.); J[63] = P.get("blur", 0); J[65] = P.get("jit", 0); J[66] = P.get("engstep", 0); J[70] = P.get("plane", 0); J[71:99] = 0 if band is None else np.r_[band[0].ravel(), band[1]]; J[128:146] = P.get("lid", 1) * Es * lid(EL, np.degrees(np.arctan2(sdir[0], sdir[1]))).ravel() if Es > 0 else 0; J[146] = P.get("lid", 1); J[147:150] = P.get("isle", (0, 0, 0)); J[131:134] = P.get("isleL", 0); J[67] = P.get("nolow", 0); J[100:110] = (list(P.get("dis", ())) + [0] * 10)[:10]; J[110] = bool(P.get("live")); J[111] = P.get("mix", 0); J[112] = P.get("nofire", 0); J[113] = P.get("t", 0); J[115:121] = P.get("ring", (0,) * 6); J[64] = P.get("hi", 1) if os.path.exists(os.path.join(vol, "Hi.u8")) else 0      # 上層雲（有 Hi.u8 才畫；hi=0 關掉）
    if mode == "ue" and P.get("live"): mode = "ue:%s:%s:0" % ((P["live"],) * 2)
    elif mode == "ue" and P.get("sv", 1) and Es > 0 and os.path.isdir(vol): mode = sunvol(vol, sdir) or mode
    n = tempfile.mktemp(dir=TMP); np.concatenate([J, T.astype("f4").ravel()]).astype("f4").tofile(n + ".j"); run(vol, "%s.j %s.o %s %d\n" % (n, n, mode, spp)); a = np.fromfile(n + ".o", "f4").reshape(h, w, 8); os.remove(n + ".j"); os.remove(n + ".o"); return a


ss = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))


LIMB = .7      # km，同 AzrVolSun_Limb
def trans(sk):      # [高度 64][當地仰角 128]：render.cpp light() 的格子；被地球擋住＝0，盤心高出地平線（遠方雲層下緣 LIMB）0.54 度以內漸漸收掉（同 AzrVolSun_Limb）
    RT = U.RB + sk.A[16]; o = np.zeros((64, 128, 3)); t = np.zeros(3)
    for i in range(64):
        h = 16. * (i / 63) ** 2; r = U.RB + h; mh = -np.sqrt(max(0, 1 - (U.RB / r) ** 2))
        for j in range(128): m = (j / 127 - .5) * 2; m = np.sign(m) * m * m; U._T(sk.T, r, max(m, mh + 1e-4), RT, t); o[i, j] = t * ss((m + np.sqrt(max(h - LIMB, 0) / 3180.)) / .0094)
    return o


def moonlux(mel, P): return P["moon"] * float(ss((np.sin(np.radians(mel)) - .01) / .2))      # 月亮 0.6～12 度漸亮，照網頁版 VolumetricSky.ts 的 up（以前 6～18 度，19:24 月亮 7 度時幾乎沒有月光）


DAYCON, DAYSAT = 1.23, 1.10      # 白天的中間調反差、飽和，同 TrueSunShadowSoft
def grade(el):      # 對兩支客機影片的顏色配的（15:48，雲的暗、中、亮三群和 6.5、12 度的天空）：肩部 .26 → .35，受光的雲才留得住鼓凹，不會一整片白；趾部、暗部反差放鬆，上方的天空才不會壓成墨藍【提案】
    w = haze(el); y = float(ss((el - 8) / 6)); con = 1.35 + (DAYCON - 1.35) * float(ss((el - 2) / 7)); m = lambda a, b: a + (b - a) * w; t = 1 - (1 - w) * (1 - float(ss((el - 1) / 5)))      # t＝入夜 0，太陽 −6 度以上 1
    return dict(ColorContrast=con, ColorSaturation=(1.12 + (DAYSAT - 1.12) * y) * (1 - setw(el)) + (SETSAT[0] + (SETSAT[1] + SETTHICK[1] * thick(OPEN) - SETSAT[0]) * setx(el)) * setw(el), ColorContrastShadows=(m(.76, .90) * 1.35 / con) * (1 - y) + 1.10 * y, ColorGainShadows=[m(1., 1.9) + v * y for v in (.50, .32, .24)], ColorCorrectionShadowsMax=m(.09, .14) + .13 * y, FilmToe=.55 - .22 * t - .08 * y, FilmShoulder=.26 + .10 * t)      # 日落前後放鬆暗部，同 TrueSunShadowSoft：引擎的底片曲線把曝光後 .045 的雲再壓成 .014（暗三倍），雲明明有天光也變成黑紙；放鬆後約 .050，和照片的暗雲同級。.18 以上的天空幾乎不變【提案】


CAMEL = [-18., -8., -5., -3., -1., 1.5, 4., 8., 14., 22.]      # 傍晚的相機（太陽仰角）：對導演影片「雲形成波浪」的 45、41、38、35、32、29、22、2 秒逐格配的（README「照影片配傍晚」）。22 度以上不動，15:48 圈過的畫面不變。同 TrueSunCamera
CAM = dict(HI=[1., .8, .5, .65, 1., 1., 1., 1., .7, 1.], LO=[1., .8, .7, .7, .78, .85, 1., 1., 1., 1.], DET=[1., 1.6, 2., 1.6, 1., 1., 1., 1., 1.4, 1.], WT=[0., 0., 500., 1000., 1100., 1100., 1500., 1600., 1200., 0.], EV=[0., .1, .45, .45, .7, .7, .2, 0., 0., 0.])      # 依序：高光反差剩幾成、暗部反差剩幾成、小地方的明暗放大幾倍、白平衡往暖加幾度、多開幾級
def camera(el): return {k: float(np.interp(el, CAMEL, v)) for k, v in CAM.items()}


def locexp(F, hi, lo, det, blend=.3, kern=.5):      # Unreal 內建的局部曝光（PostProcessLocalExposure 的雙邊格）：亮的大區塊壓、暗的大區塊提，小地方的明暗另外放大。格子大小是近似的，邊緣的暈以 Unreal 實拍為準
    if hi == lo == det == 1: return F
    from scipy.ndimage import gaussian_filter as G
    l = np.log2(np.maximum(F @ LUM, 1e-6)); h, w = l.shape; zb = np.arange(-14, 8.01, 1.); k = [np.clip(1 - abs(l - z), 0, 1) for z in zb]; n = np.array([G(q * l, w / 40) for q in k]); d = np.array([G(q, w / 40) for q in k])
    p = np.clip(l - zb[0], 0, len(zb) - 1.001); i = p.astype(int); f = p - i; y, x = np.mgrid[:h, :w]; s = lambda A: A[i, y, x] * (1 - f) + A[i + 1, y, x] * f
    b = s(n) / np.maximum(s(d), 1e-4) * (1 - blend) + G(l, w * kern / 6) * blend; c = b - np.log2(.18); return F * np.exp2(np.log2(.18) + c * np.where(c > 0, hi, lo) + (l - b) * det - l)[..., None]


def white(el, even=0.):
    old = _white(el) + (SETWT[0] + (SETWT[1] - SETWT[0]) * setx(el) - _white(el)) * setw(el)
    return old if el <= 4 else old + (min(old, 7000. - 500. * float(ss((el - 4) / 3))) - old) * even      # 相機白平衡，同 TrueSunWhiteTemp
def _white(el): x = np.clip((el - 16) / 17, 0, 1); y = np.clip((24 - el) / 10, 0, 1); z = np.clip((el - 1) / 5, 0, 1); return 6500. - 800. * x * x * (3 - 2 * x) + (400. + 600. * float(ss((13 - el) / 6))) * y * y * (3 - 2 * y) * z * z * (3 - 2 * z) - 600. * haze(el) + camera(el)["WT"]      # 相機白平衡，同 AzrTrueSun.cpp 的 TrueSunWhiteTemp


SEAFREE = (0., .01, .03, .07, .1, 1.);
UNDER = 1.      # 曬不到太陽的空氣扣幾成（1＝照量到的扣、0＝不扣）
SHADEEL = (-2.3, -1.7, -1.1, -.7, -.3, .2, .7, 1.2, 1.7, 2.2, 2.7, 3.5, 4.5, 7., 12., 25., 45.); SHADEANG = (1., 6., 14., 28., 60.); SHADEUP = (.3, 4., 12.)      # 空氣的光裡「太陽直接照到」佔幾成：太陽多高、視線多高、視線和太陽夾幾度（紅綠藍）。同一套大氣關掉多次散射算（direct_share），不是手填；改了大氣要重跑 make_table.py
#   三色一定要分開：太陽貼海時直射是橘紅的，留下來彈來彈去的光偏藍。三色等比例扣會剩死橘；照舊大氣的比例去扣新的濃霧，會剩一團紫光（12-27，雲端 Unreal 17:58）
SEEN = 1.      # 低太陽時，從雲洞看得到天的那條空氣少扣幾成（airshade 的 seen）
LITSOFT = .7      # 太陽低時，雲底空氣「照得到幾成」取幾次方（1−LITSOFT）：疏雲少扣、厚雲照扣。兩張認可的日落沒扣過這份，照量到的扣，海平線兩側太暗；所有時刻、所有雲同一個數，5～8 度漸漸變回照量到的【提案，不是量出來的】
LITZ = 700.; DUSKLIT = (.02, .02, .05, .1, .25, .5, .75, .95)      # 雲底下的空氣曬得到幾成太陽：離海 0、700…4,900 m 八個高度。DUSKLIT＝太陽 1.2 度以下漸漸改用的固定一組


_lit, _open = {}, {}
def openness(vol):      # 天光穿得過這片雲幾成（litmean 的第十個）。同 AzrCloudPass.cpp 的 AzrCloudOpen
    if not os.path.isdir(vol.split("|")[0]): return 1.
    if vol not in _open: n = tempfile.mktemp(dir=TMP); np.array(vec(0, 45), "f4").tofile(n + ".j"); run(vol, "%s.j %s.o l 1\n" % (n, n)); _open[vol] = float(np.fromfile(n + ".o", "f4")[9]); os.remove(n + ".j"); os.remove(n + ".o")
    return _open[vol]
def litmean(vol, el, sdir):
    """這片雲底下（八個高度）的空氣曬得到幾成太陽：整片雲均勻取 144 點往太陽走（render.cpp 的 litmean、AzrCloudPass.usf 的 LitCS）。第九個＝雲打散後漏到雲底下的光（對 air_photon.cpp 配的）"""
    k = (vol, round(el, 2)); w = ss((el - .2) / 1.)
    if w > 0 and k not in _lit: n = tempfile.mktemp(dir=TMP); np.array(sdir, "f4").tofile(n + ".j"); run(vol, "%s.j %s.o l 1\n" % (n, n)); _lit[k] = np.fromfile(n + ".o", "f4"); os.remove(n + ".j"); os.remove(n + ".o")
    op = float(_lit[k][9]) if k in _lit else None
    if op is None: n = tempfile.mktemp(dir=TMP); np.array(vec(0, 45), "f4").tofile(n + ".j"); run(vol, "%s.j %s.o l 1\n" % (n, n)); op = float(np.fromfile(n + ".o", "f4")[9]); os.remove(n + ".j"); os.remove(n + ".o")
    op0 = op      # 還沒調過的：這片雲多疏，決定 LITSOFT 用多少。厚雲（試作6 .53）不放軟：放軟時一成半的陽光變四成，太陽被雲擋住，下面的空氣和島還是一團橘（12-27，17:50、3,000 ft）
    op += (1 - op) * float(ss((el - 5) / 3))      # 第十個＝天空彈來彈去的光穿過這片雲剩幾成；太陽 8 度以上不扣
    if w == 0: return np.array(DUSKLIT + (0., op))
    m = np.r_[_lit[k][:8] ** (1 - LITSOFT * (1 - float(ss((el - 5) / 3))) * float(ss((op0 - .6) / .3))), _lit[k][8]]; return np.r_[np.array(DUSKLIT + (0.,)) * (1 - w) + m * w, op]


def undershade(el, camz, k):
    """曬不到太陽的空氣要不要扣（0～1）。白天（8 度以上）只在雲底附近以下才扣。同 AzrCloudPass.cpp 的 FillUnder"""
    d = float(ss((el - 5) / 3)); return k * ((1 - d) + d * (1 - float(ss((camz - 1100) / 350))))


def seafree(el): return float(np.interp(el, (.5, 2.7, 4., 7., 12., 20.), SEAFREE))      # 低太陽時海面還照得到幾成太陽（試作6 沿太陽方向量的平均；遊戲裡是 AzrSea_Lit 逐點算）；20 度以上照舊不算


_direct = {}
def direct_share(el):
    """太陽 el 度時，空氣的光裡直接照到的佔幾成：[視線多高][夾角][紅綠藍]，100 km 內，最多九成。make_table.py 把它寫成 AzrAirDirect.inc 給遊戲"""
    if el not in _direct:
        A = Air(0., el, 120000., hz=haze(el), dh=dayhaze(el), tw=twi(el), o3=oz(el), se=el); B = copy.copy(A); B.k = copy.copy(A.k); B.k.M = np.zeros_like(A.k.M); e = np.array(SHADEUP)[:, None] + np.zeros(len(SHADEANG)); s = np.radians(el)
        az = np.degrees(np.arccos(np.clip((np.cos(np.radians(SHADEANG)) - np.sin(np.radians(e)) * np.sin(s)) / (np.cos(np.radians(e)) * np.cos(s)), -1, 1))); I = [k.aerial(az, e, np.full_like(az, 100.), .122)[0] for k in (B, A)]; _direct[el] = np.clip(I[0] / np.maximum(I[1], 1e-9), 0, .9)
    return _direct[el]


def shadek(el, mu, up):
    """mu＝視線和太陽夾角的餘弦、up＝視線多高（度）。同 AzrCloudPass.usf 的 AzrP_Under"""
    i = int(np.clip(np.searchsorted(SHADEEL, el) - 1, 0, len(SHADEEL) - 2)); f = float(np.clip((el - SHADEEL[i]) / (SHADEEL[i + 1] - SHADEEL[i]), 0, 1)); k = direct_share(SHADEEL[i]) * (1 - f) + direct_share(SHADEEL[i + 1]) * f
    a = np.degrees(np.arccos(np.clip(mu, -1, 1))); r = [np.stack([np.interp(a, SHADEANG, q[:, c]) for c in range(3)], -1) for q in k]; u = np.interp(up, SHADEUP, (0, 1, 2))[..., None]; return r[0] * np.clip(1 - u, 0, 1) + r[1] * (1 - abs(u - 1)) + r[2] * np.clip(u - 1, 0, 1)


def airshade(A, az, el, zc, tend, dc, T, lit, ray=None):
    """雲底下的空氣曬不到太陽。大氣那份光是照「天上沒有雲」算的：白天會在海平線上堆成一條亮白帶，太陽貼海時雲縫裡會變成一塊正紅。
    沿視線走，每一段空氣照它的高度少收到幾成扣掉（lit＝litmean：直接照到的、雲打散漏下來的）。tend＝走到海或天邊（km）、dc＝雲多遠（km）、T＝雲透過幾成。同 AzrCloudPass.usf 的 AzrP_AirShade
    ray＝(雲影圖, 鏡頭東北, 往太陽的方向)：這一段空氣真的在雲影裡才扣，雲縫漏下來的光就會自己變成一道道光束（耶穌光）；None＝照高度平均扣"""
    N = 48 if ray else 14; mu = np.cos(np.radians(el)) * np.cos(np.radians(az - A.az)) * np.cos(np.radians(A.el)) + np.sin(np.radians(el)) * np.sin(np.radians(A.el)); R, M, g = A.k.A[:3], A.k.A[4:7], float(A.k.p["SkyAtmosphere"]["MieAnisotropy"]); q = (R + M) / (R * (.75 * (1 + mu * mu))[..., None] + M * ((1 - g * g) / (1 + g * g - 2 * g * mu) ** 1.5)[..., None]); o = np.zeros(az.shape + (3,)); p = np.zeros_like(o); K = shadek(A.el, mu, el)
    seen = np.where(tend > 299., 1 - SEEN * (1 - float(ss((A.el - 5) / 3))) * (1 - ss((np.degrees(np.arccos(np.clip(mu, -1, 1))) - 5) / 30)) * ss((el - 1) / 3), 1.)[..., None]      # 太陽旁邊從雲洞看得到天，那條空氣也就照得到太陽（同一個洞、差不多的方向）：5 度內不扣，35 度外照平均扣；貼海平線 1～4 度漸入，那裡是雲底下橫著看幾百公里，不算洞【提案】
    for i in range(N):
        t0, t1 = 300. * (i / N) ** 2, 300. * ((i + 1) / N) ** 2; b = np.minimum(t1, tend); I = np.where((b > t0)[..., None], A.aerial(az, el, np.maximum(b, .01), max(zc / 1000, .002))[0], p)
        t = (t0 + np.maximum(b, t0)) * 500; z = zc + t * np.sin(np.radians(el)) + t * t * 7.86e-8; a = np.interp(z, np.arange(8) * LITZ, lit[:8]); C = a
        if ray: m, c, s = ray; h = np.cos(np.radians(el)) * t; v = 1 - ss((z - 900) / 800); C = C * (1 - v) + v * (shaft(m, c[0] + h * np.sin(np.radians(az)), c[1] + h * np.cos(np.radians(az)), np.minimum(z, SMZ), s))
        f = np.clip((dc - t0) / (t1 - t0), 0, 1)[..., None]; w = f * (1 - T) + T * seen; S = lit[8] * q; o += np.maximum(I - p, 0) * (K * np.clip(1 - C[..., None] - S, 0, 1) + (1 - K) * (1 - lit[9]) * (1 - ss((z - 700) / 900))[..., None]) * (z > -50)[..., None] * w; p = I
    return o


SMZ, SMS, SMN = 1300., 174080., 2048      # 雲影圖：對準的高度、邊長、幾格（同 AzrSeaShadow.ush 的 AZRSM_ZA、中圈 AZRSM_S1）
def shadowmap(vol, sdir, cam, hi=0):
    n = tempfile.mktemp(dir=TMP); np.array([*sdir, cam[0], cam[1], SMS, hi], "f4").tofile(n + ".j"); run(vol, "%s.j %s.o m %d\n" % (n, n, SMN)); a = np.fromfile(n + ".o", "f4").reshape(SMN, SMN); os.remove(n + ".j"); os.remove(n + ".o"); return a, (cam[0], cam[1])


def shaft(m, x, y, z, s):      # 這一點的空氣直接照到幾成太陽。圖裡最暗是 .31（雲散開的光，四面八方都有，不成光束），扣掉再放大回 0～1；圖外用平均
    from scipy.ndimage import map_coordinates as mc
    m, c = m; k = (SMZ - z) / s[2]; u, v = x + s[0] * k - c[0], y + s[1] * k - c[1]; r = mc(m, [(v / SMS + .5) * SMN - .5, (u / SMS + .5) * SMN - .5], order=1, mode="nearest"); w = np.clip((.48 - np.maximum(abs(u), abs(v)) / SMS) / .04, 0, 1)
    return np.clip((r * w + float(m.mean()) * (1 - w) - .31) / .69, 0, 1)


FARC = None      # 海平線上的平均雲，ring.py 填


def frame(vol, hour, cam=(0, 0, 122.), yaw=250., pitch=8., fov=62., w=480, h=270, P=None, mode="ue", spp=64, parts=False, sun=True, sky=1., cover=.35, at=None):
    global OPEN; OPEN = openness(vol); P = {**SET, **(P or {})}; saz, sel0, maz, mel = at or when(hour); sel, Es = dusk(sel0, P["sun"]); airs = [Air(saz, sel, Es, hz=haze(sel0), dh=dayhaze(sel0), tw=twi(sel0), o3=oz(sel0), se=sel0)]; Em = moonlux(mel, P)
    if Em > 0 and sel0 < 3: airs.append(Air(maz, mel, Em, MOON, haze(sel0), dayhaze(sel0), twi(sel0), oz(sel0), sel0))
    else: Em = 0.
    fw = vec(yaw, pitch); rt = np.array([np.cos(np.radians(yaw)), -np.sin(np.radians(yaw)), 0]); up = np.cross(rt, fw); tx = np.tan(np.radians(fov / 2)); B = (rt * tx, up * tx * h / w, fw); hk = max(cam[2] / 1000, .002)
    k6 = six(airs, 294.9 if os.path.isdir(vol.split("|")[0]) else saz, 1.8, cover, P); P.setdefault("isleL", isle(airs, P)); c = cloud(vol, cam, B, w, h, vec(saz, sel), vec(maz, mel), Es * sun, Em, k6, trans(airs[0].k), P, mode, spp, sky, (bands(airs, 1.8, cover, P), bandk(sel0)) if P.get("band", 1) and bandk(sel0) > 0 else None)
    y, x = np.mgrid[0:h, 0:w] + .5; d = fw + rt * tx * ((x / w * 2 - 1)[..., None]) + up * tx * h / w * ((1 - y / h * 2)[..., None]); d /= np.linalg.norm(d, axis=-1, keepdims=True); az, el = np.degrees(np.arctan2(d[..., 0], d[..., 1])), np.degrees(np.arcsin(d[..., 2]))
    pd = np.degrees(2 * tx / w); sw = np.clip(-el / pd + .5, 0, 1)[..., None]; sea = sw[..., 0] > 0; q = 4      # 天空和空氣透視變化慢，四分之一大小算完放大
    from scipy.ndimage import zoom, gaussian_filter as gf
    Z = lambda a: np.stack([zoom(a[..., i], (h / a.shape[0], w / a.shape[1]), order=1, grid_mode=True, mode="nearest") for i in range(3)], -1)
    a4, e4 = az[::1, ::1][q // 2::q, q // 2::q], el[q // 2::q, q // 2::q]; bg = np.zeros((h, w, 3)); dist = np.ones((h, w)); hz = 0.; skh = night(P)
    ray = (shadowmap(vol, vec(saz, sel), cam, P.get("hi", 0)), cam, vec(saz, sel)) if P.get("ray", 0) and cam[2] < SMZ and sel0 > 1.2 else None
    for A, s, r in [(A, vec(A.az, A.el), A.E) for A in airs]:
        S = A.view(a4, np.maximum(e4, 0.), hk, sel); hz = hz + Z(A.view(a4, np.zeros(a4.shape), hk, sel)); skh = skh + Z(S); bg += (1 - sw) * Z(S); m = d @ s; t = disc(A, hk)
        if r > 1: bg += np.where((m > np.cos(np.radians(SUNANG / 2)))[..., None], (1 - sw) * t * r / (2 * np.pi * (1 - np.cos(np.radians(SUNANG / 2)))) * sundisc(A.el), 0)      # 太陽盤壓低，光暈由泛光長出來
        if sea.any():
            dist = cam[2] / 1000 / np.maximum(-d[..., 2], 1e-3); F = .02 + .98 * (1 - np.clip(-d[..., 2] + .10, 0, 1)) ** 5
            ref = Z(A.sky(a4, np.clip(np.abs(e4) + 5, 2, 80), .01)); H = s - d; H /= np.linalg.norm(H, axis=-1, keepdims=True); tn = (1 - H[..., 2] ** 2) / H[..., 2] ** 2; gl = np.exp(-tn / .035) / (np.pi * .035 * H[..., 2] ** 4) / (4 * np.maximum(-d[..., 2], .03)) * F * .5
            i_, th = A.aerial(a4, e4, np.maximum(dist[q // 2::q, q // 2::q], .01), hk); w0 = ref * F[..., None] + A.ground() * [.0013, .012, .017] + gl[..., None] * disc(A, .002) * r * seafree(sel0); bg += sw * (1 - veil(dist)[..., None]) * (w0 * Z(th) + Z(i_))      # sw＝這一格有多少是海：海平線不是整列同時換，一格一格換會變成高低不接的斷階
    bg += night(P) * (1 - sw * (1 - .3 * (1 - veil(dist)[..., None])))      # 海平線那一列一半是天一半是海，照比例算，不然夜裡會多一條暗線
    dm = np.maximum(c[..., 7] / 1000, .01); al = 1 - c[..., 3]; ds = gf(dm * al, 3) / np.maximum(gf(al, 3), 1e-4); ds = np.maximum(ds, .01); ins, th = 0, None
    for A in airs: i_, t_ = A.aerial(a4, e4, ds[q // 2::q, q // 2::q], hk); ins = ins + Z(i_); th = Z(t_) if th is None else th
    ins = ins + night(P) * (1 - th)      # 夜空底光也照著中間的空氣，夜裡遠處的雲才接得上後面的天
    hz = hz + night(P); vs, vc = veil(dist)[..., None] * sw, veil(ds * (.375 if P.get("fog") else 1.))[..., None]      # 遠霧：海和雲各照自己的距離換成海平線的天空色
    k_ = c[..., 8:9] if c.shape[-1] > 8 else 1.; hs = hz
    if P.get("fog") and FARC is not None and sea.any():      # 海最遠那幾排化進的不是空的天，是那個方向貼海平線真正看得到的東西：雲和天混在一起（夜裡雲比天暗，換成天色會多一條亮線）。當成 100 km 遠，同 AzrP_SeaFar
        import ring; i1, t1 = 0., None
        for A in airs: i_, t_ = A.aerial(a4, np.zeros_like(e4), np.full(a4.shape, 100.), hk); i1 = i1 + Z(i_); t1 = Z(t_) if t1 is None else t1
        cv = 1 - FARC[None, :, 3:4]; kf = float(ring.haze(1e5, .005, cam[2])); hs = hz * (1 - cv * kf) + (FARC[None, :, :3] * t1 + (i1 + night(P) * (1 - t1)) * cv) * kf
        bg = bg + (1 - sw) * sea[..., None] * (hs - skh)      # 海平線那一列有一半是天：那一半也有雲，不是空的天（只有離線要補，遊戲一格不是海就是天）
    L = (((c[..., :3] + c[..., 4:7]) * th + ins * al[..., None]) * k_ + skh * al[..., None] * (1 - k_)) * (1 - vc) + hz * vc * al[..., None] + (bg + hs * vs) * c[..., 3:4]
    # 太陽、月亮各扣各的：那個光照不到的空氣就不亮（同一套算法）。以前只扣太陽，夜裡雲底下的海平線會多一條亮帶
    for A, e0 in [(airs[0], sel0)] + ([(airs[1], mel)] if len(airs) > 1 else []):
        S = vec(A.az, A.el); uk = undershade(e0, cam[2], P.get("under", UNDER))
        if uk <= 0: continue
        lit = litmean(vol, e0, S); shade = lambda D, e: Z(airshade(A, a4, e, cam[2], D[q // 2::q, q // 2::q], ds[q // 2::q, q // 2::q], c[q // 2::q, q // 2::q, 3:4], lit, ray if A is airs[0] else None) * uk)
        if hs is hz or not sea.any(): L = L - keep((1 - sw) * shade(np.full((h, w), 400.), np.maximum(e4, .02)) + (sw * shade(dist, e4) if sea.any() else 0), L, A); continue
        # 海化進去的那一份當成 100 km 遠，空氣也只扣到那裡
        near = shade(np.minimum(dist, 100.), e4); L = L - keep(np.where(sea[..., None], (1 - sw) * near, shade(np.full((h, w), 400.), np.maximum(e4, .02))) + (sw - vs) * shade(dist, e4) + vs * near, L, A)
    E = meter(airs, P); ev = exposure(E, P, sel0, openness(vol)) if cam[2] <= 1000 else (lambda k: k * exposure(E, P, sel0) + (1 - k) * exposure(E, P, sel0, openness(vol)))(float(ss((cam[2] - 1000) / 2000)))
   
    out = {**airs[0].k.p["PostProcess"], "WhiteTemp": P.get("wt") or white(sel0, P.get("even", 0.)), **(grade(sel0) if P.get("soft", 1) else {})}; cm = camera(sel0); img = U.post(locexp(bloom(L * 2. ** -ev, *P.get("bloom", BLOOM)), cm["HI"], cm["LO"], cm["DET"]), out)
    return (img, dict(L=L, c=c, ev=ev, E=E, six=k6, sel=sel0, saz=saz, th=th, ins=ins, bg=bg)) if parts else img


def save(img, f): from PIL import Image; Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype("u1")).save(f)


def sheet(imgs, names, f, cols=3):
    from PIL import Image, ImageDraw, ImageFont
    h, w = imgs[0].shape[:2]; r = -(-len(imgs) // cols); S = Image.new("RGB", (cols * w, r * (h + 22)), (20, 20, 20)); D = ImageDraw.Draw(S); ft = next((p for p in ("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", "/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf") if os.path.exists(p)), None); ft = ImageFont.truetype(ft, 15) if ft else None
    for i, (a, n) in enumerate(zip(imgs, names)): x, y = i % cols * w, i // cols * (h + 22); S.paste(Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype("u1")), (x, y + 22)); D.text((x + 5, y + 2), n, fill=(255, 255, 255), font=ft)
    S.save(f, quality=92)
