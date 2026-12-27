#!/usr/bin/env python3
"""把 -AzrPerf 留下的引擎分項（csv/p??_set?_round?.csv）整理成每個繪圖步驟的毫秒。
用法：python -I tools/ue/perf_csv.py <輸出資料夾> [門檻毫秒=0.5] [段落…]
  段落寫「名稱=起-迄」，單位是分項檔開始記錄後的秒數（不含每趟開頭沒計時的那幾秒），例如飛行 9～14 秒、開頭 4 秒沒計時就寫 厚雲=5-10；不寫就是整趟。
輸出：分項_全部.csv（每一欄都留）、分項.md（中位數超過門檻的，照大小排）。作廢的趟（perf_report.md 寫「作廢」）不算。
另外輸出 對帳.md：每一格各自把所有步驟加起來，和顯示卡時間、整格時間比，看有沒有錢沒記到名字。
  中位數不能相加（有的步驟隔幾格才做一次，雲忽多忽少），所以對帳一律用平均。"""
import csv, glob, os, re, statistics as st, sys

def account(out, names, bad, lim, segs):
    """逐格對帳。回傳寫進 對帳.md 的文字。"""
    runs = []      # 整張顯示卡變慢的格落在哪一趟、哪幾秒
    acc = {}       # (段落, 組) → 每一格的 dict
    for f in sorted(glob.glob(os.path.join(out, "csv", "p*_set*_round*.csv"))):
        p, s = map(int, re.match(r"p(\d+)_set(\d+)", os.path.basename(f)).groups())
        if p in bad: continue
        rows = list(csv.reader(open(f, encoding="utf-8-sig", errors="replace")))
        head = rows[0]; t = 0.0; one = []
        for r in rows[1:]:
            if len(r) < len(head) or r[0].startswith("["): continue
            d = {}
            for h, x in zip(head, r):
                if h.startswith("GPU/") or h in ("FrameTime", "GPUTime"):
                    try: d[h] = float(x)
                    except ValueError: pass      # 空格或檔尾重印的標題
            if "FrameTime" not in d or "GPUTime" not in d: continue
            t += d["FrameTime"] / 1000
            one.append((t, d["FrameTime"], d.get("GPU/TemporalSuperResolution", 0.0)))
            for n, a, b in segs:
                if a <= t < b: acc.setdefault((n, s), []).append(d)
        base = st.median(x[2] for x in one) if one else 0
        cur = []
        for x in one + [(0, 0, 0)]:
            if base > 0 and x[2] > 1.5 * base: cur.append(x); continue
            if cur: runs.append("| %d | %s | %.1f～%.1f | %d | %.1f |" % (p, names[s] if s < len(names) else s, cur[0][0], cur[-1][0], len(cur), max(c[1] for c in cur)))
            cur = []
    L = ["# 對帳：每一格的時間有沒有都記到名字（毫秒，平均）", ""]
    for (n, s), fr in sorted(acc.items(), key=lambda x: (x[0][1], [g[0] for g in segs].index(x[0][0]))):
        keys = {k for d in fr for k in d if k.startswith("GPU/")}
        m = lambda g: sum(map(g, fr)) / len(fr)
        avg = {k: m(lambda d: d.get(k, 0.0)) for k in keys}
        tot, gpu, frame = sum(avg.values()), m(lambda d: d["GPUTime"]), m(lambda d: d["FrameTime"])
        small = [k for k in keys if avg[k] < lim]
        L += ["## %s，%s（%d 格）" % (names[s] if s < len(names) else s, n, len(fr)), "", "| 項目 | 平均 |", "|---|---|", "| 整格 | %.2f |" % frame, "| 顯示卡 | %.2f |" % gpu, "| 所有步驟加總 | %.2f |" % tot,
              "| 顯示卡時間裡沒有名字的 | %.2f |" % (gpu - tot), "| 整格減顯示卡（顯示卡在等） | %.2f |" % (frame - gpu)]
        L += ["| %s | %.2f |" % (k[4:], avg[k]) for k in sorted(keys, key=lambda k: -avg[k]) if avg[k] >= lim]
        L += ["| 小於 %.1f 的 %d 項合計 | %.2f |" % (lim, len(small), sum(avg[k] for k in small)), ""]
        # 時間性抗鋸齒的工作量只看畫面大小，跟畫面內容無關：它突然變久，表示那一格整張顯示卡變慢，不是哪個步驟變重
        g = [d.get("GPU/TemporalSuperResolution", 0.0) for d in fr]; base = st.median(g)
        if base > 0:
            slow = [i for i, x in enumerate(g) if x > 1.5 * base]
            L += ["固定工作量的抗鋸齒比平常久一半以上的有 %d 格（%.1f%%）；去掉這些格，整格平均 %.2f。" % (len(slow), 100 * len(slow) / len(fr),
                  sum(d["FrameTime"] for i, d in enumerate(fr) if i not in set(slow)) / max(1, len(fr) - len(slow))), ""]
    L += ["## 整張顯示卡一起變慢的時段（抗鋸齒比那一趟平常久一半以上）", "", "| 第幾趟 | 組 | 秒 | 格數 | 最慢一格 |", "|---|---|---|---|---|"] + runs
    return "\n".join(L) + "\n"

