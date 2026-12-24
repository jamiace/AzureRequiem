"""python export.py <試算資料夾> <輸出資料夾>：照 PICK 選的那組寫參數 json、並排圖、過渡檢查圖"""
import copy
import glob
import json
import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import fit
from show import panel, swatches
from skies import SKIES
from ue_sky import Sky, cloud_swatches, merged

REFDIR = "/mnt/project-files/ue_cloud_refs/導演_1224/"
SUNX = {"09": .2, "08": .5, "10": .5, "04": -.05, "05": -.5, "07": -1.2, "18": 1.6, "11": .5, "12": -.2}
PICK = json.load(open(os.path.join(os.path.dirname(__file__), "pick.json")))
FAM = {"A": "乾淨空氣", "B": "空氣加水氣塵埃", "C": "改瑞利與臭氧", "D": "空氣真實＋後製調色", "E": "綜合"}
LABEL = dict(zen="天頂", up="上段", mid="中段", low="低處", hor="海平線", sun="太陽旁", anti="背太陽", top="太陽上方", edge="雲亮邊", lit="雲受光面", shade="雲暗面", sea="海（中距離）", sea_near="海（近處）")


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


def main(src, out):
    os.makedirs(out + "/json", exist_ok=True)
    F, f = font(26), font(17)
    full, rep = {}, []
    for key, sk in SKIES.items():
        path = f"{src}/cand_{key}.json"
        if key not in PICK or not os.path.exists(path):
            continue
        cand = json.load(open(path)); h = sk.get("h", 0.3)
        p = tint_shade(fit.build(sk, cand[PICK[key]]["x"]), sk); s = Sky(p); full[key] = merged(p)
        o = fit.colours(s, sk); e, d, st = fit.score(o, sk, True)
        px = {k: (np.array(v) * 255).round().astype(int).tolist() for k, v in o.items()}
        doc = {"key": key, "name": sk["name"], "reference": sk["ref"], "status": "離線預測，沒有在 Unreal 拍過",
               "design_camera_altitude_m": h * 1000, "picked": PICK[key] + " " + FAM[PICK[key]],
               **rnd(full[key]),
               "predicted_srgb": {k: px[k] for k in LABEL if k in px}, "target_srgb": sk["t"],
               "difference_oklab": {k: round(v, 3) for k, v in d.items()}, "horizon_step_oklab": {"太陽側": round(st[0], 3), "側面": round(st[1], 3), "背面": round(st[2], 3)}}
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
