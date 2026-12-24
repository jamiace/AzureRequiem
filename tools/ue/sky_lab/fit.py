"""python fit.py <天空代號|all> [輸出資料夾]：每種天空用四種不同的手段各找一組最接近的參數，存成 cand_<代號>.json。
A 乾淨空氣（瑞利、臭氧用真實值） B 空氣裡加水氣塵埃（米氏） C 改瑞利與臭氧 D 空氣真實、顏色靠後製調色
E 全部手段一起用（看單一手段各差在哪以後的綜合版）"""
import json
import sys
import numpy as np
from scipy.optimize import differential_evolution
from ue_sky import Sky, sea_radiance, cloud_swatches
from skies import SKIES, POS

SUN = np.array([1.474 * 98242.8, 1.8504 * 69954.4, 1.91198 * 66475.0]); SUN = SUN / SUN.max()      # 現行 WebSunColor
LUM = float(SUN @ [0.2126, 0.7152, 0.0722])
W = {"zen": 1.3, "up": 1.5, "mid": 1.3, "low": 1.3, "hor": 1.3, "sun": 0.7, "anti": 0.6, "top": 1.0, "halo": 0.8, "lit": 1.1, "shade": 1.0, "edge": 0.5, "sea": 0.7, "sea_near": 1.2}


def oklab(c):
    c = np.asarray(c, float)
    l = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    m = np.cbrt(np.maximum(l @ np.array([[0.4122214708, 0.2119034982, 0.0883024619], [0.5363325363, 0.6806995451, 0.2817188376], [0.0514459929, 0.1073969566, 0.6299787005]]), 0))
    return m @ np.array([[0.2104542553, 1.9779984951, 0.0259040371], [0.7936177850, -2.4285922050, 0.7827717662], [-0.0040720468, 0.4505937099, -0.8086757660]])


#            名稱: (下限, 上限)
def space(sky, fam):
    k = sky["kind"]; low = k == "low"
    v = {"el": sky["el"], "ev": (-0.9, 3.5) if low else (-0.9, 0.9) if k == "day" else (-3.5, 1.5), "cl": (0.6, 5.0), "amb": (0.6, 3.5),
         "mie": (0.0005, 0.006), "sat": (1.0, 1.35), "con": (1.0, 1.22)}
    if low:
        v.update(cr=(0.0, 0.6), refl=(0.5, 1.0))
    if fam in "BE":
        v.update(mie=(0.004, 0.07), mg=(0.6, 0.88), mh=(0.6, 3.5), mt=(-0.5, 0.35), mab=(0.02, 0.25))
    if fam in "CE":
        v.update(ray=(0.022, 0.06), oz=(0.0, 0.008), ms=(0.6, 1.5), rg=(-0.3, 0.35))
    if fam in "DE":
        v.update(wt=(4800, 9500), sr=(-0.25, 0.25), hr=(-0.12, 0.2), sg=(-0.12, 0.08), hs=(0.6, 1.1))
    if fam == "D":
        v["oz"] = (0.0012, 0.0035)
    if fam in "DE":
        v["eg"] = (0.0, 1.0)            # ExpandGamut：0＝引擎不把亮橘再往外撐，太陽旁才不會變成死黃
    if k == "day" and fam in "CE":
        v["hz"] = (1.0, 3.5)
    if k == "day":      # 白天的海色是導演定案的，不准用白平衡和暗部染色去動它
        for n in ("sr", "sg", "wt"):
            v.pop(n, None)
    if fam == "E":
        v.update(fg=(-0.25, 0.12 if k == "day" else 0.05), fb=(-0.1, 0.9), fr=(-0.25, 0.0))
        if low:
            v["rg"] = (-0.3, 0.9)
    return v


