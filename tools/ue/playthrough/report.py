"""python3 -I report.py <輸出資料夾>：把 run_all.sh 的結果整理成表。"""
import collections, glob, json, os, sys
D = sys.argv[1]; bad = collections.defaultdict(list); rows = []; digest = {}
for f in sorted(glob.glob(D + "/*.json")):
    L = [json.loads(x) for x in open(f) if x.startswith("{")]
    if not L: rows.append((os.path.basename(f), "沒有輸出")); continue
    r = collections.Counter((d["result"] or "沒打完") for d in L); s = sorted(d["sec"] for d in L)
    rows.append((os.path.basename(f)[:-5], dict(r), "分鐘 %.1f／%.1f／%.1f" % (s[0] / 60, s[len(s) // 2] / 60, s[-1] / 60), "字幕", sum(d["subs"] for d in L) // len(L), collections.Counter(d["reason"] for d in L).most_common(3)))
    for d in L:
        if d["mode"] in ("win", "restart"): digest.setdefault((d["map"], d["diff"], d["seed"]), {})[d["mode"]] = d["digest"]
        for b in d["bad"]: bad[(d["map"], b["kind"])].append((d["mode"], d["diff"], d["seed"], b["t"], b["what"]))
for r in rows: print(*r)
n = [k for k, v in digest.items() if len(v) == 2]; diff = [k for k in n if len(set(digest[k].values())) > 1]
print("重來和從頭打一樣：%d 場裡 %d 場一樣" % (len(n), len(n) - len(diff)), diff)
for k, v in sorted(bad.items()):
    print("\n##", *k, len(v), "次"); [print("  ", *x) for x in v[:8]]
