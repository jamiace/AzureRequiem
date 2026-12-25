# -*- coding: utf-8 -*-
"""核對拍照單的高空薄雲（CloudRealKitCAmt > 0 的機位）。用法：python check_highs.py [拍照單.json ...]，不給就查 tools/ue 底下全部。
查五件事：CDir 寫錯會退回舊薄雲、位移寫了沒作用、用舊的通用薄雲、時刻或高度不同的機位用同一片、
20,000 呎以上沒開 KitFar＋KitRound＋追蹤 190 km（低雲頂和高空雲之間會留一條空帶）。
同一個拍照時刻、同一高度的左右轉和改前改後對照本來就該同一片，不算重複。"""
import collections, glob, json, math, os, re, sys
ROOT = os.path.abspath(os.path.dirname(os.path.abspath(__file__)) + "/..")


def problems(p):
    c = p.get("CloudRealKitCDir", 60.); e, n = p.get("CloudRealKitCOffE") or 0, p.get("CloudRealKitCOffN") or 0; k = round((c - math.floor(c)) * 100) if c >= 0 else -1; o = []
    if c < 0: o.append("CDir 是負數，會退回舊薄雲")
    elif not 1 <= k <= 25: o.append("沒指定天空編號，用的是舊的通用薄雲")
    if c >= 320: o.append("CDir 320 以上會打開積雲的別的開關")
    if 1 <= k <= 20 and (e or n): o.append("編號 .20 以前不吃 COffE／COffN，位移沒有作用")
    return o, (k, int(c) % 360, e, n) if k > 20 else (k, 0, 0, 0)      # .20 以前整數和位移都沒作用，只看編號


def low_table():
    """導演程式 KitSheetTopM 的高度表（kLow）要和著色器 AZR_KIT_HI 每種天空較低那層一樣高，不然薄雲會太早或太晚交回體積雲"""
    r = os.path.abspath(ROOT + "/../../ue"); u = open(r + "/Shaders/AzrSkyKit.ush", encoding="utf-8").read(); c = open(r + "/Source/AzrWeather/Private/Core/AzrWeatherParams.cpp", encoding="utf-8").read()
    t = [[float(x) for x in v.split(",")] for v in re.findall(r"\{([-\d., ]+)\}", u[u.index("AZR_KIT_HI[50][11] = {"):u.index("AzrKitHi AzrKit_Hi(")])]; k = [float(x) for x in re.search(r"kLow\[25\] = \{([^}]*)\}", c)[1].split(",")]
    return [".%02d 高度表是 %g m，著色器是 %g m" % (n + 1, k[n], z) for n in range(25) for z in [min(v[3] for v in t[2 * n:2 * n + 2] if v[1] > 0)] if z != k[n]]


if __name__ == "__main__":
    bad = 0
    for x in low_table(): print("錯", x); bad += 1
    G = collections.defaultdict(dict)
    for f in sys.argv[1:] or sorted(glob.glob(ROOT + "/**/*.json", recursive=True)):
        try: d = json.load(open(f, encoding="utf-8"))
        except ValueError: continue
        for s in d.get("shots", []) if isinstance(d, dict) else []:
            if not isinstance(s, dict) or "time" not in s or not s.get("params", {}).get("CloudRealKitCAmt"): continue
            o, key = problems(s["params"]); q = s["params"]
            if s["pos_ft"][2] >= 20000 and not (q.get("CloudRealKitFar") and q.get("CloudRealKitRound") and (q.get("CloudTracingMaxKm") or 0) >= 190): o.append("20,000 呎以上沒開高空雲接海平線，會有空帶")
            name = os.path.basename(f)[:-5] + ":" + s["name"]
            for x in o: print("錯", name, x); bad += 1
            G[key].setdefault((round(s["time"], 1), s["pos_ft"][2] >= 10000), []).append(name)
    for key, v in sorted(G.items()):
        if len(v) > 1:
            print("同一片", ".%02d 轉 %d 移 %g/%g" % key); bad += 1
            for t, names in sorted(v.items()): print("    %5.1f 時 %s：%s" % (t[0], "高空" if t[1] else "低空", "、".join(names[:4]) + (" 等 %d 張" % len(names) if len(names) > 4 else "")))
    print("要看的地方", bad); sys.exit(bad > 0)