def build(sky, x):
    g = x.get
    day = sky["kind"] == "day"
    hz = g("hz", 1.8) if day else 0.0            # 現行 SkyRealHorizon：地平線從米白改成淡藍白
    H = np.array([1.36, 1.08, 0.90]) ** hz
    t = np.array([1 + max(0, g("mt", 0)), 1.0, 1 - g("mt", 0)]); t /= t.max()
    rg = g("rg", 0.0)
    cr = g("cr", 0.0)
    p = {"SunElevationDeg": g("el"),
         "DirectionalLight": {"Intensity": 120000 / LUM, "LightColor": SUN.tolist(), "CloudScatteredLuminanceScale": [g("cl"), g("cl") * (1 - 0.35 * cr), g("cl") * (1 - 0.3 * cr)]},
         "SkyAtmosphere": {"RayleighScattering": (np.array([0.175287, 0.409607 * (1 + rg), 1.0]) * H).tolist(), "RayleighScatteringScale": g("ray", 0.0331),
                           "MieScattering": t.tolist(), "MieScatteringScale": g("mie"), "MieAbsorptionScale": g("mie") * g("mab", 1 / 9), "MieAnisotropy": g("mg", 0.8), "MieExponentialDistribution": g("mh", 1.2),
                           "OtherAbsorptionScale": g("oz", 0.001881), "MultiScatteringFactor": g("ms", 1.0),
                           "SkyAndAerialPerspectiveLuminanceFactor": (np.array([1.1703 * (1 + g("fr", 0)), 1.0193 * (1 + g("fg", 0)), 0.9825 * (1 + g("fb", 0))]) / H).tolist(), "AerialPespectiveViewDistanceScale": g("ap", 0.6)},
         "Material": {"CloudAmbient": g("amb"), "OceanReflection": g("refl", 0.4)},
         "PostProcess": {"AutoExposureBias": g("ev"), "WhiteTemp": g("wt", 6500.0), "ColorSaturation": g("sat"), "ColorContrast": g("con"), "ColorSaturationHighlights": g("hs", 1.0), "ExpandGamut": g("eg", 1.0),
                         "ColorGainShadows": [1 + g("sr", 0), 1 + g("sg", 0), 1 - g("sr", 0) * 0.5], "ColorGainHighlights": [1 + g("hr", 0), 1.0, 1 - g("hr", 0)]}}
    if sky["kind"] == "night":
        # 月光當大氣光源：真實月光約 0.3 lux，這裡用電影式的亮度，曝光才不用在日夜之間跳十幾級
        m = np.array([0.62, 0.78, 1.0])
        p["DirectionalLight"].update(Intensity=9000.0, LightColor=m.tolist())
    return p


def colours(s, sky):
    h = sky.get("h", 0.3); el = s.p["SunElevationDeg"]
    ks = list(POS); a = np.array([POS[k] for k in ks] + [(7, max(el, 0) + 2), (100, 0.7), (170, 0.7), (30, 0.12), (3, 0.4), (12, 0.4), (25, 0.4), (4, 1.6), (18, 1.6)], float)
    c = s.display(s.sky(a[:, 0], a[:, 1], h, 32))
    o = dict(zip(ks + ["sun", "hor_side", "hor_back", "hor_line", "y0", "y1", "y2", "y3", "y4"], c))
    cl = s.display(cloud_swatches(s, h_cloud=2.0 if h < 3 else 2.5, h_cam=h, el=12 if h < 3 else -6))
    o.update(edge=cl[0], lit=cl[1], half=cl[2], shade=cl[3])
    dip = np.degrees(np.arccos(6360.0 / (6360.0 + h)))
    sea = s.display(sea_radiance(s, np.array([30.0, 100, 170, 60, 60]), np.array([dip + 0.12] * 3 + [dip + 2, 16]), h))
    o.update(sea_line=sea[0], sea_line_side=sea[1], sea_line_back=sea[2], sea=sea[3], sea_near=sea[4])
    if h > 1:      # 高空的「地平線」在水平線下 dip 度
        e = np.array([0.12, 0.7]) - dip
        o["hor_line"], o["hor"] = s.display(s.sky(np.array([30.0, 30.0]), e, h, 32))
    return o


