"""選單每種天氣、每 15 分鐘實際用的是新的還是舊的雲、海、倒影，列成一張表（Markdown）。

    python3 tools/ue/sky_lab/menu_table.py <game_params 執行檔> <輸出.md>      game_params 的編法見 game_params.cpp 開頭

看的是送進引擎的開關，不是畫面：開關對、畫面仍可能有別的問題，要另外實拍。晴天的天空會輪替，換 SEEDS 個種子都查。
"""
import json, os, subprocess, sys

KEYS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../ue/Config/AzrDuskKeys.json")
NAMES = ["晴", "多雲", "陰", "雨", "雷雨", "霧"]
SEEDS = 12
SEA = ("Sky", "Spark", "Grad", "Glow", "Even", "Real", "Ripple")      # 日落的海；太陽 14 度以上由著色器自己淡出


def check(r):
    """→ (雲, 海, 倒影, 是否全新)"""
    p, el = r["p"], r["el"]
    cover = max(p["CloudRealKit" + n] for n in ("ACov", "BCov", "UCov"))
    cloud = p["CloudLook"] == 1 and p["CloudRealKit"] == 1 and cover > 0
    sea = p["OceanV2"] == 1 and p["OceanGrid"] == 0 and p["OceanWebPreview"] == 0
    grey = p.get("CloudRealKitFull", 0) > 0.5
    if el < -9: kind, refl = "夜海", p["OceanSea22Night"] == 1
    elif el < 14: kind, refl = "日落日出的海", all(p["OceanSea22" + n] == 1 for n in SEA)
    elif grey: kind, refl = "陰天的海", p["OceanSea22Day"] == 1
    else: kind, refl = "白天的海", True
    refl = refl and p["SkyLightCaptureClouds"] == 1      # 天光擷取拍得到雲，海才映得到現在這片雲
    return cloud, sea, refl, kind


def main():
    exe, out = sys.argv[1:3]
    hours = [i / 4 for i in range(96)]
    text = "\n".join(f"{w} {h}" for w in range(6) for h in hours)
    cells, skies, bad = {}, {}, []
    for seed in range(1, SEEDS + 1):
        for r in json.loads(subprocess.run([exe, KEYS, str(seed), "400"], input=text, capture_output=True, text=True, check=True).stdout):
            cloud, sea, refl, kind = check(r)
            c = cells.setdefault((r["w"], int(r["h"])), [True, True, True, []])
            c[0] &= cloud; c[1] &= sea; c[2] &= refl
            if kind not in c[3]: c[3].append(kind)
            skies.setdefault(r["w"], set()).add(r["sky"])
            if not (cloud and sea and refl): bad.append((seed, r["w"], r["h"]))
    lines = ["# 選單每種天氣、每個時段用的雲、海、倒影", "",
             f"每 15 分鐘一格，晴天換 {SEEDS} 個種子，共 {6 * 96 * SEEDS} 格；不是全新的有 {len(bad)} 格。", "",
             "看的是送進 Unreal 的開關，不是實拍畫面。", "",
             "| 時刻 | " + " | ".join(NAMES) + " |", "|---" * 7 + "|"]
    for h in range(24):
        row = []
        for w in range(6):
            cloud, sea, refl, kind = cells[w, h]
            old = [n for ok, n in ((cloud, "舊雲"), (sea, "舊海"), (refl, "舊倒影")) if not ok]
            row.append("**" + "、".join(old) + "**" if old else "全新（" + "、".join(kind) + "）")
        lines.append(f"| {h:02d} 點 | " + " | ".join(row) + " |")
    lines += ["", "用到的天空編號：" + "；".join(f"{NAMES[w]} {', '.join(map(str, sorted(s)))}" for w, s in sorted(skies.items()))]
    with open(out, "w") as f: f.write("\n".join(lines) + "\n")
    print(lines[2], bad[:10])
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
