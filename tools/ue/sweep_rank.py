# 一趟掃完的排序表：python -I tools/ue/sweep_rank.py <量測資料夾>
# 每組關掉一大項；同一段路線每半秒一格對一格相減，對照＝前後最近的「全開」。差＝那一項真正值多少（含等待）。
import csv, os, sys
from collections import defaultdict
def mean(a): return sum(a) / len(a)
def main():
    d = sys.argv[1]; P = defaultdict(list); N = {}
    for r in list(csv.reader(open(os.path.join(d, "perf_frames.csv"), encoding="utf-8-sig")))[1:]:
        k = int(r[0]); N[k] = (r[1], int(r[2])); P[k].append((float(r[4]), float(r[5]), float(r[6])))
    P = {k: v for k, v in P.items() if N[k][1] >= 0 and len(v) >= 30}
    last = {}                                     # 作廢重飛的，只留同組同輪最後一趟
    for k in sorted(P): last[N[k]] = k
    keep = sorted(last.values()); full = [k for k in keep if N[k][0].startswith("全開")]
    def bins(k):
        b = defaultdict(list)
        for t, ms, g in P[k]: b[int(t * 2)].append((ms, g))
        return {i: (mean([x[0] for x in v]), mean([x[1] for x in v])) for i, v in b.items()}
    B = {k: bins(k) for k in keep}; slow = {k: sorted(x[1] for x in P[k])[int(len(P[k]) * .99)] for k in keep}
    D = defaultdict(list)
    for k in keep:
        near = [f for f in (max([f for f in full if f < k], default=None), min([f for f in full if f > k], default=None)) if f is not None]
        if not near: continue
        com = [i for i in B[k] if all(i in B[f] for f in near)]
        if not com: continue
        D[N[k][0]].append((mean([mean([B[f][i][0] for f in near]) - B[k][i][0] for i in com]), mean([mean([B[f][i][1] for f in near]) - B[k][i][1] for i in com]), mean([slow[f] for f in near]) - slow[k]))
    f0 = [x for k in full for x in P[k]]
    print("全開：整格平均 %.2f、顯示卡 %.2f、空檔 %.2f 毫秒，%d 趟\n" % (mean([x[1] for x in f0]), mean([x[2] for x in f0]), mean([x[1] - x[2] for x in f0]), len(full)))
    print("| 關掉 | 整格少 | 各輪 | 顯示卡少 | 空檔少 | 最慢 1% 少 |\n|---|---|---|---|---|---|")
    for n, v in sorted(D.items(), key=lambda x: -mean([y[0] for y in x[1]])):
        a, g, s = (mean([y[i] for y in v]) for i in range(3))
        print("| %s | %.2f | %s | %.2f | %.2f | %.2f |" % (n, a, "、".join("%.2f" % y[0] for y in v), g, a - g, s))
    print("\n「全開」自己那列就是誤差：比它小的差不算數。")
if __name__ == "__main__": main()