def main():
    out, lim = sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 0.5
    rep = open(os.path.join(out, "perf_report.md"), encoding="utf-8").read()
    names = [m.group(1) for m in re.finditer(r"^- (.+?)：", rep, re.M)]
    bad = {int(m.group(1)) for m in re.finditer(r"^\| (\d+) \|.*作廢", rep, re.M)}
    vals = {}      # 欄 → 組 → 每一趟的 (中位, 最慢 1%)
    for f in sorted(glob.glob(os.path.join(out, "csv", "p*_set*_round*.csv"))):
        p, s = map(int, re.match(r"p(\d+)_set(\d+)", os.path.basename(f)).groups())
        if p in bad: continue
        rows = list(csv.reader(open(f, encoding="utf-8-sig", errors="replace")))
        head = rows[0]
        for i, h in enumerate(head):
            if h.upper() == "EVENTS": continue
            v = []
            for r in rows[1:]:
                if len(r) < len(head) or r[0].startswith("["): continue
                try: v.append(float(r[i]))
                except ValueError: pass      # 檔尾會重印一次標題
            if len(v) >= 30:
                v.sort(); vals.setdefault(h, {}).setdefault(s, []).append((st.median(v), v[int(.99 * (len(v) - 1))]))
    if not vals: raise SystemExit("沒有可用的分項檔")
    ids = sorted({s for d in vals.values() for s in d}); lab = [names[s] if s < len(names) else str(s) for s in ids]
    med = lambda h, s, k: st.median(x[k] for x in vals[h][s]) if s in vals[h] else None
    fmt = lambda x: "" if x is None else "%.3f" % x
    with open(os.path.join(out, "分項_全部.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f); w.writerow(["欄"] + [n + t for n in lab for t in (" 中位", " 最慢1%")])
        for h in sorted(vals): w.writerow([h] + [fmt(med(h, s, k)) for s in ids for k in (0, 1)])
    big = [h for h in vals if h.startswith("GPU") and max(med(h, s, 0) or 0 for s in ids) >= lim]
    big.sort(key=lambda h: -max(med(h, s, 0) or 0 for s in ids))
    with open(os.path.join(out, "分項.md"), "w", encoding="utf-8") as f:
        f.write("# 顯示卡每個步驟（毫秒，中位；括號是最慢 1%%；只列 %.1f 以上，全部在 分項_全部.csv）\n\n步驟有大項包小項，不可直接加總。\n\n| 步驟 | %s |\n|---|%s\n" % (lim, " | ".join(lab), "---|" * len(ids)))
        for h in big: f.write("| %s | %s |\n" % (h, " | ".join("%s（%s）" % (fmt(med(h, s, 0)), fmt(med(h, s, 1))) for s in ids)))
    segs = [("整趟", 0.0, 1e9)]
    for x in sys.argv[3:]:
        n, r = x.split("="); a, b = r.split("-"); segs.append((n, float(a), float(b)))
    with open(os.path.join(out, "對帳.md"), "w", encoding="utf-8") as f: f.write(account(out, names, bad, lim, segs))
    print("完成：%d 欄，%d 個步驟超過 %.1f" % (len(vals), len(big), lim))

if __name__ == "__main__": main()
