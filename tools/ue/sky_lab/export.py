"""python export.py <試算資料夾> <輸出資料夾>：照 PICK 選的那組寫參數 json、並排圖、過渡檢查圖"""
import copy
import glob
import json
import os
import sys
from multiprocessing import Pool
import numpy as np
from scipy.optimize import minimize
from PIL import Image, ImageDraw, ImageFont
import fit
from show import panel, swatches
from skies import CLOUDS, SKIES
from ue_sky import Sky, cloud_swatches, merged

REFDIR = "/mnt/project-files/ue_cloud_refs/導演_1224/"
SUNX = {"09": .2, "08": .5, "10": .5, "04": -.05, "05": -.5, "07": -1.2, "18": 1.6, "11": .5, "12": -.2}
PICK = json.load(open(os.path.join(os.path.dirname(__file__), "pick.json")))
FAM = {"A": "乾淨空氣", "B": "空氣加水氣塵埃", "C": "改瑞利與臭氧", "D": "空氣真實＋後製調色", "E": "綜合"}
LABEL = dict(zen="天頂", up="上段", mid="中段", low="低處", hor="海平線", sun="太陽旁", anti="背太陽", top="太陽上方", halo="太陽外圈", edge="雲亮邊", lit="雲受光面", shade="雲暗面", sea="海（中距離）", sea_near="海（近處）")


def font(n):
    for f in glob.glob("/usr/share/fonts/**/wqy*.ttc", recursive=True) + glob.glob("/usr/share/fonts/**/*CJK*.ttc", recursive=True):
        return ImageFont.truetype(f, n)
    raise SystemExit("沒有中文字型")