def score(o, sky, detail=False):
    t = sky["t"]; lab = {k: oklab(v) for k, v in o.items()}
    d = {k: float(np.linalg.norm((lab[k] - oklab(np.array(v) / 255)) * [1, 1.6, 1.6])) for k, v in t.items()}
    w = {**W, **sky.get("w", {})}
    e = sum(w[k] * d[k] ** 2 for k in d) / sum(w[k] for k in d)
    pen = 0.0
    # 海平線不能切齊：海平線上下的顏色差
    st = [float(np.linalg.norm(lab[a] - lab[b])) for a, b in (("hor_line", "sea_line"), ("hor_side", "sea_line_side"), ("hor_back", "sea_line_back"))]
    pen += 0.25 * sum(max(0, x - 0.10) ** 2 for x in st)
    if sky["kind"] == "day":
        # 海平線米灰：每個方位都要偏藍
        pen += 0.6 * sum(max(0, 0.10 - float(o[k][2] - o[k][0])) ** 2 for k in ("hor", "hor_side", "hor_back"))
        # 也不能偏粉紫：綠不低於紅藍的平均
        pen += 1.5 * sum(max(0, float(o[k][0] + o[k][2]) / 2 - float(o[k][1]) + 0.005) ** 2 for k in ("hor", "hor_side", "hor_back", "low"))
        # 海平線一整圈要紅 < 綠 < 藍，才不會是米色或粉色
        pen += 1.5 * sum(max(0, float(o[k][0] - o[k][1]) + 0.05) ** 2 for k in ("hor", "hor_side", "hor_back", "low", "hor_line", "y1", "y2"))
    # 太陽光暈不能是一大顆白球：離太陽 7 度就要退下來（正對太陽的雲海 11 例外，那張本來就是）
    if sky["kind"] == "low" and "halo" in t:
        pen += 0.6 * max(0, float(lab["sun"][0]) - 0.88) ** 2 + 0.6 * max(0, float(lab["halo"][0]) - 0.82) ** 2
    # 死黃：紅綠都到頂、藍掉光
    pen += 0.8 * sum(max(0, float(min(o[k][0], o[k][1]) - o[k][2]) - 0.6) ** 2 for k in ("y0", "y1", "y2", "y3", "y4", "sun"))
    if sky["kind"] == "low":
        pen += 0.4 * max(0, 0.42 - float(lab["shade"][0])) ** 2 * (sky["el"][1] > 0) + 0.4 * max(0, 0.36 - float(lab["sea_near"][0])) ** 2 * (sky["el"][1] > 0)
    return (e + pen, d, st) if detail else e + pen


def fit(key, fam, seed=1, pop=7, gens=22, start=None):
    sky = SKIES[key]; sp = space(sky, fam); ks = list(sp)
    if sky["kind"] != "day":
        sp["ap"] = (0.5, 1.0)
    else:
        sp["ap"] = (0.6, 1.0)
    ks = list(sp)
    x0 = None
    if start:       # 從單一手段裡最好的那組開始找
        dflt = dict(mg=0.8, mh=1.2, mt=0.0, mab=1 / 9, ray=0.0331, oz=0.001881, ms=1.0, rg=0.0, wt=6500, sr=0, hr=0, sg=0, hs=1.0, eg=1.0, fg=0, fb=0, fr=0, hz=1.8)
        x0 = [min(max(start.get(k, dflt.get(k, 1.0)), sp[k][0]), sp[k][1]) for k in ks]
    f = lambda v: score(colours(Sky(build(sky, dict(zip(ks, map(float, v)))), fast=True), sky), sky)
    r = differential_evolution(f, [sp[k] for k in ks], popsize=pop, maxiter=gens, tol=1e-4, seed=seed, polish=False, init="sobol", x0=x0)
    return dict(zip(ks, map(float, r.x))), float(r.fun)


def job(a):
    key, fam, start = a
    x, e = fit(key, fam, pop=5, gens=36, start=start) if fam == "E" else fit(key, fam)
    return key, fam, x, e


if __name__ == "__main__":
    # 每個程序只用一條執行緒，四組同時跑：NUMBA_NUM_THREADS=1 python fit.py ...
    import os
    from multiprocessing import Pool
    out = sys.argv[2] if len(sys.argv) > 2 else "/tmp/sky"
    os.makedirs(out, exist_ok=True)
    keys = list(SKIES) if sys.argv[1] == "all" else sys.argv[1].split(",")
    res = {k: {} for k in keys}
    with Pool(os.cpu_count()) as pool:
        def save(r):
            key, fam, x, e = r
            res[key][fam] = {"x": x, "score": e}
            print(key, fam, round(e, 5), flush=True)
            json.dump(res[key], open(f"{out}/cand_{key}.json", "w"), indent=1)
            if len(res[key]) == 4:          # 四種手段都算完，接著算綜合版
                todo.append(pool.apply_async(job, ((key, "E", min(res[key].values(), key=lambda q: q["score"])["x"]),), callback=save, error_callback=print))
        todo = [pool.apply_async(job, ((k, f, None),), callback=save, error_callback=print) for k in keys for f in "ABCD"]
        i = 0
        while i < len(todo):
            todo[i].wait(); i += 1
            if i == len(todo):
                import time
                time.sleep(1)       # 等 callback 把綜合版排進來
