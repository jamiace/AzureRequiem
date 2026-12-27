#!/usr/bin/env python3
"""整張顯示卡突然變慢的格，是哪一種慢；順便算去掉那些格以後每個步驟真正要多久。
用法：python -I perf_slow.py <量測資料夾（底下有 csv/）> [段名=起秒-迄秒 ...]
哪些格算慢：TemporalSuperResolution（工作量只看畫面大小）比那一趟的中位久一半以上。
慢幾倍＝慢的格除以前後 1.5 秒內正常格的中位（路線一直在變，不能拿整趟的中位比）。
怎麼看：每個步驟倍數都差不多＝時脈掉了；每格只有一兩個步驟變久、輪流換＝別的程式插隊；讀貼圖多的步驟慢最多、而且顯示卡記憶體用量貼著上限＝記憶體不夠。
"""
import csv, glob, os, re, statistics as st, sys

TSR = "GPU/TemporalSuperResolution"

def load(f):
    rows = list(csv.reader(open(f, encoding="utf-8-sig", errors="replace"))); head = rows[0]; out = []; t = 0.0
    for r in rows[1:]:
        if len(r) < len(head) or r[0].startswith("["): continue
        d = {}
        for h, x in zip(head, r):
            try: d[h] = float(x)
            except ValueError: pass
        if "FrameTime" not in d or TSR not in d: continue
        d["t"] = t; t += d["FrameTime"] / 1000.0; out.append(d)      # 起算點＝這個檔的第一格
    return out

def spread(v):
    v = sorted(v); return "%.1f（%.1f～%.1f）" % (st.median(v), v[int(.1 * (len(v) - 1))], v[int(.9 * (len(v) - 1))])

def report(name, fr, segs):
    base = st.median(d[TSR] for d in fr); slow = [d[TSR] > 1.5 * base for d in fr]; n = sum(slow)
    L = ["## %s：%d 格，慢的 %d 格（%.1f%%）" % (name, len(fr), n, 100 * n / len(fr)), ""]
    if n:
        keys = [k for k in {k for d in fr for k in d if k.startswith("GPU/")} if st.median(d.get(k, 0.0) for d in fr) >= 0.2]
        ratio = {k: [] for k in keys}; lone = 0
        for i, d in enumerate(fr):
            if not slow[i]: continue
            near = [e for j, e in enumerate(fr) if not slow[j] and abs(e["t"] - d["t"]) <= 1.5]
            if len(near) < 5: continue
            got = {k: d.get(k, 0.0) / b for k in keys for b in [st.median(e.get(k, 0.0) for e in near)] if b > 0.05}
            for k, x in got.items(): ratio[k].append(x)
            lone += len(got) > 2 and sum(x > 1.5 for x in got.values()) <= 0.4 * len(got)
        done = max((len(v) for v in ratio.values()), default=0)
        if done:
            L += ["只有少數步驟變久的格：%d／%d" % (lone, done), "", "| 步驟 | 慢幾倍：中位（一成～九成） |", "|---|---|"]
            L += ["| %s | %s |" % (k[4:], spread(v)) for k, v in sorted(ratio.items(), key=lambda x: -st.median(x[1] or [0])) if v] + [""]
        else: L += ["前後 1.5 秒內沒有足夠的正常格可比。", ""]
        for k in ("GPUMem/LocalUsedMB", "GPUMem/LocalBudgetMB"):
            a, b = [d[k] for d, s in zip(fr, slow) if s and k in d], [d[k] for d, s in zip(fr, slow) if not s and k in d]
            L += ["%s：慢的格 %.0f，正常格 %.0f" % (k, st.median(a), st.median(b)) if a and b else "%s：檔裡沒有這一欄" % k, ""]
    for s, a, b in segs:
        g = [(d, w) for d, w in zip(fr, slow) if a <= d["t"] < b]; ok = [d for d, w in g if not w]
        if not ok: continue
        L += ["%s（%d 格，慢的 %d 格）" % (s, len(g), len(g) - len(ok)), "", "| 步驟 | 全部平均 | 去掉慢格平均 | 去掉慢格中位 | 去掉慢格最重一成 |", "|---|---|---|---|---|"]
        rows = []
        for k in {k for d, _ in g for k in d if k.startswith("GPU/")} | {"GPUTime", "FrameTime"}:
            v = sorted(d.get(k, 0.0) for d in ok); m = sum(v) / len(v)
            if m >= 0.5: rows.append((m, "| %s | %.2f | %.2f | %.2f | %.2f |" % (k, sum(d.get(k, 0.0) for d, _ in g) / len(g), m, st.median(v), v[int(.9 * (len(v) - 1))])))
        L += [r for _, r in sorted(rows, reverse=True)] + [""]
    # 重的是哪幾秒：正常格每半秒一列，只列最花時間的六個步驟
    ok = [d for d, w in zip(fr, slow) if not w]; mean = lambda g, k: sum(d.get(k, 0.0) for d in g) / len(g)
    top = sorted({k for d in ok for k in d if k.startswith("GPU/")}, key=lambda k: -mean(ok, k))[:6]; bins = {}
    for d in ok: bins.setdefault(int(d["t"] * 2), []).append(d)
    L += ["每半秒（去掉慢格，平均）", "", "| 秒 | 格數 | 整格 | %s |" % " | ".join(k[4:] for k in top), "|---" * (len(top) + 3) + "|"]
    L += ["| %.1f | %d | %.1f | %s |" % (b / 2, len(g), mean(g, "FrameTime"), " | ".join("%.1f" % mean(g, k) for k in top)) for b, g in sorted(bins.items())] + [""]
    return L

def main():
    out = sys.argv[1]; segs = [("整趟", 0.0, 1e9)]
    for x in sys.argv[2:]:
        n, r = x.split("="); a, b = r.split("-"); segs.append((n, float(a), float(b)))
    rep = os.path.join(out, "perf_report.md"); bad = set(re.findall(r"^\| (\d+) \|.*作廢", open(rep, encoding="utf-8").read(), re.M)) if os.path.exists(rep) else set()
    L = ["# 整張顯示卡變慢的格", ""]
    for f in sorted(glob.glob(os.path.join(out, "csv", "p*_set*_round*.csv"))):
        if str(int(re.match(r"p(\d+)", os.path.basename(f)).group(1))) in bad: continue      # 作廢的趟，同 perf_csv.py
        fr = load(f)
        if len(fr) >= 30: L += report(os.path.basename(f)[:-4], fr, segs)
    if len(L) == 2: raise SystemExit("沒有可用的分項檔")
    p = os.path.join(out, "變慢的格.md"); open(p, "w", encoding="utf-8").write("\n".join(L) + "\n"); print(p)

if __name__ == "__main__": main()