def rnd(o):
    if isinstance(o, dict):
        return {k: rnd(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [rnd(v) for v in o]
    return float(f"{o:.5g}") if isinstance(o, float) else o


def tint_shade(p, sk):
    """雲暗面的天光染色：天空定了以後，只調這個讓暗面靠近想要的顏色（每色 0.6～1.7 倍）"""
    from scipy.optimize import minimize
    s = Sky(p, fast=True); t = fit.oklab(np.array(sk["t"]["shade"]) / 255)
    h = sk.get("h", 0.3)

    def f(v):
        s.p["Material"]["CloudAmbientColor"] = np.clip(np.exp(v), 0.6, 1.7).tolist()
        o = s.display(cloud_swatches(s, h_cloud=2.0 if h < 3 else 2.5, h_cam=h, el=12 if h < 3 else -6))
        return float(((fit.oklab(o[3]) - t) ** 2).sum()) + 1e-4 * float((v ** 2).sum())
    v = minimize(f, np.zeros(3), method="Nelder-Mead", options={"maxiter": 160}).x
    p["Material"]["CloudAmbientColor"] = np.clip(np.exp(v), 0.6, 1.7).tolist()
    return p


LOW_LIT = (150, 85, 125)       # 太陽下山後的低雲亮面【提案】
LAYERS = {"low": (2.0, 12, 15.0), "mid": (4.5, 18, 14.0), "high": (9.0, 25, 21.0)}      # 高度 km、看過去的仰角、距離 km


def cloud_layer(s, layer, sun, amb):
    """一層雲的 (亮邊, 受光面, 暗面) 畫面色。sun、amb＝日光、天光各乘多少（RGB）。中、高層是薄雲：
    受光面＝日光 ×0.6/π＋天光 ×0.5、暗面＝日光 ×0.08/π＋天光 ×0.4（假設值，沒對過實拍）"""
    h, el, dist = LAYERS[layer]
    e = s.E * s.sun_trans(h) / np.pi * sun; a = s.irradiance(h) / np.pi * amb
    k = ((1.6, .5), (.52, .5), (.01, .25)) if layer == "low" else ((1.4, .5), (.6, .5), (.08, .4))
    ins, th = s.aerial(40.0, el, dist, 0.3)
    return s.display(np.stack([e * p + a * q for p, q in k]) * th + ins)


def cloud_tints(p, sk, key):
    """天空定了以後，雲要怎麼染。分兩條路，對應雲材質的兩個輸出：
    日光（反照率 AlbedoRGB）＝全部雲共用的 CloudScatteredLuminanceScale × 每層的 AlbedoTint（每色不超過 1）；
    天光（自發光 Emissive）＝那一層的天光照度 × AmbientMul。RadianceWanted＝離開雲面那一刻要有的亮度，太陽下山後只用這個"""
    s = Sky(p, fast=True); t = sk["t"]; out = {}
    want = {"low": (t.get("edge"), t.get("lit", LOW_LIT), t["shade"]), **{k: (None, *v) for k, v in CLOUDS[key].items()}}
    names = ("edge", "lit", "shade"); down = s.sun_trans(2.0).max() < 1e-6      # 太陽已經照不到低雲
    px = lambda c: (c * 255).round().astype(int).tolist()
    for layer, w in want.items():
        idx = [i for i in range(3) if w[i] is not None]; lab = fit.oklab(np.array([w[i] for i in idx]) / 255)
        h, el, dist = LAYERS[layer]; ins, th = s.aerial(40.0, el, dist, 0.3); amb0 = float(s.irradiance(h).mean()) / np.pi

        def nm(f, v):
            n = len(v)
            for _ in range(3):
                v = minimize(f, v, method="Nelder-Mead", options={"maxiter": 200 * n, "adaptive": True}).x
            return np.exp(np.clip(v, -4, 4))

        def f(v):
            c = np.clip(v, -4, 4); rgb = cloud_layer(s, layer, np.exp(c[:3]), np.exp(c[3:])); o = fit.oklab(rgb)[idx]
            dead = max(0.0, float(rgb[0, 0] - rgb[0, 2]) - 0.55)      # 亮邊的藍掉太多就是死黃
            sp = [((c[q:q + 3] - c[q:q + 3].mean()) ** 2).sum() for q in (0, 3)]      # 日光不要染太重；天光是另外加的，放寬
            return float(((o - lab) ** 2).sum()) + 1.5e-3 * float(sp[0]) + 2e-4 * float(sp[1]) + 5e-5 * float((v ** 2).sum()) + 0.1 * dead ** 2
        m = nm(f, np.zeros(6))
        q = s.E * s.sun_trans(h) / np.pi; a = s.irradiance(h) / np.pi      # 從不染的亮度出發找，免得停在怪顏色
        near = np.log(np.maximum([q * 0.6 + a * 0.5, q * 0.05 + a * 0.4], amb0 * 0.05) / amb0)
        face = {names[i]: nm(lambda v, i=i: float(((fit.oklab(s.display(amb0 * np.exp(np.clip(v, -4, 4)) * th + ins)) - fit.oklab(np.array(w[i]) / 255)) ** 2).sum()) + 5e-5 * float(((v - near[i - 1]) ** 2).sum()), near[i - 1]) * amb0 for i in idx if i}
        got = [s.display(face[n] * th + ins) if n in face else None for n in names] if down else list(cloud_layer(s, layer, m[:3], m[3:]))
        raw = cloud_layer(s, layer, np.ones(3), np.ones(3))
        out[layer] = {"height_km": h, "sun": m[:3], "AmbientMul": m[3:].tolist(), "RadianceWanted_cd_m2": {n: v.tolist() for n, v in face.items()},
                      "predicted_srgb": {n: px(c) for n, c in zip(names, got) if c is not None}, "untinted_srgb": {n: px(c) for n, c in zip(names, raw)},
                      "target_srgb": {names[i]: list(w[i]) for i in idx}}
    if down:
        for v in out.values():
            del v["sun"], v["AmbientMul"]
        return {"SunBelowClouds": True, "Layers": out}
    top = np.max([v["sun"] for v in out.values()], axis=0)
    for v in out.values():
        v["AlbedoTint"] = (v.pop("sun") / top).tolist()
    return {"SunBelowClouds": False, "CloudScatteredLuminanceScale": top.tolist(), "Layers": out}


def mix(a, b, t):
    """兩組參數之間：散射係數走對數（倍數平均），其他走直線"""
    if isinstance(a, dict):
        return {k: (np.exp((1 - t) * np.log(max(a[k], 1e-6)) + t * np.log(max(b[k], 1e-6))) if k.endswith("Scale") and not isinstance(a[k], list) and k != "AerialPespectiveViewDistanceScale" else mix(a[k], b[k], t)) for k in a}
    if isinstance(a, list):
        return [mix(x, y, t) for x, y in zip(a, b)]
    return a + (b - a) * t


def blend(a, b, t):
    """過渡用：mix 之外，中途把亮部飽和度多收一點（中點 ×0.65），不然兩種日落之間太陽旁會冒出死黃"""
    p = mix(a, b, t)
    if min(a["SunElevationDeg"], b["SunElevationDeg"]) < 6 and max(a["SunElevationDeg"], b["SunElevationDeg"]) < 20:
        k = 1 - 0.35 * np.sin(np.pi * t)
        p["PostProcess"]["ColorSaturationHighlights"] *= k
        p["PostProcess"]["ExpandGamut"] *= k
    return p


def prepare(job):
    src, key = job; sk = SKIES[key]
    p = tint_shade(fit.build(sk, json.load(open(f"{src}/cand_{key}.json"))[PICK[key]]["x"]), sk)
    return key, (p, cloud_tints(p, sk, key) if key in CLOUDS else None)


def cloud_sheet(tints, out):
    """每組三層雲：上排不染、下排染過；每塊由左到右＝亮邊、受光面、暗面"""
    if not tints:
        return
    f = font(18); c = Image.new("RGB", (1330, 60 + 120 * len(tints)), (24, 24, 26)); dr = ImageDraw.Draw(c)
    for j, n in enumerate(("低層（2 km）", "中層（4.5 km）", "高層（9 km）")):
        dr.text((330 + j * 335, 8), n, font=f, fill="white"); dr.text((330 + j * 335, 32), "亮邊　　　受光面　　暗面", font=font(15), fill=(180, 180, 180))
    for i, (k, t) in enumerate(tints.items()):
        y = 60 + i * 120; dr.text((8, y + 38), SKIES[k]["name"], font=f, fill="white")
        for r, (field, n) in enumerate((("untinted_srgb", "不染"), ("predicted_srgb", "染過"), ("target_srgb", "想要"))):
            dr.text((250, y + 6 + r * 36), n, font=f, fill="white")
            for j, l in enumerate(LAYERS):
                for q, z in enumerate(("edge", "lit", "shade")):
                    if z in t["Layers"][l][field]:
                        dr.rectangle((330 + j * 335 + q * 105, y + r * 36, 330 + j * 335 + q * 105 + 101, y + r * 36 + 33), fill=tuple(int(v) for v in t["Layers"][l][field][z]))
    c.save(f"{out}/01_日落雲染色.jpg", quality=92)


def main(src, out):
    os.makedirs(out + "/json", exist_ok=True)
    F, f = font(26), font(17)
    full, rep, tints = {}, [], {}
    with Pool() as pool:                                      # 雲的顏色每組各自獨立，平行算
        ready = dict(pool.map(prepare, [(src, k) for k in SKIES if k in PICK and os.path.exists(f"{src}/cand_{k}.json")], chunksize=1))
    for key, sk in SKIES.items():
        path = f"{src}/cand_{key}.json"
        if key not in PICK or not os.path.exists(path):
            continue
        cand = json.load(open(path)); h = sk.get("h", 0.3)
        p, tint = ready[key]; s = Sky(p); full[key] = merged(p)
        o = fit.colours(s, sk); e, d, st = fit.score(o, sk, True)
        px = {k: (np.array(v) * 255).round().astype(int).tolist() for k, v in o.items()}
        doc = {"key": key, "name": sk["name"], "reference": sk["ref"], "status": "離線預測，沒有在 Unreal 拍過",
               "design_camera_altitude_m": h * 1000, "picked": PICK[key] + " " + FAM[PICK[key]],
               **rnd(full[key]),
               "predicted_srgb": {k: px[k] for k in LABEL if k in px}, "target_srgb": sk["t"],
               "difference_oklab": {k: round(v, 3) for k, v in d.items()}, "horizon_step_oklab": {"太陽側": round(st[0], 3), "側面": round(st[1], 3), "背面": round(st[2], 3)}}
        if tint:
            doc["CloudTint"] = tints[key] = rnd(tint)
        json.dump(doc, open(f"{out}/json/{key}.json", "w"), ensure_ascii=False, indent=1)
        worst = max(d, key=d.get)
        rep.append((key, sk["name"], sk["ref"], np.mean(list(d.values())), LABEL[worst], d[worst], max(st)))
        # 並排：參考圖｜選中的預測｜要的色塊對預測色塊；下排是四種手段
        W, H = 760, 430
        c = Image.new("RGB", (W * 2 + 380, H + 60 + 290), (24, 24, 26)); dr = ImageDraw.Draw(c)
        dr.text((14, 14), f"{sk['name']}（{'參考圖 ' + sk['ref'] if sk['ref'] else '沒有參考圖，提案'}）　離線預測，只有天空和海，沒有畫雲", font=F, fill="white")
        if sk["ref"]:
            im = Image.open(glob.glob(REFDIR + sk["ref"] + "_*")[0]).convert("RGB"); im.thumbnail((W - 10, H - 10)); c.paste(im, ((W - im.width) // 2, 60 + (H - 10 - im.height) // 2))
        else:
            dr.text((W // 2 - 90, 250), "（沒有參考圖）", font=F, fill=(150, 150, 150))
        sx = SUNX.get(sk["ref"], 0.35)
        c.paste(panel(s, W - 10, H - 10, sun_x=sx, h=h, k=2), (W, 60))
        y = 60
        dr.text((W * 2 + 12, y), "想要", font=f, fill="white"); dr.text((W * 2 + 100, y), "預測", font=f, fill="white"); y += 28
        for k in sk["t"]:
            dr.rectangle((W * 2 + 8, y, W * 2 + 92, y + 30), fill=tuple(sk["t"][k])); dr.rectangle((W * 2 + 92, y, W * 2 + 176, y + 30), fill=tuple(px[k]))
            dr.text((W * 2 + 186, y + 4), LABEL[k], font=f, fill="white"); y += 34
        w2 = (W * 2 + 380) // 5
        for i, k in enumerate("ABCDE"):
            q = Sky(fit.build(sk, cand[k]["x"])); X = i * w2; Y = H + 70
            c.paste(panel(q, w2 - 8, 236, sun_x=sx, h=h, k=3), (X, Y))
            for j, v in enumerate(swatches(q, h)):
                dr.rectangle((X + 6 + j * 30, Y + 6, X + 32 + j * 30, Y + 30), fill=tuple(int(a) for a in v))
            dr.text((X + 6, Y + 242), f"{FAM[k]}" + ("　← 留這組" if k == PICK[key] else ""), font=f, fill=(255, 220, 120) if k == PICK[key] else (200, 200, 200))
        c.save(f"{out}/{key}.jpg", quality=90)
    cloud_sheet(tints, out)
    print("\n".join(f"| {n} | {r or '—'} | {m:.3f} | {w} {x:.3f} | {t:.3f} |" for _, n, r, m, w, x, t in rep))
    return full


def transitions(full, out, chains):
    """每一段過渡取 9 格：各方位的天空由左（太陽側）到右（背面），檢查中間有沒有突然變亮、變暗、變色"""
    f = font(17); rows = []
    for a, b in chains:
        if a not in full or b not in full:
            continue
        labs, tiles = [], []
        h = max(SKIES[a].get("h", .3), SKIES[b].get("h", .3)) if SKIES[a].get("h") == SKIES[b].get("h") else 0.3
        for t in np.linspace(0, 1, 9):
            s = Sky(blend(full[a], full[b], t)); im = panel(s, 200, 130, sun_x=0.3, h=h, k=2, disk=False); tiles.append(im)
            o = fit.colours(s, {**SKIES[a], "h": h}); labs.append([fit.oklab(o[k]) for k in ("zen", "up", "mid", "low", "hor", "anti", "lit", "shade", "sea")])
        labs = np.array(labs); step = np.linalg.norm(np.diff(labs, axis=0), axis=-1)
        tot = np.linalg.norm(labs[-1] - labs[0], axis=-1)
        L = labs[..., 0]; over = max(0, float((L - np.maximum(L[0], L[-1])).max())), max(0, float((np.minimum(L[0], L[-1]) - L).max()))
        rows.append((a, b, tiles, float(step.max()), float(tot.max()), over))
        print(f"| {SKIES[a]['name']} → {SKIES[b]['name']} | {step.max():.3f} | {tot.max():.3f} | {over[0]:.3f} | {over[1]:.3f} |")
    if not rows:
        return
    c = Image.new("RGB", (9 * 204, len(rows) * 160), (24, 24, 26)); dr = ImageDraw.Draw(c)
    for i, (a, b, tiles, *_ ) in enumerate(rows):
        dr.text((6, i * 160 + 3), f"{SKIES[a]['name']} → {SKIES[b]['name']}", font=f, fill="white")
        for j, m in enumerate(tiles):
            c.paste(m, (j * 204, i * 160 + 26))
    c.save(f"{out}/過渡檢查.jpg", quality=90)


CHAINS = [("dawn_mist", "day_05_stratocumulus"), ("day_05_stratocumulus", "day_07_fair_cumulus"), ("day_07_fair_cumulus", "sunset_04_teal_gold"), ("day_05_stratocumulus", "sunset_09_purple_orange"),
          ("sunset_04_teal_gold", "sunset_09_purple_orange"), ("sunset_04_teal_gold", "sunset_08_orange_gold"), ("sunset_04_teal_gold", "sunset_10_pink_blue"), ("sunset_09_purple_orange", "afterglow_violet"),
          ("sunset_08_orange_gold", "afterglow_violet"), ("sunset_10_pink_blue", "afterglow_violet"), ("sunset_after_rain", "afterglow_violet"), ("dusk_12_pastel", "sunset_10_pink_blue")]

if __name__ == "__main__":
    full = main(sys.argv[1], sys.argv[2])
    transitions(full, sys.argv[2], CHAINS)
    # 總覽：每種天空一格
    f = font(20); ks = list(full); W, H = 460, 290
    c = Image.new("RGB", (W * 4, H * ((len(ks) + 3) // 4)), (24, 24, 26)); dr = ImageDraw.Draw(c)
    for i, k in enumerate(ks):
        x, y = i % 4 * W, i // 4 * H; ref = SKIES[k]["ref"]
        c.paste(panel(Sky(full[k]), W - 8, 254, sun_x=SUNX.get(ref, .35), h=SKIES[k].get("h", .3), k=2), (x, y))
        dr.text((x + 6, y + 258), SKIES[k]["name"] + (f"（參考圖 {ref}）" if ref else "（提案）"), font=f, fill="white")
    c.save(sys.argv[2] + "/00_總覽.jpg", quality=92)
