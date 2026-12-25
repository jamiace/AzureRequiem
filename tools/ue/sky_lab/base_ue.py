"""導演認可的 r18 日落 08、09：把 AzrWeatherDirector 對參數做的換算照抄一遍，得到元件最後的值，給 relight.py 用。
原始拍攝參數：/mnt/project-files/Azure_Requiem/ue_基準圖_導演認可/基準參數_r18.json"""
import numpy as np

BASE = "/mnt/project-files/Azure_Requiem/ue_基準圖_導演認可/基準_日落%s_0400ft_r18.png"
SHOTS = {      # el＝從基準圖上的太陽位置量的仰角；sun＝太陽在 1920×1080 的位置
    "08": dict(img=BASE % "08_1758", sun=(719, 802), yaw=281, pitch=14, vfov=50, h=0.122,
               par=dict(SkyRayleighScale=.05, SkyDuskRayleigh=.058, SkyOzone=.0005, SkyDuskOzone=.006, SkyRealMie=.055, SkyMieAnisotropy=.8, SkyMieHeight=1.2, SkyRealAerial=.6, PostRealDuskEV=.2, PostExposureBias=1.6,
                        PostContrast=1.1, PostSaturation=1.6, PostWhiteTemp=6000, OceanReflection=1.3, CloudRealSky=0, KitShade=.9, KitWarm=.15, KitLit=.9, SunCloudLight=4., PostManualEV=12.743, DuskHiSat=.5)),
    "09": dict(img=BASE % "09_1750", sun=(703, 766), yaw=281, pitch=14, vfov=50, h=0.122,
               par=dict(SkyRayleighScale=.0331, SkyDuskRayleigh=.05, SkyOzone=.001881, SkyDuskOzone=.0045, SkyRealMie=.0015, SkyMieAnisotropy=.8, SkyMieHeight=1.2, SkyRealAerial=.6, PostRealDuskEV=.1, PostExposureBias=-.47,
                        PostContrast=1.22, PostSaturation=1.5, PostWhiteTemp=6500, OceanReflection=.4, CloudRealSky=1, KitShade=1.3, KitWarm=.3, KitLit=.9, SunCloudLight=4., PostManualEV=12.743, DuskHiSat=.5)),
}


def _s(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return float(t * t * (3 - 2 * t))


def lerp(a, b, t):
    return a + (b - a) * t


def dusk_ev(el):
    e = lambda a, b: _s(0, 1, (el - a) / (b - a))
    return 3.0 * e(6., -4.) - .5 * e(0., -4.) - 1.5 * e(-6., -13.)


def component(A, el):
    """面板參數 → UE 元件的值（AzrWeatherDirector.cpp，a7a5f24）。el＝太陽仰角（度）"""
    sky = A["CloudRealSky"] > .5; low = float(np.clip(1 - abs(el + 1) / 7, 0, 1))
    air = (1 - _s(10, 18, el)) * _s(-6, 0, el) if sky else 0.; lift = (1 - _s(7, 18, el)) * _s(-6, 0, el) if sky else 0.
    ozd = A["SkyDuskOzone"] + .0012 * float(np.clip((el - 4) / 2, 0, 1))
    c0 = np.array([1, .8939, .8777]); lum0 = float(c0 @ [.2126, .7152, .0722]); c1 = c0 * [1 - .45 * low, 1 + .62 * low, 1 + 1.9 * low]
    k = A["SunCloudLight"] * (1 - .45 * low); sat = A["PostSaturation"] * (1 - .15 * low)
    sf = [1.17031, 1.01932, .98248]; hil = max(low, float(np.clip(A.get("PostDuskHiSoft", 0.), 0, 1)))
    return {"SunElevationDeg": el,
            "DirectionalLight": {"Intensity": 120000. / lum0 * c1.max(), "LightColor": (c1 / c1.max()).tolist(), "CloudScatteredLuminanceScale": [k, k * (1 - .26 * low), k * (1 - .5 * low)]},
            "SkyAtmosphere": {"RayleighScatteringScale": lerp(A["SkyRayleighScale"], A["SkyDuskRayleigh"], air), "MieScatteringScale": max(A["SkyRealMie"], A.get("SkyDuskMieMin", .05) * low) if A["SkyRealMie"] > 0 else 0.,
                              "MieAbsorptionScale": A["SkyRealMie"] / 9, "MieAnisotropy": A["SkyMieAnisotropy"], "MieExponentialDistribution": A["SkyMieHeight"], "OtherAbsorptionScale": lerp(A["SkyOzone"], ozd, air),
                              "SkyAndAerialPerspectiveLuminanceFactor": sf, "AerialPespectiveViewDistanceScale": A["SkyRealAerial"] * .15},
            "Material": {"OceanReflection": A["OceanReflection"]},
            "PostProcess": {"FixedEV100": A["PostManualEV"], "AutoExposureBias": A["PostExposureBias"] + A["PostRealDuskEV"] * dusk_ev(el) + 1.25 * lift, "WhiteTemp": A["PostWhiteTemp"], "ColorSaturation": sat,
                            "ColorContrast": lerp(A["PostContrast"], min(A["PostContrast"], 1.), lift), "ColorSaturationHighlights": lerp(1, A["DuskHiSat"], hil), "ColorCorrectionHighlightsMin": lerp(.5, .25, hil), "ExpandGamut": 1 - hil}}


def view(w, h, S):
    """每個像素的方位（離太陽，度）、仰角（度）"""
    f = h / 2 / np.tan(np.radians(S["vfov"] / 2)); y, x = np.mgrid[0:h, 0:w] + .5; p = np.radians(S["pitch"])
    def ae(px, py):
        cx, cy = (px - w / 2) / f, (h / 2 - py) / f; fw, up = np.cos(p) - cy * np.sin(p), np.sin(p) + cy * np.cos(p)
        return np.degrees(np.arctan2(cx, fw)), np.degrees(np.arctan2(up, np.hypot(cx, fw)))
    k = w / 1920; a0, e0 = ae(S["sun"][0] * k, S["sun"][1] * k); a, e = ae(x, y)
    return a - a0, e, float(e0)
