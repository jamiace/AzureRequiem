#!/usr/bin/env python3
"""把 -AzrPerf 留下的引擎分項（csv/p??_set?_round?.csv）整理成每個繪圖步驟的毫秒。
用法：python -I tools/ue/perf_csv.py <輸出資料夾> [門檻毫秒=0.5]
輸出：分項_全部.csv（每一欄都留）、分項.md（中位數超過門檻的，照大小排）。作廢的趟（perf_report.md 寫「作廢」）不算。"""
import csv, glob, os, re, statistics as st, sys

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
    print("完成：%d 欄，%d 個步驟超過 %.1f" % (len(vals), len(big), lim))

if __name__ == "__main__": main()
