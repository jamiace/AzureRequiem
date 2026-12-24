"""08sky：日落 08 天空「濃橘變大」。apply(shot, k=1, kind="D") → render() 的參數；k＝強度，0＝認可版、1＝完整。
疊加：out={**apply(s), "cloud":..., "add":...}；s.render(**out)。單獨試某一項用；成圖在 ../dusk_plus_run.py"""
BASE = dict(SkyRayleighScale=.05, SkyRealMie=.055, SkyMieAnisotropy=.8, SkyMieHeight=1.2, SkyOzone=.0005, PostExposureBias=1.6, PostSaturation=1.6)
ATM0 = dict(MieAbsorptionScale=.055 / 9, MieAbsorption=[1., 1., 1.], MieScattering=[1., 1., 1.], MultiScatteringFactor=1., OtherAbsorption=[.345561, 1., .045189], OtherTentTipAltitude=25., OtherTentWidth=15.)
KIND = {
    "D": (dict(SkyRayleighScale=.0408, SkyRealMie=.0515, SkyMieAnisotropy=.758, SkyMieHeight=.97, SkyOzone=.00294, PostExposureBias=1.486, PostSaturation=1.554),
          dict(MieAbsorptionScale=.1145, MieAbsorption=[.002, .007, 1.], MieScattering=[1., 1.753, 3.037], MultiScatteringFactor=2., OtherAbsorption=[.087, 1., .073], OtherTentTipAltitude=2., OtherTentWidth=17.7)),
    "F": (dict(SkyRayleighScale=.0485, SkyRealMie=.0503, SkyMieAnisotropy=.753, SkyMieHeight=.883, SkyOzone=.00133, PostExposureBias=1.752, PostSaturation=1.567),      # 保守版：臭氧高度、顏色、多重散射都用預設
          dict(MieAbsorptionScale=.0293, MieAbsorption=[0., .026, 1.], MieScattering=[1., 1.479, 3.35])),
}


def apply(shot, k=1., kind="D"):
    import numpy as np
    p, a = KIND[kind]; a = {**ATM0, **a}; mix = lambda x, y: (np.asarray(x, float) * (1 - k) + np.asarray(y, float) * k).tolist()
    # 顏色×倍率一起內插，才不會中途變色
    A = {n: mix(ATM0[n], a[n]) for n in a if n not in ("MieAbsorption", "MieAbsorptionScale")}
    A["MieAbsorptionScale"] = 1.; A["MieAbsorption"] = mix(np.array(ATM0["MieAbsorption"]) * ATM0["MieAbsorptionScale"], np.array(a["MieAbsorption"]) * a["MieAbsorptionScale"])
    return dict(par={n: mix(BASE[n], p[n]) for n in p}, comp=dict(SkyAtmosphere=A))
